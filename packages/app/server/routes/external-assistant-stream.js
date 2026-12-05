/**
 * Standalone SSE stream of mainAgent assistant TEXT for third-party consumers:
 *
 *   GET /api/external/assistant-stream?session=<uuid>
 *   GET /api/external/assistant-stream?project=<name>
 *
 * Replays the target's existing mainAgent assistant text first, then follows
 * live. Each completed assistant turn yields one `event: text` frame whose
 * payload is `{"text":"..."}` (JSON-wrapped so multi-line text survives the
 * SSE framing); a `ready` frame marks the end of the replay, `ping` is a 30s
 * heartbeat, `error` precedes a server-side close.
 *
 * This endpoint is deliberately INDEPENDENT of the `/events` broadcast and
 * `deps.clients`: it opens its own connection, replays history straight from
 * disk (assistant-history), and observes live turns through an optional
 * per-item listener on the project's shared V2LiveFeed — no view routing, no
 * wire-v3 frame reassembly, no interference with existing clients. Auth is the
 * global decideAuth (loopback / ?token= / cookie), inherited by dispatch.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LOG_DIR } from '../../findcc.js';
import { reportSwallowed } from '../lib/error-report.js';
import { sseHead, sseWrite, needsDrain, awaitWireDrain, wireEnd } from '../lib/wire-compress.js';
import { isSameOriginBrowserRequest } from '../lib/same-origin.js';
import { sanitizePathComponent } from '../lib/v2/layout.js';
import { resolveSessionDirName } from '../lib/v2/session-select.js';
import { assistantTextFromItem } from '../lib/v2/assistant-text.js';
import { iterateSessionAssistantTexts, iterateProjectAssistantTexts } from '../lib/v2/assistant-history.js';

const SID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PING_MS = 30_000;
// Byte cap on BOTH the live queue and the replay buffer. Checked BEFORE
// enqueue, so a single oversized text can push the total past the cap and the
// NEXT text drops the connection.
const LIVE_QUEUE_MAX_BYTES = 8 * 1024 * 1024;
// Byte cap on the history REPLAY loop itself. The live/replay buffers are capped, but the
// replay loop previously had no total budget, so a stalled client (never closes, never
// drains) could hold the connection + a disk-read loop alive indefinitely. Over budget we
// stop replaying and tell the client to narrow scope. Generous so legitimate projects replay.
const HISTORY_REPLAY_MAX_BYTES = 64 * 1024 * 1024;
const YIELD_EVERY_WRITES = 20;

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

/** Locate a session UUID across every project. Returns
 *  { projectName, projectDir, dir, dirName, meta } or null. First hit wins
 *  (UUIDs are globally unique; a duplicate is pathological data). */
function findSessionAnywhere(logDir, sid) {
  let names = [];
  try {
    names = readdirSync(logDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
  } catch (err) {
    reportSwallowed('ext-assistant.list-projects', err);
    return null;
  }
  for (const name of names) {
    const projectDir = join(logDir, name);
    const dirName = resolveSessionDirName(projectDir, sid);
    if (!dirName) continue;
    const dir = join(projectDir, 'sessions', dirName);
    let meta = null;
    try { meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf-8')); } catch (err) {
      if (err && err.code !== 'ENOENT') reportSwallowed('ext-assistant.meta-read', err);
    }
    return { projectName: name, projectDir, dir, dirName, meta };
  }
  return null;
}

async function externalAssistantStream(req, res, parsedUrl, isLocal, deps) {
  const sessionParam = (parsedUrl.searchParams.get('session') || '').trim();
  const projectParam = (parsedUrl.searchParams.get('project') || '').trim();

  if ((sessionParam === '') === (projectParam === '')) {
    sendJson(res, 400, { error: 'exactly one of session= or project= is required' });
    return;
  }

  // Same-origin guard: a cross-site page riding the user's browser reaches this
  // endpoint with loopback trust (permissive CORS + no Origin check would let a
  // malicious page read every conversation's text with no credential). CLI /
  // native clients send no Origin and keep loopback trust; a third-party page
  // integration must present the access token explicitly.
  const urlToken = parsedUrl.searchParams.get('token') || '';
  const cookieToken = (() => { const m = /(?:^|;\s*)ccv_auth=([^;]*)/.exec(req.headers?.cookie || ''); return m ? m[1] : ''; })();
  const hasCredential = (deps && deps.ACCESS_TOKEN) && (urlToken === deps.ACCESS_TOKEN || cookieToken === deps.ACCESS_TOKEN);
  if (!isSameOriginBrowserRequest(req, parsedUrl) && !hasCredential) {
    sendJson(res, 403, { error: 'cross-origin subscription requires a token' });
    return;
  }

  // Resolve the target BEFORE opening the stream so lookups answer in JSON.
  let projectName;      // sanitized project key for the feed
  let projectDir;
  let targetDir = null; // session scope only
  if (sessionParam) {
    if (!SID_RE.test(sessionParam)) { sendJson(res, 400, { error: 'invalid session id' }); return; }
    const found = findSessionAnywhere(LOG_DIR, sessionParam);
    if (!found) { sendJson(res, 404, { error: 'session not found' }); return; }
    projectName = found.projectName;
    projectDir = found.projectDir;
    targetDir = found.dir;
    if (found.meta && found.meta.leader) { sendJson(res, 400, { error: 'session is not a main-agent session' }); return; }
  } else {
    projectName = sanitizePathComponent(projectParam);
    projectDir = join(LOG_DIR, projectName);
    let isDir = false;
    try { isDir = statSync(projectDir).isDirectory(); } catch { /* missing */ }
    if (!isDir) { sendJson(res, 404, { error: 'project not found' }); return; }
  }

  let feed = null;
  try {
    feed = deps && typeof deps.ensureProjectFeed === 'function' ? deps.ensureProjectFeed(projectName) : null;
  } catch (err) {
    reportSwallowed('ext-assistant.ensure-feed', err);
    sendJson(res, 500, { error: 'live feed unavailable' });
    return;
  }
  if (!feed || typeof feed.addItemListener !== 'function') {
    sendJson(res, 500, { error: 'live feed unavailable' });
    return;
  }

  // ---- stream open: every byte below goes through the wire encoder ----------
  sseHead(req, res, 200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const backpressureMs = (deps && deps.SSE_BACKPRESSURE_TIMEOUT_MS) || 30_000;
  const targetDirResolved = targetDir ? resolve(targetDir) : null;
  const seen = new Set();       // `${sessionId}:${seq}` replay/live dedupe
  let closed = false;
  let closing = false;          // overflow / terminal error — stop enqueueing
  let historyDone = false;
  let replayBuffer = [];        // live items observed while history replays
  let replayBufferBytes = 0;
  let liveQueue = [];           // post-ready texts awaiting the pump
  let liveQueueBytes = 0;
  let pumping = false;
  let unsub = null;             // assigned once the feed listener is attached

  const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

  async function writeFrame(event, data) {
    if (closed) return;
    const ok = sseWrite(res, frame(event, data));
    // `!ok` covers the compressed path (encoder backpressure) AND a destroyed /
    // ended encoder (silently dropped frame) — not just the socket-level signal
    // needsDrain reports. Same contract as routes/events.js's writeBp.
    if (!ok || needsDrain(res)) await awaitWireDrain(res, backpressureMs);
  }

  function dispose() {
    if (closed) return;
    closed = true;
    clearInterval(pingTimer);
    try { unsub && unsub(); } catch { /* already gone */ }
  }

  /** Terminal close: best-effort error frame, then end + dispose. Synchronous
   *  `closing` flips BEFORE the async write so no further text is enqueued
   *  while the (possibly backpressured) error frame drains. */
  function closeWithError(message) {
    if (closed || closing) return;
    closing = true;
    writeFrame('error', { error: message })
      .catch((err) => reportSwallowed('ext-assistant.close', err))
      .finally(() => { try { wireEnd(res); } catch { /* gone */ } dispose(); });
  }

  const pingTimer = setInterval(() => {
    if (closed) return;
    // Self-heal a swapped feed: workspace stop replaces every V2LiveFeed
    // instance (stopLogWatch clears the map) but only notifies deps.clients —
    // this connection would otherwise sit on a dead feed, pinging happily while
    // never receiving another text. Detect the swap and close so the client
    // reconnects (history replay restores state).
    try {
      const current = typeof deps.ensureProjectFeed === 'function' ? deps.ensureProjectFeed(projectName) : null;
      if (current && current !== feed) { closeWithError('live feed replaced'); return; }
    } catch (err) { reportSwallowed('ext-assistant.ping-feed', err); }
    try { sseWrite(res, 'event: ping\ndata: {}\n\n'); } catch (err) { reportSwallowed('ext-assistant.ping', err); dispose(); }
  }, PING_MS);
  if (pingTimer.unref) pingTimer.unref();

  req.on('close', dispose);
  res.on('close', dispose);
  res.on('error', dispose);

  function acceptText(sessionId, seq, ts, text) {
    if (closing) return false;
    const key = `${sessionId}:${seq}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (historyDone) {
      if (liveQueueBytes + text.length > LIVE_QUEUE_MAX_BYTES) {
        // Bounded queue: drop the connection rather than a single text — the
        // client reconnects and history-replay restores a consistent state.
        closeWithError('client too slow');
        return true;
      }
      liveQueue.push({ ts, text });
      liveQueueBytes += text.length;
      pump().catch((err) => { reportSwallowed('ext-assistant.pump', err); dispose(); });
    } else {
      if (replayBufferBytes + text.length > LIVE_QUEUE_MAX_BYTES) {
        closeWithError('client too slow');
        return true;
      }
      replayBuffer.push({ sessionId, seq, ts, text });
      replayBufferBytes += text.length;
    }
    return true;
  }

  async function pump() {
    if (pumping || closed) return;
    pumping = true;
    try {
      while (liveQueue.length && !closed) {
        const { text } = liveQueue.shift();
        liveQueueBytes -= text.length;
        await writeFrame('text', { text });
      }
    } finally {
      pumping = false;
    }
  }

  // 1) SUBSCRIBE FIRST (time L) — nothing live can be missed from here on.
  unsub = feed.addItemListener((dir, item) => {
    if (closed) return;
    if (targetDirResolved && resolve(dir) !== targetDirResolved) return; // other session in this project
    if (item.isMain !== true) return;
    const text = assistantTextFromItem(item);
    if (!text) return;
    acceptText(item.sessionId, item.seq, item.ts, text);
  });
  // Defense: if the client disconnected between the close-handler registration and this
  // synchronous attach (unreachable today — no await in between — but a future `await` would
  // open a leak), drop the just-attached listener instead of leaving it on the shared feed.
  if (closed) { try { unsub && unsub(); } catch { /* gone */ } return; }

  try {
    // 2) THEN read history (time H > L). Bytes the feed emitted before L are
    //    already on disk, so this replay covers them; overlap with the replay
    //    buffer is absorbed by the (sessionId, seq) dedupe in acceptText.
    let count = 0;
    let writes = 0;
    let historyBytes = 0;
    const source = targetDir
      ? iterateSessionAssistantTexts(targetDir)
      : iterateProjectAssistantTexts(projectDir);
    for await (const rec of source) {
      if (closed) return;
      const key = `${rec.sessionId}:${rec.seq}`;
      if (seen.has(key)) continue;
      seen.add(key);
      historyBytes += rec.text.length;
      if (historyBytes > HISTORY_REPLAY_MAX_BYTES) {
        // History is larger than the replay budget: stop here and tell the caller to
        // narrow to a single session, rather than stream unbounded bytes to a possibly
        // stalled client.
        closeWithError('history too large; narrow scope with ?session=');
        return;
      }
      await writeFrame('text', { text: rec.text });
      count++;
      if (++writes % YIELD_EVERY_WRITES === 0) await new Promise((r) => setImmediate(r));
    }

    // 3) Drain the replay buffer (in observation order) then flip to live.
    //    Explicit shift() loop: items arriving DURING the await below push onto
    //    the same array (historyDone is still false) and are picked up by the
    //    same loop, so nothing lands between the last drain and the flag flip.
    //    Every buffered key was already claimed in `seen` by acceptText (that
    //    claim is what suppresses a duplicate history echo), so drain writes
    //    them unconditionally rather than re-checking `seen`.
    while (replayBuffer.length) {
      if (closed) return;
      const rec = replayBuffer.shift();
      replayBufferBytes -= rec.text.length;
      await writeFrame('text', { text: rec.text });
      count++;
    }
    historyDone = true;
    // Note: `seen` is intentionally NOT cleared here. Keys claimed during history replay must
    // stay claimed — the live branch of acceptText still consults `seen` and would otherwise
    // re-emit a text that the replay already wrote (caught by the replay/live seam test). The
    // set grows by one entry per turn; bounded by turn count, acceptable for a dev viewer.
    await writeFrame('ready', { count });
  } catch (err) {
    reportSwallowed('ext-assistant.stream', err);
    if (!closed) closeWithError('internal stream error');
  }
}

export const externalAssistantStreamRoutes = [
  { method: 'GET', match: 'exact', path: '/api/external/assistant-stream', handler: externalAssistantStream },
];

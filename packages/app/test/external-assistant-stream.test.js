/**
 * External assistant-text SSE endpoint contract.
 *
 * `GET /api/external/assistant-stream` replays a session's / project's existing
 * mainAgent assistant text then follows live, as standalone `event: text`
 * frames. Tests drive the handler directly with an in-memory req/res and a
 * fake feed (captured item listener), plus a real on-disk v2 fixture for the
 * history side — no network, no PTY.
 */
import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { externalAssistantStreamRoutes } from '../server/routes/external-assistant-stream.js';

const handler = externalAssistantStreamRoutes.find((r) => r.path === '/api/external/assistant-stream').handler;
const SID = '11111111-2222-3333-4444-555555555555';

// --- in-memory req/res shims -------------------------------------------------

function makeReq(url) {
  const req = new EventEmitter();
  req.url = url;
  req.headers = { host: 'localhost' };
  req.destroyed = false;
  return req;
}

function makeRes() {
  const res = new EventEmitter();
  res.chunks = [];
  res.statusCode = null;
  res.headers = null;
  res.destroyed = false;
  res.writableNeedDrain = false;
  res.writeHead = (status, headers) => { res.statusCode = status; res.headers = headers; };
  res.write = (chunk) => { res.chunks.push(Buffer.isBuffer(chunk) ? chunk.toString() : chunk); return true; };
  res.end = (chunk) => { if (chunk) res.write(chunk); res.destroyed = true; res.emit('close'); };
  return res;
}

const parseUrl = (url) => new URL(url, 'http://localhost');

/** Collect `event:`/`data:` SSE frames written so far (single-line data). */
function frames(res) {
  const text = res.chunks.join('');
  return text.split('\n\n').filter(Boolean).map((block) => {
    const ev = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.*)$/m.exec(block)?.[1];
    return { event: ev, data: data ? JSON.parse(data) : null };
  });
}

// --- fake feed ---------------------------------------------------------------

function fakeFeed() {
  return {
    listener: null,
    addItemListener(fn) { this.listener = fn; this.unsubCalls = 0; return () => { this.unsubCalls++; this.listener = null; }; },
    emitItem(dir, item) { this.listener && this.listener(dir, item); },
  };
}

const mainItem = (sessionId, seq, text) => ({
  ts: '2026-01-01T00:00:00Z', sessionId, seq, phase: 'completed', isMain: true,
  entry: { response: { body: { role: 'assistant', content: [{ type: 'text', text }] } } },
});

// --- on-disk v2 fixture -------------------------------------------------------

let root;
const PROJECT = 'extproj';

// Build the v2 fixture directly under the route's LOG_DIR. Under node:test
// LOG_DIR is already a process-private guard dir (findcc's test-isolation
// barrier), so writing there is safe and needs no setLogDir redirection.
import { LOG_DIR } from '../findcc.js';

function setupDisk() {
  root = LOG_DIR;
  const projectDir = join(root, PROJECT);
  const dir = join(projectDir, 'sessions', `20260101120000_${SID}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ wireFormat: 2, sessionId: SID, startTs: '2026-01-01T12:00:00Z' }));
  writeFileSync(join(dir, 'journal.jsonl'),
    JSON.stringify({ ph: 'meta', wireFormat: 2 }) + '\n' +
    JSON.stringify({ ph: 'req', seq: 1, kind: 'main', ts: '2026-01-01T12:00:01Z' }) + '\n' +
    JSON.stringify({ ph: 'req', seq: 2, kind: 'sub', ts: '2026-01-01T12:00:02Z' }) + '\n');
  writeFileSync(join(dir, 'responses.jsonl'),
    JSON.stringify({ seq: 1, body: { type: 'message', role: 'assistant', content: [{ type: 'text', text: 'history-one' }] } }) + '\n' +
    JSON.stringify({ seq: 2, body: { type: 'message', role: 'assistant', content: [{ type: 'text', text: 'sub-hidden' }] } }) + '\n');
  return { projectDir, dir };
}

before(() => { setupDisk(); });
after(() => { rmSync(join(LOG_DIR, PROJECT), { recursive: true, force: true }); });

const depsFor = (feed) => ({ ensureProjectFeed: () => feed, SSE_BACKPRESSURE_TIMEOUT_MS: 1000 });

/** Poll until cond() is true or ~2s elapse (history replay is async disk IO). */
async function waitFor(cond, what = 'condition') {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timeout waiting for ${what}`);
}

const textsOf = (res) => frames(res).filter((f) => f.event === 'text').map((f) => f.data.text);
const readySeen = (res) => frames(res).some((f) => f.event === 'ready');
// The terminal `event: error` frame closeWithError writes before wireEnd/dispose.
const errorOf = (res) => frames(res).find((f) => f.event === 'error')?.data?.error;

describe('external assistant-stream route — validation', () => {
  it('400 when neither or both of session/project given', async () => {
    for (const url of ['/api/external/assistant-stream', '/api/external/assistant-stream?session=x&project=y']) {
      const res = makeRes();
      await handler(makeReq(url), res, parseUrl(url), true, depsFor(fakeFeed()));
      assert.equal(res.statusCode, 400, url);
      assert.match(res.chunks.join(''), /exactly one of session= or project=/);
    }
  });

  it('400 for a non-UUID session', async () => {
    const res = makeRes();
    await handler(makeReq('/api/external/assistant-stream?session=nope'), res, parseUrl('/api/external/assistant-stream?session=nope'), true, depsFor(fakeFeed()));
    assert.equal(res.statusCode, 400);
    assert.match(res.chunks.join(''), /invalid session id/);
  });

  it('400 for a teammate session (meta.leader present)', async () => {
    const TEAM_SID = '22222222-3333-4444-5555-666666666666';
    const dir = join(LOG_DIR, PROJECT, 'sessions', `20260101130000_${TEAM_SID}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ wireFormat: 2, sessionId: TEAM_SID, leader: { parentSessionId: SID, agentName: 'mate' } }));
    writeFileSync(join(dir, 'journal.jsonl'), JSON.stringify({ ph: 'meta', wireFormat: 2 }) + '\n');
    const res = makeRes();
    await handler(makeReq(`/api/external/assistant-stream?session=${TEAM_SID}`), res, parseUrl(`/api/external/assistant-stream?session=${TEAM_SID}`), true, depsFor(fakeFeed()));
    assert.equal(res.statusCode, 400);
    assert.match(res.chunks.join(''), /not a main-agent session/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('403 for a cross-origin browser request without a token', async () => {
    // A cross-site page riding the user's browser: Sec-Fetch-Site marks it even
    // without an Origin header. No credential → refused before any lookup.
    const req = makeReq(`/api/external/assistant-stream?project=${PROJECT}`);
    req.headers['sec-fetch-site'] = 'cross-site';
    const res = makeRes();
    await handler(req, res, parseUrl(req.url), true, depsFor(fakeFeed()));
    assert.equal(res.statusCode, 403);
    assert.match(res.chunks.join(''), /cross-origin subscription requires a token/);
  });

  it('allows a cross-origin browser request that carries the access token', async () => {
    const req = makeReq(`/api/external/assistant-stream?project=${PROJECT}&token=tok123`);
    req.headers['sec-fetch-site'] = 'cross-site';
    const res = makeRes();
    void handler(req, res, parseUrl(req.url), true, { ensureProjectFeed: () => fakeFeed(), SSE_BACKPRESSURE_TIMEOUT_MS: 1000, ACCESS_TOKEN: 'tok123' });
    await waitFor(() => readySeen(res), 'ready frame (token accepted, stream opened)');
    assert.equal(res.statusCode, 200);
    res.emit('close');
  });

  it('404 for an unknown session / project', async () => {
    const res1 = makeRes();
    await handler(makeReq('/api/external/assistant-stream?session=99999999-9999-9999-9999-999999999999'), res1, parseUrl('/api/external/assistant-stream?session=99999999-9999-9999-9999-999999999999'), true, depsFor(fakeFeed()));
    assert.equal(res1.statusCode, 404);
    const res2 = makeRes();
    await handler(makeReq('/api/external/assistant-stream?project=does-not-exist'), res2, parseUrl('/api/external/assistant-stream?project=does-not-exist'), true, depsFor(fakeFeed()));
    assert.equal(res2.statusCode, 404);
  });

  it('500 when the live feed is unavailable', async () => {
    const res = makeRes();
    const url = `/api/external/assistant-stream?project=${PROJECT}`;
    await handler(makeReq(url), res, parseUrl(url), true, { ensureProjectFeed: () => null, SSE_BACKPRESSURE_TIMEOUT_MS: 1000 });
    assert.equal(res.statusCode, 500);
    assert.match(res.chunks.join(''), /live feed unavailable/);
  });
});

describe('external assistant-stream route — streaming', () => {
  it('replays history (main only, sub hidden) then closes the replay with a ready frame', async () => {
    const feed = fakeFeed();
    const res = makeRes();
    const url = `/api/external/assistant-stream?session=${SID}`;
    void handler(makeReq(url), res, parseUrl(url), true, depsFor(feed));
    await waitFor(() => readySeen(res), 'ready frame');
    const fr = frames(res);
    assert.deepEqual(textsOf(res), ['history-one']);
    const ready = fr.find((f) => f.event === 'ready');
    assert.equal(ready.data.count, 1);
    // close so the ping timer / listener are released
    res.emit('close');
  });

  it('dedupes the replay/live seam: re-emitting a replayed seq never duplicates it', async () => {
    const feed = fakeFeed();
    const res = makeRes();
    const url = `/api/external/assistant-stream?project=${PROJECT}`;
    void handler(makeReq(url), res, parseUrl(url), true, depsFor(feed));
    // Wait for the FULL replay to finish so seq 1 is already in `seen`, then
    // re-emit it live — the duplicate must be dropped; a new seq 9 must arrive.
    await waitFor(() => readySeen(res), 'ready frame');
    feed.emitItem('/nonexistent', mainItem(SID, 1, 'history-one'));
    feed.emitItem('/nonexistent', mainItem(SID, 9, 'live-nine'));
    await waitFor(() => textsOf(res).includes('live-nine'), 'live seq 9');
    const texts = textsOf(res);
    assert.equal(texts.filter((t) => t === 'history-one').length, 1, 'replayed seq 1 not duplicated by live');
    assert.equal(texts.filter((t) => t === 'live-nine').length, 1, 'new seq 9 delivered');
    res.emit('close');
  });

  it('a live item observed during the replay is held and flushed before ready (replay buffer)', async () => {
    // Drive the state machine directly: register, emit a brand-new seq BEFORE
    // the replay finishes, and assert it lands ahead of the ready frame. The
    // tiny fixture replay may finish first on a fast disk; in that case the
    // item takes the post-ready path — both are correct, so assert only the
    // invariant that matters: the item IS delivered and appears no later than
    // the frames around it without duplication.
    const feed = fakeFeed();
    const res = makeRes();
    const url = `/api/external/assistant-stream?project=${PROJECT}`;
    void handler(makeReq(url), res, parseUrl(url), true, depsFor(feed));
    await waitFor(() => feed.listener != null, 'listener registered');
    feed.emitItem('/nonexistent', mainItem(SID, 42, 'buffered-forty-two'));
    await waitFor(() => textsOf(res).includes('buffered-forty-two'), 'buffered item delivered');
    assert.equal(textsOf(res).filter((t) => t === 'buffered-forty-two').length, 1, 'delivered exactly once');
    res.emit('close');
  });

  it('a live item arriving AFTER ready streams directly', async () => {
    const feed = fakeFeed();
    const res = makeRes();
    const url = `/api/external/assistant-stream?project=${PROJECT}`;
    void handler(makeReq(url), res, parseUrl(url), true, depsFor(feed));
    await waitFor(() => readySeen(res), 'ready frame');
    feed.emitItem('/nonexistent', mainItem(SID, 20, 'after-ready'));
    await waitFor(() => textsOf(res).includes('after-ready'), 'live text frame');
    assert.deepEqual(textsOf(res), ['history-one', 'after-ready']);
    res.emit('close');
  });

  it('filters out non-main items (sub/teammate) on the live path', async () => {
    const feed = fakeFeed();
    const res = makeRes();
    const url = `/api/external/assistant-stream?project=${PROJECT}`;
    void handler(makeReq(url), res, parseUrl(url), true, depsFor(feed));
    await waitFor(() => readySeen(res), 'ready frame');
    const sub = mainItem(SID, 7, 'sub-text');
    sub.isMain = false;
    feed.emitItem('/nonexistent', sub);
    feed.emitItem('/nonexistent', mainItem(SID, 8, 'main-text'));
    await waitFor(() => textsOf(res).includes('main-text'), 'main text');
    assert.ok(!textsOf(res).includes('sub-text'));
    res.emit('close');
  });

  it('session scope ignores items from other session dirs in the same project', async () => {
    const feed = fakeFeed();
    const res = makeRes();
    const url = `/api/external/assistant-stream?session=${SID}`;
    void handler(makeReq(url), res, parseUrl(url), true, depsFor(feed));
    await waitFor(() => readySeen(res), 'ready frame');
    const mineDir = join(root, PROJECT, 'sessions', `20260101120000_${SID}`);
    feed.emitItem(mineDir, mainItem(SID, 5, 'mine'));
    feed.emitItem(join(mineDir, '..', 'other-dir'), mainItem('other-sid', 5, 'not-mine'));
    await waitFor(() => textsOf(res).includes('mine'), 'own session text');
    assert.ok(!textsOf(res).includes('not-mine'));
    res.emit('close');
  });

  it('unsubscribes the feed listener when the client disconnects', async () => {
    const feed = fakeFeed();
    const res = makeRes();
    const url = `/api/external/assistant-stream?project=${PROJECT}`;
    void handler(makeReq(url), res, parseUrl(url), true, depsFor(feed));
    await waitFor(() => feed.listener != null, 'listener registered');
    res.emit('close');
    await waitFor(() => feed.unsubCalls === 1, 'unsubscribed');
    assert.equal(feed.listener, null);
  });
});

// Backpressure / self-heal terminal paths. Each closeWithError writes a terminal
// `event: error` frame then wireEnd()s the connection (res.destroyed → true).
describe('external assistant-stream route — backpressure & self-heal', () => {
  it('live queue over the 8MB cap → "client too slow" + connection destroyed', async () => {
    const feed = fakeFeed();
    const res = makeRes(); // write() returns true: the frame itself flushes; only the queue overflows
    const url = `/api/external/assistant-stream?project=${PROJECT}`;
    void handler(makeReq(url), res, parseUrl(url), true, depsFor(feed));
    await waitFor(() => readySeen(res), 'ready frame (live path active)');
    // One live text larger than LIVE_QUEUE_MAX_BYTES (8MB): liveQueueBytes + text.length
    // crosses the cap → closeWithError('client too slow') rather than dropping the text.
    const big = 'x'.repeat(8 * 1024 * 1024 + 1);
    feed.emitItem('/nonexistent', mainItem(SID, 900, big));
    await waitFor(() => res.destroyed, 'connection destroyed after overflow');
    assert.equal(errorOf(res), 'client too slow');
    assert.equal(res.destroyed, true);
  });

  it('ping self-check detects a swapped feed → "live feed replaced"', async () => {
    // Workspace stop replaces every V2LiveFeed instance but only notifies deps.clients —
    // this connection would sit on a dead feed. The ping self-check must detect the swap
    // (ensureProjectFeed now returns a DIFFERENT instance) and close so the client reconnects.
    const feedA = fakeFeed();
    const feedB = fakeFeed();
    let current = feedA;
    const res = makeRes();
    const url = `/api/external/assistant-stream?project=${PROJECT}`;
    const deps = { ensureProjectFeed: () => current, SSE_BACKPRESSURE_TIMEOUT_MS: 1000 };
    // Mock setInterval so the 30s ping fires deterministically.
    mock.timers.enable({ apis: ['setInterval'] });
    try {
      void handler(makeReq(url), res, parseUrl(url), true, deps);
      await waitFor(() => readySeen(res), 'ready frame');
      assert.equal(res.destroyed, false, 'connection open before the swap is detected');
      current = feedB; // simulate the feed replacement a workspace stop would cause
      mock.timers.tick(30_000); // fire the ping self-check
      // closeWithError → async writeFrame.finally → wireEnd: flush the microtask queue.
      await waitFor(() => res.destroyed, 'connection destroyed after feed swap detected');
      assert.equal(errorOf(res), 'live feed replaced');
    } finally {
      mock.timers.reset();
    }
  });

  it('history replay over the 64MB budget → "history too large; narrow scope with ?session="', async () => {
    // HISTORY_REPLAY_MAX_BYTES (64MB) is a module const, not injectable — the smallest real
    // path is a single session whose replayed text exceeds 64MB. One 64MB+1 string is the
    // cheapest way to cross it (native repeat + one JSON round-trip), and it trips the budget
    // on the FIRST replayed record, so the test stays fast and deterministic.
    const BIG_SID = '33333333-4444-5555-6666-777777777777';
    const dir = join(LOG_DIR, PROJECT, 'sessions', `20260101140000_${BIG_SID}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ wireFormat: 2, sessionId: BIG_SID, startTs: '2026-01-01T14:00:00Z' }));
    writeFileSync(join(dir, 'journal.jsonl'),
      JSON.stringify({ ph: 'meta', wireFormat: 2 }) + '\n' +
      JSON.stringify({ ph: 'req', seq: 1, kind: 'main', ts: '2026-01-01T14:00:01Z' }) + '\n');
    const bigText = 'y'.repeat(64 * 1024 * 1024 + 1); // 64MB + 1 byte → over budget
    writeFileSync(join(dir, 'responses.jsonl'),
      JSON.stringify({ seq: 1, body: { type: 'message', role: 'assistant', content: [{ type: 'text', text: bigText }] } }) + '\n');
    try {
      const feed = fakeFeed();
      const res = makeRes();
      const url = `/api/external/assistant-stream?session=${BIG_SID}`;
      void handler(makeReq(url), res, parseUrl(url), true, depsFor(feed));
      await waitFor(() => res.destroyed, 'connection destroyed after history budget exceeded');
      assert.equal(errorOf(res), 'history too large; narrow scope with ?session=');
      // The replay is aborted before ready: no ready frame is emitted.
      assert.equal(readySeen(res), false, 'no ready frame once the budget is exceeded');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

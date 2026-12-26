/**
 * Wire v3 (V3.S2) — request-list metadata rows.
 *
 * A row is a journal fold (req + done by seq) plus two body-derived fields
 * (typeTag, cacheLoss) computed in a bounded streaming Pass B over exactly the
 * windowed members: bodies are materialized one at a time, classified, and
 * dropped — the wire carries rows only (~1.3KB each vs full entries).
 *
 * Two DELIBERATE classification divergences from the legacy full-entry list
 * (both more correct; pinned in packages/app/test/v2-meta-rows.test.js, declared in
 * history.md):
 *  - membership is the journal fold — a SUPERSET of the synthesizer's output
 *    (conv-gapped crash-orphans get a row; their detail fetch answers 404 and
 *    typeTag stays journal-derived);
 *  - mainAgent is `kind==='main' && !meta.leader` — the isMain semantics the
 *    mainAgentRing already pinned, dropping "main-looking" sub/misc bodies.
 */
import { captureSource, validateSource, changed, matchesRequest } from './read-boundary.js';
import { orderedEpoch, orderedLines, orderedEvents, UnorderedReplay } from './ordered-replay.js';
import { frameBuilder } from './cold-frames.js';
import { isSupportedWireFormat } from './layout.js';
import { openIndexedEpoch } from './native-index.js';
import { ColdLane } from './cold-worker.js';
import { channel } from 'node:diagnostics_channel';
import { readFileSync, statSync, closeSync } from 'node:fs';
import { join, basename } from 'node:path';
import { readJsonlTolerant } from './replay.js';
import { iterateJsonlLines } from './jsonl-read.js';
import { SessionSynthesizer, readV2SingleEntry, iterateV2Items, findTeammateSessionDirs, scanV2Descriptors, buildDescriptorTsSeed } from './adapter.js';
import { SingleFlight } from './singleflight.js';
import { reportSwallowed } from '../../lib/error-report.js';
import { classifyRequest, withAgentNameSubType } from '@ccv/core/requestType';

// KEEP IN SYNC: server/lib/v2/adapter.js itemKey — (sessionId, seq) identity.
const itemKey = (sessionId, seq) => `${sessionId}\x00${seq}`;

const CACHE_TTL_MS = 5 * 60 * 1000;

/** KEEP IN SYNC: src/utils/helpers.js stripPrivateKeys. */
function stripPrivateKeys(obj) {
  if (Array.isArray(obj)) return obj.map(stripPrivateKeys);
  if (obj && typeof obj === 'object') {
    const result = {};
    for (const key of Object.keys(obj)) {
      if (key.startsWith('_')) continue;
      result[key] = stripPrivateKeys(obj[key]);
    }
    return result;
  }
  return obj;
}

/**
 * KEEP IN SYNC: src/utils/helpers.js _computeCacheLoss (that module cannot be
 * imported server-side — SVG/i18n dependency chain). One deliberate fix: the
 * client computes the ttl gap as `stringTs - stringTs` (NaN, so its ttl branch
 * never fires); here the timestamps are parsed — pinned in the unit test.
 */
export function computeCacheLoss(prevEntry, currEntry) {
  const gap = Date.parse(currEntry.timestamp) - Date.parse(prevEntry.timestamp);
  if (gap > CACHE_TTL_MS) return { reason: 'ttl', reasons: ['ttl'] };
  const prev = stripPrivateKeys(prevEntry.body);
  const curr = stripPrivateKeys(currEntry.body);
  if (!prev || !curr) return { reason: 'key_change', reasons: ['key_change'] };
  const reasons = [];
  if (prev.model !== curr.model) reasons.push('model_change');
  if (JSON.stringify(prev.system) !== JSON.stringify(curr.system)) reasons.push('system_change');
  if (JSON.stringify(prev.tools) !== JSON.stringify(curr.tools)) reasons.push('tools_change');
  const prevMsgs = prev.messages || [];
  const currMsgs = curr.messages || [];
  if (currMsgs.length < prevMsgs.length) {
    reasons.push('msg_truncated');
  } else {
    const prefixLen = Math.min(prevMsgs.length, currMsgs.length);
    let prefixMatch = true;
    for (let j = 0; j < prefixLen; j++) {
      if (JSON.stringify(prevMsgs[j]) !== JSON.stringify(currMsgs[j])) { prefixMatch = false; break; }
    }
    if (!prefixMatch) reasons.push('msg_modified');
  }
  if (reasons.length === 0) reasons.push('key_change');
  return { reason: reasons[0], reasons };
}

function readMeta(dir) {
  try { return JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf-8')); } catch { return null; }
}

function requireVersion(version) {
  if (!isSupportedWireFormat(version)) {
    throw Object.assign(new Error('Unsupported session wire format'), { code: 'CCV_UNSUPPORTED_WIRE' });
  }
}

function captureSources(sessionDir) {
  const meta = readMeta(sessionDir);
  const team = meta?.leader ? [] : findTeammateSessionDirs(sessionDir, meta?.sessionId);
  return [captureSource(sessionDir, meta), ...team.map(({ dir, leader }) =>
    ({ ...captureSource(dir, readMeta(dir)), leader }))];
}

/** Fold one session dir's journal into row skeletons (no bodies touched). */
function foldDir(source, requests, completions) {
  const { dir } = source;
  const meta = readMeta(dir);
  requireVersion(meta?.wireFormat);
  const isTeammateDir = !!(meta && meta.leader);
  const sessionId = (meta && meta.sessionId) || basename(dir);
  const reqs = new Map();
  const dones = new Map();
  for (const line of readJsonlTolerant(join(dir, 'journal.jsonl'), { source: source.journal })) {
    if (line?.ph === 'meta') requireVersion(line.wireFormat);
    if (!Number.isSafeInteger(line?.seq)) continue;
    if (line.ph === 'req' && !reqs.has(line.seq)) reqs.set(line.seq, line);
    else if (line.ph === 'done' && !dones.has(line.seq)) dones.set(line.seq, line);
  }
  requests?.set(dir, reqs);
  if (completions) for (const done of dones.values()) completions.push(done);
  const rows = [];
  for (const [seq, r] of reqs) {
    const d = dones.get(seq);
    const usage = d && d.usage ? {
      input_tokens: d.usage.in || 0,
      output_tokens: d.usage.out || 0,
      cache_read_input_tokens: d.usage.cr || 0,
      cache_creation_input_tokens: d.usage.cw || 0,
    } : null;
    rows.push({
      seq,
      sessionId,
      timestamp: r.ts || '',
      url: r.url || '',
      method: r.method || 'POST',
      // V3.S5 assembler inputs: which conv channel this request's messages
      // live in, and whether its event was a snapshot (checkpoint marker).
      conv: r.conv,
      evt: r.evt,
      kind: r.kind || 'misc',
      mainAgent: r.kind === 'main' && !isTeammateDir,
      // v1 entry contract (adapter.js:427): teammate = agentName string | true
      teammate: isTeammateDir ? ((meta.leader && meta.leader.agentName) || true) : undefined,
      // Wire agent identity (x-claude-code-agent-id) persisted on the journal
      // req line — the display name for native teammates (see agent-id.js).
      agent: r.agent,
      model: r.model,
      proxyUrl: r.proxy && r.proxy.url ? r.proxy.url : undefined,
      // proxyRole: which role (main/subagent/teammate) the rewrite applied to; only present
      // on rewritten requests (spread-gated, same as proxyUrl). Row-level consumers TBD.
      proxyRole: r.proxy && r.proxy.role ? r.proxy.role : undefined,
      status: d && typeof d.http === 'number' ? d.http : undefined,
      duration: d && typeof d.dur === 'number' ? d.dur : undefined,
      usage,
      inProgress: !d,
      typeTag: null,   // Pass B
      cacheLoss: null, // Pass B
      // Internal seed-validation field (stripped before return): the journal's recorded wire
      // message count after this request. Used to verify the seed target's replayed count matches
      // the journal — a conv line whose journal req is missing (a write-order crash orphan) would
      // otherwise produce a seed shorter than the client's assembled state (a WRONG seed, worse
      // than none).
      _msgTo: typeof r.msgTo === 'number' ? r.msgTo : null,
    });
  }
  return rows;
}

/**
 * Rebuild the leader main conversation's positional ts timeline for the window's first mainAgent
 * row, by replaying the leader session's dedup-ordered main descriptors. Uses the conv-replay
 * `count` (NOT the journal msgTo) so the result matches the client's conv replay even when a conv
 * line is missing. KEEP IN SYNC: adapter.js buildDescriptorTsSeed.
 *
 * Better no seed than a wrong one: a row is the journal fold's SUPERSET — a request whose conv
 * event never landed (a crash-orphan) produces NO descriptor (the synthesizer gates it), yet its
 * row is still fed to the client's accumulator. When the target row has no exact descriptor the
 * server and client timelines have already diverged (the client applied conv lines the server
 * skipped), so we withhold the seed rather than risk a misaligned one. Same for any main
 * descriptor with a non-integer count.
 *
 * @param {string} sessionDir - leader session dir
 * @param {object} targetRow - the window's first mainAgent row
 * @returns {Promise<{tsSeed: (string|null)[], genTsSeed: (string|null)[]}|null>}
 */
async function buildLeaderTsSeed(sessionDir, targetRow, snapshots, sources) {
  const scan = await scanV2Descriptors(sessionDir, { snapshots, sources });
  const seed = buildDescriptorTsSeed(scan.recs, itemKey(targetRow.sessionId, targetRow.seq));
  return seed ? { tsSeed: seed.tsSeed, genTsSeed: seed.genTsSeed } : null;
}

/**
 * Read the request-list metadata rows for a session (leader + folded
 * teammates), windowed like the entry list: dedup timestamp|url last-wins →
 * `before` filter → tail-`limit`. Pass B streams the window members' bodies
 * once to attach typeTag/cacheLoss.
 *
 * @param {string} sessionDir
 * @param {{limit?: number, before?: string|null, since?: string|null, passB?: boolean, stampCheckpointTs?: boolean}} [opts] -
 *   passB:false skips body classification (live increments send rows first
 *   and re-send corrections once Pass B / the next request lands);
 *   `since` (review P1-2) scopes an incremental reconnect to the delta window
 *   — without it every mobile reconnect re-transmits the full session;
 *   stampCheckpointTs attaches the positional ts seed to the window's first
 *   mainAgent row (chat cold-load only)
 * @returns {Promise<{rows: object[], totalCount: number, hasMore: boolean, oldestTimestamp: string}>}
 */
export async function readV2RequestsMeta(sessionDir, opts = {}) {
  const limit = opts.limit || 0;
  const before = opts.before || null;
  const since = opts.since || null;
  const sources = opts.sources ?? captureSources(sessionDir);
  // k-way ordering parity: same (ts, sessionId, seq) comparator as iterateV2Items
  const all = sources.flatMap(source => foldDir(source, opts.requests, opts.completions));
  all.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : a.seq - b.seq));

  // dedup timestamp|url last-wins (nokey rows key on seq — stable, unlike array index)
  const dedup = new Map();
  for (const row of all) {
    const key = row.timestamp && row.url ? `${row.timestamp}|${row.url}` : `__nokey_${row.sessionId}_${row.seq}`;
    dedup.set(key, row);
  }
  let rows = [...dedup.values()];
  if (before) rows = rows.filter((r) => r.timestamp && r.timestamp < before);
  const totalCount = rows.length;
  let hasMore = false;
  if (limit > 0 && rows.length > limit) {
    hasMore = true;
    rows = rows.slice(rows.length - limit);
  }
  const oldestTimestamp = rows.length > 0 ? rows[0].timestamp : '';

  // Positional ts seed for the folded prefix (v3 cold-load only). The seed rides on the
  // window's first mainAgent row; the client v3 assembler carries it onto the assembled entry,
  // which the same applyBatchEntryTimestamps consumes. The timeline comes from the leader's
  // descriptor scan (conv-replay counts — identical to the v2 seed source), NOT the journal
  // msgTo, so it stays aligned with the client's conv replay even when a conv line is missing.
  // v3 mainAgent (kind==='main' && !leader) matches the descriptor isMain semantics exactly.
  const snapshots = process.env.CCV_COLD_REUSE === 'off' ? undefined : new Map();
  if (opts.stampCheckpointTs && hasMore && !before) {
    // Target = the window's first STATE-BEARING mainAgent row (r.conv truthy). A conv-less main
    // row (a heartbeat / countTokens probe — hollow entry) has no conversation state, so the
    // client's accumulator would be empty when it arrives; a seed stamped on it would be consumed
    // at count=0 and break the messages[0]._timestamp === stableId invariant (mirrors the v2
    // adapter's isOrganicCheckpoint gate — "conv-less main must never carry the seed").
    const target = rows.find((r) => r.mainAgent === true && r.conv);
    if (target) {
      const seed = await buildLeaderTsSeed(sessionDir, target, snapshots, sources);
      // Crash-orphan guard: the journal's recorded wire count (msgTo) must equal the seed's
      // replayed length. A conv line whose journal req is missing (a write-order crash orphan)
      // produces a seed SHORTER than the client's assembled state — withhold rather than risk it.
      if (seed && typeof target._msgTo === 'number' && seed.tsSeed.length !== target._msgTo) {
        // do not stamp — the timeline has already diverged from the client's conv replay.
      } else if (seed) {
        target.tsSeed = seed.tsSeed; target.generatedTsSeed = seed.genTsSeed;
      }
    }
  }

  // Emission-time since filter (mirrors selectV2Window: applied after the
  // window selection; nokey rows always resend — the legacy contract).
  if (since) rows = rows.filter((r) => !r.timestamp || r.timestamp >= since);

  if (opts.passB !== false && rows.length > 0) {
    await attachBodyFields(sessionDir, rows, snapshots, opts.mainAgentRing, sources);
  }
  // Strip the internal seed-validation field — the client never sees it.
  for (const r of rows) delete r._msgTo;
  if (!opts.sources) for (const source of sources) validateSource(source);
  return { rows, totalCount, hasMore, oldestTimestamp };
}

// In-flight coalescing for the v3 cold reads (review P2-b): a reconnect storm
// is N tabs hitting the same sessionDir at once — without this each ran its
// own full journal fold + Pass B + conv-file reads. cached:false — /events is
// a live-attach caller (S10b F5b: a stale TTL window would widen the
// cold-load→attach broadcast-loss gap), so callers only JOIN in-flight runs.
const _coldBundleFlight = new SingleFlight({ ttlMs: 0 });
const metrics = channel('ccv.cold');
const workerLane = new ColdLane();
// Distinct positions cannot share results. Serialize large replays per
// process to keep a burst of resume/refresh requests from multiplying RSS.
const largeLane = new ColdLane((dir, options, signal) =>
  computeColdBundle(dir, { ...options, signal }));

function largeInput(sources) {
  let size = 0;
  for (const source of sources) {
    size += (source.journal?.size || 0) + (source.responses?.size || 0);
    for (const c of source.channels) for (const file of c.epochs) size += file.size;
  }
  return size >= (8 << 20);
}

/**
 * The complete v3 cold read for one /events connection: windowed rows +
 * native conv/responses payloads, single-flighted per (dir, window). The
 * returned `native.convSeqs` is the conv coverage the /events attach buffer
 * uses to avoid double-replaying conv lines (see attach-buffer.js).
 */
export async function readV2ColdBundle(sessionDir, {
  limit = 0, since = null, stampCheckpointTs = false, signal, stream = false,
} = {}) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      const sources = captureSources(sessionDir);
      if (stream && !sources[0].journal) throw changed();
      const options = { limit, since, stampCheckpointTs, sources, stream };
      // A late subscriber can only join when its own attach buffer covers
      // everything after this exact set of file positions.
      const large = largeInput(sources);
      const worker = process.env.CCV_COLD_WORKER;
      const direct = jobSignal => large
        ? largeLane.request(sessionDir, options, jobSignal)
        : _coldBundleFlight.run(JSON.stringify([sessionDir, options]),
          () => computeColdBundle(sessionDir, options), { cached: false });
      const result = await (worker === 'force' || (worker === 'auto' && large)
        ? workerLane.request(sessionDir, options, signal, direct) : direct(signal));
      signal?.throwIfAborted();
      for (const source of sources) validateSource(source);
      return stream ? { ...result, sources } : result;
    } catch (err) {
      if (err.code !== 'CCV_SOURCE_CHANGED' || attempt >= 2) throw err;
      metrics.publish({ coldRetry: attempt + 1 });
      await new Promise(resolve => setTimeout(resolve, 10 * (attempt + 1)));
    }
  }
}

export async function computeColdBundle(sessionDir, {
  limit, since, stampCheckpointTs, sources = captureSources(sessionDir), stream = false, signal,
}, send) {
  const start = performance.now();
  const deferred = stream && process.env.CCV_COLD_STREAM !== 'off' &&
    (process.env.CCV_COLD_STREAM === 'force' || largeInput(sources));
  if (deferred && !since && sources.length === 1 && orderedEpoch(sources[0]) &&
      !['auto', 'force', 'shadow'].includes(process.env.CCV_NATIVE_INDEX)) {
    try {
      const result = await orderedCold(sources[0], limit, stampCheckpointTs, signal);
      validateSource(sources[0]);
      if (metrics.hasSubscribers) metrics.publish({ rows: result.meta.rows.length, ordered: true,
        replayMs: performance.now() - start, deferred, mode: sources[0].mode });
      return result;
    } catch (err) {
      if (!(err instanceof UnorderedReplay)) throw err;
      metrics.publish({ orderedFallback: true });
    }
  }
  const mainAgentRing = [];
  const requests = new Map();
  const meta = await readV2RequestsMeta(sessionDir, { limit, since, stampCheckpointTs, mainAgentRing, sources, requests });
  if (stream && sources.length > 1) {
    // The tail window may contain only teammates. In that case the first
    // leader page must still include the complete active leader tail.
    let next = 0;
    for (const seq of requests.get(sessionDir).keys()) next = Math.max(next, seq + 1);
    meta.leaderNextSeq = next;
  }
  signal?.throwIfAborted();
  const middle = performance.now();
  const native = await readV2NativeCold(sessionDir, meta.rows, send, { sources, requests, deferred });
  for (const source of sources) validateSource(source);
  if (metrics.hasSubscribers) metrics.publish({ rows: meta.rows.length,
    metaMs: middle - start, framesMs: performance.now() - middle, deferred, mode: sources[0].mode });
  return { meta, native, mainAgentRing };
}

/**
 * Wire v3 (V3.S4) cold native lines for the flagged client's assembler:
 * per conv channel, raw lines from the LAST snapshot at-or-before the
 * window's oldest seq (per session) through the end; responses lines for
 * exactly the window member seqs. Lines are forwarded verbatim (string
 * concat after validation, preserving the original JSON encoding).
 *
 * ASYNC with event-loop yields (review P1-4): a large session's conv files
 * total tens of MB — reading and snapshot-scanning them in one synchronous
 * stretch blocks every connected client for the duration of the cold load.
 *
 * @param {string} sessionDir - leader dir (teammate dirs folded like the rows)
 * @param {object[]} rows - the window rows (readV2RequestsMeta output)
 * @returns {Promise<{convPayloads: Array<string|object>, respPayloads: Array<string|object>,
 *   convSeqs: Map<string, {seqs: Set<number>, baseSeq: number}>}>}
 *   JSON payloads or deferred ranges for `v3_conv` / `v3_resp` SSE frames, plus the
 *   conv-line coverage keyed `${sessionId}\x00${channel}` — used by the /events
 *   attach buffer to skip replaying a v3_conv frame the cold bundle already
 *   carried (client conv replay is NOT idempotent; see attach-buffer.js).
 */
export async function readV2NativeCold(sessionDir, rows, send, {
  sources = captureSources(sessionDir), requests, deferred = false,
} = {}) {
  const yieldLoop = () => new Promise((resolve) => setImmediate(resolve));
  const minSeqBySession = new Map();
  const memberSeqsBySession = new Map();
  for (const r of rows) {
    const cur = minSeqBySession.get(r.sessionId);
    if (cur === undefined || r.seq < cur) minSeqBySession.set(r.sessionId, r.seq);
    let set = memberSeqsBySession.get(r.sessionId);
    if (!set) { set = new Set(); memberSeqsBySession.set(r.sessionId, set); }
    set.add(r.seq);
  }
  const convPayloads = [];
  const respPayloads = [];
  const convSeqs = new Map();
  for (const source of sources) {
    const { dir, channels, responses } = source;
    const sessionId = readMeta(dir)?.sessionId || basename(dir);
    const minSeq = minSeqBySession.get(sessionId);
    if (minSeq === undefined) continue;
    const members = memberSeqsBySession.get(sessionId);
    const reqs = requests?.get(dir);
    let work = 0, offset, bytes;
    const onLine = (start, size) => { offset = start; bytes = size; };
    for (const { key, epochs } of channels) {
      const frames = frameBuilder({ sessionId, channel: key }, deferred);
      const seqs = new Set();
      const kinds = new Map();
      let baseSeq = Infinity;
      for (const file of epochs) {
        const indexed = epochs.length === 1 && key === 'main' &&
          statSync(file.path, { throwIfNoEntry: false })?.size === file.size
          ? await openIndexedEpoch(file.path, minSeq) : null;
        let jsOffset = 0;
        try {
          if (indexed && statSync(file.path, { throwIfNoEntry: false })?.size !== file.size) throw changed();
          // Rust finds syntactic snapshots. Only the captured journal can
          // authorize a nonzero seek (a crash may leave an orphan snapshot).
          let startOffset = indexed?.startOffset ?? 0;
          if (startOffset && reqs) {
            const probe = iterateJsonlLines(file.path, { ...indexed, source: file, chunkBytes: 65536 });
            try {
              const ev = JSON.parse(probe.next().value);
              const req = reqs.get(ev?.seq);
              if (ev?.t !== 'snapshot' || ev.seq > minSeq || req?.evt !== 'snapshot' ||
                  !matchesRequest(req, ev, key, file.epoch)) startOffset = 0;
            } catch (err) {
              if (!(err instanceof SyntaxError)) throw err;
              startOffset = 0;
            } finally { probe.return(); }
          }
          for (const raw of iterateJsonlLines(file.path, { ...indexed, startOffset, source: file, onLine })) {
            work += raw.length;
            if (work >= 2 ** 20) { work = 0; await yieldLoop(); }
            let ev;
            try { ev = JSON.parse(raw); } catch { continue; } // isolate torn lines
            if (!Number.isSafeInteger(ev?.seq)) continue;
            const req = reqs?.get(ev.seq);
            if (reqs && !matchesRequest(req, ev, key, file.epoch)) continue;
            if (ev.t === 'snapshot' && ev.seq <= minSeq) {
              jsOffset = offset;
              frames.reset();
              seqs.clear();
              kinds.clear();
              baseSeq = Infinity;
            }
            seqs.add(ev.seq);
            baseSeq = Math.min(baseSeq, ev.seq);
            if (ev.t === 'ctl') {
              if (!kinds.has(ev.seq)) kinds.set(ev.seq, new Set());
              kinds.get(ev.seq).add(ev.op);
            }
            frames.add(raw, file, offset, bytes);
          }
          if (indexed?.shadowOffset != null) metrics.publish({ nativeShadowMatch: indexed.shadowOffset === jsOffset });
        } finally {
          if (indexed) closeSync(indexed.fd);
        }
        await yieldLoop();
      }
      await frames.drain('convPayloads', convPayloads, send);
      convSeqs.set(itemKey(sessionId, key), { seqs, kinds, baseSeq: baseSeq === Infinity ? 0 : baseSeq });
    }
    const frames = frameBuilder({ sessionId }, deferred);
    if (responses) {
      for (const raw of iterateJsonlLines(responses.path, { source: responses, onLine })) {
        work += raw.length;
        if (work >= 2 ** 20) { work = 0; await yieldLoop(); }
        let resp;
        try { resp = JSON.parse(raw); } catch { continue; }
        if (!members.has(resp?.seq)) continue;
        const req = reqs?.get(resp.seq);
        if (req?.rid && resp.rid && resp.rid !== req.rid) continue;
        frames.add(raw, responses, offset, bytes);
      }
    }
    await frames.drain('respPayloads', respPayloads, send);
    await yieldLoop();
  }
  return { convPayloads, respPayloads, convSeqs };
}

/**
 * Bounded streaming Pass B: materialize exactly the rows' bodies (one at a
 * time), classify typeTag with one-entry lookahead (classifyRequest's
 * Preflight/Plan detection reads nextReq), compute cacheLoss against the
 * retained previous mainAgent body, then drop the body.
 */
async function attachBodyFields(sessionDir, rows, snapshots, mainAgentRing, sources, items) {
  const targets = mainAgentRing ? rows.filter(r => r.mainAgent && !r.inProgress).slice(-3) : [];
  const details = new Map(targets.map(r => [itemKey(r.sessionId, r.seq), null]));
  const rowByKey = new Map(rows.map((r) => [itemKey(r.sessionId, r.seq), r]));
  const materialize = (sessionId, seq) => rowByKey.has(itemKey(sessionId, seq));
  let pending = null;      // { row, entry, isMain } awaiting its nextReq for classify
  let prevMainFull = null; // previous mainAgent full-body entry (cacheLoss)
  let n = 0;
  const finish = (slot, nextEntry) => {
    const { row, entry } = slot;
    try {
      row.typeTag = withAgentNameSubType(classifyRequest(entry, nextEntry), entry);
    } catch (err) {
      // Diagnostic-worthy (a throw silently mis-tags the row; the live path
      // reports the same failure) — CLAUDE.md swallow rule.
      reportSwallowed('v2-meta.row-classify', err);
      row.typeTag = null; // journal-derived kind still renders
    }
    // Authoritative synthesis-level markers. mainAgent stays KIND-derived
    // (item.isMain = journal kind==='main' && !leader) like foldDir and the
    // live rows — entry.mainAgent re-derives from the blob-backfilled body
    // and mis-tags a main-shaped countTokens probe as true, which would merge
    // its turn into the chat after a cold reload (2026-07-16 review P1).
    row.mainAgent = slot.isMain === true;
    if (entry.teammate) row.teammate = entry.teammate;
    if (entry.body && entry.body.model) row.model = entry.body.model;
    if (row.mainAgent) {
      const usage = entry.response?.body?.usage;
      const cacheCreate = usage?.cache_creation_input_tokens || 0;
      const cacheRead = usage?.cache_read_input_tokens || 0;
      if (prevMainFull && cacheCreate > 0 && cacheCreate > cacheRead) {
        try { row.cacheLoss = computeCacheLoss(prevMainFull, entry); } catch (err) { reportSwallowed('v2-meta.row-cacheloss', err); }
      }
      prevMainFull = entry;
    }
  };
  for await (const item of items ?? iterateV2Items(sessionDir, { materialize, snapshots, sources })) {
    const row = rowByKey.get(itemKey(item.sessionId, item.seq));
    if (!row) continue;
    // main deltas carry only their appended slice — classification and
    // cacheLoss need the full replayed state (stateRef aliases it transiently)
    let entry = item.entry;
    if (row.mainAgent && item.stateRef && entry.body) {
      entry = { ...entry, body: { ...entry.body, messages: item.stateRef } };
    }
    // Match readV2SingleEntry's delta promotion, in window order. No previous
    // main is required by the SSE KV/context consumers.
    const key = itemKey(item.sessionId, item.seq);
    if (details.has(key) && item.isMain && process.env.CCV_COLD_RING !== 'off') {
      const full = item.stateRef && !entry._isCheckpoint
        ? { ...entry, _isCheckpoint: true, _totalMessageCount: item.stateRef.length } : entry;
      details.set(key, JSON.stringify(full));
    }
    if (pending) finish(pending, entry);
    pending = { row, entry, isMain: item.isMain };
    if (++n % 20 === 0) await new Promise((resolve) => setImmediate(resolve));
  }
  if (pending) finish(pending, null);
  for (const target of targets) {
    const raw = details.get(itemKey(target.sessionId, target.seq)) ??
      (await readV2SingleEntry(sessionDir, { ...target, sources }))?.entry;
    if (raw) mainAgentRing.push(raw);
  }
}

// One parse feeds descriptor counts, classification and wire ranges. Keep
// the entire descriptor timeline: a later snapshot recovers message text
// but cannot reconstruct the first timestamp of a folded prompt.
async function orderedCold(source, limit, stampCheckpointTs, signal) {
  const { dir, responses } = source;
  const sources = [source], requests = new Map(), completions = [];
  const meta = await readV2RequestsMeta(dir, { limit, sources, requests, completions, passB: false });
  const reqs = requests.get(dir);
  if (!meta.rows.length || meta.totalCount !== reqs.size || !meta.rows[0].mainAgent) throw new UnorderedReplay();
  for (const req of reqs.values()) {
    if (req.kind !== 'main' || req.conv !== 'main' || req.boundary === 'compact' ||
        (req.evt !== 'append' && req.evt !== 'snapshot')) throw new UnorderedReplay();
  }
  const { sessionId, seq: min } = meta.rows[0];
  const selected = new Set(meta.rows.map(r => r.seq));
  const full = new SessionSynthesizer(dir, { deferMs: 0, materialize: (_, seq) => selected.has(seq) });
  const descriptor = new SessionSynthesizer(dir, { deferMs: 0, descriptorOnly: true });
  const conv = frameBuilder({ sessionId, channel: 'main' }, true);
  const resp = frameBuilder({ sessionId }, true);
  for (const done of completions) full.ingestJournalLine(done);
  if (responses) {
    for await (const { value, raw, start, bytes } of orderedLines(responses)) {
      signal?.throwIfAborted();
      if (!selected.has(value?.seq)) continue;
      const req = reqs.get(value.seq);
      if (req.rid && value.rid && req.rid !== value.rid) continue;
      if (!full._responses.has(value.seq)) full._responses.set(value.seq, raw);
      resp.add(raw, responses, start, bytes);
    }
  }
  const file = orderedEpoch(source);
  const recs = [], mainAgentRing = [];
  const coverage = { seqs: new Set(), kinds: new Map(), baseSeq: 0 };
  async function* items() {
    for await (const { value, raw, start, bytes, req, record } of orderedEvents(file, reqs, descriptor)) {
      signal?.throwIfAborted();
      if (value.t === 'snapshot' && req.seq <= min) {
        conv.reset();
        coverage.seqs.clear();
        coverage.baseSeq = req.seq;
      }
      coverage.seqs.add(req.seq);
      conv.add(raw, file, start, bytes);
      if (stampCheckpointTs && meta.hasMore && req.seq <= min) recs.push(record);
      full.ingestConvLine('main', value);
      full.ingestJournalLine(req);
      yield* full.drain();
    }
  }
  await attachBodyFields(dir, meta.rows, undefined, mainAgentRing, sources, items());
  if (recs.length) {
    const seed = buildDescriptorTsSeed(recs, itemKey(sessionId, min));
    if (seed && seed.tsSeed.length === reqs.get(min).msgTo) {
      meta.rows[0].tsSeed = seed.tsSeed;
      meta.rows[0].generatedTsSeed = seed.genTsSeed;
    }
  }
  const native = { convPayloads: [], respPayloads: [], convSeqs: new Map([[itemKey(sessionId, 'main'), coverage]]) };
  await conv.drain('convPayloads', native.convPayloads);
  await resp.drain('respPayloads', native.respPayloads);
  return { meta, native, mainAgentRing };
}

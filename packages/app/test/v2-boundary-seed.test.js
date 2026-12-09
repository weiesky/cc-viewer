/**
 * journal boundary → positional ts-seed wiring (/clear, /compact, replace-tail).
 *
 * The seed layer itself is pinned elsewhere (v2-checkpoint-ts-seed.test.js,
 * v2-meta-rows-seed.test.js, checkpoint-ts.test.js). THIS file pins the
 * END-TO-END wiring underneath it:
 *
 *   ConversationStore.ingest (server/lib/v2/conversation-store.js)
 *     → journal req line `boundary` ('clear' | 'compact' | 'replace-tail')
 *     → descriptor mapping (adapter.js buildDescriptorTsSeed:
 *         postClear = boundary === 'clear', compact = boundary === 'compact')
 *     → replayPositionalTimeline (checkpoint-ts.js)
 *     → v2 window head _tsSeed / _generatedTsSeed and v3 row tsSeed /
 *       generatedTsSeed (both stamped only with stampCheckpointTs:true).
 *
 * Boundary semantics being pinned:
 *  - /clear RESETS the timeline: the new conversation starts at the clear
 *    request; no pre-clear timestamp may enter the seed.
 *  - /compact TRUNCATES but does not reset: surviving positions keep their
 *    first-carrier ts, post-compact growth takes the new requests' ts. (If the
 *    boundary mapping were lost, the bigDrop heuristic would treat the shrunken
 *    summary wire as a whole-session reset and flatten the seed to one ts.)
 *  - replace-tail is NOT a client boundary: the seed keeps the first-carrier
 *    timeline. (If it were mapped to postClear, the seed would reset to the
 *    replace-tail ts.)
 *  - regression: /clear still resets when the post-clear wire is at least half
 *    of the old wire's length — the bigDrop heuristic can never fire there, so
 *    only the journal boundary can reset the timeline.
 *
 * Data safety: every fixture lives in a mkdtemp dir; nothing touches a real
 * CCV_LOG_DIR.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { V2Writer } from '../server/lib/v2/v2-writer.js';
import { readV2WindowedEntries } from '../server/lib/v2/adapter.js';
import { readV2RequestsMeta } from '../server/lib/v2/meta-rows.js';
import { streamRawEntriesAsync } from '../server/lib/log-stream.js';
import { resolveSessionDirName } from '../server/lib/v2/session-select.js';
import { _resetForTest } from '@ccv/core/error-report';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ccv-v2boundary-')); _resetForTest(); });
afterEach(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });

const PROJECT = 'proj';
const SID = 'c1234567-89ab-4cde-8f01-23456789abcd';
const userIdOf = (sid) => JSON.stringify({ device_id: 'd', account_uuid: 'a', session_id: sid });
const textMsg = (role, text) => ({ role, content: [{ type: 'text', text }] });

const SYSTEM = [{ type: 'text', text: 'You are Claude Code, the official CLI.' }];
// >5 tools with Edit+Bash+Task — satisfies isMainAgentRequest's tool triad, so
// the fixture requests are classified as main-conversation traffic.
const TOOLS = [
  { name: 'Edit', input_schema: {} }, { name: 'Bash', input_schema: {} },
  { name: 'Task', input_schema: {} }, { name: 'Write', input_schema: {} },
  { name: 'Grep', input_schema: {} }, { name: 'Glob', input_schema: {} },
];

/** The /clear command echo the CLI puts at msg[0] of the post-clear session. */
const CLEAR_MARKER_MSG = {
  role: 'user',
  content: [{ type: 'text', text: '<command-name>/clear</command-name>\n<command-message>clear</command-message>' }],
};
/** CLI-synthesized /compact continuation summary (matches COMPACT_SUMMARY_RE). */
const COMPACT_SUMMARY_MSG = {
  role: 'user',
  content: [{ type: 'text', text: 'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.' }],
};

/** Deterministic ISO timestamp: 2026-07-14T05:00:<sec>.<ms>Z. */
const tsAt = (sec, ms = 0) => new Date(Date.UTC(2026, 6, 14, 5, 0, sec, ms)).toISOString();

function makeEntry(sid, timestamp, messages) {
  return {
    timestamp,
    project: PROJECT,
    url: 'https://api.anthropic.com/v1/messages?beta=true',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { model: 'claude-fable-5', system: SYSTEM, tools: TOOLS, metadata: { user_id: userIdOf(sid) }, messages },
    response: null,
    duration: 0,
    isStream: false,
    isHeartbeat: false,
    isCountTokens: false,
    mainAgent: true,
    requestId: `rid_${sid.slice(0, 8)}_${timestamp}`,
  };
}

function newWriter() {
  return new V2Writer({ logDir: dir, project: PROJECT, enabled: true, minFreeBytes: 0 });
}

function fire(w, entry) {
  const h = w.ingestRequest(entry, entry.body.messages);
  w.ingestCompletion(h, {
    ...entry,
    response: { status: 200, headers: { 'x-req': '1' }, body: { content: [], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 7 } } },
    duration: 42,
  });
  return h;
}

const sessionDirOf = (sid) => join(dir, PROJECT, 'sessions', resolveSessionDirName(join(dir, PROJECT), sid) || sid);

/**
 * Shared scaffolding: a writer plus one growing main conversation. The caller
 * mutates `msgs` between `nextMain()` calls; each fire logs the current wire
 * at the next second and records its timestamp in `ts`.
 */
function makeSessionDriver() {
  const w = newWriter();
  const msgs = [textMsg('user', 'turn 1')];
  const ts = [];
  const nextMain = () => {
    const t = tsAt(ts.length + 1);
    ts.push(t);
    fire(w, makeEntry(SID, t, [...msgs]));
  };
  return { w, msgs, ts, nextMain };
}

/** Parsed journal req lines (the boundary marker is written by the writer). */
function journalReqs(sessionDir) {
  return readFileSync(join(sessionDir, 'journal.jsonl'), 'utf-8')
    .trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.ph === 'req');
}

/** The journal `boundary` recorded on the request fired at `tsValue`. */
function boundaryAt(sessionDir, tsValue) {
  const req = journalReqs(sessionDir).find((r) => r.ts === tsValue);
  assert.ok(req, `no journal req line at ${tsValue}`);
  return req.boundary ?? null;
}

/**
 * 8 pre-clear requests (wire counts 1,3,...,15) → the /clear request, whose
 * wire is the lone command echo (count 1 — shorter + msg[0] marker ⇒
 * boundary:'clear', fresh epoch) → 4 post-clear requests (counts 3,5,7,9).
 * ts index: 0-7 pre-clear, 8 the clear request (= new session start), 9-12
 * post-clear growth.
 */
async function buildClearSession() {
  const { w, msgs, ts, nextMain } = makeSessionDriver();
  nextMain();
  for (let i = 2; i <= 8; i++) {
    msgs.push(textMsg('assistant', `r${i - 1}`), textMsg('user', `turn ${i}`));
    nextMain();
  }
  msgs.length = 0;
  msgs.push(CLEAR_MARKER_MSG);
  nextMain(); // ts[8] — the /clear request
  for (let i = 2; i <= 5; i++) {
    msgs.push(textMsg('assistant', `post ${i - 1}`), textMsg('user', `post turn ${i}`));
    nextMain();
  }
  await w.flush();
  return { sessionDir: sessionDirOf(SID), ts };
}

/**
 * /clear regression shape: the OLD wire is only 3 messages and the /clear
 * request's wire is 2 — at least half of it, and a drop of 1 (not > 4), so the
 * bigDrop heuristic can never fire at the clear request. Only the journal's
 * boundary:'clear' can reset the timeline; if that mapping is lost the seed
 * front keeps the old session's ts ([t1,t2,...]). Post-clear growth reaches 8.
 */
async function buildShortClearSession() {
  const { w, msgs, ts, nextMain } = makeSessionDriver();
  nextMain(); // count 1
  msgs.push(textMsg('assistant', 'r1'), textMsg('user', 'turn 2'));
  nextMain(); // count 3 (the old wire)
  msgs.length = 0;
  msgs.push(CLEAR_MARKER_MSG, textMsg('assistant', 'commands cleared'));
  nextMain(); // ts[2] — the /clear request, count 2 (>= 3/2, drop 1)
  for (let i = 2; i <= 4; i++) {
    msgs.push(textMsg('assistant', `post ${i - 1}`), textMsg('user', `post turn ${i}`));
    nextMain();
  }
  await w.flush();
  return { sessionDir: sessionDirOf(SID), ts };
}

/**
 * 8 pre-compact requests (counts 1..15) → a /compact continuation whose wire is
 * the summary-prefixed conversation (count 5 < 15, msg[0] matches the
 * compact-summary predicate ⇒ boundary:'compact', SAME epoch) → 3 post-compact
 * requests (counts 7,9,11). ts index: 0-7 pre-compact, 8 the compact request,
 * 9-11 post-compact growth.
 */
async function buildCompactSession() {
  const { w, msgs, ts, nextMain } = makeSessionDriver();
  nextMain();
  for (let i = 2; i <= 8; i++) {
    msgs.push(textMsg('assistant', `r${i - 1}`), textMsg('user', `turn ${i}`));
    nextMain();
  }
  msgs.length = 0;
  msgs.push(
    COMPACT_SUMMARY_MSG,
    textMsg('assistant', 'Continuing from the summary.'),
    textMsg('user', 'next 1'),
    textMsg('assistant', 'next reply'),
    textMsg('user', 'next 2'),
  );
  nextMain(); // ts[8] — the /compact continuation, count 5
  for (let i = 2; i <= 4; i++) {
    msgs.push(textMsg('assistant', `post ${i - 1}`), textMsg('user', `post turn ${i}`));
    nextMain();
  }
  await w.flush();
  return { sessionDir: sessionDirOf(SID), ts };
}

/**
 * 6 growing requests (counts 1..11) → a same-length request that rewrites only
 * the last message (v1 §3.3 in-place replace ⇒ boundary:'replace-tail', a ctl
 * checkpoint) → 2 more growing requests. ts index: 0-5 pre, 6 the replace-tail
 * request, 7-8 growth. replace-tail is NOT a client boundary.
 */
async function buildReplaceTailSession() {
  const { w, msgs, ts, nextMain } = makeSessionDriver();
  nextMain();
  for (let i = 2; i <= 6; i++) {
    msgs.push(textMsg('assistant', `r${i - 1}`), textMsg('user', `turn ${i}`));
    nextMain();
  }
  msgs[msgs.length - 1] = textMsg('user', 'turn 6 revised');
  nextMain(); // ts[6] — same count (11), only the last message changed
  msgs.push(textMsg('assistant', 'r6'), textMsg('user', 'turn 7'));
  nextMain(); // count 13
  msgs.push(textMsg('assistant', 'r7'), textMsg('user', 'turn 8'));
  nextMain(); // count 15
  await w.flush();
  return { sessionDir: sessionDirOf(SID), ts };
}

const hasSeedField = (raw) => raw.includes('"_tsSeed"') || raw.includes('"_generatedTsSeed"');

// ─── /clear: reset ──────────────────────────────────────────────────────────
describe('journal boundary /clear resets the seed', () => {
  it('v2 window head + v3 first row: seed starts at the clear request; no pre-clear ts', async () => {
    const { sessionDir, ts } = await buildClearSession();
    // Fixture validity: the writer really recorded the boundary (the layer
    // under test starts from this journal field).
    assert.equal(boundaryAt(sessionDir, ts[8]), 'clear', 'the /clear request must carry boundary:clear');

    // Wires after the clear: the clear request itself (count 1) then growth
    // 3,5,7,9. The trimmed window starts at count-5 request (ts[10]).
    const expectedSeed = [ts[8], ts[9], ts[9], ts[10], ts[10]];
    const expectedGen = [null, ts[8], ts[8], ts[9], ts[9]];
    const preClearTs = new Set(ts.slice(0, 8));

    // ── v2 path: readV2WindowedEntries (+ the streaming twin) ──────────────
    const win = await readV2WindowedEntries(sessionDir, { limit: 3, stampCheckpointTs: true });
    assert.equal(win.hasMore, true);
    assert.equal(win.totalCount, 13);
    assert.equal(win.entries.length, 3);
    const head = JSON.parse(win.entries[0]);
    assert.equal(head.timestamp, ts[10], 'window head is the post-clear count-5 delta (promoted baseline)');
    assert.equal(head._isCheckpoint, true);
    assert.deepEqual(head._tsSeed, expectedSeed, 'timeline restarts at the clear request');
    assert.deepEqual(head._generatedTsSeed, expectedGen);
    assert.equal(head._tsSeed.length, 5, 'seed covers the post-clear state count');
    assert.equal(head._totalMessageCount, 5);
    assert.equal(head.body.messages[0].content[0].text.includes('<command-name>/clear</command-name>'), true,
      'replayed state starts at the clear command echo');
    for (const v of [...head._tsSeed, ...head._generatedTsSeed]) {
      assert.ok(v === null || !preClearTs.has(v), `seed must not contain pre-clear ts ${v}`);
    }
    for (const raw of win.entries.slice(1)) assert.ok(!hasSeedField(raw), 'only the window head is seeded');

    // The streamed window agrees byte-for-byte with the array read.
    const streamed = [];
    await streamRawEntriesAsync(sessionDir, (raw) => { streamed.push(raw); }, { limit: 3, stampCheckpointTs: true });
    assert.equal(streamed.length, 3);
    assert.deepEqual(JSON.parse(streamed[0]), head, 'streamed window head carries the same reset seed');

    // ── v3 path: readV2RequestsMeta ────────────────────────────────────────
    const meta = await readV2RequestsMeta(sessionDir, { limit: 3, stampCheckpointTs: true });
    assert.equal(meta.hasMore, true);
    assert.equal(meta.totalCount, 13);
    const row = meta.rows[0];
    assert.equal(row.mainAgent, true);
    assert.equal(row.timestamp, ts[10], 'first mainAgent row of the trimmed window');
    assert.deepEqual(row.tsSeed, expectedSeed, 'v3 row seed restarts at the clear request');
    assert.deepEqual(row.generatedTsSeed, expectedGen);
    assert.equal(row.tsSeed.length, 5);
    for (const v of [...row.tsSeed, ...row.generatedTsSeed]) {
      assert.ok(v === null || !preClearTs.has(v), `v3 seed must not contain pre-clear ts ${v}`);
    }
    for (const r of meta.rows.slice(1)) {
      assert.ok(!('tsSeed' in r), 'non-head row carries no tsSeed');
      assert.ok(!('generatedTsSeed' in r), 'non-head row carries no generatedTsSeed');
    }
  });

  it('regression: resets even when the post-clear wire is at least half the old wire (bigDrop cannot fire)', async () => {
    const { sessionDir, ts } = await buildShortClearSession();
    assert.equal(boundaryAt(sessionDir, ts[2]), 'clear', 'the /clear request must carry boundary:clear');

    // Old wire count 3 → clear wire count 2 (>= half, drop 1): the bigDrop
    // heuristic stays silent, so only boundary:'clear' can reset. The trimmed
    // window head is the count-6 request (ts[4]).
    const expectedSeed = [ts[2], ts[2], ts[3], ts[3], ts[4], ts[4]];
    const expectedGen = [null, null, ts[2], ts[2], ts[3], ts[3]];
    const preClearTs = new Set(ts.slice(0, 2));

    const win = await readV2WindowedEntries(sessionDir, { limit: 2, stampCheckpointTs: true });
    assert.equal(win.hasMore, true);
    const head = JSON.parse(win.entries[0]);
    assert.equal(head.timestamp, ts[4]);
    assert.equal(head._isCheckpoint, true, 'promoted baseline');
    assert.deepEqual(head._tsSeed, expectedSeed, 'clear reset survives the >=half heuristic blind spot');
    assert.deepEqual(head._generatedTsSeed, expectedGen);
    assert.equal(head._tsSeed.length, 6);
    assert.equal(head._totalMessageCount, 6);
    for (const v of [...head._tsSeed, ...head._generatedTsSeed]) {
      assert.ok(v === null || !preClearTs.has(v), `seed must not contain pre-clear ts ${v}`);
    }

    const meta = await readV2RequestsMeta(sessionDir, { limit: 2, stampCheckpointTs: true });
    const row = meta.rows[0];
    assert.equal(row.timestamp, ts[4]);
    assert.deepEqual(row.tsSeed, expectedSeed, 'v3 row seed resets in the same blind spot');
    assert.deepEqual(row.generatedTsSeed, expectedGen);
    for (const v of [...row.tsSeed, ...row.generatedTsSeed]) {
      assert.ok(v === null || !preClearTs.has(v), `v3 seed must not contain pre-clear ts ${v}`);
    }
  });
});

// ─── /compact: truncate, do not reset ───────────────────────────────────────
describe('journal boundary /compact truncates without resetting', () => {
  it('v2 window head + v3 first row: survivors keep first-carrier ts; growth takes new ts', async () => {
    const { sessionDir, ts } = await buildCompactSession();
    assert.equal(boundaryAt(sessionDir, ts[8]), 'compact', 'the /compact continuation must carry boundary:compact');

    // The summary wire (count 5) truncates the 15-position pre-compact
    // timeline to its first 5 first-carrier positions; positions 5-6 are
    // post-compact growth on the count-7 window head (ts[9]).
    const expectedSeed = [ts[0], ts[1], ts[1], ts[2], ts[2], ts[9], ts[9]];
    const expectedGen = [null, ts[0], ts[0], ts[1], ts[1], ts[8], ts[8]];

    // ── v2 path ────────────────────────────────────────────────────────────
    const win = await readV2WindowedEntries(sessionDir, { limit: 3, stampCheckpointTs: true });
    assert.equal(win.hasMore, true);
    assert.equal(win.totalCount, 12);
    const head = JSON.parse(win.entries[0]);
    assert.equal(head.timestamp, ts[9], 'window head is the first post-compact growth request');
    assert.equal(head._isCheckpoint, true);
    assert.deepEqual(head._tsSeed, expectedSeed, 'compact truncates; it must not reset the timeline');
    assert.deepEqual(head._generatedTsSeed, expectedGen);
    assert.equal(head._tsSeed.length, 7);
    assert.equal(head._totalMessageCount, 7);
    assert.equal(head._tsSeed[0], ts[0], 'position 0 keeps the original first-carrier ts');
    assert.ok(new Set(head._tsSeed).size > 1, 'seed is not collapsed to the compact request ts');
    assert.ok(!head._tsSeed.includes(ts[8]), 'the compact request ts never occupies a surviving position');

    // ── v3 path ────────────────────────────────────────────────────────────
    const meta = await readV2RequestsMeta(sessionDir, { limit: 3, stampCheckpointTs: true });
    assert.equal(meta.hasMore, true);
    const row = meta.rows[0];
    assert.equal(row.timestamp, ts[9]);
    assert.equal(row.mainAgent, true);
    assert.deepEqual(row.tsSeed, expectedSeed, 'v3 row seed truncates instead of resetting');
    assert.deepEqual(row.generatedTsSeed, expectedGen);
    assert.equal(row.tsSeed[0], ts[0], 'v3 position 0 keeps the original first-carrier ts');
    assert.ok(!row.tsSeed.includes(ts[8]), 'v3 seed never carries the compact request ts');
  });
});

// ─── replace-tail: not a client boundary ────────────────────────────────────
describe('journal boundary replace-tail is not a client boundary', () => {
  it('v2 window head + v3 first row: seed keeps the first-carrier timeline', async () => {
    const { sessionDir, ts } = await buildReplaceTailSession();
    assert.equal(boundaryAt(sessionDir, ts[6]), 'replace-tail', 'the same-length tail swap must carry boundary:replace-tail');

    // The replace-tail request is a checkpoint (ctl) but the timeline must NOT
    // reset: the 11 first-carrier positions of the pre-replace wire stand.
    const expectedSeed = [ts[0], ts[1], ts[1], ts[2], ts[2], ts[3], ts[3], ts[4], ts[4], ts[5], ts[5]];
    const expectedGen = [null, ts[0], ts[0], ts[1], ts[1], ts[2], ts[2], ts[3], ts[3], ts[4], ts[4]];

    // ── v2 path ────────────────────────────────────────────────────────────
    const win = await readV2WindowedEntries(sessionDir, { limit: 3, stampCheckpointTs: true });
    assert.equal(win.hasMore, true);
    assert.equal(win.totalCount, 9);
    const head = JSON.parse(win.entries[0]);
    assert.equal(head.timestamp, ts[6], 'window head is the replace-tail checkpoint');
    assert.equal(head._isCheckpoint, true);
    assert.equal(head._inPlaceReplaceDetected, true, 'the replace-tail checkpoint signal survives');
    assert.deepEqual(head._tsSeed, expectedSeed, 'replace-tail must not reset the timeline');
    assert.deepEqual(head._generatedTsSeed, expectedGen);
    assert.equal(head._tsSeed.length, 11);
    assert.equal(head._totalMessageCount, 11);
    assert.equal(head._tsSeed[0], ts[0], 'position 0 keeps the original first-carrier ts');
    assert.ok(!head._tsSeed.includes(ts[6]), 'the replace-tail request ts never enters the seed');

    // ── v3 path ────────────────────────────────────────────────────────────
    const meta = await readV2RequestsMeta(sessionDir, { limit: 3, stampCheckpointTs: true });
    const row = meta.rows[0];
    assert.equal(row.timestamp, ts[6]);
    assert.equal(row.mainAgent, true);
    assert.deepEqual(row.tsSeed, expectedSeed, 'v3 row seed keeps the first-carrier timeline');
    assert.deepEqual(row.generatedTsSeed, expectedGen);
    assert.equal(row.tsSeed[0], ts[0]);
    assert.ok(!row.tsSeed.includes(ts[6]), 'v3 seed never carries the replace-tail request ts');
  });
});

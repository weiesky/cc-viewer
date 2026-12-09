/**
 * wire-v2 positional timestamp seed — window-start checkpoint stamping
 * (server/lib/v2/adapter.js: buildTsSeedFromScan / selectV2Window /
 * materializeV2Window, plus the log-stream.js stampCheckpointTs passthrough).
 *
 * A cold v2 window that starts on a main-conversation delta gets that delta
 * PROMOTED to a checkpoint over the full replayed state — but the per-message
 * timestamps of that folded prefix are not on disk. With stampCheckpointTs the
 * server replays the dedup-ordered isMain descriptors (replayPositionalTimeline)
 * and attaches entry-level _tsSeed / _generatedTsSeed to the window's first
 * full checkpoint (a promoted baseline or an organic snapshot), so the client's
 * applyBatchEntryTimestamps spreads the real per-position timeline instead of
 * collapsing the whole prefix to one ts.
 *
 * Pinned here:
 *   - the promoted baseline checkpoint carries a seed whose length equals its
 *     _totalMessageCount, with multiple distinct ts drawn from the written
 *     request timestamps (exact first-carrier arrays);
 *   - an organic snapshot as the window head is stamped by a spread copy (the
 *     mainAgentRing raw and the synthesized entry stay un-stamped);
 *   - strictly opt-in: without stampCheckpointTs the output is byte-identical
 *     to the naive full-stream reference and carries no seed;
 *   - no seed without trimming (hasMore=false) or with noBaselinePromotion;
 *   - sub / teammate records contribute no seed positions (main-only replay);
 *   - streamRawEntriesAsync forwards the flag on the v2 path;
 *   - the flight key includes the flag: concurrent stamped + unstamped reads
 *     of the same window never share a result.
 *
 * Data safety: every fixture lives in a mkdtemp dir; nothing touches a real
 * CCV_LOG_DIR.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { V2Writer } from '../server/lib/v2/v2-writer.js';
import { iterateV2RawEntries, readV2WindowedEntries } from '../server/lib/v2/adapter.js';
import { streamRawEntriesAsync } from '../server/lib/log-stream.js';
import { resolveSessionDirName } from '../server/lib/v2/session-select.js';
import { _resetForTest } from '@ccv/core/error-report';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ccv-v2tsseed-')); _resetForTest(); });
afterEach(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });

const PROJECT = 'proj';
const SID = 'c1234567-89ab-4cde-8f01-23456789abcd';
const TM_SID = 'd9876543-21ba-4fed-8cba-9876543210fe';
const userIdOf = (sid) => JSON.stringify({ device_id: 'd', account_uuid: 'a', session_id: sid });
const textMsg = (role, text) => ({ role, content: [{ type: 'text', text }] });

const SYSTEM = [{ type: 'text', text: 'You are Claude Code, the official CLI.' }];
// >5 tools with Edit+Bash+Task — satisfies isMainAgentRequest's tool triad, so
// a body carrying these recomputes as main-agent (the real main-agent shape).
const TOOLS = [
  { name: 'Edit', input_schema: {} }, { name: 'Bash', input_schema: {} },
  { name: 'Task', input_schema: {} }, { name: 'Write', input_schema: {} },
  { name: 'Grep', input_schema: {} }, { name: 'Glob', input_schema: {} },
];
// A sub-agent system prompt that does NOT satisfy isMainAgentRequest.
const SUB_SYSTEM = [{ type: 'text', text: 'You are a file search specialist working on a subtask.' }];

/** Deterministic ISO timestamp: 2026-07-14T05:00:<sec>.<ms>Z. */
const tsAt = (sec, ms = 0) => new Date(Date.UTC(2026, 6, 14, 5, 0, sec, ms)).toISOString();

function makeEntry(sid, timestamp, messages, { mainAgent = true, system = SYSTEM } = {}) {
  return {
    timestamp,
    project: PROJECT,
    url: 'https://api.anthropic.com/v1/messages?beta=true',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { model: 'claude-fable-5', system, tools: TOOLS, metadata: { user_id: userIdOf(sid) }, messages },
    response: null,
    duration: 0,
    isStream: false,
    isHeartbeat: false,
    isCountTokens: false,
    mainAgent,
    requestId: `rid_${sid.slice(0, 8)}_${timestamp}`,
  };
}

function newWriter(extra = {}) {
  return new V2Writer({ logDir: dir, project: PROJECT, enabled: true, minFreeBytes: 0, ...extra });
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
 * Write `entries` consecutive mainAgent requests: entry i carries
 * 1 + 2*(i-1) messages, so each request appends one assistant + one user
 * turn. The writer turns the first into an organic snapshot and the rest
 * into append deltas (the delta-start windows below rely on that).
 * @returns {Promise<{sessionDir: string, tsList: string[]}>} tsList is
 *   0-based (entry i uses tsList[i-1]).
 */
async function buildGrowingMainSession({ entries = 6 } = {}) {
  const w = newWriter();
  const msgs = [textMsg('user', 'turn 1')];
  const tsList = [tsAt(1)];
  fire(w, makeEntry(SID, tsList[0], [...msgs]));
  for (let i = 2; i <= entries; i++) {
    msgs.push(textMsg('assistant', `r${i - 1}`), textMsg('user', `turn ${i}`));
    tsList.push(tsAt(i));
    fire(w, makeEntry(SID, tsList[i - 1], [...msgs]));
  }
  await w.flush();
  return { sessionDir: sessionDirOf(SID), tsList };
}

/**
 * Same growth, but the writer's in-memory conversation continuity is reset
 * after entry 4 (a process restart / re-attach). Entry 5's full wire then
 * lands as a SNAPSHOT event — an ORGANIC checkpoint mid-session, not a Pass-B
 * baseline promotion — so a window starting there exercises the organic
 * seed branch of materializeV2Window.
 */
async function buildOrganicCheckpointSession() {
  const w = newWriter();
  const msgs = [textMsg('user', 'turn 1')];
  const tsList = [];
  const fireMain = (i) => {
    const t = tsAt(i);
    tsList.push(t);
    fire(w, makeEntry(SID, t, [...msgs]));
  };
  fireMain(1);
  for (let i = 2; i <= 4; i++) {
    msgs.push(textMsg('assistant', `r${i - 1}`), textMsg('user', `turn ${i}`));
    fireMain(i);
  }
  w.resetConversations();
  msgs.push(textMsg('assistant', 'r4'), textMsg('user', 'turn 5'));
  fireMain(5); // prefix replay starts from a fresh store → snapshot (organic checkpoint)
  msgs.push(textMsg('assistant', 'r5'), textMsg('user', 'turn 6'));
  fireMain(6); // continues from the snapshot → append delta
  await w.flush();
  return { sessionDir: sessionDirOf(SID), tsList };
}

/** The historical single-pass algorithm as an independent reference: dedup
 *  the FULL synthesized stream (timestamp|url, last wins), then tail-slice.
 *  Baseline promotion is excluded — asserted structurally where it applies. */
function naiveWindowReference(sessionDir, limit) {
  const dedup = new Map();
  let nokey = 0;
  for (const raw of iterateV2RawEntries(sessionDir)) {
    const e = JSON.parse(raw);
    const key = e.timestamp && e.url ? `${e.timestamp}|${e.url}` : `__nokey_${nokey++}`;
    dedup.set(key, raw);
  }
  let recs = [...dedup.values()];
  const totalCount = recs.length;
  let hasMore = false;
  if (limit > 0 && recs.length > limit) {
    hasMore = true;
    recs = recs.slice(recs.length - limit);
  }
  return { entries: recs, totalCount, hasMore };
}

const hasSeedField = (raw) => raw.includes('"_tsSeed"') || raw.includes('"_generatedTsSeed"');

// ─── the promoted baseline checkpoint ────────────────────────────────────────
describe('v2 window-start checkpoint seed', () => {
  it('stamps the promoted baseline checkpoint; the seed covers the whole folded state', async () => {
    const { sessionDir, tsList } = await buildGrowingMainSession({ entries: 6 });
    const win = await readV2WindowedEntries(sessionDir, { limit: 3, stampCheckpointTs: true });
    assert.equal(win.hasMore, true);
    assert.equal(win.totalCount, 6);
    assert.equal(win.entries.length, 3);

    const head = JSON.parse(win.entries[0]);
    assert.equal(head.timestamp, tsList[3], 'window head is the 4th request (a delta on disk)');
    assert.equal(head._isCheckpoint, true, 'Pass B promotes the delta window head to a checkpoint');
    assert.ok(Array.isArray(head._tsSeed), '_tsSeed present on the stamped checkpoint');
    assert.ok(Array.isArray(head._generatedTsSeed), '_generatedTsSeed present on the stamped checkpoint');
    assert.equal(head._tsSeed.length, head._totalMessageCount, 'seed covers every replayed position');
    assert.equal(head._tsSeed.length, 7, 'state length at the 4th request (1 + 2*(4-1))');
    assert.equal(head._generatedTsSeed.length, head._tsSeed.length);

    const distinct = new Set(head._tsSeed);
    assert.ok(distinct.size > 1, `the folded prefix is not collapsed to one ts (got ${distinct.size})`);
    const written = new Set(tsList);
    for (const v of head._tsSeed) assert.ok(v === null || written.has(v), `seed value ${v} must be a written request ts`);
    for (const v of head._generatedTsSeed) assert.ok(v === null || written.has(v), `gen value ${v} must be a written request ts`);

    // Only the window head carries the seed.
    assert.ok(!hasSeedField(win.entries[1]), 'second member un-stamped');
    assert.ok(!hasSeedField(win.entries[2]), 'third member un-stamped');
  });

  it('replays the exact first-carrier timeline, position by position', async () => {
    const { sessionDir, tsList } = await buildGrowingMainSession({ entries: 4 });
    const win = await readV2WindowedEntries(sessionDir, { limit: 2, stampCheckpointTs: true });
    assert.equal(win.hasMore, true);
    const head = JSON.parse(win.entries[0]);
    assert.equal(head.timestamp, tsList[2], 'window head is the 3rd request');
    assert.equal(head._isCheckpoint, true, 'promoted baseline');
    // Counts 1,3,5: position 0 first carried by entry 1; positions 1-2 by entry
    // 2; positions 3-4 by entry 3 (the head itself). generatedTs[i] is the ts of
    // the previous mainAgent entry (null for entry 1's positions).
    assert.deepEqual(head._tsSeed, [tsList[0], tsList[1], tsList[1], tsList[2], tsList[2]]);
    assert.deepEqual(head._generatedTsSeed, [null, tsList[0], tsList[0], tsList[1], tsList[1]]);
    assert.equal(head._tsSeed.length, head._totalMessageCount);
  });

  it('stamps an organic snapshot window head, leaving the ring raw and synthesized entry un-stamped', async () => {
    const { sessionDir, tsList } = await buildOrganicCheckpointSession();
    const win = await readV2WindowedEntries(sessionDir, { limit: 2, stampCheckpointTs: true });
    assert.equal(win.hasMore, true);
    const head = JSON.parse(win.entries[0]);
    assert.equal(head.timestamp, tsList[4], 'window head is the 5th request (the organic snapshot)');
    assert.equal(head._isCheckpoint, true, 'organic snapshot already is a checkpoint — no promotion involved');
    assert.deepEqual(head._tsSeed,
      [tsList[0], tsList[1], tsList[1], tsList[2], tsList[2], tsList[3], tsList[3], tsList[4], tsList[4]]);
    assert.deepEqual(head._generatedTsSeed,
      [null, tsList[0], tsList[0], tsList[1], tsList[1], tsList[2], tsList[2], tsList[3], tsList[3]]);
    assert.equal(head._tsSeed.length, head._totalMessageCount);
    assert.equal(head._totalMessageCount, 9);
    // The stamp is a SPREAD copy: stripping the two seed fields yields exactly
    // the independently synthesized entry (nothing else changed).
    const { _tsSeed, _generatedTsSeed, ...stitched } = head;
    const ref = naiveWindowReference(sessionDir, 2);
    assert.deepEqual(stitched, JSON.parse(ref.entries[0]), 'stamp added only the seed fields');
    // The mainAgentRing raws are captured before the stamp branch — never seeded.
    assert.equal(win.mainAgentRing.length, 3);
    for (const raw of win.mainAgentRing) assert.ok(!hasSeedField(raw), 'ring raws stay un-stamped');
  });
});

// ─── opt-in / trim preconditions ─────────────────────────────────────────────
describe('seed is strictly opt-in', () => {
  it('without stampCheckpointTs the output is byte-identical to the naive reference and un-seeded', async () => {
    const { sessionDir } = await buildGrowingMainSession({ entries: 6 });
    // Checkpoint-start window (limit == totalCount): the naive reference is exact.
    const ref = naiveWindowReference(sessionDir, 6);
    const win = await readV2WindowedEntries(sessionDir, { limit: 6 });
    assert.deepEqual(win.entries, ref.entries, 'byte-identical to the historical single pass');
    for (const raw of win.entries) assert.ok(!hasSeedField(raw), 'default path carries no seed');

    // Delta-start window: only the documented baseline promotion differs from
    // the reference; the seed opt-in changes nothing on the default path.
    const ref3 = naiveWindowReference(sessionDir, 3);
    const win3 = await readV2WindowedEntries(sessionDir, { limit: 3 });
    assert.deepEqual(win3.entries.slice(1), ref3.entries.slice(1), 'non-head slots byte-identical');
    const head = JSON.parse(win3.entries[0]);
    const refHead = JSON.parse(ref3.entries[0]);
    assert.equal(refHead._isCheckpoint, false, 'reference head is a delta');
    assert.deepEqual({ ...head, _isCheckpoint: false, body: { ...head.body, messages: refHead.body.messages } }, refHead,
      'promotion changed ONLY the checkpoint flag and messages — no seed keys on the default path');
    for (const raw of win3.entries) assert.ok(!hasSeedField(raw));
  });

  it('no trim (hasMore=false) means no folded prefix and no seed', async () => {
    const { sessionDir } = await buildGrowingMainSession({ entries: 4 });
    for (const limit of [4, 10]) {
      const win = await readV2WindowedEntries(sessionDir, { limit, stampCheckpointTs: true });
      assert.equal(win.hasMore, false, `limit=${limit} covers the whole session`);
      assert.equal(win.entries.length, 4);
      for (const raw of win.entries) assert.ok(!hasSeedField(raw), `limit=${limit}: no seed without trimming`);
    }
  });

  it('noBaselinePromotion suppresses the seed (shard pages stay pure increments)', async () => {
    // Delta-start window: no promotion, no seed.
    const { sessionDir } = await buildGrowingMainSession({ entries: 6 });
    const win = await readV2WindowedEntries(sessionDir, { limit: 3, stampCheckpointTs: true, noBaselinePromotion: true });
    assert.equal(win.hasMore, true);
    assert.equal(JSON.parse(win.entries[0])._isCheckpoint, false, 'head stays a delta');
    for (const raw of win.entries) assert.ok(!hasSeedField(raw));

    // Organic checkpoint head: the checkpoint stays, the seed still does not
    // ride on it — proving the flag gates the seed itself, not just promotion.
    const organic = await buildOrganicCheckpointSession();
    const win2 = await readV2WindowedEntries(organic.sessionDir, { limit: 2, stampCheckpointTs: true, noBaselinePromotion: true });
    assert.equal(JSON.parse(win2.entries[0])._isCheckpoint, true, 'organic checkpoint untouched');
    for (const raw of win2.entries) assert.ok(!hasSeedField(raw));
  });
});

// ─── main-only positional replay ─────────────────────────────────────────────
describe('main-only positional replay', () => {
  it('sub / teammate requests contribute no seed positions', async () => {
    const w = newWriter();
    const msgs = [textMsg('user', 'turn 1')];
    const mainTs = [];
    const fireMain = (i) => {
      const t = tsAt(i);
      mainTs.push(t);
      fire(w, makeEntry(SID, t, [...msgs]));
    };
    fireMain(1);
    for (let i = 2; i <= 6; i++) {
      msgs.push(textMsg('assistant', `r${i - 1}`), textMsg('user', `turn ${i}`));
      fireMain(i);
    }
    // A sub request in the leader session (journal kind 'sub', own conv channel).
    const subTs = tsAt(2, 500);
    fire(w, makeEntry(SID, subTs, [textMsg('user', 'sub task')], { mainAgent: false, system: SUB_SYSTEM }));
    // A teammate session folded into the leader's stream via meta.leader.
    const tmWriter = newWriter({ leader: { agentName: 'tm1', teamName: 'team-x', parentSessionId: SID } });
    const tmTs = [tsAt(2, 200), tsAt(4, 200)];
    fire(tmWriter, makeEntry(TM_SID, tmTs[0], [textMsg('user', 'teammate work 1')]));
    fire(tmWriter, makeEntry(TM_SID, tmTs[1],
      [textMsg('user', 'teammate work 1'), textMsg('assistant', 'ok'), textMsg('user', 'teammate work 2')]));
    await w.flush();
    await tmWriter.flush();

    const win = await readV2WindowedEntries(sessionDirOf(SID), { limit: 5, stampCheckpointTs: true });
    assert.equal(win.totalCount, 9, '6 mains + 1 sub + 2 teammate records in the deduped stream');
    assert.equal(win.hasMore, true);
    // Dedup order is the k-way merge: leader items in seq order, teammate items
    // by ts. [m1, m2, tm1, m3, m4, tm2, m5, m6, sub] → window starts at m4.
    const head = JSON.parse(win.entries[0]);
    assert.equal(head.timestamp, mainTs[3], 'window head is the 4th main request (promoted baseline)');
    assert.equal(head._isCheckpoint, true);
    // Only leader mainAgent timestamps, in first-carrier order — the sub ts
    // (2.5s) and teammate ts (2.2s, 4.2s) interleave the prefix on the wire but
    // never occupy a position.
    assert.deepEqual(head._tsSeed,
      [mainTs[0], mainTs[1], mainTs[1], mainTs[2], mainTs[2], mainTs[3], mainTs[3]]);
    assert.equal(head._tsSeed.length, 7, 'state length at the seed target (1 + 2*3)');
    const foreign = new Set([subTs, ...tmTs]);
    for (const v of [...head._tsSeed, ...head._generatedTsSeed]) {
      assert.ok(v === null || !foreign.has(v), `seed must not contain sub/teammate ts ${v}`);
    }
    // Non-head window members (incl. the teammate record) stay un-stamped.
    for (const raw of win.entries.slice(1)) assert.ok(!hasSeedField(raw));
  });
});

// ─── log-stream passthrough + flight-key isolation ───────────────────────────
describe('log-stream passthrough and flight-key isolation', () => {
  it('streamRawEntriesAsync forwards stampCheckpointTs on the v2 path', async () => {
    const { sessionDir } = await buildGrowingMainSession({ entries: 6 });
    const stamped = [];
    await streamRawEntriesAsync(sessionDir, (raw) => { stamped.push(raw); }, { limit: 3, stampCheckpointTs: true });
    assert.equal(stamped.length, 3);
    const head = JSON.parse(stamped[0]);
    assert.equal(head._isCheckpoint, true);
    assert.ok(Array.isArray(head._tsSeed), 'streamed window head carries the seed');
    const arrayRead = await readV2WindowedEntries(sessionDir, { limit: 3, stampCheckpointTs: true });
    assert.deepEqual(head, JSON.parse(arrayRead.entries[0]), 'streamed and array reads agree');

    // Without the opt the stream is the plain window — no seed.
    const plain = [];
    await streamRawEntriesAsync(sessionDir, (raw) => { plain.push(raw); }, { limit: 3 });
    assert.equal(plain.length, 3);
    for (const raw of plain) assert.ok(!hasSeedField(raw), 'stream default carries no seed');
    const plainArray = await readV2WindowedEntries(sessionDir, { limit: 3 });
    assert.deepEqual(plain, plainArray.entries, 'default stream equals the default array read');
  });

  it('concurrent stamped and unstamped reads of the same window never share a flight', async () => {
    const { sessionDir } = await buildGrowingMainSession({ entries: 6 });
    const [stamped, plain] = await Promise.all([
      readV2WindowedEntries(sessionDir, { limit: 3, stampCheckpointTs: true }),
      readV2WindowedEntries(sessionDir, { limit: 3 }),
    ]);
    const stampedHead = JSON.parse(stamped.entries[0]);
    const plainHead = JSON.parse(plain.entries[0]);
    assert.ok(Array.isArray(stampedHead._tsSeed), 'stamped read is stamped');
    assert.equal(plainHead._tsSeed, undefined, 'plain read is not');
    for (const raw of plain.entries) assert.ok(!hasSeedField(raw), 'plain read leaked a seed');
    assert.deepEqual(stamped.entries.slice(1), plain.entries.slice(1), 'non-head members identical');
    const { _tsSeed, _generatedTsSeed, ...stampedRest } = stampedHead;
    assert.deepEqual(stampedRest, plainHead, 'the stamped head differs only by the seed fields');
    assert.equal(stamped.hasMore, plain.hasMore);
    assert.equal(stamped.totalCount, plain.totalCount);
  });
});

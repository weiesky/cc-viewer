/**
 * wire-v3 positional timestamp seed — request-list rows
 * (server/lib/v2/meta-rows.js: buildLeaderTsSeed / readV2RequestsMeta /
 * readV2ColdBundle stampCheckpointTs).
 *
 * In v3 the cold load ships metadata ROWS, and the client's assembler carries
 * the row-level tsSeed onto the assembled entry. With stampCheckpointTs the
 * server replays the leader session's dedup-ordered isMain descriptors
 * (replayPositionalTimeline, conv-replay counts) and attaches tsSeed /
 * generatedTsSeed to the window's FIRST mainAgent row, so the folded prefix
 * gets the real per-position timeline instead of one collapsed ts.
 *
 * Pinned here:
 *   - only the first mainAgent row of a trimmed window is seeded, with length
 *     equal to the conversation state count at that row and multiple distinct
 *     ts drawn from the written request timestamps (exact first-carrier arrays);
 *   - without the opt the rows are shape-identical (no seed fields at all);
 *   - no seed without trimming (hasMore=false);
 *   - teammate rows never carry the seed, and no teammate ts enters it;
 *   - readV2ColdBundle forwards the flag and the flight key includes it
 *     (concurrent stamped + unstamped bundles never cross).
 *
 * Data safety: every fixture lives in a mkdtemp dir; nothing touches a real
 * CCV_LOG_DIR.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { V2Writer } from '../server/lib/v2/v2-writer.js';
import { readV2RequestsMeta, readV2ColdBundle } from '../server/lib/v2/meta-rows.js';
import { resolveSessionDirName } from '../server/lib/v2/session-select.js';
import { _resetForTest } from '@ccv/core/error-report';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ccv-v3tsseed-')); _resetForTest(); });
afterEach(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });

const PROJECT = 'proj';
const SID = 'c1234567-89ab-4cde-8f01-23456789abcd';
const TM_SID = 'd9876543-21ba-4fed-8cba-9876543210fe';
const userIdOf = (sid) => JSON.stringify({ device_id: 'd', account_uuid: 'a', session_id: sid });
const textMsg = (role, text) => ({ role, content: [{ type: 'text', text }] });

const SYSTEM = [{ type: 'text', text: 'You are Claude Code, the official CLI.' }];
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
 * turn. @returns {Promise<{sessionDir: string, tsList: string[]}>} — entry i
 * uses tsList[i-1].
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

/** Leader mains m1..m6 at ts 1..6s + a sub request + a folded teammate
 *  session (2 records at 2.2s / 4.2s, journal kind 'main' demoted by
 *  meta.leader). Rows sort by ts, so the trimmed tail is
 *  [teammate2, m5, m6] — a teammate row INSIDE the seeded window. */
async function buildTeammateSandwichSession() {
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
  const subTs = tsAt(2, 500);
  fire(w, makeEntry(SID, subTs, [textMsg('user', 'sub task')], { mainAgent: false, system: SUB_SYSTEM }));
  const tmWriter = newWriter({ leader: { agentName: 'tm1', teamName: 'team-x', parentSessionId: SID } });
  const tmTs = [tsAt(2, 200), tsAt(4, 200)];
  fire(tmWriter, makeEntry(TM_SID, tmTs[0], [textMsg('user', 'teammate work 1')]));
  fire(tmWriter, makeEntry(TM_SID, tmTs[1],
    [textMsg('user', 'teammate work 1'), textMsg('assistant', 'ok'), textMsg('user', 'teammate work 2')]));
  await w.flush();
  await tmWriter.flush();
  return { sessionDir: sessionDirOf(SID), mainTs, subTs, tmTs };
}

const stripSeed = ({ tsSeed, generatedTsSeed, ...rest }) => rest;

// ─── row seeding on a trimmed window ────────────────────────────────────────
describe('v3 rows window seed', () => {
  it('attaches a positional seed to the window first mainAgent row only', async () => {
    const { sessionDir, tsList } = await buildGrowingMainSession({ entries: 6 });
    const { rows, hasMore, totalCount } = await readV2RequestsMeta(sessionDir, { limit: 3, stampCheckpointTs: true });
    assert.equal(hasMore, true);
    assert.equal(totalCount, 6);
    assert.equal(rows.length, 3);

    const head = rows[0];
    assert.equal(head.mainAgent, true);
    assert.equal(head.timestamp, tsList[3], 'window head is the 4th request');
    assert.ok(Array.isArray(head.tsSeed), 'tsSeed present on the first mainAgent row');
    assert.ok(Array.isArray(head.generatedTsSeed), 'generatedTsSeed present on the first mainAgent row');
    assert.equal(head.tsSeed.length, 7, 'conversation state count at the seed row (1 + 2*3)');
    assert.equal(head.generatedTsSeed.length, head.tsSeed.length);
    const distinct = new Set(head.tsSeed);
    assert.ok(distinct.size > 1, `the folded prefix is not collapsed to one ts (got ${distinct.size})`);
    for (const v of head.tsSeed) assert.ok(v === null || tsList.includes(v), `seed value ${v} must be a written request ts`);

    // Every other row stays un-seeded.
    for (const r of rows.slice(1)) {
      assert.ok(!('tsSeed' in r), 'non-head row carries no tsSeed');
      assert.ok(!('generatedTsSeed' in r), 'non-head row carries no generatedTsSeed');
    }
  });

  it('deepEquals the exact first-carrier timeline (full prefix replay)', async () => {
    const { sessionDir, tsList } = await buildGrowingMainSession({ entries: 4 });
    const { rows, hasMore } = await readV2RequestsMeta(sessionDir, { limit: 2, stampCheckpointTs: true });
    assert.equal(hasMore, true);
    const head = rows[0];
    assert.equal(head.timestamp, tsList[2], 'window head is the 3rd request');
    // Counts 1,3,5: position 0 first carried by entry 1; positions 1-2 by entry
    // 2; positions 3-4 by entry 3. generatedTs[i] = previous mainAgent entry ts.
    assert.deepEqual(head.tsSeed, [tsList[0], tsList[1], tsList[1], tsList[2], tsList[2]]);
    assert.deepEqual(head.generatedTsSeed, [null, tsList[0], tsList[0], tsList[1], tsList[1]]);
  });
});

// ─── opt-in / trim preconditions ────────────────────────────────────────────
describe('v3 row seed is strictly opt-in', () => {
  it('without the opt rows carry no seed fields and are otherwise identical', async () => {
    const { sessionDir } = await buildGrowingMainSession({ entries: 6 });
    const [stamped, plain] = await Promise.all([
      readV2RequestsMeta(sessionDir, { limit: 3, stampCheckpointTs: true }),
      readV2RequestsMeta(sessionDir, { limit: 3 }),
    ]);
    for (const r of plain.rows) {
      assert.ok(!('tsSeed' in r), 'default rows carry no tsSeed');
      assert.ok(!('generatedTsSeed' in r), 'default rows carry no generatedTsSeed');
    }
    assert.deepEqual(stamped.rows.map(stripSeed), plain.rows,
      'the opt changes nothing but the two seed fields');
  });

  it('no trim (hasMore=false) means no folded prefix and no seed', async () => {
    const { sessionDir } = await buildGrowingMainSession({ entries: 4 });
    const trimmed = await readV2RequestsMeta(sessionDir, { limit: 4, stampCheckpointTs: true });
    assert.equal(trimmed.hasMore, false);
    for (const r of trimmed.rows) assert.ok(!('tsSeed' in r), 'no seed when the window covers everything');
    const unlimited = await readV2RequestsMeta(sessionDir, { stampCheckpointTs: true });
    assert.equal(unlimited.hasMore, false);
    for (const r of unlimited.rows) assert.ok(!('tsSeed' in r), 'no seed without a limit');
  });
});

// ─── teammate fold ──────────────────────────────────────────────────────────
describe('v3 row seed under the teammate fold', () => {
  it('seeds only the leader mainAgent row — teammate and sub rows stay un-seeded', async () => {
    const { sessionDir, mainTs, subTs, tmTs } = await buildTeammateSandwichSession();
    const { rows, totalCount, hasMore } = await readV2RequestsMeta(sessionDir, { limit: 3, stampCheckpointTs: true });
    assert.equal(totalCount, 9, '6 mains + 1 sub + 2 teammate records');
    assert.equal(hasMore, true);
    assert.equal(rows.length, 3);
    // Rows are ts-ordered across the fold: the tail window is
    // [tm2 (4.2s), m5 (5s), m6 (6s)].
    const tmRow = rows[0];
    assert.equal(tmRow.sessionId, TM_SID);
    assert.equal(tmRow.mainAgent, false);
    assert.ok(!('tsSeed' in tmRow), 'teammate row never carries the seed');

    const head = rows[1];
    assert.equal(head.sessionId, SID);
    assert.equal(head.mainAgent, true);
    assert.equal(head.timestamp, mainTs[4], 'the first mainAgent row of the window is m5');
    // Only leader mainAgent timestamps — the sub ts (2.5s) and teammate ts
    // (2.2s / 4.2s) interleave the prefix on the wire but never occupy a position.
    assert.deepEqual(head.tsSeed,
      [mainTs[0], mainTs[1], mainTs[1], mainTs[2], mainTs[2], mainTs[3], mainTs[3], mainTs[4], mainTs[4]]);
    assert.equal(head.tsSeed.length, 9, 'conversation state count at m5 (1 + 2*4)');
    const foreign = new Set([subTs, ...tmTs]);
    for (const v of [...head.tsSeed, ...head.generatedTsSeed]) {
      assert.ok(v === null || !foreign.has(v), `seed must not contain sub/teammate ts ${v}`);
    }
    assert.ok(!('tsSeed' in rows[2]), 'the later main row stays un-seeded');
  });
});

// ─── cold bundle passthrough + flight-key isolation ─────────────────────────
describe('readV2ColdBundle stampCheckpointTs', () => {
  it('forwards the flag; concurrent stamped/unstamped bundles never cross', async () => {
    const { sessionDir } = await buildGrowingMainSession({ entries: 6 });
    const [stamped, plain] = await Promise.all([
      readV2ColdBundle(sessionDir, { limit: 3, stampCheckpointTs: true }),
      readV2ColdBundle(sessionDir, { limit: 3 }),
    ]);
    const stampedHead = stamped.meta.rows.find((r) => r.mainAgent === true);
    assert.ok(stampedHead, 'bundle carries the window rows');
    assert.ok(Array.isArray(stampedHead.tsSeed), 'first mainAgent row carries the seed');
    assert.ok(Array.isArray(stampedHead.generatedTsSeed));
    assert.equal(stampedHead.tsSeed.length, 7);
    assert.equal(stamped.meta.rows.filter((r) => 'tsSeed' in r).length, 1, 'exactly one seeded row');

    for (const r of plain.meta.rows) assert.ok(!('tsSeed' in r), 'plain bundle leaked a seed');
    // Same window in both bundles except the seed fields.
    assert.deepEqual(stamped.meta.rows.map(stripSeed), plain.meta.rows,
      'the flag changes only the seed fields');
    // Native conv/responses payloads are unaffected by the flag.
    assert.deepEqual(stamped.native.convPayloads, plain.native.convPayloads);
    assert.deepEqual(stamped.native.respPayloads, plain.native.respPayloads);
  });
});

it('cold ring matches detail promotion and keeps window order', async () => {
  const { sessionDir } = await buildGrowingMainSession({ entries: 8 });
  const { readV2SingleEntry } = await import('../server/lib/v2/adapter.js');
  const bundle = await readV2ColdBundle(sessionDir, { limit: 4, stampCheckpointTs: true });
  const expected = [];
  for (const row of bundle.meta.rows.filter(r => r.mainAgent && !r.inProgress).slice(-3)) {
    expected.push((await readV2SingleEntry(sessionDir, row)).entry);
  }
  assert.equal(expected.length, 3);
  assert.deepEqual(bundle.mainAgentRing, expected);
});

it('worker transfers the same metadata, native frames, coverage and detail ring', async () => {
  const { readInWorker } = await import('../server/lib/v2/cold-worker.js');
  const { sessionDir } = await buildGrowingMainSession({ entries: 8 });
  // One line spans several transfers and may split a UTF-8 code point.
  appendFileSync(join(sessionDir, 'responses.jsonl'),
    JSON.stringify({ seq: 8, body: { text: '中文🎉'.repeat(225000) } }) + '\n');
  const opts = { limit: 4, since: null, stampCheckpointTs: true };
  const { computeColdBundle } = await import('../server/lib/v2/meta-rows.js');
  const expected = await computeColdBundle(sessionDir, opts);
  assert.ok(expected.native.respPayloads.some(raw => Buffer.byteLength(raw) > 2 ** 21));
  const actual = await readInWorker(sessionDir, opts, new AbortController().signal);
  assert.deepEqual(actual, expected);
});
it('discards a request-local replay if the journal changed after the seed', async () => {
  const { sessionDir } = await buildGrowingMainSession({ entries: 8 });
  const { iterateV2Items } = await import('../server/lib/v2/adapter.js');
  const snapshots = new Map();
  assert.ok([...iterateV2Items(sessionDir, { descriptorOnly: true, snapshots })].length);
  assert.equal(snapshots.size, 1);
  writeFileSync(join(sessionDir, 'journal.jsonl'), '{"ph":"meta","wireFormat":2}\n');
  assert.deepEqual([...iterateV2Items(sessionDir, { snapshots })], []);
  assert.equal(snapshots.size, 0);
});

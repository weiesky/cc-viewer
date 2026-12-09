// checkpoint-ts.test.js — positional timestamp seeds for legacy cold-window checkpoints.
// Verifies replayPositionalTimeline spreads ts across entries by first-carrier position (instead
// of collapsing to one), boundary handling, and that inferCheckpointTsSeed + spliceSeedIntoRaw
// deliver an entry-level seed onto the window's first mainAgent checkpoint.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { replayPositionalTimeline, inferCheckpointTsSeed, spliceSeedIntoRaw } from '../server/lib/checkpoint-ts.js';

// Summaries default to mainAgent: the positional timeline only replays main entries
// (the client's accumulator is main-only). Tests for the boundary machinery use main entries.
const ent = (ts, count, extra = {}) => ({ timestamp: ts, count, mainAgent: true, ...extra });

describe('replayPositionalTimeline', () => {
  it('spreads ts across entries by the position each first carried', async () => {
    const { timestamps } = replayPositionalTimeline([ent('t1', 2), ent('t2', 5), ent('t3', 6)]);
    assert.deepEqual(timestamps, ['t1', 't1', 't2', 't2', 't2', 't3']);
  });

  it('records the previous mainAgent ts as generatedTs', async () => {
    const { generatedTimestamps } = replayPositionalTimeline([ent('t1', 1), ent('t2', 3)]);
    assert.deepEqual(generatedTimestamps, [null, 't1', 't1']);
  });

  it('resets on a big-drop boundary (non-transient)', async () => {
    const { timestamps } = replayPositionalTimeline([ent('t1', 20), ent('t2', 5), ent('t3', 7)]);
    assert.deepEqual(timestamps, ['t2', 't2', 't2', 't2', 't2', 't3', 't3']);
  });

  it('does NOT reset on a /compact continuation (big drop with compact flag)', async () => {
    const { timestamps } = replayPositionalTimeline([ent('t1', 10), ent('t2', 3, { compact: true }), ent('t3', 5)]);
    assert.deepEqual(timestamps, ['t1', 't1', 't1', 't3', 't3']);
  });

  it('resets on postClear even when short (transient exemption)', async () => {
    const { timestamps } = replayPositionalTimeline([ent('t1', 10), ent('t2', 1, { postClear: true }), ent('t3', 3)]);
    assert.deepEqual(timestamps, ['t2', 't3', 't3']);
  });

  it('resets on a _seqEpoch change', async () => {
    const { timestamps } = replayPositionalTimeline([ent('t1', 3, { _seqEpoch: 'e1' }), ent('t2', 5, { _seqEpoch: 'e2' })]);
    assert.deepEqual(timestamps, ['t2', 't2', 't2', 't2', 't2']);
  });

  it('does NOT reset on a transient short in-flight entry', async () => {
    const { timestamps } = replayPositionalTimeline([ent('t1', 10), ent('t2', 3), ent('t3', 12)]);
    assert.equal(timestamps[0], 't1');
    assert.equal(timestamps[9], 't1');
    assert.equal(timestamps[10], 't3');
    assert.equal(timestamps.length, 12);
  });

  it('resets on user_id change with an established session', async () => {
    const { timestamps } = replayPositionalTimeline([ent('t1', 3, { userId: 'u1' }), ent('t2', 5, { userId: 'u2' })]);
    assert.deepEqual(timestamps, ['t2', 't2', 't2', 't2', 't2']);
  });
});

// Build a minimal raw entry line.
function rawDelta(ts, count, mainAgent = true) {
  return JSON.stringify({ timestamp: ts, _deltaFormat: 'v1', _totalMessageCount: count, ...(mainAgent ? { mainAgent: true } : {}) });
}
function rawCheckpoint(ts, messages, mainAgent = true) {
  return JSON.stringify({ timestamp: ts, _isCheckpoint: true, mainAgent, body: { messages } });
}

describe('inferCheckpointTsSeed', () => {
  it('targets the first mainAgent checkpoint in the window and seeds by first-carrier', async () => {
    const raws = [
      rawCheckpoint('t0', ['a', 'b']),          // prior checkpoint (outside window)
      rawDelta('t1', 4),                        // prior delta
      rawCheckpoint('tCK', ['a', 'b', 'c', 'd']), // window-start mainAgent checkpoint (target)
      rawDelta('t2', 6),
    ];
    const startIdx = 2; // window starts at the tCK checkpoint
    const seed = await inferCheckpointTsSeed(raws, startIdx);
    assert.ok(seed);
    assert.equal(seed.targetIdx, 2);
    // Replay includes target: positions 0,1 ← t0; 2,3 ← t1 (the delta before); none = tCK's own
    assert.deepEqual(seed.tsSeed, ['t0', 't0', 't1', 't1']);
  });

  it('skips non-mainAgent checkpoints to find the real target', async () => {
    const raws = [
      rawCheckpoint('t0', ['a']),
      rawCheckpoint('tTM', ['x', 'y'], false),  // teammate checkpoint — must be skipped
      rawCheckpoint('tCK', ['x', 'y', 'z']),     // first mainAgent checkpoint
    ];
    const seed = await inferCheckpointTsSeed(raws, 1);
    assert.ok(seed);
    assert.equal(seed.targetIdx, 2);
  });

  it('excludes teammate/sub entries from the positional timeline (no shift, no flatten)', async () => {
    // A teammate checkpoint carrying MORE messages than the main conversation must neither
    // contribute positions nor trigger a big-drop reset — the client's accumulator is main-only.
    const raws = [
      rawCheckpoint('t0', ['a', 'b']),               // main: 2 positions ← t0
      rawCheckpoint('tTM', ['x', 'y', 'z', 'w', 'q'], false), // teammate: 5 msgs — ignored entirely
      rawCheckpoint('tCK', ['a', 'b', 'c']),          // window-start mainAgent checkpoint (target)
    ];
    const seed = await inferCheckpointTsSeed(raws, 2);
    assert.ok(seed);
    assert.equal(seed.targetIdx, 2);
    // Only the 3 main positions exist; the teammate's 5 never enter the timeline.
    assert.deepEqual(seed.tsSeed, ['t0', 't0', 'tCK']);
    // generatedTs: positions 0,1 have no prior main (null); position 2's producer is t0.
    assert.deepEqual(seed.genTsSeed, [null, null, 't0']);
  });

  it('returns null when no mainAgent checkpoint exists in the window', async () => {
    const raws = [rawDelta('t1', 2), rawDelta('t2', 4)];
    assert.equal(await inferCheckpointTsSeed(raws, 0), null);
  });

  it('excludes a mainAgent:true SUB-AGENT checkpoint (raw marker), matching the client', async () => {
    // Old logs may carry mainAgent:true on a sub-agent request; the client drops it via
    // SUBAGENT_SYSTEM_RE, so the seed must too — otherwise positions shift and tsSeed[0] (used as
    // the session stable id) becomes the sub-agent's ts.
    const subRaw = JSON.stringify({ timestamp: 'tSUB', _isCheckpoint: true, mainAgent: true, body: { system: [{ type: 'text', text: 'You are a file search specialist working on a subtask.' }], messages: ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'] } });
    const raws = [
      rawCheckpoint('t0', ['a', 'b']),
      subRaw,                                        // 8 msgs, mainAgent:true, but a sub-agent
      rawCheckpoint('tCK', ['a', 'b', 'c', 'd']),     // window-start main checkpoint (target)
    ];
    const seed = await inferCheckpointTsSeed(raws, 2);
    assert.ok(seed);
    // The sub's 8 messages never enter the timeline; only the 4 main positions, first-carrier ts.
    assert.deepEqual(seed.tsSeed, ['t0', 't0', 'tCK', 'tCK']);
    assert.equal(seed.tsSeed[0], 't0', 'stable id must not become the sub-agent ts');
  });

  it('keeps a legitimate main entry whose MESSAGE content merely quotes a sub marker (raw-scan false positive)', async () => {
    // The whole-line marker scan matches "file search specialist" anywhere — including inside a
    // main-agent user's message text. The client only tests the SYSTEM prompt, so this line IS a
    // main-agent entry; dropping it would shift every later seed position (P2: over-exclusion).
    // Give the false-positive line a LARGER message count than the prior checkpoint so it adds a
    // position — only then can we tell "kept" apart from "dropped" (both would otherwise reuse t0).
    const mainRaw = JSON.stringify({
      timestamp: 'tM', _isCheckpoint: true, mainAgent: true,
      body: {
        system: [{ type: 'text', text: 'You are Claude Code, the official CLI.' }],
        tools: [{ name: 'Edit' }, { name: 'Bash' }, { name: 'Task' }, { name: 'Write' }, { name: 'Grep' }, { name: 'Glob' }],
        messages: [{ role: 'user', content: 'find the file search specialist config' }, { role: 'assistant', content: 'ok' }],
      },
    });
    const raws = [rawCheckpoint('t0', ['a']), mainRaw, rawCheckpoint('tCK', ['a', 'b', 'c'])];
    const seed = await inferCheckpointTsSeed(raws, 2);
    assert.ok(seed);
    // The false-positive main entry is kept and contributes its own position: 0 ← t0, 1 ← tM, 2 ← tCK.
    assert.deepEqual(seed.tsSeed, ['t0', 'tM', 'tCK']);
  });

  it('excludes a native TEAMMATE entry ("You are a Claude agent" + SendMessage), matching the client', async () => {
    // A native teammate's system prompt carries the "You are a Claude agent" marker and it is
    // granted the SendMessage tool; the client's isNativeTeammate excludes it, so the seed must
    // too. (isMainAgentRequest's TEAMMATE_SYSTEM_RE is the raw-scan mirror.)
    const tmRaw = JSON.stringify({
      timestamp: 'tTM', _isCheckpoint: true, mainAgent: true,
      body: {
        system: [{ type: 'text', text: 'You are a Claude agent, built on the SDK. running as an agent in a team' }],
        tools: [{ name: 'SendMessage' }, { name: 'Edit' }, { name: 'Bash' }],
        messages: ['x', 'y', 'z', 'w', 'q', 'r'],
      },
    });
    const raws = [rawCheckpoint('t0', ['a', 'b']), tmRaw, rawCheckpoint('tCK', ['a', 'b', 'c'])];
    const seed = await inferCheckpointTsSeed(raws, 2);
    assert.ok(seed);
    // The teammate's 6 messages never enter the timeline; stable id stays t0.
    assert.deepEqual(seed.tsSeed, ['t0', 't0', 'tCK']);
  });

  it('abandons the whole seed when a main checkpoint is unparseable (better none than wrong)', async () => {
    const badRaw = '{"timestamp":"tBAD","_isCheckpoint":true,"mainAgent":true,"body":{broken';
    const raws = [
      rawCheckpoint('t0', ['a']),
      badRaw,
      rawCheckpoint('tCK', ['a', 'b']),
    ];
    assert.equal(await inferCheckpointTsSeed(raws, 2), null);
  });

  it('abandons the whole seed when a main delta lacks _totalMessageCount', async () => {
    const noCountDelta = JSON.stringify({ timestamp: 'tD', _deltaFormat: 'v1', mainAgent: true });
    const raws = [
      rawCheckpoint('t0', ['a', 'b']),
      noCountDelta,
      rawCheckpoint('tCK', ['a', 'b', 'c']),
    ];
    assert.equal(await inferCheckpointTsSeed(raws, 2), null);
  });

  it('does NOT reset on a /clear-marked checkpoint that did not shrink (mirrors client prevCount)', async () => {
    // A later organic checkpoint still carrying the /clear marker in messages[0] but NOT smaller
    // than the running count is NOT a boundary — the client's isPostClearCheckpoint(entry, prevCount)
    // requires a shrink. Replaying it as a reset would re-stamp the folded prefix with the wrong ts.
    const clearMarkedBig = JSON.stringify({
      timestamp: 'tCK', _isCheckpoint: true, mainAgent: true,
      body: { messages: [{ role: 'user', content: '<command-name>/clear</command-name>' }, 'b', 'c', 'd', 'e'] },
    });
    const raws = [
      rawCheckpoint('t0', ['a', 'b', 'c']),  // 3 positions ← t0
      clearMarkedBig,                         // 5 msgs, clear marker, but GREW — not a boundary
    ];
    const seed = await inferCheckpointTsSeed(raws, 1);
    assert.ok(seed);
    // Positions keep first-carrier ts: 0,1,2 ← t0; 3,4 ← tCK (the growth), NO reset to tCK.
    assert.deepEqual(seed.tsSeed, ['t0', 't0', 't0', 'tCK', 'tCK']);
  });

  it('does NOT misread a JSON-escaped user_id as a user switch (delta vs checkpoint same user)', async () => {
    // metadata.user_id is a JSON-encoded string (quotes appear as \" in the raw line). A naive
    // [^"]+ regex truncates a delta line's user_id at the first escape (`{"`), so it never equals
    // the checkpoint's parsed value — every delta→checkpoint pair would be misread as a user
    // switch and reset the whole seed. The unescaped equality must hold, so the same user keeps
    // the first-carrier ts across both line shapes.
    const uid = JSON.stringify({ device_id: 'd', session_id: 's' }); // {"device_id":"d",...}
    const delta = JSON.stringify({
      timestamp: 'tD', _deltaFormat: 'v1', _totalMessageCount: 3, mainAgent: true,
      body: { metadata: { user_id: uid } },
    });
    const ckpt = JSON.stringify({
      timestamp: 'tCK', _isCheckpoint: true, mainAgent: true,
      body: { messages: ['a', 'b', 'c', 'd'], metadata: { user_id: uid } },
    });
    const seed = await inferCheckpointTsSeed([delta, ckpt], 1);
    assert.ok(seed);
    // Same user on both lines → no reset: positions 0,1,2 ← delta (tD), position 3 ← checkpoint.
    assert.deepEqual(seed.tsSeed, ['tD', 'tD', 'tD', 'tCK']);
  });
});

describe('spliceSeedIntoRaw', () => {
  it('inserts the seed arrays right after the opening brace without touching the body', async () => {
    const raw = rawCheckpoint('tCK', ['a', 'b']);
    const out = spliceSeedIntoRaw(raw, ['t0', 't1'], [null, 't0']);
    const parsed = JSON.parse(out);
    assert.deepEqual(parsed._tsSeed, ['t0', 't1']);
    assert.deepEqual(parsed._generatedTsSeed, [null, 't0']);
    assert.equal(parsed._isCheckpoint, true);
    assert.deepEqual(parsed.body.messages, ['a', 'b']);
    assert.equal(parsed.timestamp, 'tCK');
  });

  it('round-trips through the client seed shape (null for missing positions)', async () => {
    const out = spliceSeedIntoRaw('{"a":1}', ['x', null, 'y'], []);
    const parsed = JSON.parse(out);
    assert.deepEqual(parsed._tsSeed, ['x', null, 'y']);
    assert.deepEqual(parsed._generatedTsSeed, []);
  });
});

/**
 * checkpoint-ts-replay-parity.test.js — server replay vs client accumulator parity.
 *
 * The positional ts seed is generated server-side by replayPositionalTimeline
 * (packages/app/server/lib/checkpoint-ts.js) and consumed client-side by
 * applyBatchEntryTimestamps (apps/web/src/utils/sessionManager.js). They are TWO
 * implementations of the same positional state machine (first-carrier ts; big-drop
 * reset; /compact truncate-not-reset; transient-short exemption). If they drift, the
 * seed the server ships no longer matches what the client would compute on its own —
 * folded prompts get WRONG timestamps instead of collapsed ones (a worse failure).
 *
 * This suite drives both with the count-sequences that are exactly representable on
 * both sides (count-driven boundaries: growth / big-drop / compact / transient) and
 * asserts the timestamps / generatedTimestamps accumulators agree position-for-position.
 * (user-id and post-/clear boundaries are NOT paralleled here: the client derives them
 * from the full entry body/metadata while the server takes a summary flag, so an
 * apples-to-apples fixture is not meaningful for those two.)
 *
 * KEEP IN SYNC: replayPositionalTimeline (server) and applyBatchEntryTimestamps (client).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { replayPositionalTimeline } from '../packages/app/server/lib/checkpoint-ts.js';
import { applyBatchEntryTimestamps } from '../apps/web/src/utils/sessionManager.js';

const T = (s) => `2026-07-01T00:00:${String(s).padStart(2, '0')}.000Z`;

// Server side: a main-only summary sequence (mainAgent:true — replayPositionalTimeline
// skips anything else, mirroring the client's main-only feed).
function serverReplay(steps) {
  const summaries = steps.map((s, i) => ({
    timestamp: T(i + 1),
    count: s.count,
    mainAgent: true,
    postClear: false,
    compact: s.compact === true,
    userId: null,
    _seqEpoch: null,
  }));
  return replayPositionalTimeline(summaries);
}

// Client side: run the same counts through applyBatchEntryTimestamps as slimmed batch
// entries (body.messages emptied, _messageCount carries the count — the cold-load shape).
function clientReplay(steps) {
  const st = { timestamps: [], generatedTimestamps: [], currentStableId: null, prevUserId: null, prevMainAgentTs: null };
  steps.forEach((s, i) => {
    const entry = {
      timestamp: T(i + 1),
      mainAgent: true,
      body: { messages: [], metadata: {} },
      _slimmed: true,
      _messageCount: s.count,
    };
    if (s.compact === true) entry._compactContinuation = true;
    applyBatchEntryTimestamps(st, entry);
  });
  return { timestamps: st.timestamps, generatedTimestamps: st.generatedTimestamps };
}

function assertParity(steps, label) {
  const server = serverReplay(steps);
  const client = clientReplay(steps);
  assert.deepEqual(client.timestamps, server.timestamps, `${label}: timestamps diverge`);
  assert.deepEqual(client.generatedTimestamps, server.generatedTimestamps, `${label}: generatedTimestamps diverge`);
}

describe('replayPositionalTimeline ↔ applyBatchEntryTimestamps parity', () => {
  it('steady growth keeps first-carrier ts on both sides', () => {
    assertParity([{ count: 2 }, { count: 5 }, { count: 6 }], 'growth');
  });

  it('big-drop (non-transient) resets on both sides', () => {
    assertParity([{ count: 20 }, { count: 5 }, { count: 7 }], 'big-drop');
  });

  it('/compact continuation truncates without resetting on both sides', () => {
    assertParity([{ count: 30 }, { count: 10, compact: true }, { count: 12 }], 'compact');
  });

  it('transient short entry (<=4 after long) does NOT reset on either side', () => {
    assertParity([{ count: 30 }, { count: 2 }, { count: 32 }], 'transient');
  });

  it('a mixed sequence with several boundaries stays aligned', () => {
    assertParity(
      [{ count: 10 }, { count: 3 }, { count: 12 }, { count: 40 }, { count: 8, compact: true }, { count: 9 }],
      'mixed',
    );
  });
});

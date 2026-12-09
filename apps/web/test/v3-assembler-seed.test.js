/**
 * v3-assembler-seed.test.js — the client side of the v3 positional ts seed.
 *
 * The server (meta-rows.js readV2RequestsMeta) stamps a position-level tsSeed /
 * generatedTsSeed onto the cold window's first mainAgent row; v3Assembler.buildEntry
 * must carry them onto the assembled entry as _tsSeed / _generatedTsSeed so that
 * applyBatchEntryTimestamps can pour the folded prefix's real per-message timeline
 * into its accumulators (instead of collapsing every folded position to one ts).
 *
 * These tests pin:
 *   - row.tsSeed / generatedTsSeed map to entry._tsSeed / _generatedTsSeed (and are
 *     absent when the row carries none);
 *   - the seed survives the slim pass (entry-level fields outlive body.messages being
 *     emptied — the whole reason the seed rides at entry level);
 *   - applyBatchEntryTimestamps consumes it: folded positions get distinct ts,
 *     currentStableId aligns to seed[0], and an already-stamped _timestamp is never
 *     overwritten (backfill-only guard).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createV3Assembler } from '../src/utils/v3Assembler.js';
import { applyBatchEntryTimestamps } from '../src/utils/sessionManager.js';

const SID = 'c1234567-89ab-4cde-8f01-23456789abcd';
const T = (s) => `2026-07-01T00:00:${String(s).padStart(2, '0')}.000Z`;

function makeRow(seq, { tsSeed = null, genTsSeed = null } = {}) {
  const row = {
    sessionId: SID,
    seq,
    timestamp: T(seq),
    url: 'https://api.anthropic.com/v1/messages?beta=true',
    model: 'claude-fable-5',
    conv: 'mainAgent',
    mainAgent: true,
    kind: 'main',
  };
  if (tsSeed) row.tsSeed = tsSeed;
  if (genTsSeed) row.generatedTsSeed = genTsSeed;
  return row;
}

function freshSt() {
  return { timestamps: [], generatedTimestamps: [], currentStableId: null, prevUserId: null, prevMainAgentTs: null };
}

describe('v3Assembler seed mapping', () => {
  it('maps row.tsSeed / generatedTsSeed onto entry._tsSeed / _generatedTsSeed', () => {
    const asm = createV3Assembler();
    const entry = asm.buildEntry(makeRow(3, { tsSeed: ['a', 'b'], genTsSeed: [null, 'a'] }));
    assert.deepEqual(entry._tsSeed, ['a', 'b']);
    assert.deepEqual(entry._generatedTsSeed, [null, 'a']);
  });

  it('leaves the seed fields absent when the row carries none', () => {
    const asm = createV3Assembler();
    const entry = asm.buildEntry(makeRow(3));
    assert.equal('_tsSeed' in entry, false);
    assert.equal('_generatedTsSeed' in entry, false);
  });

  it('buildColdEntries carries the seed through too', () => {
    const asm = createV3Assembler();
    const out = asm.buildColdEntries([makeRow(1), makeRow(2, { tsSeed: ['x'], genTsSeed: [null] })]);
    assert.equal('_tsSeed' in out[0], false);
    assert.deepEqual(out[1]._tsSeed, ['x']);
  });
});

describe('applyBatchEntryTimestamps consumes the v3 seed', () => {
  it('a slimmed seeded first entry still pours per-position ts (entry-level seed survives slim)', () => {
    // The slim pass empties body.messages (keeping only _messageCount) BEFORE
    // applyBatchEntryTimestamps — the seed must live at entry level to survive it.
    const asm = createV3Assembler();
    const seed = [T(1), T(1), T(2), T(3)];
    const gen = [null, null, T(1), T(2)];
    const entry = asm.buildEntry(makeRow(3, { tsSeed: seed, genTsSeed: gen }));
    // Simulate the slim pass: body.messages dropped, only the count remains.
    entry.body.messages = [];
    entry._slimmed = true;
    entry._messageCount = 4;

    const st = freshSt();
    applyBatchEntryTimestamps(st, entry);
    assert.deepEqual(st.timestamps, seed, 'positions poured from the seed, not the carrier ts');
    assert.deepEqual(st.generatedTimestamps, gen);
    assert.equal(st.currentStableId, seed[0], 'stable id aligns to the seed start');
  });

  it('folded positions get distinct ts (the actual bug fix), not one carrier ts', () => {
    const asm = createV3Assembler();
    const seed = [T(1), T(1), T(5), T(9)];
    const entry = asm.buildEntry(makeRow(9, { tsSeed: seed, genTsSeed: [null, null, T(1), T(5)] }));
    entry.body.messages = [
      { role: 'user', content: 'p0' }, { role: 'assistant', content: 'a1' },
      { role: 'user', content: 'p2' }, { role: 'assistant', content: 'a3' },
    ];
    const st = freshSt();
    applyBatchEntryTimestamps(st, entry);
    const stamps = entry.body.messages.map((m) => m._timestamp);
    assert.deepEqual(stamps, seed);
    assert.ok(new Set(stamps).size > 1, 'folded prompts are NOT collapsed to a single ts');
  });

  it('does NOT overwrite an already-stamped _timestamp (backfill-only guard)', () => {
    const asm = createV3Assembler();
    const seed = [T(1), T(2)];
    const entry = asm.buildEntry(makeRow(2, { tsSeed: seed, genTsSeed: [null, T(1)] }));
    entry.body.messages = [
      { role: 'user', content: 'p0', _timestamp: 'KEEP-ME' },
      { role: 'user', content: 'p1' },
    ];
    const st = freshSt();
    applyBatchEntryTimestamps(st, entry);
    assert.equal(entry.body.messages[0]._timestamp, 'KEEP-ME');
    assert.equal(entry.body.messages[1]._timestamp, T(2));
  });

  it('a second mainAgent entry does NOT consume a foreign seed (accumulator non-empty)', () => {
    // useSeed requires st.timestamps.length === 0. The first entry leaves 2 accumulated
    // positions; the foreign entry grows the conversation to 4 AND carries a stale 4-long seed.
    // With the guard, the seed is ignored and the new positions (2,3) take the entry's own ts;
    // WITHOUT the guard the seed would overwrite them — so this test only passes if the guard
    // (sessionManager.js: st.timestamps.length === 0) actually fires.
    const asm = createV3Assembler();
    const st = freshSt();
    const first = asm.buildEntry(makeRow(1));
    first.body.messages = [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }];
    applyBatchEntryTimestamps(st, first); // → st.timestamps = [T(1), T(1)], currentStableId = T(1)
    assert.equal(st.timestamps.length, 2);

    const foreign = asm.buildEntry(makeRow(2, {
      tsSeed: [T(9), T(9), T(9), T(9)],
      genTsSeed: [null, null, null, null],
    }));
    foreign.body.messages = [
      { role: 'user', content: 'x' }, { role: 'assistant', content: 'y' },
      { role: 'user', content: 'p' }, { role: 'assistant', content: 'a' },
    ];
    applyBatchEntryTimestamps(st, foreign);

    // Existing positions untouched; the GROWN positions take the carrier ts (T(2)), not the seed.
    assert.deepEqual(st.timestamps, [T(1), T(1), T(2), T(2)], 'foreign seed must be ignored once the accumulator is non-empty');
    assert.equal(st.currentStableId, T(1), 'stable id must not be hijacked by a foreign seed');
  });
});

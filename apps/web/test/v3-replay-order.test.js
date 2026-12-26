import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createV3Assembler } from '../src/utils/v3Assembler.js';

function setup() {
  const asm = createV3Assembler();
  const row = (seq, inProgress = false) => ({ sessionId: 's', seq, conv: 'main', inProgress });
  const add = lines => asm.addConvLines('s', 'main', lines);
  add([{ seq: 1, t: 'snapshot', msgs: ['a'] }, { seq: 2, t: 'append', msgs: ['b'] }]);
  return { asm, row, add };
}

test('late completions recover the original prefix after the visible entries have been slimmed', () => {
  const { asm, row, add } = setup();
  const first = asm.buildEntry(row(2, true));
  first.body.messages.length = 0;
  add({ seq: 3, t: 'append', msgs: ['c'] });
  asm.buildEntry(row(3));
  asm.addRespLines('s', { seq: 2, body: 'reply' });
  const completed = asm.buildEntry(row(2));
  assert.equal(completed.response.body, 'reply');
  assert.deepEqual(completed.body.messages, ['a', 'b']);
  add({ seq: 4, t: 'append', msgs: ['d'] });
  assert.deepEqual(asm.buildEntry(row(4)).body.messages, ['a', 'b', 'c', 'd']);
});

test('timestamp order, duplicate broadcasts, and same-seq compact markers preserve causal state', () => {
  const { asm, row, add } = setup();
  add([{ seq: 4, t: 'snapshot', msgs: ['summary'] }, { seq: 4, t: 'ctl', op: 'compact' }]);
  add({ seq: 3, t: 'append', msgs: ['c'] });
  add({ seq: 2, t: 'append', msgs: ['b'] });
  const rows = [row(1), row(3), row(2), row(4)];
  assert.deepEqual(asm.buildColdEntries(rows).map(e => e.body.messages),
    [['a'], ['a','b','c'], ['a','b'], ['summary']]);
  asm.reset();
  assert.deepEqual(asm.buildEntry(row(1)).body.messages, []);
});

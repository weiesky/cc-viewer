import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { readV2ShardEntries } from '../server/lib/v2/adapter.js';
import { framePayloads } from '../server/lib/v2/cold-frames.js';
import { captureSource, validateSource } from '../server/lib/v2/read-boundary.js';
import { readFileSync, truncateSync, utimesSync, appendFileSync, mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setImmediate as turn } from 'node:timers/promises';
import { readV2ColdBundle, readV2NativeCold } from '../server/lib/v2/meta-rows.js';

const line = v => JSON.stringify(v) + '\n';
function fixture(t, size = 3) {
  const root = mkdtempSync(join(tmpdir(), 'ccv-boundary-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'sessions', 's');
  mkdirSync(join(dir, 'conversations/main'), { recursive: true });
  const conv = join(dir, 'conversations/main/e0.jsonl');
  const journal = join(dir, 'journal.jsonl');
  const resp = join(dir, 'responses.jsonl');
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ sessionId: 's', wireFormat: 2 }));
  writeFileSync(journal, line({ ph: 'meta', wireFormat: 2 }));
  const push = seq => {
    const evt = seq % 5 === 1 ? 'snapshot' : 'append';
    appendFileSync(conv, line({ seq, t: evt, msgs: [{ role: 'user', content: '中文🌱' + seq }] }));
    appendFileSync(journal, line({
      seq, kind: 'main', ph: 'req', ts: new Date(seq * 1000).toISOString(), url: '/messages',
      conv: 'main', evt, epoch: 0, msgTo: (seq - 1) % 5 + 1,
    }));
    appendFileSync(resp, line({ seq, body: { seq } }));
    appendFileSync(journal, line({ seq, ph: 'done', http: 200 }));
  };
  for (let i = 1; i <= size; i++) push(i);
  return { dir, conv, journal, resp, push };
}
const seqs = frames => frames.flatMap(s => JSON.parse(s).lines.map(l => l.seq));

test('join only requests with the same read boundary, including file growth during classification', async t => {
  const { dir, push } = fixture(t, 60);
  const first = readV2ColdBundle(dir);
  const same = readV2ColdBundle(dir);
  await turn();
  push(61);
  const late = readV2ColdBundle(dir);
  const [a, b, c] = await Promise.all([first, same, late]);
  assert.equal(a, b);
  assert.equal(a.meta.rows.length, 60);
  assert.equal(seqs(a.native.convPayloads).at(-1), 60);
  assert.equal(seqs(a.native.respPayloads).at(-1), 60);
  assert.equal(c.meta.rows.length, 61);
  assert.equal(seqs(c.native.convPayloads).at(-1), 61);
});

test('torn tails never enter frames or coverage, all complete events are covered', async t => {
  const { dir, conv, resp } = fixture(t);
  appendFileSync(conv, '{"seq":4,"t":"append"');
  appendFileSync(resp, '{"seq":3,"body":');
  const { native } = await readV2ColdBundle(dir);
  assert.deepEqual(seqs(native.convPayloads), [1, 2, 3]);
  assert.deepEqual(seqs(native.respPayloads), [1, 2, 3]);
  assert.deepEqual([...native.convSeqs.get('s\0main').seqs], [1, 2, 3]);
});

test('a single file read never chases the next append after yielding', async t => {
  const { dir, conv } = fixture(t);
  writeFileSync(conv, line({ seq: 1, t: 'snapshot', msgs: ['x'.repeat(2 ** 20)] }) +
    line({ seq: 2, t: 'append', msgs: ['two'] }));
  const pending = turn().then(() => appendFileSync(conv, line({ seq: 3, t: 'append', msgs: ['three'] })));
  const cold = await readV2NativeCold(dir, [{ sessionId: 's', seq: 1 }]);
  await pending;
  assert.deepEqual(seqs(cold.convPayloads), [1, 2]);
});

test('a replaced file invalidates a cold read before publication', async t => {
  const { dir, conv, journal, resp, push } = fixture(t, 60);
  const result = readV2ColdBundle(dir);
  await turn();
  for (const file of [conv, journal, resp]) renameSync(file, file + '.old');
  push(1);
  const { meta, native } = await result;
  assert.deepEqual(meta.rows.map(row => row.seq), [1]);
  assert.deepEqual(seqs(native.respPayloads), [1]);
  assert.deepEqual(seqs(native.convPayloads), [1]);
});

function configure(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const samples = [];
  const capture = sample => samples.push(sample);
  channel('ccv.cold').subscribe(capture);
  t.after(() => channel('ccv.cold').unsubscribe(capture));
  return samples;
}

test('ordered and general replay agree on Unicode, seed, ring, coverage and frame lengths', async t => {
  const { dir, conv, push } = fixture(t, 13);
  const metrics = configure(t, { CCV_COLD_STREAM: 'force', CCV_NATIVE_INDEX: 'off' });
  writeFileSync(conv, readFileSync(conv, 'utf8').trim().replaceAll('\n', ' \r\n  ') + '\r\n');
  const opts = { limit: 6, stampCheckpointTs: true };
  const old = await readV2ColdBundle(dir, opts);
  const plan = await readV2ColdBundle(dir, { ...opts, stream: true });
  assert.ok(metrics.some(s => s.ordered));
  push(14);
  for (const key of ['respPayloads', 'convPayloads']) {
    const frames = plan.native[key];
    assert.deepEqual([...framePayloads(frames)], old.native[key]);
    assert.deepEqual([...framePayloads(frames)], old.native[key]);
    assert.deepEqual(frames.map(f => f.length), old.native[key].map(f => f.length));
  }
  assert.deepEqual(plan.meta, old.meta);
  assert.deepEqual(plan.mainAgentRing, old.mainAgentRing);
  assert.deepEqual(plan.native.convSeqs, old.native.convSeqs);
  truncateSync(conv, 0);
  assert.throws(() => [...framePayloads(plan.native.convPayloads)], { code: 'CCV_SOURCE_CHANGED' });
});

test('a same-seq control marker triggers full replay before any deferred frame is published', async t => {
  const { dir, conv } = fixture(t, 6);
  const metrics = configure(t, { CCV_COLD_STREAM: 'force', CCV_NATIVE_INDEX: 'off' });
  appendFileSync(conv, line({ t: 'ctl', seq: 6, op: 'compact' }));
  const plan = await readV2ColdBundle(dir, { limit: 1, stream: true });
  assert.ok(metrics.some(s => s.orderedFallback));
  const rows = [...framePayloads(plan.native.convPayloads)].flatMap(f => JSON.parse(f).lines);
  assert.deepEqual(rows.map(r => r.t), ['snapshot', 'ctl']);
  assert.ok(plan.native.convSeqs.get('s\0main').kinds.get(6).has('compact'));
});

test('idle sessions can resume, only marked archived parts use the shadow index', async t => {
  const { dir, journal, push } = fixture(t, 13);
  const metrics = configure(t, { CCV_FROZEN_INDEX: 'shadow' });
  utimesSync(journal, 1, 1);
  const idle = captureSource(dir, {});
  assert.equal(idle.mode, 'inactive');
  push(14);
  validateSource(idle);
  assert.equal(captureSource(dir, {}).mode, 'active');
  const part = join(dir, 'parts', '1');
  mkdirSync(part, { recursive: true });
  for (const name of ['journal.jsonl', 'responses.jsonl', 'conversations']) renameSync(join(dir, name), join(part, name));
  const meta = { sessionId: 's', wireFormat: 2, frozen: true, pid: 0 };
  writeFileSync(join(part, 'meta.json'), line(meta));
  writeFileSync(join(part, 'cut.json'), line({ cutSeq: 14 }));
  const frozen = captureSource(part, meta);
  assert.equal(frozen.mode, 'frozen');
  for (const [beforeSeq, limit] of [[15, 1], [14, 3], [11, 7]]) {
    const page = await readV2ShardEntries(dir, { beforeSeq, limit, cached: false });
    assert.equal(page.oldestSeq, beforeSeq - limit);
    assert.equal(page.entries.length, limit);
  }
  assert.equal(metrics.filter(s => s.frozenBuild).length, 1);
  assert.equal(metrics.filter(s => s.frozenShadowMatch).length, 3);
  appendFileSync(join(part, 'responses.jsonl'), '{"seq":15');
  assert.throws(() => validateSource(frozen), { code: 'CCV_SOURCE_CHANGED' });
  const page = await readV2ShardEntries(dir, { beforeSeq: 15, limit: 1 });
  assert.equal(page.entries.length, 1);
  assert.equal(metrics.filter(s => s.frozenBuild).length, 2);
  assert.ok(metrics.some(s => s.frozenDeclined));
});

// Real worker messages, isolated v2 fixtures and on-disk results. A done
// acknowledgement alone does not prove that a new snapshot was published.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { iterateJsonlTolerant, readJsonlTolerant } from '../server/lib/v2/replay.js';
import { captureFile } from '../server/lib/v2/read-boundary.js';
import { StatsSourceCache } from '../server/lib/stats-source-cache.js';
import { aggregateRecords } from '../server/lib/proxy/proxy-stats.js';
import { writeJsonAtomic } from '../server/lib/json-store.js';
import { requestStatsRefresh } from '../server/routes/_stats-refresh.js';

const row = obj => JSON.stringify(obj) + '\n';
const req = (seq, msgTo, epoch = 0) => ({ ph: 'req', seq, kind: 'main', model: 'm', msgTo, epoch });
const done = (seq, n) => ({ ph: 'done', seq, usage: { in: n, out: 2, cr: 3, cw: 4 } });
const event = (seq, content) => ({ seq, t: 'append', msgs: [{ role: 'user', content }] });
const key = 'sessions/20261227_sid';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ccv-stats-stream-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'viewed');
  const dir = join(project, key);
  const main = join(dir, 'conversations', 'main');
  const journal = join(dir, 'journal.jsonl');
  const output = join(project, 'viewed.json');
  mkdirSync(main, { recursive: true });
  writeFileSync(join(dir, 'meta.json'), row({ sessionId: 'sid', wireFormat: 2 }));
  writeFileSync(journal, row({ ph: 'meta', wireFormat: 2 }));
  const start = (heap = 96, onceOnly = false) => {
    const w = new Worker(new URL('../server/lib/stats-worker.js', import.meta.url), {
      execArgv: [], resourceLimits: { maxOldGenerationSizeMb: heap },
      env: { HOME: root, TMPDIR: root, CLAUDE_CONFIG_DIR: root, CCV_LOG_DIR: root, CCV_INSTANCE_ID: '' },
    });
    t.after(() => w.terminate());
    return async (type = 'update', options = {}) => {
      const reply = once(w, 'message', { signal: AbortSignal.timeout(30000) });
      w.postMessage({ type, projectName: 'viewed', logFile: dir, logDir: root, ...options });
      const [message] = await reply;
      if (onceOnly) await w.terminate();
      assert.equal(message.type, type + '-done', message.message);
      assert.ok(!message.failed);
      const { updatedAt, ...stats } = JSON.parse(readFileSync(output, 'utf8'));
      assert.ok(Number.isFinite(Date.parse(updatedAt)));
      return stats;
    };
  };
  return { root, project, dir, main, journal, output, start };
}

test('bounded heap: large single epoch and journal, cold and warm targeted updates', async t => {
  const { main, journal, start } = fixture(t);
  const stress = !!process.env.CCV_STATS_STRESS;
  const heap = stress ? 96 : 32;
  const n = stress ? 480 : 160;
  const big = 'x'.repeat(256 * 1024);
  const prompts = [];
  for (let i = 1; i <= n; i++) {
    const text = 'prompt ' + i + big;
    prompts.push(text.slice(0, 100));
    appendFileSync(journal, row({ ...req(i, i), params: { ignored: big } }) + row(done(i, 1)));
    appendFileSync(join(main, 'e0.jsonl'), row(event(i, text)));
  }
  const cold = start(heap);
  const stats = await cold('init');
  assert.deepEqual(stats.files[key].preview, prompts);
  assert.deepEqual(stats.summary, { fileCount: 1, sessionCount: 1, turnCount: n, requestCount: n,
    input_tokens: n, output_tokens: 2*n, cache_read_input_tokens: 3*n, cache_creation_input_tokens: 4*n });
  const warm = start(heap);
  for (const type of ['init', 'scan-all', 'update', 'update']) assert.deepEqual(await warm(type), stats);
});

test('suffix folds match a fresh replay after late done, edits, new epochs and incomplete tails', async t => {
  const { main, journal, output, start } = fixture(t);
  const e2 = join(main, 'e2.jsonl');
  const e10 = join(main, 'e10.jsonl');
  const live = start();
  const check = async (type = 'update') => {
    const stats = await live(type);
    unlinkSync(output);
    assert.deepEqual(await start(96, true)('init'), stats);
    return stats;
  };
  writeFileSync(e10, row(event(3, 'last')) + row(event(4, 'first')));
  appendFileSync(journal, row(req(3, 12, 10)) + row(req(1, 2, 2)) + row(req(2, 3, 2)) +
    row(done(4, 9)) + row(req(4, 13, 10)) + row(req(1, 99, 99)) + row({ ph: 'done', seq: 2 }) + row(done(2, 80)));
  await check('init');
  const suggestion = '[SUGGESTION MODE: exclude]';
  const ctl = { seq: 3, t: 'ctl', op: 'replace-tail', msg: { role: 'user', content: '多行\n提示' } };
  writeFileSync(e2, row(event(1, 'first')) + row(event(2, suggestion)) + row(ctl) +
    row({ ...ctl, seq: 4, msg: { role: 'user', content: suggestion } }) + '{bad}\n');
  let s = await check('scan-all');
  assert.deepEqual(s.files[key].preview, ['first', '多行 提示', 'last']);
  assert.equal(s.summary.turnCount, 3);
  assert.equal(s.summary.sessionCount, 2);
  assert.equal(s.summary.input_tokens, 9);
  assert.equal(s.files[key].models.m.input_tokens, 0);
  appendFileSync(journal, row(done(1, 6)) + row(done(1, 100)));
  s = await check();
  assert.equal(s.summary.input_tokens, 15);
  assert.equal(s.files[key].models.m.input_tokens, 6);
  writeFileSync(e2, readFileSync(e2, 'utf8').replace('first', 'other'));
  assert.equal((await check('scan-all')).files[key].preview[0], 'other');
  writeFileSync(e2, readFileSync(e2, 'utf8').replace('other', 'third') + row(event(5, 'append')));
  assert.deepEqual((await check()).files[key].preview, ['third', '多行 提示', 'append', 'last', 'first']);
  writeFileSync(e10, JSON.stringify(event(6, '完整')));
  assert.equal((await check()).files[key].preview.at(-1), '完整');
  appendFileSync(e10, 'invalid\n' + row(event(7, 'later')).slice(0, -3));
  assert.equal((await check()).files[key].preview.at(-1), 'append');
  appendFileSync(e10, row(event(7, 'later')).slice(-3));
  assert.equal((await check()).files[key].preview.at(-1), 'later');
  renameSync(e10, e10 + '.old');
  writeFileSync(e10, row(event(8, 'replacement')));
  assert.equal((await check()).files[key].preview.at(-1), 'replacement');
  unlinkSync(e2);
  assert.deepEqual((await check('scan-all')).files[key].preview, ['replacement']);
});

test('JSONL iterator is lazy, preserves UTF-8 across chunks and only catches parse errors', t => {
  const { journal } = fixture(t);
  const text = '中文😀';
  writeFileSync(journal, row(text) + 'bad\n' + JSON.stringify(42));
  let lines = 0;
  const it = iterateJsonlTolerant(journal, { chunkBytes: 2, onLine() { lines++; } });
  assert.equal(it.next().value, text);
  assert.equal(lines, 1);
  assert.throws(() => it.throw(new SyntaxError('consumer')), /consumer/);
  assert.deepEqual(readJsonlTolerant(journal), [text, 42]);
});

test('cache validates growth, charges entries, evicts and recovers from an aborted fold', t => {
  const { journal, main } = fixture(t);
  const cache = new StatsSourceCache(4096);
  const other = join(main, 'e0.jsonl');
  let reads = 0;
  const load = (path, fail) => cache.fold(captureFile(path), () => [], (state, rows) => {
    for (const value of rows) {
      state.push(value);
      reads++;
      if (fail) throw new Error('interrupted');
    }
  }, () => 1800);
  writeFileSync(journal, '1\n2\n');
  assert.deepEqual(load(journal), [1, 2]);
  load(journal);
  assert.equal(reads, 2);
  appendFileSync(journal, '3\n');
  assert.deepEqual(load(journal), [1, 2, 3]);
  assert.equal(reads, 3);
  writeFileSync(journal, '9\n2\n3\n4\n');
  assert.deepEqual(load(journal), [9, 2, 3, 4]);
  assert.equal(reads, 7);
  writeFileSync(other, '0\n');
  load(other);
  load(journal);
  assert.equal(reads, 12);
  appendFileSync(journal, '5\n');
  assert.throws(() => load(journal, true), /interrupted/);
  assert.deepEqual(load(journal), [9, 2, 3, 4, 5]);
});

test('confirmed deletion, unreadable journal and proxy-only projects are distinct', async t => {
  const { project, journal, dir, start } = fixture(t);
  const run = start();
  appendFileSync(journal, row(req(1, 2)));
  const good = await run('init');
  unlinkSync(journal);
  mkdirSync(journal);
  assert.deepEqual(await run('scan-all'), good);
  rmSync(dir, { recursive: true });
  assert.equal((await run('scan-all')).summary.fileCount, 0);
  const shards = ['01','02'].map(day => join(project, 'proxy_2026-01-' + day + '.jsonl'));
  const rows = Array.from({ length: 70 }, (_, i) => ({
    ts: new Date(1767225600000 + (i % 43) * 1000).toISOString(), model: 'm', profile_id: 'p',
    path: '/v1', final_status: i % 2 ? 200 : 503, attempts: 2, retries: 1, retry_codes: [503],
    duration_ms: 100 - i, extra: 'x'.repeat(5000) + i,
  }));
  writeFileSync(shards[0], rows.slice(0, 40).map(row).join(''));
  writeFileSync(shards[1], rows.slice(40, 69).map(row).join(''));
  assert.deepEqual((await run()).proxyStats, aggregateRecords(rows.slice(0, 69)));
  appendFileSync(shards[1], row(rows[69]));
  assert.deepEqual((await run()).proxyStats, aggregateRecords(rows));
  shards.forEach(file => unlinkSync(file));
  assert.deepEqual((await run('scan-all')).proxyStats, aggregateRecords([]));
});

test('failed validation never replaces a readable snapshot or leaks its lock', t => {
  const { output, project } = fixture(t);
  writeJsonAtomic(output, { old: true });
  assert.throws(() => writeJsonAtomic(output, {}, { validate() {
    assert.ok(existsSync(output + '.lock'));
    throw new Error('failed validation');
  } }), /failed validation/);
  assert.deepEqual(JSON.parse(readFileSync(output)), { old: true });
  assert.deepEqual(readdirSync(project).sort(), ['sessions', 'viewed.json']);
});

test('refresh waiters stay with their worker and reject failed or stale replies', () => {
  const worker = new EventEmitter();
  const sent = [];
  worker.postMessage = m => sent.push(m);
  const deps = { statsWorker: worker };
  const codes = [];
  const res = { writeHead: n => codes.push(n), end() {} };
  requestStatsRefresh(res, deps, '/tmp');
  requestStatsRefresh(res, deps, '/tmp');
  assert.equal(sent.length, 1);
  worker.emit('message', { type: 'scan-all-done', scanId: -1 });
  assert.deepEqual(codes, []);
  worker.emit('message', { type: 'scan-all-done', scanId: sent[0].scanId, failed: true });
  assert.deepEqual(codes, [500, 500]);
  requestStatsRefresh(res, deps, '/tmp');
  worker.emit('exit', 1);
  assert.deepEqual(codes, [500, 500, 500]);
  assert.equal(worker.listenerCount('message'), 0);
});

test('two writers racing to refresh one project publish only complete snapshots', async t => {
  const { journal, output, main, start, project } = fixture(t);
  const a = start();
  const b = start();
  for (let seq = 1; seq <= 4; seq++) {
    appendFileSync(journal, row(req(seq, seq)) + row(done(seq, 1)));
    appendFileSync(join(main, 'e0.jsonl'), row(event(seq, 'p' + seq)));
    const snapshots = await Promise.all([a(), b()]);
    for (const data of snapshots) assert.equal(data.summary.requestCount, seq);
    assert.equal(JSON.parse(readFileSync(output)).files[key].preview.length, seq);
    assert.deepEqual(readdirSync(project).sort(), ['sessions', 'viewed.json']);
  }
});

test('unusable proxy entries do not block healthy shards or session updates', async t => {
  const { project, journal, start } = fixture(t);
  const refresh = start();
  const bad = join(project, 'proxy_2026-01-01.jsonl');
  const good = join(project, 'proxy_2026-01-02.jsonl');
  mkdirSync(bad);
  const record = { ts: '2026-01-02T00:00:00Z', model: 'm', attempts: 1, final_status: 200, duration_ms: 120 };
  writeFileSync(good, row(record));
  appendFileSync(journal, row(req(1, 1)) + row(done(1, 42)));
  const first = await refresh('init');
  assert.equal(first.summary.input_tokens, 42);
  assert.deepEqual(first.proxyStats, aggregateRecords([record]));
  rmSync(bad, { recursive: true });
  const recovered = { ...record, ts: '2026-01-01T00:00:00Z', final_status: 503 };
  writeFileSync(bad, 'null\n' + row(recovered));
  appendFileSync(journal, row(req(2, 3)));
  const next = await refresh('scan-all');
  assert.equal(next.summary.requestCount, 2);
  assert.deepEqual(next.proxyStats, aggregateRecords([recovered, record]));
});

test('unavailable preview or metadata leaves journal counts intact and recovery visible', async t => {
  const { dir, main, journal, start } = fixture(t);
  const refresh = start();
  appendFileSync(journal, row(req(1, 1)) + row(done(1, 23)));
  rmSync(main, { recursive: true });
  writeFileSync(main, 'unavailable');
  const first = await refresh('init');
  assert.equal(first.summary.input_tokens, 23);
  assert.deepEqual(first.files[key].preview, []);
  unlinkSync(main);
  mkdirSync(main);
  writeFileSync(join(main, 'e0.jsonl'), row(event(1, 'visible again')));
  unlinkSync(join(dir, 'meta.json'));
  mkdirSync(join(dir, 'meta.json'));
  const recovered = await refresh('scan-all');
  assert.deepEqual(recovered.files[key].preview, ['visible again']);
  assert.deepEqual(recovered.summary, first.summary);
});

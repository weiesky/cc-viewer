import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ColdLane } from '../server/lib/v2/cold-worker.js';

test('cold lane shares a read, cancels independently and bounds distinct jobs', async () => {
  let calls = 0;
  const gate = Promise.withResolvers();
  const lane = new ColdLane(async () => { calls++; return gate.promise; }, 2);
  const client = new AbortController();
  const first = lane.request('a', {}, client.signal);
  const second = lane.request('a', {});
  const queued = lane.request('b', {});
  await assert.rejects(lane.request('c', {}), { code: 'CCV_COLD_BUSY' });
  client.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(calls, 1);
  gate.resolve(42);
  assert.deepEqual(await Promise.all([second, queued]), [42, 42]);
  assert.equal(calls, 2);
  assert.equal(lane.jobs.size, 0);
});

test('last subscriber stops work, recovery runs once only for worker failure', async () => {
  const client = new AbortController();
  let stopped = false, retries = 0;
  const lane = new ColdLane((dir, options, signal) => new Promise((resolve, reject) => {
    if (dir === 'bad') return reject(Error('test failure'));
    signal.addEventListener('abort', () => { stopped = true; reject(signal.reason); });
  }));
  const retry = () => ++retries;
  const first = lane.request('a', {}, client.signal, retry);
  client.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.ok(stopped);
  assert.equal(await lane.request('bad', {}, undefined, retry), 1);
});

test('retry and format decisions are made once, outside the worker lane', async () => {
  for (const code of ['CCV_SOURCE_CHANGED', 'CCV_UNSUPPORTED_WIRE']) {
    const lane = new ColdLane(async () => { throw Object.assign(new Error(code), { code }); });
    await assert.rejects(lane.request('a', {}, undefined, () => assert.fail('unsafe fallback')), { code });
    assert.equal(lane.jobs.size, 0);
  }
});

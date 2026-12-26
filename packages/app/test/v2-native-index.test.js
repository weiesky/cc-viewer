import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { channel } from 'node:diagnostics_channel';
import { indexBinary, openIndexedEpoch } from '../server/lib/v2/native-index.js';
import { readV2NativeCold } from '../server/lib/v2/meta-rows.js';

function setup(t) {
  const temp = mkdtempSync(join(tmpdir(), 'ccv-index-'));
  const dir = join(temp, 'sessions', 'fixture');
  const old = process.env.CCV_NATIVE_INDEX;
  const samples = [];
  const collect = event => samples.push(event);
  channel('ccv.cold').subscribe(collect);
  t.after(() => {
    channel('ccv.cold').unsubscribe(collect);
    if (old === undefined) delete process.env.CCV_NATIVE_INDEX;
    else process.env.CCV_NATIVE_INDEX = old;
    rmSync(temp, { recursive: true, force: true });
  });
  const root = join(dir, 'conversations', 'main');
  mkdirSync(root, { recursive: true });
  const file = join(root, 'e0.jsonl');
  const prefix = '{"seq":1,"t":"snapshot","msgs":["中文"]}\r\n\n';
  const rest = '{"t":"snapshot","seq":2}\n{"seq":3,"t":"append"}\n{"seq":4,"t":"append"}\n';
  writeFileSync(file, prefix + rest);
  const read = () => readV2NativeCold(dir, [{ sessionId: dir.split(/[/\\]/).at(-1), seq: 3 }]);
  return { file, prefix, rest, read, samples };
}

test('a missing or disabled native helper leaves the JS path usable', async t => {
  const { file, read } = setup(t);
  process.env.CCV_NATIVE_INDEX = 'off';
  assert.equal(await openIndexedEpoch(file, 3), null);
  const js = await read();
  assert.equal(js.convPayloads.length, 1);
  if (!existsSync(indexBinary)) {
    process.env.CCV_NATIVE_INDEX = 'force';
    assert.deepEqual(await read(), js);
    assert.notEqual(process.env.CCV_REQUIRE_NATIVE, '1', 'required stage binary missing');
  }
});

test('native skips the exact UTF-8 prefix, preserves coverage and declines malformed data',
  { skip: !existsSync(indexBinary) }, async t => {
    const { file, prefix, rest, read, samples } = setup(t);
    process.env.CCV_NATIVE_INDEX = 'off';
    const js = await read();
    process.env.CCV_NATIVE_INDEX = 'force';
    assert.deepEqual(await read(), js);
    assert.equal(samples.at(-1)?.nativeSkippedBytes, Buffer.byteLength(prefix));
    writeFileSync(file, '{bad}\n' + rest);
    assert.equal(await openIndexedEpoch(file, 3), null);
    const fallback = await read();
    process.env.CCV_NATIVE_INDEX = 'off';
    assert.deepEqual(fallback, await read());
  });

test('shadow compares byte positions without skipping any JS input',
  { skip: !existsSync(indexBinary) }, async t => {
    const { read, samples } = setup(t);
    process.env.CCV_NATIVE_INDEX = 'off';
    const expected = await read();
    process.env.CCV_NATIVE_INDEX = 'shadow';
    assert.deepEqual(await read(), expected);
    assert.deepEqual(samples.at(-1), { nativeShadowMatch: true });
  });

test('a native seek cannot skip the real checkpoint for a journal orphan', { skip: !existsSync(indexBinary) }, async t => {
  const { file } = setup(t);
  const dir = join(file, '..', '..', '..');
  const reqs = new Map([1, 3, 4].map(seq => [seq, { seq, conv: 'main', evt: seq === 1 ? 'snapshot' : 'append' }]));
  const read = () => readV2NativeCold(dir, [{ sessionId: 'fixture', seq: 3 }], undefined, {
    requests: new Map([[dir, reqs]]),
  });
  process.env.CCV_NATIVE_INDEX = 'force';
  const native = await read();
  process.env.CCV_NATIVE_INDEX = 'off';
  assert.deepEqual(native, await read());
  assert.deepEqual(JSON.parse(native.convPayloads[0]).lines.map(l => l.seq), [1, 3, 4]);
});

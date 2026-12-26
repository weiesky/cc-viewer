// Check the actual lookup path, IPC and permissions inside a staged package.
import { mkdtempSync, writeFileSync, closeSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root = resolve(process.argv[2] || 'packages/app');
const { indexBinary, openIndexedEpoch } = await import(pathToFileURL(join(root, 'server/lib/v2/native-index.js')));
const dir = mkdtempSync(join(tmpdir(), 'ccv-check-native-'));
try {
  const first = '{"seq":1,"t":"snapshot"}\n';
  const file = join(dir, 'e0.jsonl');
  writeFileSync(file, first + '{"seq":2,"t":"snapshot"}\n');
  process.env.CCV_NATIVE_INDEX = 'force';
  const result = await openIndexedEpoch(file, 2);
  if (result) closeSync(result.fd);
  if (process.argv.includes('--missing')) {
    assert.equal(existsSync(indexBinary), false);
    assert.equal(result, null);
  } else {
    assert.equal(result?.startOffset, Buffer.byteLength(first), 'packaged index binary failed');
  }
  console.log('Native package smoke OK:', process.platform, process.arch);
} finally { rmSync(dir, { recursive: true, force: true }); }

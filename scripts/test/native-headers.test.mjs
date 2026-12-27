import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

// Resolve the exact copies used for desktop packaging, independent of global npm.
const electron = createRequire(new URL('../../apps/electron/package.json', import.meta.url));
const builder = createRequire(electron.resolve('electron-builder'));
const appBuilder = createRequire(builder.resolve('app-builder-lib'));
const rebuild = createRequire(appBuilder.resolve('@electron/rebuild'));
const gyp = rebuild.resolve('node-gyp/bin/node-gyp.js');
const tar = appBuilder('tar');
const digest = data => createHash('sha256').update(data).digest('hex');

test('desktop archive tools handle file and streamed headers and reject a checksum mismatch', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ccv-headers-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const version = '24.0.0';
  const file = join(root, 'headers.tar.gz');
  const name = `node-v${version}-headers.tar.gz`;
  await mkdir(join(root, 'include'));
  await writeFile(join(root, 'include', 'fixture.h'), 'fixture');
  await tar.create({ cwd: root, prefix: 'headers', file, portable: true, gzip: true }, ['include']);
  const unpacked = join(root, 'unpacked');
  await mkdir(unpacked);
  await tar.extract({ file, cwd: unpacked, strip: 1 });
  assert.equal(await readFile(join(unpacked, 'include', 'fixture.h'), 'utf8'), 'fixture');

  const archive = await readFile(file);
  const lib = Buffer.from('fixture lib');
  let checksum = digest(archive);
  const server = createServer((req, res) => {
    if (req.url.endsWith('/' + name)) return res.end(archive);
    if (req.url.endsWith('/node.lib')) return res.end(lib);
    if (req.url.endsWith('/SHASUMS256.txt')) {
      return res.end(`${checksum}  ${name}\n${digest(lib)}  win-${process.arch}/node.lib\n`);
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const install = dir => promisify(execFile)(process.execPath, [
    gyp, 'install', version, '--devdir=' + join(root, dir),
    '--dist-url=http://127.0.0.1:' + server.address().port, '--noproxy=127.0.0.1',
  ], { cwd: root, timeout: 15000 });
  await install('valid');
  assert.equal(await readFile(join(root, 'valid', version, 'include', 'fixture.h'), 'utf8'), 'fixture');
  checksum = digest('different archive');
  await assert.rejects(install('invalid'), /checksum.*not match/i);
});

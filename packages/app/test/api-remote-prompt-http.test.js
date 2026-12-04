// CLI-tier HTTP smoke for POST /api/remote-prompt: proves the route is registered and the
// real request prelude (auth → host allowlist → dispatch) reaches it. Successful injection is
// covered at the handler tier (api-remote-prompt.test.js) because chatQueue initializes only
// in CLI-mode setup, which this workspace-mode boot deliberately avoids.
// Port window 19820-19829 (unique in the repo).
// Runs only under `pnpm run test:cli` (CCV_TEST_CLI=1); see test/_helpers/cli-tier.mjs.

import { it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describeCli } from './_helpers/cli-tier.mjs';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-remote-prompt-http-'));
mkdirSync(join(tmpDir, 'logs'), { recursive: true });
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';
process.env.NODE_ENV = 'test';
delete process.env.CCV_BASE_URL;
delete process.env.CCV_BASE_PATH;
delete process.env.CCV_ALLOWED_HOSTS;
delete process.env.CCV_USE_PASSWORD;
delete process.env.CCV_PASSWORD;
process.env.CCV_START_PORT = '19820';
process.env.CCV_MAX_PORT = '19829';

function raw(port, path, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    if (body != null) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

describeCli('POST /api/remote-prompt (HTTP smoke)', { concurrency: false }, () => {
  let mod, port;
  before(async () => {
    mod = await import('../server/server.js');
    const srv = await mod.startViewer();
    assert.ok(srv, 'server should start');
    port = mod.getPort();
    assert.ok(port > 0);
  });
  after(async () => {
    try { await mod.stopViewer(); } catch {}
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it('reaches the route: loopback headerless caller gets 400 missing_target (not 401/404)', async () => {
    // No token (loopback is auth-exempt), no Origin (CLI path passes the same-origin guard).
    const r = await raw(port, '/api/remote-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { text: 'hi' },
    });
    assert.equal(r.status, 400);
    assert.equal(JSON.parse(r.body).error, 'missing_target');
  });

  it('403s a cross-site browser Origin', async () => {
    const r = await raw(port, '/api/remote-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', Host: `127.0.0.1:${port}` },
      body: { text: 'hi', project: 'x' },
    });
    assert.equal(r.status, 403);
    assert.equal(JSON.parse(r.body).error, 'forbidden');
  });

  it('404 target_not_found for an unknown project', async () => {
    const r = await raw(port, '/api/remote-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { text: 'hi', project: 'ghost-proj-xyz' },
    });
    assert.equal(r.status, 404);
    assert.equal(JSON.parse(r.body).error, 'target_not_found');
  });
});

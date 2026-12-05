// CLI-tier HTTP smoke for POST /api/workspaces/create: proves the route is registered and the
// real request prelude (auth → host allowlist → dispatch) reaches it, and that a loopback
// caller can create+open a workspace end-to-end. Detailed handler arms are covered at the
// handler tier (api-workspace-create.test.js); this file boots the real server.
// Port window 19830-19839 (unique in the repo; 19820 is taken by api-remote-prompt-http).
// Runs only under `pnpm run test:cli` (CCV_TEST_CLI=1); see test/_helpers/cli-tier.mjs.

import { it, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describeCli } from './_helpers/cli-tier.mjs';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-wscreate-http-'));
const baseDir = join(tmpDir, 'ws-base');
mkdirSync(baseDir, { recursive: true });
// LOG_DIR / CLAUDE_CONFIG_DIR must be siblings of baseDir, NOT ancestors of it: the base
// validation refuses any base that overlaps a protected root (LOG_DIR, Claude config, backup
// root). Keeping them as separate tmpDir children avoids a spurious invalid_base rejection.
process.env.CCV_LOG_DIR = join(tmpDir, 'log');
process.env.CLAUDE_CONFIG_DIR = join(tmpDir, 'cfg');
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';
process.env.CCV_WORKSPACES_ROOT = baseDir;
process.env.NODE_ENV = 'test';
delete process.env.CCV_BASE_URL;
delete process.env.CCV_BASE_PATH;
delete process.env.CCV_ALLOWED_HOSTS;
delete process.env.CCV_USE_PASSWORD;
delete process.env.CCV_PASSWORD;
delete process.env.CCV_PROJECT_DIR;
process.env.CCV_START_PORT = '19830';
process.env.CCV_MAX_PORT = '19839';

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

describeCli('POST /api/workspaces/create (HTTP smoke)', { concurrency: false }, () => {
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

  it('route is reachable: loopback headerless caller with an invalid name gets 400 (not 401/404)', async () => {
    // No token (loopback is auth-exempt), no Origin (CLI path passes the same-origin guard).
    const r = await raw(port, '/api/workspaces/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { projectName: '.ssh' }, // leading dot → invalid_name, proves we reached the handler
    });
    assert.equal(r.status, 400);
    assert.equal(JSON.parse(r.body).error, 'invalid_name');
  });

  it('403s a cross-site browser Origin', async () => {
    const r = await raw(port, '/api/workspaces/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', Host: `127.0.0.1:${port}` },
      body: { projectName: 'proj' },
    });
    assert.equal(r.status, 403);
    assert.equal(JSON.parse(r.body).error, 'forbidden');
  });

  it('400 invalid_json for a malformed body', async () => {
    const r = await raw(port, '/api/workspaces/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ not json',
    });
    assert.equal(r.status, 400);
    assert.equal(JSON.parse(r.body).error, 'invalid_json');
  });

  it('200 creates + opens a workspace for a valid name', async () => {
    const r = await raw(port, '/api/workspaces/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { projectName: 'smoke-proj' },
    });
    assert.equal(r.status, 200, `实得: ${r.body}`);
    const j = JSON.parse(r.body);
    assert.equal(j.ok, true);
    assert.equal(j.created, true);
    assert.equal(j.projectName, 'smoke-proj');
    assert.ok(existsSync(join(baseDir, 'smoke-proj')), '目录应已在 base 下创建');
    // Idempotent re-create reuses (created:false, reused:true), not a duplicate.
    const r2 = await raw(port, '/api/workspaces/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { projectName: 'smoke-proj' },
    });
    const j2 = JSON.parse(r2.body);
    assert.equal(j2.created, false, '重复 create 应 reused 而非重复创建');
    assert.equal(j2.reused, true);
  });
});

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-imfwd-test-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;

const { forwardImInject } = await import('../server/lib/im/im-process-manager.js');

let server;
after(() => { try { server?.close(); } catch {} rmSync(tmpDir, { recursive: true, force: true }); });

function startServer(handler) {
  return new Promise((resolveP) => {
    server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolveP(server.address().port));
  });
}

describe('forwardImInject', () => {
  it('posts JSON to the worker inject path and relays a 200 body', async () => {
    let seen = null;
    const port = await startServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        seen = { method: req.method, url: req.url, ct: req.headers['content-type'], body: JSON.parse(raw) };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, msgId: 'manual-1' }));
      });
    });
    const r = await forwardImInject('dingtalk', port, { text: 'hello' });
    assert.equal(r.ok, true);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, msgId: 'manual-1' });
    assert.equal(seen.method, 'POST');
    assert.equal(seen.url, '/api/im/dingtalk/inject');
    assert.equal(seen.ct, 'application/json');
    assert.deepEqual(seen.body, { text: 'hello' });
  });

  it('relays a worker 409/502 status and body verbatim (ok:false)', async () => {
    const port = await startServer((req, res) => {
      res.writeHead(409, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'no_target' }));
    });
    const r = await forwardImInject('dingtalk', port, { text: 'x' });
    assert.equal(r.ok, false);
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'no_target');
  });

  it('connection-refused → { ok:false, status:502, worker_unreachable }', async () => {
    // grab a port then close it so nothing listens
    const port = await startServer(() => {});
    server.close();
    const r = await forwardImInject('dingtalk', port, { text: 'x' });
    assert.equal(r.ok, false);
    assert.equal(r.status, 502);
    assert.equal(r.body.error, 'worker_unreachable');
  });

  it('silent server + timeoutMs → { ok:false, status:504, worker_timeout }', async () => {
    const port = await startServer(() => { /* never respond */ });
    const r = await forwardImInject('dingtalk', port, { text: 'x' }, { timeoutMs: 60 });
    assert.equal(r.ok, false);
    assert.equal(r.status, 504);
    assert.equal(r.body.error, 'worker_timeout');
  });

  it('non-JSON worker response → not ok, status 502, worker_bad_response', async () => {
    const port = await startServer((req, res) => { res.writeHead(200); res.end('<html>nope</html>'); });
    const r = await forwardImInject('dingtalk', port, { text: 'x' });
    assert.equal(r.ok, false, 'a 200 with a non-JSON body is not a successful inject');
    assert.equal(r.status, 502);
    assert.equal(r.body.error, 'worker_bad_response');
  });

  it('oversized (>1MB) response settles instead of hanging (regression: route hung forever)', async () => {
    const port = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('x'.repeat(1_100_000)); // exceeds the 1MB cap → destroy path must still settle
    });
    const r = await Promise.race([
      forwardImInject('dingtalk', port, { text: 'x' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('hung — never settled')), 2000)),
    ]);
    assert.equal(r.ok, false);
    assert.equal(r.body.error, 'worker_bad_response');
  });

  it('premature response close (worker dies mid-body) settles as unreachable, not a hang', async () => {
    const port = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"ok":tr'); // partial body then kill the socket
      res.socket.destroy();
    });
    const r = await Promise.race([
      forwardImInject('dingtalk', port, { text: 'x' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('hung — never settled')), 2000)),
    ]);
    assert.equal(r.ok, false);
    assert.equal(r.body.error, 'worker_unreachable');
  });
});

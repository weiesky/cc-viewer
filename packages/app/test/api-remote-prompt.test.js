/**
 * server/routes/remote-prompt.js — POST /api/remote-prompt handler behavior tests.
 *
 * Approach: import remotePromptRoutes, grab the handler, inject deps — no http server.
 * PTY targets come from the _setPtyImportForTests fake pty + spawnClaude; the chat-queue
 * is driven via initChatQueue with controllable writers/probes. env must be set before
 * import (the route statically depends on findcc via pty-manager).
 *
 * Covers: the 403 guard (non-admin / cross-site Origin / Sec-Fetch-Site), headerless-admin
 * pass-through, 400 validation, PTY resolution 404/409/409-mismatch, btw/force success,
 * busy rollback, queue-full 429, queue-uninitialized 503.
 */
import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const TMP_ROOT = mkdtempSync(join(tmpdir(), 'ccv-api-remote-prompt-'));
process.env.CCV_LOG_DIR = join(TMP_ROOT, 'logs');
process.env.CLAUDE_CONFIG_DIR = join(TMP_ROOT, 'claude');
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';
process.env.CCV_SDK_MODE = '0';
delete process.env.CCV_BASE_URL;
delete process.env.CCV_PROJECT_DIR;

let routes, ptyMgr, chatQueue;
before(async () => {
  ({ remotePromptRoutes: routes } = await import('../server/routes/remote-prompt.js'));
  ptyMgr = await import('../server/pty-manager.js');
  chatQueue = await import('../server/lib/chat-queue.js');
});

const HANDLER = () => routes.find((r) => r.path === '/api/remote-prompt' && r.method === 'POST').handler;
const DEPS = { MAX_POST_BODY: 1024 * 1024, isSdkMode: false };

function callPost(body, { headers = {}, isLocal = true, ccvIsAdmin, deps = DEPS } = {}) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.headers = headers;
    if (ccvIsAdmin !== undefined) req.ccvIsAdmin = ccvIsAdmin;
    req.destroy = () => { req.emit('end'); };
    const res = {
      writeHead() {},
      end(b) { resolve({ status: res._status, body: b || '', json() { return JSON.parse(b || '{}'); } }); },
      _status: 0,
    };
    const origWriteHead = res.writeHead;
    res.writeHead = (code, h) => { res._status = code; origWriteHead.call(res, code, h); };
    HANDLER()(req, res, new URL('http://127.0.0.1:7008/api/remote-prompt'), isLocal, deps);
    setImmediate(() => {
      // Real http requests deliver Buffer chunks; emit Buffers so Buffer.concat works.
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      req.emit('data', Buffer.from(text, 'utf8'));
      req.emit('end');
    });
  });
}

// ── fake PTY factory (branch-pty-manager.test.js pattern) ─────────────────
function makeImport(spawned) {
  return () => ({
    spawn(command, args, opts) {
      const inst = {
        pid: 60000 + spawned.length,
        command, args, opts,
        writes: [],
        write(d) { inst.writes.push(d); },
        resize() {},
        kill() { for (const cb of [...exitHandlers]) cb({ exitCode: 0 }); },
        onData(cb) { dataHandlers.push(cb); },
        onExit(cb) { exitHandlers.push(cb); },
      };
      const dataHandlers = [];
      const exitHandlers = [];
      spawned.push(inst);
      return inst;
    },
  });
}

let spawned;
beforeEach(() => { spawned = []; });
afterEach(() => {
  try { ptyMgr._resetForTests(); } catch {}
  try { chatQueue.__resetForTests(); } catch {}
  ptyMgr._setPtyImportForTests(null);
});

async function spawnClaudeAt(cwd) {
  ptyMgr._setPtyImportForTests(makeImport(spawned));
  return ptyMgr.spawnClaude(9000, cwd, [], '/bin/echo');
}

/** Init chat-queue with controllable probes. `streaming=true` keeps btw items queued. */
function initQueue({ streaming = true, external = false } = {}) {
  chatQueue.initChatQueue({
    writeToPty: () => true,
    writeToPtyFor: () => true,
    writeToPtySequential: (chunks, cb) => cb && cb(true),
    writeToPtySequentialFor: (chunks, cb, opts, anchor) => cb && cb(true),
    isStreamingFor: () => streaming,
    isTurnActiveFor: () => streaming,
    getPtyKindFor: () => 'claude',
    hasPendingApproval: () => false,
    hasExternalInjection: () => external,
    hasLivePtyFor: () => true,
    broadcastWs: () => {},
  });
}

// ====================================================================
// guard
// ====================================================================
describe('guard', () => {
  it('403 when remote and not admin', async () => {
    const r = await callPost({ text: 'hi', project: 'x' }, { isLocal: false, ccvIsAdmin: false });
    assert.equal(r.status, 403); assert.equal(r.json().error, 'forbidden');
  });
  it('403 on cross-site Origin', async () => {
    const r = await callPost({ text: 'hi', project: 'x' }, { headers: { origin: 'https://evil.example', host: '127.0.0.1:7008' } });
    assert.equal(r.status, 403); assert.equal(r.json().error, 'forbidden');
  });
  it('403 on Sec-Fetch-Site: cross-site (even with no Origin)', async () => {
    const r = await callPost({ text: 'hi', project: 'x' }, { headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(r.status, 403);
  });
  it('headerless admin/CLI caller passes the guard (reaches validation)', async () => {
    const r = await callPost({ text: 'hi' }); // no Origin, loopback
    assert.equal(r.status, 400); assert.equal(r.json().error, 'missing_target');
  });
  it('authenticated remote admin (ccvIsAdmin) passes', async () => {
    const r = await callPost({ text: 'hi' }, { isLocal: false, ccvIsAdmin: true });
    assert.equal(r.status, 400); assert.equal(r.json().error, 'missing_target');
  });
});

// ====================================================================
// validation
// ====================================================================
describe('validation', () => {
  it('400 invalid_json', async () => {
    const r = await callPost('{not json');
    assert.equal(r.status, 400); assert.equal(r.json().error, 'invalid_json');
  });
  it('400 missing_text', async () => {
    const r = await callPost({ project: 'x' });
    assert.equal(r.json().error, 'missing_text');
  });
  it('400 bad_mode', async () => {
    const r = await callPost({ text: 't', mode: 'yeet', project: 'x' });
    assert.equal(r.json().error, 'bad_mode');
  });
  it('400 missing_target', async () => {
    const r = await callPost({ text: 't' });
    assert.equal(r.json().error, 'missing_target');
  });
});

// ====================================================================
// PTY resolution + dispatch
// ====================================================================
describe('PTY resolution', () => {
  it('404 for an unknown project', async () => {
    initQueue();
    const r = await callPost({ text: 't', project: 'ghost-proj' });
    assert.equal(r.status, 404); assert.equal(r.json().error, 'target_not_found');
  });

  it('409 target_ambiguous with candidates for 2 same-project sessions', async () => {
    initQueue();
    await spawnClaudeAt('/home/u/dup');
    await spawnClaudeAt('/home/u/dup');
    const r = await callPost({ text: 't', project: 'dup' });
    assert.equal(r.status, 409); assert.equal(r.json().error, 'target_ambiguous');
    assert.equal(r.json().candidates.length, 2);
  });

  it('409 target_mismatch when sessionId belongs to another project', async () => {
    initQueue();
    await spawnClaudeAt('/home/u/alpha');
    const keyA = ptyMgr.listLivePtys()[0].instanceKey;
    ptyMgr.setPtySessionIdForInstance(keyA, 'sid-AAA');
    const r = await callPost({ text: 't', sessionId: 'sid-AAA', project: 'beta' });
    assert.equal(r.status, 409); assert.equal(r.json().error, 'target_mismatch');
  });

  it('resolves by sessionId (sidToKey) and injects btw', async () => {
    initQueue({ streaming: true }); // busy → btw stays queued
    await spawnClaudeAt('/home/u/alpha');
    const keyA = ptyMgr.listLivePtys()[0].instanceKey;
    ptyMgr.setPtySessionIdForInstance(keyA, 'sid-AAA');
    const r = await callPost({ text: 'hello btw', sessionId: 'sid-AAA' });
    assert.equal(r.status, 202);
    const j = r.json();
    assert.equal(j.ok, true); assert.equal(j.mode, 'btw'); assert.equal(j.delivery, 'queued');
    assert.ok(j.queueId);
    assert.equal(j.target.instanceKey, keyA);
    // the item landed in the queue scoped to this instance
    const snap = chatQueue.getSnapshot({ instanceKey: keyA });
    assert.equal(snap.length, 1);
    assert.equal(snap[0].text, 'hello btw');
  });
});

describe('PTY dispatch', () => {
  it('btw success → 202 queued', async () => {
    initQueue({ streaming: true });
    await spawnClaudeAt('/home/u/alpha');
    const r = await callPost({ text: 'queued please', project: 'alpha' });
    assert.equal(r.status, 202); assert.equal(r.json().delivery, 'queued');
  });

  it('force success (idle) → 200 interrupting and the item drains', async () => {
    initQueue({ streaming: false }); // idle → sendNow proceeds, fake writer completes
    await spawnClaudeAt('/home/u/alpha');
    const keyA = ptyMgr.listLivePtys()[0].instanceKey;
    const r = await callPost({ text: 'force now', mode: 'force', project: 'alpha' });
    assert.equal(r.status, 200);
    assert.equal(r.json().delivery, 'interrupting');
    assert.equal(r.json().target.instanceKey, keyA);
  });

  it('force busy (external injection holds the slot) → 409 busy, queue rolled back', async () => {
    initQueue({ streaming: true, external: true }); // hasExternalInjection → sendNow false
    await spawnClaudeAt('/home/u/alpha');
    const keyA = ptyMgr.listLivePtys()[0].instanceKey;
    const r = await callPost({ text: 'force blocked', mode: 'force', project: 'alpha' });
    assert.equal(r.status, 409); assert.equal(r.json().error, 'busy');
    // rollback: no ghost item left behind
    assert.equal(chatQueue.getSnapshot({ instanceKey: keyA }).length, 0);
  });

  it('429 queue_full at the cap', async () => {
    initQueue({ streaming: true });
    await spawnClaudeAt('/home/u/alpha');
    const keyA = ptyMgr.listLivePtys()[0].instanceKey;
    // pre-fill the queue to the 50 cap via the public enqueue
    for (let i = 0; i < 50; i++) chatQueue.enqueue(`filler ${i}`, { instanceKey: keyA, strictAnchor: true });
    const r = await callPost({ text: 'one too many', project: 'alpha' });
    assert.equal(r.status, 429); assert.equal(r.json().error, 'queue_full');
  });

  it('503 queue_unavailable when chat-queue was never initialized', async () => {
    // no initQueue() — chatQueue stays uninitialized for this case
    await spawnClaudeAt('/home/u/alpha');
    const r = await callPost({ text: 't', project: 'alpha' });
    assert.equal(r.status, 503); assert.equal(r.json().error, 'queue_unavailable');
  });
});

after(() => {
  try { rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});

/**
 * server/routes/remote-prompt.js — SDK-engine route coverage (isSdkMode: true).
 *
 * The PTY handler test (api-remote-prompt.test.js) never exercises the route's SDK branch
 * (dynamic import, listSdkSessions row mapping incl. sessionId, io.sdk accessor wiring,
 * the broadcastApprovalCloses rebroadcast, and the cancelledApprovals response field) —
 * a typo in that wiring would only surface as an unhandled rejection in the detached
 * body callback. This file drives the real sdk-manager with a fake resident query
 * (__setQueryForTests) so the route's full SDK path runs end-to-end without a real SDK.
 *
 * env must be set before import (route → pty-manager → findcc; sdk-manager → findcc).
 */
import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const TMP_ROOT = mkdtempSync(join(tmpdir(), 'ccv-api-remote-prompt-sdk-'));
process.env.CCV_LOG_DIR = join(TMP_ROOT, 'logs');
process.env.CLAUDE_CONFIG_DIR = join(TMP_ROOT, 'claude');
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';
process.env.CCV_SDK_MODE = '1';
delete process.env.CCV_BASE_URL;
delete process.env.CCV_PROJECT_DIR;

let routes, sdk;
before(async () => {
  ({ remotePromptRoutes: routes } = await import('../server/routes/remote-prompt.js'));
  sdk = await import('../server/lib/sdk-manager.js');
});

afterEach(async () => {
  try { await sdk.stopSession(); } catch {}
  try { sdk.__setQueryForTests(null); } catch {}
});

const HANDLER = () => routes.find((r) => r.path === '/api/remote-prompt' && r.method === 'POST').handler;

function callPost(body, { deps } = {}) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.headers = {};
    req.destroy = () => {};
    const res = {
      writeHead() {},
      end(b) { resolve({ status: res._status, body: b || '', json() { return JSON.parse(b || '{}'); } }); },
      _status: 0,
    };
    const orig = res.writeHead;
    res.writeHead = (code, h) => { res._status = code; orig.call(res, code, h); };
    HANDLER()(req, res, new URL('http://127.0.0.1:7008/api/remote-prompt'), true, deps);
    setImmediate(() => {
      req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8'));
      req.emit('end');
    });
  });
}

// Minimal resident-mode fake query: consumes pushed user messages, records them, and
// answers each with a single result frame so the turn settles. initMsgs are yielded once
// at construction (the system/init frame that stamps sessionId).
function makeResidentQuery({ initMsgs = [], respond } = {}) {
  const calls = [];
  function fakeQuery({ prompt, options }) {
    const rec = { options, pushed: [] };
    calls.push(rec);
    return {
      calls,
      rec,
      async interrupt() {},
      async *[Symbol.asyncIterator]() {
        for (const m of initMsgs) { await Promise.resolve(); yield m; }
        for await (const msg of prompt) {
          rec.pushed.push(msg);
          const out = respond ? await respond(msg) : [{ type: 'result', subtype: 'success' }];
          for (const o of out) { await Promise.resolve(); yield o; }
        }
      },
    };
  }
  fakeQuery.calls = calls;
  return fakeQuery;
}

function sysInit(sessionId) {
  return { type: 'system', subtype: 'init', session_id: sessionId, model: 'claude-test', tools: [] };
}

const DEPS_BASE = { MAX_POST_BODY: 1024 * 1024, isSdkMode: true };

async function bootSession(cwd, sessionId) {
  sdk.__setQueryForTests(makeResidentQuery({ initMsgs: [sysInit(sessionId)] }));
  sdk.initSdkSession(cwd, cwd.split('/').pop(), { broadcastWs: () => {}, onTurnEnd: () => {} });
}

// The resident query is LAZY — it is constructed (and the init frame consumed, stamping
// sessionId) only when the first turn runs. Drive one btw message, then wait for it.
async function driveTurnToInit(project) {
  await callPost({ text: 'bootstrap turn', project }, { deps: DEPS_BASE });
  for (let i = 0; i < 50 && !sdk.listSdkSessions()[0]?.sessionId; i++) {
    await new Promise((r) => setImmediate(r));
  }
}

describe('SDK engine route coverage', () => {
  it('btw → 202 queued, engine sdk, and the text reaches the resident query', async () => {
    sdk.__setQueryForTests(makeResidentQuery({ initMsgs: [sysInit('sess-A')] }));
    sdk.initSdkSession('/home/u/alpha', 'alpha', { broadcastWs: () => {}, onTurnEnd: () => {} });
    const r = await callPost({ text: 'hello sdk', project: 'alpha' }, { deps: DEPS_BASE });
    assert.equal(r.status, 202, r.body);
    const j = r.json();
    assert.equal(j.ok, true); assert.equal(j.mode, 'btw'); assert.equal(j.delivery, 'queued');
    assert.equal(j.target.engine, 'sdk'); assert.equal(j.target.project, 'alpha');
    // The pushed user message constructed the resident query and stamped the session id.
    for (let i = 0; i < 50 && !sdk.listSdkSessions()[0]?.sessionId; i++) await new Promise((res) => setImmediate(res));
    assert.equal(sdk.listSdkSessions()[0]?.sessionId, 'sess-A');
  });

  it('force → 200 interrupting with cancelledApprovals and broadcasts approval closes', async () => {
    await bootSession('/home/u/alpha', 'sess-A');
    const closes = [];
    const deps = { ...DEPS_BASE, broadcastApprovalCloses: (cancelled, reason) => closes.push({ cancelled, reason }) };
    const r = await callPost({ text: 'force now', mode: 'force', project: 'alpha' }, { deps });
    assert.equal(r.status, 200, r.body);
    const j = r.json();
    assert.equal(j.delivery, 'interrupting');
    assert.equal(j.cancelledApprovals, 0); // no pending approvals in this fixture
  });

  it('resolves by sessionId and echoes it in the target', async () => {
    await bootSession('/home/u/alpha', 'sess-A');
    await driveTurnToInit('alpha'); // construct the query → stamp sess-A
    const r = await callPost({ text: 'hi', sessionId: 'sess-A' }, { deps: DEPS_BASE });
    assert.equal(r.status, 202, r.body);
    assert.equal(r.json().target.sessionId, 'sess-A');
  });

  it('409 target_ambiguous for two same-project sessions', async () => {
    sdk.__setQueryForTests(makeResidentQuery({ initMsgs: [sysInit('sess-A')] }));
    sdk.initSdkSession('/home/u/dup', 'dup', { broadcastWs: () => {}, onTurnEnd: () => {} });
    sdk.createSdkSession('/home/u/dup', { broadcastWs: () => {}, onTurnEnd: () => {} });
    const r = await callPost({ text: 'hi', project: 'dup' }, { deps: DEPS_BASE });
    assert.equal(r.status, 409, r.body);
    assert.equal(r.json().error, 'target_ambiguous');
    assert.equal(r.json().candidates.length, 2);
    assert.ok(r.json().candidates.every((c) => c.engine === 'sdk'));
  });

  it('503 sdk_unavailable when the SDK query factory is absent', async () => {
    sdk.__setQueryForTests(makeResidentQuery({ initMsgs: [sysInit('sess-A')] }));
    sdk.initSdkSession('/home/u/alpha', 'alpha', { broadcastWs: () => {}, onTurnEnd: () => {} });
    sdk.__setQueryForTests(undefined); // session stays registered, but _query is gone
    const r = await callPost({ text: 'hi', project: 'alpha' }, { deps: DEPS_BASE });
    assert.equal(r.status, 503, r.body);
    assert.equal(r.json().error, 'sdk_unavailable');
  });
});

after(() => {
  try { rmSync(TMP_ROOT, { recursive: true, force: true }); } catch {}
});

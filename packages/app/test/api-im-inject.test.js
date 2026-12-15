import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-apiiminject-test-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;

const { imRoutes } = await import('../server/routes/im.js');

const fakeReq = (bodyStr, headers = {}) => ({
  headers,
  on(ev, cb) { if (ev === 'data' && bodyStr) cb(Buffer.from(bodyStr)); if (ev === 'end') cb(); return this; },
});

function call(route, { pathname, body, isLocal = true, headers = {}, deps }) {
  let status = 0, payload = '';
  let resolveEnd; const done = new Promise((r) => { resolveEnd = r; });
  const res = { writeHead(s) { status = s; }, end(b) { payload = b || ''; resolveEnd(); } };
  const bodyStr = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
  route.handler(fakeReq(bodyStr, { host: '127.0.0.1:7009', ...headers }), res, { pathname, host: '127.0.0.1:7009' }, isLocal, deps);
  return done.then(() => ({ status, payload, json: () => JSON.parse(payload) }));
}

const injectRoute = imRoutes.find((r) => r.predicate('/api/im/dingtalk/inject', 'POST'));

describe('routes/im.js inject', { concurrency: false }, () => {
  it('predicate resolves POST /api/im/:platform/inject; wrong verb does not match; unknown platform 404s', async () => {
    assert.ok(injectRoute, 'inject route must exist');
    assert.equal(imRoutes.find((r) => r.predicate('/api/im/dingtalk/inject', 'GET')), undefined, 'GET must not match the POST route');
    // imPredicate matches the URL shape; platformOf rejects unknown platforms with 404.
    const r = await call(injectRoute, { pathname: '/api/im/unknown/inject', body: { text: 'hi' }, deps: { MAX_POST_BODY: 1e6, im: { isWorker: true } } });
    assert.equal(r.status, 404);
  });

  it('403 for non-admin (isLocal false, no ccvIsAdmin)', async () => {
    const r = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: 'hi' }, isLocal: false, deps: { MAX_POST_BODY: 1e6, im: { isWorker: true } } });
    assert.equal(r.status, 403);
  });

  it('403 for a cross-origin browser request (Origin host mismatch)', async () => {
    const r = await call(injectRoute, {
      pathname: '/api/im/dingtalk/inject', body: { text: 'hi' }, isLocal: true,
      headers: { origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' },
      deps: { MAX_POST_BODY: 1e6, im: { isWorker: true } },
    });
    assert.equal(r.status, 403);
  });

  it('400 on malformed JSON, empty text; 413 on oversized text', async () => {
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: true, injectManual: async () => ({ ok: true, msgId: 'm' }) } };
    const bad = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: '{nope', deps });
    assert.equal(bad.status, 400);
    const empty = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: '   ' }, deps });
    assert.equal(empty.status, 400);
    assert.equal(empty.json().error, 'empty');
    const tooLong = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: 'x'.repeat(8001) }, deps });
    assert.equal(tooLong.status, 413);
    assert.equal(tooLong.json().error, 'too_long');
  });

  it('worker branch: injectManual success → 200 {ok,msgId}; failure codes → 409', async () => {
    const okDeps = { MAX_POST_BODY: 1e6, im: { isWorker: true, injectManual: async (id, text) => { assert.equal(id, 'dingtalk'); assert.equal(text, 'hello'); return { ok: true, msgId: 'manual-1' }; } } };
    const ok = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: 'hello' }, deps: okDeps });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json(), { ok: true, msgId: 'manual-1' });

    for (const code of ['no_target', 'not_running']) {
      const d = { MAX_POST_BODY: 1e6, im: { isWorker: true, injectManual: async () => ({ ok: false, error: code }) } };
      const r = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: 'hi' }, deps: d });
      assert.equal(r.status, 409);
      assert.equal(r.json().error, code);
    }
  });

  it('main branch: worker_not_ready 503 when process not ready; forwards to worker port otherwise', async () => {
    const notReady = { MAX_POST_BODY: 1e6, im: { isWorker: false, getProcessStatus: async () => ({ state: 'dead' }), forwardInject: async () => ({}) } };
    const r1 = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: 'hi' }, deps: notReady });
    assert.equal(r1.status, 503);
    assert.equal(r1.json().error, 'worker_not_ready');

    let forwarded = null;
    const mainDeps = {
      MAX_POST_BODY: 1e6,
      im: {
        isWorker: false,
        getProcessStatus: async () => ({ state: 'ready', port: 7051 }),
        forwardInject: async (id, port, payload) => { forwarded = { id, port, payload }; return { status: 200, body: { ok: true, msgId: 'manual-9' } }; },
      },
    };
    const r2 = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: 'hi there' }, deps: mainDeps });
    assert.equal(r2.status, 200);
    assert.deepEqual(forwarded, { id: 'dingtalk', port: 7051, payload: { text: 'hi there' } });
    assert.deepEqual(r2.json(), { ok: true, msgId: 'manual-9' });

    // relay a worker error status verbatim
    const errDeps = { ...mainDeps, im: { ...mainDeps.im, forwardInject: async () => ({ status: 502, body: { ok: false, error: 'worker_unreachable' } }) } };
    const r3 = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: 'x' }, deps: errDeps });
    assert.equal(r3.status, 502);
    assert.equal(r3.json().error, 'worker_unreachable');
  });

  it('override {target,conversationId,senderId} is forwarded to the worker and reaches injectManual', async () => {
    const target = { conversationId: 'cX', conversationType: '1', robotCode: 'rc', senderStaffId: 'uX' };
    let gotOverride = null;
    const workerDeps = { MAX_POST_BODY: 1e6, im: { isWorker: true, injectManual: async (id, text, override) => { gotOverride = override; return { ok: true, msgId: 'manual-o' }; } } };
    const r = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: 'hi', target, conversationId: 'cX', senderId: 'uX' }, deps: workerDeps });
    assert.equal(r.status, 200);
    assert.deepEqual(gotOverride, { target, conversationId: 'cX', senderId: 'uX' });

    // main branch forwards the override through
    let forwarded = null;
    const mainDeps = { MAX_POST_BODY: 1e6, im: { isWorker: false, getProcessStatus: async () => ({ state: 'ready', port: 7051 }), forwardInject: async (id, port, payload) => { forwarded = payload; return { status: 200, body: { ok: true, msgId: 'm' } }; } } };
    await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: 'hi', target, conversationId: 'cX', senderId: 'uX' }, deps: mainDeps });
    assert.deepEqual(forwarded, { text: 'hi', target, conversationId: 'cX', senderId: 'uX' });
  });

  it('500 + reportSwallowed when injectManual throws', async () => {
    const d = { MAX_POST_BODY: 1e6, im: { isWorker: true, injectManual: async () => { throw new Error('boom'); } } };
    const r = await call(injectRoute, { pathname: '/api/im/dingtalk/inject', body: { text: 'hi' }, deps: d });
    assert.equal(r.status, 500);
    assert.match(r.json().error, /boom/);
  });
});

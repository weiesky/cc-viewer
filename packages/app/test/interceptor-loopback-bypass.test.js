// interceptor-loopback-bypass.test.js — Pi IM worker 回环代理 fetch 放行（P0 凭据隔离）。
//
// 背景：Pi agent 只见占位 key（models.json apiKey='ccv-proxy'），请求发往 worker 进程内的
// 回环代理（http://127.0.0.1:<proxyPort>）。若 fetch hook 不识别这一跳，会把请求改写到
// 真实上游——且 Headers 实例上的占位 key 不会被替换（auth 注入只对普通对象 headers 生效）
// → 占位 key 泄漏上游（401），代理永远收不到请求。
// setLoopbackProxyBypassPort(port) 让「目标 origin === 回环代理 且 headers 无
// x-cc-viewer-trace」的请求在 hook 最顶部直接透传；带 trace 头的请求（代理→上游跳）必须
// 继续走 hook —— 真 key 从 vault 解密注入、模型家族改写、日志记录都发生在那一跳。
//
// 覆盖：
//   - Headers 实例请求到回环 origin → 本地 server 原样收到（url/headers 未改写、单次转发）；
//   - 带 x-cc-viewer-trace 的请求即使目标是回环 origin 也不放行（走 hook → 改写到上游）；
//   - 非 bypass origin 的 trace 请求走 hook 正常路径（URL 改写到 profile 上游）；
//   - setLoopbackProxyBypassPort(null) 清除后行为恢复（同 origin 重新被 hook 改写）；
//   - 非法端口（0/负值/超范围/非整数/非数字）→ setter 抛错。
//
// 隔离：私有 mkdtemp 作 CCV_LOG_DIR + chdir 到 LOG_DIR/IM_dingtalk（interceptor 按 cwd
// 推导 workspace 的 active-profile.json），CCV_PROXY_MODE=1 跳过模块顶层自执行 →
// 手动 setupInterceptor（与 branch-interceptor.test.js 同一风格）。
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const REAL_KEY = 'sk-loopback-real-key';
const UPSTREAM_MODEL = 'upstream-sonnet-X';

// ████ 隔离目录必须在 import 被测模块之前设好（LOG_DIR / credential root 均在模块加载期捕获）████
const logDir = mkdtempSync(join(tmpdir(), 'ccv-loopback-bypass-'));
const imDir = join(logDir, 'IM_dingtalk');
mkdirSync(imDir, { recursive: true });
const prevCwd = process.cwd();
process.chdir(imDir);
process.env.CCV_LOG_DIR = logDir;
process.env.CLAUDE_CONFIG_DIR = logDir;
process.env.CCV_PROXY_MODE = '1'; // 跳过模块顶层 setupInterceptor 自执行 / viewer 自启动
delete process.env.CCV_WORKSPACE_MODE;
delete process.env.CCV_IM_PLATFORM;
delete process.env.ANTHROPIC_BASE_URL;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;

/**
 * 起一个记录请求的本地 server。每个请求记录 method/url/headers/body，回 200 JSON。
 * 三个实例分别扮演：回环代理（bypass 目标）、非 bypass 对照、profile 指向的真实上游。
 */
function startCaptureServer() {
  const state = { requests: [] };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    state.requests.push({
      method: req.method,
      url: req.url,
      headers: { ...req.headers },
      body: Buffer.concat(chunks).toString('utf8'),
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, state, port: server.address().port }));
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server || !server.listening) return resolve();
    server.close(() => resolve());
    // keep-alive 连接会拖住 close 回调 —— 强制断开，测试进程才能干净退出
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  });
}

// 与 Pi SDK 实际发送的形态一致：stream=true 的 anthropic messages 请求
function piRequestBody() {
  return JSON.stringify({ model: 'claude-sonnet-4-6', messages: [], max_tokens: 1, stream: true });
}

let itc; // interceptor 模块
let loopback; // 回环代理替身（bypass 目标）
let other; // 非 bypass origin 对照
let upstream; // profile.baseURL 指向的真实上游

before(async () => {
  loopback = await startCaptureServer();
  other = await startCaptureServer();
  upstream = await startCaptureServer();

  // 真 key 写入 vault；profile.json 只存非敏感元数据（apiKey 留空）。
  // 两者都必须在 import interceptor 之前完成 —— interceptor 模块顶层 _loadProxyProfile()
  // 会解密 backfill apiKey 并读取 workspace 的 active-profile.json。
  const { writeSecret } = await import('../server/lib/credential-access.js');
  assert.equal(writeSecret('profile-apiKey', 'p1', REAL_KEY), true, 'vault 写入必须成功');
  writeFileSync(join(logDir, 'profile.json'), JSON.stringify({
    active: 'p1',
    profiles: [{
      id: 'p1',
      name: 'P1',
      baseURL: `http://127.0.0.1:${upstream.port}`,
      apiKey: '',
      ANTHROPIC_DEFAULT_SONNET_MODEL: UPSTREAM_MODEL,
    }],
  }), { mode: 0o600 });
  writeFileSync(join(imDir, 'active-profile.json'), JSON.stringify({ activeId: 'p1' }), { mode: 0o600 });

  itc = await import('../server/interceptor.js');
  itc.setupInterceptor();
  itc.setLoopbackProxyBypassPort(loopback.port);
});

after(async () => {
  try { itc?.setLoopbackProxyBypassPort(null); } catch { /* best-effort */ }
  await closeServer(loopback?.server);
  await closeServer(other?.server);
  await closeServer(upstream?.server);
  try { process.chdir(prevCwd); } catch { /* best-effort */ }
  try { rmSync(logDir, { recursive: true, force: true }); } catch { /* best-effort */ }
});

// 每个用例前恢复放行状态（用例 4/5 会主动清除，防止顺序耦合）
beforeEach(() => { itc.setLoopbackProxyBypassPort(loopback.port); });

function hits(state, from) { return state.requests.slice(from); }

describe('interceptor: setLoopbackProxyBypassPort 回环放行', () => {
  it('Headers 实例请求到回环 origin → 原样透传（url/headers 未改写，仅转发一次）', async () => {
    const beforeLoop = loopback.state.requests.length;
    const beforeUp = upstream.state.requests.length;

    // 与 Pi SDK 一致：Headers 实例 + 占位 key
    const res = await fetch(`http://127.0.0.1:${loopback.port}/v1/messages?beta=true`, {
      method: 'POST',
      headers: new Headers({ 'x-api-key': 'ccv-proxy', 'content-type': 'application/json' }),
      body: piRequestBody(),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(await res.text()), { ok: true }, '响应体原样返回');

    const loopReqs = hits(loopback.state, beforeLoop);
    const upReqs = hits(upstream.state, beforeUp);
    assert.equal(loopReqs.length, 1, '回环 server 恰好收到 1 次请求（单次透传）');
    assert.equal(upReqs.length, 0, 'hook 未把请求改写到真实上游（证明 bypass 生效）');

    const r = loopReqs[0];
    assert.equal(r.method, 'POST');
    assert.equal(r.url, '/v1/messages?beta=true', 'path + query 原样保留');
    assert.equal(r.headers.host, `127.0.0.1:${loopback.port}`, 'host 仍是回环代理');
    assert.equal(r.headers['x-api-key'], 'ccv-proxy', '占位 key 原样到达回环代理（未被 hook 替换）');
    assert.equal(r.headers.authorization, undefined, 'hook 未注入 authorization');
    assert.equal(r.headers['x-cc-viewer-trace'], undefined, '透传请求不携带 trace 头');
    assert.deepEqual(JSON.parse(r.body), { model: 'claude-sonnet-4-6', messages: [], max_tokens: 1, stream: true }, 'body 未被改写');
  });

  it('带 x-cc-viewer-trace 的请求：即使目标是回环 origin 也不放行（hook 改写到上游并注入真 key）', async () => {
    const beforeLoop = loopback.state.requests.length;
    const beforeUp = upstream.state.requests.length;

    // trace 头 = 代理自身 → 上游的一跳：必须走 hook（真 key 注入 + 模型改写 + 记录都在那里）
    const res = await fetch(`http://127.0.0.1:${loopback.port}/v1/messages?beta=true`, {
      method: 'POST',
      headers: { 'x-api-key': 'ccv-proxy', 'content-type': 'application/json', 'x-cc-viewer-trace': 'true' },
      body: piRequestBody(),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(await res.text()), { ok: true }, '响应体经 hook 代理后原样返回');

    assert.equal(hits(loopback.state, beforeLoop).length, 0, 'trace 请求不得透传到回环代理');
    const upReqs = hits(upstream.state, beforeUp);
    assert.equal(upReqs.length, 1, 'trace 请求走 hook 正常路径，改写到 profile 上游');
    const r = upReqs[0];
    assert.equal(r.url, '/v1/messages?beta=true');
    assert.equal(r.headers['x-api-key'], REAL_KEY, '真 key 由 hook 从 vault 注入');
    assert.equal(r.headers['x-cc-viewer-trace'], undefined, 'trace 标记头在发给上游前被清理');
    assert.equal(JSON.parse(r.body).model, UPSTREAM_MODEL, '模型家族改写生效');
  });

  it('非 bypass origin 的 trace 请求走 hook 正常路径（URL 被改写到 profile 上游）', async () => {
    const beforeOther = other.state.requests.length;
    const beforeUp = upstream.state.requests.length;

    const res = await fetch(`http://127.0.0.1:${other.port}/v1/messages?beta=true`, {
      method: 'POST',
      headers: { 'x-api-key': 'ccv-proxy', 'content-type': 'application/json', 'x-cc-viewer-trace': 'true' },
      body: piRequestBody(),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(await res.text()), { ok: true }, '响应体经 hook 代理后原样返回');

    assert.equal(hits(other.state, beforeOther).length, 0, 'hook 拦截后原目标不再收到请求');
    const upReqs = hits(upstream.state, beforeUp);
    assert.equal(upReqs.length, 1, '请求被改写到 profile 上游');
    assert.equal(upReqs[0].headers['x-api-key'], REAL_KEY);
    assert.equal(JSON.parse(upReqs[0].body).model, UPSTREAM_MODEL);
  });

  it('setLoopbackProxyBypassPort(null) 清除后行为恢复：同 origin 重新被 hook 改写', async () => {
    itc.setLoopbackProxyBypassPort(null);
    const beforeLoop = loopback.state.requests.length;
    const beforeUp = upstream.state.requests.length;

    const res = await fetch(`http://127.0.0.1:${loopback.port}/v1/messages?beta=true`, {
      method: 'POST',
      headers: new Headers({ 'x-api-key': 'ccv-proxy', 'content-type': 'application/json' }),
      body: piRequestBody(),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(await res.text()), { ok: true }, '响应体经 hook 代理后原样返回');

    assert.equal(hits(loopback.state, beforeLoop).length, 0, '清除后回环 server 不再收到请求');
    const upReqs = hits(upstream.state, beforeUp);
    assert.equal(upReqs.length, 1, '请求重新被 hook 改写到上游');
    // 这正是必须放行的原因：Headers 实例的 auth 不被替换 → 占位 key 会原样打到真实上游
    assert.equal(upReqs[0].headers['x-api-key'], 'ccv-proxy', 'Headers 实例的占位 key 未被替换（回归护栏）');
    assert.equal(JSON.parse(upReqs[0].body).model, UPSTREAM_MODEL);
  });

  it('非法端口（0/负值/超范围/非整数/非数字）→ setter 抛错；null 永远合法', () => {
    itc.setLoopbackProxyBypassPort(null);
    for (const bad of [0, -1, 65536, 99999, 1.5, NaN, 'abc']) {
      assert.throws(
        () => itc.setLoopbackProxyBypassPort(bad),
        /invalid loopback proxy port/,
        `port=${String(bad)} 应被拒绝`,
      );
    }
    assert.doesNotThrow(() => itc.setLoopbackProxyBypassPort(null), 'null 清除永远合法');
    // 数字字符串按生产代码语义被接受（Number() 归一化）
    assert.doesNotThrow(() => itc.setLoopbackProxyBypassPort(String(loopback.port)));
    itc.setLoopbackProxyBypassPort(null);
  });
});

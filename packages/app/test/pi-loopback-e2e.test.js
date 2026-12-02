// pi-loopback-e2e.test.js — Pi IM worker「回环代理 + fetch hook 放行」凭据隔离端到端回归（P0）。
//
// 模拟生产 worker 的真实链路：
//   Pi agent（本文件用 fetch + Headers 实例模拟）→ 回环代理（proxy.js startProxy）
//   → interceptor fetch hook（对带 x-cc-viewer-trace 的代理→上游跳注入 vault 真 key、
//     按 profile 改写模型并记录日志）→ 假上游。
//
// 钉住的核心不变量：
//   1. 真 key 只存在于 vault 密文（credentials.json + master.key）中：
//      models.json 只有占位 key 'ccv-proxy' + 回环 baseUrl，auth.json 恒为 '{}'，
//      LOG_DIR 下除 vault 外无任一文件含真 key 明文，process.env 也不含；
//   2. agent→proxy 跳因 setLoopbackProxyBypassPort(proxyPort) 被 hook 原样放行，
//      占位 key 不会泄漏到真实上游；
//   3. proxy→upstream 跳由 hook 从 vault 解密注入真 key，profile 模型家族改写生效；
//   4. 同一请求上游恰好收到 1 次（无重复转发）；会话日志只记录代理→上游跳，
//      不记录被放行的 agent→proxy 跳。
//
// 隔离：私有 mkdtemp 作 CCV_LOG_DIR；chdir 到 LOG_DIR/IM_dingtalk —— interceptor 在
// import 期按 cwd 推导 workspace（active-profile.json）并读取 vault / profile.json，
// 所以 vault 写入、profile 文件、chdir 全部必须在 import interceptor/proxy 之前完成。
// Pi 依赖注入：createPiHarness 接受 `_pi` 测试缝，注入 fake 模块（不依赖真实 Pi/网络，
// 也不用需要 experimental flag 的 mock.module）。
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';

const REAL_KEY = 'sk-real-pi-test';
const UPSTREAM_MODEL = 'upstream-sonnet-X';

// ████ 进程级隔离：CCV_LOG_DIR 及 cwd 必须在 import 被测模块之前就位 ████
const isoDir = mkdtempSync(join(tmpdir(), 'ccv-pi-loopback-e2e-'));
const imDir = join(isoDir, 'IM_dingtalk');
const agentDir = join(isoDir, 'pi-agent', 'dingtalk');
mkdirSync(imDir, { recursive: true });
const prevCwd = process.cwd();
process.chdir(imDir);
process.env.CCV_LOG_DIR = isoDir;
process.env.CLAUDE_CONFIG_DIR = isoDir;
process.env.CCV_PROXY_MODE = '1'; // worker 语义：interceptor 不自动装 hook，由 proxy.js 显式安装
process.env.CCV_IM_PLATFORM = 'dingtalk';
process.env.CCV_SYNC_WRITES = '1'; // v2 写队列同步落盘，便于落盘断言
delete process.env.CCV_WORKSPACE_MODE;
delete process.env.ANTHROPIC_BASE_URL;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
for (const k of Object.keys(process.env)) {
  if (k.startsWith('CCV_PROXY_RETRY_') || k === 'CCV_PROXY_CONNECT_TIMEOUT_MS' || k === 'CCV_PROXY_STREAM_IDLE_TIMEOUT_MS') {
    delete process.env[k]; // 确保重试引擎落回默认 off（单次请求，便于断言无重复）
  }
}

// ── 假上游：记录收到的请求，回一段最小合法 Anthropic SSE ──
const upstream = { requests: [] };
const upstreamServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  upstream.requests.push({
    method: req.method,
    url: req.url,
    headers: { ...req.headers },
    body: Buffer.concat(chunks).toString('utf8'),
  });
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  res.write('event: message_start\ndata: {"type":"message_start","message":{"id":"msg_pi_e2e","type":"message","role":"assistant","model":"upstream-sonnet-X","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}}\n\n');
  res.write('event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n');
  res.write('event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n');
  res.write('event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n');
  res.write('event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}\n\n');
  res.write('event: message_stop\ndata: {"type":"message_stop"}\n\n');
  res.end();
});

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server || !server.listening) return resolve();
    server.close(() => resolve());
    const t = setTimeout(resolve, 2000);
    if (t.unref) t.unref();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  });
}

// ── fake Pi 模块（createPiHarness 的 _pi 注入缝；只需满足 boot 期的接线断言）──
const fakePi = {
  createAgentSession: async () => ({
    session: {
      subscribe: () => () => {},
      prompt: async () => {},
      abort: async () => {},
      getLastAssistantText: () => '',
      isStreaming: false,
      hasExtensionHandlers: (name) => name === 'tool_call', // guard 存活断言必须通过
      bindExtensions: async () => {}, // 扩展绑定（compaction/MCP 激活）— e2e 不需真实接线
      dispose: () => {},
    },
    extensionsResult: { errors: [] },
  }),
  SessionManager: { inMemory: () => ({ kind: 'mem' }) },
  DefaultResourceLoader: class { constructor() {} async reload() {} },
  SettingsManager: { create: () => ({}) },
  ModelRuntime: { create: async () => ({ getModel: (providerId, modelId) => ({ id: modelId, provider: providerId }) }) },
};

// ── 递归收集 LOG_DIR 下所有文本文件内容（vault 密文文件单独标记）──
const VAULT_FILES = new Set([join(isoDir, 'credentials.json'), join(isoDir, 'master.key')]);
function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(p));
    else if (entry.isFile()) out.push(p);
  }
  return out;
}
function readAllTextFiles() {
  return walkFiles(isoDir).map((p) => ({ path: p, isVault: VAULT_FILES.has(p), text: readFileSync(p, 'utf8') }));
}

let upstreamPort;
let proxyPort;
let modelsConfig;
let harness;
let itc; // interceptor 模块命名空间
let proxyTesting; // proxy.js 的 __testing（持有 lastServer 供关闭）
let piResponse; // { status, text } —— 模拟 Pi 的一次完整请求

before(async () => {
  await new Promise((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
  upstreamPort = upstreamServer.address().port;

  // 步骤 2：vault + profile.json + workspace active-profile.json —— 全部在 import 之前。
  // 真 key 只进 vault；profile.json 的 apiKey 留空（生产持久化形态）。
  const { writeSecret } = await import('../server/lib/credential-access.js');
  assert.equal(writeSecret('profile-apiKey', 'p1', REAL_KEY), true, 'vault 写入必须成功');
  writeFileSync(join(isoDir, 'profile.json'), JSON.stringify({
    active: 'p1',
    profiles: [{
      id: 'p1',
      name: 'P1',
      baseURL: `http://127.0.0.1:${upstreamPort}`,
      apiKey: '',
      ANTHROPIC_DEFAULT_SONNET_MODEL: UPSTREAM_MODEL,
    }],
  }), { mode: 0o600 });
  writeFileSync(join(imDir, 'active-profile.json'), JSON.stringify({ activeId: 'p1' }), { mode: 0o600 });

  // 步骤 4：import proxy.js（模块顶层调用 setupInterceptor）→ startProxy → 设置放行端口。
  const proxyMod = await import('../server/proxy.js');
  proxyTesting = proxyMod.__testing;
  proxyPort = await proxyMod.startProxy();
  itc = await import('../server/interceptor.js');
  itc.setLoopbackProxyBypassPort(proxyPort);

  // 运行期 fail-closed 校验（与 cli.js IM 分支同款）：interceptor 必须解析出预期的可注入 profile
  const active = itc.getEffectiveMainProfile();
  assert.ok(active?.baseURL, 'interceptor 必须解析出带 baseURL 的 active profile');
  assert.equal(active.id, 'p1');
  assert.equal(active.apiKey, REAL_KEY, 'active profile 的 apiKey 必须由 vault 解密 backfill');

  // 步骤 5：生成 + 校验 Pi models.json，并用 fake _pi 走 createPiHarness 落盘。
  const { generateModelsConfig, validateModelsConfig } = await import('../server/lib/im/pi-models.js');
  modelsConfig = generateModelsConfig({ profileId: 'p1', proxyPort });
  validateModelsConfig(modelsConfig);
  const { createPiHarness } = await import('../server/lib/im/pi-harness.js');
  harness = await createPiHarness({
    platformId: 'dingtalk',
    workDir: imDir,
    agentDir,
    appendSystemPrompt: 'PERSONA',
    skillPaths: [],
    modelsConfig,
    onTurnEnd: () => {},
    onQueryError: () => {},
    _pi: fakePi,
  });

  // 步骤 6：模拟 Pi agent 发请求（Headers 实例 + 占位 key，与 SDK 行为一致）。
  const res = await fetch(`http://127.0.0.1:${proxyPort}/v1/messages?beta=true`, {
    method: 'POST',
    headers: new Headers({ 'x-api-key': 'ccv-proxy', 'content-type': 'application/json' }),
    body: JSON.stringify({ model: 'claude-sonnet-4-6', messages: [], max_tokens: 1, stream: true }),
  });
  piResponse = { status: res.status, text: await res.text() };

  // 等 v2 写队列排空（CCV_SYNC_WRITES 下通常已在返回前写完），再做落盘扫描断言
  try { await itc._v2Writer.flush(); } catch { /* flush 失败不阻塞断言（扫描仍能看到已落盘部分） */ }
});

after(async () => {
  try { harness?.dispose(); } catch { /* best-effort */ }
  try { itc?.setLoopbackProxyBypassPort(null); } catch { /* best-effort */ }
  await closeServer(proxyTesting?.lastServer);
  await closeServer(upstreamServer);
  try { process.chdir(prevCwd); } catch { /* best-effort */ }
  try { rmSync(isoDir, { recursive: true, force: true }); } catch { /* best-effort */ }
});

describe('pi-loopback-e2e: P0 凭据进程隔离（回环代理 + fetch hook 放行）', () => {
  it('Pi 请求经回环代理成功返回（SSE 透传）', () => {
    assert.equal(piResponse.status, 200);
    assert.match(piResponse.text, /event: message_start/, '响应应包含 message_start 事件');
    assert.match(piResponse.text, /event: message_stop/, '响应应包含 message_stop 事件');
  });

  it('真 key 由 hook 从 vault 注入代理→上游跳（x-api-key）', () => {
    assert.equal(upstream.requests.length, 1, '上游恰好收到 1 次请求');
    const req = upstream.requests[0];
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/messages?beta=true', 'path + query 原样透传');
    assert.equal(req.headers['x-api-key'], REAL_KEY, '真 key 由 hook 解密注入（占位 key 未泄漏上游）');
    assert.equal(req.headers['x-cc-viewer-trace'], undefined, 'trace 标记头在发给上游前被清理');
    assert.notEqual(req.headers['x-api-key'], 'ccv-proxy', '占位 key 绝不能到达真实上游');
  });

  it('profile 模型家族改写生效（claude-sonnet-4-6 → upstream-sonnet-X）', () => {
    const body = JSON.parse(upstream.requests[0].body);
    assert.equal(body.model, UPSTREAM_MODEL, 'sonnet 家族模型按 profile 改写');
    assert.deepEqual(body.messages, []);
    assert.equal(body.stream, true);
  });

  it('假上游恰好收到 1 次请求（回环跳无重复转发/重复日志）', () => {
    assert.equal(upstream.requests.length, 1, '单次 Pi 请求只产生单次上游请求（off 模式不重试、无重复转发）');
  });

  it('models.json 只含占位 key + 回环 baseUrl；auth.json 保持为空对象', () => {
    const modelsRaw = readFileSync(join(agentDir, 'models.json'), 'utf8');
    const models = JSON.parse(modelsRaw);
    const provider = models.providers.anthropic;
    assert.equal(provider.apiKey, 'ccv-proxy', 'models.json 只允许占位 key');
    assert.equal(provider.baseUrl, `http://127.0.0.1:${proxyPort}`, 'baseUrl 必须是 worker 回环代理');
    assert.equal(provider.api, 'anthropic-messages');
    assert.ok(!modelsRaw.includes(REAL_KEY), 'models.json 不得包含真 key');
    assert.equal(readFileSync(join(agentDir, 'auth.json'), 'utf8'), '{}', 'auth.json 强制重置为空 store');
  });

  it('LOG_DIR 下除 vault 密文外无明文真 key 落盘', () => {
    const files = readAllTextFiles();
    assert.ok(files.length > 0, 'LOG_DIR 下应有落盘文件');
    for (const f of files) {
      if (f.isVault) continue; // vault 密文文件单独校验（下方）
      assert.ok(!f.text.includes(REAL_KEY), `文件不得包含真 key 明文: ${f.path}`);
    }
    // vault 密文自身也不应含明文（AES-256-GCM 密文 + 随机 master.key）
    for (const f of files.filter((x) => x.isVault)) {
      assert.ok(!f.text.includes(REAL_KEY), `vault 文件应为密文、不含明文: ${f.path}`);
    }
  });

  it('代理统计恰有 1 条明细；被放行的 agent→proxy 跳未写入任何日志（无重复记录）', async () => {
    const files = readAllTextFiles();
    // proxy.js 对每个 LLM 请求写 1 条统计明细：恰 1 条 = 单次转发，无重复日志。
    const stats = files.filter((f) => basename(f.path).startsWith('proxy_') && f.path.endsWith('.jsonl'));
    assert.equal(stats.length, 1, '应有且只有 1 个代理统计文件');
    const records = stats[0].text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
    assert.equal(records.length, 1, '单次 Pi 请求只写 1 条代理统计明细');
    assert.equal(records[0].path, '/v1/messages?beta=true');
    assert.equal(records[0].profile_id, 'p1');
    assert.equal(records[0].attempts, 1, '默认 off 模式单次尝试');
    assert.equal(records[0].succeeded, true);

    // 被放行的 agent→proxy 跳不应出现在任何落盘文件里（它没有经过 hook 的记录分支）。
    // 注：本请求体不带 metadata.user_id，V2Writer 对「冷启动的 metadata-less 请求」只在
    // 内存暂存、不建会话目录（v2-writer.js 的 _pendingNoSid 路径）；若会话日志存在，
    // 也只允许出现代理→上游跳的 origin，绝不能出现回环代理 origin。
    for (const f of files) {
      assert.ok(!f.text.includes(`127.0.0.1:${proxyPort}/v1/messages`), `不应记录被放行的回环跳: ${f.path}`);
    }
    const { iterateV2RawEntries } = await import('../server/lib/v2/adapter.js');
    const dir = itc.getLiveLogSource();
    if (dir) {
      const urls = [...iterateV2RawEntries(dir)].map((p) => JSON.parse(p)).map((e) => e.url).filter(Boolean);
      assert.ok(
        urls.every((u) => !u.includes(`127.0.0.1:${proxyPort}/v1/messages`)),
        '会话日志不得记录被放行的回环跳',
      );
    }
  });

  it('process.env 各值不含真 key', () => {
    for (const [k, v] of Object.entries(process.env)) {
      assert.ok(!(typeof v === 'string' && v.includes(REAL_KEY)), `环境变量 ${k} 不得包含真 key`);
    }
  });
});

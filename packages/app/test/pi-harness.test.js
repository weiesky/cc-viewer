// pi-harness.test.js — Pi harness 状态机（fake Pi session，不经真实 Pi/网络）。
//
// 覆盖（计划 §4.1 状态机）：
//   - models.json/settings.json 启动重写（0600）；
//   - guard 存活断言：hasExtensionHandlers('tool_call')=false → 拒绝启动；
//   - text_delta → liveText 累计；跨 assistant 消息的 \n\n 分隔在该消息首个 text_delta 时懒加
//     （纯工具调用消息不留空行）；重试去重为已知限制（见 pi-harness.js），不做截回；
//   - agent_settled → onTurnEnd（resultText=getLastAssistantText、aborted 标志）；
//   - sendPrompt busy 单飞（busy 时 cb(false)）；pre-run reject（无 runStarted）立即 settle；
//   - interrupt() 调 session.abort()；busy 保持至 settle（防 /stop 竞态）；
//   - dispose() 幂等 + isSessionAvailable/isStreaming 翻转。
//
// 依赖注入：pi-harness 的 createPiHarness 接受 `_pi` 注入参数（默认真实 @earendil-works/pi-coding-agent）。
// 测试注入 fake，避免依赖 experimental 的 mock.module flag（与项目 DI 测试惯例一致，见 im-bridge-core）。
import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-piharness-test-'));
process.env.CCV_LOG_DIR = mkdtempSync(join(tmpdir(), 'ccv-piharness-log-'));
process.env.LANG = 'en_US.UTF-8';

// ── fake Pi session 工厂 ──
let lastSession;
let lastBindArgs = null;       // 捕获 session.bindExtensions 入参（断言 mode/uiContext 接线）
let bindImpl = null;           // 可注入 bindExtensions 失败（断言 fail-fast）
let nextSessionHasHandlers = true; // 控制下一个 fake session 的 guard 断言（hasExtensionHandlers）
function makeFakeSession() {
  const listeners = new Set();
  const s = {
    isStreaming: false,
    _lastText: '',
    _promptImpl: async () => {},
    _abortImpl: async () => {},
    _hasHandlers: nextSessionHasHandlers,
    _disposed: false,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    _fire(ev) { for (const fn of [...listeners]) fn(ev); },
    prompt(text, opts) { return s._promptImpl(text, opts); },
    abort() { return s._abortImpl(); },
    getLastAssistantText() { return s._lastText; },
    // Cumulative usage totals (per-test overridable). getTurnUsage diffs these at settle.
    _stats: { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, cost: 0 },
    getSessionStats() { return s._stats; },
    hasExtensionHandlers(name) { return s._hasHandlers && name === 'tool_call'; },
    async bindExtensions(args) { lastBindArgs = args; if (bindImpl) return bindImpl(args); },
    dispose() { s._disposed = true; },
  };
  lastSession = s;
  return s;
}

// fake Pi module（注入 createPiHarness 的 _pi 参数）
let lastSessionOpts = null; // 捕获 createAgentSession 的入参（断言 settingsManager 等接线）
const fakePi = {
  createAgentSession: async (opts) => { lastSessionOpts = opts; return { session: makeFakeSession(), extensionsResult: { errors: [] } }; },
  SessionManager: { inMemory: () => ({ kind: 'mem' }) },
  DefaultResourceLoader: class { constructor(o) { this.o = o; } async reload() {} },
  SettingsManager: { create: (wd, ad, o) => ({ __sm: true, projectTrusted: o?.projectTrusted }) },
  ModelRuntime: { create: async () => ({ getModel: () => ({ id: 'm1' }) }) },
  // compaction helpers (root exports) — stubbed; pi-compact.test.js covers the real template logic
  serializeConversation: (msgs) => `[serialized ${msgs.length} msgs]`,
  convertToLlm: (msgs) => msgs,
};

const { createPiHarness } = await import('../server/lib/im/pi-harness.js');

const tick = () => new Promise((r) => setTimeout(r, 10));

let workDir, agentDir, modelsConfig;
function baseOpts(over = {}) {
  return {
    platformId: 'dingtalk',
    workDir,
    agentDir,
    appendSystemPrompt: 'PERSONA',
    skillPaths: [],
    modelsConfig,
    onTurnEnd: () => {},
    onQueryError: () => {},
    _pi: fakePi,
    ...over,
  };
}

before(() => {
  workDir = mkdtempSync(join(tmpdir(), 'ccv-piharness-wd-'));
  agentDir = mkdtempSync(join(tmpdir(), 'ccv-piharness-ad-'));
  modelsConfig = {
    providers: { anthropic: { baseUrl: 'https://up.example', api: 'anthropic-messages', apiKey: 'sk-x', models: [{ id: 'm1' }] } },
  };
});
beforeEach(() => { lastSession = null; nextSessionHasHandlers = true; lastBindArgs = null; bindImpl = null; });
after(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  rmSync(process.env.CCV_LOG_DIR, { recursive: true, force: true });
  rmSync(workDir, { recursive: true, force: true });
  rmSync(agentDir, { recursive: true, force: true });
});

describe('pi-harness: boot', () => {
  it('启动重写 models.json（0600）+ settings.json', async () => {
    const h = await createPiHarness(baseOpts());
    const mj = readFileSync(join(agentDir, 'models.json'), 'utf-8');
    assert.deepEqual(JSON.parse(mj), modelsConfig);
    assert.equal((statSync(join(agentDir, 'models.json')).mode & 0o777), 0o600, 'models.json is 0600');
    const sj = JSON.parse(readFileSync(join(agentDir, 'settings.json'), 'utf-8'));
    assert.ok(sj.compaction && sj.retry, 'settings carries compaction + retry');
    h.dispose();
  });

  it('guard 未加载（hasExtensionHandlers=false）→ 拒绝启动（fail-fast）', async () => {
    nextSessionHasHandlers = false; // 下一个 fake session 的 tool_call handler 缺失
    await assert.rejects(
      () => createPiHarness(baseOpts()),
      /guard extension failed to load|hasExtensionHandlers/,
      'guard 断言失败必须拒绝启动',
    );
  });

  it('models.json 无 providers → 抛错', async () => {
    await assert.rejects(
      () => createPiHarness(baseOpts({ modelsConfig: { providers: {} } })),
      /no providers\/models/,
    );
  });

  it('启动强制重置 auth.json 为 {}（0600），防历史凭据压过占位 key', async () => {
    // 预置一个含真 key 的 auth.json
    const { writeFileSync: wfs, readFileSync: rfs, statSync: ss } = await import('node:fs');
    wfs(join(agentDir, 'auth.json'), JSON.stringify({ anthropic: { type: 'api_key', key: 'sk-stale-real' } }));
    const h = await createPiHarness(baseOpts());
    assert.equal(rfs(join(agentDir, 'auth.json'), 'utf-8'), '{}', 'auth.json reset to empty store');
    assert.equal((ss(join(agentDir, 'auth.json')).mode & 0o777), 0o600, 'auth.json is 0600');
    h.dispose();
  });

  it('启动删除 agentDir 的 SYSTEM.md/APPEND_SYSTEM.md（防提示注入）+ override 忽略探测到的 base', async () => {
    const { writeFileSync: wfs, existsSync: es } = await import('node:fs');
    wfs(join(agentDir, 'SYSTEM.md'), 'INJECTED SYSTEM');
    wfs(join(agentDir, 'APPEND_SYSTEM.md'), 'INJECTED APPEND');
    const h = await createPiHarness(baseOpts());
    assert.equal(es(join(agentDir, 'SYSTEM.md')), false, 'SYSTEM.md removed on boot');
    assert.equal(es(join(agentDir, 'APPEND_SYSTEM.md')), false, 'APPEND_SYSTEM.md removed on boot');
    // override 忽略 base（不合并探测到的注入文件），只注入受管人格
    const loader = lastSessionOpts?.resourceLoader;
    assert.ok(loader, 'resourceLoader was passed to createAgentSession');
    const override = loader.o?.appendSystemPromptOverride;
    assert.ok(typeof override === 'function');
    assert.deepEqual(override(['INJECTED BASE']), ['PERSONA'], 'override must drop the discovered/injected base and keep only the managed persona');
    h.dispose();
  });
});

describe('pi-harness: live text + turn end', () => {
  it('text_delta 累计进 liveText；跨 assistant 消息补 \\n\\n', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    s._fire({ type: 'message_start', message: { role: 'user' } });
    s._fire({ type: 'message_start', message: { role: 'assistant' } });
    s._fire({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Hello' } });
    s._fire({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: ' world' } });
    assert.equal(h.getLiveText(), 'Hello world');
    // 第二个 assistant 消息 → 分隔
    s._fire({ type: 'message_start', message: { role: 'assistant' } });
    s._fire({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'second' } });
    assert.equal(h.getLiveText(), 'Hello world\n\nsecond');
    h.dispose();
  });

  it('B: a tool-call-only assistant message (no text_delta) produces no blank line', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    s._fire({ type: 'message_start', message: { role: 'assistant' } });
    s._fire({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Intro' } });
    // A tool-call-only message: starts but emits no text_delta.
    s._fire({ type: 'message_start', message: { role: 'assistant' } });
    assert.equal(h.getLiveText(), 'Intro', 'tool-only message adds no separator yet');
    // The next message that does carry text: exactly one separator, no accumulated blank gap.
    s._fire({ type: 'message_start', message: { role: 'assistant' } });
    s._fire({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'After tool' } });
    assert.equal(h.getLiveText(), 'Intro\n\nAfter tool', 'exactly one separator, no blank gap from the tool-only message');
    h.dispose();
  });

  // NOTE: retry de-dup is a documented known limitation (see pi-harness.js). Pi emits a synthetic
  // empty assistant message_start between the failed partial text and agent_end{willRetry}, and the
  // overflow-retry path signals via compaction_end, so there is no reliable event point to truncate
  // the failed fragment. We do NOT truncate on retry; the authoritative getLastAssistantText is the
  // fallback. No retry-truncation test is asserted (the behavior is intentionally absent).

  it('B: multiple text messages keep a single separator; resetLiveText clears shaping state', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    s._fire({ type: 'message_start', message: { role: 'assistant' } });
    s._fire({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'one' } });
    s._fire({ type: 'message_start', message: { role: 'assistant' } });
    s._fire({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'two' } });
    s._fire({ type: 'message_start', message: { role: 'assistant' } });
    s._fire({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'three' } });
    assert.equal(h.getLiveText(), 'one\n\ntwo\n\nthree');
    h.resetLiveText();
    // After reset, a new message must not inherit pendingBoundary (no leading blank line).
    s._fire({ type: 'message_start', message: { role: 'assistant' } });
    s._fire({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'next' } });
    assert.equal(h.getLiveText(), 'next', 'no leading separator after resetLiveText');
    h.dispose();
  });

  it('agent_settled → onTurnEnd，resultText=getLastAssistantText，aborted=false', async () => {
    const turns = [];
    const h = await createPiHarness(baseOpts({ onTurnEnd: (p) => turns.push(p) }));
    const s = lastSession;
    s._lastText = 'FINAL';
    // arm busy via sendPrompt
    let cbOk = null;
    h.sendPrompt('go', (ok) => { cbOk = ok; });
    await tick();
    assert.equal(cbOk, true, 'prompt resolves → cb(true)');
    s._fire({ type: 'agent_settled', aborted: false });
    await tick();
    assert.equal(turns.length, 1);
    assert.equal(turns[0].resultText, 'FINAL');
    assert.equal(turns[0].aborted, false);
    h.dispose();
  });

  it('aborted=true → onTurnEnd resultText=null', async () => {
    const turns = [];
    const h = await createPiHarness(baseOpts({ onTurnEnd: (p) => turns.push(p) }));
    const s = lastSession;
    h.sendPrompt('go', () => {});
    await tick();
    s._fire({ type: 'agent_settled', aborted: true });
    await tick();
    assert.equal(turns[0].resultText, null);
    assert.equal(turns[0].aborted, true);
    h.dispose();
  });
});

describe('pi-harness: single-flight + interrupt + dispose', () => {
  it('busy 时 sendPrompt → cb(false)（单飞）', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    let first = null, second = null;
    h.sendPrompt('one', (ok) => { first = ok; });
    // 未 settle 前第二次 → false
    h.sendPrompt('two', (ok) => { second = ok; });
    await tick();
    assert.equal(first, true);
    assert.equal(second, false, 'busy → second sendPrompt rejected');
    s._fire({ type: 'agent_settled', aborted: false });
    await tick();
    h.dispose();
  });

  it('pre-run reject（无 runStarted）→ 立即 settle，cb(false)', async () => {
    const turns = [];
    const h = await createPiHarness(baseOpts({ onTurnEnd: (p) => turns.push(p) }));
    const s = lastSession;
    s._promptImpl = async () => { throw new Error('pre-run boom'); };
    let cbOk = null;
    h.sendPrompt('go', (ok) => { cbOk = ok; });
    await tick(); await tick();
    assert.equal(cbOk, false);
    assert.equal(turns.length, 1, 'pre-run rejection settles immediately (busy released)');
    assert.equal(turns[0].aborted, true);
    h.dispose();
  });

  it('interrupt() 调 session.abort()，busy 保持至 settle（防 /stop 竞态）', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    let aborted = 0;
    s._abortImpl = async () => { aborted++; };
    h.sendPrompt('go', () => {});
    await tick();
    assert.equal(h.isStreaming(), true, 'busy during turn');
    h.interrupt();
    await tick();
    assert.equal(aborted, 1, 'abort() called');
    assert.equal(h.isStreaming(), true, 'busy stays until agent_settled (no premature release)');
    s._fire({ type: 'agent_settled', aborted: true });
    await tick();
    assert.equal(h.isStreaming(), false, 'busy released after settle');
    h.dispose();
  });

  it('dispose() 幂等 + isSessionAvailable 翻转', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    assert.equal(h.isSessionAvailable(), true);
    h.dispose();
    assert.equal(h.isSessionAvailable(), false);
    assert.equal(s._disposed, true);
    h.dispose(); // no throw
    assert.equal(h.isSessionAvailable(), false);
  });
});

describe('pi-harness: review-driven hardening', () => {
  it('settingsManager 传给 createAgentSession（保 projectTrusted:false 生效）', async () => {
    const h = await createPiHarness(baseOpts());
    assert.ok(lastSessionOpts, 'createAgentSession was called');
    assert.ok(lastSessionOpts.settingsManager, 'settingsManager must be passed (else Pi defaults to projectTrusted:true)');
    assert.equal(lastSessionOpts.settingsManager.projectTrusted, false);
    h.dispose();
  });

  it('无 text_delta 的回合：getReplyText() 回退到 settle 的权威文本（getLastAssistantText）', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    s._lastText = 'AUTHORITATIVE FINAL';
    h.sendPrompt('go', () => {});
    await tick();
    // 整轮没有任何 text_delta（非流式端点/重试坍缩）→ liveText 为空
    s._fire({ type: 'agent_settled', aborted: false });
    await tick();
    assert.equal(h.getReplyText(), 'AUTHORITATIVE FINAL', 'getReplyText falls back to the settled authoritative text');
    h.dispose();
  });

  it('interrupt 后无 agent_settled → abort 看门狗强制解锁 busy（防单飞槽卡死）', async (t) => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    s._abortImpl = async () => {}; // abort resolves but Pi never emits agent_settled
    h.sendPrompt('go', () => {});
    await tick();
    assert.equal(h.isStreaming(), true);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const drain = async (n = 20) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
    try {
      h.interrupt(); // arms the abort watchdog
      // 没有 agent_settled 到来；越过 ABORT_WATCHDOG_MS（10s）后看门狗强制 settle
      t.mock.timers.tick(11_000);
      await drain(); // flush the settle microtasks (mocked setTimeout — no real tick())
      assert.equal(h.isStreaming(), false, 'abort watchdog releases busy when no agent_settled follows abort');
    } finally {
      t.mock.timers.reset();
    }
    h.dispose();
  });

  it('prompt reject 触发 onQueryError（worker UI 能收到错误）', async () => {
    const errs = [];
    const h = await createPiHarness(baseOpts({ onQueryError: (m) => errs.push(m) }));
    const s = lastSession;
    s._promptImpl = async () => { throw new Error('provider 500'); };
    h.sendPrompt('go', () => {});
    await tick(); await tick();
    assert.ok(errs.some((m) => /provider 500/.test(m)), 'onQueryError surfaced the rejection');
    h.dispose();
  });
});

describe('pi-harness: per-turn usage (getTurnUsage)', () => {
  it('首回合前 getTurnUsage() 为 null', async () => {
    const h = await createPiHarness(baseOpts());
    assert.equal(h.getTurnUsage(), null);
    h.dispose();
  });

  it('settle 求差值：基线 → 末态（input/output/cost）', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    s._stats = { tokens: { input: 1000, output: 100 }, cost: 0.01 };
    h.sendPrompt('go', () => {});          // baseline = 1000/100/0.01
    await tick();
    // 本回合消耗 +2300 in / +800 out / +0.032
    s._stats = { tokens: { input: 3300, output: 900 }, cost: 0.042 };
    s._fire({ type: 'agent_settled', aborted: false });
    await tick();
    assert.deepEqual(h.getTurnUsage(), { inputTokens: 2300, outputTokens: 800, costUSD: 0.032 });
    h.dispose();
  });

  it('差值 clamp ≥0（压缩/branch 计数致负增长时归零）', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    s._stats = { tokens: { input: 5000, output: 500 }, cost: 0.10 };
    h.sendPrompt('go', () => {});
    await tick();
    s._stats = { tokens: { input: 100, output: 50 }, cost: 0.01 }; // 反向（压缩重置）
    s._fire({ type: 'agent_settled', aborted: false });
    await tick();
    assert.deepEqual(h.getTurnUsage(), { inputTokens: 0, outputTokens: 0, costUSD: 0 });
    h.dispose();
  });

  it('aborted=true 仍产出差值（真实消耗）', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    s._stats = { tokens: { input: 0, output: 0 }, cost: 0 };
    h.sendPrompt('go', () => {});
    await tick();
    s._stats = { tokens: { input: 2000, output: 300 }, cost: 0.005 };
    s._fire({ type: 'agent_settled', aborted: true });
    await tick();
    assert.deepEqual(h.getTurnUsage(), { inputTokens: 2000, outputTokens: 300, costUSD: 0.005 });
    h.dispose();
  });

  it('第二次 sendPrompt 清空上一回合的 lastTurnUsage', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    s._stats = { tokens: { input: 0, output: 0 }, cost: 0 };
    h.sendPrompt('one', () => {});
    await tick();
    s._stats = { tokens: { input: 100, output: 10 }, cost: 0.001 };
    s._fire({ type: 'agent_settled', aborted: false });
    await tick();
    assert.ok(h.getTurnUsage(), 'first turn produced usage');
    // 第二回合开始 → 清掉上一回合
    h.sendPrompt('two', () => {});
    await tick();
    assert.equal(h.getTurnUsage(), null, 'second sendPrompt clears lastTurnUsage');
    h.dispose();
  });

  it('getSessionStats 抛错 → 基线 null，settle 不崩、getTurnUsage 为 null', async () => {
    const h = await createPiHarness(baseOpts());
    const s = lastSession;
    s.getSessionStats = () => { throw new Error('stats boom'); };
    h.sendPrompt('go', () => {}); // baseline read throws → null
    await tick();
    s._fire({ type: 'agent_settled', aborted: false });
    await tick();
    assert.equal(h.getTurnUsage(), null, 'never report lifetime totals when baseline unavailable');
    h.dispose();
  });
});

describe('pi-harness: bindExtensions + extensionFactories', () => {
  it('bindExtensions 调用一次，mode=print + 带 notify 的 uiContext', async () => {
    const h = await createPiHarness(baseOpts());
    assert.ok(lastBindArgs, 'bindExtensions was called');
    assert.equal(lastBindArgs.mode, 'print');
    assert.ok(typeof lastBindArgs.uiContext?.notify === 'function', 'uiContext.notify present');
    assert.ok(typeof lastBindArgs.onError === 'function', 'onError present');
    h.dispose();
  });

  it('bindExtensions 失败 → 拒绝启动（fail-fast，与 guard 一致）', async () => {
    bindImpl = async () => { throw new Error('bind boom'); };
    await assert.rejects(() => createPiHarness(baseOpts()), /bindExtensions failed|bind boom/);
  });

  it('extensionFactories 含 guard + compact 两个工厂', async () => {
    const h = await createPiHarness(baseOpts());
    const factories = lastSessionOpts?.resourceLoader?.o?.extensionFactories;
    assert.ok(Array.isArray(factories), 'extensionFactories passed to loader');
    assert.equal(factories.length, 2, 'guard + compact factories');
    assert.ok(factories.every((f) => typeof f === 'function'), 'all are factory functions');
    h.dispose();
  });

  it('onExtensionNotice 缺省为 noop 不崩；uiContext.notify 转发到 onExtensionNotice', async () => {
    const notices = [];
    const h = await createPiHarness(baseOpts({ onExtensionNotice: (n) => notices.push(n) }));
    lastBindArgs.uiContext.notify('mcp connect failed', 'error');
    assert.equal(notices.length, 1);
    assert.equal(notices[0].source, 'pi-ui');
    assert.match(notices[0].message, /mcp connect failed/);
    h.dispose();
  });
});

describe('pi-harness: MCP wiring', () => {
  it('无 mcpAllowlistPath → extensionFactories 仅 guard + compact（2 个）', async () => {
    const h = await createPiHarness(baseOpts());
    const factories = lastSessionOpts?.resourceLoader?.o?.extensionFactories;
    assert.equal(factories.length, 2, 'no MCP factory without an allowlist path');
    h.dispose();
  });

  it('mcpAllowlistPath + 存在的白名单 + SDK 有 createMcpExtension → 3 个工厂（含 MCP）', async () => {
    const { writeFileSync: wfs } = await import('node:fs');
    const mcpFile = join(tmpDir, 'im-mcp.json');
    wfs(mcpFile, JSON.stringify({ servers: { docs: { url: 'https://mcp.example.com/mcp' } } }));
    const piWithMcp = { ...fakePi, createMcpExtension: () => (pi) => { pi.on && pi.on('__mcp_marker', () => {}); } };
    const h = await createPiHarness(baseOpts({ mcpAllowlistPath: mcpFile, _pi: piWithMcp }));
    const factories = lastSessionOpts?.resourceLoader?.o?.extensionFactories;
    assert.equal(factories.length, 3, 'guard + compact + mcp factories');
    h.dispose();
  });

  it('mcpAllowlistPath 但白名单文件缺失 → 仍 2 个工厂（MCP off，不崩）', async () => {
    const h = await createPiHarness(baseOpts({ mcpAllowlistPath: join(tmpDir, 'does-not-exist.json') }));
    const factories = lastSessionOpts?.resourceLoader?.o?.extensionFactories;
    assert.equal(factories.length, 2, 'missing allowlist → MCP off');
    h.dispose();
  });

  it('端到端：MCP allowlist 的 per-server toolAllowlist 经 harness 流入 guard', async () => {
    // 真实白名单文件：gh 限 search_issues；其余 server/工具应被 guard 拒。
    const { writeFileSync: wfs } = await import('node:fs');
    const mcpFile = join(tmpDir, 'im-mcp-e2e.json');
    wfs(mcpFile, JSON.stringify({ servers: { gh: { command: 'npx', args: ['-y', 'gh-mcp'], allowedTools: ['search_issues'] } } }));
    const piWithMcp = { ...fakePi, createMcpExtension: () => (pi) => { pi.on && pi.on('__mcp_marker', () => {}); } };
    const h = await createPiHarness(baseOpts({ mcpAllowlistPath: mcpFile, _pi: piWithMcp }));
    const factories = lastSessionOpts?.resourceLoader?.o?.extensionFactories;
    assert.equal(factories.length, 3);
    // guard 是 factories[0]；用 fake pi 捕获其 tool_call handler 并驱动 MCP 工具名
    const guardFactory = factories[0];
    const handlers = {};
    guardFactory({ on: (name, fn) => { handlers[name] = fn; } });
    const toolCall = handlers.tool_call;
    assert.ok(toolCall, 'guard registered a tool_call handler');
    assert.equal(toolCall({ toolName: 'mcp__gh__search_issues', input: {} }), undefined, 'allowlisted tool on allowlisted server allowed');
    assert.equal(toolCall({ toolName: 'mcp__gh__delete_repo', input: {} })?.block, true, 'non-allowlisted tool on allowlisted server blocked');
    assert.equal(toolCall({ toolName: 'mcp__other__x', input: {} })?.block, true, 'unlisted server blocked (fail-closed)');
    h.dispose();
  });
});

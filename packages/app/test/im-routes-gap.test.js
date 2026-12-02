// 覆盖目标：server/routes/im.js 既有 api-im.test.js 未触达的零碎分支（92.17%）：
//   - 114-117  imConfigPost 坏 JSON body → 400
//   - 144-147  imConfigPost 进程操作（restart/stop）抛错 → catch 记日志但仍 200
//   - 194-199  imProcessPost action:'start' 正常臂 + 未知 action → 400
//   - 203-205  imProcessPost 进程操作抛错 → 500
//   - 242-244  imAppendSystemGet readImAppendSystem 抛非 ENOENT（EISDIR）→ 500
//   - 266-268  imAppendSystemPost writeImAppendSystem rename 抛错（EISDIR）→ 500
//
// 手法：沿用 api-im.test.js 的「直接调 route.handler + deps 替身 + fake req/res」模式（不起真 server）。
// 进程类分支用 deps.im 替身注入抛错；两个文件系统 catch 分支用真实临时 LOG_DIR——预先把
// IM_dingtalk/CC_APPEND_SYSTEM.md 造成一个「目录」，使 readFileSync 抛 EISDIR（非 ENOENT 不回 preset）
// 与 renameSyncWithRetry 抛 EISDIR，分别命中 GET/POST 的 catch。
//
// 放过（确认不可达）：287-289 imSkills 的 catch——listSkills 内部 scanDir 对 readdir 失败是空 catch
// 吞掉，imDir/filter 均不抛，故该 catch 在真实 listSkills 下无法触发（纯防御）。

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// 必须在任何拉起 findcc.js（→ LOG_DIR）的 import 之前设置临时 LOG_DIR。
const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-im-gap-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';

// 预置：把 IM_dingtalk/CC_APPEND_SYSTEM.md 造成一个目录 → readFileSync/rename 都会抛 EISDIR。
mkdirSync(join(tmpDir, 'IM_dingtalk'), { recursive: true });
mkdirSync(join(tmpDir, 'IM_dingtalk', 'CC_APPEND_SYSTEM.md'), { recursive: true });

/** fake req：按 readBody 约定投递 data/end。 */
const fakeReq = (bodyStr) => ({
  on(ev, cb) { if (ev === 'data' && bodyStr) cb(Buffer.from(bodyStr)); if (ev === 'end') cb(); return this; },
});

/** 直接调 route.handler，收集 status/payload。 */
function call(route, { pathname, body, isLocal = true, deps }) {
  let status = 0, payload = '';
  let resolveEnd; const done = new Promise((r) => { resolveEnd = r; });
  const res = { writeHead(s) { status = s; }, end(b) { payload = b || ''; resolveEnd(); } };
  route.handler(fakeReq(body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body))), res, { pathname }, isLocal, deps);
  return done.then(() => ({ status, payload, json: () => JSON.parse(payload) }));
}

describe('server/routes/im.js gap branches', { concurrency: false }, () => {
  let imRoutes;
  let imConfig;
  let dingtalkRoutes;

  before(async () => {
    ({ imRoutes } = await import('../server/routes/im.js'));
    imConfig = await import('../server/lib/im/im-config.js');
    ({ dingtalkRoutes } = await import('../server/routes/dingtalk.js'));
  });

  after(() => { rmSync(tmpDir, { recursive: true, force: true }); });

  // ── 114-117: config POST 坏 JSON ──
  it('config POST with malformed JSON body → 400 Invalid JSON', async () => {
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/config', 'POST'));
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, restartProcess: async () => {}, stopProcess: async () => {} } };
    const r = await call(route, { pathname: '/api/im/feishu/config', body: '{not valid json', deps });
    assert.equal(r.status, 400);
    assert.match(r.payload, /Invalid JSON/);
  });

  // ── 144-147: config POST 进程操作抛错 → 仍 200，记 console.error ──
  it('config POST whose restartProcess throws still returns 200 (error logged, save not blocked)', async () => {
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/config', 'POST'));
    const deps = {
      MAX_POST_BODY: 1e6,
      im: { isWorker: false, restartProcess: async () => { throw new Error('spawn EACCES'); }, stopProcess: async () => {} },
    };
    const origErr = console.error; let logged = '';
    console.error = (...a) => { logged += a.join(' '); };
    let r;
    try {
      r = await call(route, { pathname: '/api/im/feishu/config', body: { enabled: true, appId: 'a', appSecret: 'b', allowUserIds: ['ou_ok'] }, deps });
    } finally { console.error = origErr; }
    assert.equal(r.status, 200, 'process failure must not block the config-save 200');
    assert.equal(r.json().connection.running, true, 'optimistic running:true reflects saved.enabled');
    assert.match(logged, /IM config apply failed/, 'the apply failure must be logged');
  });

  // ── 194-199: process POST action:'start' 正常臂 + 未知 action → 400 ──
  it("process POST {action:'start'} drives startProcess and returns 200", async () => {
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/process', 'POST'));
    const calls = [];
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, startProcess: async (id) => calls.push(['start', id]), getProcessStatus: async () => ({ running: true, connected: false }) } };
    const r = await call(route, { pathname: '/api/im/feishu/process', body: { action: 'start' }, deps });
    assert.equal(r.status, 200);
    assert.equal(r.json().ok, true);
    assert.deepEqual(calls, [['start', 'feishu']]);
  });

  // ── process POST action:'start' 启动 worker（不写盘 enabled —— 启动状态是运行态，跟随主进程）──
  // 背景：enabled 已剥离偏好；「启动」只 spawn worker（标记运行态），不再向 preferences 写 enabled。
  it("process POST {action:'start'} spawns the worker without persisting enabled (creds preserved)", async () => {
    imConfig.saveConfig('feishu', { appId: 'cli_x', appSecret: 'sec_x', allowUserIds: ['ou_a'] });
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/process', 'POST'));
    const spawned = [];
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, startProcess: async (id) => spawned.push(id), getProcessStatus: async () => ({ running: true, connected: false }) } };
    const r = await call(route, { pathname: '/api/im/feishu/process', body: { action: 'start' }, deps });
    assert.equal(r.status, 200);
    assert.deepEqual(spawned, ['feishu'], "action:'start' spawns the worker");
    const cfg = imConfig.loadConfig('feishu');
    assert.equal('enabled' in cfg, false, 'enabled is NOT persisted (runtime start state)');
    assert.equal(cfg.appId, 'cli_x', 'merge-write keeps cred fields');
    assert.equal(cfg.appSecret, 'sec_x', 'merge-write keeps the secret');
    assert.deepEqual(cfg.allowUserIds, ['ou_a'], 'merge-write keeps the allowlist');
  });

  it("process POST {action:'stop'} stops the worker without persisting any enabled flag", async () => {
    imConfig.saveConfig('feishu', { appId: 'cli_x', appSecret: 'sec_x', allowUserIds: ['ou_a'] });
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/process', 'POST'));
    const stopped = [];
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, stopProcess: async (id) => stopped.push(id), getProcessStatus: async () => ({ running: false, connected: false }) } };
    const r = await call(route, { pathname: '/api/im/feishu/process', body: { action: 'stop' }, deps });
    assert.equal(r.status, 200);
    assert.deepEqual(stopped, ['feishu'], 'stop is process-only');
    assert.equal('enabled' in imConfig.loadConfig('feishu'), false, 'no enabled flag is ever persisted');
  });

  // ── start 幂等臂：start 不再写 preferences.json（enabled 剥离后无 enabled 落盘 + creds 不变）──
  it("process POST {action:'start'} does not rewrite prefs (start is process-only now)", async () => {
    imConfig.saveConfig('feishu', { appId: 'cli_x', appSecret: 'sec_x', allowUserIds: ['ou_a'] });
    const prefsPath = join(tmpDir, 'preferences.json');
    // 把 mtime 拨回过去：handler 内任何写盘都会把它推到「现在」，判定确定性不受同毫秒写入影响。
    const past = new Date(Date.now() - 60_000);
    utimesSync(prefsPath, past, past);
    const before = statSync(prefsPath).mtimeMs;
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/process', 'POST'));
    const calls = [];
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, startProcess: async (id) => calls.push(id), getProcessStatus: async () => ({ running: true, connected: false }) } };
    const r = await call(route, { pathname: '/api/im/feishu/process', body: { action: 'start' }, deps });
    assert.equal(r.status, 200);
    assert.deepEqual(calls, ['feishu'], 'worker is still spawned');
    assert.equal(statSync(prefsPath).mtimeMs, before, 'start must not rewrite preferences.json (no enabled to persist)');
  });

  // ── start 凭证 gate：无凭证 → 400 missing，不 spawn ──
  it("process POST {action:'start'} without stored creds → 400 missing, nothing spawned", async () => {
    // discord 在本文件从未配置过：loadConfig 返回空 botToken，命中 missingCreds。
    const route = imRoutes.find((r) => r.predicate('/api/im/discord/process', 'POST'));
    const calls = [];
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, startProcess: async (id) => calls.push(id), getProcessStatus: async () => ({}) } };
    const r = await call(route, { pathname: '/api/im/discord/process', body: { action: 'start' }, deps });
    assert.equal(r.status, 400);
    assert.equal(r.json().ok, false);
    assert.match(r.json().detail, /missing botToken/);
    assert.deepEqual(calls, [], 'no worker spawn on a rejected start');
  });

  // ── start 且空白名单 → 与 config 路由同一条服务端审计告警 ──
  it("process POST {action:'start'} with an EMPTY allowlist logs the audit warning", async () => {
    imConfig.saveConfig('feishu', { appId: 'cli_x', appSecret: 'sec_x', allowUserIds: [] });
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/process', 'POST'));
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, startProcess: async () => {}, getProcessStatus: async () => ({}) } };
    const origWarn = console.warn; let logged = '';
    console.warn = (...a) => { logged += a.join(' '); };
    let r;
    try {
      r = await call(route, { pathname: '/api/im/feishu/process', body: { action: 'start' }, deps });
    } finally { console.warn = origWarn; }
    assert.equal(r.status, 200);
    assert.match(logged, /EMPTY allowlist/, 'enabling via /process must hit the same audit warning as the config route');
  });

  it('process POST with an unknown action → 400', async () => {
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/process', 'POST'));
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, startProcess: async () => {}, stopProcess: async () => {}, restartProcess: async () => {}, getProcessStatus: async () => ({}) } };
    const r = await call(route, { pathname: '/api/im/feishu/process', body: { action: 'frobnicate' }, deps });
    assert.equal(r.status, 400);
    assert.match(r.payload, /start\|stop\|restart/);
  });

  it('process POST with NO action (empty body) → 400 (default {} → action undefined)', async () => {
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/process', 'POST'));
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, startProcess: async () => {}, stopProcess: async () => {}, restartProcess: async () => {}, getProcessStatus: async () => ({}) } };
    const r = await call(route, { pathname: '/api/im/feishu/process', body: null, deps });
    assert.equal(r.status, 400);
  });

  // ── 203-205: process POST 进程操作抛错 → 500 ──
  it('process POST whose stopProcess throws → 500 with the error message', async () => {
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/process', 'POST'));
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, stopProcess: async () => { throw new Error('manager boom'); }, getProcessStatus: async () => ({}) } };
    const r = await call(route, { pathname: '/api/im/feishu/process', body: { action: 'stop' }, deps });
    assert.equal(r.status, 500);
    assert.equal(r.json().ok, false);
    assert.match(r.json().error, /manager boom/);
  });

  // ── 242-244: append-system GET readImAppendSystem 抛 EISDIR → 500 ──
  it('append-system GET → 500 when CC_APPEND_SYSTEM.md is a directory (readFileSync EISDIR, not ENOENT)', async () => {
    // IM_dingtalk/CC_APPEND_SYSTEM.md 已在 before-import 阶段造成目录 → readImAppendSystem 抛 EISDIR（非 ENOENT 不回 preset）。
    const route = imRoutes.find((r) => r.predicate('/api/im/dingtalk/append-system', 'GET'));
    const r = await call(route, { pathname: '/api/im/dingtalk/append-system', deps: { MAX_POST_BODY: 1e6 } });
    assert.equal(r.status, 500);
    assert.ok(r.json().error, 'error message surfaced');
    assert.match(r.json().error, /EISDIR|directory/i);
  });

  // ── 266-268: append-system POST writeImAppendSystem rename 抛 EISDIR → 500 ──
  it('append-system POST → 500 when target CC_APPEND_SYSTEM.md is a directory (rename EISDIR)', async () => {
    const route = imRoutes.find((r) => r.predicate('/api/im/dingtalk/append-system', 'POST'));
    const r = await call(route, { pathname: '/api/im/dingtalk/append-system', body: { content: '# persona' }, deps: { MAX_POST_BODY: 1e6 } });
    assert.equal(r.status, 500);
    assert.ok(r.json().error, 'rename failure surfaced as 500');
  });

  // ── proxyProfileId persistence: the config route stores it + an enabled-only partial update keeps it ──
  it('config POST persists proxyProfileId; an enabled-only partial update preserves it without restart', async () => {
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/config', 'POST'));
    const restarts = [];
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, restartProcess: async (id) => restarts.push(id), stopProcess: async () => {} } };
    // Full save with a pinned proxy profile (applyProcess:false → persist only, no restart).
    let r = await call(route, { pathname: '/api/im/feishu/config', body: { enabled: true, appId: 'a', appSecret: 'b', allowUserIds: ['ou_ok'], proxyProfileId: 'foxcode', applyProcess: false }, deps });
    assert.equal(r.status, 200);
    assert.equal(imConfig.loadConfig('feishu').proxyProfileId, 'foxcode', 'proxyProfileId persisted');
    // Partial update carrying only enabled — must merge stored config (routes/im.js:187-193) and
    // keep proxyProfileId, and applyProcess:false must not drive the worker.
    r = await call(route, { pathname: '/api/im/feishu/config', body: { enabled: false, applyProcess: false }, deps });
    assert.equal(r.status, 200);
    assert.equal(imConfig.loadConfig('feishu').proxyProfileId, 'foxcode', 'partial update preserves proxyProfileId');
    assert.deepEqual(restarts, [], 'applyProcess:false never drives the process');
  });

  // ── regression: a full save that OMITS proxyProfileId (stale bundle / older client) must NOT clear the pin ──
  it('config POST with a full body lacking proxyProfileId preserves the stored pin (version skew)', async () => {
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/config', 'POST'));
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, restartProcess: async () => {}, stopProcess: async () => {} } };
    // Establish a pin via a current-shape full save.
    let r = await call(route, { pathname: '/api/im/feishu/config', body: { enabled: true, appId: 'a', appSecret: 'b', allowUserIds: ['ou_ok'], proxyProfileId: 'foxcode', applyProcess: false }, deps });
    assert.equal(r.status, 200);
    assert.equal(imConfig.loadConfig('feishu').proxyProfileId, 'foxcode');
    // A pre-feature client sends a full config body WITHOUT proxyProfileId (touches another field →
    // full-replace path). The pin must survive — normalize would otherwise default it to ''.
    r = await call(route, { pathname: '/api/im/feishu/config', body: { enabled: true, appId: 'a', appSecret: 'b', allowUserIds: ['ou_ok'], ackCard: false, applyProcess: false }, deps });
    assert.equal(r.status, 200);
    assert.equal(imConfig.loadConfig('feishu').proxyProfileId, 'foxcode', 'full save without the field preserves the stored pin');
    assert.equal(imConfig.loadConfig('feishu').ackCard, false, 'the rest of the full save still applies');
  });

  // ── regression: a full save that OMITS usageFooter (stale bundle / older client) must NOT clear it ──
  it('config POST with a full body lacking usageFooter preserves the stored flag (version skew)', async () => {
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/config', 'POST'));
    const deps = { MAX_POST_BODY: 1e6, im: { isWorker: false, restartProcess: async () => {}, stopProcess: async () => {} } };
    // Enable the footer via a current-shape full save.
    let r = await call(route, { pathname: '/api/im/feishu/config', body: { enabled: true, appId: 'a', appSecret: 'b', allowUserIds: ['ou_ok'], usageFooter: true, applyProcess: false }, deps });
    assert.equal(r.status, 200);
    assert.equal(imConfig.loadConfig('feishu').usageFooter, true, 'usageFooter persisted');
    // A pre-feature client sends a full body WITHOUT usageFooter (touches another field → full-replace).
    // The flag must survive — normalize would otherwise default it to false.
    r = await call(route, { pathname: '/api/im/feishu/config', body: { enabled: true, appId: 'a', appSecret: 'b', allowUserIds: ['ou_ok'], ackCard: false, applyProcess: false }, deps });
    assert.equal(r.status, 200);
    assert.equal(imConfig.loadConfig('feishu').usageFooter, true, 'full save without the field preserves the stored flag');
    assert.equal(imConfig.loadConfig('feishu').ackCard, false, 'the rest of the full save still applies');
  });

  // ── regression: the legacy /api/dingtalk/config route must not wipe the pin for older clients ──
  it('legacy dingtalk config POST without proxyProfileId preserves the stored pin', async () => {
    const route = dingtalkRoutes.find((r) => r.method === 'POST' && r.path === '/api/dingtalk/config');
    const deps = { MAX_POST_BODY: 1e6, dingtalk: { restartProcess: async () => {}, stopProcess: async () => {} } };
    // Pin via the config lib first.
    imConfig.saveConfig('dingtalk', { enabled: true, appKey: 'k', appSecret: 's', allowStaffIds: ['u1'], proxyProfileId: 'foxcode' });
    // Legacy route, pre-feature body (no proxyProfileId).
    const r = await call(route, { pathname: '/api/dingtalk/config', body: { enabled: true, appKey: 'k', appSecret: 's', allowStaffIds: ['u1'] }, deps });
    assert.equal(r.status, 200);
    assert.equal(imConfig.loadConfig('dingtalk').proxyProfileId, 'foxcode', 'legacy full save preserves the pin');
  });
});

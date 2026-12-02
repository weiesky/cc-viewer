// GET /api/im/:platform/status 的 proxyProfile 字段契约测试。
//
// 覆盖 server/routes/im.js imStatus 里 inspectPiProxyProfile 结果的下发规则：
//   - 本机（loopback admin）：响应附带 proxyProfile（判定结果 {usable, reason, id, name}）；
//   - 远程已鉴权 admin（isLocal=false 且 req.ccvIsAdmin=true）：同样附带 proxyProfile；
//   - 远程非 admin：【不】下发 proxyProfile（profile id/name 不得泄漏给未鉴权的 LAN 客户端）。
// 以及判定结果本身的各个 reason（ok / not-found / default / no-profile-json）与「不缓存」语义。
//
// 手法沿用仓库既有 route 测试（test/branch-routes-im.test.js）：直接调用 route.handler +
// fake req/res + deps 替身，不起真 server/worker。私有 CCV_LOG_DIR 必须在任何会拉起
// findcc.js（→ LOG_DIR）的 import 之前设置，避免测试读写/删除真实用户目录。
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './_shims/register.mjs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// 私有临时 LOG_DIR：profile.json / preferences.json 都落在这里（隔离真实 ~/.claude/cc-viewer）。
const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-im-status-proxy-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';

const profileFile = join(tmpDir, 'profile.json');
const prefsFile = join(tmpDir, 'preferences.json');

/** 写 profile.json（代理 profile 清单，pi-models 每次请求现读本文件）。 */
function writeProfiles(obj) { writeFileSync(profileFile, JSON.stringify(obj)); }

/** 写 preferences.json（平台配置；这里只关心 feishu.proxyProfileId）。 */
function writePrefs(obj) { writeFileSync(prefsFile, JSON.stringify(obj)); }

/** 基线：profile.json 有可用 p1 且全局 active=p1；feishu 钉住 p1。 */
function writeUsableBaseline() {
  writeProfiles({ active: 'p1', profiles: [{ id: 'p1', name: 'P1', baseURL: 'https://up.example' }] });
  writePrefs({ feishu: { proxyProfileId: 'p1' } });
}

/** fake req：imStatus 只读 req.ccvIsAdmin；保留 on() 以兼容 handler 可能的数据读取。 */
function fakeReq(extra = {}) {
  return { on(ev, cb) { if (ev === 'end') cb(); return this; }, ...extra };
}

describe('GET /api/im/:platform/status 的 proxyProfile 字段', { concurrency: false }, () => {
  let imRoutes;

  before(async () => {
    ({ imRoutes } = await import('../server/routes/im.js'));
    const { LOG_DIR } = await import('../findcc.js');
    assert.equal(LOG_DIR, tmpDir, 'LOG_DIR 必须指向私有临时目录（防止测试触碰真实用户数据）');
  });

  beforeEach(writeUsableBaseline);

  after(() => { rmSync(tmpDir, { recursive: true, force: true }); });

  /** 直接调 status handler：收集 status/payload，res.end 时 resolve。 */
  function callStatus({ isLocal = true, req, deps } = {}) {
    const route = imRoutes.find((r) => r.predicate('/api/im/feishu/status', 'GET'));
    assert.ok(route, 'status 路由必须已注册');
    let status = 0, payload = '';
    let resolveEnd; const done = new Promise((r) => { resolveEnd = r; });
    const res = { writeHead(s) { status = s; }, end(b) { payload = b || ''; resolveEnd(); } };
    // deps 替身：主进程路径（isWorker:false）经 manager 取进程状态。
    const d = deps || {
      im: {
        isWorker: false,
        getProcessStatus: async () => ({ state: 'ready', running: true, connected: true, connectionState: 'connected', lastError: null, pid: 1 }),
      },
    };
    route.handler(req || fakeReq(), res, { pathname: '/api/im/feishu/status' }, isLocal, d);
    return done.then(() => ({ status, payload, json: () => JSON.parse(payload) }));
  }

  it("本机 + 钉住可用 profile p1 → proxyProfile 深等 {usable:true,reason:'ok',id:'p1',name:'P1'}", async () => {
    const r = await callStatus();
    assert.equal(r.status, 200);
    assert.deepEqual(r.json().proxyProfile, { usable: true, reason: 'ok', id: 'p1', name: 'P1' });
  });

  it("钉住不存在的 profile 'ghost' → reason='not-found'（id 回显目标 id，name 为 null）", async () => {
    writePrefs({ feishu: { proxyProfileId: 'ghost' } });
    const r = await callStatus();
    assert.equal(r.status, 200);
    assert.deepEqual(r.json().proxyProfile, { usable: false, reason: 'not-found', id: 'ghost', name: null });
  });

  it("无 pin 且全局 active='max' → reason='default'（Default profile 不可用于 Pi worker）", async () => {
    writeProfiles({ active: 'max', profiles: [{ id: 'max', name: 'Default' }, { id: 'p1', name: 'P1', baseURL: 'https://up.example' }] });
    // 不写 feishu.proxyProfileId → state.proxyProfileId='' → 回落到 profile.json.active。
    writePrefs({ feishu: {} });
    const r = await callStatus();
    assert.equal(r.status, 200);
    assert.deepEqual(r.json().proxyProfile, { usable: false, reason: 'default', id: 'max', name: 'Default' });
  });

  it("删掉 profile.json → reason='no-profile-json'；写回可用文件后下一次请求立即恢复 'ok'（不缓存读盘结果）", async () => {
    rmSync(profileFile, { force: true });
    const r1 = await callStatus();
    assert.equal(r1.status, 200);
    assert.deepEqual(r1.json().proxyProfile, { usable: false, reason: 'no-profile-json', id: null, name: null });
    // 立即写回可用文件（pin 仍为 p1）：下一次请求必须重新读盘回到 ok——钉住 inspectPiProxyProfile 无进程内缓存。
    writeProfiles({ active: 'p1', profiles: [{ id: 'p1', name: 'P1', baseURL: 'https://up.example' }] });
    const r2 = await callStatus();
    assert.equal(r2.status, 200);
    assert.deepEqual(r2.json().proxyProfile, { usable: true, reason: 'ok', id: 'p1', name: 'P1' });
  });

  it('远程已鉴权 admin（isLocal=false + req.ccvIsAdmin=true）→ 下发同一 proxyProfile 字段', async () => {
    const r = await callStatus({ isLocal: false, req: fakeReq({ ccvIsAdmin: true }) });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json().proxyProfile, { usable: true, reason: 'ok', id: 'p1', name: 'P1' });
    assert.equal(r.json().process.pid, 1, '远程 admin 仍拿到 process/pid（start() 轮询判 ready 用）');
  });

  it('远程非 admin（isLocal=false 且无 ccvIsAdmin）→ 响应里没有 proxyProfile 键（profile 信息不外泄）', async () => {
    const r = await callStatus({ isLocal: false, req: fakeReq() });
    assert.equal(r.status, 200);
    const body = r.json();
    assert.ok(!('proxyProfile' in body), '未鉴权远程不得收到 proxyProfile（含 profile id/name）');
    // header chip 所需的最小字段仍保留。
    assert.ok('hasSecret' in body && 'connection' in body);
  });
});

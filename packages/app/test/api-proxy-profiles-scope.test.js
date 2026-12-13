/**
 * GET/POST /api/proxy-profiles session scope: GET ?instanceKey= resolves a bound
 * session's own main/roles; POST scope:'session' writes the in-memory session binding
 * (never profile.json.active) AND mirrors the choice to the OWNING session's workspace
 * active-profile.json (so a restart re-seeds that workspace from the last pick);
 * POST scope:'global' sets the global default. Session-scope SSE frames go only to
 * that instance's clients.
 *
 * Env isolated before dynamic imports (PROFILE_PATH = LOG_DIR/profile.json).
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-pscope-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';

const PROFILE_PATH = join(tmpDir, 'profile.json');
const KEY_A = 'ccv-aaaa1111';
const KEY_B = 'ccv-bbbb2222';

const maskApiKey = (k) => (k && typeof k === 'string' && k.length > 4 ? '****' + k.slice(-4) : k ? '****' : '');
const maskProfiles = (data) => (data && Array.isArray(data.profiles)
  ? { ...data, profiles: data.profiles.map((p) => (p.apiKey ? { ...p, apiKey: maskApiKey(p.apiKey) } : p)) }
  : data);

const PROFILES = [
  { id: 'max', name: 'Default' },
  { id: 'gA', name: 'GlobalA', baseURL: 'https://global-a.example.com', apiKey: 'sk-ga' },
  { id: 'sB', name: 'SessB', baseURL: 'https://sess-b.example.com', apiKey: 'sk-sb' },
];

let getRoute;
let postRoute;
let registry;
let interceptor;
let sdk;

function mkRes() {
  return { statusCode: null, body: '', writeHead(code) { this.statusCode = code; }, end(b) { this.body = b || ''; } };
}
function mkReq(body) {
  const req = new EventEmitter();
  process.nextTick(() => { req.emit('data', Buffer.from(body)); req.emit('end'); });
  return req;
}
function parsedUrl(query = {}) {
  return { pathname: '/api/proxy-profiles', searchParams: new URLSearchParams(query) };
}
function mkDeps() {
  const sent = [];
  return {
    maskProfiles, maskApiKey,
    defaultProxyProfiles: { profiles: [{ id: 'max', name: 'Default' }] },
    clients: [],
    MAX_POST_BODY: 1024 * 1024,
    isMasked: (k) => typeof k === 'string' && k.startsWith('****'),
    __sent: sent,
  };
}

before(async () => {
  registry = await import('../server/lib/proxy-session-registry.js');
  interceptor = await import('../server/interceptor.js');
  sdk = await import('../server/lib/sdk-manager.js');
  const { preferencesRoutes } = await import('../server/routes/preferences.js');
  getRoute = preferencesRoutes.find((r) => r.path === '/api/proxy-profiles' && r.method === 'GET').handler;
  postRoute = preferencesRoutes.find((r) => r.path === '/api/proxy-profiles' && r.method === 'POST').handler;
});

after(() => { rmSync(tmpDir, { recursive: true, force: true }); });
beforeEach(() => {
  registry.__resetSessionProxyProfilesForTests();
  writeFileSync(PROFILE_PATH, JSON.stringify({ active: 'gA', profiles: PROFILES }));
  interceptor._loadProxyProfile(); // refresh _activeProfile/_globalDefaultId from the rewritten file
});

describe('GET /api/proxy-profiles?instanceKey=', () => {
  it('no instanceKey → global view, sessionScoped=false', () => {
    const res = mkRes();
    getRoute({}, res, parsedUrl(), true, mkDeps());
    const d = JSON.parse(res.body);
    assert.equal(d.active, 'gA');
    assert.equal(d.sessionScoped, false);
    assert.equal(d.globalActive, 'gA');
  });

  it('a bound session resolves its own main/roles with sessionScoped=true', () => {
    registry.setSessionProxyProfile(KEY_A, { main: 'sB', roles: { subagent: 'max', teammate: 'follow' } });
    const res = mkRes();
    getRoute({}, res, parsedUrl({ instanceKey: KEY_A }), true, mkDeps());
    const d = JSON.parse(res.body);
    assert.equal(d.active, 'sB');
    assert.equal(d.sessionScoped, true);
    assert.equal(d.instanceKey, KEY_A);
    assert.equal(d.globalActive, 'gA', 'global default still reported');
    assert.equal(d.roles.subagent, 'max');
  });

  it('an unbound / dangling session falls back to the global view', () => {
    registry.setSessionProxyProfile(KEY_A, { main: 'ghost' }); // not in list
    const res = mkRes();
    getRoute({}, res, parsedUrl({ instanceKey: KEY_A }), true, mkDeps());
    const d = JSON.parse(res.body);
    assert.equal(d.active, 'gA', 'dangling binding must not surface');
    assert.equal(d.sessionScoped, false);
  });

  it('a session explicitly on max reports max, not the global', () => {
    registry.setSessionProxyProfile(KEY_A, { main: 'max' });
    const res = mkRes();
    getRoute({}, res, parsedUrl({ instanceKey: KEY_A }), true, mkDeps());
    assert.equal(JSON.parse(res.body).active, 'max');
  });
});

describe('POST /api/proxy-profiles scope', () => {
  function profileFileActive() {
    return JSON.parse(readFileSync(PROFILE_PATH, 'utf8')).active;
  }

  it("scope:'session' writes the session binding, leaving profile.json.active untouched", async () => {
    const deps = mkDeps();
    const res = mkRes();
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, active: 'sB', profiles: PROFILES })), res, parsedUrl(), true, deps);
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200);
    assert.equal(registry.getSessionProxy(KEY_A)?.main, 'sB');
    assert.equal(registry.getSessionProxy(KEY_A)?.origin, 'user', 'session-scope write pins provenance as user');
    assert.equal(profileFileActive(), 'gA', 'session scope must NOT touch the global default');
  });

  // ── session 选择独立槽位持久化(本次修复):写 session-pick.json,只服务重启后 seed,
  //    不写全局默认、不碰工作区默认 active-profile.json(避免 reconcile 热切运行中的 seed 兄弟会话) ──
  it("scope:'session' mirrors the choice to the OWNING workspace session-pick slot (seed tag fast path)", async () => {
    registry.seedSessionProxyProfile(KEY_A, 'wsA'); // seed 打上 workspace tag(wsA 会话)
    const res = mkRes();
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, active: 'sB', profiles: PROFILES })), res, parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).persisted, true, 'persisted 回执为 true');
    const pick = JSON.parse(readFileSync(join(tmpDir, 'wsA', 'session-pick.json'), 'utf8'));
    assert.equal(pick.activeId, 'sB', 'session-pick 写入会话选择');
    assert.equal(existsSync(join(tmpDir, 'wsA', 'active-profile.json')), false, '工作区默认文件不被创建');
    assert.equal(profileFileActive(), 'gA', '全局默认不被 session 写触碰');
  });

  it("scope:'session' roles-only merges per-key into the pick (keeps the other role + activeId)", async () => {
    registry.seedSessionProxyProfile(KEY_A, 'wsB');
    // 先写一次 main + 完整 roles 建基线
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, active: 'gA', profiles: PROFILES, roles: { subagent: 'max', teammate: 'sB' } })), mkRes(), parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    // 再只提交 subagent(改 main 不动 teammate)
    const res = mkRes();
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, active: 'sB', profiles: PROFILES, roles: { subagent: 'gA' } })), res, parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200);
    const pick = JSON.parse(readFileSync(join(tmpDir, 'wsB', 'session-pick.json'), 'utf8'));
    assert.equal(pick.activeId, 'sB', 'main 更新');
    assert.equal(pick.roles.subagent, 'gA', '提交的 role 更新');
    assert.equal(pick.roles.teammate, 'sB', '未提交的 teammate 保留(不被冲成 follow)');
  });

  it("scope:'session' main-only OMITS roles so the next seed falls back to the workspace's stored roles", async () => {
    // main-only 切换不得在 pick 里落默认 roles={follow,follow},否则重启 seed 会丢工作区存的角色分配。
    registry.seedSessionProxyProfile(KEY_A, 'wsC');
    const res = mkRes();
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, active: 'sB', profiles: PROFILES })), res, parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200);
    const pick = JSON.parse(readFileSync(join(tmpDir, 'wsC', 'session-pick.json'), 'utf8'));
    assert.equal(pick.activeId, 'sB', 'main 落盘');
    assert.equal('roles' in pick, false, 'main-only 不写 roles 键,seed 回退工作区存的分配');
  });

  it("scope:'session' keeps the pick's stored roles across a later main-only switch", async () => {
    registry.seedSessionProxyProfile(KEY_A, 'wsD');
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, active: 'gA', profiles: PROFILES, roles: { subagent: 'sB', teammate: 'max' } })), mkRes(), parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    // 后续 main-only 切换不得清掉 pick 里已存的 roles
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, active: 'sB', profiles: PROFILES })), mkRes(), parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    const pick = JSON.parse(readFileSync(join(tmpDir, 'wsD', 'session-pick.json'), 'utf8'));
    assert.equal(pick.activeId, 'sB', 'main 更新');
    assert.equal(pick.roles.subagent, 'sB', '已存 subagent 保留');
    assert.equal(pick.roles.teammate, 'max', '已存 teammate 保留');
  });

  it("scope:'session' with no tag and no SDK session persists nothing but still 200s with persisted:false", async () => {
    const before = readdirSync(tmpDir).filter((d) => existsSync(join(tmpDir, d, 'session-pick.json'))).sort();
    registry.setSessionProxyProfile(KEY_A, { main: 'gA' });
    const res = mkRes();
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, active: 'sB', profiles: PROFILES })), res, parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200, '内存绑定生效即成功,落盘失败不报错');
    assert.equal(JSON.parse(res.body).persisted, false, '无 tag 无 SDK 会话 → persisted:false');
    assert.equal(registry.getSessionProxy(KEY_A)?.main, 'sB');
    assert.equal(registry.getSessionProxy(KEY_A)?.workspace, undefined, '确认无 workspace tag');
    const after = readdirSync(tmpDir).filter((d) => existsSync(join(tmpDir, d, 'session-pick.json'))).sort();
    assert.deepEqual(after, before, '不新增任何 session-pick 文件');
  });

  it("scope:'session' skips the workspace write entirely under CCV_IM_PLATFORM", async () => {
    process.env.CCV_IM_PLATFORM = 'dingtalk';
    try {
      registry.seedSessionProxyProfile(KEY_A, 'IM_dingtalk');
      const res = mkRes();
      postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, active: 'sB', profiles: PROFILES })), res, parsedUrl(), true, mkDeps());
      await new Promise((r) => setImmediate(r));
      assert.equal(res.statusCode, 200);
      assert.equal(registry.getSessionProxy(KEY_A)?.main, 'sB', '内存绑定仍生效');
      assert.equal(existsSync(join(tmpDir, 'IM_dingtalk', 'session-pick.json')), false, 'IM 会话的 pick 不被写(平台配置才是事实源)');
    } finally {
      delete process.env.CCV_IM_PLATFORM;
    }
  });

  it("scope:'session' rejects a missing/invalid instanceKey or an unknown profile", async () => {
    for (const body of [
      { scope: 'session', instanceKey: 'bad', active: 'sB', profiles: PROFILES },
      { scope: 'session', instanceKey: KEY_A, active: 'ghost', profiles: PROFILES },
      { scope: 'session', instanceKey: KEY_A, profiles: PROFILES }, // neither active nor roles
      { scope: 'session', instanceKey: KEY_A, active: 'follow', profiles: PROFILES }, // main='follow' is meaningless and must not be persisted
    ]) {
      const res = mkRes();
      postRoute(mkReq(JSON.stringify(body)), res, parsedUrl(), true, mkDeps());
      await new Promise((r) => setImmediate(r));
      assert.equal(res.statusCode, 400, `expected 400 for ${JSON.stringify(body)}`);
    }
  });

  it("scope:'session' roles-only merges per-key (does not clobber the session main)", async () => {
    registry.setSessionProxyProfile(KEY_A, { main: 'sB', roles: { subagent: 'follow', teammate: 'follow' } });
    const res = mkRes();
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, profiles: PROFILES, roles: { subagent: 'max' } })), res, parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200);
    const b = registry.getSessionProxy(KEY_A);
    assert.equal(b.main, 'sB', 'main preserved on a roles-only change');
    assert.equal(b.roles.subagent, 'max', 'role applied');
    assert.equal(b.roles.teammate, 'follow', 'unsubmitted role preserved');
  });

  it("scope:'session' (even a roles-only edit) pins the whole binding to origin 'user'", async () => {
    // Product decision (reviewed): ANY session-scope write — including a roles-only change or a
    // profile-delete confirmation — freezes the entire binding as an explicit user choice, so its
    // `main` stops following the workspace. This guards the user's per-session role picks from
    // being overwritten by a later reseed. There is no per-field provenance.
    registry.seedSessionProxyProfile(KEY_A, 'wsA'); // a seed binding that would otherwise follow
    assert.equal(registry.getSessionProxy(KEY_A)?.origin, 'seed');
    const res = mkRes();
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, profiles: PROFILES, roles: { subagent: 'sB' } })), res, parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200);
    assert.equal(registry.getSessionProxy(KEY_A)?.origin, 'user', 'roles-only session write pins the binding as user');
  });

  it("scope:'global' sets the global default without touching session bindings", async () => {
    registry.setSessionProxyProfile(KEY_A, { main: 'sB' });
    const res = mkRes();
    postRoute(mkReq(JSON.stringify({ scope: 'global', active: 'gA', profiles: PROFILES })), res, parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200);
    assert.equal(registry.getSessionProxy(KEY_A)?.main, 'sB', 'global write must not clobber the session binding');
    assert.equal(registry.getSessionProxy(KEY_A)?.origin, 'user', 'a user binding keeps its provenance through a global write');
  });

  it('legacy POST (no scope) behaves as before (workspace/global write, no session binding)', async () => {
    const res = mkRes();
    postRoute(mkReq(JSON.stringify({ active: 'sB', profiles: PROFILES })), res, parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200);
    assert.equal(registry.getSessionProxy(KEY_A), undefined, 'legacy write creates no session binding');
  });

  it("a session switch does NOT rewrite another session's live binding (P1 isolation)", async () => {
    // KEY_A/KEY_B 同属 wsIso,seed 自全局默认。对 A 做 session 切换后,B 的内存绑定必须
    // 保持 seed 值不变(独立 pick 槽不触发 reconcile)。旧实现写工作区默认文件会热切 B。
    writeFileSync(PROFILE_PATH, JSON.stringify({ active: 'gA', profiles: PROFILES }));
    interceptor._loadProxyProfile();
    registry.seedSessionProxyProfile(KEY_A, 'wsIso');
    registry.seedSessionProxyProfile(KEY_B, 'wsIso');
    assert.equal(registry.getSessionProxy(KEY_B)?.main, 'gA', '前置:B seed 自全局默认');
    const res = mkRes();
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_A, active: 'sB', profiles: PROFILES })), res, parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    assert.equal(res.statusCode, 200);
    assert.equal(registry.getSessionProxy(KEY_A)?.main, 'sB', '发起切换的 A 生效');
    assert.equal(registry.getSessionProxy(KEY_B)?.main, 'gA', 'B 不被热切(运行中隔离)');
    // 同 workspace 交错切换:工作区 pick 槽跟最后一次,A/B 各自运行中绑定不变
    postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: KEY_B, active: 'gA', profiles: PROFILES })), mkRes(), parsedUrl(), true, mkDeps());
    await new Promise((r) => setImmediate(r));
    assert.equal(registry.getSessionProxy(KEY_A)?.main, 'sB', 'A 仍是自己选的');
    const pick = JSON.parse(readFileSync(join(tmpDir, 'wsIso', 'session-pick.json'), 'utf8'));
    assert.equal(pick.activeId, 'gA', 'pick 槽跟最后一次切换走(重启 seed 用)');
  });

  it("sdk-manager fallback: a tag-less binding on a live SDK session still persists to its cwd's pick", async () => {
    // 回退路径(无 workspace tag → sdk-manager.getSessionProjectKey 反查 cwd)的正向集成。
    const { projectKeyForCwd } = await import('../server/lib/system-prompt-snapshots.js');
    sdk.__setQueryForTests(({ options }) => {
      const q = (async function* () { yield { type: 'system', subtype: 'init', session_id: 's-x', model: 'm', slash_commands: [] }; })();
      q.close = () => {}; q.interrupt = () => Promise.resolve();
      return q;
    });
    try {
      sdk.initSdkSession('/wa', 'wa', { broadcastWs() {}, onTurnEnd() {} });
      const key = sdk.listSdkSessions().find((s) => s.cwd === '/wa')?.instanceKey;
      assert.ok(key, 'SDK session registered');
      registry.__putRawEntryForTests(key, { main: 'gA', roles: { subagent: 'follow', teammate: 'follow' }, origin: 'user' }); // 无 tag
      const res = mkRes();
      postRoute(mkReq(JSON.stringify({ scope: 'session', instanceKey: key, active: 'sB', profiles: PROFILES })), res, parsedUrl(), true, mkDeps());
      await new Promise((r) => setImmediate(r));
      assert.equal(res.statusCode, 200);
      const pickPath = join(tmpDir, projectKeyForCwd('/wa'), 'session-pick.json');
      assert.equal(JSON.parse(readFileSync(pickPath, 'utf8')).activeId, 'sB', '经 sdk 反查落到所属 cwd 的 pick');
      assert.equal(JSON.parse(res.body).persisted, true);
    } finally {
      sdk.stopSession();
      sdk.__setQueryForTests(undefined);
    }
  });

  it('session-scope SSE goes only to clients stamped with that instance', async () => {
    const deps = mkDeps();
    const sent = [];
    const realSend = (clients, event, data) => { sent.push({ event, data, count: clients.length }); };
    // monkey-patch via deps is not wired; assert via the exported path: the route uses
    // filterClientsByInstance(deps.clients, sessionKey). We emulate by stamping clients.
    const clientA = { _ccvViewInstance: KEY_A };
    const clientB = { _ccvViewInstance: KEY_B };
    const clientUnstamped = {};
    deps.clients = [clientA, clientB, clientUnstamped];
    // We cannot intercept sendEventToClients without DI; instead assert the filter directly
    // (the same function the route calls) to lock the recipient set.
    const { filterClientsByInstance } = await import('../server/lib/v2/view-router.js');
    const targets = filterClientsByInstance(deps.clients, KEY_A);
    assert.ok(targets.includes(clientA), 'same instance receives');
    assert.ok(targets.includes(clientUnstamped), 'unstamped receives');
    assert.ok(!targets.includes(clientB), 'a different instance is excluded');
    void realSend; void sent;
  });
});

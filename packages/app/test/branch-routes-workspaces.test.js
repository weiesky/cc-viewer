// 分支补强: server/routes/workspaces.js
//
// 现有 test/api-workspaces.test.js 已覆盖 happy path + 400/500（body 解析）分支。
// 本文件专补 single-run 口径下仍缺的分支:
//   - workspacesList   catch (15-16)  : getWorkspaces().then 成功回调里 res 抛错 → 进 .catch
//   - workspacesLaunch PTY  (61-64)   : CCV_PROXY_PORT 已设 → 走 spawnClaude 分支（注入假 pty）
//   - workspacesLaunch mergedArgs     : extraArgs 非数组 → 强制 [] 分支
//   - workspacesDelete catch (128-129): removeWorkspace().then 成功回调里 res 抛错 → 进 .catch
//   - workspacesStop   catch (157-158): Promise.all().then 成功回调里 res 抛错 → 进 .catch
//
// 隔离: 在 import 目标模块前用私有 mkdtemp 设 CCV_LOG_DIR/CLAUDE_CONFIG_DIR；PTY 用
// _setPtyImportForTests 注入假模块，绝不 spawn 真进程。

import './_shims/register.mjs';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-branch-workspaces-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';
delete process.env.CCV_PROXY_PORT;
delete process.env.CCV_ELECTRON_MULTITAB;

// Workspace cwd fixtures live in a SEPARATE realpath'd root, NOT under tmpDir (= LOG_DIR):
// the launch/add routes now run prepareExistingWorkspaceDir, which refuses any path inside
// LOG_DIR. wsRoot is realpath'd up front (macOS /var → /private/var) so the route's
// canonicalized dirCheck.real EQUALS the spelled wsDir — assertions below compare verbatim.
const wsRoot = realpathSync(mkdtempSync(join(tmpdir(), 'ccv-branch-ws-cwd-')));
// 合法 workspace 目录
const wsDir = join(wsRoot, 'branch-proj');
mkdirSync(wsDir, { recursive: true });
// Each launch case uses its OWN cwd so a prior case's still-live fake PTY (the
// injected fake never fires onExit) is not re-spawned/killed by the next case's
// same-cwd launch.
const wsDir2 = join(wsRoot, 'branch-proj-2');
mkdirSync(wsDir2, { recursive: true });
// forceNew cases get their own cwd (see the still-live-fake-PTY note above).
const wsDir3 = join(wsRoot, 'branch-proj-3');
mkdirSync(wsDir3, { recursive: true });
// 一个“假 claude”脚本路径（实际不会被执行，spawn 被假 pty 拦截）
const fakeClaudePath = join(tmpDir, 'fake-claude.js');
writeFileSync(fakeClaudePath, '// noop\n');

const { workspacesRoutes, stripContinuationArgs } = await import('../server/routes/workspaces.js');
const ptyMgr = await import('../server/pty-manager.js');

function routeFor(method, path) {
  const r = workspacesRoutes.find((x) => x.method === method && x.path === path);
  assert.ok(r, `route ${method} ${path} must exist`);
  return r.handler;
}

function makeClient() {
  const writes = [];
  return { write: (s) => { writes.push(s); return true; }, _writes: writes };
}

function baseDeps(overrides = {}) {
  const clients = overrides.clients || [];
  return {
    MAX_POST_BODY: 1024 * 1024,
    isWorkspaceMode: true,
    workspaceLaunched: false,
    clients,
    statsWorker: { running: true },
    startStatsWorker: () => {},
    startStreamingStatusTimer: () => {},
    logWatcherOpts: (logFile) => ({
      logFile,
      clients,
      getClaudePid: () => 0,
      runParallelHook: async () => {},
      notifyStatsWorker: () => {},
      getLogFile: () => logFile,
    }),
    // 1.7.0 S6b: the routes drive the live channel through these seams.
    startLogWatch: () => {},
    stopLogWatch: () => {},
    workspaceClaudeArgs: [],
    workspaceClaudePath: null,
    workspaceIsNpmVersion: false,
    actualPort: 0,
    protocol: 'http',
    INTERNAL_TOKEN: 't',
    launchCallback: () => {},
    setWorkspaceLaunched: () => {},
    ...overrides,
  };
}

/**
 * 一个 res：第一次调用 .end() 抛错（模拟 SSE/socket 写失败），之后正常。
 * 用于触发 .then 成功回调内异常 → 进入路由的 .catch 分支。
 */
function throwOnceRes(resolve) {
  let threw = false;
  let status = 0;
  return {
    writeHead(c) { status = c; },
    end(b) {
      if (!threw) { threw = true; throw new Error('first-end-boom'); }
      resolve({ status, data: JSON.parse(b || '{}') });
    },
  };
}

describe('workspacesList — getWorkspaces 成功回调内 res 抛错 → catch 分支 (15-16)', () => {

  it('返回 500 + error 文本', async () => {
    const handler = routeFor('GET', '/api/workspaces');
    const { status, data } = await new Promise((resolve) => {
      const res = throwOnceRes(resolve);
      handler({}, res, { pathname: '/api/workspaces' }, true, baseDeps());
    });
    assert.equal(status, 500);
    assert.equal(data.error, 'first-end-boom');
  });
});

describe('workspacesDelete — removeWorkspace 成功回调内 res 抛错 → catch 分支 (128-129)', () => {

  it('返回 500 + error 文本', async () => {
    const handler = routeFor('DELETE', '/api/workspaces/');
    const { status, data } = await new Promise((resolve) => {
      const res = throwOnceRes(resolve);
      // 任意 id（不存在亦可，removeWorkspace 仍 resolve，then 回调里第一次 end 抛错）
      handler({}, res, { pathname: '/api/workspaces/some-id-xyz' }, true, baseDeps());
    });
    assert.equal(status, 500);
    assert.equal(data.error, 'first-end-boom');
  });
});

describe('workspacesStop — Promise.all 成功回调内 res 抛错 → catch 分支 (157-158)', () => {

  it('返回 500 + error 文本', async () => {
    const handler = routeFor('POST', '/api/workspaces/stop');
    const { status, data } = await new Promise((resolve) => {
      const res = throwOnceRes(resolve);
      const req = new EventEmitter();
      handler(req, res, { pathname: '/api/workspaces/stop' }, true, baseDeps());
      // The handler now reads a request body (targeted close vs close-all), so emit an
      // empty one (close-all branch) before expecting the response.
      process.nextTick(() => { req.emit('data', ''); req.emit('end'); });
    });
    assert.equal(status, 500);
    assert.equal(data.error, 'first-end-boom');
  });
});

describe('workspacesLaunch — CCV_PROXY_PORT 已设 → spawnClaude PTY 分支 (61-64)', () => {
  let prevProxy;
  let prevMultitab;
  let spawnArgs = null;

  before(() => {
    prevProxy = process.env.CCV_PROXY_PORT;
    prevMultitab = process.env.CCV_ELECTRON_MULTITAB;
    process.env.CCV_PROXY_PORT = '54321';
    delete process.env.CCV_ELECTRON_MULTITAB; // 走非 Electron（web/CLI）完整逻辑
    // 注入假 node-pty，避免 spawn 真进程
    ptyMgr._setPtyImportForTests(() => ({
      spawn: (command, args) => {
        spawnArgs = { command, args };
        return {
          onData() {},
          onExit() {},
          kill() {},
          resize() {},
          write() {},
          pid: 12345,
        };
      },
    }));
  });

  after(() => {
    ptyMgr._setPtyImportForTests(null);
    if (prevProxy === undefined) delete process.env.CCV_PROXY_PORT; else process.env.CCV_PROXY_PORT = prevProxy;
    if (prevMultitab === undefined) delete process.env.CCV_ELECTRON_MULTITAB; else process.env.CCV_ELECTRON_MULTITAB = prevMultitab;
    ptyMgr.killPty();
  });

  function launch(body, deps) {
    return new Promise((resolve) => {
      const handler = routeFor('POST', '/api/workspaces/launch');
      const req = new EventEmitter();
      let status = 0;
      const res = { writeHead(c) { status = c; }, end(b) { resolve({ status, data: JSON.parse(b || '{}') }); } };
      handler(req, res, { pathname: '/api/workspaces/launch' }, true, deps);
      req.emit('data', typeof body === 'string' ? body : JSON.stringify(body));
      req.emit('end');
    });
  }

  it('数组 extraArgs：合并 workspaceClaudeArgs 后传入 spawnClaude，返回 200', async () => {
    spawnArgs = null;
    const client = makeClient();
    let launchedSet = null;
    const deps = baseDeps({
      clients: [client],
      workspaceClaudePath: fakeClaudePath,
      workspaceClaudeArgs: ['--base'],
      setWorkspaceLaunched: (v) => { launchedSet = v; },
    });
    const { status, data } = await launch({ path: wsDir, extraArgs: ['--extra'] }, deps);
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.projectName, basename(wsDir));
    assert.equal(launchedSet, true);
    assert.ok(spawnArgs, 'fake pty.spawn 被调用，证明走了 PTY 分支');
    // mergedArgs = [...workspaceClaudeArgs, ...extraArgs] 应同时含 --base 与 --extra
    const flat = spawnArgs.args.join(' ');
    assert.match(flat, /--base/);
    assert.match(flat, /--extra/);
  });

  it('非数组 extraArgs：launchExtraArgs 强制为 [] 分支，仅含 workspaceClaudeArgs', async () => {
    spawnArgs = null;
    const deps = baseDeps({
      workspaceClaudePath: fakeClaudePath,
      workspaceClaudeArgs: ['--only-base'],
    });
    const { status } = await launch({ path: wsDir2, extraArgs: 'not-an-array' }, deps);
    assert.equal(status, 200);
    assert.ok(spawnArgs);
    const flat = spawnArgs.args.join(' ');
    assert.match(flat, /--only-base/);
    assert.doesNotMatch(flat, /not-an-array/);
  });

  it('forceNew：剥离 -c、响应带 instanceKey、spawn 全新实例', async () => {
    spawnArgs = null;
    const deps = baseDeps({
      workspaceClaudePath: fakeClaudePath,
      workspaceClaudeArgs: ['--base'],
    });
    const { status, data } = await launch({ path: wsDir3, extraArgs: ['-c', '--extra'], forceNew: true }, deps);
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.ok(typeof data.instanceKey === 'string' && data.instanceKey.startsWith('ccv-'), 'response carries the fresh instance key');
    const flat = spawnArgs.args.join(' ');
    assert.doesNotMatch(flat, /(^|\s)-c(\s|$)/, 'forceNew strips the continuation flag');
    assert.match(flat, /--base/);
    assert.match(flat, /--extra/);
    // The launched instanceKey matches a live record for that cwd.
    const live = ptyMgr.listLivePtys().find(p => p.cwd === wsDir3);
    assert.ok(live, 'a live record exists for the forceNew cwd');
    assert.equal(live.instanceKey, data.instanceKey);
  });

  it('forceNew 在已有存活同 cwd 实例时仍 spawn 第二个实例', async () => {
    spawnArgs = null;
    const deps = baseDeps({ workspaceClaudePath: fakeClaudePath, workspaceClaudeArgs: [] });
    const before = ptyMgr.listLivePtys().filter(p => p.cwd === wsDir3).length;
    const { status, data } = await launch({ path: wsDir3, extraArgs: [], forceNew: true }, deps);
    assert.equal(status, 200);
    assert.ok(data.instanceKey);
    const after = ptyMgr.listLivePtys().filter(p => p.cwd === wsDir3).length;
    assert.equal(after, before + 1, 'a second instance for the same cwd');
  });

  it('forceNew 剥离 resume 旗标及其值（ccv -r <uuid> 场景）', async () => {
    spawnArgs = null;
    const deps = baseDeps({
      workspaceClaudePath: fakeClaudePath,
      workspaceClaudeArgs: ['-r', 'some-uuid', '--base'],
    });
    const { status } = await launch({ path: wsDir3, extraArgs: [], forceNew: true }, deps);
    assert.equal(status, 200);
    const flat = spawnArgs.args.join(' ');
    assert.doesNotMatch(flat, /some-uuid/, 'the resume VALUE must not survive as an orphan positional');
    assert.doesNotMatch(flat, /(^|\s)-r(\s|$)/);
    assert.match(flat, /--base/);
  });

  it('非 forceNew 时响应不带 instanceKey（普通启动不走 pin 路径）', async () => {
    spawnArgs = null;
    const deps = baseDeps({ workspaceClaudePath: fakeClaudePath, workspaceClaudeArgs: [] });
    const { status, data } = await launch({ path: wsDir3, extraArgs: [] }, deps);
    assert.equal(status, 200);
    assert.equal(data.instanceKey, undefined);
  });
});

describe('stripContinuationArgs (forceNew argv 清洗)', () => {
  it('strips -c/--continue, -r/--resume + value, --fork-session, and --x=value forms', () => {
    assert.deepEqual(stripContinuationArgs(['-c']), []);
    assert.deepEqual(stripContinuationArgs(['--continue']), []);
    assert.deepEqual(stripContinuationArgs(['-r', 'uuid-1']), []);
    assert.deepEqual(stripContinuationArgs(['--resume', 'uuid-1']), []);
    assert.deepEqual(stripContinuationArgs(['--resume=uuid-1']), []);
    assert.deepEqual(stripContinuationArgs(['--continue=x']), []);
    assert.deepEqual(stripContinuationArgs(['--fork-session']), []);
    assert.deepEqual(stripContinuationArgs(['--model', 'opus', '-r', 'uuid-1', '--verbose']), ['--model', 'opus', '--verbose']);
    assert.deepEqual(stripContinuationArgs('not-an-array'), []);
    assert.deepEqual(stripContinuationArgs([]), []);
  });
});

describe('workspacesLaunch / workspacesAdd — body 超 MAX_POST_BODY → req.destroy() 分支 (22, 100)', () => {

  // body 累积超过阈值时调 req.destroy()，连接被毁，'end' 不会触发 → handler 不 end res。
  // 用一个会记录 destroy 调用的 fake req 验证 destroy 被调用即可。
  function makeReq() {
    const req = new EventEmitter();
    req._destroyed = false;
    req.destroy = () => { req._destroyed = true; };
    return req;
  }

  it('launch: 超大 body 触发 req.destroy()', async () => {
    const handler = routeFor('POST', '/api/workspaces/launch');
    const req = makeReq();
    const res = { writeHead() {}, end() {} };
    handler(req, res, { pathname: '/api/workspaces/launch' }, true, baseDeps({ MAX_POST_BODY: 4 }));
    req.emit('data', 'xxxxxxxxxx'); // 10 > 4
    assert.equal(req._destroyed, true);
  });

  it('add: 超大 body 触发 req.destroy()', async () => {
    const handler = routeFor('POST', '/api/workspaces/add');
    const req = makeReq();
    const res = { writeHead() {}, end() {} };
    handler(req, res, { pathname: '/api/workspaces/add' }, true, baseDeps({ MAX_POST_BODY: 4 }));
    req.emit('data', 'xxxxxxxxxx');
    assert.equal(req._destroyed, true);
  });
});

describe('workspacesLaunch — 广播时 client.write 抛错被各 catch {} 吞掉 (72/78/82/86)', () => {
  let prevMultitab;
  before(() => { prevMultitab = process.env.CCV_ELECTRON_MULTITAB; delete process.env.CCV_ELECTRON_MULTITAB; });
  after(() => {
    if (prevMultitab === undefined) delete process.env.CCV_ELECTRON_MULTITAB; else process.env.CCV_ELECTRON_MULTITAB = prevMultitab;
  });

  it('每个 SSE 阶段(workspace_started/load_start/load_end)的 write 都抛错，handler 仍返回 200', async () => {
    // wire-v2: a fresh workspace launch reload streams getLiveLogSource() — an
    // empty stream (no v2 session yet), so only the workspace_started /
    // load_start / load_end write catches are reachable here.
    const seededWs = join(wsRoot, 'seeded-throw');
    mkdirSync(seededWs, { recursive: true });

    // 所有 write 都抛错 → 命中全部可达 catch {}
    const throwingClient = { write() { throw new Error('client-down'); } };
    const deps = baseDeps({ clients: [throwingClient] });

    const handler = routeFor('POST', '/api/workspaces/launch');
    const { status, data } = await new Promise((resolve) => {
      const req = new EventEmitter();
      let status = 0;
      const res = { writeHead(c) { status = c; }, end(b) { resolve({ status, data: JSON.parse(b || '{}') }); } };
      handler(req, res, { pathname: '/api/workspaces/launch' }, true, deps);
      req.emit('data', JSON.stringify({ path: seededWs }));
      req.emit('end');
    });
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });
});

after(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  rmSync(wsRoot, { recursive: true, force: true });
});

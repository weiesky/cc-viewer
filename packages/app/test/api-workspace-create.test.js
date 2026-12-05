// Handler-tier tests for POST /api/workspaces/create (routes/workspace-create.js).
//
// Covers the auth gate, the projectName validation arms, base/target validation, idempotent
// create+reuse, and spawn-once (fake PTY injected via _setPtyImportForTests so no real child
// process is spawned). Mirrors test/api-workspaces.test.js: env is set BEFORE importing the
// route, req is an EventEmitter emitting data/end, res captures writeHead/end, deps is an
// injected bag.
//
// CCV_WORKSPACES_ROOT points at a temp base set before import. CCV_PROXY_PORT is set and a
// fake node-pty is injected so the create→spawn path is observable (otherwise the PTY branch
// is skipped and "no duplicate spawn" cannot be asserted). Each spawn case uses its OWN name
// so a prior case's still-live fake PTY is not re-used/killed by the next same-cwd create.

import './_shims/register.mjs';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-api-wscreate-'));
const baseDir = join(tmpDir, 'ws-base');
mkdirSync(baseDir, { recursive: true });
// LOG_DIR / CLAUDE_CONFIG_DIR must be siblings of baseDir, NOT ancestors of it: the base
// validation refuses any base that overlaps a protected root (LOG_DIR, Claude config, backup
// root), and `getBackupRoot()` is dirname(LOG_DIR)/cc-viewer-config-backups. Keeping them as
// separate tmpDir children avoids a spurious invalid_base rejection.
process.env.CCV_LOG_DIR = join(tmpDir, 'log');
process.env.CLAUDE_CONFIG_DIR = join(tmpDir, 'cfg');
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';
process.env.CCV_WORKSPACES_ROOT = baseDir;
delete process.env.CCV_ELECTRON_MULTITAB;
delete process.env.CCV_CLAUDE_CONTINUE;
// Snapshot CCV_PROJECT_DIR so after() can restore it: the create route sets it on every
// successful create, and we must not leak the test's workspace path past this file.
const _prevProjectDir = process.env.CCV_PROJECT_DIR;
delete process.env.CCV_PROJECT_DIR;

const { workspaceCreateRoutes } = await import('../server/routes/workspace-create.js');
const ptyMgr = await import('../server/pty-manager.js');
const { _resetWorkspacesBaseForTests } = await import('../server/lib/workspace-create.js');

function routeFor(method, path) {
  const r = workspaceCreateRoutes.find((x) => x.method === method && x.path === path);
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
    isSdkMode: false,
    clients,
    statsWorker: { running: true },
    startStatsWorker: () => {},
    startStreamingStatusTimer: () => {},
    startLogWatch: () => {},
    stopLogWatch: () => {},
    workspaceClaudeArgs: [],
    workspaceClaudePath: null,
    workspaceIsNpmVersion: false,
    actualPort: 0,
    protocol: 'http',
    INTERNAL_TOKEN: 't',
    wireV3: false,
    launchCallback: () => {},
    setWorkspaceLaunched: () => {},
    ...overrides,
  };
}

function createCall(body, deps, headers = {}) {
  return new Promise((resolve) => {
    const handler = routeFor('POST', '/api/workspaces/create');
    const req = new EventEmitter();
    req.headers = headers;
    let status = 0;
    const res = { writeHead(c) { status = c; }, end(b) { resolve({ status, data: JSON.parse(b || '{}') }); } };
    handler(req, res, { pathname: '/api/workspaces/create' }, true, deps);
    req.emit('data', typeof body === 'string' ? body : JSON.stringify(body));
    req.emit('end');
  });
}

describe('POST /api/workspaces/create', () => {
  before(() => {
    _resetWorkspacesBaseForTests();
  });
  after(() => {
    // Restore the pre-test CCV_PROJECT_DIR (the create route overwrote it during the run).
    if (_prevProjectDir === undefined) delete process.env.CCV_PROJECT_DIR;
    else process.env.CCV_PROJECT_DIR = _prevProjectDir;
    rmSync(tmpDir, { recursive: true, force: true });
  });

  // ── auth gate ──────────────────────────────────────────────────────────────
  it('rejects a non-admin remote caller with 403', async () => {
    const handler = routeFor('POST', '/api/workspaces/create');
    const req = new EventEmitter(); req.headers = {};
    const r = await new Promise((resolve) => {
      const res = { writeHead(c) { this.status = c; }, end(b) { resolve({ status: this.status, data: JSON.parse(b || '{}') }); } };
      handler(req, res, { pathname: '/api/workspaces/create' }, false, baseDeps()); // isLocal=false, no admin
      req.emit('data', JSON.stringify({ projectName: 'proj' })); req.emit('end');
    });
    assert.equal(r.status, 403);
    assert.equal(r.data.error, 'forbidden');
  });
  it('rejects a cross-site browser Origin with 403', async () => {
    const r = await createCall({ projectName: 'proj' }, baseDeps(), { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' });
    assert.equal(r.status, 403);
    assert.equal(r.data.error, 'forbidden');
  });

  // ── name validation ────────────────────────────────────────────────────────
  it('400 invalid_name for traversal / separator / leading dot', async () => {
    for (const bad of ['a/b', '..', '.ssh', 'a.']) {
      const r = await createCall({ projectName: bad }, baseDeps());
      assert.equal(r.status, 400, `${bad} 应 400`);
      assert.equal(r.data.error, 'invalid_name', `${bad} 应 invalid_name`);
    }
  });
  it('400 invalid_name for non-string projectName', async () => {
    const r = await createCall({ projectName: ['proj'] }, baseDeps());
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'invalid_name');
  });
  it('400 invalid_json for malformed body', async () => {
    const r = await createCall('{ not json', baseDeps());
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'invalid_json');
  });

  // ── create + idempotent reuse (no PTY, proxy port unset) ──────────────────
  it('creates a folder + workspace and reports created:true', async () => {
    const r = await createCall({ projectName: 'happy-proj' }, baseDeps());
    assert.equal(r.status, 200, `实得: ${JSON.stringify(r.data)}`);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.created, true);
    assert.equal(r.data.reused, false);
    assert.equal(r.data.projectName, 'happy-proj');
    assert.ok(existsSync(join(baseDir, 'happy-proj')), '目录应已被创建');
    // CCV_PROJECT_DIR should now point at the canonical real path.
    assert.equal(process.env.CCV_PROJECT_DIR, r.data.path);
  });
  it('repeated create reuses (created:false, reused:true), not a duplicate', async () => {
    const name = 'idem-proj';
    const first = await createCall({ projectName: name }, baseDeps());
    assert.equal(first.status, 200);
    assert.equal(first.data.created, true);
    const second = await createCall({ projectName: name }, baseDeps());
    assert.equal(second.status, 200);
    assert.equal(second.data.created, false, '已存在目录不应重复 created');
    assert.equal(second.data.reused, true, '已存在 workspace 应 reused');
  });
  it('409 not_a_directory when the name is an existing file', async () => {
    writeFileSync(join(baseDir, 'a-file'), 'x');
    const r = await createCall({ projectName: 'a-file' }, baseDeps());
    assert.equal(r.status, 409);
    assert.equal(r.data.error, 'not_a_directory');
  });

  // ── spawn-once under concurrent creates (fake PTY, CCV_PROXY_PORT set) ────
  describe('spawn-once with fake PTY', () => {
    let prevProxy;
    let spawnCount;
    before(() => {
      prevProxy = process.env.CCV_PROXY_PORT;
      process.env.CCV_PROXY_PORT = '54321';
      spawnCount = 0;
      ptyMgr._setPtyImportForTests(() => ({
        spawn: () => {
          spawnCount++;
          return { onData() {}, onExit() {}, kill() {}, resize() {}, write() {}, pid: 12345 };
        },
      }));
    });
    after(() => {
      ptyMgr._setPtyImportForTests(null);
      if (prevProxy === undefined) delete process.env.CCV_PROXY_PORT; else process.env.CCV_PROXY_PORT = prevProxy;
      ptyMgr.killPty();
    });

    // The fake node-pty seam (_setPtyImportForTests) only stubs the pty.spawn call — it does
    // NOT stub claudePath resolution. With workspaceClaudePath:null, _spawnClaudeImpl falls
    // back to resolveNativePath(), which returns null on a host with no claude binary (e.g.
    // the Linux CI container) and throws "claude not found" → the route maps it to 500
    // 'internal'. Point workspaceClaudePath at a file that exists on every machine
    // (process.execPath) so resolution succeeds and only pty.spawn stays faked.
    const spawnDeps = (overrides = {}) => baseDeps({ workspaceClaudePath: process.execPath, ...overrides });

    it('two concurrent creates of one name spawn the child only once', async () => {
      const name = 'concurrent-proj';
      spawnCount = 0;
      const [a, b] = await Promise.all([
        createCall({ projectName: name }, spawnDeps()),
        createCall({ projectName: name }, spawnDeps()),
      ]);
      assert.equal(a.status, 200, `A 实得: ${JSON.stringify(a.data)}`);
      assert.equal(b.status, 200, `B 实得: ${JSON.stringify(b.data)}`);
      // One of them created (created:true), the other reused — and the child was spawned
      // exactly once (ensurePtyForCwd attaches on the second), never a duplicate process.
      const createdCount = (a.data.created ? 1 : 0) + (b.data.created ? 1 : 0);
      assert.equal(createdCount, 1, '恰好一个 created:true');
      assert.ok(spawnCount <= 1, `child 最多 spawn 一次,实得 ${spawnCount}`);
      // The reused caller must NOT have spawned a second process.
      assert.equal(spawnCount, 1, `child 应恰好 spawn 一次,实得 ${spawnCount}`);
    });

    // attached semantics: a repeated create on a cwd whose claude is still live must
    // RE-ATTACH (attached:true) and not spawn a duplicate process.
    it('a second create of the same cwd re-attaches (attached:true) and does not respawn', async () => {
      const name = 'attach-proj';
      spawnCount = 0;
      const first = await createCall({ projectName: name }, spawnDeps());
      assert.equal(first.status, 200, `首次 create: ${JSON.stringify(first.data)}`);
      // First create spawns the child — it is a fresh spawn, not an attach.
      assert.equal(first.data.attached, false, '首次 create 应为 fresh spawn(attached:false)');
      assert.equal(spawnCount, 1, '首次 create spawn 一次');

      // Second create on the SAME cwd: ensurePtyForCwd finds the live record → attach.
      const second = await createCall({ projectName: name }, spawnDeps());
      assert.equal(second.status, 200, `重复 create: ${JSON.stringify(second.data)}`);
      assert.equal(second.data.attached, true, `重复 create 应 re-attach,实得 ${JSON.stringify(second.data)}`);
      assert.equal(spawnCount, 1, `re-attach 不应再 spawn,实得 ${spawnCount}`);
    });

    // forceNew semantics: opts OUT of re-attach — a brand-new instance is spawned on the
    // same cwd (attached:false), so a second process IS minted.
    it('forceNew:true spawns a fresh instance (attached:false) on the same cwd', async () => {
      const name = 'forcenew-proj';
      spawnCount = 0;
      const first = await createCall({ projectName: name }, spawnDeps());
      assert.equal(first.status, 200);
      assert.equal(first.data.attached, false);
      assert.equal(spawnCount, 1, '首次 spawn 一次');

      const second = await createCall({ projectName: name, forceNew: true }, spawnDeps());
      assert.equal(second.status, 200, `forceNew create: ${JSON.stringify(second.data)}`);
      assert.equal(second.data.attached, false, `forceNew 必须 attached:false(新实例),实得 ${JSON.stringify(second.data)}`);
      assert.equal(spawnCount, 2, `forceNew 应再 spawn 一个新实例,实得 ${spawnCount}`);
      // A forceNew spawn pins the new instance key for the client.
      assert.ok(second.data.instanceKey, 'forceNew 应返回新实例的 instanceKey');
    });
  });

  // ── MAX_WORKSPACES cap (registry-level, surfaced as 409 on the create route) ──
  describe('MAX_WORKSPACES cap', () => {
    it('returns 409 workspace_limit when the registry is full, but re-registering an existing path still succeeds', async () => {
      // Seed the registry with MAX_WORKSPACES live entries under the base (each a real dir so
      // the same-name prune keeps them), then a NEW name must be refused with 409 while an
      // EXISTING one still succeeds (the early-return reuse path bypasses the cap).
      const { MAX_WORKSPACES, registerWorkspace } = await import('../server/workspace-registry.js');
      const { writeJsonAtomic } = await import('../server/lib/json-store.js');
      const logDir = process.env.CCV_LOG_DIR;
      const wsFile = join(logDir, 'workspaces.json');
      mkdirSync(logDir, { recursive: true });
      const entries = [];
      for (let i = 0; i < MAX_WORKSPACES; i++) {
        const dir = join(baseDir, `cap-proj-${i}`);
        mkdirSync(dir, { recursive: true });
        // Use the canonical realpath — the create route passes realpathSync(target) to
        // registerWorkspace, so a spelled /var vs /private/var mismatch would make the
        // existing-path lookup miss (and the cap reject a re-registration). Mirror the route.
        entries.push({ id: `cap${i}`, path: realpathSync(dir), projectName: `cap-proj-${i}`, lastUsed: new Date().toISOString(), createdAt: new Date().toISOString() });
      }
      writeJsonAtomic(wsFile, { workspaces: entries }, { mode: false });
      try {
        // New name at cap → 409 workspace_limit.
        const over = await createCall({ projectName: 'one-too-many' }, baseDeps());
        assert.equal(over.status, 409, `超上限应 409,实得: ${JSON.stringify(over.data)}`);
        assert.equal(over.data.error, 'workspace_limit');
        // Existing path at cap → still 200 (early-return reuse must not be capped).
        const existing = await createCall({ projectName: 'cap-proj-0' }, baseDeps());
        assert.equal(existing.status, 200, `已存在路径不应被上限拦截,实得: ${JSON.stringify(existing.data)}`);
        assert.equal(existing.data.ok, true);
        // Registry-level: registering a NEW path throws the typed error.
        await assert.rejects(
          registerWorkspace(join(baseDir, 'cap-new-direct')),
          (err) => err && err.code === 'workspace_limit',
          'registerWorkspace 应抛 workspace_limit',
        );
      } finally {
        writeJsonAtomic(wsFile, { workspaces: [] }, { mode: false });
      }
    });
  });

});

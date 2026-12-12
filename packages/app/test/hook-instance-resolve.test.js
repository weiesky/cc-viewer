/**
 * Plan C (2026-12): `_resolveScopeForHookPayload` accepts the hook's self-reported
 * instanceKey — but ONLY after validating it against a live PTY record whose cwd
 * matches the payload. This is the runtime complement to
 * pty-session-resolve.test.js's source-contract anchors.
 *
 * Why validate: the env var `CCVIEWER_INSTANCE_KEY` is process-inherited, so a
 * nested/teammate claude in a different cwd can carry the PARENT's key, and a
 * stale key can outlive its record. A shape regex alone would let those fabricate
 * a bogus `project\0instance` bucket. The validator (_validatedHookInstance)
 * returns the key only when a live record with that key exists AND its cwd equals
 * the payload's cwd; otherwise the resolver falls back to resolveInstanceForCwd
 * (or project-level), exactly like the pre-Plan-C behavior.
 *
 * Fake PTYs are injected via _setPtyImportForTests (the house fixture pattern
 * from live-processes-busy.test.js); no real process is spawned. The resolver's
 * pty-manager namespace is warmed via the warmScopeResolverForTests seam — it
 * imports the SAME module instance, so the fake records are visible to it.
 */
import { describe, it, beforeEach, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

process.env.NODE_ENV = 'test';
delete process.env.CCV_BASE_URL;
const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-hook-inst-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_SDK_MODE = '0';
delete process.env.CCV_PROJECT_DIR;

const server = await import('../server/server.js');
const T = server.__testing;
const ptyMgr = await import('../server/pty-manager.js');
const interceptor = await import('../server/interceptor.js');
const { projectKeyForCwd } = await import('../server/lib/system-prompt-snapshots.js');

after(() => { try { rmSync(tmpDir, { recursive: true, force: true }); } catch {} });

function makeFakePty(pid) {
  const p = {
    pid,
    killed: false,
    onData() {}, onExit() {}, resize() {}, write() {},
    kill() { p.killed = true; },
  };
  return p;
}
const fakes = [];
function fakePtyImport() {
  return {
    spawn: () => {
      const p = makeFakePty(60000 + fakes.length);
      fakes.push(p);
      return p;
    },
  };
}

const dirTwin = join(tmpDir, 'twinProj');
mkdirSync(dirTwin, { recursive: true });
const proj = projectKeyForCwd(dirTwin);

beforeEach(async () => {
  ptyMgr._resetForTests();
  ptyMgr._setPtyImportForTests(fakePtyImport);
  fakes.length = 0;
  // Two same-cwd twins: resolveInstanceForCwd returns null (ambiguous) — exactly
  // the blind spot the hook's instanceKey must fill.
  await ptyMgr.spawnClaude(9999, dirTwin, [], 'claude');
  await ptyMgr.spawnClaude(9999, dirTwin, [], 'claude');
  await T.warmScopeResolverForTests();
});

afterEach(() => {
  ptyMgr._resetForTests();
  ptyMgr._setPtyImportForTests(null);
});

function liveKeys() {
  return ptyMgr.listLivePtys().map((r) => r.instanceKey);
}

describe('Plan C — hook instanceKey fills the same-cwd twin blind spot (runtime)', () => {
  it('a valid live-matched instanceKey resolves to that exact instance (twins stay split)', () => {
    const [keyA] = liveKeys();
    // Precondition: the fallback genuinely cannot pick a twin — prove the hook
    // key (not resolveInstanceForCwd) is what supplied the instance below.
    assert.equal(ptyMgr.resolveInstanceForCwd(dirTwin), null, 'two twins → resolveInstanceForCwd is ambiguous');
    const sc = T.resolveScopeForHookPayload({ cwd: dirTwin, instanceKey: keyA });
    assert.equal(sc.project, proj);
    assert.equal(sc.instance, keyA, 'validated live key wins over resolveInstanceForCwd(null)');
  });

  it('a key with no live record falls back to project-level (stale env guard)', () => {
    const sc = T.resolveScopeForHookPayload({ cwd: dirTwin, instanceKey: 'ccv-deadbeef000000000000000000000000000000' });
    assert.equal(sc.project, proj);
    assert.equal(sc.instance, null, 'no live record → fallback, no fabricated bucket');
  });

  it('a key whose cwd does NOT match the payload falls back (inherited/foreign env guard)', async () => {
    // Spawn a third PTY in a DIFFERENT cwd; its key must not steer the twin's scope.
    const dirOther = join(tmpDir, 'otherProj');
    mkdirSync(dirOther, { recursive: true });
    await ptyMgr.spawnClaude(9999, dirOther, [], 'claude');
    const otherKey = ptyMgr.listLivePtys().find((r) => r.cwd === dirOther).instanceKey;
    const sc = T.resolveScopeForHookPayload({ cwd: dirTwin, instanceKey: otherKey });
    assert.equal(sc.project, proj);
    assert.equal(sc.instance, null, 'foreign-cwd key rejected — cwd ownership required');
  });

  it('a malformed instanceKey falls back (shape guard)', () => {
    const sc = T.resolveScopeForHookPayload({ cwd: dirTwin, instanceKey: 'not-a-key' });
    assert.equal(sc.project, proj);
    assert.equal(sc.instance, null);
  });

  it('missing instanceKey keeps the legacy project-level fallback for twins', () => {
    const sc = T.resolveScopeForHookPayload({ cwd: dirTwin });
    assert.equal(sc.project, proj);
    assert.equal(sc.instance, null, 'two twins → project-level (legacy behavior unchanged)');
  });
});

describe('case① — cross-dir same-basename cwd distinction (resolver)', () => {
  it('a hook payload from a FOREIGN same-basename cwd keys to project\0instance (no bound fold)', async () => {
    // Bound workspace at boundTwin/work; foreign at foreignTwin/work — same
    // basename "work", different parent. The hook's cwd (foreign dir) differs
    // from the bound cwd, so case① must NOT fold it to ''.
    const dirBound = join(tmpDir, 'boundWork', 'work');
    const dirForeign = join(tmpDir, 'foreignWork', 'work');
    mkdirSync(dirBound, { recursive: true });
    mkdirSync(dirForeign, { recursive: true });
    const projName = projectKeyForCwd(dirBound); // === projectKeyForCwd(dirForeign) === 'work'
    const prevProjDir = process.env.CCV_PROJECT_DIR;
    ptyMgr._resetForTests();
    ptyMgr._setPtyImportForTests(fakePtyImport);
    interceptor.initForWorkspace(dirBound, { forceNew: true });
    process.env.CCV_PROJECT_DIR = dirBound;
    await ptyMgr.spawnClaude(9999, dirForeign, [], 'claude');
    const foreignKey = ptyMgr.listLivePtys().find((r) => r.cwd === dirForeign).instanceKey;
    try {
      // cwd branch: foreign cwd ≠ bound cwd → foreign, instance kept.
      const sc = T.resolveScopeForHookPayload({ cwd: dirForeign, instanceKey: foreignKey });
      assert.equal(sc.project, projName);
      assert.equal(sc.instance, foreignKey, 'foreign same-basename hook keeps its instance (separable)');
      // A bound MAIN hook (cwd == bound cwd) still folds to ''.
      const scBound = T.resolveScopeForHookPayload({ cwd: dirBound });
      assert.deepEqual(scBound, { project: '', instance: null }, 'bound MAIN hook still folds to the sentinel');
    } finally {
      interceptor.resetWorkspace();
      if (prevProjDir === undefined) delete process.env.CCV_PROJECT_DIR;
      else process.env.CCV_PROJECT_DIR = prevProjDir;
    }
  });

  it('the sid branch: a foreign same-basename session-owning record keeps its instance', async () => {
    const dirBound = join(tmpDir, 'boundWork2', 'work');
    const dirForeign = join(tmpDir, 'foreignWork2', 'work');
    mkdirSync(dirBound, { recursive: true });
    mkdirSync(dirForeign, { recursive: true });
    const projName = projectKeyForCwd(dirBound);
    const prevProjDir = process.env.CCV_PROJECT_DIR;
    ptyMgr._resetForTests();
    ptyMgr._setPtyImportForTests(fakePtyImport);
    interceptor.initForWorkspace(dirBound, { forceNew: true });
    process.env.CCV_PROJECT_DIR = dirBound;
    await ptyMgr.spawnClaude(9999, dirForeign, [], 'claude');
    const foreignKey = ptyMgr.listLivePtys().find((r) => r.cwd === dirForeign).instanceKey;
    // Pin the foreign session's sid to its PTY record so resolvePtyForSession resolves it.
    ptyMgr.setPtySessionIdForInstance(foreignKey, 'sess-foreign');
    try {
      const sc = T.resolveScopeForHookPayload({ sessionId: 'sess-foreign' });
      assert.equal(sc.project, projName);
      assert.equal(sc.instance, foreignKey, 'sid branch: foreign record cwd differs from bound cwd → keeps instance');
    } finally {
      interceptor.resetWorkspace();
      if (prevProjDir === undefined) delete process.env.CCV_PROJECT_DIR;
      else process.env.CCV_PROJECT_DIR = prevProjDir;
    }
  });
});

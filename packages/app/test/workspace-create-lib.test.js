// Unit tests for server/lib/workspace-create.js — the P0 validation chokepoint for
// POST /api/workspaces/create. Covers the projectName charset, the workspace base
// resolution/validation, and target containment + sensitive-prefix checks.
//
// Isolation: CCV_WORKSPACES_ROOT / CCV_LOG_DIR / CLAUDE_CONFIG_DIR point at temp dirs set
// BEFORE importing the helper. SENSITIVE_PATH_PREFIXES (file-access-policy.js) is computed
// from homedir() at that module's load, so the "sensitive prefix" arm sets HOME to a temp
// dir and builds ~/.ssh there to exercise the inside/ancestor refusal against a real path.

import { describe, it, before, after } from 'node:test';
import { describeCli } from './_helpers/cli-tier.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, symlinkSync, existsSync, statSync, realpathSync } from 'node:fs';
import { resolve, join, parse, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

const base = mkdtempSync(join(tmpdir(), 'ccv-wsc-base-'));
const home = mkdtempSync(join(tmpdir(), 'ccv-wsc-home-'));
const logDir = mkdtempSync(join(tmpdir(), 'ccv-wsc-log-'));

// Set env BEFORE importing the helper so module-load computations (SENSITIVE_PATH_PREFIXES,
// LOG_DIR, homedir-based config dir) see the temp HOME.
process.env.HOME = home;
process.env.CCV_WORKSPACES_ROOT = base;
process.env.CCV_LOG_DIR = logDir;
process.env.CLAUDE_CONFIG_DIR = join(home, '.claude');
delete process.env.CCV_ELECTRON_MULTITAB;

const {
  validateProjectName, resolveWorkspacesBase, prepareWorkspaceTarget, prepareExistingWorkspaceDir, ERR,
  validateWorkspacesBaseCandidate, WORKSPACES_ROOT_PREF_KEY,
  _resetWorkspacesBaseForTests, _resetWorkspacesBaseMemo,
} = await import('../server/lib/workspace-create.js');
const { getPrefsFile } = await import('../server/lib/prefs-store.js');

describeCli('workspace-create lib: validation', () => {
  before(() => {
    _resetWorkspacesBaseForTests();
  });
  after(() => {
    rmSync(base, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(logDir, { recursive: true, force: true });
  });

  // ── validateProjectName ────────────────────────────────────────────────────
  it('accepts a simple name', () => {
    assert.deepEqual(validateProjectName('proj1'), { ok: true, name: 'proj1' });
  });
  it('accepts interior dots and dashes/underscores', () => {
    assert.equal(validateProjectName('my-app_v2.3').ok, true);
  });
  it('rejects non-string input', () => {
    assert.equal(validateProjectName(['proj']).ok, false);
    assert.equal(validateProjectName(42).ok, false);
    assert.equal(validateProjectName(null).ok, false);
  });
  it('rejects empty / too-long', () => {
    assert.equal(validateProjectName('').ok, false);
    assert.equal(validateProjectName('a'.repeat(65)).ok, false);
  });
  it('rejects separators and traversal', () => {
    for (const bad of ['a/b', 'a\\b', '..', '.', 'a/../b', 'a\x00b']) {
      assert.equal(validateProjectName(bad).ok, false, `应拒绝 ${JSON.stringify(bad)}`);
    }
  });
  it('rejects leading dot (dotdirs like .ssh)', () => {
    assert.equal(validateProjectName('.ssh').ok, false);
    assert.equal(validateProjectName('.config').ok, false);
  });
  it('rejects all-dots degenerate and trailing dot/space', () => {
    assert.equal(validateProjectName('...').ok, false);
    assert.equal(validateProjectName('a.').ok, false);
    assert.equal(validateProjectName('a ').ok, false);
  });
  it('rejects tilde and unicode lookalikes', () => {
    assert.equal(validateProjectName('~').ok, false);
    assert.equal(validateProjectName('a․b').ok, false); // U+2024 one-dot leader
    assert.equal(validateProjectName('ａb').ok, false); // fullwidth
  });
  it('rejects reserved control chars', () => {
    assert.equal(validateProjectName('a\tb').ok, false);
  });

  // ── resolveWorkspacesBase ─────────────────────────────────────────────────
  it('resolves + validates the explicit base', () => {
    const r = resolveWorkspacesBase();
    assert.equal(r.ok, true, `实得: ${JSON.stringify(r)}`);
    assert.equal(typeof r.base, 'string');
  });
  it('base is memoized (second call returns same result)', () => {
    const a = resolveWorkspacesBase();
    const b = resolveWorkspacesBase();
    assert.equal(a.base, b.base);
  });
  it('default base is created (~/cc-viewer-workspaces) when env is unset', () => {
    delete process.env.CCV_WORKSPACES_ROOT;
    process.env.HOME = home;
    _resetWorkspacesBaseForTests();
    try {
      const r = resolveWorkspacesBase();
      assert.equal(r.ok, true, `默认 base 应可创建,实得: ${JSON.stringify(r)}`);
      assert.ok(r.base.endsWith('cc-viewer-workspaces'), `默认 base 应为 ~/cc-viewer-workspaces,实得 ${r.base}`);
      const st = statSync(join(home, 'cc-viewer-workspaces'));
      assert.equal(st.mode & 0o077, 0, `默认 base 应为 0700(group/world 无权限),实得 ${st.mode.toString(8)}`);
    } finally {
      process.env.CCV_WORKSPACES_ROOT = base;
      _resetWorkspacesBaseForTests();
    }
  });
  it('explicit-but-missing override is NOT auto-created (invalid_base)', () => {
    const missing = join(tmpdir(), `ccv-wsc-missing-${process.pid}`);
    process.env.CCV_WORKSPACES_ROOT = missing;
    _resetWorkspacesBaseForTests();
    try {
      const r = resolveWorkspacesBase();
      assert.equal(r.ok, false, '显式但不存在的 override 不应被自动创建');
      assert.equal(r.code, ERR.INVALID_BASE);
    } finally {
      process.env.CCV_WORKSPACES_ROOT = base;
      _resetWorkspacesBaseForTests();
    }
  });
  it('failure is NOT memoized: a fixed base resolves on the next call', () => {
    const dir = join(tmpdir(), `ccv-wsc-flaky-${process.pid}`);
    process.env.CCV_WORKSPACES_ROOT = dir;
    _resetWorkspacesBaseForTests();
    try {
      const bad = resolveWorkspacesBase();
      assert.equal(bad.ok, false, '不存在的 override 应 invalid_base');
      // Fix the base (create it); the next call must recover — a failed resolution must not
      // be cached permanently (only successes are memoized).
      mkdirSync(dir, { recursive: true });
      const good = resolveWorkspacesBase();
      assert.equal(good.ok, true, `失败不应被缓存,修正后应可 resolve,实得: ${JSON.stringify(good)}`);
    } finally {
      process.env.CCV_WORKSPACES_ROOT = base;
      _resetWorkspacesBaseForTests();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ── prepareWorkspaceTarget ────────────────────────────────────────────────
  it('creates a missing folder and reports created:true', () => {
    const r = prepareWorkspaceTarget({ base: resolveWorkspacesBase().base, name: 'fresh-proj' });
    assert.equal(r.ok, true, `实得: ${JSON.stringify(r)}`);
    assert.equal(r.created, true);
    assert.ok(statSync(r.real).isDirectory(), '目录应已被创建');
  });
  it('reuses an existing folder with created:false', () => {
    const baseDir = resolveWorkspacesBase().base;
    prepareWorkspaceTarget({ base: baseDir, name: 'reuse-proj' });
    const r = prepareWorkspaceTarget({ base: baseDir, name: 'reuse-proj' });
    assert.equal(r.ok, true);
    assert.equal(r.created, false, '已存在目录应 reused 而非重复创建');
  });
  it('rejects an existing non-directory', () => {
    const baseDir = resolveWorkspacesBase().base;
    writeFileSync(join(baseDir, 'a-file'), 'x');
    const r = prepareWorkspaceTarget({ base: baseDir, name: 'a-file' });
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.NOT_A_DIRECTORY);
  });
  it('rejects a symlink target', { skip: process.platform === 'win32' }, () => {
    const baseDir = resolveWorkspacesBase().base;
    const realSub = join(baseDir, 'real-sub');
    mkdirSync(realSub);
    symlinkSync(realSub, join(baseDir, 'link-sub'));
    const r = prepareWorkspaceTarget({ base: baseDir, name: 'link-sub' });
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.SENSITIVE_REJECTED);
  });
  it('base overlapping a sensitive prefix (ancestor of ~/.ssh) is refused', { skip: process.platform === 'win32' }, () => {
    // ~/.ssh exists so SENSITIVE_PATH_PREFIXES has a real dir to match; $HOME is an ANCESTOR
    // of it, which is exactly the workspace-cwd case that would exempt secrets via the
    // project exemption — so the base check must refuse it (inside/ancestor both directions).
    mkdirSync(join(home, '.ssh'), { recursive: true });
    process.env.CCV_WORKSPACES_ROOT = home;
    _resetWorkspacesBaseForTests();
    const r = resolveWorkspacesBase();
    assert.equal(r.ok, false, `HOME(是 ~/.ssh 祖先)不应被接受为 base,实得: ${JSON.stringify(r)}`);
    assert.equal(r.code, ERR.INVALID_BASE);
    // Restore the base for subsequent tests.
    process.env.CCV_WORKSPACES_ROOT = base;
    _resetWorkspacesBaseForTests();
  });
});

// ── prepareExistingWorkspaceDir (the launch/add sensitive-dir guard) ─────────
// NOT CLI-gated: prepareExistingWorkspaceDir is a pure L1 fs validator (no PTY / no
// registry), so these run in the default `pnpm run test` loop. The env set at the top of
// this file (HOME → temp, LOG_DIR/CLAUDE_CONFIG_DIR → temp) is what makes the sensitive
// refusal deterministic: SENSITIVE_PATH_PREFIXES was spelled against the temp HOME at
// module load, so a real ~/.ssh exists to match.
describe('workspace-create lib: prepareExistingWorkspaceDir', () => {
  const work = mkdtempSync(join(tmpdir(), 'ccv-ped-'));
  after(() => { rmSync(work, { recursive: true, force: true }); });

  it('rejects a non-string / empty path as invalid_name', () => {
    for (const bad of [undefined, null, '', 42, ['x']]) {
      const r = prepareExistingWorkspaceDir(bad);
      assert.equal(r.ok, false, `应拒绝 ${JSON.stringify(bad)}`);
      assert.equal(r.code, ERR.INVALID_NAME);
    }
  });

  it('rejects a relative path as invalid_name', () => {
    const r = prepareExistingWorkspaceDir('some/relative/dir');
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.INVALID_NAME);
  });

  it('rejects a non-existent absolute path as not_a_directory', () => {
    const r = prepareExistingWorkspaceDir(join(work, 'no-such-dir'));
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.NOT_A_DIRECTORY);
  });

  it('rejects a regular file (not a directory) as not_a_directory', () => {
    const f = join(work, 'a-file.txt');
    writeFileSync(f, 'x');
    const r = prepareExistingWorkspaceDir(f);
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.NOT_A_DIRECTORY);
  });

  it('rejects the filesystem root as root_rejected', () => {
    const r = prepareExistingWorkspaceDir(parse(process.cwd()).root);
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.ROOT_REJECTED);
  });

  it('rejects a symlink (even to a harmless dir) as sensitive_rejected', { skip: process.platform === 'win32' }, () => {
    const target = join(work, 'real-dir');
    mkdirSync(target);
    const link = join(work, 'link-dir');
    symlinkSync(target, link);
    const r = prepareExistingWorkspaceDir(link);
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.SENSITIVE_REJECTED);
  });

  it('rejects a symlink pointing at a sensitive dir (~/.ssh)', { skip: process.platform === 'win32' }, () => {
    const ssh = join(home, '.ssh');
    mkdirSync(ssh, { recursive: true });
    const link = join(work, 'ssh-link');
    symlinkSync(ssh, link);
    const r = prepareExistingWorkspaceDir(link);
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.SENSITIVE_REJECTED);
  });

  it('rejects a sensitive prefix itself (~/.ssh) as sensitive_rejected', { skip: process.platform === 'win32' }, () => {
    const ssh = join(home, '.ssh');
    mkdirSync(ssh, { recursive: true });
    const r = prepareExistingWorkspaceDir(ssh);
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.SENSITIVE_REJECTED);
  });

  it('rejects a path inside a sensitive prefix (~/.ssh/inner) as sensitive_rejected', { skip: process.platform === 'win32' }, () => {
    const inner = join(home, '.ssh', 'inner');
    mkdirSync(inner, { recursive: true });
    const r = prepareExistingWorkspaceDir(inner);
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.SENSITIVE_REJECTED);
  });

  it('rejects an ANCESTOR of a sensitive prefix ($HOME contains ~/.ssh) as sensitive_rejected', { skip: process.platform === 'win32' }, () => {
    // The dangerous direction: a workspace at $HOME would exempt ~/.ssh via the file-API
    // project exemption, so the ancestor check must refuse it.
    mkdirSync(join(home, '.ssh'), { recursive: true });
    const r = prepareExistingWorkspaceDir(home);
    assert.equal(r.ok, false);
    assert.equal(r.code, ERR.SENSITIVE_REJECTED);
  });

  it('rejects the LOG_DIR as sensitive_rejected', () => {
    // The CLI-gated suite's after() rmdir's the shared logDir temp; re-create it so the
    // lstat exists-check passes and the sensitive-prefix arm (not not_a_directory) fires.
    mkdirSync(logDir, { recursive: true });
    const r = prepareExistingWorkspaceDir(logDir);
    assert.equal(r.ok, false, `LOG_DIR 不应被接受,实得: ${JSON.stringify(r)}`);
    assert.equal(r.code, ERR.SENSITIVE_REJECTED);
  });

  it('ACCEPTS a normal existing temp directory and returns its canonical real path', () => {
    const good = join(work, 'normal-proj');
    mkdirSync(good);
    const r = prepareExistingWorkspaceDir(good);
    assert.equal(r.ok, true, `普通目录应通过,实得: ${JSON.stringify(r)}`);
    assert.equal(typeof r.real, 'string');
    assert.ok(statSync(r.real).isDirectory());
    // The returned path is canonical (realpath) — on macOS /var → /private/var.
    assert.equal(r.real, realpathSync(good));
  });
});

// ── workspacesRoot preference override + validateWorkspacesBaseCandidate ──────
// Pure L1 (fs + prefs file) — NOT CLI-gated. Each case clears the memo and restores the
// env var so the rest of the file keeps its explicit-base baseline.
describe('workspace-create lib: workspacesRoot pref precedence', () => {
  const prefBase = mkdtempSync(join(tmpdir(), 'ccv-wsc-prefbase-'));
  after(() => { rmSync(prefBase, { recursive: true, force: true }); });

  // Write a preferences.json at the canonical prefs path with the given workspacesRoot,
  // or clear the override by writing a file without the key.
  function writePref(value) {
    const file = getPrefsFile();
    mkdirSync(dirname(file), { recursive: true });
    const obj = value === undefined ? {} : { [WORKSPACES_ROOT_PREF_KEY]: value };
    writeFileSync(file, JSON.stringify(obj));
  }
  function clearPref() {
    try { rmSync(getPrefsFile(), { force: true }); } catch {}
  }

  it('pref override is used when the env var is UNSET (env > pref > default)', () => {
    delete process.env.CCV_WORKSPACES_ROOT;
    _resetWorkspacesBaseMemo();
    writePref(prefBase);
    try {
      const r = resolveWorkspacesBase();
      assert.equal(r.ok, true, `pref override 应生效,实得: ${JSON.stringify(r)}`);
      assert.equal(r.base, realpathSync(prefBase), 'pref override 应作为 base');
    } finally {
      clearPref();
      process.env.CCV_WORKSPACES_ROOT = base;
      _resetWorkspacesBaseMemo();
    }
  });

  it('env var WINS over the stored pref (deterministic override)', () => {
    // Use a dedicated existing dir for the env value: the shared `base` temp dir is
    // removed by the CLI-gated suite's after() before this plain describe runs, so an
    // env pointing at it would fail as missing — not the precedence being tested.
    const envBase = mkdtempSync(join(tmpdir(), 'ccv-wsc-envbase-'));
    process.env.CCV_WORKSPACES_ROOT = envBase;
    _resetWorkspacesBaseMemo();
    writePref(prefBase);
    try {
      const r = resolveWorkspacesBase();
      assert.equal(r.ok, true, `env override 应生效,实得: ${JSON.stringify(r)}`);
      assert.equal(r.base, realpathSync(envBase), 'env 应优先于 pref');
      assert.notEqual(r.base, realpathSync(prefBase));
    } finally {
      clearPref();
      rmSync(envBase, { recursive: true, force: true });
      process.env.CCV_WORKSPACES_ROOT = base;
      _resetWorkspacesBaseMemo();
    }
  });

  it('a stale/missing pref path is invalid_base (no silent fallback to default)', () => {
    delete process.env.CCV_WORKSPACES_ROOT;
    _resetWorkspacesBaseMemo();
    writePref(join(tmpdir(), `ccv-wsc-prefgone-${process.pid}`));
    try {
      const r = resolveWorkspacesBase();
      assert.equal(r.ok, false, '失效的 pref 路径应 invalid_base,不应悄悄回落默认');
      assert.equal(r.code, ERR.INVALID_BASE);
    } finally {
      clearPref();
      process.env.CCV_WORKSPACES_ROOT = base;
      _resetWorkspacesBaseMemo();
    }
  });

  it('a `~`/relative pref value is invalid_base', () => {
    delete process.env.CCV_WORKSPACES_ROOT;
    _resetWorkspacesBaseMemo();
    try {
      for (const bad of ['~/somewhere', 'some/relative']) {
        writePref(bad);
        _resetWorkspacesBaseMemo();
        const r = resolveWorkspacesBase();
        assert.equal(r.ok, false, `应拒绝 ${bad}`);
        assert.equal(r.code, ERR.INVALID_BASE);
      }
    } finally {
      clearPref();
      process.env.CCV_WORKSPACES_ROOT = base;
      _resetWorkspacesBaseMemo();
    }
  });

  it('validateWorkspacesBaseCandidate: accepts a normal dir, rejects root + sensitive overlap', () => {
    assert.equal(validateWorkspacesBaseCandidate(realpathSync(prefBase)).ok, true, '普通目录应通过');
    const fsRoot = parse(prefBase).root;
    assert.equal(validateWorkspacesBaseCandidate(fsRoot).ok, false, '文件系统根应被拒绝');
    // logDir 是受保护路径之一(已存在,驱动 inside/ancestor 判定)。
    mkdirSync(logDir, { recursive: true });
    const hit = validateWorkspacesBaseCandidate(realpathSync(logDir));
    assert.equal(hit.ok, false, 'LOG_DIR 应被拒绝');
    assert.equal(hit.code, ERR.INVALID_BASE);
  });
});

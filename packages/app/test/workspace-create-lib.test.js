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
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, symlinkSync, existsSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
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
  validateProjectName, resolveWorkspacesBase, prepareWorkspaceTarget, ERR,
  _resetWorkspacesBaseForTests,
} = await import('../server/lib/workspace-create.js');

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

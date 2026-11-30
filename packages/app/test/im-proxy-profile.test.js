import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

// DATA SAFETY — do NOT revert to a static import.
// LOG_DIR is derived from CCV_LOG_DIR when findcc.js loads; set the env BEFORE the dynamic
// import of any project module, otherwise running this file alone (no external CCV_LOG_DIR)
// would fall back to the real ~/.claude.
const __isoDir = mkdtempSync(join(tmpdir(), 'ccv-improxy-'));
process.env.CCV_LOG_DIR = __isoDir;
process.env.CLAUDE_CONFIG_DIR = __isoDir;

const { LOG_DIR } = await import('../findcc.js');
const { imDir } = await import('../server/lib/im/im-lock.js');
const { applyImProxyProfile } = await import('../server/lib/im/im-proxy-profile.js');
const { loadConfig, saveConfig } = await import('../server/lib/im/im-config.js');
const { _resetCredentialAccess } = await import('../server/lib/credential-access.js');

const CLI_SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'cli.js'), 'utf-8');

let n = 0;
function freshId() { return `test_proxy_${process.pid}_${n++}`; }
function wipe(id) {
  try { rmSync(imDir(id), { recursive: true, force: true }); } catch { /* noop */ }
  // Also drop the persisted config + vault so the next freshId() starts clean (adoption writes config).
  try {
    const prefs = join(LOG_DIR, 'preferences.json');
    if (existsSync(prefs)) rmSync(prefs, { force: true });
    rmSync(join(LOG_DIR, 'credentials.json'), { force: true });
    rmSync(join(LOG_DIR, 'master.key'), { force: true });
  } catch { /* noop */ }
  _resetCredentialAccess();
}
function activeFile(id) { return join(imDir(id), 'active-profile.json'); }
function markFile(id) { return join(imDir(id), '.proxy-pin-bootstrapped'); }
function readActive(id) { return JSON.parse(readFileSync(activeFile(id), 'utf-8')); }
function writeProfiles(ids) {
  writeFileSync(join(LOG_DIR, 'profile.json'), JSON.stringify({ active: 'max', profiles: [{ id: 'max', name: 'Default' }, ...ids.map((i) => ({ id: i, name: i }))] }), { mode: 0o600 });
}

describe('im-proxy-profile applyImProxyProfile', () => {
  beforeEach(() => { mkdirSync(LOG_DIR, { recursive: true }); });

  it('pins a valid profile id with default roles, atomically', () => {
    const id = freshId();
    writeProfiles(['foxcode']);
    const r = applyImProxyProfile(id, 'foxcode');
    assert.equal(r.applied, 'pinned');
    const data = readActive(id);
    assert.equal(data.activeId, 'foxcode');
    assert.deepEqual(data.roles, { subagent: 'follow', teammate: 'follow' });
    wipe(id);
  });

  it('preserves existing roles when pinning', () => {
    const id = freshId();
    mkdirSync(imDir(id), { recursive: true });
    writeFileSync(activeFile(id), JSON.stringify({ activeId: 'old', roles: { subagent: 'max', teammate: 'follow' } }));
    writeProfiles(['foxcode']);
    applyImProxyProfile(id, 'foxcode');
    const data = readActive(id);
    assert.equal(data.activeId, 'foxcode');
    assert.deepEqual(data.roles, { subagent: 'max', teammate: 'follow' }, 'roles preserved across re-pin');
    wipe(id);
  });

  it("'' with an existing workspace pin ADOPTS it into config (first-boot), leaving the file untouched", () => {
    const id = 'feishu'; // real platform id: adoption reads/writes the platform config
    wipe(id);
    mkdirSync(imDir(id), { recursive: true });
    const original = JSON.stringify({ activeId: 'foxcode', roles: { subagent: 'max', teammate: 'follow' } });
    writeFileSync(activeFile(id), original);
    const r = applyImProxyProfile(id, '');
    assert.equal(r.applied, 'adopted', 'empty config + existing workspace pin is adopted, not discarded');
    assert.equal(readFileSync(activeFile(id), 'utf-8'), original, 'workspace file untouched on adoption');
    // The adopted pin is persisted into the platform config so subsequent boots are authoritative.
    assert.equal(loadConfig(id).proxyProfileId, 'foxcode', 'workspace pin adopted into config');
    wipe(id);
  });

  it("after bootstrap, an explicit '' config pin CLEARS the override (omits activeId, not 'max')", () => {
    const id = 'feishu';
    wipe(id);
    mkdirSync(imDir(id), { recursive: true });
    writeFileSync(activeFile(id), JSON.stringify({ activeId: 'foxcode', roles: { subagent: 'max', teammate: 'follow' } }));
    applyImProxyProfile(id, ''); // first boot: adopt foxcode into config + mark bootstrapped
    assert.equal(loadConfig(id).proxyProfileId, 'foxcode', 'adopted into config');
    assert.ok(existsSync(markFile(id)), 'bootstrap marker written');
    // The user now clears the pin in the UI: config.proxyProfileId becomes ''. The workspace still
    // holds foxcode, but config is authoritative AND bootstrap already ran → clear the override.
    saveConfig(id, { ...loadConfig(id), proxyProfileId: '' });
    const r = applyImProxyProfile(id, loadConfig(id).proxyProfileId);
    assert.equal(r.applied, 'cleared', 'explicit clear after bootstrap removes the override');
    const data = readActive(id);
    assert.equal('activeId' in data, false, 'activeId omitted so the reader falls back to profile.json.active');
    assert.deepEqual(data.roles, { subagent: 'max', teammate: 'follow' }, 'roles preserved on clear');
    wipe(id);
  });

  it("'' with no existing file writes nothing (follow global)", () => {
    const id = freshId();
    const r = applyImProxyProfile(id, '');
    assert.equal(r.applied, 'noop');
    assert.equal(existsSync(activeFile(id)), false);
    wipe(id);
  });

  it("'max' pins the explicit built-in Default", () => {
    const id = freshId();
    writeProfiles(['foxcode']);
    applyImProxyProfile(id, 'max');
    assert.equal(readActive(id).activeId, 'max');
    wipe(id);
  });

  it('unknown id still writes the pin without throwing (auto-resumes if re-created)', () => {
    const id = freshId();
    writeProfiles(['foxcode']);
    const r = applyImProxyProfile(id, 'ghost');
    assert.equal(r.applied, 'pinned');
    assert.equal(readActive(id).activeId, 'ghost');
    wipe(id);
  });

  it('recovers a corrupt active-profile.json into a clean payload', () => {
    const id = freshId();
    mkdirSync(imDir(id), { recursive: true });
    writeFileSync(activeFile(id), '{ not json');
    writeProfiles(['foxcode']);
    applyImProxyProfile(id, 'foxcode');
    const data = readActive(id);
    assert.equal(data.activeId, 'foxcode');
    assert.deepEqual(data.roles, { subagent: 'follow', teammate: 'follow' });
    wipe(id);
  });

  it("'' with a corrupt workspace file repairs it (omits activeId, defaults roles)", () => {
    const id = freshId();
    mkdirSync(imDir(id), { recursive: true });
    writeFileSync(activeFile(id), '{ not json');
    const r = applyImProxyProfile(id, '');
    assert.equal(r.applied, 'cleared');
    const data = readActive(id);
    assert.equal('activeId' in data, false);
    assert.deepEqual(data.roles, { subagent: 'follow', teammate: 'follow' });
    wipe(id);
  });

  it("'' with a roles-only file (no activeId) is a noop that leaves the file untouched", () => {
    const id = freshId();
    mkdirSync(imDir(id), { recursive: true });
    const original = JSON.stringify({ roles: { subagent: 'max', teammate: 'follow' } });
    writeFileSync(activeFile(id), original);
    const r = applyImProxyProfile(id, '');
    assert.equal(r.applied, 'noop');
    assert.equal(readFileSync(activeFile(id), 'utf-8'), original, 'roles-only file left byte-identical');
    wipe(id);
  });

  it('whitespace-only pin trims to empty (treated as no config pin → first-boot adopts the workspace pin)', () => {
    const id = 'feishu';
    wipe(id);
    mkdirSync(imDir(id), { recursive: true });
    writeFileSync(activeFile(id), JSON.stringify({ activeId: 'foxcode', roles: { subagent: 'follow', teammate: 'follow' } }));
    const r = applyImProxyProfile(id, '   ');
    // Trims to '' → empty config → first boot with an existing workspace pin adopts it (not clears).
    assert.equal(r.applied, 'adopted');
    assert.equal(loadConfig(id).proxyProfileId, 'foxcode');
    wipe(id);
  });

  it('still applies the pin when profile.json is corrupt/absent (id list unknown)', () => {
    const id = freshId();
    writeFileSync(join(LOG_DIR, 'profile.json'), '{ not json');
    const r = applyImProxyProfile(id, 'foxcode');
    assert.equal(r.applied, 'pinned');
    assert.equal(readActive(id).activeId, 'foxcode');
    rmSync(join(LOG_DIR, 'profile.json'), { force: true });
    wipe(id);
  });

  it('worker boot applies the pin BEFORE importing server/proxy.js (load-bearing order)', () => {
    // interceptor.js binds the workspace from process.cwd() and reads active-profile.json at the
    // module top triggered by the proxy.js import — the write must precede that import. Scope the
    // slice to runImSdkMode's body (end at the next top-level `}` so a later runSdkMode proxy
    // import cannot confuse the ordering check).
    const fnStart = CLI_SRC.indexOf('async function runImSdkMode');
    assert.ok(fnStart >= 0, 'runImSdkMode found in cli.js');
    const nextFn = CLI_SRC.indexOf('\nasync function ', fnStart + 10);
    const body = CLI_SRC.slice(fnStart, nextFn > fnStart ? nextFn : undefined);
    const chdirIdx = body.indexOf('process.chdir(dir)');
    const callIdx = body.indexOf('applyImProxyProfile(platformId, loadConfig(platformId).proxyProfileId)');
    const importIdx = body.indexOf("await import('./server/proxy.js')");
    assert.ok(chdirIdx >= 0, 'runImSdkMode pins cwd to the IM dir (process.chdir(dir))');
    assert.ok(callIdx >= 0, 'applyImProxyProfile call present in runImSdkMode');
    assert.ok(importIdx >= 0, 'proxy.js import present in runImSdkMode');
    assert.ok(chdirIdx < callIdx, 'chdir must precede the pin write so the workspace path resolves to IM_<id>');
    assert.ok(callIdx < importIdx, 'applyImProxyProfile must run before the proxy.js import');
    // Non-fatal contract: the call is wrapped so a write failure cannot abort worker boot.
    const before = body.slice(Math.max(0, callIdx - 120), callIdx);
    assert.match(before, /try\s*\{/, 'applyImProxyProfile wrapped in try');
    const afterCall = body.slice(callIdx, callIdx + 220);
    assert.match(afterCall, /reportSwallowed\('cli\.imProxyProfileApply'/, 'failure reported via reportSwallowed');
    // The legacy PTY worker must apply the pin too (SDK-unavailable fallback + --im-pty).
    const ptyStart = CLI_SRC.indexOf('async function runImMode');
    assert.ok(ptyStart >= 0, 'runImMode found in cli.js');
    const ptyNext = CLI_SRC.indexOf('\nasync function ', ptyStart + 10);
    const ptyBody = CLI_SRC.slice(ptyStart, ptyNext > ptyStart ? ptyNext : undefined);
    assert.ok(ptyBody.includes('process.chdir(dir)'), 'runImMode pins cwd to the IM dir');
    assert.ok(ptyBody.includes('applyImProxyProfile(platformId, loadConfig(platformId).proxyProfileId)'),
      'runImMode applies the proxy-profile pin (legacy PTY path)');
  });

  after(() => { rmSync(__isoDir, { recursive: true, force: true }); });
});

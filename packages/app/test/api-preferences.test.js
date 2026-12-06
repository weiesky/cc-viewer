import { describe, it, beforeEach, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Isolate LOG_DIR before any findcc-loading import (same pattern as api-proxy-profiles.test.js).
const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-api-preferences-test-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';
// Isolate HOME too: the workspacesRoot "clearing with null" test resolves the DEFAULT base
// (~/cc-viewer-workspaces) and would otherwise mkdir it in the REAL user home, polluting the
// host and leaving a permanent directory behind (review P2). The temp HOME is removed in after().
const tmpHome = mkdtempSync(join(tmpdir(), 'ccv-api-preferences-home-'));
process.env.HOME = tmpHome;

const prefsFile = join(tmpDir, 'preferences.json');
const deps = { getPrefsFile: () => prefsFile, MAX_POST_BODY: 1024 * 1024 };

/** 同步调用 GET handler，返回解析后的回包 */
function getPrefs(handler) {
  let payload = '';
  const res = { writeHead() {}, end(b) { payload = b || ''; } };
  handler({}, res, { pathname: '/api/preferences' }, /* isLocal */ true, deps);
  return JSON.parse(payload);
}

/** 调用 POST handler（req 是流式 EventEmitter），resolve 为 { status, data } */
function postPrefs(handler, body) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    let status = 0;
    const res = {
      writeHead(code) { status = code; },
      end(b) { resolve({ status, data: JSON.parse(b || '{}') }); },
    };
    handler(req, res, { pathname: '/api/preferences' }, /* isLocal */ true, deps);
    req.emit('data', typeof body === 'string' ? body : JSON.stringify(body));
    req.emit('end');
  });
}

// wire-v2 (1.7.0): the resumeAutoChoice "virtual default" is GONE — the key is
// no longer special-cased anywhere. GET/POST are plain passthrough: a missing
// key stays missing, an explicit value (including null) round-trips unchanged.
describe('/api/preferences plain key passthrough (resumeAutoChoice no longer special-cased)', { concurrency: false }, () => {
  let getHandler, postHandler;

  before(async () => {
    const { preferencesRoutes } = await import('../server/routes/preferences.js');
    getHandler = preferencesRoutes.find((r) => r.path === '/api/preferences' && r.method === 'GET').handler;
    postHandler = preferencesRoutes.find((r) => r.path === '/api/preferences' && r.method === 'POST').handler;
    assert.ok(getHandler && postHandler, 'preferences routes must exist');
  });

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
    rmSync(tmpHome, { recursive: true, force: true });
  });

  beforeEach(() => { if (existsSync(prefsFile)) unlinkSync(prefsFile); });

  it('GET does NOT inject resumeAutoChoice when the key is missing (virtual default removed)', () => {
    const data = getPrefs(getHandler);
    assert.equal('resumeAutoChoice' in data, false, 'no injected default');
  });

  it('GET does not create or modify the prefs file', () => {
    getPrefs(getHandler);
    assert.equal(existsSync(prefsFile), false, 'GET must not write preferences.json');
  });

  it('GET preserves an explicit null value (plain passthrough)', () => {
    writeFileSync(prefsFile, JSON.stringify({ resumeAutoChoice: null }));
    const data = getPrefs(getHandler);
    assert.ok('resumeAutoChoice' in data, 'key must be present');
    assert.equal(data.resumeAutoChoice, null);
  });

  it('GET preserves an explicit string value (plain passthrough)', () => {
    writeFileSync(prefsFile, JSON.stringify({ resumeAutoChoice: 'new' }));
    const data = getPrefs(getHandler);
    assert.equal(data.resumeAutoChoice, 'new');
  });

  it('GET falls back to empty prefs on a corrupted file (still no injected keys)', () => {
    writeFileSync(prefsFile, '{not valid json');
    const data = getPrefs(getHandler);
    assert.equal('resumeAutoChoice' in data, false);
    assert.ok(typeof data.logDir === 'string', 'runtime logDir is still returned');
  });

  it('POST echo carries no injected resumeAutoChoice and none is persisted', async () => {
    const { status, data } = await postPrefs(postHandler, { lang: 'en' });
    assert.equal(status, 200);
    assert.equal(data.lang, 'en');
    assert.equal('resumeAutoChoice' in data, false, 'POST echo must match GET shape (no injection)');
    const written = JSON.parse(readFileSync(prefsFile, 'utf-8'));
    assert.equal('resumeAutoChoice' in written, false, 'nothing injected on disk either');
  });

  it('POST persists an explicit null and a later GET returns it (round trip)', async () => {
    const { status } = await postPrefs(postHandler, { resumeAutoChoice: null });
    assert.equal(status, 200);
    const written = JSON.parse(readFileSync(prefsFile, 'utf-8'));
    assert.ok('resumeAutoChoice' in written, 'explicit null must be persisted with the key present');
    assert.equal(written.resumeAutoChoice, null);
    assert.equal(getPrefs(getHandler).resumeAutoChoice, null, 'GET returns the stored null unchanged');
  });
});

// contextCompaction (2026-11): the compaction-rule list is a plain top-level array on
// preferences.json and, like themeColor, is a forkable per-project preference (no admin/same-origin
// gate). The server neither transforms nor strips it — POST/GET is a plain passthrough, and a
// re-POST replaces the array wholesale (applyPrefsPatch shallow-merge).
describe('/api/preferences contextCompaction passthrough', { concurrency: false }, () => {
  let getHandler, postHandler;

  before(async () => {
    const { preferencesRoutes } = await import('../server/routes/preferences.js');
    getHandler = preferencesRoutes.find((r) => r.path === '/api/preferences' && r.method === 'GET').handler;
    postHandler = preferencesRoutes.find((r) => r.path === '/api/preferences' && r.method === 'POST').handler;
  });

  beforeEach(() => { if (existsSync(prefsFile)) unlinkSync(prefsFile); });

  it('POST a contextCompaction array → GET returns it verbatim', async () => {
    const rules = [
      { title: 'weekend', script: 'keep decisions', threshold: { mode: 'percent', value: 80 }, enabled: true },
      { title: '', script: 'drop tool output', threshold: { mode: 'tokens', value: 150 }, enabled: false },
    ];
    const { status } = await postPrefs(postHandler, { contextCompaction: rules });
    assert.equal(status, 200);
    const got = getPrefs(getHandler).contextCompaction;
    assert.deepEqual(got, rules, 'round-trips unchanged');
  });

  it('a second POST replaces the array wholesale (no merge), other keys untouched', async () => {
    await postPrefs(postHandler, { contextCompaction: [{ title: 'a', script: 's1', threshold: { mode: 'percent', value: 80 } }], lang: 'zh' });
    const next = [{ title: 'b', script: 's2', threshold: { mode: 'tokens', value: 200 } }];
    await postPrefs(postHandler, { contextCompaction: next });
    const data = getPrefs(getHandler);
    assert.deepEqual(data.contextCompaction, next, 'array replaced, not merged');
    assert.equal(data.lang, 'zh', 'unrelated key preserved across the replace');
  });

  it('non-admin (non-loopback) POST persists contextCompaction like any other forkable pref', async () => {
    const req = new EventEmitter();
    const rules = [{ title: 'forked', script: 'x', threshold: { mode: 'percent', value: 80 }, executionTiming: 'auto' }];
    const body = JSON.stringify({ contextCompaction: rules, lang: 'en' });
    // Wait for res.end (fires only after the async mutatePrefs settles) before asserting the file.
    let status = 0;
    const done = new Promise((resolve) => {
      const res = { writeHead(code) { status = code; }, end() { resolve(); } };
      postHandler(req, res, { pathname: '/api/preferences' }, /* isLocal */ false, deps);
    });
    req.emit('data', body); req.emit('end');
    await done;
    assert.equal(status, 200);
    const data = getPrefs(getHandler);
    assert.deepEqual(data.contextCompaction, rules, 'compaction is a plain forkable pref — no admin gate');
    assert.equal(data.lang, 'en', 'unrelated non-admin-writable keys still land');
  });

  it('POST drops a non-array contextCompaction value instead of persisting it', async () => {
    const { status } = await postPrefs(postHandler, { contextCompaction: 'not-an-array', lang: 'en' });
    assert.equal(status, 200);
    const data = getPrefs(getHandler);
    assert.equal('contextCompaction' in data, false, 'malformed (non-array) value is not stored');
    assert.equal(data.lang, 'en', 'unrelated keys still land');
  });
});

// workspacesRoot (Global Settings "Workspace launch directory", 2026-12): a machine-global
// override persisted to preferences.json, validated against the SAME rules as the
// CCV_WORKSPACES_ROOT env override (must be an existing absolute dir, not a fs root /
// sensitive overlap / non-owned writable). Precedence is env > pref > default. Non-admin
// callers may never set it (the key is stripped), and the stored/effective path is
// admin-gated in both GET and POST echo (a host path must not leak to a LAN client).
describe('/api/preferences workspacesRoot override', { concurrency: false }, () => {
  let getHandler, postHandler;
  const wc = { resolveWorkspacesBase: null, WORKSPACES_ROOT_PREF_KEY: null, _resetWorkspacesBaseMemo: null };

  before(async () => {
    const { preferencesRoutes } = await import('../server/routes/preferences.js');
    getHandler = preferencesRoutes.find((r) => r.path === '/api/preferences' && r.method === 'GET').handler;
    postHandler = preferencesRoutes.find((r) => r.path === '/api/preferences' && r.method === 'POST').handler;
    const m = await import('../server/lib/workspace-create.js');
    wc.resolveWorkspacesBase = m.resolveWorkspacesBase;
    wc.WORKSPACES_ROOT_PREF_KEY = m.WORKSPACES_ROOT_PREF_KEY;
    wc._resetWorkspacesBaseMemo = m._resetWorkspacesBaseMemo;
  });

  beforeEach(() => {
    if (existsSync(prefsFile)) unlinkSync(prefsFile);
    delete process.env.CCV_WORKSPACES_ROOT;
    wc._resetWorkspacesBaseMemo();
  });

  function postAs(body, { isLocal = true, headers } = {}) {
    return new Promise((resolve) => {
      const req = new EventEmitter();
      req.headers = headers || {};
      let status = 0;
      const res = { writeHead(code) { status = code; }, end(b) { resolve({ status, data: JSON.parse(b || '{}') }); } };
      postHandler(req, res, { pathname: '/api/preferences' }, isLocal, deps);
      req.emit('data', typeof body === 'string' ? body : JSON.stringify(body));
      req.emit('end');
    });
  }

  it('403 for a cross-site browser POST of workspacesRoot even from an admin (same-origin gate)', async () => {
    // The CSRF gate: a machine-global host-path setting must not be changeable by a
    // cross-site page riding the user's browser, even when the caller is admin. This pins
    // the branch that returns 403 { error: 'Same-origin request required' } (review P2).
    const dir = mkdtempSync(join(tmpdir(), 'ccv-wsr-'));
    const { status, data } = await postAs(
      { [wc.WORKSPACES_ROOT_PREF_KEY]: dir },
      { headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } },
    );
    assert.equal(status, 403, 'cross-site browser rejected');
    assert.equal(data.error, 'Same-origin request required');
    // Nothing persisted (the gate fires before the write).
    assert.equal(existsSync(prefsFile) ? (wc.WORKSPACES_ROOT_PREF_KEY in JSON.parse(readFileSync(prefsFile, 'utf-8'))) : false, false);
    rmSync(dir, { recursive: true, force: true });
  });

  it('admin POST persists a valid existing dir; GET surfaces the override + effective; resolve honors it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccv-wsr-'));
    const { status } = await postAs({ [wc.WORKSPACES_ROOT_PREF_KEY]: dir });
    assert.equal(status, 200, 'valid dir accepted');
    const written = JSON.parse(readFileSync(prefsFile, 'utf-8'));
    assert.ok(wc.WORKSPACES_ROOT_PREF_KEY in written, 'override persisted');
    // The stored value is canonicalized (realpath) — on macOS /var → /private/var.
    const { realpathSync } = await import('node:fs');
    assert.equal(written[wc.WORKSPACES_ROOT_PREF_KEY], realpathSync(dir));
    // GET surfaces the override + the effective value for the local admin caller.
    const got = getPrefs(getHandler);
    assert.equal(got[wc.WORKSPACES_ROOT_PREF_KEY], realpathSync(dir), 'GET returns the stored override');
    assert.equal(got.workspacesRootEffective, realpathSync(dir), 'effective base is the override');
    // resolveWorkspacesBase (memo reset by the POST) resolves to the override.
    const wb = wc.resolveWorkspacesBase();
    assert.equal(wb.ok, true);
    assert.equal(wb.base, realpathSync(dir));
    rmSync(dir, { recursive: true, force: true });
  });

  it('422 for a non-existent path', async () => {
    const { status, data } = await postAs({ [wc.WORKSPACES_ROOT_PREF_KEY]: join(tmpdir(), `ccv-wsr-missing-${process.pid}`) });
    assert.equal(status, 422, 'missing dir rejected');
    assert.match(String(data.error), /exist|directory/i);
    assert.equal(existsSync(prefsFile) ? (wc.WORKSPACES_ROOT_PREF_KEY in JSON.parse(readFileSync(prefsFile, 'utf-8'))) : false, false, 'nothing persisted');
  });

  it('422 for a `~` or relative spelling', async () => {
    for (const bad of ['~/somewhere', 'some/relative']) {
      const { status } = await postAs({ [wc.WORKSPACES_ROOT_PREF_KEY]: bad });
      assert.equal(status, 422, `应拒绝 ${bad}`);
    }
  });

  it('422 for a sensitive path (LOG_DIR)', async () => {
    const { status, data } = await postAs({ [wc.WORKSPACES_ROOT_PREF_KEY]: tmpDir });
    assert.equal(status, 422, 'LOG_DIR rejected as the workspace base');
    assert.match(String(data.error), /valid workspace base|protected path/i);
  });

  it('clearing with null removes the override and reverts to the default', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccv-wsr-'));
    await postAs({ [wc.WORKSPACES_ROOT_PREF_KEY]: dir });
    const { status } = await postAs({ [wc.WORKSPACES_ROOT_PREF_KEY]: null });
    assert.equal(status, 200);
    const written = JSON.parse(readFileSync(prefsFile, 'utf-8'));
    assert.equal(written[wc.WORKSPACES_ROOT_PREF_KEY], null, 'override cleared');
    wc._resetWorkspacesBaseMemo();
    const wb = wc.resolveWorkspacesBase();
    assert.equal(wb.ok, true);
    assert.ok(wb.base.endsWith('cc-viewer-workspaces'), 'reverts to the default base');
    rmSync(dir, { recursive: true, force: true });
  });

  it('GET /api/preferences does NOT mkdir the default base as a side effect (createDefault:false)', async () => {
    // Pins the review-caught fix: reading prefs must not create ~/cc-viewer-workspaces on
    // disk. tmpHome is isolated (process.env.HOME), so the default base would land under it
    // if the GET mkdir'd. With no override set, the GET must report the effective default
    // WITHOUT creating it.
    wc._resetWorkspacesBaseMemo();
    const defaultBase = join(tmpHome, 'cc-viewer-workspaces');
    rmSync(defaultBase, { recursive: true, force: true });
    assert.equal(existsSync(defaultBase), false, 'precondition: default base absent');
    const data = getPrefs(getHandler); // admin (isLocal) + no Origin header → same-origin
    assert.equal('workspacesRootEffective' in data, true, 'effective base surfaced for admin');
    assert.ok(String(data.workspacesRootEffective).endsWith('cc-viewer-workspaces'), 'reports the would-be default');
    assert.equal(existsSync(defaultBase), false, 'GET must not create the default base on disk');
  });

  it('non-admin POST has the override stripped (not persisted)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccv-wsr-'));
    const { status } = await postAs({ [wc.WORKSPACES_ROOT_PREF_KEY]: dir }, { isLocal: false });
    assert.equal(status, 200);
    const written = JSON.parse(readFileSync(prefsFile, 'utf-8'));
    assert.equal(wc.WORKSPACES_ROOT_PREF_KEY in written, false, 'non-admin cannot set the machine-global base');
    rmSync(dir, { recursive: true, force: true });
  });

  it('GET strips the override + effective path for a non-admin caller', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccv-wsr-'));
    writeFileSync(prefsFile, JSON.stringify({ [wc.WORKSPACES_ROOT_PREF_KEY]: dir }));
    let payload = '';
    const res = { writeHead() {}, end(b) { payload = b || ''; } };
    getHandler({}, res, { pathname: '/api/preferences' }, /* isLocal */ false, deps);
    const data = JSON.parse(payload);
    assert.equal(wc.WORKSPACES_ROOT_PREF_KEY in data, false, 'override not surfaced to non-admin');
    assert.equal('workspacesRootEffective' in data, false, 'effective path not surfaced to non-admin');
    rmSync(dir, { recursive: true, force: true });
  });

  it('env CCV_WORKSPACES_ROOT WINS over the stored pref', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ccv-wsr-pref-'));
    const envBase = mkdtempSync(join(tmpdir(), 'ccv-wsr-env-'));
    writeFileSync(prefsFile, JSON.stringify({ [wc.WORKSPACES_ROOT_PREF_KEY]: dir }));
    process.env.CCV_WORKSPACES_ROOT = envBase;
    wc._resetWorkspacesBaseMemo();
    try {
      const wb = wc.resolveWorkspacesBase();
      const { realpathSync } = await import('node:fs');
      assert.equal(wb.ok, true);
      assert.equal(wb.base, realpathSync(envBase), 'env override beats the stored pref');
      assert.notEqual(wb.base, realpathSync(dir));
    } finally {
      delete process.env.CCV_WORKSPACES_ROOT;
      wc._resetWorkspacesBaseMemo();
      rmSync(dir, { recursive: true, force: true });
      rmSync(envBase, { recursive: true, force: true });
    }
  });
});

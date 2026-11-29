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

  after(() => { rmSync(tmpDir, { recursive: true, force: true }); });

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

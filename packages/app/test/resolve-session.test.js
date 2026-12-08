// Coverage target: server/routes/resolve-session.js (GET /api/resolve-session)
//
// The deep-link resolver: `?sid=<uuid>` finds the session's owning project across
// every project dir; `?project=<name>` resolves to that project's newest
// main-bearing session (meta.startTs DESC). Read-only (no writes / no re-bind),
// same-origin gated, exactly-one-of sid/project.
//
// Isolation: CCV_LOG_DIR points at a temp dir set BEFORE importing the route.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-resolve-session-test-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;

const { resolveSessionRoutes } = await import('../server/routes/resolve-session.js');
const handler = resolveSessionRoutes.find((r) => r.path === '/api/resolve-session').handler;

const SID_A = 'aaaa1111-2222-4333-8444-bbbb55550001';
const SID_B = 'bbbb2222-3333-4444-8555-cccc66660002';
const SID_NEWER = 'cccc3333-4444-4555-9666-dddd77770003';

/** Seed a main-bearing v2 session dir: <project>/sessions/<ts>_<sid>/. */
function writeV2Session(project, sid, startTs, { instance } = {}) {
  const dirName = `${startTs.replace(/[-:T.Z]/g, '').slice(0, 14)}_${sid}`;
  const dir = join(tmpDir, project, 'sessions', dirName);
  mkdirSync(join(dir, 'conversations', 'main'), { recursive: true });
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ wireFormat: 2, sessionId: sid, pid: 1, startTs, ...(instance ? { instance } : {}) }));
  writeFileSync(join(dir, 'journal.jsonl'), [
    JSON.stringify({ ph: 'meta', wireFormat: 2 }),
    JSON.stringify({ ph: 'req', seq: 1, rid: 'r1', ts: startTs, kind: 'main', conv: 'main', epoch: 0, url: 'https://api.anthropic.com/v1/messages', method: 'POST', model: 'm', msgFrom: 0, msgTo: 1, evt: 'snapshot' }),
    JSON.stringify({ ph: 'done', seq: 1, rid: 'r1', ts: startTs, status: 'ok' }),
  ].join('\n') + '\n');
  writeFileSync(join(dir, 'conversations', 'main', 'e0.jsonl'),
    JSON.stringify({ seq: 1, rid: 'r1', t: 'snapshot', msgs: [{ role: 'user', content: [{ type: 'text', text: `${project} prompt` }] }] }) + '\n');
}

function callResolve(query) {
  return new Promise((resolve) => {
    const req = { headers: {} }; // no Origin / Sec-Fetch-Site → same-origin (CLI/native posture)
    const res = {
      writeHead() {}, write() {},
      end(b) { resolve({ status: res._status || 200, data: JSON.parse(b || '{}') }); },
    };
    const _w = res.writeHead.bind(res);
    res.writeHead = (c) => { res._status = c; _w(c); };
    handler(req, res, { searchParams: new URLSearchParams(query) }, true, {});
  });
}

after(() => { rmSync(tmpDir, { recursive: true, force: true }); });

describe('GET /api/resolve-session', () => {
  before(() => {
    writeV2Session('projA', SID_A, '2026-06-01T10:00:00.000Z');
    // projB has TWO sessions; the newer one (by startTs) must win.
    writeV2Session('projB', SID_B, '2026-06-01T10:00:00.000Z');
    writeV2Session('projB', SID_NEWER, '2026-06-02T10:00:00.000Z', { instance: 'ccv-inst-b' });
  });

  it('rejects when neither or both params are given', async () => {
    for (const q of ['', 'sid=' + SID_A + '&project=projA']) {
      const { status, data } = await callResolve(q);
      assert.equal(status, 400);
      assert.equal(data.ok, false);
    }
  });

  it('rejects a malformed sid and a non-sanitized project name', async () => {
    const bad1 = await callResolve('sid=not-a-uuid');
    assert.equal(bad1.status, 400);
    const bad2 = await callResolve('project=' + encodeURIComponent('../etc'));
    assert.equal(bad2.status, 400);
  });

  it('sid: finds the owning project across projects (cross-project)', async () => {
    const { status, data } = await callResolve('sid=' + SID_B);
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.project, 'projB');
    assert.equal(data.sessionId, SID_B);
  });

  it('project: resolves to the NEWEST main-bearing session (meta.startTs) among several', async () => {
    const { status, data } = await callResolve('project=projB');
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.project, 'projB');
    assert.equal(data.sessionId, SID_NEWER, 'newest startTs session wins over the older one');
    assert.equal(data.instanceKey, 'ccv-inst-b', 'the owning instance is surfaced from meta');
  });

  it('project: 404 when the project has no main-bearing session / does not exist', async () => {
    const { status, data } = await callResolve('project=no-such-project');
    assert.equal(status, 404);
    assert.equal(data.ok, false);
  });

  it('sid: 404 for an unknown session', async () => {
    const { status, data } = await callResolve('sid=' + 'dddd4444-5555-4666-8777-eeee88889999');
    assert.equal(status, 404);
    assert.equal(data.ok, false);
  });

  it('is read-only: the resolve writes nothing to LOG_DIR', async () => {
    const before = readdirSync(tmpDir).sort();
    await callResolve('project=projB');
    await callResolve('sid=' + SID_A);
    const after = readdirSync(tmpDir).sort();
    assert.deepEqual(after, before, 'no new top-level entries (read must not write)');
  });
});

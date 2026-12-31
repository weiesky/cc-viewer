// Coverage target: server/routes/workspace-launch.js — the scope-filtered reload
// broadcast (workspace-switch crosstalk fix, 2026-12).
//
// Verifies the launch reload (load_start/load_chunk/load_end) is fanned out ONLY
// to project-level viewers of the launched project:
//   - stamped-with-target AND unstamped clients receive it;
//   - foreign-project stamps, instance-stamped sibling views, and attached-session
//     (sid-stamped) views do NOT (their baselines belong to their own cold loads);
//   - load_start/load_end carry the `project` identity (appended last so the
//     legacy `{"total":0` prefix shape is preserved);
//   - an empty recipient set short-circuits before any source scan;
//   - a SAME-cwd forceNew (PTY included) is a sibling launch: workspace_started
//     carries sibling:true + instanceKey and NO reload is broadcast;
//   - a forceNew into a DIFFERENT cwd, and a same-cwd NON-forceNew re-open, are
//     NOT siblings — the project-level reload is still sent.
//
// Isolation mirrors api-workspaces.test.js: CCV_LOG_DIR / CLAUDE_CONFIG_DIR point
// at a temp dir set BEFORE importing the routes; workspace cwds live outside the
// log tree. process.env.CCV_PROJECT_DIR is snapshotted/restored per launch — the
// sibling predicate reads it as prevCwd.

import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-launch-scope-test-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';
delete process.env.CCV_PROXY_PORT; // no PTY unless a describe opts in
delete process.env.CCV_ELECTRON_MULTITAB;
delete process.env.CCV_CLAUDE_CONTINUE;

const wsRoot = realpathSync(mkdtempSync(join(tmpdir(), 'ccv-launch-scope-cwd-')));
const wsDir = join(wsRoot, 'target-proj');
mkdirSync(wsDir, { recursive: true });

const { workspacesRoutes } = await import('../server/routes/workspaces.js');
const ptyMgr = await import('../server/pty-manager.js');
const interceptor = await import('../server/interceptor.js');

function routeFor(method, path) {
  const r = workspacesRoutes.find((x) => x.method === method && x.path === path);
  assert.ok(r, `route ${method} ${path} must exist`);
  return r.handler;
}

function makeClient(stamps = {}) {
  const writes = [];
  return { write: (s) => { writes.push(s); return true; }, _writes: writes, ...stamps };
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

function frameNamed(client, name) {
  return client._writes.filter((w) => w.includes(`event: ${name}`));
}

function frameData(frame) {
  return JSON.parse(frame.split('data: ')[1]);
}

/** Seed one main-bearing v2 session for `project` so the reload source is non-empty. */
function writeV2Session(project, sid, startTs) {
  const dir = join(tmpDir, project, 'sessions', sid);
  mkdirSync(join(dir, 'conversations', 'main'), { recursive: true });
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ wireFormat: 2, sessionId: sid, pid: 1, startTs }));
  writeFileSync(join(dir, 'journal.jsonl'), [
    JSON.stringify({ ph: 'meta', wireFormat: 2 }),
    JSON.stringify({ ph: 'req', seq: 1, rid: 'r1', ts: startTs, kind: 'main', conv: 'main', epoch: 0, url: 'https://api.anthropic.com/v1/messages', method: 'POST', model: 'm', msgFrom: 0, msgTo: 1, evt: 'snapshot' }),
    JSON.stringify({ ph: 'done', seq: 1, rid: 'r1', ts: startTs, status: 'ok' }),
  ].join('\n') + '\n');
  writeFileSync(join(dir, 'conversations', 'main', 'e0.jsonl'),
    JSON.stringify({ seq: 1, rid: 'r1', t: 'snapshot', msgs: [{ role: 'user', content: [{ type: 'text', text: `${project} prompt` }] }] }) + '\n');
}

const TARGET = basename(wsDir); // 'target-proj'
const TARGET_SID = 'aaaa1111-2222-4333-8444-bbbb55550001';

let prevProjectDir;
beforeEach(() => {
  prevProjectDir = process.env.CCV_PROJECT_DIR;
  delete process.env.CCV_PROJECT_DIR;
  interceptor.resetWorkspace();
});
afterEach(() => {
  if (prevProjectDir === undefined) delete process.env.CCV_PROJECT_DIR; else process.env.CCV_PROJECT_DIR = prevProjectDir;
});

after(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  rmSync(wsRoot, { recursive: true, force: true });
});

describe('launch reload — scope-filtered fan-out', () => {
  before(() => { writeV2Session(TARGET, TARGET_SID, '2026-06-01T10:00:00.000Z'); });

  it('keeps the original path and uses the same key in launch, SSE, registry and storage', async () => {
    const { loadWorkspaces } = await import('../server/workspace-registry.js');
    const keys = new Set();
    for (const name of ['中文甲', '中文乙', '预约单体验升级v2.0-4.3_4.4']) {
      const path = join(wsRoot, name);
      mkdirSync(path);
      const viewer = makeClient();
      const { status, data } = await launch({ path }, baseDeps({ clients: [viewer] }));
      assert.equal(status, 200);
      assert.match(data.projectName, /^ws-[a-f0-9]{16}$/);
      const started = frameData(frameNamed(viewer, 'workspace_started')[0]);
      assert.equal(started.path, path);
      assert.equal(started.projectName, data.projectName);
      assert.equal(loadWorkspaces().find(w => w.path === path).projectName, data.projectName);
      assert.equal(interceptor._logDir, join(tmpDir, data.projectName));
      keys.add(data.projectName);
    }
    assert.equal(keys.size, 3);
  });

  it('sends load frames only to project-level viewers of the launched project', async () => {
    const foreign = makeClient({ _ccvViewProject: 'other-proj' });
    const target = makeClient({ _ccvViewProject: TARGET });
    const unstamped = makeClient();
    const targetInstance = makeClient({ _ccvViewProject: TARGET, _ccvViewInstance: 'ccv-abcd1234' });
    const targetSid = makeClient({ _ccvViewProject: TARGET, _ccvViewSid: TARGET_SID });
    const deps = baseDeps({ clients: [foreign, target, unstamped, targetInstance, targetSid] });

    const { status } = await launch({ path: wsDir }, deps);
    assert.equal(status, 200);

    for (const c of [foreign, target, unstamped, targetInstance, targetSid]) {
      assert.ok(frameNamed(c, 'workspace_started').length > 0, 'workspace_started is broadcast to everyone');
    }
    for (const c of [target, unstamped]) {
      assert.ok(frameNamed(c, 'load_start').length > 0, 'project-level viewer receives load_start');
      assert.ok(frameNamed(c, 'load_end').length > 0, 'project-level viewer receives load_end');
    }
    for (const c of [foreign, targetInstance, targetSid]) {
      assert.equal(frameNamed(c, 'load_start').length, 0, 'foreign/instance/sid viewer must NOT receive the reload');
      assert.equal(frameNamed(c, 'load_chunk').length, 0);
      assert.equal(frameNamed(c, 'load_end').length, 0);
    }
  });

  it('tags load_start/load_end with the project identity (appended last)', async () => {
    const target = makeClient({ _ccvViewProject: TARGET });
    const deps = baseDeps({ clients: [target] });
    const { status } = await launch({ path: wsDir }, deps);
    assert.equal(status, 200);

    const start = frameData(frameNamed(target, 'load_start')[0]);
    assert.equal(start.incremental, false);
    assert.equal(start.project, TARGET);
    assert.ok(start.total > 0, 'seeded session produces a non-empty reload');
    // `project` is appended LAST: the legacy `{"total":...` prefix shape survives.
    assert.match(frameNamed(target, 'load_start')[0], /event: load_start\ndata: \{"total":/);
    const end = frameData(frameNamed(target, 'load_end')[0]);
    assert.equal(end.project, TARGET);
    // The seeded session's history actually streams to the scoped targets.
    assert.ok(frameNamed(target, 'load_chunk').length > 0, 'non-empty source yields chunks');
  });

  it('short-circuits with no load frames when every client is out of scope', async () => {
    const foreign = makeClient({ _ccvViewProject: 'other-proj' });
    const targetInstance = makeClient({ _ccvViewProject: TARGET, _ccvViewInstance: 'ccv-abcd1234' });
    const deps = baseDeps({ clients: [foreign, targetInstance] });
    const { status } = await launch({ path: wsDir }, deps);
    assert.equal(status, 200);
    for (const c of [foreign, targetInstance]) {
      assert.ok(frameNamed(c, 'workspace_started').length > 0);
      assert.equal(frameNamed(c, 'load_start').length, 0);
      assert.equal(frameNamed(c, 'load_end').length, 0);
    }
  });

  it('pins the recipient snapshot BEFORE the first source-scan await (source anchor)', () => {
    const src = readFileSync(new URL('../server/routes/workspace-launch.js', import.meta.url), 'utf8');
    const snapshotAt = src.indexOf('const reloadTargets =');
    const countAt = src.indexOf('await countLogEntries');
    assert.ok(snapshotAt !== -1 && countAt !== -1, 'both anchors exist');
    assert.ok(snapshotAt < countAt, 'snapshot is computed before countLogEntries (no mid-broadcast joiners)');
    // The snapshot must be a COPY: the view filters return the SAME array
    // reference on their fast paths, which would alias the live deps.clients
    // and let a mid-broadcast joiner receive chunks without their load_start.
    assert.match(src.slice(snapshotAt, countAt), /\[\.\.\.\s*filterClientsToProjectViewers\(/,
      'reloadTargets copies the filtered array (no fast-path aliasing of deps.clients)');
  });

  it('events.js stamps _ccvViewSid on both the registrable and the attach-buffer proxy (source anchors)', () => {
    const eventsSrc = readFileSync(new URL('../server/routes/events.js', import.meta.url), 'utf8');
    assert.match(eventsSrc, /if \(sidParam\) registrable\._ccvViewSid = sidParam;/,
      'the steady-state registrable carries the sid stamp (excluded from launch reloads)');
    assert.match(eventsSrc, /createAttachBufferClient\(\{[\s\S]{0,200}?sid: sidParam \|\| undefined/,
      'the cold-load attach-buffer proxy carries the same sid stamp');
  });
});

describe('launch reload — sibling classification', () => {
  let prevProxy;
  before(() => {
    prevProxy = process.env.CCV_PROXY_PORT;
    process.env.CCV_PROXY_PORT = '54321';
    ptyMgr._setPtyImportForTests(() => ({
      spawn: () => ({ onData() {}, onExit() {}, kill() {}, resize() {}, write() {}, pid: 12345 }),
    }));
  });
  after(() => {
    ptyMgr._setPtyImportForTests(null);
    if (prevProxy === undefined) delete process.env.CCV_PROXY_PORT; else process.env.CCV_PROXY_PORT = prevProxy;
  });
  beforeEach(() => { ptyMgr._resetForTests(); });
  afterEach(() => { ptyMgr._resetForTests(); });

  it('same-cwd PTY forceNew is a sibling: sibling:true + instanceKey, NO reload frames', async () => {
    const ptyWs = join(wsRoot, 'pty-proj');
    mkdirSync(ptyWs, { recursive: true });
    // First (non-forceNew) launch boots the cwd and binds CCV_PROJECT_DIR to it.
    const boot = await launch({ path: ptyWs }, baseDeps({ workspaceClaudePath: process.execPath }));
    assert.equal(boot.status, 200);
    assert.equal(process.env.CCV_PROJECT_DIR, ptyWs);

    const unstamped = makeClient();
    const { status, data } = await launch({ path: ptyWs, forceNew: true }, baseDeps({ clients: [unstamped], workspaceClaudePath: process.execPath }));
    assert.equal(status, 200);
    assert.ok(data.instanceKey, 'forceNew PTY launch returns the spawned instanceKey');

    const joined = unstamped._writes.join('');
    assert.match(joined, /event: workspace_started/);
    assert.match(joined, /"sibling":true/);
    assert.match(joined, /"instanceKey":"ccv-/);
    assert.doesNotMatch(joined, /event: load_start/, 'sibling launch must not broadcast a reload');
  });

  it('forceNew into a DIFFERENT cwd is NOT a sibling: project-level reload still streams', async () => {
    const otherWs = join(wsRoot, 'other-proj');
    mkdirSync(otherWs, { recursive: true });
    process.env.CCV_PROJECT_DIR = wsDir; // bound elsewhere → forceNew is a switch, not a sibling

    const unstamped = makeClient();
    const { status, data } = await launch({ path: otherWs, forceNew: true }, baseDeps({ clients: [unstamped], workspaceClaudePath: process.execPath }));
    assert.equal(status, 200);
    assert.ok(data.instanceKey, 'forceNew still returns the spawned instanceKey');

    const joined = unstamped._writes.join('');
    assert.match(joined, /event: workspace_started/);
    assert.doesNotMatch(joined, /"sibling":true/);
    // The unstamped client is a project-level follower of the NEW bound project,
    // so the (empty) project-level reload still lands.
    assert.match(joined, /event: load_start\ndata: \{"total":0/);
    assert.match(joined, /event: load_end/);
  });

  it('same-cwd NON-forceNew re-open is NOT a sibling: the reload is preserved', async () => {
    process.env.CCV_PROJECT_DIR = wsDir; // already bound to the target
    const unstamped = makeClient();
    const { status } = await launch({ path: wsDir }, baseDeps({ clients: [unstamped], workspaceClaudePath: process.execPath }));
    assert.equal(status, 200);
    const joined = unstamped._writes.join('');
    assert.doesNotMatch(joined, /"sibling":true/);
    assert.match(joined, /event: load_start/);
  });
});

/**
 * GET /api/live-processes — the per-row `busy` flag that powers the header's
 * workspace-tab spinner ("unfinished request in flight" for THIS workspace).
 *
 * Covers: the read-only scope probe (turn/streaming buckets), bound-project
 * normalization to the '' bucket, the instance-anchor → project-level bucket
 * fallback (same-cwd twins), the project-only prefix scan for instance-keyed
 * buckets, the SDK branch's getTurnGate contract (authoritative when non-null,
 * bucket fallback when null), and the no-side-effect contract (the handler must
 * never CREATE a scope bucket — turnStateFor/streamingStateFor would instantiate
 * one on read; verified via the total-bucket-count seam).
 *
 * Fixture pattern mirrors live-processes-close.test.js (isolated CCV_LOG_DIR,
 * fake PTYs injected via _setPtyImportForTests, direct handler calls with a
 * captured res). No real process is ever spawned.
 */
import { describe, it, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Isolate LOG_DIR before importing anything that loads findcc/interceptor.
const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-live-busy-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';
// Pin the SDK branch OFF at import: a developer shell with CCV_SDK_MODE=1 would
// otherwise flip the handler into the SDK branch and change which rows exist.
process.env.CCV_SDK_MODE = '0';
// Start from a known-empty bound dir (a developer-shell CCV_PROJECT_DIR would
// otherwise normalize every probe against a real bound project).
delete process.env.CCV_PROJECT_DIR;
delete process.env.CCV_ELECTRON_MULTITAB;

const { resumeRoutes, __scopeBusyForTests, __sdkBusyForTests } = await import('../server/routes/resume.js');
const ptyMgr = await import('../server/pty-manager.js');
const interceptor = await import('../server/interceptor.js');
const sdk = await import('../server/lib/sdk-manager.js');
const { projectKeyForCwd } = await import('../server/lib/system-prompt-snapshots.js');
const { scopeKeyOf } = await import('../server/lib/scope-router.js');

after(() => { try { rmSync(tmpDir, { recursive: true, force: true }); } catch {} });

const getRoute = resumeRoutes.find((r) => r.method === 'GET' && r.path === '/api/live-processes');
assert.ok(getRoute, 'GET /api/live-processes must be registered');
const getLiveProcesses = getRoute.handler;

function callGet() {
  return new Promise((resolve) => {
    let status = 0;
    let payload = '';
    const res = {
      writeHead(code) { status = code; },
      end(b) { payload = b || ''; resolve({ status, body: JSON.parse(payload || '{}') }); },
    };
    getLiveProcesses({}, res, new URL('/api/live-processes', 'http://localhost'));
  });
}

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
      const p = makeFakePty(50000 + fakes.length);
      fakes.push(p);
      return p;
    },
  };
}

const dirA = join(tmpDir, 'busyProjA');
const dirB = join(tmpDir, 'busyProjB');
mkdirSync(dirA, { recursive: true });
mkdirSync(dirB, { recursive: true });
const projA = projectKeyForCwd(dirA);
const projB = projectKeyForCwd(dirB);

beforeEach(async () => {
  ptyMgr._resetForTests();
  ptyMgr._setPtyImportForTests(fakePtyImport);
  fakes.length = 0;
  await ptyMgr.spawnClaude(9999, dirA, [], 'claude');
  await ptyMgr.spawnClaude(9999, dirB, [], 'claude');
});

afterEach(() => {
  ptyMgr._resetForTests();
  ptyMgr._setPtyImportForTests(null);
  interceptor.clearScopeState();
  sdk.stopSession();
  sdk.__setQueryForTests(undefined);
});

function rowFor(body, proj) {
  return (body.processes || []).find((p) => p && p.project === proj);
}

describe('GET /api/live-processes busy flag', () => {
  it('defaults every row to busy=false when no scope is active', async () => {
    const { status, body } = await callGet();
    assert.equal(status, 200);
    assert.equal(body.processes.length, 2);
    for (const row of body.processes) assert.equal(row.busy, false);
  });

  it('lights up only the workspace whose turn bucket is active', async () => {
    // A is a NON-bound project here (no CCV_PROJECT_DIR), so its scope key is
    // its project name (with the spawn's instanceKey — instance-aware buckets).
    const aKey = rowFor(await callGet().then((r) => r.body), projA).instanceKey;
    interceptor.turnStateFor(scopeKeyOf(projA, aKey)).active = true;
    const { body } = await callGet();
    assert.equal(rowFor(body, projA).busy, true);
    assert.equal(rowFor(body, projB).busy, false);
  });

  it('streaming bucket also marks the row busy (turn OR streaming)', async () => {
    const bKey = rowFor(await callGet().then((r) => r.body), projB).instanceKey;
    interceptor.streamingStateFor(scopeKeyOf(projB, bKey)).active = true;
    const { body } = await callGet();
    assert.equal(rowFor(body, projB).busy, true);
    assert.equal(rowFor(body, projA).busy, false);
  });

  it('an instance-keyed anchor also sees the PROJECT-LEVEL bucket (same-cwd twins)', () => {
    // The hook payload resolver (_resolveScopeForHookPayload) writes a
    // project-only bucket (instance=null) when the cwd has NO unique live
    // instance — exactly the same-cwd twin case. An instance-keyed row anchor
    // must still light up, or both twins stay grey while one is busy.
    interceptor.turnStateFor(scopeKeyOf(projA, null)).active = true;
    assert.equal(__scopeBusyForTests(projA, 'ccv-twin-a', ''), true, 'instance anchor sees the project-level bucket');
    assert.equal(__scopeBusyForTests(projA, 'ccv-twin-b', ''), true, 'the twin also sees it');
    assert.equal(__scopeBusyForTests(projB, null, ''), false, 'a foreign project stays idle');
  });

  it('the streaming half of the instance-anchor → project-level fallback', () => {
    // Same fallback as the turn case above, but driven by the STREAMING bucket.
    interceptor.streamingStateFor(scopeKeyOf(projA, null)).active = true;
    assert.equal(__scopeBusyForTests(projA, 'ccv-twin-a', ''), true);
    assert.equal(__scopeBusyForTests(projA, 'ccv-twin-b', ''), true);
  });

  it('an instance-keyed anchor does NOT leak another project\'s instance bucket', () => {
    interceptor.turnStateFor(scopeKeyOf(projB, 'ccv-x1')).active = true;
    assert.equal(__scopeBusyForTests(projA, 'ccv-twin-a', ''), false);
  });

  it('the BOUND project reads the \'\' (bound) bucket via normalization', () => {
    // A bound anchor normalizes to BOUND_SCOPE ('') — the legacy singleton
    // bucket — so a bound workspace's busy signal never lives under its name.
    // (The handler binds `_projectName` from the interceptor's live binding,
    // which this test cannot rebind without a full workspace reset — drive the
    // probe seam directly with the explicit bound name instead.)
    interceptor.turnStateFor('').active = true;
    assert.equal(__scopeBusyForTests(projA, 'ccv-anyinst', projA), true, 'bound row reads the \'\' bucket');
    assert.equal(__scopeBusyForTests(projB, null, projA), false, 'a foreign project stays idle');
  });

  it('rebind window: a bound anchor also sees its NAME-keyed pre-rebind buckets', () => {
    // The server was bound to O; live PTY S is mid-turn with buckets keyed
    // under S's NAME (produced while S was foreign). The user closes O and the
    // server rebinds to S — S's row now normalizes to ''. Without the name-
    // keyed fallback, S would read IDLE for the rest of its in-flight turn.
    // The probe must check bare `bound` and prefix `bound\0*` for bound rows.
    interceptor.turnStateFor(scopeKeyOf(projB, null)).active = true; // S's name-keyed bucket
    assert.equal(__scopeBusyForTests(projB, null, projB), true, 'bound row sees its own name-keyed bucket');
    // The '' bucket itself must also still work (existing bound buckets).
    interceptor.clearScopeState();
    interceptor.turnStateFor('').active = true;
    assert.equal(__scopeBusyForTests(projB, null, projB), true, 'bound row still reads the \'\' bucket');
  });

  it('rebind window: the \'\' bucket alone does not cross-light a foreign row', () => {
    // A stale '' bucket (from the OLD bound project) must not light a foreign
    // row — the name-keyed fallback only applies to the BOUND row's own name.
    interceptor.turnStateFor('').active = true;
    assert.equal(__scopeBusyForTests(projA, 'ccv-a', ''), false, 'foreign row unaffected by the \'\' bucket');
  });

  it('a project-only anchor matches its own DIRECT project-level bucket', () => {
    // A legacy/older-server row with no instanceKey resolves project-only;
    // its own `project` bucket must hit directly (not just via prefix scan).
    interceptor.turnStateFor(scopeKeyOf(projA, null)).active = true;
    assert.equal(__scopeBusyForTests(projA, null, ''), true, 'project-only anchor, direct project bucket');
    // And a streaming bucket too.
    interceptor.clearScopeState();
    interceptor.streamingStateFor(scopeKeyOf(projA, null)).active = true;
    assert.equal(__scopeBusyForTests(projA, null, ''), true, 'project-only anchor, direct streaming bucket');
  });

  it('project-only bucket scan: an instance-keyed bucket lights a project-only probe', () => {
    // A producer wrote a `project\0instance` bucket (a parallel instance's
    // turn). An anchor WITHOUT an instanceKey must still find it via the
    // prefix scan (the project-only view of a multi-instance workspace).
    interceptor.turnStateFor(scopeKeyOf(projA, 'ccv-foreigninst')).active = true;
    assert.equal(__scopeBusyForTests(projA, null, ''), true, 'prefix scan finds the foreign instance bucket');
    // A DIFFERENT project's instance bucket must NOT leak into the probe.
    interceptor.clearScopeState();
    interceptor.turnStateFor(scopeKeyOf(projB, 'ccv-foreigninst')).active = true;
    assert.equal(__scopeBusyForTests(projA, null, ''), false);
  });

  it('project-only prefix scan also covers the streaming buckets', () => {
    interceptor.streamingStateFor(scopeKeyOf(projA, 'ccv-foreigninst')).active = true;
    assert.equal(__scopeBusyForTests(projA, null, ''), true, 'streaming prefix scan');
    interceptor.clearScopeState();
    interceptor.streamingStateFor(scopeKeyOf(projB, 'ccv-foreigninst')).active = true;
    assert.equal(__scopeBusyForTests(projA, null, ''), false);
  });

  it('never CREATES a scope bucket on read (GET is side-effect free)', async () => {
    // Probe both rows; afterwards the scope maps must be unchanged from before
    // the call (clearScopeState leaves only the two pre-registered BOUND
    // singleton buckets, counts {turn:1, streaming:1}). Use the TOTAL
    // bucket-count seam: active*Scopes() only list ACTIVE buckets, so a probe
    // regression that lazily creates a DORMANT bucket would slip past them.
    interceptor.clearScopeState();
    const before = interceptor.__scopeBucketCountsForTests();
    await callGet();
    const after = interceptor.__scopeBucketCountsForTests();
    assert.deepEqual(after, before, 'the probe must not instantiate a bucket');
  });

  it('bound wiring through the handler: a bound row reads the \'\' bucket end-to-end', async () => {
    // initForWorkspace sets the interceptor's live `_projectName` binding to A,
    // so the handler's probe folds A's row to the '' bucket — this is the only
    // end-to-end coverage of the `_projectName` wiring (the other bound cases
    // use the explicit-bound seam). CCV_PROJECT_DIR must ALSO be dirA so the
    // probe's cwd check sees row A as the bound MAIN (cwd == bound cwd) and
    // folds it to '' — without it the row's cwd (dirA) would differ from
    // process.cwd() and case① would (correctly) classify A as foreign.
    const prevProjDir = process.env.CCV_PROJECT_DIR;
    interceptor.initForWorkspace(dirA, { forceNew: true });
    process.env.CCV_PROJECT_DIR = dirA;
    interceptor.turnStateFor('').active = true;
    try {
      const { status, body } = await callGet();
      assert.equal(status, 200);
      assert.equal(rowFor(body, projA).busy, true, 'bound row A reads the \'\' bucket via the handler');
      assert.equal(rowFor(body, projB).busy, false, 'foreign row B stays idle');
    } finally {
      interceptor.resetWorkspace();
      if (prevProjDir === undefined) delete process.env.CCV_PROJECT_DIR;
      else process.env.CCV_PROJECT_DIR = prevProjDir;
    }
  });

  it('SDK probe: a running getTurnGate reports busy (via the probe seam)', () => {
    // The handler binds the gate fn per request (passed as a parameter — no
    // module state); here the seam exercises the same code path directly with
    // a stubbed gate: a running gate must report busy with no bucket signal.
    const gate = () => ({ exists: true, state: 'running', idle: false });
    assert.equal(__sdkBusyForTests({ cwd: dirA, instanceKey: 'ccv-sdk-a' }, [], [], gate), true);
  });

  it('SDK probe: a definitive non-null gate is AUTHORITATIVE (no bucket OR cross-light)', () => {
    // The SDK turn gate is per-instance and exact. Trusting a non-null gate
    // avoids the false positive where a row lights up because an unrelated
    // producer streams into a bucket the fallback probe would otherwise read.
    // Discriminating fixture: hot the ROW'S OWN project-level bucket — if the
    // implementation ORed the probe instead of trusting the gate, busy would
    // be true and this test fails.
    const gate = () => ({ exists: true, state: 'idle', idle: true });
    assert.equal(__sdkBusyForTests({ cwd: dirA, instanceKey: 'ccv-sdk-a' }, [projA], [], gate), false,
      'authoritative idle gate must not OR the row\'s own turn bucket');
    assert.equal(__sdkBusyForTests({ cwd: dirA, instanceKey: 'ccv-sdk-a' }, [], [projA], gate), false,
      'authoritative idle gate must not OR the row\'s own streaming bucket');
  });

  it('SDK probe: null gate falls back to the bucket probe; a throwing gate degrades to the probe', () => {
    // Null gate (dropped/closed session) → bucket probe decides. dirA is NOT
    // bound here (no bound project in this test env), so its project-level
    // bucket is its own name, not ''.
    assert.equal(__sdkBusyForTests({ cwd: dirA, instanceKey: 'ccv-sdk-a' }, [projA], [], null), true,
      'null gate + active turn bucket → busy');
    assert.equal(__sdkBusyForTests({ cwd: dirA, instanceKey: 'ccv-sdk-a' }, [], [projA], null), true,
      'null gate + active streaming bucket → busy');
    assert.equal(__sdkBusyForTests({ cwd: dirA, instanceKey: 'ccv-sdk-a' }, [], [], null), false,
      'null gate + idle buckets → not busy');
    // A throwing gate is swallowed by reportSwallowed and degrades to the probe
    // (idle buckets here → false) — never propagates.
    const throwing = () => { throw new Error('gate exploded'); };
    assert.equal(__sdkBusyForTests({ cwd: dirA, instanceKey: 'ccv-sdk-a' }, [], [], throwing), false,
      'throwing gate degrades to the bucket probe');
    // A non-function gate value (a partially-mocked / older export shape) is
    // treated as unbound and falls back to the probe — never throws.
    assert.equal(__sdkBusyForTests({ cwd: dirA, instanceKey: 'ccv-sdk-a' }, [], [], 'not-a-function'), false,
      'non-function gate degrades to the bucket probe');
  });

  it('SDK branch in handler: CCV_SDK_MODE=1 with an empty registry keeps PTY rows correct', async () => {
    process.env.CCV_SDK_MODE = '1';
    try {
      const { status, body } = await callGet();
      assert.equal(status, 200);
      // listSdkSessions() is empty here (no real SDK sessions registered), so
      // only PTY rows exist; busy=false with no active scopes.
      for (const row of body.processes) assert.equal(row.busy, false);
    } finally {
      process.env.CCV_SDK_MODE = '0';
    }
  });

  it('SDK row through the handler: the live gate is authoritative over a hot bucket', async () => {
    // End-to-end SDK row: register a real (lazy) SDK session so listSdkSessions
    // returns a row, then call the GET handler. The session's own gate says
    // idle — the row must stay NOT-busy even while the fallback probe would
    // find a hot bucket. Discriminating fixture: hot the ROW'S OWN project-
    // level streaming bucket, so a handler that ORed (or ignored) the gate
    // would return busy=true and fail.
    const dir = join(tmpDir, 'sdkBusyProj');
    mkdirSync(dir, { recursive: true });
    process.env.CCV_SDK_MODE = '1';
    sdk.__setQueryForTests(() => { throw new Error('query should stay lazy'); });
    sdk.initSdkSession(dir, 'sdkBusyProj', {});
    interceptor.streamingStateFor(scopeKeyOf(projectKeyForCwd(dir), null)).active = true;
    try {
      const { status, body } = await callGet();
      assert.equal(status, 200);
      const sdkRow = (body.processes || []).find((p) => p && p.cwd === dir);
      assert.ok(sdkRow, 'SDK session must be listed');
      assert.equal(sdkRow.busy, false, 'authoritative idle gate must not OR the row\'s own hot bucket');
    } finally {
      process.env.CCV_SDK_MODE = '0';
    }
  });

  it('case① end-to-end: two same-basename workspaces in DIFFERENT dirs get SEPARATE busy (no cross-light)', async () => {
    // Bound workspace at /tmp/.../bound/work; foreign at /tmp/.../foreign/work —
    // same basename "work", different parent. Before case① the foreign producer
    // folded to '', so both tabs shared one bucket and cross-lit. After case① the
    // cwd distinction keys the foreign producer to `work\0inst` and the bound one
    // to '' — their busy probes separate.
    const dirBound = join(tmpDir, 'bound', 'work');
    const dirForeign = join(tmpDir, 'foreign', 'work');
    mkdirSync(dirBound, { recursive: true });
    mkdirSync(dirForeign, { recursive: true });
    const projName = projectKeyForCwd(dirBound); // === projectKeyForCwd(dirForeign) === 'work'
    const prevProjDir = process.env.CCV_PROJECT_DIR;
    ptyMgr._resetForTests();
    ptyMgr._setPtyImportForTests(fakePtyImport);
    interceptor.initForWorkspace(dirBound, { forceNew: true });
    process.env.CCV_PROJECT_DIR = dirBound;
    await ptyMgr.spawnClaude(9999, dirBound, [], 'claude');
    await ptyMgr.spawnClaude(9999, dirForeign, [], 'claude');
    const boundRow = ptyMgr.listLivePtys().find((r) => r.cwd === dirBound);
    const foreignRow = ptyMgr.listLivePtys().find((r) => r.cwd === dirForeign);
    try {
      // Bound producer active → bound row busy, foreign row NOT busy.
      interceptor.turnStateFor('').active = true; // bound '' bucket hot
      // Foreign producer's scopeKeyForEntry must NOT collapse to '' (case①).
      const foreignScope = interceptor.scopeKeyForEntry({
        _resumeProject: projName,
        _resumeProjectCwd: dirForeign,
        _ccvInstance: foreignRow.instanceKey,
      });
      assert.notEqual(foreignScope, '', 'foreign same-basename producer does NOT fold to bound bucket');
      assert.equal(foreignScope, `${projName}\0${foreignRow.instanceKey}`, 'foreign keys to project\0instance');
      // Bound producer (cwd == bound cwd) still folds to ''.
      const boundScope = interceptor.scopeKeyForEntry({
        _resumeProject: projName,
        _resumeProjectCwd: dirBound,
        _ccvInstance: boundRow.instanceKey,
      });
      assert.equal(boundScope, '', 'bound MAIN still folds to the bound sentinel');
      // The GET handler separates busy: bound busy=true, foreign busy=false.
      const { body } = await callGet();
      const rows = body.processes || [];
      const bRow = rows.find((r) => r.cwd === dirBound);
      const fRow = rows.find((r) => r.cwd === dirForeign);
      assert.equal(bRow.busy, true, 'bound tab busy when bound producer is active');
      assert.equal(fRow.busy, false, 'foreign tab does NOT cross-light (case① fixed)');

      // Reverse direction (review P1-1): hot the FOREIGN bucket only. Before the
      // rebind-residue guard, the bound row's prefix scan `work\0*` matched the
      // foreign bucket and cross-lit the bound tab. After it, the bound row's
      // rebind scan only matches buckets of the bound workspace's OWN live
      // instances (cwd == boundCwd), so a foreign busy workspace can NOT light
      // the idle bound tab.
      interceptor.clearScopeState(); // reset all buckets
      interceptor.turnStateFor(scopeKeyOf(projName, foreignRow.instanceKey)).active = true; // foreign bucket hot
      const { body: body2 } = await callGet();
      const bRow2 = (body2.processes || []).find((r) => r.cwd === dirBound);
      const fRow2 = (body2.processes || []).find((r) => r.cwd === dirForeign);
      assert.equal(fRow2.busy, true, 'foreign tab busy when foreign producer is active');
      assert.equal(bRow2.busy, false, 'bound tab does NOT cross-light (rebind-residue guard)');

      // Positive half of the residue guard (review P2): a bucket keyed under the
      // bound workspace's OWN live instance IS in boundResidueKeys — the rebind
      // scan must still light the bound row (the set is not merely a blocklist).
      interceptor.clearScopeState(); // reset all buckets
      interceptor.turnStateFor(scopeKeyOf(projName, boundRow.instanceKey)).active = true; // bound own-instance residue hot
      const { body: body3 } = await callGet();
      const bRow3 = (body3.processes || []).find((r) => r.cwd === dirBound);
      const fRow3 = (body3.processes || []).find((r) => r.cwd === dirForeign);
      assert.equal(bRow3.busy, true, 'bound tab lights from its OWN live-instance residue bucket');
      assert.equal(fRow3.busy, false, 'foreign tab not lit by the bound residue bucket');

      // Normalized residue-set compare (review P3): a CCV_PROJECT_DIR spelled with
      // a trailing slash must NOT empty boundResidueKeys — the set build and the
      // probe classification both use normalizeSessionCwd, so the bound row's own
      // live instance is still matched under a non-canonical env spelling.
      interceptor.clearScopeState(); // reset all buckets
      interceptor.turnStateFor(scopeKeyOf(projName, boundRow.instanceKey)).active = true;
      process.env.CCV_PROJECT_DIR = dirBound + '/'; // non-canonical spelling
      const { body: body4 } = await callGet();
      const bRow4 = (body4.processes || []).find((r) => r.cwd === dirBound);
      assert.equal(bRow4.busy, true, 'bound tab still lights under a trailing-slash CCV_PROJECT_DIR spelling');
      process.env.CCV_PROJECT_DIR = dirBound; // restore for the rest of the fixture
    } finally {
      if (prevProjDir === undefined) delete process.env.CCV_PROJECT_DIR;
      else process.env.CCV_PROJECT_DIR = prevProjDir;
      // Reset the live-bound project name too — initForWorkspace(dirBound) above
      // leaves _projectName = 'work', which any test appended after this one
      // would inherit (same reason the earlier test resets it).
      interceptor.resetWorkspace();
    }
  });
});

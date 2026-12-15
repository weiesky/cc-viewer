import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Isolation: LOG_DIR/CLAUDE_CONFIG_DIR must be set BEFORE importing findcc-derived modules.
const __isoDir = mkdtempSync(join(tmpdir(), 'ccv-imsup-'));
process.env.CCV_LOG_DIR = __isoDir;
process.env.CLAUDE_CONFIG_DIR = __isoDir;

const { acquireImLock, updateImLockPort, clearImLock, getImLiveness, imDir } = await import('../server/lib/im/im-lock.js');
const pm = await import('../server/lib/im/im-process-manager.js');

// listPlatforms() is a static registry that always includes 'dingtalk' — tests drive the
// supervisor for that id with an INJECTED liveness fn, so no real worker/HTTP is involved.
const ID = 'dingtalk';
const fakeSpawn = (records) => (cmd, args, options) => { records.push({ cmd, args, options }); return { pid: 4242, unref() {} }; };
const wipe = () => { try { rmSync(imDir(ID), { recursive: true, force: true }); } catch { /* noop */ } };

let liveState; // per-test mutable liveness result
const liveness = async () => liveState;
const readyConnected = { state: 'ready', connected: true, restartRecommended: false, lock: { pid: 4242 } };

beforeEach(() => {
  pm.__resetImSupervisorForTests();
  pm.__resetImRuntimeForTests();
  wipe();
  liveState = readyConnected;
});

after(() => {
  pm.__resetImSupervisorForTests();
  pm.__resetImRuntimeForTests();
  wipe();
  rmSync(__isoDir, { recursive: true, force: true });
});

describe('supervisorTickOnce triggers', () => {
  it('restarts after deadTicks consecutive dead readings, with reason dead', async () => {
    pm.markImRunning(ID, true);
    liveState = { state: 'dead', lock: null };
    let a1 = await pm.supervisorTickOnce({ liveness });
    assert.deepEqual(a1, [], 'a single dead reading is not enough');
    const spawns = [];
    const a2 = await pm.supervisorTickOnce({ liveness, spawnImpl: fakeSpawn(spawns), killImpl: () => {}, isAlive: () => false });
    assert.deepEqual(a2.map((a) => a.reason), ['dead']);
    assert.equal(spawns.length, 1, 'the worker must be respawned');
    assert.equal(pm.isImRunning(ID), true);
  });

  it('restarts after hungTicks consecutive hung readings', async () => {
    pm.markImRunning(ID, true);
    liveState = { state: 'hung', lock: { pid: 4242 } };
    const spawns = [];
    const opts = { liveness, spawnImpl: fakeSpawn(spawns), killImpl: () => {}, isAlive: () => false };
    await pm.supervisorTickOnce(opts);
    await pm.supervisorTickOnce(opts);
    assert.equal(spawns.length, 0, 'two hung readings are below the threshold');
    const acts = await pm.supervisorTickOnce(opts);
    assert.equal(spawns.length, 1);
    assert.deepEqual(acts.map((a) => a.reason), ['hung']);
  });

  it('restarts immediately when the worker reports restartRecommended (bridge self-heal exhausted)', async () => {
    pm.markImRunning(ID, true);
    liveState = { state: 'ready', connected: false, restartRecommended: true, lock: { pid: 4242 } };
    const spawns = [];
    const acts = await pm.supervisorTickOnce({ liveness, spawnImpl: fakeSpawn(spawns), killImpl: () => {}, isAlive: () => false });
    assert.deepEqual(acts.map((a) => a.reason), ['exhausted']);
    assert.equal(spawns.length, 1);
  });

  it('does NOT restart an exhausted worker that already reconnected (trigger requires still-down)', async () => {
    pm.markImRunning(ID, true);
    liveState = { state: 'ready', connected: true, restartRecommended: true, lock: { pid: 4242 } };
    const spawns = [];
    const acts = await pm.supervisorTickOnce({ liveness, spawnImpl: fakeSpawn(spawns), killImpl: () => {}, isAlive: () => false });
    assert.deepEqual(acts, [], 'a live link must not be restarted even while exhausted is still reported');
    assert.equal(spawns.length, 0);
  });

  it('a healthy worker is never restarted; healthy streaks reset the restart budget', async () => {
    pm.markImRunning(ID, true);
    const spawns = [];
    const opts = { liveness, spawnImpl: fakeSpawn(spawns), killImpl: () => {}, isAlive: () => false };
    for (let i = 0; i < 6; i++) await pm.supervisorTickOnce(opts);
    assert.equal(spawns.length, 0);
  });

  it('skips platforms this process does not manage (isImRunning false) and clears their state', async () => {
    liveState = { state: 'dead', lock: null };
    const spawns = [];
    const acts = await pm.supervisorTickOnce({ liveness, spawnImpl: fakeSpawn(spawns) });
    assert.deepEqual(acts, []);
    assert.equal(spawns.length, 0);
  });
});

describe('supervisor cooldown / backoff', () => {
  it('suppresses re-restarts inside the cooldown window, then allows them', async () => {
    pm.markImRunning(ID, true);
    liveState = { state: 'ready', connected: false, restartRecommended: true, lock: { pid: 4242 } };
    let now = 1_000_000;
    const nowFn = () => now;
    const spawns = [];
    const opts = { liveness, now: nowFn, spawnImpl: fakeSpawn(spawns), killImpl: () => {}, isAlive: () => false };
    const a1 = await pm.supervisorTickOnce(opts);
    assert.equal(a1.length, 1);
    const a2 = await pm.supervisorTickOnce(opts); // inside the 60s cooldown
    assert.deepEqual(a2, [], 'cooldown must suppress an immediate re-restart');
    now += 61_000; // past the first cooldown
    const a3 = await pm.supervisorTickOnce(opts);
    assert.equal(a3.length, 1);
    assert.equal(spawns.length, 2);
  });

  it('healthy streaks reset the restart budget AND the stale cooldown', async () => {
    pm.markImRunning(ID, true);
    const spawns = [];
    let now = 1_000_000;
    const nowFn = () => now;
    const opts = () => ({ liveness, now: nowFn, spawnImpl: fakeSpawn(spawns), killImpl: () => {}, isAlive: () => false });
    // Failure era: two restarts (restarts=2, cooldown escalates 60s → 120s).
    liveState = { state: 'ready', connected: false, restartRecommended: true, lock: { pid: 4242 } };
    const a1 = await pm.supervisorTickOnce(opts());
    assert.equal(a1.length, 1);
    now += 61_000;
    const a2 = await pm.supervisorTickOnce(opts());
    assert.equal(a2.length, 1);
    assert.equal(spawns.length, 2);
    // Healthy era: 4 connected ticks reset the budget and the cooldown.
    liveState = { state: 'ready', connected: true, restartRecommended: false, lock: { pid: 4242 } };
    now += 30_000;
    for (let i = 0; i < 4; i++) await pm.supervisorTickOnce(opts());
    // Fresh failure era: the next restart must use backoff[0] (60s), not be blocked by the
    // old 120s+ cooldown nor escalate to 300s.
    liveState = { state: 'ready', connected: false, restartRecommended: true, lock: { pid: 4242 } };
    now += 5_000;
    const a3 = await pm.supervisorTickOnce(opts());
    assert.equal(a3.length, 1, 'a fresh-era failure must restart immediately (no stale cooldown)');
    assert.equal(spawns.length, 3);
    // ...and its cooldown is 60s again: a re-failure at +61s restarts, at +119s would be blocked if it were 120s.
    now += 61_000;
    const a4 = await pm.supervisorTickOnce(opts());
    assert.equal(a4.length, 1, 'cooldown after a budget-reset restart is the first step (60s)');
  });
});

describe('supervised restart re-check (race with user lifecycle ops)', () => {
  it('vetoes the restart when the re-probe inside the serialized op shows recovery', async () => {
    pm.markImRunning(ID, true);
    let probeCalls = 0;
    const exhaustedThenRecover = async () => {
      probeCalls++;
      // First call = the tick's probe (exhausted, still down); second = the in-op re-probe (recovered).
      return probeCalls === 1
        ? { state: 'ready', connected: false, restartRecommended: true, lock: { pid: 4242 } }
        : { state: 'ready', connected: true, restartRecommended: false, lock: { pid: 4242 } };
    };
    const spawns = [];
    const acts = await pm.supervisorTickOnce({ liveness: exhaustedThenRecover, spawnImpl: fakeSpawn(spawns) });
    assert.deepEqual(acts, [], 'a vetoed restart is not an action');
    assert.equal(spawns.length, 0, 'the in-op re-probe must veto the kill');
    assert.equal(pm.isImRunning(ID), true);
  });

  it('does not touch the worker while a user-driven lifecycle op is in flight', async () => {
    pm.markImRunning(ID, true);
    liveState = { state: 'dead', lock: null };
    // Occupy the chain with a user restart; deadTicks:1 means ONLY the opInFlight guard can
    // suppress the action (with default deadTicks:2 the test would be vacuous).
    const slowSpawn = () => ({ pid: 4242, unref() {} });
    const p = pm.restartImProcess(ID, { spawnImpl: slowSpawn, killImpl: () => {}, isAlive: () => false, timeoutMs: 50, pollIntervalMs: 5 });
    assert.equal(pm.isImOpInFlight(ID), true, 'the restart must be visible as in flight');
    const acts = await pm.supervisorTickOnce({ liveness, deadTicks: 1 });
    assert.deepEqual(acts, [], 'the tick must yield to the in-flight op');
    await p;
  });
});

describe('restartImProcess serialization', () => {
  it('runs stop then spawn, and serializes concurrent restarts for the same id', async () => {
    const order = [];
    // isAlive true + a live lock → SIGTERM path; killImpl clears the lock so the poll loop exits.
    const killThenRelease = () => { order.push('kill'); clearImLock(ID); };
    const spawnImpl = () => { order.push('spawn'); return { pid: 4242, unref() {} }; };
    const opts = () => ({ killImpl: killThenRelease, spawnImpl, isAlive: () => true, timeoutMs: 500, pollIntervalMs: 5 });
    acquireImLock(ID, { pid: 4242 });
    await pm.restartImProcess(ID, opts());
    acquireImLock(ID, { pid: 4242 }); // re-arm the lock for the second restart
    await pm.restartImProcess(ID, opts());
    assert.deepEqual(order, ['kill', 'spawn', 'kill', 'spawn'], 'each restart is stop→spawn');
    // Concurrency: two restarts at once must chain, never interleave kill/spawn of different rounds.
    order.length = 0;
    acquireImLock(ID, { pid: 4242 });
    const chainedSpawn = () => { order.push('spawn'); acquireImLock(ID, { pid: 4242 }); return { pid: 4242, unref() {} }; };
    await Promise.all([
      pm.restartImProcess(ID, { ...opts(), spawnImpl: chainedSpawn }),
      pm.restartImProcess(ID, { ...opts(), spawnImpl: chainedSpawn }),
    ]);
    assert.deepEqual(order, ['kill', 'spawn', 'kill', 'spawn'], 'two restarts must chain, not interleave');
    clearImLock(ID);
  });
});

describe('restartRecommended plumbing through getImLiveness', () => {
  it('carries restartRecommended on the ready result (and defaults false when absent)', async () => {
    acquireImLock(ID, { pid: process.pid });
    updateImLockPort(ID, 9);
    const live = await getImLiveness(ID, {
      probe: async () => ({ ok: true, connected: true, pid: process.pid, restartRecommended: true }),
    });
    assert.equal(live.state, 'ready');
    assert.equal(live.restartRecommended, true);
    const live2 = await getImLiveness(ID, {
      probe: async () => ({ ok: true, connected: true, pid: process.pid }),
    });
    assert.equal(live2.restartRecommended, false);
    clearImLock(ID);
  });
});

describe('startImSupervisor / stopImSupervisor', () => {
  it('start is idempotent and stop is safe to call twice', () => {
    pm.startImSupervisor({ tickMs: 60_000 });
    pm.startImSupervisor({ tickMs: 60_000 }); // second start is a no-op
    pm.stopImSupervisor();
    pm.stopImSupervisor(); // idempotent stop
    assert.ok(true);
  });
});

describe('P1 regressions — supervision survives reads; teardown spares adopted workers', () => {
  it('P1-A: a status read observing a dead worker does NOT defeat the supervisor restart', async () => {
    pm.markImRunning(ID, true); // this process manages the worker
    liveState = { state: 'dead', lock: null };
    // The 5s UI poll hits getImProcessStatus, which (before the fix) called
    // markImRunning(id, false) and stripped supervision so deadTicks never reached 2.
    await pm.getImProcessStatus(ID, { liveness });
    assert.equal(pm.isImRunning(ID), true, 'a read must not strip supervision of a dead worker');
    const spawns = [];
    const opts = { liveness, spawnImpl: fakeSpawn(spawns), killImpl: () => {}, isAlive: () => false };
    await pm.supervisorTickOnce(opts); // dead tick 1
    const acts = await pm.supervisorTickOnce(opts); // dead tick 2 → restart
    assert.deepEqual(acts.map((a) => a.reason), ['dead'], 'supervisor still restarts the dead worker');
    assert.equal(spawns.length, 1);
  });

  it('P1-B: teardown stops only spawned workers and never tombstones an adopted one', async () => {
    // Seed a live lock file for each (write directly with a distinct fake pid so stopImProcess
    // attempts a kill on that pid). 'dingtalk' adopted (shared), 'feishu' spawned (own).
    const { writeFileSync, mkdirSync } = await import('node:fs');
    const seedLock = (id, pid) => {
      mkdirSync(imDir(id), { recursive: true });
      writeFileSync(join(imDir(id), 'im.lock'), JSON.stringify({ pid, port: null, startedAt: new Date().toISOString() }));
    };
    const adoptedPid = 9001;
    const spawnedPid = 9002;
    seedLock('dingtalk', adoptedPid);
    seedLock('feishu', spawnedPid);
    pm.markImRunning('dingtalk', true, 'adopted'); // shared worker owned by another instance
    pm.markImRunning('feishu', true, 'spawned');   // this process's own worker
    const killedPids = [];
    const dead = new Set();
    await pm.stopAllImProcesses({
      killImpl: (pid) => { killedPids.push(pid); dead.add(pid); }, // SIGTERM kills it
      isAlive: (pid) => !dead.has(pid),
      timeoutMs: 5,
      pollIntervalMs: 1,
    });
    assert.deepEqual(killedPids, [spawnedPid], 'only the spawned worker is stopped on teardown');
    assert.equal(pm.isImStopped('dingtalk'), false, 'no user-stop tombstone for an adopted worker');
    assert.equal(pm.isImStopped('feishu'), false, 'teardown never writes the user-stop tombstone');
    clearImLock('dingtalk');
    clearImLock('feishu');
  });
});

import { it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let queue, store, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ccv-compact-'));
  process.env.CCV_LOG_DIR = process.env.CLAUDE_CONFIG_DIR = dir;
  queue = await import('../server/lib/chat-queue.js');
  store = await import('../server/lib/queue-store.js');
});
afterEach(() => queue.__resetForTests());
after(() => rmSync(dir, { recursive: true, force: true }));

const target = { instanceKey: 'ccv-abc', sessionId: 'first', project: 'work', cwd: '/a/work' };
const hook = { ...target, source: 'compact', get ts() { return Date.now(); } };
const command = '/compact handoff';
const continuation = '[cc-viewer:compact-continue] resume';

function setup(t, overrides = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const controller = new AbortController();
  const events = [], writes = [], pastes = [], frames = [], results = [];
  let busy = true;
  const deps = {
    isStreaming: () => false, isStreamingFor: () => false, isTurnActiveFor: () => busy,
    getPtyKindFor: () => 'claude', getPtyKind: () => 'claude',
    clearTurnActiveFor: a => { events.push(a.instanceKey); busy = false; },
    isAutoTargetLive: a => Object.keys(target).every(k => a[k] === target[k]),
    writeToPtyFor: (data, a) => { writes.push([data, a]); return true; },
    writeToPtySequentialFor: (chunks, done, opts, a) => {
      pastes.push([chunks[0].slice(6, -6), opts.strict, a.instanceKey]);
      opts.onSubmitted?.();
      done(true);
    },
    broadcastWs: (...args) => frames.push(args),
    ...overrides,
  };
  queue.initChatQueue(deps);
  const options = {
    command, continuation, shouldContinue: true, isCurrent: () => true, signal: controller.signal,
    onPhase: p => events.push(p), onFinish: r => results.push(r),
  };
  return { options, controller, results, events, writes, pastes, frames, deps,
    start: () => queue.startAutoCompaction(target, options), tick: () => { t.mock.timers.tick(50); t.mock.timers.tick(100); } };
}

it('interrupts and clears only the owner, then drains on compact without a Stop or second ESC', t => {
  const r = setup(t);
  assert.equal(r.start().ok, true);
  assert.deepEqual(queue.getSnapshot(), []);
  assert.ok(!store.loadQueueStore('pty', null).dispatch);
  r.tick();
  assert.deepEqual(r.writes.map(([text]) => text), ['\x1b[I', '\x1b']);
  assert.ok(r.writes.every(([, a]) => a.instanceKey === target.instanceKey && a.strict));
  assert.deepEqual(r.events, [target.instanceKey, 'compacting']);
  for (const wrong of [{ agentId: 'sub' }, { sessionId: 'other' }, { source: 'resume' }, { instanceKey: undefined }, { cwd: '/b/work' }, { ts: 1 }, { ts: undefined }]) {
    queue.onAutoCompactionSessionStart({ ...hook, ...wrong });
  }
  assert.deepEqual(r.pastes, [[command, true, target.instanceKey]]);
  queue.onAutoCompactionSessionStart(hook);
  queue.onAutoCompactionSessionStart(hook);
  assert.deepEqual(r.pastes[1], [continuation, true, target.instanceKey]);
  assert.equal(r.pastes.length, 2);
  assert.equal(r.writes.length, 2);
  assert.deepEqual(r.results, [{ ok: true }]);
  assert.deepEqual(r.frames, []);
});

it('preserves queued user FIFO, hides the continuation on disk and in snapshots', t => {
  const r = setup(t);
  queue.enqueue('first', target);
  queue.enqueue('second', target);
  r.start();
  r.tick();
  queue.onTurnEnd();
  assert.equal(r.pastes.length, 1);
  queue.onAutoCompactionSessionStart(hook);
  r.tick();
  assert.deepEqual(queue.getSnapshot().map(item => item.text), ['second']);
  assert.doesNotMatch(JSON.stringify(store.loadQueueStore('pty', null)), /compact/);
  queue.onTurnEnd();
  queue.onTurnEnd();
  assert.deepEqual(r.pastes.map(([s]) => s), [command, 'first', 'second', continuation]);
  assert.doesNotMatch(JSON.stringify(r.frames), /compact/);
});

it('ignores ordinary manual or reminder compact success and skips continuation for an idle target', t => {
  const r = setup(t, { isTurnActiveFor: () => false });
  queue.onAutoCompactionSessionStart(hook);
  assert.deepEqual(r.pastes, []);
  r.start();
  queue.onAutoCompactionSessionStart(hook);
  assert.deepEqual(r.pastes.map(([s]) => s), [command]);
  assert.deepEqual(r.results, [{ ok: true }]);
});

it('fails closed on a changed target in the focus-to-ESC gap', t => {
  const r = setup(t);
  assert.equal(queue.startAutoCompaction({ ...target, sessionId: 'stale' }, r.options).ok, false);
  r.start();
  r.deps.isAutoTargetLive = () => false;
  r.tick();
  assert.equal(r.writes.length, 1);
  assert.deepEqual(r.pastes, []);
  assert.equal(r.results[0].ok, false);
});

it('does not requeue failures or keep the single slot after timeout', t => {
  const r = setup(t, { writeToPtyFor: () => false });
  r.start();
  assert.equal(r.results[0].ok, false);
  assert.deepEqual(queue.getSnapshot(), []);
  r.deps.writeToPtyFor = () => true;
  r.deps.isStreamingFor = () => true;
  r.start();
  r.tick();
  t.mock.timers.tick(3000);
  assert.equal(r.results[1].reason, 'idle-timeout');
  assert.deepEqual(queue.getSnapshot(), []);
});

for (const action of ['abort', 'clear', 'stop']) {
  it('cancels undelivered continuation on ' + action, t => {
    const r = setup(t);
    r.start();
    r.tick();
    if (action === 'abort') r.controller.abort();
    if (action === 'clear') queue.clear(target);
    if (action === 'stop') queue.stop();
    queue.onAutoCompactionSessionStart(hook);
    assert.equal(r.results[0].ok, false);
    queue.enqueue('next', target);
    queue.onTurnEnd();
    assert.deepEqual(r.pastes.map(([s]) => s), [command, 'next']);
  });
}

it('keeps a fast hook until the write succeeds and never acts on a failed write', t => {
  let complete;
  const r = setup(t, { writeToPtySequentialFor: (_, done, opts) => { opts.onSubmitted(); complete = done; } });
  r.start();
  r.tick();
  queue.onAutoCompactionSessionStart(hook);
  assert.ok(!r.events.includes('continue-queued'));
  complete(false);
  assert.equal(r.results[0].reason, 'write-failed');
  assert.deepEqual(queue.getSnapshot(), []);
});

it('manual compact after the forced command cannot confirm a continuation', async t => {
  const r = setup(t);
  r.start();
  r.tick();
  assert.equal((await queue.injectCommand('/compact manual', target)).ok, true);
  queue.onAutoCompactionSessionStart(hook);
  assert.deepEqual(r.pastes.map(([s]) => s), [command, '/compact manual']);
  assert.equal(r.results[0].reason, 'manual-compact');
});

it('send-now cancels a forced command even while waiting for the ESC timer', t => {
  const r = setup(t);
  const item = queue.enqueue('mine', target);
  r.start();
  r.deps.isTurnActiveFor = () => false;
  assert.equal(queue.sendNow(item.id, target), true);
  r.tick();
  queue.onAutoCompactionSessionStart(hook);
  assert.deepEqual(r.pastes.map(([s]) => s), ['mine']);
  assert.equal(r.results[0].reason, 'send-now');
});

it('restored send-now cancels the flow on the receiving instance', t => {
  const r = setup(t);
  writeFileSync(join(dir, 'chat-queue-pty.4194304.json'), JSON.stringify({
    v: 1, mode: 'pty', savedAt: Date.now(), owner: { pid: 4194304, startedAt: Date.now() },
    items: [{ id: 'q_old', text: 'restored work', ts: Date.now(), anchor: { project: target.project, instanceKey: 'old' } }],
  }));
  queue.hydrateRestoredQueue();
  r.start();
  r.tick();
  assert.equal(queue.sendRestoredNow('q_old', target), true);
  queue.onAutoCompactionSessionStart(hook);
  assert.deepEqual(r.pastes.map(([s]) => s), [command, 'restored work']);
  assert.equal(r.results[0].reason, 'send-now');
});

it('a new queued user prompt supersedes continuation and waits for compaction', t => {
  const r = setup(t);
  r.start();
  r.tick();
  queue.enqueue('new work', target);
  assert.deepEqual(r.pastes.map(([s]) => s), [command]);
  queue.onAutoCompactionSessionStart(hook);
  queue.onTurnEnd();
  assert.deepEqual(r.pastes.map(([s]) => s), [command, 'new work']);
});

// Exercise actual routing and both 250ms settle gaps. Stub only the native PTY.
async function setupPty(t) {
  const pm = await import('../server/pty-manager.js');
  const written = [];
  pm._setPtyImportForTests(() => ({
    spawn: () => ({ write: data => written.push(data), onData() {}, onExit() {}, kill() {} }),
  }));
  t.after(() => { pm._resetForTests(); pm._setPtyImportForTests(null); });
  await pm.spawnClaude(9000, dir, [], '/mock/claude');
  const { instanceKey } = pm.listLivePtys()[0];
  const owner = { ...target, instanceKey, cwd: dir };
  const r = setup(t, {
    onPtyInput: pm.onPtyInput, writeToPtyFor: pm.writeToPtyFor,
    writeToPtySequentialFor: pm.writeToPtySequentialFor,
    isAutoTargetLive: a => a.instanceKey === instanceKey,
  });
  assert.equal(queue.startAutoCompaction(owner, r.options).ok, true);
  r.tick();
  assert.deepEqual(written, ['\x1b[I', '\x1b', '\x1b[200~' + command + '\x1b[201~']);
  return {
    ...r, pm, written, owner, settle: () => t.mock.timers.tick(250),
    compact: () => queue.onAutoCompactionSessionStart({ ...hook, ...owner }),
  };
}

it('a same-session hook in the paste-to-Enter gap cannot confirm or submit the command', async t => {
  const r = await setupPty(t);
  r.compact();
  r.settle();
  assert.equal(r.results[0].reason, 'unrelated-compact');
  assert.equal(r.written.length, 3);
});

it('accepts a hook after Enter but waits for completion and ignores focus reports', async t => {
  const r = await setupPty(t);
  r.pm.writeToPty('\x1b[O');
  r.settle();
  assert.equal(r.written.at(-1), '\r');
  r.compact();
  assert.equal(r.events.includes('continue-queued'), false);
  r.settle();
  assert.equal(r.written.at(-1), '\x1b[200~' + continuation + '\x1b[201~');
  r.settle();
  r.settle();
  assert.deepEqual(r.results, [{ ok: true }]);
});

it('input in a sibling PTY with the same cwd leaves the original flow intact', async t => {
  const r = await setupPty(t);
  r.settle();
  await r.pm.spawnClaude(9000, dir, [], '/mock/claude');
  const active = r.pm.listLivePtys().find(p => p.isActive);
  assert.notEqual(active.instanceKey, r.owner.instanceKey);
  r.pm.writeToPty('sibling');
  r.compact();
  r.settle();
  assert.equal(r.written.at(-1), '\x1b[200~' + continuation + '\x1b[201~');
});

for (const input of ['direct', 'routed', 'paste', 'routed-paste']) {
  it('cancels on competing PTY input after submission via ' + input, async t => {
    const r = await setupPty(t);
    r.settle();
    if (input === 'direct') r.pm.writeToPty('a');
    if (input === 'routed') r.pm.writeToPtyFor('\x1b', r.owner);
    if (input === 'paste') r.pm.writeToPtySequential(['/compact manual', '\r']);
    if (input === 'routed-paste') r.pm.writeToPtySequentialFor(['/compact manual', '\r'], null, {}, r.owner);
    r.compact();
    r.settle();
    assert.equal(r.results[0].reason, 'user-input');
    assert.equal(r.events.includes('continue-queued'), false);
  });
}

it('aborting with the continuation behind user work removes only the hidden item', t => {
  const r = setup(t);
  queue.enqueue('first', target);
  queue.enqueue('second', target);
  r.start();
  r.tick();
  queue.onAutoCompactionSessionStart(hook);
  r.controller.abort();
  queue.onTurnEnd();
  queue.onTurnEnd();
  assert.deepEqual(r.pastes.map(([s]) => s), [command, 'first', 'second']);
});

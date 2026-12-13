/**
 * chat-queue-edit.test.js — unit tests for chat-queue.js update() (in-place text edit).
 *
 * Conventions mirror chat-queue.test.js: env pointed at a private mkdtemp BEFORE the dynamic
 * import; fake deps injected (no node-pty); state.streaming=true parks items so no rescue drain
 * fires. update() must preserve FIFO position, id, ts and anchor; reject the dispatch slot and
 * scope/cwd mismatches; and re-sanitize/cap exactly like enqueue().
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let tmpDir;
let cq;

before(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'ccv-chat-queue-edit-'));
  process.env.CCV_LOG_DIR = tmpDir;
  process.env.CLAUDE_CONFIG_DIR = tmpDir;
  cq = await import('../server/lib/chat-queue.js');
});

after(() => {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  cq.__resetForTests();
});

function makeDeps() {
  const calls = { write: [], seq: [] };
  const broadcasts = [];
  const state = { streaming: true, pending: false, ptyKind: 'claude', external: false, seqOk: true, holdSeq: false, pendingComplete: null };
  const deps = {
    writeToPty: (d) => calls.write.push(d),
    writeToPtyFor: (d) => { calls.write.push(d); return true; },
    writeToPtySequential: (chunks, onComplete) => {
      calls.seq.push(chunks);
      if (state.holdSeq) { state.pendingComplete = onComplete; return; }
      if (onComplete) onComplete(state.seqOk);
    },
    writeToPtySequentialFor: (chunks, onComplete) => {
      calls.seq.push(chunks);
      if (state.holdSeq) { state.pendingComplete = onComplete; return; }
      if (onComplete) onComplete(state.seqOk);
    },
    getPtyKind: () => state.ptyKind,
    getPtyKindFor: () => state.ptyKind,
    isStreaming: () => state.streaming,
    isStreamingFor: () => state.streaming,
    isTurnActiveFor: () => state.streaming,
    hasLivePtyFor: () => true,
    hasPendingApproval: () => state.pending,
    hasExternalInjection: () => state.external,
    broadcastWs: (msg) => { broadcasts.push(msg); },
  };
  return { deps, calls, state, broadcasts };
}

const A = { project: 'proj-a', sessionId: 'sess-a', instanceKey: 'inst-a' };
const B = { project: 'proj-b', sessionId: 'sess-b', instanceKey: 'inst-b' };

const ids = (snap) => snap.map((i) => i.id);

describe('chat-queue update(): lifecycle guards', () => {
  it('no-ops safely before initChatQueue', () => {
    assert.equal(cq.update('q_nope', 'x'), false);
  });
});

describe('chat-queue update(): in-place edit', () => {
  it('edits text in place, preserving FIFO order, id and ts', () => {
    const { deps } = makeDeps();
    cq.initChatQueue(deps);
    const a = cq.enqueue('first', A);
    const b = cq.enqueue('second', A);
    const ok = cq.update(a.id, 'first edited', A);
    assert.equal(ok, true);
    const snap = cq.getSnapshot(A);
    assert.deepEqual(ids(snap), [a.id, b.id], 'order preserved');
    assert.equal(snap[0].text, 'first edited');
    assert.equal(snap[0].id, a.id, 'id preserved');
    assert.equal(snap[0].ts, a.ts, 'ts preserved');
    assert.equal(snap[1].text, 'second', 'sibling untouched');
  });

  it('sanitizes control bytes and trims like enqueue', () => {
    const { deps } = makeDeps();
    cq.initChatQueue(deps);
    const a = cq.enqueue('hello', A);
    const ok = cq.update(a.id, '  hi\x1b[201~ there\r\n', A);
    assert.equal(ok, true);
    assert.equal(cq.getSnapshot(A)[0].text, 'hi there');
  });

  it('rejects empty / whitespace-only edits', () => {
    const { deps } = makeDeps();
    cq.initChatQueue(deps);
    const a = cq.enqueue('keep me', A);
    assert.equal(cq.update(a.id, '', A), false);
    assert.equal(cq.update(a.id, '   \n  ', A), false);
    assert.equal(cq.getSnapshot(A)[0].text, 'keep me', 'text unchanged');
  });

  it('rejects over-cap edits for normal items but exempts strictAnchor', () => {
    const qsMax = 20000;
    const { deps } = makeDeps();
    cq.initChatQueue(deps);
    const normal = cq.enqueue('n', A);
    const strict = cq.enqueue('s', { ...A, strictAnchor: true });
    const tooLong = 'x'.repeat(qsMax + 1);
    assert.equal(cq.update(normal.id, tooLong, A), false, 'normal item over cap rejected');
    assert.equal(cq.getSnapshot(A).find((i) => i.id === normal.id).text, 'n');
    assert.equal(cq.update(strict.id, tooLong, A), true, 'strictAnchor exempt from the cap');
    assert.equal(cq.getSnapshot(A).find((i) => i.id === strict.id).text, tooLong);
  });

  it('write-throughs the edited text to disk', async () => {
    const qs = await import('../server/lib/queue-store.js');
    const { deps } = makeDeps();
    cq.initChatQueue(deps);
    const a = cq.enqueue('before', { project: 'proj' });
    assert.equal(cq.update(a.id, 'after', { project: 'proj' }), true);
    const onDisk = qs.loadQueueStore('pty', null);
    assert.equal(onDisk.items[0].text, 'after', 'persisted edited text');
  });
});

describe('chat-queue update(): dispatch + scope guards', () => {
  it('rejects editing the dispatching item and rebroadcasts it', () => {
    const { deps, state, broadcasts } = makeDeps();
    cq.initChatQueue(deps);
    const a = cq.enqueue('head', A);
    cq.enqueue('tail', A);
    // Freeze the in-flight dispatch: sendNow holds the write, leaving `a` in the dispatch slot.
    state.holdSeq = true;
    state.streaming = false;
    assert.equal(cq.sendNow(a.id, A), true);
    assert.equal(cq.update(a.id, 'changed', A), false, 'dispatching item cannot be edited');
    const last = broadcasts.at(-1);
    assert.equal(last.type, 'queue-state');
    assert.equal(last.items.find((i) => i.id === a.id).status, 'dispatching');
    assert.equal(cq.getSnapshot(A).find((i) => i.id === a.id).text, 'head', 'text unchanged');
    state.pendingComplete && state.pendingComplete(true);
  });

  it('refuses a cross-scope edit and rebroadcasts the item untouched', () => {
    const { deps, broadcasts } = makeDeps();
    cq.initChatQueue(deps);
    const a = cq.enqueue('mine', A);
    const ok = cq.update(a.id, 'hijacked', B);
    assert.equal(ok, false, 'cross-project edit refused');
    assert.equal(cq.getSnapshot(A)[0].text, 'mine', 'text unchanged');
    const last = broadcasts.at(-1);
    assert.equal(last.items.find((i) => i.id === a.id).text, 'mine');
  });

  it('returns false for an unknown id', () => {
    const { deps } = makeDeps();
    cq.initChatQueue(deps);
    cq.enqueue('something', A);
    assert.equal(cq.update('q_missing', 'x', A), false);
  });
});

describe('chat-queue update(): restored (restart-parked) items', () => {
  async function seedRestored(item) {
    const findcc = await import('../findcc.js');
    const { writeFileSync } = await import('node:fs');
    const deadPid = 4194304;
    writeFileSync(join(findcc.LOG_DIR, `chat-queue-pty.${deadPid}.json`), JSON.stringify({
      v: 1, mode: 'pty', savedAt: Date.now(), owner: { pid: deadPid, startedAt: Date.now() },
      items: [item], dispatch: null,
    }));
  }

  it('edits a restored item in place and keeps it parked + restored', async () => {
    await seedRestored({ id: 'q_r', text: 'from before crash', ts: Date.now(), anchor: { project: 'proj' } });
    const { deps, state, calls } = makeDeps();
    state.streaming = false;
    cq.initChatQueue(deps);
    cq.hydrateRestoredQueue();
    assert.equal(cq.isRestored('q_r'), true);
    assert.equal(cq.update('q_r', 'edited after restart', { project: 'proj' }), true);
    const snap = cq.getSnapshot();
    assert.equal(snap.length, 1);
    assert.equal(snap[0].text, 'edited after restart');
    assert.equal(snap[0].restored, true, 'still surfaced as restored');
    assert.equal(snap[0].status, 'queued');
    // Still parked: a turn-end must NOT auto-inject it.
    cq.onTurnEnd();
    assert.equal(calls.seq.length, 0, 'restored item never auto-drained after edit');
  });

  it('refuses a same-basename different-workspace edit (cwd guard)', async () => {
    await seedRestored({ id: 'q_w', text: 'for work A only', ts: Date.now(), anchor: { project: 'work', cwd: '/a/work' } });
    const { deps, state, calls } = makeDeps();
    state.streaming = false;
    deps.cwdForAnchor = (anchor) => (anchor && anchor.instanceKey === 'ccv-bview') ? '/b/work' : undefined;
    cq.initChatQueue(deps);
    cq.hydrateRestoredQueue();
    const ok = cq.update('q_w', 'hijacked', { project: 'work', instanceKey: 'ccv-bview' });
    assert.equal(ok, false, 'cross-workspace edit refused');
    assert.equal(cq.getSnapshot().find((i) => i.id === 'q_w').text, 'for work A only');
    assert.equal(calls.seq.length, 0);
  });

  it('rejects over-cap edits on restored items', async () => {
    await seedRestored({ id: 'q_c', text: 'short', ts: Date.now(), anchor: { project: 'proj' } });
    const { deps, state } = makeDeps();
    state.streaming = false;
    cq.initChatQueue(deps);
    cq.hydrateRestoredQueue();
    assert.equal(cq.update('q_c', 'x'.repeat(20001), { project: 'proj' }), false);
    assert.equal(cq.getSnapshot().find((i) => i.id === 'q_c').text, 'short');
  });
});

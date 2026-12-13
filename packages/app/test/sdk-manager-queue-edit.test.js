/**
 * sdk-manager-queue-edit.test.js — unit tests for sdk-manager.js updateQueued()
 * (in-place re-edit of a queued message).
 *
 * Mirrors sdk-manager-query.test.js conventions: env pointed at a private mkdtemp BEFORE the
 * dynamic import; __setQueryForTests injects a resident fake query (no network); a gated first
 * turn holds the session busy so subsequent sendUserMessage calls self-queue. updateQueued()
 * must preserve FIFO order / id / ts, reject empty + over-cap edits, and respect the dispatch
 * slot lock. The module-level updateQueued(id, text, anchor) routes to the anchor's session.
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let tmpDir;
let sdk;

before(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'ccv-sdk-queue-edit-'));
  process.env.CCV_LOG_DIR = tmpDir;
  process.env.CLAUDE_CONFIG_DIR = tmpDir;
  sdk = await import('../server/lib/sdk-manager.js');
});

after(() => {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  sdk.stopSession();
});

// ── helpers (mirrors of sdk-manager-query.test.js) ──

function makeDeps(extra = {}) {
  const broadcasts = [];
  const turnEnds = [];
  const deps = {
    broadcastWs: (m) => broadcasts.push(m),
    onTurnEnd: (x) => turnEnds.push(x),
    ...extra,
  };
  return { deps, broadcasts, turnEnds };
}

function sysInit(sessionId = 'sess-1') {
  return { type: 'system', subtype: 'init', session_id: sessionId, model: 'claude-opus-4-test', tools: ['Bash'] };
}
function resultMsg(extra = {}) {
  return { type: 'result', subtype: 'success', ...extra };
}
async function tick(n = 3) {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

// Resident fake query: yields initMsgs once, then respond() per pushed message. A respond()
// that awaits a never-resolving gate parks the turn (the in-flight busy state the queue needs).
function makeResidentQuery({ respond, initMsgs } = {}) {
  const calls = [];
  let current = null;
  function fakeQuery({ prompt, options }) {
    const rec = { options, pushed: [] };
    calls.push(rec);
    const state = { ended: false, released: 0, interruptCalls: 0, closeCalls: 0, releaseCurrent: null, turn: null };
    current = state;
    rec.state = state;
    const api = {
      async *[Symbol.asyncIterator]() {
        const runRespond = async (msg) => {
          if (!respond) return [resultMsg()];
          try {
            return await Promise.race([
              respond(msg, { options, state, call: rec }),
              new Promise((res) => { state.deathWake = () => res(undefined); }),
            ]);
          } catch { return null; }
        };
        for (const m of initMsgs || []) { await Promise.resolve(); yield m; }
        for await (const msg of prompt) {
          if (state.ended) return;
          rec.pushed.push(msg);
          let out = await runRespond(msg);
          if (out == null) {
            if (state.ended) return;
            await new Promise((resolve) => { state.turn = { resolve }; state.releaseCurrent = resolve; });
            state.turn = null;
            state.releaseCurrent = null;
            if (state.ended) return;
            out = await runRespond(msg);
            if (out == null) continue;
          }
          state.released++;
          for (const m of out) { if (state.ended) return; await Promise.resolve(); yield m; }
        }
      },
      interrupt() { state.interruptCalls++; return Promise.resolve(); },
      close() { state.closeCalls++; state.ended = true; if (state.releaseCurrent) state.releaseCurrent(); },
    };
    return api;
  }
  fakeQuery.calls = calls;
  fakeQuery.current = () => current;
  return fakeQuery;
}

/**
 * Drive the session busy: first send holds a gate so the second/third sends self-queue.
 * Returns { fq, releaseFirst, deps, broadcasts } — call releaseFirst() to finish turn 1.
 */
async function setupBusyWithQueue(texts) {
  const { deps, broadcasts } = makeDeps();
  let releaseFirst;
  const gate = new Promise((r) => { releaseFirst = r; });
  let idx = 0;
  const fq = makeResidentQuery({
    initMsgs: [sysInit('sess-q')],
    respond: async () => { if (idx++ === 0) { await gate; } return [resultMsg()]; },
  });
  sdk.__setQueryForTests(fq);
  sdk.initSdkSession(tmpDir, 'proj', deps);
  const p1 = sdk.sendUserMessage(texts[0]);
  await tick(5); // let the first turn reach the gate
  for (const t of texts.slice(1)) await sdk.sendUserMessage(t); // busy → queued, resolves undefined
  return { fq, releaseFirst, deps, broadcasts, p1 };
}

describe('sdk-manager updateQueued(): in-place edit', () => {
  it('edits a queued message in place, preserving FIFO order, id and ts', async () => {
    const { releaseFirst, p1 } = await setupBusyWithQueue(['first', 'second', 'third']);
    const snap = sdk.getQueueSnapshot();
    assert.equal(snap.length, 2);
    assert.deepEqual(snap.map((i) => i.text), ['second', 'third']);
    const target = snap[0];
    const ok = sdk.updateQueued(target.id, 'second edited');
    assert.equal(ok, true);
    const after = sdk.getQueueSnapshot();
    assert.deepEqual(after.map((i) => i.text), ['second edited', 'third'], 'order preserved');
    assert.equal(after[0].id, target.id, 'id preserved');
    assert.equal(after[0].ts, target.ts, 'ts preserved');
    releaseFirst();
    await p1;
    await tick(6);
  });

  it('rejects empty / whitespace-only edits', async () => {
    const { releaseFirst, p1 } = await setupBusyWithQueue(['first', 'keep me']);
    const target = sdk.getQueueSnapshot()[0];
    assert.equal(sdk.updateQueued(target.id, ''), false);
    assert.equal(sdk.updateQueued(target.id, '   \n '), false);
    assert.equal(sdk.getQueueSnapshot()[0].text, 'keep me', 'text unchanged');
    releaseFirst();
    await p1;
    await tick(6);
  });

  it('rejects over-cap edits and rebroadcasts a converging queue-state', async () => {
    const { releaseFirst, p1, broadcasts } = await setupBusyWithQueue(['first', 'cap test']);
    const target = sdk.getQueueSnapshot()[0];
    const before = broadcasts.length;
    const ok = sdk.updateQueued(target.id, 'x'.repeat(20001));
    assert.equal(ok, false);
    assert.equal(sdk.getQueueSnapshot()[0].text, 'cap test', 'text unchanged');
    assert.ok(broadcasts.length > before, 'a queue-state rebroadcast converges the client');
    assert.equal(broadcasts.at(-1).type, 'queue-state');
    releaseFirst();
    await p1;
    await tick(6);
  });

  it('returns false for an unknown id', async () => {
    const { releaseFirst, p1 } = await setupBusyWithQueue(['first', 'second']);
    assert.equal(sdk.updateQueued('q_missing', 'x'), false);
    releaseFirst();
    await p1;
    await tick(6);
  });

  it('dispatch lock: send-now moves the item into the dispatch slot; editing it is rejected', async () => {
    const { releaseFirst, p1 } = await setupBusyWithQueue(['first', 'second']);
    const target = sdk.getQueueSnapshot()[0];
    // Interrupt-driven send-now: the busy first turn is interrupted, `second` becomes dispatching.
    const cancelled = sdk.sendQueuedNow(target.id);
    assert.ok(Array.isArray(cancelled));
    const snap = sdk.getQueueSnapshot();
    assert.equal(snap[0].id, target.id);
    assert.equal(snap[0].status, 'dispatching', 'item now owns the dispatch slot');
    assert.equal(sdk.updateQueued(target.id, 'too late'), false, 'dispatching item cannot be edited');
    releaseFirst();
    await p1;
    await tick(8);
  });
});

describe('sdk-manager updateQueued(): module-level anchor routing', () => {
  it('routes to the anchor session via instanceKey', async () => {
    const { releaseFirst, p1 } = await setupBusyWithQueue(['first', 'second']);
    const target = sdk.getQueueSnapshot()[0];
    // __listSessionsForTests() returns the registry's instanceKeys; an instanceKey-only anchor
    // resolves through the exact-instance branch of _sessionForAnchor (NOT the cwd branch).
    const key = sdk.__listSessionsForTests()[0];
    assert.ok(key, 'a session is registered with an instanceKey');
    const ok = sdk.updateQueued(target.id, 'via anchor', { instanceKey: key });
    assert.equal(ok, true);
    assert.equal(sdk.getQueueSnapshot()[0].text, 'via anchor');
    releaseFirst();
    await p1;
    await tick(6);
  });

  it('returns false for an unknown instanceKey anchor', () => {
    const ok = sdk.updateQueued('q_x', 't', { instanceKey: 'no-such-instance' });
    assert.equal(ok, false);
  });
});

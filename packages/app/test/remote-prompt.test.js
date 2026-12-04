// L1 unit tests for server/lib/remote-prompt.js — pure logic with fake io, no env.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TEXT_LEN, QUEUE_LIMIT,
  parseRemotePromptRequest, resolveRemotePromptTarget, dispatchRemotePrompt,
} from '../server/lib/remote-prompt.js';

// projectKeyForCwd parity (basename + sanitize) without importing findcc-dependent modules.
const keyOf = (cwd) => cwd.split('/').filter(Boolean).pop().replace(/[^a-zA-Z0-9_\-.]/g, '_');

function ptyRow(over = {}) {
  return { instanceKey: 'ccv-aaa', cwd: '/home/u/alpha', sessionId: null, active: true, ...over };
}
function sdkRow(over = {}) {
  return { instanceKey: 'ccv-sdk1', cwd: '/home/u/alpha', sessionId: 'sid-1', active: true, ...over };
}
function ptyIo(rows, extra = {}) {
  return { engine: 'pty', rows, projectKeyOf: keyOf, ...extra };
}
function sdkIo(rows, extra = {}) {
  return { engine: 'sdk', rows, projectKeyOf: keyOf, ...extra };
}

describe('parseRemotePromptRequest', () => {
  it('defaults mode to btw and trims text', () => {
    const r = parseRemotePromptRequest({ text: '  hi  ', project: 'alpha' });
    assert.deepEqual(r, { ok: true, text: 'hi', mode: 'btw', target: { project: 'alpha' } });
  });
  it('rejects non-object bodies', () => {
    for (const b of [null, undefined, 'x', 42, ['a']]) {
      const r = parseRemotePromptRequest(b);
      assert.equal(r.ok, false); assert.equal(r.status, 400); assert.equal(r.error, 'invalid_body');
    }
  });
  it('rejects missing / blank / non-string text', () => {
    for (const b of [{ project: 'a' }, { text: '', project: 'a' }, { text: '   ', project: 'a' }, { text: 5, project: 'a' }]) {
      const r = parseRemotePromptRequest(b);
      assert.equal(r.error, 'missing_text', JSON.stringify(b));
    }
  });
  it('rejects oversized text', () => {
    const r = parseRemotePromptRequest({ text: 'x'.repeat(MAX_TEXT_LEN + 1), project: 'a' });
    assert.equal(r.error, 'text_too_large');
    assert.equal(parseRemotePromptRequest({ text: 'x'.repeat(MAX_TEXT_LEN), project: 'a' }).ok, true);
  });
  it('rejects a bad mode', () => {
    assert.equal(parseRemotePromptRequest({ text: 't', mode: 'now', project: 'a' }).error, 'bad_mode');
    assert.equal(parseRemotePromptRequest({ text: 't', mode: 'force', project: 'a' }).mode, 'force');
  });
  it('rejects bad target fields', () => {
    assert.equal(parseRemotePromptRequest({ text: 't', project: 7 }).error, 'bad_target');
    assert.equal(parseRemotePromptRequest({ text: 't', project: 'p'.repeat(257) }).error, 'bad_target');
    assert.equal(parseRemotePromptRequest({ text: 't', project: '  ' }).error, 'bad_target');
  });
  it('requires at least one target field', () => {
    assert.equal(parseRemotePromptRequest({ text: 't' }).error, 'missing_target');
  });
});

describe('resolveRemotePromptTarget', () => {
  it('resolves an exact instanceKey', () => {
    const r = resolveRemotePromptTarget({ instanceKey: 'ccv-aaa' }, ptyIo([ptyRow()]));
    assert.equal(r.ok, true);
    assert.equal(r.target.instanceKey, 'ccv-aaa');
    assert.equal(r.target.engine, 'pty');
    assert.equal(r.target.project, 'alpha');
  });
  it('never falls back from an unknown instanceKey, even when project would match', () => {
    const r = resolveRemotePromptTarget({ instanceKey: 'ccv-nope', project: 'alpha' }, ptyIo([ptyRow()]));
    assert.equal(r.ok, false); assert.equal(r.status, 404); assert.equal(r.error, 'target_not_found');
  });
  it('resolves sessionId via resolveSession (PTY) and back-fills the row', () => {
    const row = ptyRow({ sessionId: 'sid-9' });
    const io = ptyIo([row], { resolveSession: (sid) => (sid === 'sid-9' ? { instanceKey: 'ccv-aaa', cwd: row.cwd } : null) });
    const r = resolveRemotePromptTarget({ sessionId: 'sid-9' }, io);
    assert.equal(r.ok, true); assert.equal(r.target.sessionId, 'sid-9');
  });
  it('resolves sessionId by row match (SDK)', () => {
    const r = resolveRemotePromptTarget({ sessionId: 'sid-1' }, sdkIo([sdkRow()]));
    assert.equal(r.ok, true); assert.equal(r.target.instanceKey, 'ccv-sdk1');
  });
  it('404s an unknown sessionId', () => {
    assert.equal(resolveRemotePromptTarget({ sessionId: 'nope' }, sdkIo([sdkRow()])).error, 'target_not_found');
    const io = ptyIo([ptyRow()], { resolveSession: () => null });
    assert.equal(resolveRemotePromptTarget({ sessionId: 'nope' }, io).error, 'target_not_found');
  });
  it('resolves a unique project by name or absolute cwd', () => {
    assert.equal(resolveRemotePromptTarget({ project: 'alpha' }, ptyIo([ptyRow()])).ok, true);
    assert.equal(resolveRemotePromptTarget({ project: '/home/u/alpha' }, ptyIo([ptyRow()])).ok, true);
  });
  it('409s with candidates when a project matches 2+ rows', () => {
    const rows = [ptyRow(), ptyRow({ instanceKey: 'ccv-bbb', cwd: '/home/u/alpha', active: false })];
    const r = resolveRemotePromptTarget({ project: 'alpha' }, ptyIo(rows));
    assert.equal(r.status, 409); assert.equal(r.error, 'target_ambiguous');
    assert.equal(r.candidates.length, 2);
    assert.deepEqual(r.candidates.map((c) => c.instanceKey).sort(), ['ccv-aaa', 'ccv-bbb']);
  });
  it('404s an unknown project', () => {
    assert.equal(resolveRemotePromptTarget({ project: 'ghost' }, ptyIo([ptyRow()])).status, 404);
  });
  it('409 target_mismatch when supplied fields contradict the resolved row', () => {
    assert.equal(
      resolveRemotePromptTarget({ instanceKey: 'ccv-aaa', project: 'other' }, ptyIo([ptyRow()])).error,
      'target_mismatch');
    const io = ptyIo([ptyRow({ sessionId: 'sid-9' })], { resolveSession: () => ({ instanceKey: 'ccv-aaa', cwd: '/home/u/alpha' }) });
    // The sessionId resolves to ccv-aaa, which does not own sid-2 → contradiction.
    assert.equal(
      resolveRemotePromptTarget({ sessionId: 'sid-2', project: 'alpha' }, io).error,
      'target_mismatch');
  });
  it('accepts agreeing compound targets', () => {
    const row = ptyRow({ sessionId: 'sid-9' });
    const io = ptyIo([row], { resolveSession: () => ({ instanceKey: 'ccv-aaa', cwd: row.cwd }) });
    const r = resolveRemotePromptTarget({ sessionId: 'sid-9', project: 'alpha' }, io);
    assert.equal(r.ok, true);
  });
});

function fakeQueue(over = {}) {
  const calls = { enqueue: [], sendNow: [], remove: [] };
  const q = {
    initialized: true,
    _depth: 0,
    enqueue: (text, anchor) => { calls.enqueue.push({ text, anchor }); return { id: 'q_1', text }; },
    sendNow: () => true,
    remove: () => true,
    getSnapshot: () => Array.from({ length: q._depth }, (_, i) => ({ id: `q_${i}` })),
    ...over,
  };
  return { q, calls };
}

describe('dispatchRemotePrompt — PTY', () => {
  const target = { engine: 'pty', instanceKey: 'ccv-aaa', sessionId: 'sid-9', project: 'alpha', cwd: '/home/u/alpha', active: true };

  it('btw enqueues with a pinned strict anchor and returns queueId', async () => {
    const { q, calls } = fakeQueue();
    const r = await dispatchRemotePrompt(target, 'hello', 'btw', { engine: 'pty', chatQueue: q });
    assert.deepEqual(r, { ok: true, delivery: 'queued', queueId: 'q_1' });
    assert.deepEqual(calls.enqueue[0].anchor, {
      project: 'alpha', sessionId: 'sid-9', instanceKey: 'ccv-aaa', strictAnchor: true,
    });
  });
  it('503s when the queue is not initialized', async () => {
    const { q } = fakeQueue({ initialized: false });
    const r = await dispatchRemotePrompt(target, 'hi', 'btw', { engine: 'pty', chatQueue: q });
    assert.deepEqual(r, { ok: false, status: 503, error: 'queue_unavailable' });
    const r2 = await dispatchRemotePrompt(target, 'hi', 'btw', { engine: 'pty', chatQueue: null });
    assert.equal(r2.error, 'queue_unavailable');
  });
  it('429s when the queue is at the cap (precheck)', async () => {
    const { q, calls } = fakeQueue();
    q._depth = QUEUE_LIMIT;
    const r = await dispatchRemotePrompt(target, 'hi', 'btw', { engine: 'pty', chatQueue: q });
    assert.deepEqual(r, { ok: false, status: 429, error: 'queue_full' });
    assert.equal(calls.enqueue.length, 0);
  });
  it('400s when enqueue rejects an empty-after-sanitize text', async () => {
    const { q } = fakeQueue({ enqueue: () => null });
    const r = await dispatchRemotePrompt(target, 'hi', 'btw', { engine: 'pty', chatQueue: q });
    assert.deepEqual(r, { ok: false, status: 400, error: 'text_empty' });
  });
  it('force: enqueue + sendNow true → interrupting', async () => {
    const { q, calls } = fakeQueue();
    const r = await dispatchRemotePrompt(target, 'now', 'force', { engine: 'pty', chatQueue: q });
    assert.deepEqual(r, { ok: true, delivery: 'interrupting', queueId: 'q_1' });
    assert.equal(calls.enqueue.length, 1);
  });
  it('force: sendNow false rolls the item back and 409s busy', async () => {
    const removed = [];
    const { q } = fakeQueue({ sendNow: () => false, remove: (id) => { removed.push(id); return true; } });
    const r = await dispatchRemotePrompt(target, 'now', 'force', { engine: 'pty', chatQueue: q });
    assert.deepEqual(r, { ok: false, status: 409, error: 'busy' });
    assert.deepEqual(removed, ['q_1']);
  });
  it('force: sendNow throwing still rolls back and 409s', async () => {
    const removed = [];
    const reports = [];
    const { q } = fakeQueue({
      sendNow: () => { throw new Error('boom'); },
      remove: (id) => { removed.push(id); return true; },
    });
    const r = await dispatchRemotePrompt(target, 'now', 'force', { engine: 'pty', chatQueue: q, report: (t, e) => reports.push(t) });
    assert.deepEqual(r, { ok: false, status: 409, error: 'busy' });
    assert.deepEqual(removed, ['q_1']);
    assert.deepEqual(reports, ['remote-prompt.pty.send-now']);
  });
});

function fakeSdk(over = {}) {
  const calls = { send: [], force: [] };
  const sdk = {
    isSdkAvailable: () => true,
    hasSession: () => true,
    getQueueSnapshot: () => [],
    sendUserMessage: (text, anchor) => { calls.send.push({ text, anchor }); return new Promise(() => {}); }, // never settles
    forceSendUserMessage: (text, anchor) => { calls.force.push({ text, anchor }); return { ok: true, cancelled: [{ id: 'a1', kind: 'perm' }] }; },
    ...over,
  };
  return { sdk, calls };
}

describe('dispatchRemotePrompt — SDK', () => {
  const target = { engine: 'sdk', instanceKey: 'ccv-sdk1', sessionId: 'sid-1', project: 'alpha', cwd: '/home/u/alpha', active: true };

  it('503s when the SDK is unavailable', async () => {
    const { sdk } = fakeSdk({ isSdkAvailable: () => false });
    assert.deepEqual(await dispatchRemotePrompt(target, 'hi', 'btw', { engine: 'sdk', sdk }),
      { ok: false, status: 503, error: 'sdk_unavailable' });
  });
  it('409 target_gone when the session vanished', async () => {
    const { sdk } = fakeSdk({ hasSession: () => false });
    assert.deepEqual(await dispatchRemotePrompt(target, 'hi', 'btw', { engine: 'sdk', sdk }),
      { ok: false, status: 409, error: 'target_gone' });
  });
  it('btw: never awaits the settle promise and returns queued', async () => {
    const { sdk, calls } = fakeSdk();
    const r = await dispatchRemotePrompt(target, 'hi', 'btw', { engine: 'sdk', sdk });
    assert.deepEqual(r, { ok: true, delivery: 'queued' });
    assert.deepEqual(calls.send, [{ text: 'hi', anchor: { instanceKey: 'ccv-sdk1' } }]);
  });
  it('btw: routes async rejections to report instead of crashing', async () => {
    const reports = [];
    const { sdk } = fakeSdk({ sendUserMessage: () => Promise.reject(new Error('late')) });
    const r = await dispatchRemotePrompt(target, 'hi', 'btw', { engine: 'sdk', sdk, report: (t) => reports.push(t) });
    assert.equal(r.ok, true);
    await new Promise((res) => setImmediate(res));
    assert.deepEqual(reports, ['remote-prompt.sdk.async']);
  });
  it('btw: 429s at the queue cap and never calls sendUserMessage', async () => {
    const { sdk, calls } = fakeSdk({ getQueueSnapshot: () => Array.from({ length: QUEUE_LIMIT }, (_, i) => ({ id: i })) });
    const r = await dispatchRemotePrompt(target, 'hi', 'btw', { engine: 'sdk', sdk });
    assert.deepEqual(r, { ok: false, status: 429, error: 'queue_full' });
    assert.equal(calls.send.length, 0);
  });
  it('btw: an async not-delivered rejection ACKs 202 (ACK≠delivery) and is reported', async () => {
    // The real sendUserMessage is async, so a teardown-race `not-delivered` is a rejected
    // promise, never a sync throw: the caller already got 202 and the drop surfaces only via
    // reportSwallowed (mirrors the WS path's post-ACK sdk-send-failed). Pin that contract.
    const reports = [];
    const e = new Error('gone'); e.code = 'not-delivered';
    const { sdk } = fakeSdk({ sendUserMessage: () => Promise.reject(e) });
    const r = await dispatchRemotePrompt(target, 'hi', 'btw', { engine: 'sdk', sdk, report: (t) => reports.push(t) });
    assert.deepEqual(r, { ok: true, delivery: 'queued' });
    await new Promise((res) => setImmediate(res));
    assert.deepEqual(reports, ['remote-prompt.sdk.async']);
  });
  it('force: returns interrupting with the cancelled approvals', async () => {
    const { sdk, calls } = fakeSdk();
    const r = await dispatchRemotePrompt(target, 'now', 'force', { engine: 'sdk', sdk });
    assert.deepEqual(r, { ok: true, delivery: 'interrupting', cancelled: [{ id: 'a1', kind: 'perm' }] });
    assert.deepEqual(calls.force, [{ text: 'now', anchor: { instanceKey: 'ccv-sdk1' } }]);
  });
  it('force: maps busy → 409 busy, not-delivered → 409 target_gone, other → 503', async () => {
    const busy = new Error('slot'); busy.code = 'busy';
    assert.deepEqual(
      await dispatchRemotePrompt(target, 'x', 'force', { engine: 'sdk', sdk: fakeSdk({ forceSendUserMessage: () => { throw busy; } }).sdk }),
      { ok: false, status: 409, error: 'busy' });
    const gone = new Error('gone'); gone.code = 'not-delivered';
    assert.deepEqual(
      await dispatchRemotePrompt(target, 'x', 'force', { engine: 'sdk', sdk: fakeSdk({ forceSendUserMessage: () => { throw gone; } }).sdk }),
      { ok: false, status: 409, error: 'target_gone' });
    const r = await dispatchRemotePrompt(target, 'x', 'force', { engine: 'sdk', sdk: fakeSdk({ forceSendUserMessage: () => { throw new Error('weird'); } }).sdk });
    assert.equal(r.status, 503); assert.equal(r.error, 'sdk_unavailable'); assert.equal(r.detail, 'weird');
  });
});

import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-iminject-test-'));
process.env.CCV_LOG_DIR = tmpDir;

const core = await import('../server/lib/im/im-bridge-core.js');
const { clearLastInbound, readLastInbound } = await import('../server/lib/im/im-last-inbound.js');

function makeFake(id) {
  const rec = { onInbound: null, connected: false, acks: 0, sends: [], injects: [], interrupted: 0 };
  const adapter = {
    id,
    i18nNs: 'server.dingtalk',
    allowListField: 'allowStaffIds',
    capabilities: { inboundAck: false, sdkManagesToken: true },
    rateLimit: { max: 1000, windowMs: 60_000 },
    hasCreds: () => true,
    statusFields: () => ({}),
    async connect(cfg, hooks) { rec.onInbound = hooks.onInbound; rec.connected = true; return { id }; },
    async disconnect() { rec.connected = false; },
    ack() { rec.acks++; },
    async sendOne(cfg, target, content) { rec.sends.push({ target, content }); },
    async testConnection() { return { ok: true }; },
  };
  core.registerAdapter(adapter);
  return rec;
}

const rec = makeFake('imInj');

const cfg = () => ({ enabled: true, appKey: 'k', appSecret: 's', allowStaffIds: [], maxChunkChars: 3800, ackCard: false });
let inj, inter, avail, stream, replyText;
function deps() {
  return {
    sendPrompt: (text, cb) => { inj.push(text); if (cb) cb(true); },
    interrupt: () => { inter++; },
    isSessionAvailable: () => avail,
    isStreaming: () => stream,
    getReplyText: () => replyText,
    getConfig: cfg,
    getLiveText: () => '',
    resetLiveText: () => {},
  };
}

const REAL_TARGET = { conversationId: 'c1', conversationType: '1', robotCode: 'rc', senderStaffId: 'u1' };
function realInbound(text = 'hello', senderId = 'u1', conversationId = 'c1') {
  rec.onInbound({ text, conversationId, senderId, msgId: `real-${Math.random()}`, target: { ...REAL_TARGET, senderStaffId: senderId, conversationId } }, null);
}

beforeEach(() => {
  core.__resetForTests('imInj');
  clearLastInbound('imInj'); // the side file is NOT cleared by __resetForTests (memory only)
  inj = rec.injects; rec.injects = []; rec.sends = []; rec.acks = 0; inter = 0; avail = true; stream = false; replyText = 'reply';
  rec.interrupted = 0;
});

// The single-flight activeInjection slot is core-global and survives __resetForTests of one
// instance — release it by ending the turn so each case starts from a free slot.
async function flushTurn(id = 'imInj') {
  core.notifyTurnEnd('s-flush', Date.now());
  await new Promise((r) => setTimeout(r, 10));
}

after(() => {
  core.__resetAllForTests();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('injectManual / injectInbound', () => {
  it('guards: injectInbound returns false before start / after stop / after reset', async () => {
    assert.equal(core.injectInbound('imInj', { text: 'x' }), false);
    await core.startBridge('imInj', deps());
    await core.stopBridge('imInj');
    assert.equal(core.injectInbound('imInj', { text: 'x' }), false);
    core.__resetForTests('imInj');
    assert.equal(core.injectManual('imInj', 'x').ok, false);
  });

  it('injectManual has no target before any authorized inbound (no_target), rejects empty text', async () => {
    await core.startBridge('imInj', deps());
    assert.deepEqual(core.injectManual('imInj', 'hi'), { ok: false, error: 'no_target' });
    assert.deepEqual(core.injectManual('imInj', '   '), { ok: false, error: 'empty' });
    assert.equal(core.injectManual('imInj', 123).ok, false);
  });

  it('after a real inbound, injectManual synthesizes a marked prompt and the reply reuses the real target', async () => {
    await core.startBridge('imInj', deps());
    realInbound();
    await flushTurn(); // free the slot the real inbound took
    inj.length = 0; rec.sends.length = 0;
    const r = core.injectManual('imInj', 'hello world');
    assert.equal(r.ok, true);
    assert.match(r.msgId, /^manual-/);
    // prompt carries the ⟦im:id:sender⟧ origin marker
    assert.equal(inj[0], '⟦im:imInj:u1⟧hello world');
    // reply after turn end goes to the REAL target (the queue item's adapter-routing fields —
    // senderId/content ride along on the item and are excluded from the routing comparison).
    core.notifyTurnEnd('s1', Date.now());
    await new Promise((r2) => setTimeout(r2, 20));
    assert.equal(rec.sends.length, 1);
    const { senderId, content, ...routing } = rec.sends[0].target;
    assert.deepEqual(routing, REAL_TARGET);
    assert.equal(senderId, 'u1');
    assert.equal(content, 'hello world');
  });

  it('a rejected (non-allowlisted) sender does NOT overwrite lastInbound; authorized one does', async () => {
    // configure allowlist with only u1
    const allowCfg = { ...cfg(), allowStaffIds: ['u1'] };
    await core.startBridge('imInj', { ...deps(), getConfig: () => allowCfg });
    realInbound('from-u1', 'u1');
    await flushTurn();
    // a non-allowlisted sender is rejected (notAuthorized) — must not change lastInbound
    rec.onInbound({ text: 'intruder', conversationId: 'c1', senderId: 'evil', msgId: 'x1', target: { conversationId: 'c1', conversationType: '1', robotCode: 'rc', senderStaffId: 'evil' } }, null);
    inj.length = 0;
    const r = core.injectManual('imInj', 'ping');
    assert.equal(r.ok, true);
    assert.equal(inj[inj.length - 1], '⟦im:imInj:u1⟧ping', 'rejected sender must not overwrite the authorized lastInbound');
    // the rejection reply went to the intruder's target (real send) — that's by design
  });

  it('dedup: two injectInbound with the same msgId → single prompt; distinct ids both delivered', async () => {
    await core.startBridge('imInj', deps());
    realInbound();
    await flushTurn();
    inj.length = 0;
    core.injectInbound('imInj', { text: 'a', conversationId: 'c1', senderId: 'u1', msgId: 'dup-1', target: { ...REAL_TARGET } }, null);
    core.injectInbound('imInj', { text: 'a', conversationId: 'c1', senderId: 'u1', msgId: 'dup-1', target: { ...REAL_TARGET } }, null);
    assert.equal(inj.length, 1, 'identical msgId is a redelivery → dropped');
    await flushTurn(); // release the slot 'a' took, so 'b' isn't treated as busy/queued
    core.injectInbound('imInj', { text: 'b', conversationId: 'c1', senderId: 'u1', msgId: 'dup-2', target: { ...REAL_TARGET } }, null);
    assert.equal(inj.length, 2);
    await flushTurn();
  });

  it('/stop via injectManual interrupts (no prompt), sends interrupted reply to the copied target', async () => {
    await core.startBridge('imInj', deps());
    realInbound();
    await flushTurn(); // free the slot so /stop hits the stop branch, not the busy queue
    inj.length = 0;
    const before = inter;
    const r = core.injectManual('imInj', '/stop');
    assert.equal(r.ok, true);
    assert.equal(inj.length, 0, '/stop is intercepted before queueing');
    assert.ok(inter > before, 'interrupt() must fire');
    // interrupted reply is really sent to the real target
    await new Promise((r2) => setTimeout(r2, 20));
    assert.ok(rec.sends.some((s) => s.target.conversationId === 'c1'));
  });

  it('leading-slash non-stop text is injected raw WITHOUT the origin marker', async () => {
    await core.startBridge('imInj', deps());
    realInbound();
    await flushTurn();
    inj.length = 0;
    core.injectManual('imInj', '/clear');
    assert.equal(inj[0], '/clear', 'slash text bypasses the origin marker (markOrigin rule)');
  });

  it('busy: while a turn is in flight, injectManual queues and notifies busyQueued', async () => {
    await core.startBridge('imInj', deps());
    realInbound(); // takes the single-flight slot → harness is now busy
    inj.length = 0;
    core.injectManual('imInj', 'second');
    assert.equal(inj.length, 0, 'busy → queued, not injected yet');
    await new Promise((r) => setTimeout(r, 15)); // busyQueued sendReply is async (void) — let it land
    assert.ok(rec.sends.some((s) => s.target.conversationId === 'c1'), 'busyQueued reply sent to the conversation');
    // release the slot; the queued 'second' then drains and gets injected
    core.notifyTurnEnd('s-flush', Date.now());
    await new Promise((r) => setTimeout(r, 15));
    await flushTurn();
  });

  it('a real inbound persists the routing to disk', async () => {
    await core.startBridge('imInj', deps());
    realInbound();
    assert.deepEqual(readLastInbound('imInj'), { senderId: 'u1', conversationId: 'c1', target: REAL_TARGET });
  });

  it('fallback: with no in-memory lastInbound, injectManual uses the persisted routing', async () => {
    await core.startBridge('imInj', deps());
    realInbound(); // writes the side file
    await core.stopBridge('imInj'); // clears in-memory lastInbound (and the side file stays)
    inj.length = 0;
    await core.startBridge('imInj', deps()); // fresh start: memory empty, disk has the routing
    const r = core.injectManual('imInj', 'after restart');
    assert.equal(r.ok, true, 'persisted routing must let inject work without a real inbound');
    assert.equal(inj[0], '⟦im:imInj:u1⟧after restart');
    await flushTurn();
  });

  it('a newer authorized inbound overwrites the persisted routing', async () => {
    await core.startBridge('imInj', deps());
    realInbound('first', 'u1', 'c1');
    // same bound conversation, different sender → still authorized → overwrites
    const newer = { senderId: 'u2', conversationId: 'c1', target: { ...REAL_TARGET, senderStaffId: 'u2' } };
    rec.onInbound({ text: 'second', conversationId: 'c1', senderId: 'u2', msgId: 'm2', target: { ...newer.target } }, null);
    assert.deepEqual(readLastInbound('imInj'), newer);
  });

  it('a synthetic (override) inject does NOT overwrite the real routing (memory or disk)', async () => {
    await core.startBridge('imInj', deps());
    realInbound(); // real routing → memory + disk
    await flushTurn(); // free the slot
    const real = readLastInbound('imInj');
    // self-check override targeting a DIFFERENT conversation
    const other = { conversationId: 'cX', conversationType: '2', robotCode: 'rc', senderStaffId: 'uX' };
    core.injectManual('imInj', 'self-check', { target: other, conversationId: 'cX', senderId: 'uX' });
    assert.deepEqual(readLastInbound('imInj'), real, 'synthetic inject must not re-persist its own routing');
    assert.equal(core.getBridgeStatus('imInj').boundConversationId, 'c1', 'synthetic inject must not re-bind the bridge');
    await flushTurn(); // release the override's slot before the default inject
    // and the default path still uses the REAL routing afterward
    inj.length = 0;
    core.injectManual('imInj', 'default again');
    assert.equal(inj[0], '⟦im:imInj:u1⟧default again', 'default inject keeps the real routing after an override self-check');
    await flushTurn();
  });

  it('a rejected (non-allowlisted) sender does NOT overwrite the persisted routing', async () => {
    const allowCfg = { ...cfg(), allowStaffIds: ['u1'] };
    await core.startBridge('imInj', { ...deps(), getConfig: () => allowCfg });
    realInbound('from-u1', 'u1');
    const before = readLastInbound('imInj');
    rec.onInbound({ text: 'intruder', conversationId: 'c1', senderId: 'evil', msgId: 'x9', target: { conversationId: 'c1', conversationType: '1', robotCode: 'rc', senderStaffId: 'evil' } }, null);
    assert.deepEqual(readLastInbound('imInj'), before, 'rejected sender must not overwrite the persisted routing');
  });

  it('P1: a synthetic inject rejected by the allowlist returns ok:false and sends NO not-authorized reply', async () => {
    // u1 messaged (persisted), then the allowlist is narrowed to only u2 → inject as u1 is rejected.
    const allowCfg = { ...cfg(), allowStaffIds: ['u2'] };
    await core.startBridge('imInj', { ...deps(), getConfig: () => allowCfg });
    realInbound('from-u2', 'u2'); // establishes lastInbound for u2; u1 is not in the list
    const sendsBefore = rec.sends.length;
    // inject with an override whose senderId is NOT allowlisted → must be rejected, no real reply
    const r = core.injectManual('imInj', 'hi', { target: { ...REAL_TARGET, senderStaffId: 'u1' }, conversationId: 'c1', senderId: 'u1' });
    assert.deepEqual(r, { ok: false, error: 'rejected' });
    await new Promise((r2) => setTimeout(r2, 15));
    assert.equal(rec.sends.length, sendsBefore, 'a rejected synthetic inject must not send any reply into the chat');
  });

  it('P2: a target-only override validates the OVERRIDE conversation, not the stale last routing', async () => {
    // Bridge bound to c1 (empty allowlist → bind-first). last routing is {u1,c1}. A target-only
    // override pointing at cX must validate cX (≠ bound) → rejected, NOT slipped through as c1.
    await core.startBridge('imInj', deps());
    realInbound(); // binds c1, lastInbound = {u1,c1}
    await flushTurn();
    const sendsBefore = rec.sends.length;
    const r = core.injectManual('imInj', 'self-check', { target: { conversationId: 'cX', conversationType: '1', robotCode: 'rc', senderStaffId: 'uX' } });
    assert.deepEqual(r, { ok: false, error: 'rejected' }, 'target-only override must validate the override conversation, not last');
    await new Promise((r2) => setTimeout(r2, 15));
    assert.equal(rec.sends.length, sendsBefore, 'no reply sent when the override conversation is rejected');
  });

  it('P2: a target-only override for the SAME conversation+sender is accepted (uses override identity)', async () => {
    await core.startBridge('imInj', deps());
    realInbound(); // binds c1
    await flushTurn();
    const r = core.injectManual('imInj', 'self-check', { target: { ...REAL_TARGET } });
    assert.equal(r.ok, true, 'target-only override matching the bound conversation is accepted');
    assert.ok(inj.some((t) => t === '⟦im:imInj:u1⟧self-check'), 'identity derived from the override target');
    await flushTurn();
  });

  it('P1: queue_full on a synthetic inject returns ok:false', async () => {
    await core.startBridge('imInj', deps());
    realInbound();
    core.__setMaxQueueForTests('imInj', 1);
    // fill the single queue slot while busy, then the next inject is queue_full
    rec.onInbound({ text: 'fill', conversationId: 'c1', senderId: 'u1', msgId: 'f1', target: { ...REAL_TARGET } }, null);
    // turn is in flight (slot taken) → the fill message sits in the queue
    const r = core.injectManual('imInj', 'overflow');
    assert.deepEqual(r, { ok: false, error: 'queue_full' });
    core.__setMaxQueueForTests('imInj', null);
    await flushTurn();
    await flushTurn();
  });

  it('stopBridge clears in-memory lastInbound; with NO persisted routing the next start is no_target', async () => {
    await core.startBridge('imInj', deps());
    realInbound();
    await core.stopBridge('imInj');
    clearLastInbound('imInj'); // simulate a fresh worker with no persisted routing
    inj.length = 0;
    await core.startBridge('imInj', deps());
    assert.deepEqual(core.injectManual('imInj', 'hi'), { ok: false, error: 'no_target' });
  });
});

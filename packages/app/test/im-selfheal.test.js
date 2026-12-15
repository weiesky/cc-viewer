import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// The core writes per-platform audit logs into LOG_DIR; redirect it before import.
const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-imselfheal-test-'));
process.env.CCV_LOG_DIR = tmpDir;

const core = await import('../server/lib/im/im-bridge-core.js');

const HEAL_FAST = { failTicks: 2, backoffTicks: [1, 2, 3], stableTicks: 3, maxAttempts: 2 };

// Probe-driven fake adapter WITH selfHeal opt-in. Tracks client generations (c1, c2, …),
// disconnect counts and captured hook generations.
function makeSelfHealFake(id) {
  const rec = { probeState: 'connected', connects: 0, disconnects: 0, hookGens: [], connectError: null, connectDelayMs: 0, inbound: [] };
  core.registerAdapter({
    id,
    i18nNs: 'server.dingtalk',
    allowListField: 'allowStaffIds',
    capabilities: { inboundAck: false },
    rateLimit: { max: 1000, windowMs: 60_000 },
    selfHeal: true,
    hasCreds: (c) => !!(c && c.appKey),
    statusFields: () => ({}),
    async connect(cfg, hooks) {
      rec.connects++;
      rec.hookGens.push(hooks);
      if (rec.connectError) { const e = rec.connectError; rec.connectError = null; throw e; }
      if (rec.connectDelayMs) await new Promise((r) => setTimeout(r, rec.connectDelayMs));
      return { id, n: rec.connects };
    },
    connectionProbe() { return rec.probeState; },
    async disconnect() { rec.disconnects++; },
    ack(ackCtx, client) { rec.inbound.push({ ackCtx, client }); },
    async sendOne() {},
    async testConnection() { return { ok: true }; },
  });
  return rec;
}

// Self-heal opted-in adapter WITHOUT a probe (event-driven; the WeCom shape).
function makeEventSelfHealFake(id) {
  const rec = { hooks: null, connects: 0, disconnects: 0 };
  core.registerAdapter({
    id,
    i18nNs: 'server.dingtalk',
    allowListField: 'allowStaffIds',
    capabilities: { inboundAck: false },
    rateLimit: { max: 1000, windowMs: 60_000 },
    selfHeal: true,
    hasCreds: () => true,
    statusFields: () => ({}),
    async connect(cfg, hooks) { rec.connects++; rec.hooks = hooks; return { id, n: rec.connects }; },
    async disconnect() { rec.disconnects++; },
    ack() {},
    async sendOne() {},
    async testConnection() { return { ok: true }; },
  });
  return rec;
}

// Control adapter: NO selfHeal — must never be healed no matter how long it stays down.
function makeNoHealFake(id) {
  const rec = { probeState: 'connected', connects: 0, disconnects: 0 };
  core.registerAdapter({
    id,
    i18nNs: 'server.dingtalk',
    allowListField: 'allowStaffIds',
    capabilities: { inboundAck: false },
    rateLimit: { max: 1000, windowMs: 60_000 },
    hasCreds: () => true,
    statusFields: () => ({}),
    async connect() { rec.connects++; return { id, n: rec.connects }; },
    connectionProbe() { return rec.probeState; },
    async disconnect() { rec.disconnects++; },
    ack() {},
    async sendOne() {},
    async testConnection() { return { ok: true }; },
  });
  return rec;
}

const shRec = makeSelfHealFake('imSh');
const evShRec = makeEventSelfHealFake('imShEv');
const noHealRec = makeNoHealFake('imNoHeal');

const cfg = { enabled: true, appKey: 'k', appSecret: 's', allowStaffIds: [], maxChunkChars: 3800 };
const deps = (rec = {}) => ({
  sendPrompt: (text, cb) => { rec.prompts = (rec.prompts || 0) + 1; if (cb) cb(true); },
  interrupt: () => {},
  isSessionAvailable: () => true,
  isStreaming: () => false,
  getReplyText: () => 'reply',
  getConfig: () => cfg,
});

async function waitUntil(pred, timeoutMs = 3000) {
  const start = Date.now();
  for (;;) {
    if (pred()) return;
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function auditEvents(id, event) {
  const p = join(tmpDir, `${id}-audit.log`);
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf-8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l)).filter((e) => e.event === event);
}

beforeEach(() => {
  core.__resetForTests('imSh');
  core.__resetForTests('imShEv');
  core.__resetForTests('imNoHeal');
  core.__setConnPollMsForTests(5);
  core.__setSelfHealForTests(HEAL_FAST);
  shRec.probeState = 'connected'; shRec.connects = 0; shRec.disconnects = 0;
  shRec.hookGens = []; shRec.connectError = null; shRec.connectDelayMs = 0; shRec.inbound = [];
  evShRec.hooks = null; evShRec.connects = 0; evShRec.disconnects = 0;
  noHealRec.probeState = 'connected'; noHealRec.connects = 0; noHealRec.disconnects = 0;
});

after(() => {
  core.__setConnPollMsForTests(null);
  core.__setSelfHealForTests(null);
  core.__resetAllForTests();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('self-heal: probe-driven transport restart', () => {
  it('heals after failTicks non-connected polls: reconnects and disconnects the old client', async () => {
    await core.startBridge('imSh', deps());
    assert.equal(shRec.connects, 1);
    shRec.probeState = 'reconnecting';
    await waitUntil(() => shRec.connects >= 2);
    assert.equal(shRec.disconnects, 1, 'the stale client must be torn down exactly once');
    assert.equal(core.getBridgeStatus('imSh').connectionState, 'connected');
    assert.deepEqual(core.getBridgeStatus('imSh').selfHeal, { attempts: 1, exhausted: false });
    assert.equal(auditEvents('imSh', 'selfheal-attempt').length, 1);
    assert.equal(auditEvents('imSh', 'selfheal-connected').length, 1);
  });

  it('preserves the bound conversation, queue and in-flight turn across a heal', async () => {
    const rec = {};
    await core.startBridge('imSh', deps(rec));
    // Turn 1 in flight (ackCard off → plain ack path), a second prompt queued behind it.
    shRec.hookGens[0].onInbound(
      { text: 'turn one', conversationId: 'cidA', senderId: 'u1', msgId: 'm1', target: { conversationId: 'cidA', senderId: 'u1' } },
      { headers: { messageId: 'm1' } });
    shRec.hookGens[0].onInbound(
      { text: 'turn two', conversationId: 'cidA', senderId: 'u1', msgId: 'm2', target: { conversationId: 'cidA', senderId: 'u1' } },
      { headers: { messageId: 'm2' } });
    assert.equal(rec.prompts, 1, 'one prompt injected, one queued');
    assert.equal(core.getBridgeStatus('imSh').boundConversationId, 'cidA');
    shRec.probeState = 'reconnecting';
    await waitUntil(() => shRec.connects >= 2);
    assert.equal(core.getBridgeStatus('imSh').boundConversationId, 'cidA', 'transport swap must keep the binding');
    // The in-flight turn still completes and its reply routes over the NEW client.
    await core.notifyTurnEnd('sess', Date.now());
    // Turn 2 must then be drained from the preserved queue on the new generation.
    await waitUntil(() => rec.prompts === 2, 2000);
  });

  it('a connected tick resets failTicks — a blip never reaches the heal threshold', async () => {
    await core.startBridge('imSh', deps());
    shRec.probeState = 'reconnecting';
    await waitUntil(() => core.getBridgeStatus('imSh').connectionState === 'reconnecting');
    shRec.probeState = 'connected'; // recovers before failTicks (2) accrues
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(shRec.connects, 1, 'no heal may fire');
  });

  it('adapters without selfHeal are never healed even after a long outage', async () => {
    await core.startBridge('imNoHeal', deps());
    noHealRec.probeState = 'disconnected';
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(noHealRec.connects, 1);
    assert.equal(noHealRec.disconnects, 0);
    assert.equal(core.getBridgeStatus('imNoHeal').selfHeal, undefined, 'status must not carry selfHeal for opted-out adapters');
  });

  it('attempt 2 waits for the backoff cooldown after a failed recovery window', async () => {
    await core.startBridge('imSh', deps());
    shRec.probeState = 'reconnecting'; // stays broken: heals reconnect, but the probe keeps reporting down
    await waitUntil(() => shRec.connects >= 2); // attempt 1
    const afterFirst = shRec.connects;
    await waitUntil(() => shRec.connects > afterFirst, 3000); // backoff [1] + failTicks must elapse
    assert.ok(shRec.disconnects >= 2);
  });

  it('stable connection after a heal resets the attempts budget (selfheal-recovered)', async () => {
    await core.startBridge('imSh', deps());
    shRec.probeState = 'reconnecting';
    await waitUntil(() => shRec.connects >= 2);
    shRec.probeState = 'connected'; // the new client is healthy
    await waitUntil(() => core.getBridgeStatus('imSh').selfHeal.attempts === 0, 3000);
    assert.ok(auditEvents('imSh', 'selfheal-recovered').length >= 1);
  });

  it('exhausts after maxAttempts and stops trying; status exposes selfHeal.exhausted', async () => {
    await core.startBridge('imSh', deps());
    shRec.probeState = 'reconnecting';
    await waitUntil(() => core.getBridgeStatus('imSh').selfHeal.exhausted === true, 5000);
    const connectsAtExhaustion = shRec.connects;
    assert.equal(connectsAtExhaustion, 1 + HEAL_FAST.maxAttempts, 'initial connect + capped attempts');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(shRec.connects, connectsAtExhaustion, 'no further connects once exhausted');
    assert.ok(auditEvents('imSh', 'selfheal-exhausted').length >= 1);
  });

  it('a failed heal connect counts the attempt, records lastError, retries after backoff', async () => {
    await core.startBridge('imSh', deps());
    shRec.probeState = 'reconnecting';
    shRec.connectError = new Error('gateway 500'); // first heal connect throws, second succeeds
    await waitUntil(() => shRec.connects >= 3, 4000);
    const st = core.getBridgeStatus('imSh');
    assert.equal(st.connectionState, 'connected');
    assert.ok(auditEvents('imSh', 'selfheal-error').length >= 1);
    assert.ok(auditEvents('imSh', 'selfheal-connected').length >= 1);
  });

  it('heals an event-driven adapter (no probe) driven by connectionState', async () => {
    await core.startBridge('imShEv', deps());
    assert.equal(evShRec.connects, 1);
    evShRec.hooks.onConnectionChange('disconnected', new Error('kicked'));
    await waitUntil(() => evShRec.connects >= 2);
    assert.equal(evShRec.disconnects, 1);
    assert.equal(core.getBridgeStatus('imShEv').connectionState, 'connected');
  });

  it('stopBridge during an in-flight heal: late client torn down, bridge not resurrected', async () => {
    await core.startBridge('imSh', deps());
    shRec.connectDelayMs = 80; // set BEFORE triggering the heal so connect #2 is slow
    shRec.probeState = 'reconnecting';
    const attemptsBefore = auditEvents('imSh', 'selfheal-attempt').length;
    await waitUntil(() => auditEvents('imSh', 'selfheal-attempt').length > attemptsBefore, 3000);
    // The heal is now inside the slow connect. During the window the bridge reports down.
    const mid = core.getBridgeStatus('imSh');
    assert.equal(mid.connected, false);
    assert.equal(mid.connectionState, 'reconnecting');
    await core.stopBridge('imSh');
    await new Promise((r) => setTimeout(r, 150)); // let the delayed connect resolve late
    const st = core.getBridgeStatus('imSh');
    assert.equal(st.running, false);
    assert.equal(st.connectionState, 'disconnected');
    assert.ok(shRec.disconnects >= 2, 'old client + the late-arriving heal client must both be disconnected');
  });

  it('stale-gen onInbound is dropped entirely — no ack, no injection', async () => {
    await core.startBridge('imSh', deps());
    const staleHooks = shRec.hookGens[0];
    shRec.probeState = 'reconnecting';
    await waitUntil(() => shRec.connects >= 2);
    const inboundBefore = shRec.inbound.length;
    staleHooks.onInbound(
      { text: 'late dup', conversationId: 'cidZ', senderId: 'u1', msgId: 'late1', target: { conversationId: 'cidZ', senderId: 'u1' } },
      { headers: { messageId: 'late1' } });
    assert.equal(shRec.inbound.length, inboundBefore, 'stale delivery must not even be acked');
    assert.equal(core.getBridgeStatus('imSh').boundConversationId, null, 'stale delivery must not bind');
    // The current generation still works.
    shRec.hookGens[1].onInbound(
      { text: 'live', conversationId: 'cidL', senderId: 'u1', msgId: 'live1', target: { conversationId: 'cidL', senderId: 'u1' } },
      { headers: { messageId: 'live1' } });
    assert.equal(core.getBridgeStatus('imSh').boundConversationId, 'cidL');
  });

  it('reloadBridge during an in-flight heal: the stale heal cannot clobber the new generation', async () => {
    await core.startBridge('imSh', deps());
    shRec.connectDelayMs = 80;
    shRec.probeState = 'reconnecting';
    const attemptsBefore = auditEvents('imSh', 'selfheal-attempt').length;
    await waitUntil(() => auditEvents('imSh', 'selfheal-attempt').length > attemptsBefore, 3000);
    shRec.connectDelayMs = 0;
    shRec.probeState = 'connected';
    await core.reloadBridge('imSh', deps()); // stop + start while heal #1 is mid-connect
    assert.equal(core.getBridgeStatus('imSh').connectionState, 'connected');
    await new Promise((r) => setTimeout(r, 150)); // stale heal's connect resolves now
    // The new generation keeps working; a second heal must not have been launched by the
    // stale heal's finally (connect count: 1 initial + 1 stale heal + 1 reload start = 3).
    assert.equal(shRec.connects, 3, 'the stale heal must not spawn concurrent heals on the new gen');
    shRec.hookGens[2].onInbound(
      { text: 'after reload', conversationId: 'cidR', senderId: 'u1', msgId: 'mr1', target: { conversationId: 'cidR', senderId: 'u1' } },
      { headers: { messageId: 'mr1' } });
    assert.equal(core.getBridgeStatus('imSh').boundConversationId, 'cidR');
  });

  it('stopBridge clears the poll timer for a probe-less selfHeal adapter', async () => {
    await core.startBridge('imShEv', deps());
    await core.stopBridge('imShEv');
    evShRec.hooks = null;
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(evShRec.connects, 1, 'no heal may fire after stop');
    assert.equal(core.getBridgeStatus('imShEv').connectionState, 'disconnected');
  });

  it('a failed FIRST connect arms self-heal (no more wedged ready+disconnected worker)', async () => {
    shRec.connectError = new Error('boot outage');
    await core.startBridge('imSh', deps());
    const st = core.getBridgeStatus('imSh');
    assert.equal(st.running, true, 'a failed first connect keeps the instance alive for self-heal');
    assert.equal(st.connectionState, 'disconnected');
    shRec.probeState = 'disconnected'; // the transport stays down (no client at all)
    await waitUntil(() => shRec.connects >= 2, 3000); // self-heal kicks in and reconnects
    assert.equal(core.getBridgeStatus('imSh').connectionState, 'connected');
  });

  it('no-creds config exhausts the budget immediately (selfheal-skip)', async () => {
    await core.startBridge('imSh', deps());
    shRec.probeState = 'reconnecting';
    const attemptsBefore = auditEvents('imSh', 'selfheal-attempt').length;
    await waitUntil(() => auditEvents('imSh', 'selfheal-attempt').length > attemptsBefore, 3000);
    // The heal is now in flight; swap the config so its getConfig re-read finds no creds.
    core.__getBridgeDepsForTests('imSh').getConfig = () => ({ enabled: true });
    await waitUntil(() => core.getBridgeStatus('imSh').selfHeal.exhausted === true, 3000);
    assert.ok(auditEvents('imSh', 'selfheal-skip').length >= 1, 'the no-creds heal must audit selfheal-skip');
    const connects = shRec.connects;
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(shRec.connects, connects, 'exhausted budget blocks further heals');
  });

  it('__resetForTests clears heal state (exhaustion does not leak into the next start)', async () => {
    await core.startBridge('imSh', deps());
    shRec.probeState = 'reconnecting';
    await waitUntil(() => core.getBridgeStatus('imSh').selfHeal.exhausted === true, 5000);
    core.__resetForTests('imSh');
    shRec.probeState = 'connected';
    shRec.connects = 0;
    await core.startBridge('imSh', deps());
    assert.deepEqual(core.getBridgeStatus('imSh').selfHeal, { attempts: 0, exhausted: false });
  });
});

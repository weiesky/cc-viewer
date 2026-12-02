// Deeper im-bridge-core coverage: the branches the happy-path suite (im-bridge-core.test.js)
// never reaches — sender resolution (success/neg-cache/error), ack-card finalize/update paths,
// the reply-timeout + idle-poll timers (driven with node:test mock timers), rate-limit wait,
// stop/reload/startAll/stopAll/testConnection-catch, and __resetAllForTests.
import { describe, it, before, beforeEach, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-imcore-deep-'));
process.env.CCV_LOG_DIR = tmpDir;
// Pin the worker locale: the usage-footer assertions match English footer text (server i18n freezes
// currentLang from LANG/LANGUAGE/LC_ALL at module load). LANGUAGE/LC_ALL are also deleted defensively.
process.env.LANG = 'en_US.UTF-8';
delete process.env.LANGUAGE;
delete process.env.LC_ALL;

const core = await import('../server/lib/im/im-bridge-core.js');

// A fully-featured fake adapter: optional resolveSender / sendAckCard / updateAckCard so the
// card and sender branches light up. Behaviour is steered per-test via the returned `rec`.
function makeRich(id, opts = {}) {
  const rec = {
    onInbound: null, connected: false, acks: 0, sends: [], cards: [], updates: [], resolves: [],
    sendOneImpl: null, updateImpl: null, ackImpl: null, resolveImpl: null,
  };
  const adapter = {
    id,
    i18nNs: 'server.dingtalk',
    allowListField: 'allowStaffIds',
    capabilities: { inboundAck: false, sdkManagesToken: true },
    rateLimit: opts.rateLimit || { max: 1000, windowMs: 60_000 },
    hasCreds: () => true,
    statusFields: () => ({ tag: id }),
    async connect(cfg, hooks) { rec.onInbound = hooks.onInbound; rec.connected = true; return { id }; },
    async disconnect() { rec.connected = false; },
    ack() { rec.acks++; },
    async sendOne(cfg, target, content) {
      rec.sends.push({ target, content });
      if (rec.sendOneImpl) return rec.sendOneImpl(content);
    },
    async testConnection() { return rec.testImpl ? rec.testImpl() : { ok: true }; },
  };
  if (opts.resolveSender) {
    adapter.resolveSender = async (cfg, senderId, ctx) => { rec.resolves.push(senderId); return rec.resolveImpl ? rec.resolveImpl(senderId) : null; };
  }
  if (opts.ackCard) {
    adapter.sendAckCard = async (cfg, target, status, ctx) => { rec.cards.push({ target, status }); return rec.ackImpl ? rec.ackImpl() : { outTrackId: 'ot-' + id }; };
    adapter.updateAckCard = async (cfg, target, handle, text, status, ctx) => { rec.updates.push({ handle, text, status }); return rec.updateImpl ? rec.updateImpl() : true; };
  }
  core.registerAdapter(adapter);
  return rec;
}

const recPlain = makeRich('dpPlain');
const recCard = makeRich('dpCard', { ackCard: true });
const recResolve = makeRich('dpResolve', { resolveSender: true });
const recRate = makeRich('dpRate', { rateLimit: { max: 1, windowMs: 40 } });

const tick = (n = 5) => new Promise((r) => setTimeout(r, n));

let injects, interrupted, streaming, available, sendOk, replyText, liveText, cfg, turnUsage;

function deps(getConfig) {
  return {
    sendPrompt: (text, cb) => { injects.push(text); if (cb) cb(sendOk); },
    interrupt: () => { interrupted++; },
    isSessionAvailable: () => available,
    isStreaming: () => streaming,
    getReplyText: () => liveText || replyText,
    getConfig,
    getLiveText: () => liveText,
    resetLiveText: () => { liveText = ''; },
    getTurnUsage: () => turnUsage,
  };
}

function inbound(rec, over = {}) {
  const conversationId = over.conversationId ?? 'c1';
  const senderId = over.senderId ?? 'u1';
  return rec.onInbound({
    text: over.content ?? 'hi',
    conversationId,
    isGroup: false,
    senderId,
    senderName: over.senderName,
    senderAvatar: over.senderAvatar,
    msgId: over.msgId ?? 'm' + Math.random(),
    target: { conversationId, senderId },
  }, null);
}

function auditFor(id) {
  const p = join(tmpDir, `${id}-audit.log`);
  return existsSync(p) ? readFileSync(p, 'utf-8') : '';
}

before(() => {
  cfg = { enabled: true, appKey: 'x', appSecret: 'y', allowStaffIds: [], maxChunkChars: 3800 };
});

beforeEach(async () => {
  for (const id of ['dpPlain', 'dpCard', 'dpResolve', 'dpRate']) core.__resetForTests(id);
  for (const r of [recPlain, recCard, recResolve, recRate]) { r.onInbound = null; r.sends = []; r.acks = 0; r.cards = []; r.updates = []; r.resolves = []; r.sendOneImpl = null; r.updateImpl = null; r.ackImpl = null; r.resolveImpl = null; r.testImpl = null; }
  injects = []; interrupted = 0; streaming = false; available = true; sendOk = true; replyText = ''; liveText = ''; turnUsage = null;
});

describe('sender resolution (resolveAndPersistSender)', () => {
  it('calls resolveSender to fill a missing name and positive-caches the sender', async () => {
    recResolve.resolveImpl = () => ({ name: 'Resolved Name', avatar: 'http://a/x.png' });
    await core.startBridge('dpResolve', deps(() => cfg));
    await inbound(recResolve, { msgId: 'r1', content: 'hi', senderId: 'sUser' }); // no senderName → resolveSender invoked
    await tick();
    assert.deepEqual(recResolve.resolves, ['sUser'], 'resolveSender called once for the missing-name sender');
    // a second inbound from the same sender within TTL must NOT call resolveSender again (positive cache)
    await inbound(recResolve, { msgId: 'r2', content: 'hi2', senderId: 'sUser' });
    await tick();
    assert.deepEqual(recResolve.resolves, ['sUser'], 'positive cache suppresses a second resolve');
  });

  it('negative-caches when resolveSender returns nothing (no name, no avatar)', async () => {
    recResolve.resolveImpl = () => null;
    await core.startBridge('dpResolve', deps(() => cfg));
    await inbound(recResolve, { msgId: 'n1', content: 'hi', senderId: 'ghost' });
    await tick();
    assert.deepEqual(recResolve.resolves, ['ghost']);
    // negative cache (10min TTL) → no immediate re-resolve
    await inbound(recResolve, { msgId: 'n2', content: 'hi', senderId: 'ghost' });
    await tick();
    assert.deepEqual(recResolve.resolves, ['ghost'], 'negative cache suppresses immediate retry');
  });

  it('swallows a throwing resolveSender and records resolve-sender-error in the audit log', async () => {
    recResolve.resolveImpl = () => { throw new Error('contact api down'); };
    await core.startBridge('dpResolve', deps(() => cfg));
    await inbound(recResolve, { msgId: 'e1', content: 'hi', senderId: 'boom' });
    await tick();
    assert.match(auditFor('dpResolve'), /resolve-sender-error/);
    // injection still happened despite the resolve failure (resolution is best-effort, non-blocking)
    assert.equal(injects.length, 1);
  });

  it('skips resolveSender entirely when the inbound already carries name + avatar', async () => {
    await core.startBridge('dpResolve', deps(() => cfg));
    await inbound(recResolve, { msgId: 'f1', content: 'hi', senderId: 'full', senderName: 'Has Name', senderAvatar: 'http://a' });
    await tick();
    assert.deepEqual(recResolve.resolves, [], 'no contact-API call when fields are already present');
  });
});

describe('ack card finalize + update paths', () => {
  it('updateAckCard receives the reply text on turn_end (single chunk → card update, no sendOne)', async () => {
    await core.startBridge('dpCard', deps(() => cfg));
    await inbound(recCard, { msgId: 'c1', content: 'go' });
    await tick();
    assert.equal(recCard.cards.length, 1, 'ack card created on inject');
    replyText = 'the reply';
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    assert.equal(recCard.updates.length, 1, 'card updated in place');
    assert.match(recCard.updates[0].text, /the reply/);
    assert.equal(recCard.updates[0].status, 'done');
    assert.ok(!recCard.sends.some((s) => /the reply/.test(s.content)), 'no fallback sendOne when the card update succeeds');
  });

  it('multi-chunk reply: card update carries chunk 1, remaining chunks go via sendOne', async () => {
    cfg = { ...cfg, maxChunkChars: 200 };
    await core.startBridge('dpCard', deps(() => cfg));
    await inbound(recCard, { msgId: 'm1', content: 'go' });
    await tick();
    const longText = Array.from({ length: 3 }, (_, i) => `chunk${i} ` + 'z'.repeat(180)).join('\n\n');
    replyText = longText;
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    assert.equal(recCard.updates.length, 1);
    assert.ok(recCard.sends.length >= 1, 'overflow chunks sent via sendOne after the card update');
    cfg = { ...cfg, maxChunkChars: 3800 };
  });

  it('falls back to sendReply when updateAckCard returns false', async () => {
    recCard.updateImpl = () => false;
    await core.startBridge('dpCard', deps(() => cfg));
    await inbound(recCard, { msgId: 'u1', content: 'go' });
    await tick();
    replyText = 'fallback reply';
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    assert.ok(recCard.sends.some((s) => /fallback reply/.test(s.content)), 'reply re-sent via sendOne when card update fails');
  });

  it('catches a throwing updateAckCard and still delivers the reply via sendReply', async () => {
    recCard.updateImpl = () => { throw new Error('card put 500'); };
    await core.startBridge('dpCard', deps(() => cfg));
    await inbound(recCard, { msgId: 't1', content: 'go' });
    await tick();
    replyText = 'still delivered';
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    assert.match(auditFor('dpCard'), /card-update-error/);
    assert.ok(recCard.sends.some((s) => /still delivered/.test(s.content)));
  });

  it('ackCard:false config skips the card path (injects, no card created, no ack send)', async () => {
    cfg = { ...cfg, ackCard: false };
    await core.startBridge('dpCard', deps(() => cfg));
    await inbound(recCard, { msgId: 'p1', content: 'go' });
    await tick();
    assert.equal(recCard.cards.length, 0, 'no card when ackCard:false');
    assert.equal(injects.length, 1, 'prompt still injected');
    // The reply still routes via sendReply on turn_end (no ack card to update).
    replyText = 'reply text';
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    assert.ok(recCard.sends.some((s) => /reply text/.test(s.content)), 'turn_end reply sent via sendOne (no card)');
    cfg = { ...cfg, ackCard: undefined };
  });
});

describe('usage/cost footer (cfg.usageFooter)', () => {
  // LANG/LANGUAGE/LC_ALL are pinned to en at the top of this file → footer template is English.
  it('usageFooter:true + usage → plain reply ends with the footer', async () => {
    cfg = { ...cfg, usageFooter: true, ackCard: false };
    turnUsage = { inputTokens: 12300, outputTokens: 1200, costUSD: 0.043 };
    await core.startBridge('dpPlain', deps(() => cfg));
    await inbound(recPlain, { msgId: 'u1', content: 'go' });
    await tick();
    replyText = 'the reply';
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    const sent = recPlain.sends.map((s) => s.content).join('\n');
    assert.match(sent, /the reply/);
    assert.match(sent, /· 12\.3k in \/ 1\.2k out · \$0\.043/, 'footer with cost appended');
    cfg = { ...cfg, usageFooter: undefined, ackCard: undefined };
  });

  it('usageFooter:false / undefined → no footer even with usage', async () => {
    cfg = { ...cfg, ackCard: false };
    turnUsage = { inputTokens: 5000, outputTokens: 500, costUSD: 0.01 };
    await core.startBridge('dpPlain', deps(() => cfg));
    await inbound(recPlain, { msgId: 'u2', content: 'go' });
    await tick();
    replyText = 'the reply';
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    const sent = recPlain.sends.map((s) => s.content).join('\n');
    assert.match(sent, /the reply/);
    assert.ok(!/in \/ .* out/.test(sent), 'no footer when usageFooter not enabled');
  });

  it('usageFooter:true but getTurnUsage null → no footer', async () => {
    cfg = { ...cfg, usageFooter: true, ackCard: false };
    turnUsage = null;
    await core.startBridge('dpPlain', deps(() => cfg));
    await inbound(recPlain, { msgId: 'u3', content: 'go' });
    await tick();
    replyText = 'the reply';
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    const sent = recPlain.sends.map((s) => s.content).join('\n');
    assert.ok(!/in \/ .* out/.test(sent), 'no footer when usage is null');
    cfg = { ...cfg, usageFooter: undefined, ackCard: undefined };
  });

  it('costUSD=0 → tokens only, no $ segment (model has no pricing)', async () => {
    cfg = { ...cfg, usageFooter: true, ackCard: false };
    turnUsage = { inputTokens: 800, outputTokens: 120, costUSD: 0 };
    await core.startBridge('dpPlain', deps(() => cfg));
    await inbound(recPlain, { msgId: 'u4', content: 'go' });
    await tick();
    replyText = 'the reply';
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    const sent = recPlain.sends.map((s) => s.content).join('\n');
    assert.match(sent, /· 800 in \/ 120 out/, 'tokens shown');
    assert.ok(!/\$/.test(sent), 'no $ segment when cost is 0');
    cfg = { ...cfg, usageFooter: undefined, ackCard: undefined };
  });

  it('footer reaches the ack-card finalize text (card path, not just plain sendReply)', async () => {
    cfg = { ...cfg, usageFooter: true };
    turnUsage = { inputTokens: 2000, outputTokens: 300, costUSD: 0.005 };
    await core.startBridge('dpCard', deps(() => cfg));
    await inbound(recCard, { msgId: 'u5', content: 'go' });
    await tick();
    replyText = 'card reply';
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    assert.equal(recCard.updates.length, 1);
    assert.match(recCard.updates[0].text, /card reply/);
    assert.match(recCard.updates[0].text, /· 2k in \/ 300 out · \$0\.005/, 'footer in the card finalize text');
    cfg = { ...cfg, usageFooter: undefined };
  });

  it('footer separated from the body by \\n\\n (not glued)', async () => {
    cfg = { ...cfg, usageFooter: true, ackCard: false };
    turnUsage = { inputTokens: 100, outputTokens: 50, costUSD: 0.001 };
    await core.startBridge('dpPlain', deps(() => cfg));
    await inbound(recPlain, { msgId: 'sep1', content: 'go' });
    await tick();
    replyText = 'plain body';
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    const sent = recPlain.sends.map((s) => s.content).join('');
    assert.match(sent, /plain body\n\n· 100 in \/ 50 out/, 'footer separated by a blank line');
    cfg = { ...cfg, usageFooter: undefined, ackCard: undefined };
  });

  it('footer survives the >MAX_CHUNKS_PER_TURN chunk cap (plain path)', async () => {
    cfg = { ...cfg, usageFooter: true, ackCard: false, maxChunkChars: 200 };
    turnUsage = { inputTokens: 8000, outputTokens: 900, costUSD: 0.02 };
    await core.startBridge('dpPlain', deps(() => cfg));
    await inbound(recPlain, { msgId: 'cap1', content: 'go' });
    await tick();
    // >5 chunks at maxChunkChars=200
    replyText = Array.from({ length: 8 }, (_, i) => `seg${i} ` + 'z'.repeat(180)).join('\n\n');
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    const all = recPlain.sends.map((s) => s.content);
    const joined = all.join('\n');
    assert.ok(all.length <= 5, 'chunk cap applied');
    assert.match(joined, /· 8k in \/ 900 out · \$0\.02/, 'footer re-appended after the chunk cap');
    assert.match(joined, /truncated|截断/i, 'truncation marker present');
    cfg = { ...cfg, usageFooter: undefined, ackCard: undefined, maxChunkChars: 3800 };
  });
});

describe('rate-limit gate wait branch', () => {
  it('blocks the reply send within the window, then proceeds after the window elapses', async () => {
    await core.startBridge('dpRate', deps(() => cfg));
    await inbound(recRate, { msgId: 'rl', content: 'go' });
    await tick();
    // rateLimit max=1/40ms. inbound already fired the ackProcessing send ("thinking…"), which
    // consumed the single slot. The reply text below is "a\n\nbbbbbbbbbb" (13 chars ≤ maxChunkChars
    // 3800) → chunkText returns ONE chunk. So this is *ack + single-chunk reply contend for one slot*
    // (NOT a multi-chunk reply): the reply's rateLimitGate must await a full window before it can send.
    assert.equal(recRate.sends.length, 1, 'only the ackProcessing send landed before turn_end');
    const t0 = Date.now();
    replyText = 'a' + '\n\n' + 'b'.repeat(10);
    await core.notifyTurnEnd('s', Date.now(), null);
    const elapsed = Date.now() - t0;
    // Regression guard: if rateLimitGate's `await setTimeout(wait)` (im-bridge-core.js wait branch) is
    // deleted (i.e. the gate stops blocking), elapsed collapses to ~0 and this fails. windowMs is 40ms;
    // allow margin for timer slack but require most of a window to have elapsed.
    assert.ok(elapsed >= 35, `reply send must wait ~one window; elapsed=${elapsed}ms`);
    // Both sends landed (ack first, then the gated reply), in order — the reply was blocked, not dropped.
    assert.equal(recRate.sends.length, 2, 'ack + reply both delivered, reply not dropped');
    assert.match(recRate.sends[1].content, /^a\n\nb+$/, 'the gated 2nd send is the reply text');
  });
});

// These exercise armActiveInjection's reply-timeout (PENDING_TIMEOUT_MS) and idle-poll
// (IDLE_POLL_INTERVAL_MS × THRESHOLD) timers. Both are wall-clock minutes, so we drive them
// with node:test mock timers. After enabling mock timers, NEVER call a real setTimeout (it is
// mocked and would never fire) — drain promise chains with the microtask helper instead.
const drain = async (n = 12) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

describe('reply-timeout + idle-poll timers (mock timers)', () => {
  it('fires a reply-timeout that finalizes the ack card and replies, then drains', async (t) => {
    await core.startBridge('dpCard', deps(() => cfg));
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    inbound(recCard, { msgId: 'to1', content: 'go' });   // sync up to the writeToPtySequential cb
    await drain();                                         // settle the ack-card promise chain
    t.mock.timers.tick(10 * 60_000 + 100);                // jump past PENDING_TIMEOUT_MS (10min, non-worker)
    await drain(30);                                       // let the timeout handler's awaits resolve
    assert.match(auditFor('dpCard'), /reply-timeout/);
    // The card was finalized with the ackTimeout status (error), or a fallback reply went out.
    assert.ok(recCard.updates.some((u) => u.status === 'error') || recCard.sends.some((s) => /timeout|超时/i.test(s.content)));
  });

  it('idle-poll synthesises a turn_end after streaming starts then goes quiet', async (t) => {
    // streaming=false at inbound time so the prompt actually injects and arms the idle poll.
    streaming = false;
    await core.startBridge('dpCard', deps(() => cfg));
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    inbound(recCard, { msgId: 'id1', content: 'go' });   // injects + arms idle poll
    await drain();
    streaming = true;                 // the turn is now streaming
    t.mock.timers.tick(5_000);        // poll 1: sees streaming → sawStreaming=true, idle count 0
    streaming = false;                // turn went quiet
    t.mock.timers.tick(5_000);        // poll 2: idle count 1
    t.mock.timers.tick(5_000);        // poll 3: idle count 2
    t.mock.timers.tick(5_000);        // poll 4: idle count 3 == THRESHOLD → synthetic notifyTurnEnd
    await drain(30);
    assert.match(auditFor('dpCard'), /idle-turn-end/);
  });
});

describe('lifecycle: stop / reload / startAll / stopAll', () => {
  it('stopBridge finalizes the in-flight ack card with a noSession status', async () => {
    await core.startBridge('dpCard', deps(() => cfg));
    await inbound(recCard, { msgId: 'st1', content: 'go' });
    await tick();
    await core.stopBridge('dpCard');
    assert.equal(core.isBridgeRunning('dpCard'), false);
    assert.ok(recCard.updates.some((u) => u.status === 'error'), 'ack card finalized on stop');
  });

  it('reloadBridge stops then restarts a platform (idempotent)', async () => {
    await core.startBridge('dpPlain', deps(() => cfg));
    assert.equal(core.isBridgeRunning('dpPlain'), true);
    await core.reloadBridge('dpPlain', deps(() => cfg));
    assert.equal(core.isBridgeRunning('dpPlain'), true, 'still running after reload');
  });

  it('testConnection catches a throwing adapter and returns ok:false', async () => {
    recPlain.testImpl = () => { throw new Error('cannot reach'); };
    await core.startBridge('dpPlain', deps(() => cfg));
    const r = await core.testConnection('dpPlain', cfg);
    assert.equal(r.ok, false);
    assert.match(r.detail, /cannot reach/);
  });

  it('testConnection returns a not-found shape for an unknown platform', async () => {
    const r = await core.testConnection('no-such-platform', cfg);
    assert.equal(r.ok, false);
    assert.match(r.detail, /unknown/);
  });

  it('startAll / stopAll fan out across registered platforms', async () => {
    await core.startAll((id) => deps(() => cfg));
    assert.equal(core.isBridgeRunning('dpPlain'), true);
    assert.equal(core.isBridgeRunning('dpCard'), true);
    await core.stopAll();
    assert.equal(core.isBridgeRunning('dpPlain'), false);
    assert.equal(core.isBridgeRunning('dpCard'), false);
  });
});

describe('__resetAllForTests', () => {
  it('card-update path truncates when the reply exceeds MAX_CHUNKS_PER_TURN (5) chunks', async () => {
    cfg = { ...cfg, maxChunkChars: 120 };
    await core.startBridge('dpCard', deps(() => cfg));
    await inbound(recCard, { msgId: 'big1', content: 'go' });
    await tick();
    // 8 paragraphs each just over the 120-char cap → 8 chunks → capped to 5 with a truncation marker
    const huge = Array.from({ length: 8 }, (_, i) => `para${i} ` + 'w'.repeat(115)).join('\n\n');
    replyText = huge;
    await core.notifyTurnEnd('s', Date.now(), null);
    await tick();
    assert.equal(recCard.updates.length, 1, 'first chunk delivered via the card update');
    // chunk 1 (the card) + 4 overflow sends = 5 total chunks, last one truncated
    assert.equal(recCard.sends.length, 4, 'remaining 4 of the 5 capped chunks sent via sendOne');
    assert.match(recCard.sends.at(-1).content, /截断|truncated/i, 'the 5th (last) chunk carries the truncation marker');
    cfg = { ...cfg, maxChunkChars: 3800 };
  });

  it('__resetAllForTests clears every platform', async () => {
    await core.startBridge('dpPlain', deps(() => cfg));
    await core.startBridge('dpCard', deps(() => cfg));
    core.__resetAllForTests();
    assert.equal(core.isBridgeRunning('dpPlain'), false);
    assert.equal(core.isBridgeRunning('dpCard'), false);
  });
});

after(() => {
  for (const id of ['dpPlain', 'dpCard', 'dpResolve', 'dpRate']) core.__resetForTests(id);
  rmSync(tmpDir, { recursive: true, force: true });
});

import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// The core writes per-platform audit logs into LOG_DIR; redirect it before import.
const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-imcore-test-'));
process.env.CCV_LOG_DIR = tmpDir;
// Pin the worker locale: the usage-footer assertions match English footer text (server i18n freezes
// currentLang from LANG/LANGUAGE/LC_ALL at module load). LANGUAGE/LC_ALL are also deleted defensively.
process.env.LANG = 'en_US.UTF-8';
delete process.env.LANGUAGE;
delete process.env.LC_ALL;

const core = await import('../server/lib/im/im-bridge-core.js');

// Two fake adapters reuse the server.dingtalk.* i18n namespace so tr() resolves without new keys.
function makeFake(id) {
  const rec = { onInbound: null, connected: false, acks: 0, sends: [] };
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

const recA = makeFake('imA');
const recB = makeFake('imB');

// marker now carries the sender id: ⟦im:<id>:<senderId>⟧ (fixtures default senderId to 'u1').
const MARK = (id, s) => `⟦im:${id}:u1⟧` + s;
const tick = () => new Promise((r) => setTimeout(r, 5));

// Shared Pi/SDK harness deps — one session for both platforms (the whole point of the single-flight).
let injects, interrupted, streaming, available, sendOk, replyText, liveText, cfgA, cfgB;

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
  };
}

// A deps variant whose getTurnUsage is stateful: returns the current turnUsage, and clears it when the
// SAME adapter's next injection runs sendPrompt (mirroring the harness clearing lastTurnUsage). The
// queued message must be on the SAME platform so drainAll re-arms THIS dep — that's what clears it.
function depsWithClearingUsage(getConfig, usageRef) {
  const d = deps(getConfig);
  d.sendPrompt = (text, cb) => { usageRef.current = null; injects.push(text); if (cb) cb(sendOk); };
  d.getTurnUsage = () => usageRef.current;
  return d;
}

function inbound(rec, over = {}) {
  const conversationId = over.conversationId ?? 'c1';
  const senderId = over.senderId ?? 'u1';
  return rec.onInbound({
    text: over.content ?? 'hi',
    conversationId,
    isGroup: false,
    senderId,
    msgId: over.msgId ?? 'm' + Math.random(),
    target: { conversationId, senderId },
  }, null);
}

before(async () => {
  cfgA = { enabled: true, appKey: 'a', appSecret: 'a', allowStaffIds: [], maxChunkChars: 3800 };
  cfgB = { enabled: true, appKey: 'b', appSecret: 'b', allowStaffIds: [], maxChunkChars: 3800 };
});

beforeEach(async () => {
  core.__resetForTests('imA');
  core.__resetForTests('imB');
  recA.onInbound = null; recA.sends = []; recA.acks = 0;
  recB.onInbound = null; recB.sends = []; recB.acks = 0;
  injects = []; interrupted = 0;
  streaming = false; available = true; sendOk = true; replyText = ''; liveText = '';
  await core.startBridge('imA', deps(() => cfgA));
  await core.startBridge('imB', deps(() => cfgB));
});

describe('generic orchestration through a non-DingTalk adapter', () => {
  it('acks, marks origin with the adapter id, and injects via sendPrompt', async () => {
    await inbound(recA, { msgId: 'm1', content: 'hello' });
    assert.equal(recA.acks, 1);
    assert.equal(injects[0], MARK('imA', 'hello'));
  });

  it('dedups a redelivered msgId', async () => {
    await inbound(recA, { msgId: 'dup', content: 'x' });
    await inbound(recA, { msgId: 'dup', content: 'x' });
    assert.equal(injects.length, 1);
  });

  it('allowlist blocks a non-listed sender (per-adapter allowListField)', async () => {
    cfgA = { ...cfgA, allowStaffIds: ['u1'] };
    await inbound(recA, { msgId: 'm1', senderId: 'intruder', content: 'x' });
    assert.equal(injects.length, 0);
    await inbound(recA, { msgId: 'm2', senderId: 'u1', content: 'ok' });
    assert.equal(injects[0], MARK('imA', 'ok'));
  });

  it('sanitizes inbound text: strips control bytes and CR before injection', async () => {
    // A crafted message with control bytes / CR is stripped before injection.
    await inbound(recA, { msgId: 's1', content: 'a\x07b\rc' });
    // \x07 (control) and \r removed → 'abc', origin-marked.
    assert.equal(injects[0], MARK('imA', 'abc'));
  });

  it('caps a reply at MAX_CHUNKS_PER_TURN (5) and appends a truncation marker', async () => {
    cfgA = { ...cfgA, maxChunkChars: 500 };           // late-bound via deps(() => cfgA); no re-prime needed
    await inbound(recA, { msgId: 'c1', content: 'go' }); // arm the slot (A owns it)
    await tick(); // let the ack card promise settle (ackProcessing text send)
    const ackSends = recA.sends.length;
    // Six ~300-char paragraphs → six chunks (two won't fit in 500) → capped to five.
    const sixParas = Array.from({ length: 6 }, (_, i) => `P${i}`.padEnd(300, 'x')).join('\n\n');
    replyText = sixParas;
    await core.notifyTurnEnd('s', Date.now(), null);
    const replySends = recA.sends.slice(ackSends);
    assert.equal(replySends.length, 5, 'six chunks capped to five');
    assert.match(replySends.at(-1).content, /截断|truncated/i, 'last chunk carries a truncation marker');
  });
});

describe('cross-adapter single-flight', () => {
  it('only one adapter injects at a time; the other is deferred, not dropped, then drains', async () => {
    await inbound(recA, { msgId: 'a1', content: 'a-first' }); // A injects, owns the slot
    assert.equal(injects.length, 1);
    await inbound(recB, { msgId: 'b1', content: 'b-first' }); // B must NOT inject while A holds the slot
    assert.equal(injects.length, 1, 'B is blocked by the shared single-flight');
    assert.ok(recB.sends.some((s) => /busy|正在忙/i.test(s.content)), 'B sender told it is queued');

    // A's turn ends → reply routes to A, slot releases, B drains
    replyText = 'A reply';
    await core.notifyTurnEnd('s', Date.now(), null);
    assert.equal(injects.length, 2, 'B injects after A releases the slot');
    assert.equal(injects[1], MARK('imB', 'b-first'));
    assert.match(recA.sends.at(-1).content, /A reply/);
  });

  it('notifyTurnEnd routes ONLY to the owning adapter', async () => {
    await inbound(recA, { msgId: 'a1', content: 'x' });
    replyText = 'owned by A';
    await core.notifyTurnEnd('s', Date.now(), null);
    assert.ok(recA.sends.some((s) => /owned by A/.test(s.content)));
    assert.ok(!recB.sends.some((s) => /owned by A/.test(s.content)), 'B must never receive A\'s reply');
  });

  it('usage footer: getTurnUsage read before drainAll re-arms the next injection', async () => {
    // Single-adapter shape (matches production: one platform per worker). A injects and owns the
    // slot; a SECOND message on the SAME adapter queues. notifyTurnEnd's drainAll() re-arms the
    // queued injection on THIS dep, whose sendPrompt clears usageRef. If getTurnUsage were read
    // AFTER drainAll, it would see null → no footer. The test fails against that mutant.
    const usageRef = { current: null };
    core.__resetForTests('imA');
    await core.startBridge('imA', depsWithClearingUsage(() => ({ ...cfgA, usageFooter: true }), usageRef));
    await inbound(recA, { msgId: 'a1', content: 'a-first' });   // inject (sendPrompt clears usageRef), owns slot
    usageRef.current = { inputTokens: 1000, outputTokens: 100, costUSD: 0.001 }; // A's turn usage, at settle
    await inbound(recA, { msgId: 'a2', content: 'a-queued' });  // SAME adapter queues behind the slot
    replyText = 'A reply';
    await core.notifyTurnEnd('s', Date.now(), null);
    assert.match(recA.sends.map((s) => s.content).join('\n'), /· 1k in \/ 100 out · \$0\.001/, 'footer uses A turn usage (read before drainAll)');
    assert.equal(injects.length, 2, 'queued prompt drained after slot release');
  });

  it('a /stop from the OTHER platform releases the slot globally (interrupt + unwedge)', async () => {
    await inbound(recA, { msgId: 'a1', content: 'long task' }); // A owns the slot
    await inbound(recB, { msgId: 'b1', content: '/stop' });       // B interrupts the shared session
    assert.equal(interrupted, 1, 'interrupt() sent to the shared session');
    // slot released → a new prompt from A can inject again
    await inbound(recA, { msgId: 'a2', content: 'again' });
    assert.equal(injects.at(-1), MARK('imA', 'again'));
  });

  it('a failed injection releases the slot globally so the other platform proceeds', async () => {
    sendOk = false;
    await inbound(recA, { msgId: 'a1', content: 'will fail' });
    await tick();
    assert.ok(recA.sends.some((s) => /注入失败|Injection failed/.test(s.content)));
    sendOk = true;
    await inbound(recB, { msgId: 'b1', content: 'b ok' }); // slot is free → B injects
    assert.equal(injects.at(-1), MARK('imB', 'b ok'));
  });

  it('drops a turn_end whose ts predates the injection (slot kept, no cross-turn leak)', async () => {
    const before = Date.now();
    await inbound(recA, { msgId: 'a1', content: 'x' }); // arms at since ≈ now (≥ before)
    await inbound(recB, { msgId: 'b1', content: 'queued' }); // blocked
    replyText = 'stale';
    await core.notifyTurnEnd('s', before - 1000, null); // ts < since → ignored
    assert.equal(injects.length, 1, 'stale turn_end must not release the slot');
    assert.ok(!recA.sends.some((s) => /stale/.test(s.content)), 'stale text must not be sent');
    // a real turn_end (ts ≥ since) then releases and B drains
    replyText = 'real';
    await core.notifyTurnEnd('s', Date.now() + 10, null);
    assert.equal(injects.length, 2);
  });

  it('is idempotent when a turn_end is delivered twice for one injection', async () => {
    await inbound(recA, { msgId: 'a1', content: 'x' });
    const ts = Date.now();
    replyText = 'once';
    await core.notifyTurnEnd('s', ts, null);
    await core.notifyTurnEnd('s', ts, null); // doubled delivery of the same turn
    assert.equal(recA.sends.filter((s) => /once/.test(s.content)).length, 1, 'doubled turn_end must not resend');
  });
});

describe('status + lifecycle', () => {
  it('reports running per platform and stop releases an owned slot', async () => {
    assert.equal(core.isBridgeRunning('imA'), true);
    assert.equal(core.isBridgeRunning('imB'), true);
    await inbound(recA, { msgId: 'a1', content: 'x' }); // A owns the slot
    assert.equal(injects.length, 1);
    await core.stopBridge('imA'); // A (the owner) stops → owned slot must release
    assert.equal(core.isBridgeRunning('imA'), false);
    // B is still running; its next prompt injects (slot was freed by A's stop)
    await inbound(recB, { msgId: 'b1', content: 'go' });
    assert.equal(injects.at(-1), MARK('imB', 'go'));
  });

  it('getBridgeStatus is null-safe for an unknown platform', () => {
    const s = core.getBridgeStatus('nope');
    assert.equal(s.running, false);
    assert.equal(s.boundConversationId, null);
  });

  it('isolates a failing adapter connect (running=false + lastError); others keep running', async () => {
    core.registerAdapter({
      id: 'imThrow', i18nNs: 'server.dingtalk', allowListField: 'allowStaffIds',
      capabilities: {}, rateLimit: { max: 1000, windowMs: 60_000 },
      hasCreds: () => true, statusFields: () => ({}),
      async connect() { throw new Error('boom'); },
      async disconnect() {}, ack() {}, async sendOne() {}, async testConnection() { return { ok: false }; },
    });
    await core.startBridge('imThrow', deps(() => ({ enabled: true, appKey: 'x', appSecret: 'y', allowStaffIds: [], maxChunkChars: 3800 })));
    assert.equal(core.isBridgeRunning('imThrow'), false);
    assert.match(core.getBridgeStatus('imThrow').lastError || '', /boom/);
    assert.equal(core.isBridgeRunning('imA'), true, 'a sibling adapter is unaffected');
    core.__resetForTests('imThrow');
  });
});

// ─── 逐字流式（钉钉 AI 卡片）：streamTimer 贯穿 slot 生命周期 + 注入轮次重置 + finalize 权威全文 ───
function makeStreamFake(id) {
  const rec = { onInbound: null, pushes: [], finals: [], handle: { outTrackId: 'ot-' + id, streaming: true } };
  const adapter = {
    id, i18nNs: 'server.dingtalk', allowListField: 'allowStaffIds',
    capabilities: {}, rateLimit: { max: 1000, windowMs: 60_000 },
    hasCreds: () => true, statusFields: () => ({}),
    async connect(cfg, hooks) { rec.onInbound = hooks.onInbound; return { id }; },
    async disconnect() {}, ack() {}, async sendOne() {}, async testConnection() { return { ok: true }; },
    async sendAckCard() { return rec.handle; },
    async streamCardText(cfg, target, handle, fullText) {
      rec.inFlight = (rec.inFlight || 0) + 1;
      rec.maxInFlight = Math.max(rec.maxInFlight || 0, rec.inFlight);
      if (rec.gate) await rec.gate;          // 单测可经 rec.gate 阻塞一帧，制造 await 期间的并发探测
      rec.pushes.push(fullText);
      rec.inFlight--;
      return true;
    },
    async updateAckCard(cfg, target, handle, content, status) { rec.finals.push({ content, status }); return true; },
  };
  core.registerAdapter(adapter);
  return rec;
}
const recS = makeStreamFake('imS');
const waitTicks = () => new Promise((r) => setTimeout(r, 45)); // 多个 8ms tick

describe('DingTalk AI-card streaming (streamTimer)', () => {
  let liveText, resetCount, sCfg, streamingS, sTurnUsage;
  function sDeps() {
    return {
      sendPrompt: (text, cb) => { if (cb) cb(true); },
      interrupt: () => {},
      isSessionAvailable: () => true,
      isStreaming: () => streamingS,
      getReplyText: () => liveText,
      getConfig: () => sCfg,
      getLiveText: () => liveText,
      resetLiveText: () => { resetCount++; liveText = ''; },
      getTurnUsage: () => sTurnUsage,
    };
  }
  const inS = (over = {}) => recS.onInbound({
    text: over.content ?? 'hi', conversationId: 'c1', senderId: 'u1',
    msgId: over.msgId ?? 'm' + Math.random(), target: { conversationId: 'c1', senderId: 'u1' },
  }, null);

  beforeEach(async () => {
    core.__resetForTests('imS');
    recS.onInbound = null; recS.pushes = []; recS.finals = [];
    recS.gate = null; recS.inFlight = 0; recS.maxInFlight = 0;
    liveText = ''; resetCount = 0; streamingS = false; sTurnUsage = null; // 注入时不在 streaming → drainQueue 才会 arm
    sCfg = { enabled: true, appKey: 's', appSecret: 's', allowStaffIds: [], maxChunkChars: 3800, ackCard: true, aiCardTemplateId: 'ai1' };
    core.__setStreamTickMsForTests(8);
    await core.startBridge('imS', sDeps());
  });
  after(() => core.__setStreamTickMsForTests(undefined));

  it('resets live text at arm, then pushes only once growth ≥ threshold', async () => {
    await inS({ msgId: 's1' });
    assert.equal(resetCount, 1, 'live text reset at injection arm (per-turn, not per-API-call)');
    liveText = 'x'.repeat(5); await waitTicks();
    assert.equal(recS.pushes.length, 0, 'no push below the 20-char threshold');
    liveText = 'y'.repeat(40); await waitTicks();
    assert.ok(recS.pushes.length >= 1, 'pushes after growth ≥ threshold');
    assert.equal(recS.pushes.at(-1), 'y'.repeat(40), 'pushes the full accumulated text (isFull)');
  });

  it('keeps pushing while isStreaming() is false (survives tool-gap flicker)', async () => {
    await inS({ msgId: 's2' });
    liveText = 'a'.repeat(40); await waitTicks();
    const n1 = recS.pushes.length;
    assert.ok(n1 >= 1);
    // isStreaming stays false (the tool gap) — the slot-lifetime timer must keep pushing as text grows.
    liveText = 'a'.repeat(40) + '\n\n' + 'b'.repeat(40); await waitTicks();
    assert.ok(recS.pushes.length > n1, 'still pushes across the isStreaming() false window');
  });

  it('finalizes with the authoritative reply text and stops the timer', async () => {
    await inS({ msgId: 's3' });
    liveText = 'partial '.repeat(5); await waitTicks();
    assert.ok(recS.pushes.length >= 1);
    liveText = 'FINAL authoritative answer'; // getReplyText() returns the final text at turn end
    await core.notifyTurnEnd('s', Date.now(), null);
    assert.equal(recS.finals.length, 1);
    assert.equal(recS.finals[0].content, 'FINAL authoritative answer');
    assert.equal(recS.finals[0].status, 'done');
    const afterFinal = recS.pushes.length;
    liveText = 'z'.repeat(200); await waitTicks();
    assert.equal(recS.pushes.length, afterFinal, 'no mid-stream push after finalize releases the slot');
  });

  it('stops pushing after a /stop releases the slot', async () => {
    await inS({ msgId: 's4', content: 'task' });
    liveText = 'q'.repeat(40); await waitTicks();
    const afterFirst = recS.pushes.length;
    await inS({ msgId: 's5', content: '/stop' });
    liveText = 'q'.repeat(40) + 'w'.repeat(200); await waitTicks();
    assert.equal(recS.pushes.length, afterFirst, 'no push after /stop clears the streamTimer');
  });

  it('caps mid-stream pushes at STREAM_MAX_FRAMES (billing guard)', async () => {
    await inS({ msgId: 's6' });
    let s = '';
    for (let i = 0; i < 30; i++) { s += 'x'.repeat(25); liveText = s; await new Promise((r) => setTimeout(r, 12)); }
    await waitTicks();
    // 30 次足量增长若无上限会推 30 帧；硬上限 25 必须挡住（≤25 才算未回归）。
    assert.ok(recS.pushes.length <= 25, `mid-stream pushes capped at 25, got ${recS.pushes.length}`);
    assert.ok(recS.pushes.length >= 10, 'streaming actually drove many frames (approached the cap)');
  });

  it('finalize truncates the reply text beyond STREAM_MAX_CHARS', async () => {
    await inS({ msgId: 's7' });
    liveText = 'partial'; await waitTicks();
    liveText = 'y'.repeat(25_000); // the authoritative reply text returned by getReplyText()
    await core.notifyTurnEnd('s', Date.now(), null);
    assert.equal(recS.finals.length, 1);
    const c = recS.finals[0].content;
    assert.ok(c.length <= 20_000 + 60, `finalize content truncated to ~20000, got ${c.length}`);
    assert.match(c, /截断|truncated/i, 'truncation marker appended');
  });

  it('usage footer survives >20k streaming truncation exactly once (strip + re-append)', async () => {
    sCfg = { ...sCfg, usageFooter: true };
    sTurnUsage = { inputTokens: 12300, outputTokens: 1200, costUSD: 0.043 };
    await inS({ msgId: 's7b' });
    liveText = 'partial'; await waitTicks();
    liveText = 'y'.repeat(25_000); // oversized authoritative reply
    await core.notifyTurnEnd('s', Date.now(), null);
    assert.equal(recS.finals.length, 1);
    const c = recS.finals[0].content;
    const footerMatches = c.match(/· 12\.3k in \/ 1\.2k out · \$0\.043/g) || [];
    assert.equal(footerMatches.length, 1, 'footer appears exactly once, not truncated/duplicated');
    assert.match(c, /截断|truncated/i, 'truncation marker present');
    assert.ok(c.trimEnd().endsWith('$0.043'), 'footer is the trailing content after the truncation marker');
  });

  it('single in-flight guard: never more than one push concurrently', async () => {
    let release; recS.gate = new Promise((r) => { release = r; });
    await inS({ msgId: 's8' });
    liveText = 'a'.repeat(40); // 超阈值一次；之后保持不变 → 仅首帧合格，凸显 await 期间的并发探测
    await new Promise((r) => setTimeout(r, 40)); // 多个 tick 在首帧 gated 期间触发，必须被 _streamInFlight 挡住
    release(); recS.gate = null;
    await waitTicks();
    assert.equal(recS.maxInFlight, 1, 'in-flight guard prevents overlapping /card/streaming PUTs');
    assert.equal(recS.pushes.length, 1, 'text constant after first push → exactly one frame');
  });
});

after(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

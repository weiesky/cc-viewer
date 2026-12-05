/**
 * End-to-end integration for the external assistant-text stream: a REAL
 * V2Writer produces a session on disk, a REAL V2LiveFeed synthesizes the live
 * items, and the REAL route handler streams history-then-live `text` frames to
 * an in-memory SSE client. No mocks in the data path — only the SSE socket and
 * fs.watch are stubbed (the feed is driven by tick()).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-ext-e2e-'));
process.env.CCV_LOG_DIR = tmpDir;
process.env.CLAUDE_CONFIG_DIR = tmpDir;
process.env.CCV_WORKSPACE_MODE = '1';
process.env.CCV_CLI_MODE = '0';

const SYS = [{ type: 'text', text: 'You are Claude Code test system.' }];
const textMsg = (role, text) => ({ role, content: [{ type: 'text', text }] });
const tick = () => new Promise((r) => setImmediate(r));
// Throw on timeout (matching the waitFor contract in external-assistant-stream.test.js):
// silently returning would let a stuck assertion pass as a false green.
async function until(cond, ms = 10000, what = 'condition') {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 >= ms) throw new Error(`timeout waiting for ${what}`);
    await tick();
  }
}

function makeRes() {
  const res = new EventEmitter();
  res.statusCode = 0; res.headers = null; res.chunks = [];
  res.ended = false; res.destroyed = false; res.writable = true; res.writableNeedDrain = false;
  res.writeHead = (code, headers) => { res.statusCode = code; res.headers = headers || {}; return res; };
  res.write = (c) => { if (c != null) res.chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; };
  res.end = (c) => { if (c != null) res.write(c); res.ended = true; res.emit('close'); return res; };
  res.body = () => Buffer.concat(res.chunks).toString();
  return res;
}
const makeReq = () => { const req = new EventEmitter(); req.headers = {}; return req; };
const url = (pathname, query = {}) => ({ pathname, searchParams: new URLSearchParams(query) });

const frames = (res, name) => res.body().split('\n\n')
  .filter((b) => b.startsWith(`event: ${name}\ndata: `))
  .map((b) => JSON.parse(b.slice(`event: ${name}\ndata: `.length)));

let handler, V2LiveFeed, V2Writer, resolveSessionDirName;

function entryOf(i, messages, sid) {
  return {
    timestamp: `2026-07-16T11:00:0${i}.000Z`,
    url: 'https://api.anthropic.com/v1/messages',
    method: 'POST', headers: {},
    body: { model: 'claude-fable-5', system: SYS, tools: [], metadata: { user_id: JSON.stringify({ session_id: sid }) }, messages },
    response: null, duration: 0, isStream: false, isHeartbeat: false, isCountTokens: false,
    mainAgent: true, requestId: `rid_${i}`,
  };
}

before(async () => {
  ({ V2LiveFeed } = await import('../server/lib/v2/live-feed.js'));
  ({ V2Writer } = await import('../server/lib/v2/v2-writer.js'));
  ({ resolveSessionDirName } = await import('../server/lib/v2/session-select.js'));
  const mod = await import('../server/routes/external-assistant-stream.js');
  handler = mod.externalAssistantStreamRoutes.find((r) => r.path === '/api/external/assistant-stream').handler;
});

after(() => { rmSync(tmpDir, { recursive: true, force: true }); });

describe('external assistant-stream — real writer + feed + handler', () => {
  it('replays an existing turn then streams a new one live', async () => {
    const project = 'e2eproj';
    const sid = '40000000-0000-4000-8000-777777777777';
    const projectDir = join(tmpDir, project);

    const feed = new V2LiveFeed({
      clients: [], getClaudePid: () => 1, runParallelHook: () => Promise.resolve(),
      watchImpl: () => ({ close() {}, on() {} }), safetyPollMs: 0, wireV3: true, project,
    });
    feed.start(projectDir);

    const w = new V2Writer({ logDir: tmpDir, project, enabled: true, minFreeBytes: 0 });
    const fire = (i, messages, text) => {
      const e = entryOf(i, messages, sid);
      const h = w.ingestRequest(e, e.body.messages);
      w.ingestCompletion(h, { ...e, response: { status: 200, headers: {}, body: { role: 'assistant', content: [{ type: 'text', text }] } }, duration: 21 });
    };

    // Turn 1 already on disk BEFORE the third-party connects (history).
    fire(0, [textMsg('user', 'turn 1')], 'first-reply');
    await w.flush();

    const res = makeRes();
    const sessionDir = join(projectDir, 'sessions', resolveSessionDirName(projectDir, sid) || sid);
    void handler(makeReq(), res, url('/api/external/assistant-stream', { project }), true, {
      ensureProjectFeed: () => feed,
      SSE_BACKPRESSURE_TIMEOUT_MS: 1000,
    });

    // History replay of turn 1, then the ready boundary.
    await until(() => frames(res, 'ready').length === 1, 10000, 'ready frame (history replay)');
    assert.deepEqual(frames(res, 'text').map((f) => f.text), ['first-reply']);
    assert.equal(frames(res, 'ready')[0].count, 1);

    // Turn 2 arrives AFTER connect (live, driven through the real feed).
    fire(1, [textMsg('user', 'turn 1'), textMsg('assistant', 'first-reply'), textMsg('user', 'turn 2')], 'second-reply');
    await w.flush();
    feed.tick(sessionDir);
    await until(() => frames(res, 'text').some((f) => f.text === 'second-reply'), 10000, 'live second-reply text');

    assert.deepEqual(frames(res, 'text').map((f) => f.text), ['first-reply', 'second-reply']);

    res.emit('close');
    feed.stop?.();
    rmSync(projectDir, { recursive: true, force: true });
  });
});

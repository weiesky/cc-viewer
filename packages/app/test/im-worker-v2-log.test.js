// im-worker-v2-log.test.js — regression: a Pi IM worker's turns must land in the v2 session
// log (kind:'main').
//
// Background: after the Pi harness replaced the Claude SDK, Pi requests carry no
// metadata.user_id (the v2 session key) and their system prompt is not Claude Code
// (isMainAgentRequest=false), so V2Writer parked every worker turn in a metadata-less
// in-memory buffer (_pendingNoSid) and the conversation-record froze at the SDK→Pi switch.
// The fix lives on the interceptor side, gated by CCV_IM_PLATFORM, stamping
// metadata.user_id (per-worker sid) + mainAgent onto the LOGGED COPY only.
// This test uses the same isolation structure as pi-loopback-e2e to pin: outbound bytes
// carry no metadata (only the logged copy is stamped), the session dir is created, journal
// kind='main', listV2Sessions matches, entry.mainAgent=true, contentFilter.isMainAgent=true
// (the modal's exact predicate).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const REAL_KEY = 'sk-real-pi-v2log';

const isoDir = mkdtempSync(join(tmpdir(), 'ccv-im-v2log-e2e-'));
const imDir = join(isoDir, 'IM_dingtalk');
mkdirSync(imDir, { recursive: true });
const prevCwd = process.cwd();
process.chdir(imDir);
process.env.CCV_LOG_DIR = isoDir;
process.env.CLAUDE_CONFIG_DIR = isoDir;
process.env.CCV_PROXY_MODE = '1';
process.env.CCV_IM_PLATFORM = 'dingtalk';
process.env.CCV_SYNC_WRITES = '1';
delete process.env.CCV_WORKSPACE_MODE;
delete process.env.ANTHROPIC_BASE_URL;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;
for (const k of Object.keys(process.env)) {
  if (k.startsWith('CCV_PROXY_RETRY_') || k === 'CCV_PROXY_CONNECT_TIMEOUT_MS' || k === 'CCV_PROXY_STREAM_IDLE_TIMEOUT_MS') delete process.env[k];
}

const upstream = { requests: [] };
const upstreamServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  upstream.requests.push({ method: req.method, url: req.url, headers: { ...req.headers }, body: Buffer.concat(chunks).toString('utf8') });
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  res.write('event: message_start\ndata: {"type":"message_start","message":{"id":"msg_v2log","type":"message","role":"assistant","model":"m","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}}\n\n');
  res.write('event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n');
  res.write('event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n');
  res.write('event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n');
  res.write('event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}\n\n');
  res.write('event: message_stop\ndata: {"type":"message_stop"}\n\n');
  res.end();
});

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server || !server.listening) return resolve();
    server.close(() => resolve());
    const t = setTimeout(resolve, 2000);
    if (t.unref) t.unref();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  });
}

// A realistic Pi main request: preamble + lowercase tools, NO metadata.user_id (Pi never sends it).
const PI_BODY = JSON.stringify({
  model: 'claude-sonnet-4-6',
  system: [{ type: 'text', text: 'You are a coding assistant running inside pi, a coding agent harness.\nPERSONA' }],
  tools: [{ name: 'read' }, { name: 'bash' }, { name: 'edit' }, { name: 'write' }, { name: 'grep' }, { name: 'find' }, { name: 'ls' }],
  messages: [{ role: 'user', content: 'hi' }],
  max_tokens: 1,
  stream: true,
});

let upstreamPort, proxyPort, itc, proxyTesting;

before(async () => {
  await new Promise((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
  upstreamPort = upstreamServer.address().port;

  const { writeSecret } = await import('../server/lib/credential-access.js');
  writeSecret('profile-apiKey', 'p1', REAL_KEY);
  writeFileSync(join(isoDir, 'profile.json'), JSON.stringify({
    active: 'p1',
    profiles: [{ id: 'p1', name: 'P1', baseURL: `http://127.0.0.1:${upstreamPort}`, apiKey: '', ANTHROPIC_DEFAULT_SONNET_MODEL: 'upstream-sonnet-X' }],
  }), { mode: 0o600 });
  writeFileSync(join(imDir, 'active-profile.json'), JSON.stringify({ activeId: 'p1' }), { mode: 0o600 });

  const proxyMod = await import('../server/proxy.js');
  proxyTesting = proxyMod.__testing;
  proxyPort = await proxyMod.startProxy();
  itc = await import('../server/interceptor.js');
  itc.setLoopbackProxyBypassPort(proxyPort);

  // Fire TWO Pi turns (the second must land in the SAME worker session dir — stable sid).
  for (let i = 0; i < 2; i++) {
    const res = await fetch(`http://127.0.0.1:${proxyPort}/v1/messages?beta=true`, {
      method: 'POST',
      headers: new Headers({ 'x-api-key': 'ccv-proxy', 'content-type': 'application/json' }),
      body: PI_BODY,
    });
    await res.text();
  }
  try { await itc._v2Writer.flush(); } catch { /* best-effort */ }
});

after(async () => {
  try { itc?.setLoopbackProxyBypassPort(null); } catch { /* best-effort */ }
  await closeServer(proxyTesting?.lastServer);
  await closeServer(upstreamServer);
  try { process.chdir(prevCwd); } catch { /* best-effort */ }
  try { rmSync(isoDir, { recursive: true, force: true }); } catch { /* best-effort */ }
});

describe('im-worker-v2-log: Pi worker turns land in v2 session log (kind main)', () => {
  it('outbound bytes carry NO metadata (the stamp is logged-copy only)', () => {
    assert.ok(upstream.requests.length >= 1, 'upstream must have received the turn');
    for (const r of upstream.requests) {
      const body = JSON.parse(r.body);
      assert.equal(body.metadata, undefined, 'the upstream request must NOT carry the synthetic metadata');
    }
  });

  it('a v2 session dir is created with kind:main and mainAgent:true', async () => {
    const { listV2Sessions, iterateV2RawEntries } = await import('../server/lib/v2/adapter.js');
    const sessions = listV2Sessions(join(isoDir, 'IM_dingtalk')).filter((s) => !s.leader && !s.discard);
    assert.ok(sessions.length >= 1, 'a v2 session dir must exist for the worker turn');
    // newest session (the modal picks this one)
    sessions.sort((a, b) => (a.startTs < b.startTs ? 1 : -1));
    const dir = sessions[0].dir;
    const entries = [...iterateV2RawEntries(dir)].map((p) => JSON.parse(p));
    const mains = entries.filter((e) => e.mainAgent === true);
    assert.ok(mains.length >= 1, 'at least one entry must be mainAgent:true');
    assert.ok(mains[0].body?.metadata?.user_id, 'the logged body carries the stamped metadata.user_id');
    // both turns landed in the same worker session (stable per-worker sid)
    const sids = new Set(mains.map((e) => e.body.metadata.user_id));
    assert.equal(sids.size, 1, 'all worker turns share one per-worker session id');
  });

  it('the modal predicate (contentFilter.isMainAgent) accepts the entry', async () => {
    const { isMainAgent } = await import('@ccv/core/contentFilter');
    const { listV2Sessions, iterateV2RawEntries } = await import('../server/lib/v2/adapter.js');
    const sessions = listV2Sessions(join(isoDir, 'IM_dingtalk')).filter((s) => !s.leader && !s.discard);
    sessions.sort((a, b) => (a.startTs < b.startTs ? 1 : -1));
    const entries = [...iterateV2RawEntries(sessions[0].dir)].map((p) => JSON.parse(p));
    assert.ok(entries.some((e) => isMainAgent(e) === true), 'the 对话记录 modal must show the worker turn');
  });

  it('a Claude-Code-shaped sub-agent body through the same worker path is NOT over-classified', async () => {
    // A body that is NOT Pi (no preamble) must not get the worker stamp.
    const res = await fetch(`http://127.0.0.1:${proxyPort}/v1/messages?beta=true`, {
      method: 'POST',
      headers: new Headers({ 'x-api-key': 'ccv-proxy', 'content-type': 'application/json' }),
      body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'x' }], max_tokens: 1, stream: true }),
    });
    await res.text();
    try { await itc._v2Writer.flush(); } catch { /* best-effort */ }
    const { listV2Sessions, iterateV2RawEntries } = await import('../server/lib/v2/adapter.js');
    const sessions = listV2Sessions(join(isoDir, 'IM_dingtalk')).filter((s) => !s.leader && !s.discard);
    const all = [];
    for (const s of sessions) for (const p of iterateV2RawEntries(s.dir)) all.push(JSON.parse(p));
    // the minimal non-Pi body must not be mainAgent (no worker over-classification)
    const nonPi = all.filter((e) => e.body && Array.isArray(e.body.messages) && !(e.body.system && JSON.stringify(e.body.system).includes('running inside pi')));
    for (const e of nonPi) assert.notEqual(e.mainAgent, true, 'non-Pi bodies must not be stamped main');
  });
});

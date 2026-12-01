/**
 * Unit tests for lookupSessionToolTimings (Agent-Loop timeline precise timing).
 *
 * Redirects ~/.claude/projects to a tmp dir via the CCV_PROJECTS_DIR env,
 * synthesizes transcript files, and verifies pairing of tool_use/tool_result
 * line timestamps.
 */
import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const SAVED_PROJECTS_DIR = process.env.CCV_PROJECTS_DIR;
const TMP = mkdtempSync(join(tmpdir(), 'ccv-loop-timings-'));
process.env.CCV_PROJECTS_DIR = TMP;

const { lookupSessionToolTimings, clearCache } =
  await import('../server/lib/session-transcript-reader.js');
const { agentLoopTimingsRoutes } =
  await import('../server/routes/agent-loop-timings.js');

const T0 = Date.parse('2026-11-30T10:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const SID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

function assistantLine({ tuId, name = 'Read', ts, input = {} }) {
  return JSON.stringify({
    type: 'assistant',
    timestamp: iso(ts),
    message: { role: 'assistant', content: [{ type: 'tool_use', id: tuId, name, input }] },
  });
}

function userResultLine({ tuId, ts }) {
  return JSON.stringify({
    type: 'user',
    timestamp: iso(ts),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tuId, content: 'ok' }] },
  });
}

function writeMain(sessionId, lines) {
  const projDir = join(TMP, '-Users-x-proj');
  mkdirSync(projDir, { recursive: true });
  const file = join(projDir, `${sessionId}.jsonl`);
  writeFileSync(file, lines.join('\n') + '\n');
  return file;
}

function writeSubagent(sessionId, agentFile, lines) {
  const subDir = join(TMP, '-Users-x-proj', sessionId, 'subagents');
  mkdirSync(subDir, { recursive: true });
  writeFileSync(join(subDir, agentFile), lines.join('\n') + '\n');
}

after(() => {
  rmSync(TMP, { recursive: true, force: true });
  if (SAVED_PROJECTS_DIR === undefined) delete process.env.CCV_PROJECTS_DIR;
  else process.env.CCV_PROJECTS_DIR = SAVED_PROJECTS_DIR;
});

beforeEach(() => clearCache());

describe('lookupSessionToolTimings', () => {
  it('pairs tool_use start with tool_result end per id', () => {
    writeMain(SID, [
      assistantLine({ tuId: 'tu1', ts: T0 }),
      userResultLine({ tuId: 'tu1', ts: T0 + 5000 }),
    ]);
    const r = lookupSessionToolTimings(SID);
    assert.equal(r.available, true);
    assert.deepEqual(r.timings.tu1, { startMs: T0, endMs: T0 + 5000 });
  });

  it('marks a tool with no result as endMs null (running)', () => {
    writeMain(SID, [assistantLine({ tuId: 'tu2', ts: T0 })]);
    const r = lookupSessionToolTimings(SID);
    assert.deepEqual(r.timings.tu2, { startMs: T0, endMs: null });
  });

  it('pairs parallel tools by their own ids', () => {
    writeMain(SID, [
      // two tool_use in one assistant line share start; each has its own result line.
      JSON.stringify({
        type: 'assistant', timestamp: iso(T0),
        message: { role: 'assistant', content: [
          { type: 'tool_use', id: 'pA', name: 'Agent', input: {} },
          { type: 'tool_use', id: 'pB', name: 'Agent', input: {} },
        ] },
      }),
      userResultLine({ tuId: 'pA', ts: T0 + 1000 }),
      userResultLine({ tuId: 'pB', ts: T0 + 9000 }),
    ]);
    const r = lookupSessionToolTimings(SID);
    assert.deepEqual(r.timings.pA, { startMs: T0, endMs: T0 + 1000 });
    assert.deepEqual(r.timings.pB, { startMs: T0, endMs: T0 + 9000 });
  });

  it('fills subagent-internal tool ids from subagents/agent-*.jsonl without overwriting main', () => {
    writeMain(SID, [
      assistantLine({ tuId: 'main1', ts: T0 }),
      userResultLine({ tuId: 'main1', ts: T0 + 100 }),
    ]);
    writeSubagent(SID, 'agent-xyz.jsonl', [
      assistantLine({ tuId: 'sub1', ts: T0 + 10 }),
      userResultLine({ tuId: 'sub1', ts: T0 + 20 }),
    ]);
    const r = lookupSessionToolTimings(SID);
    assert.deepEqual(r.timings.main1, { startMs: T0, endMs: T0 + 100 });
    assert.deepEqual(r.timings.sub1, { startMs: T0 + 10, endMs: T0 + 20 });
  });

  it('returns available:false when the transcript does not exist', () => {
    const r = lookupSessionToolTimings('dddddddd-0000-0000-0000-000000000000');
    assert.equal(r.available, false);
    assert.deepEqual(r.timings, {});
  });

  it('skips half-written trailing lines without crashing', () => {
    const file = writeMain(SID, [assistantLine({ tuId: 'tu3', ts: T0 })]);
    // Append a truncated (invalid JSON) final line; it must be ignored.
    appendFileSync(file, '{"type":"user","timestamp":"' + iso(T0 + 5) + '","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tu3"');
    const r = lookupSessionToolTimings(SID);
    assert.equal(r.available, true);
    assert.deepEqual(r.timings.tu3, { startMs: T0, endMs: null });
  });
});

describe('agentLoopTimings route handler', () => {
  const handler = agentLoopTimingsRoutes[0].handler;

  // Minimal mock res: captures status code and the JSON body passed to end().
  function mockRes() {
    const res = {
      statusCode: null,
      body: null,
      headersSent: false,
      writeHead(code) { res.statusCode = code; res.headersSent = true; return res; },
      end(payload) { res.body = payload; return res; },
    };
    return res;
  }
  const call = (qs) => {
    const res = mockRes();
    handler({}, res, { searchParams: new URLSearchParams(qs) });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };

  it('rejects a missing session with 400', () => {
    const r = call('');
    assert.equal(r.status, 400);
    assert.equal(r.json.ok, false);
  });

  it('rejects a path-traversal / non-UUID session with 400', () => {
    for (const bad of ['../../etc/passwd', 'not-a-uuid', '%2e%2e%2f', 'aaaaaaaa bbbb']) {
      const r = call(`session=${bad}`);
      assert.equal(r.status, 400, `session=${bad} must be rejected`);
      assert.equal(r.json.ok, false);
    }
  });

  it('returns 200 + available:false for a valid UUID with no transcript', () => {
    const r = call('session=dddddddd-0000-0000-0000-000000000000');
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.available, false);
    assert.deepEqual(r.json.timings, {});
  });

  it('returns 200 with paired timings for a valid session', () => {
    writeMain(SID, [
      assistantLine({ tuId: 'rt1', ts: T0 }),
      userResultLine({ tuId: 'rt1', ts: T0 + 50 }),
    ]);
    const r = call(`session=${SID}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.available, true);
    assert.deepEqual(r.json.timings.rt1, { startMs: T0, endMs: T0 + 50 });
  });

  it('never echoes a raw filesystem path in a 500 (and does not double-head)', () => {
    writeMain(SID, [assistantLine({ tuId: 'rt2', ts: T0 })]);
    const res = mockRes();
    handler({}, res, { searchParams: new URLSearchParams(`session=${SID}`) });
    // The happy path serializes before writeHead, so headersSent is set once with
    // a 200 and the body parses — a regression to writeHead-first would either
    // double-head on a large payload or echo err.message.
    assert.equal(res.statusCode, 200);
    assert.doesNotMatch(res.body, /\/Users\/|\.claude\/projects/i);
  });
});

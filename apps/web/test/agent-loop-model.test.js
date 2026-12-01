/**
 * Unit tests for src/utils/agentLoopModel.js buildAgentLoopModel.
 *
 * Covers the estimated-span derivation:
 *   - single main-agent turn splits into thinking + tool spans
 *   - a tool span ends at its tool_result carrier request
 *   - an Agent spawn produces a sub-agent span with enter/exit
 *   - overlapping sub-agents pack onto separate lanes
 *   - idle gaps above the threshold are detected
 *   - requests with no MainAgent yield the empty model
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import './_shims/register.mjs';

const { buildAgentLoopModel, buildCompression } = await import('../src/utils/agentLoopModel.js');

const T0 = Date.parse('2026-11-30T10:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();

// Minimal MainAgent request. mainAgent:true is the interceptor marker, which
// short-circuits isMainAgent before any system/tools detection — so fixtures stay tiny.
function mainReq(ms, { content = [], messages = [], duration = 50, respMs = null } = {}) {
  return {
    timestamp: iso(ms),
    mainAgent: true,
    duration,
    body: { messages },
    response: { timestamp: iso(respMs ?? ms + duration), body: { content } },
  };
}

function thinking(text) { return { type: 'thinking', thinking: text }; }
function text(t) { return { type: 'text', text: t }; }
function toolUse(id, name, input = {}) { return { type: 'tool_use', id, name, input }; }
function toolResultMsg(toolUseId, txt) {
  return { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: txt }] };
}

// A sub-agent's own API request row (mainAgent:false, conv=sub-<suffix>).
function subRow(ms, conv, prompt, content) {
  return {
    timestamp: iso(ms),
    mainAgent: false,
    duration: 30,
    _v3Row: { conv, sessionId: 'S' },
    body: { messages: [{ role: 'user', content: prompt }] },
    response: { timestamp: iso(ms + 30), body: { content } },
  };
}

// A v2-transcript-normalized synthetic entry: NO response.body.content — only
// body.messages with per-line _generatedTs (mirrors buildSyntheticEntry).
function transcriptEntry(messages) {
  const first = messages.find(m => m.role === 'assistant' || m.role === 'user');
  return {
    mainAgent: true,
    body: { messages },
    timestamp: first?._timestamp || first?._generatedTs,
    url: 'claude-code://session/abc:0',
    _syntheticV2: true,
    response: { body: { model: 'claude-x' } }, // no content
  };
}

function asst(blocks, genTs) {
  return { role: 'assistant', content: blocks, _timestamp: genTs, _generatedTs: genTs };
}

describe('buildAgentLoopModel', () => {
  it('returns the empty model for empty input', () => {
    const m = buildAgentLoopModel([]);
    assert.equal(m.hasMainAgent, false);
    assert.deepEqual(m.lanes, []);
    assert.equal(m.estimated, true);
  });

  it('returns the empty model when no MainAgent request exists', () => {
    const m = buildAgentLoopModel([
      { timestamp: iso(T0), body: { messages: [] }, response: { timestamp: iso(T0 + 10), body: { content: [] } } },
    ]);
    assert.equal(m.hasMainAgent, false);
  });

  it('splits one main turn into a thinking span and a tool span', () => {
    const requests = [
      mainReq(T0, {
        content: [thinking('plan'), toolUse('tu1', 'Read', { file_path: '/a.js' })],
      }),
      mainReq(T0 + 1000, {
        messages: [toolResultMsg('tu1', 'file body')],
        content: [text('done')],
      }),
    ];
    const m = buildAgentLoopModel(requests);
    assert.equal(m.hasMainAgent, true);

    const thinkLane = m.lanes.find(l => l.kind === 'thinking');
    const toolLane = m.lanes.find(l => l.kind === 'tool');
    assert.ok(thinkLane, 'thinking lane exists');
    assert.ok(toolLane, 'tool lane exists');

    // First request window is [T0, next main start T0+1000), split across 2 blocks.
    const thinkSpan = thinkLane.spans.find(s => s.requestIndex === 0);
    assert.equal(thinkSpan.startMs, T0);
    assert.equal(thinkSpan.endMs, T0 + 500);
    assert.equal(thinkSpan.kind, 'thinking');

    // Tool span runs from its proportional start to the carrier request start.
    const toolSpan = toolLane.spans.find(s => s.toolUseId === 'tu1');
    assert.equal(toolSpan.startMs, T0 + 500);
    assert.equal(toolSpan.endMs, T0 + 1000);
    assert.equal(toolSpan.status, 'ok');
    assert.equal(toolSpan.resultText, 'file body');
  });

  it('marks a tool with no matching tool_result as running', () => {
    const requests = [
      mainReq(T0, { content: [toolUse('tuX', 'Bash', { command: 'ls' })] }),
      mainReq(T0 + 2000, { content: [text('next')] }),
    ];
    const m = buildAgentLoopModel(requests);
    const toolSpan = m.lanes.find(l => l.kind === 'tool').spans[0];
    assert.equal(toolSpan.status, 'running');
    assert.equal(toolSpan.endMs, null, 'unmatched tool has no fabricated end');
    assert.equal(toolSpan.endSource, 'running');
  });

  it('applies timingOverrides as transcript endSource (precise)', () => {
    const requests = [
      mainReq(T0, { content: [toolUse('tu1', 'Read', { file_path: '/a' })] }),
      mainReq(T0 + 5000, { messages: [toolResultMsg('tu1', 'body')], content: [text('ok')] }),
    ];
    // Server-provided precise timing: true end is T0+1200, not the carrier's T0+5000.
    const overrides = { tu1: { startMs: T0 + 100, endMs: T0 + 1200 } };
    const m = buildAgentLoopModel(requests, null, { timingOverrides: overrides });
    const toolSpan = m.lanes.find(l => l.kind === 'tool').spans.find(s => s.toolUseId === 'tu1');
    assert.equal(toolSpan.startMs, T0 + 100, 'override start wins');
    assert.equal(toolSpan.endMs, T0 + 1200, 'override end wins');
    assert.equal(toolSpan.endSource, 'transcript');
    assert.equal(toolSpan.estimated, false);
  });

  it('falls back to carrier-upper-bound when no override end is present', () => {
    const requests = [
      mainReq(T0, { content: [toolUse('tu1', 'Read', { file_path: '/a' })] }),
      mainReq(T0 + 5000, { messages: [toolResultMsg('tu1', 'body')], content: [text('ok')] }),
    ];
    const overrides = { tu1: { startMs: T0, endMs: null } };
    const m = buildAgentLoopModel(requests, null, { timingOverrides: overrides });
    const toolSpan = m.lanes.find(l => l.kind === 'tool').spans.find(s => s.toolUseId === 'tu1');
    assert.equal(toolSpan.endMs, T0 + 5000, 'carrier upper bound when override has no end');
    assert.equal(toolSpan.endSource, 'carrier-upper-bound');
  });

  it('gives a sub-agent lane separate thinking + tool tracks with a separator', () => {
    const requests = [
      mainReq(T0, { content: [toolUse('tu_aaaaaaaaaaaa', 'Agent', { description: 'CR', prompt: 'explore' })], respMs: T0 + 100 }),
      subRow(T0 + 1000, 'sub-aaaaaaaaaaaa', 'explore', [thinking('plan'), toolUse('subread', 'Read', { file_path: '/a.js' })]),
      subRow(T0 + 2000, 'sub-aaaaaaaaaaaa', 'explore', [text('result'), toolUse('subread2', 'Bash', { command: 'ls' })]),
      mainReq(T0 + 3000, { messages: [toolResultMsg('tu_aaaaaaaaaaaa', 'done')], content: [text('ok')] }),
    ];
    const m = buildAgentLoopModel(requests);
    const lane = m.lanes.find(l => l.kind === 'subagent');
    assert.ok(lane, 'sub-agent lane exists');
    const thinkSpans = lane.spans.filter(s => s.track === 'thinking');
    const toolSpans = lane.spans.filter(s => s.track === 'tool');
    assert.ok(thinkSpans.length >= 1, 'thinking track has spans');
    assert.ok(toolSpans.length >= 1, 'tool track has spans');
    assert.ok(lane.spans.some(s => s.kind === 'separator'), 'separator present between tracks');
    // Both tracks belong to the same lane (never two separate lanes for one agent).
    assert.equal([...thinkSpans, ...toolSpans].every(s => s.laneId === lane.id), true);
  });

  it('derives a sub-agent span from an Agent spawn to its tool_result', () => {
    const requests = [
      mainReq(T0, {
        content: [toolUse('sa1', 'Agent', { name: 'researcher', subagent_type: 'general-purpose', description: 'do research' })],
      }),
      mainReq(T0 + 5000, {
        messages: [toolResultMsg('sa1', 'agent report')],
        content: [text('got it')],
      }),
    ];
    const m = buildAgentLoopModel(requests);
    assert.equal(m.subagents.length, 1);
    const ag = m.subagents[0];
    assert.equal(ag.name, 'researcher');
    assert.equal(ag.subType, 'general-purpose');
    assert.equal(ag.kind, 'subagent');
    assert.equal(ag.label, 'researcher');
    assert.equal(ag.startMs, T0);
    assert.equal(ag.endMs, T0 + 5000);
    assert.equal(ag.endReason, 'tool_result');
    // A subagent lane was created carrying the lifecycle span.
    const subLane = m.lanes.find(l => l.kind === 'subagent');
    assert.ok(subLane, 'subagent lane exists');
    assert.equal(subLane.label, 'researcher');
    const lifecycle = subLane.spans.find(s => s.kind === 'subagent');
    assert.ok(lifecycle, 'lifecycle span in the lane');
    assert.equal(lifecycle.label, 'researcher');
    assert.ok(lifecycle.laneId, 'laneId assigned');
  });

  it('gives each sub-agent its own lane even when they overlap', () => {
    const requests = [
      mainReq(T0, { content: [toolUse('a1', 'Agent', { name: 'one' })] }),
      mainReq(T0 + 100, { content: [toolUse('a2', 'Agent', { name: 'two' })] }),
      mainReq(T0 + 9000, {
        messages: [toolResultMsg('a1', 'r1'), toolResultMsg('a2', 'r2')],
        content: [text('both done')],
      }),
    ];
    const m = buildAgentLoopModel(requests);
    assert.equal(m.subagents.length, 2);
    // Every sub-agent gets its own lane now (one per agent), so overlapping
    // agents each get a distinct lane id.
    assert.equal(m.lanes.filter(l => l.kind === 'subagent').length, 2);
    const ids = m.subagents.map(a => a.laneId);
    assert.notEqual(ids[0], ids[1]);
  });

  it('builds a sub-agent lane with its own thinking + tool tracks from its conv requests', () => {
    // A sub-agent spawned by 'sa1'; its own requests carry conv sub-<sa1.slice(-12)>.
    const conv = `sub-${'sa1'.slice(-12)}`;
    const subRow = (ms, { content = [], messages = [] } = {}) => ({
      timestamp: iso(ms),
      body: { messages, system: [{ type: 'text', text: 'You are a general-purpose agent' }] },
      response: { timestamp: iso(ms + 40), body: { content } },
      _v3Row: { conv, sessionId: 'S', typeTag: { type: 'SubAgent', subType: 'General' } },
    });
    const requests = [
      mainReq(T0, { content: [toolUse('sa1', 'Agent', { name: 'researcher', prompt: 'do research' })] }),
      // The sub-agent's own turn: thinks, calls a tool, gets its result.
      subRow(T0 + 1000, { content: [thinking('sub plan'), toolUse('subt1', 'Grep', { file_path: '/x' })] }),
      subRow(T0 + 2000, {
        messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'subt1', content: 'hits' }] }],
        content: [text('sub answer')],
      }),
      // Main agent receives the spawn's tool_result (ends the sub-agent).
      mainReq(T0 + 5000, { messages: [toolResultMsg('sa1', 'agent report')], content: [text('done')] }),
    ];
    const m = buildAgentLoopModel(requests);
    const subLane = m.lanes.find(l => l.kind === 'subagent');
    assert.ok(subLane, 'sub-agent lane exists');
    // The lane carries the sub-agent's own thinking and tool spans.
    const thinkSpan = subLane.spans.find(s => s.kind === 'thinking');
    const toolSpan = subLane.spans.find(s => s.kind === 'tool');
    assert.ok(thinkSpan, 'sub-agent has its own thinking span');
    assert.ok(toolSpan, 'sub-agent has its own tool span');
    assert.equal(toolSpan.toolName, 'Grep');
    assert.equal(toolSpan.resultText, 'hits');
    // Thinking and tool are separated by a divider marker.
    assert.ok(subLane.spans.some(s => s.kind === 'separator'), 'divider between tracks');
  });

  it('creates a lane for a teammate grouped by session+name (conv is "main")', () => {
    const tmRow = (ms, { content = [] } = {}) => ({
      timestamp: iso(ms),
      teammate: 'helper',
      body: { messages: [], system: [{ type: 'text', text: 'You are a Claude agent' }] },
      response: { timestamp: iso(ms + 40), body: { content } },
      _v3Row: { conv: 'main', sessionId: 'S2', typeTag: { type: 'Teammate', subType: 'helper' } },
      agent: { agentName: 'helper', named: true },
    });
    const requests = [
      mainReq(T0, { content: [text('main turn')] }),
      tmRow(T0 + 500, { content: [thinking('tm think'), toolUse('tmt1', 'Read', {})] }),
      tmRow(T0 + 1500, { messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tmt1', content: 'x' }] }], content: [text('tm done')] }),
    ];
    const m = buildAgentLoopModel(requests);
    const tmLane = m.lanes.find(l => l.kind === 'subagent' && l.label === 'helper');
    assert.ok(tmLane, 'teammate lane exists');
    assert.ok(tmLane.spans.some(s => s.kind === 'thinking'), 'teammate thinking span');
    assert.ok(tmLane.spans.some(s => s.kind === 'tool'), 'teammate tool span');
  });

  it('dedupes cumulative history re-emission, suppresses helper lanes, and keeps the lifecycle anchored', () => {
    const requests = [
      mainReq(T0, { content: [toolUse('sa1', 'Agent', { description: 'CR', prompt: 'explore' })], respMs: T0 + 100 }),
      subRow(T0 + 500, 'sub-' + 'sa1'.slice(-12), 'explore', [thinking('plan'), toolUse('s1', 'Read', { file_path: '/a' })]),
      subRow(T0 + 1500, 'sub-' + 'sa1'.slice(-12), 'explore', [text('done'), toolUse('s2', 'Bash', { command: 'ls' })]),
      // helper one-shot (sub-fp) — internal call, should NOT create a lane.
      subRow(T0 + 2000, 'sub-fp-abc123', 'project memory context', [text('memory dump')]),
      // content-less main row carrying cumulative history incl. the Agent spawn + tool_result.
      mainReq(T0 + 3000, {
        messages: [
          { role: 'assistant', content: [toolUse('sa1', 'Agent', { description: 'CR', prompt: 'explore' })] },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'sa1', content: 'report' }] },
        ], respMs: null,
      }),
      mainReq(T0 + 4000, { content: [text('done')] }),
    ];
    const m = buildAgentLoopModel(requests);
    const ids = m.lanes.flatMap(l => l.spans.map(s => s.id));
    const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
    assert.equal(dup.length, 0, 'no duplicate span ids (history re-emission deduped)');
    const subLanes = m.lanes.filter(l => l.kind === 'subagent');
    assert.equal(subLanes.length, 1, 'one sub-agent lane — helper suppressed, history not duplicated');
    const ag = m.subagents[0];
    assert.ok(ag.startMs < T0 + 3000, 'lifecycle anchored at the real spawn, not clobbered to the content-less main row');
  });

  it('keeps distinct turns that share judgment text (dedupe is request-scoped, not global)', () => {
    // Real conversations repeat short text across turns ("Done.", "Let me check…").
    // A global text key used to drop the second occurrence; the per-request key
    // must keep both spans.
    const requests = [
      mainReq(T0, { content: [text('Done.')] }),
      mainReq(T0 + 1000, { content: [text('Done.')] }),
      // Two thinking blocks with an identical >60-char prefix but different tails.
      mainReq(T0 + 2000, { content: [thinking(' investigating the failing test to find the root cause — looking at bug A')] }),
      mainReq(T0 + 3000, { content: [thinking(' investigating the failing test to find the root cause — looking at bug B')] }),
    ];
    const m = buildAgentLoopModel(requests);
    const thinkingLane = m.lanes.find(l => l.id === 'main.thinking');
    assert.ok(thinkingLane, 'main thinking lane exists');
    const textSpans = thinkingLane.spans.filter(s => s.kind === 'text' && s.text === 'Done.');
    assert.equal(textSpans.length, 2, 'both "Done." turns render (not deduped away)');
    const thinkSpans = thinkingLane.spans.filter(s => s.kind === 'thinking');
    assert.equal(thinkSpans.length, 2, 'same-prefix/different-tail thinkings both render');
  });

  it('merges a teammate into its spawn lane (no double-count) when the prompt matches', () => {
    const tmRow = (ms, prompt, content) => ({
      timestamp: iso(ms), teammate: 'helper', duration: 30,
      body: { messages: [{ role: 'user', content: prompt }] },
      response: { timestamp: iso(ms + 30), body: { content } },
      _v3Row: { conv: 'main', sessionId: 'S2', typeTag: { type: 'Teammate', subType: 'helper' } },
      agent: { agentName: 'helper', named: true },
    });
    const requests = [
      mainReq(T0, { content: [toolUse('tmSpawn', 'Agent', { name: 'helper', description: 'review', prompt: 'review the diff' })] }),
      tmRow(T0 + 500, 'review the diff', [thinking('tm think'), toolUse('tmTool', 'Read', {})]),
      tmRow(T0 + 1500, 'review the diff', [text('done')]),
      mainReq(T0 + 2500, { messages: [toolResultMsg('tmSpawn', 'report')], content: [text('ok')] }),
    ];
    const m = buildAgentLoopModel(requests);
    const subLanes = m.lanes.filter(l => l.kind === 'subagent');
    assert.equal(subLanes.length, 1, 'teammate merged into its spawn lane (no double-count)');
    const lane = subLanes[0];
    assert.equal(lane.label, 'helper');
    assert.ok(lane.spans.some(s => s.track === 'thinking'), 'teammate thinking track');
    assert.ok(lane.spans.some(s => s.track === 'tool'), 'teammate tool track');
  });

  it('gives an orphan SubAgent (spawn outside window) its own lane, keyed by conv channel', () => {
    // A sub-agent conv row whose spawn block is not in the loaded window must still
    // get a lane (the same orphan treatment a teammate gets) — not be dropped into
    // the helper bucket. subRow() builds a conv 'sub-<suffix>' with no matching spawn.
    const requests = [
      mainReq(T0, { content: [text('kickoff')] }),
      subRow(T0 + 500, 'sub-abcdef012345', 'explore the repo', [thinking('orphan think'), toolUse('o1', 'Read', {})]),
      subRow(T0 + 1500, 'sub-abcdef012345', 'explore the repo', [text('orphan done')]),
      // A genuine helper one-shot (sub-fp-*) must STILL be suppressed.
      subRow(T0 + 2000, 'sub-fp-zzz999', 'internal helper', [text('memory dump')]),
    ];
    const m = buildAgentLoopModel(requests);
    const subLanes = m.lanes.filter(l => l.kind === 'subagent');
    assert.equal(subLanes.length, 1, 'orphan sub-agent gets one lane; helper suppressed');
    const lane = subLanes[0];
    assert.ok(lane.id.includes('sa|'), 'orphan lane keyed by session+conv');
    assert.ok(lane.spans.some(s => s.track === 'thinking'), 'orphan thinking track');
    assert.ok(lane.spans.some(s => s.track === 'tool'), 'orphan tool track');
    const lifecycle = lane.spans.find(s => s.kind === 'subagent');
    assert.ok(lifecycle, 'orphan lifecycle span present');
    assert.ok(lifecycle.endMs > lifecycle.startMs, 'orphan lifecycle has a non-zero width (derived from its own requests)');
  });

  it('detects an idle gap above the threshold', () => {
    const requests = [
      mainReq(T0, { content: [text('first')], respMs: T0 + 50 }),
      // Next main request starts 5 minutes after the previous response.
      mainReq(T0 + 50 + 5 * 60 * 1000, { content: [text('second')] }),
    ];
    const m = buildAgentLoopModel(requests, null, { idleGapMs: 60 * 1000 });
    assert.equal(m.gaps.length, 1);
    assert.equal(m.gaps[0].startMs, T0 + 50);
  });

  it('derives turn anchors from mainAgentSessions user prompts', () => {
    const requests = [
      mainReq(T0, { content: [text('a')] }),
      mainReq(T0 + 5000, { content: [text('b')] }),
    ];
    const sessions = [
      { messages: [
        { role: 'user', _timestamp: iso(T0), content: [{ type: 'text', text: 'first prompt' }] },
        { role: 'assistant', _timestamp: iso(T0 + 1000), content: [{ type: 'text', text: 'reply' }] },
        { role: 'user', _timestamp: iso(T0 + 5000), content: [{ type: 'text', text: 'second prompt' }] },
      ] },
    ];
    const m = buildAgentLoopModel(requests, sessions);
    assert.equal(m.turns.length, 2);
    assert.equal(m.turns[0].text, 'first prompt');
    assert.equal(m.turns[1].text, 'second prompt');
    assert.equal(m.turns[0].tsMs, T0);
    assert.equal(m.turns[0].sessionIdx, 0);
  });

  it('handles string user content and skips empty/system text', () => {
    const requests = [mainReq(T0, { content: [text('a')] }), mainReq(T0 + 1000, { content: [text('b')] })];
    const sessions = [
      { messages: [
        { role: 'user', _timestamp: iso(T0), content: 'hello world' },
        { role: 'user', _timestamp: iso(T0 + 500), content: [{ type: 'text', text: '   ' }] },
      ] },
    ];
    const m = buildAgentLoopModel(requests, sessions);
    assert.equal(m.turns.length, 1);
    assert.equal(m.turns[0].text, 'hello world');
  });

  it('reports the overall data range across lanes', () => {
    const requests = [
      mainReq(T0, { content: [toolUse('sa1', 'Agent', { name: 'r' })] }),
      mainReq(T0 + 4000, { messages: [toolResultMsg('sa1', 'x')], content: [text('ok')] }),
    ];
    const m = buildAgentLoopModel(requests);
    assert.equal(m.dataStartMs, T0);
    assert.ok(m.dataEndMs >= T0 + 4000);
  });

  it('falls back to assistant body.messages blocks for transcript cold-load entries', () => {
    const requests = [
      transcriptEntry([
        { role: 'user', content: 'do it', _timestamp: iso(T0) },
        asst([thinking('plan'), toolUse('tu1', 'Read', { file_path: '/a.js' })], iso(T0 + 1000)),
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'body' }], _timestamp: iso(T0 + 2000) },
        asst([text('done')], iso(T0 + 3000)),
      ]),
    ];
    const m = buildAgentLoopModel(requests);
    assert.equal(m.hasMainAgent, true);
    const thinkLane = m.lanes.find(l => l.kind === 'thinking');
    const toolLane = m.lanes.find(l => l.kind === 'tool');
    assert.ok(thinkLane, 'thinking lane exists for transcript entry');
    assert.ok(toolLane, 'tool lane exists for transcript entry');
    // Thinking anchors at its message _generatedTs.
    const thinkSpan = thinkLane.spans.find(s => s.kind === 'thinking');
    assert.equal(thinkSpan.startMs, T0 + 1000);
    // Tool anchors at _generatedTs and runs to its tool_result carrier / next anchor.
    const toolSpan = toolLane.spans.find(s => s.toolUseId === 'tu1');
    assert.equal(toolSpan.startMs, T0 + 1000);
    assert.equal(toolSpan.status, 'ok');
    assert.equal(toolSpan.resultText, 'body');
    // Text judgment span from the later assistant message.
    assert.ok(thinkLane.spans.some(s => s.kind === 'text'));
  });

  it('dedupes a tool_use repeated across cumulative assistant messages', () => {
    const requests = [
      transcriptEntry([
        asst([toolUse('tu1', 'Bash', { command: 'ls' })], iso(T0 + 500)),
        // Later assistant message carries the cumulative content (same tool_use id).
        asst([toolUse('tu1', 'Bash', { command: 'ls' }), text('after')], iso(T0 + 1500)),
      ]),
    ];
    const m = buildAgentLoopModel(requests);
    const toolSpans = m.lanes.find(l => l.kind === 'tool').spans.filter(s => s.toolUseId === 'tu1');
    assert.equal(toolSpans.length, 1, 'tool_use emitted once despite repetition');
  });

  it('returns no lanes for a transcript entry with no assistant blocks', () => {
    const requests = [
      transcriptEntry([
        { role: 'user', content: 'hello', _timestamp: iso(T0) },
      ]),
    ];
    const m = buildAgentLoopModel(requests);
    assert.equal(m.hasMainAgent, true);
    assert.equal(m.lanes.length, 0);
  });
});

describe('buildCompression', () => {
  const GAP_W = 8000;
  it('is the identity when there are no gaps (relative units)', () => {
    const c = buildCompression([], T0, T0 + 100000);
    assert.equal(c.compress, false);
    // Units are RELATIVE: 0 = data start, totalUnits = data end.
    assert.equal(c.toUnits(T0 + 5000), 5000);
    assert.equal(c.toMs(5000), T0 + 5000);
    assert.equal(c.totalUnits, 100000);
  });

  it('collapses a single gap to a fixed band and round-trips (relative units)', () => {
    // 60s real span with a 40s gap in the middle [T0+10000, T0+50000].
    const gaps = [{ startMs: T0 + 10000, endMs: T0 + 50000 }];
    const c = buildCompression(gaps, T0, T0 + 60000, GAP_W);
    assert.equal(c.compress, true);
    // Real time before the gap maps 1:1 (relative).
    assert.equal(c.toUnits(T0 + 5000), 5000);
    // Gap start is unchanged; gap end collapses to gapStart + GAP_W (relative).
    assert.equal(c.toUnits(T0 + 10000), 10000);
    assert.equal(c.toUnits(T0 + 50000), 10000 + GAP_W);
    // Real time after the gap shifts left by the removed amount (40000 - 8000).
    assert.equal(c.toUnits(T0 + 60000), 60000 - 32000);
    // totalUnits = real span minus removed.
    assert.equal(c.totalUnits, 60000 - 32000);
    // Round-trip the post-gap point.
    const u = c.toUnits(T0 + 60000);
    assert.equal(c.toMs(u), T0 + 60000);
    // The gap band occupies [gapStartUnits, gapStartUnits + GAP_W].
    assert.equal(c.gapBands.length, 1);
    assert.equal(c.gapBands[0].startUnits, 10000);
    assert.equal(c.gapBands[0].endUnits, 10000 + GAP_W);
  });

  it('keeps non-gap ordering monotonic across multiple gaps', () => {
    const gaps = [
      { startMs: T0 + 10000, endMs: T0 + 20000 },
      { startMs: T0 + 40000, endMs: T0 + 60000 },
    ];
    const c = buildCompression(gaps, T0, T0 + 80000, GAP_W);    const seq = [T0, T0 + 15000, T0 + 30000, T0 + 50000, T0 + 70000].map(c.toUnits);
    for (let i = 1; i < seq.length; i++) assert.ok(seq[i] >= seq[i - 1], 'monotonic');
  });

  it('clips a leading gap to the data range so the view never degenerates', () => {
    // Gap starts before dataStartMs (e.g. first request had no content). Without
    // clipping, toUnits(dataEnd) < toUnits(dataStart) and the view collapses.
    const dataStart = T0 + 5000;
    const dataEnd = T0 + 120000;
    const gaps = [{ startMs: T0, endMs: T0 + 10000 }]; // straddles dataStart
    const c = buildCompression(gaps, dataStart, dataEnd, GAP_W);
    assert.equal(c.compress, true);
    const sU = c.toUnits(dataStart);
    const eU = c.toUnits(dataEnd);
    assert.ok(eU > sU, `end (${eU}) must exceed start (${sU})`);
    // toUnits is monotonic across the range.
    const seq = [dataStart, dataStart + 2000, T0 + 10000, T0 + 60000, dataEnd].map(c.toUnits);
    for (let i = 1; i < seq.length; i++) assert.ok(seq[i] >= seq[i - 1], 'monotonic');
    // Round-trip the data end.
    assert.equal(c.toMs(eU), dataEnd);
  });

  it('does not double-subtract removed time for a point inside a gap (monotonic)', () => {
    // Regression: a point inside a collapsed gap used to subtract cumRemovedBefore
    // on top of the earlier gaps' own subtraction, making toUnits non-monotonic —
    // a 60s window mapped to a huge span and the breadcrumb froze the timeline.
    const gaps = [
      { startMs: T0 + 100000, endMs: T0 + 700000 }, // gap 1 (10 min real)
      { startMs: T0 + 800000, endMs: T0 + 1100000 }, // gap 2 (5 min real)
    ];
    const c = buildCompression(gaps, T0, T0 + 1200000, GAP_W);
    // Sweep the whole range: toUnits must never decrease as time advances.
    let prev = -Infinity;
    for (let ms = T0; ms <= T0 + 1200000; ms += 60000) {
      const u = c.toUnits(ms);
      assert.ok(u >= prev, `toUnits non-monotonic at +${ms - T0} (u=${u} < ${prev})`);
      prev = u;
    }
    // A small window near the end maps to a small compressed span (not a huge one).
    const spanU = c.toUnits(T0 + 1180000) - c.toUnits(T0 + 1140000);
    assert.ok(spanU > 0 && spanU <= 40000, `window span (${spanU}) must be <= raw 40s`);
  });
});

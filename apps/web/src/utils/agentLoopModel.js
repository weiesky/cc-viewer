/**
 * Agent-Loop timeline model — pure derivation of timeline spans from the
 * already-loaded `requests` array. No React imports, so it is unit-testable
 * under node:test (mirrors utils/teamModalBuilder.js / utils/workflowRuns.js).
 *
 * TIMING HONESTY (verified against packages/app/server/interceptor.js):
 * a request entry's `duration` is time-to-headers (TTFB), NOT the full stream
 * length, and the assembled `response.body.content` blocks carry no usable
 * per-block timestamps (assistant blocks are all stamped when a streamed turn
 * completes). So this model derives ESTIMATED spans anchored to real request
 * boundaries:
 *   - model/judgment span for request N  ≈ [N.timestamp, next main request's start)
 *     split proportionally by content-block order (thinking before tool_use).
 *   - tool-call span                      ≈ [spawn request ts, carrier request ts)
 *     where the carrier is the later request whose body.messages holds the
 *     matching tool_result (matched by tool_use_id).
 *   - sub-agent span                      = Agent/Task spawn tool_use → its
 *     tool_result carrier.
 * Every span is flagged `estimated: true`; a later phase can feed precise
 * timings (journal done.ts / subagent transcripts) through the same shape.
 */

import { isMainAgent, classifyUserContent, extractDisplayText } from '@ccv/core/contentFilter';
import { classifyRequest } from '@ccv/core/requestType';
import { restoreSlimmedEntry } from './entry-slim.js';
import { buildGlobalToolResultIndex } from './toolResultBuilder.js';
import { buildAgentToolUseMap, resolveSubAgentIdentity } from './activeAgents.js';

export const IDLE_GAP_MS = 60 * 1000;

const THINKING_LANE_ID = 'main.thinking';
const TOOL_LANE_ID = 'main.tool';

// Sub-agent spawn tools (Agent is the current name; Task is the legacy alias).
const SPAWN_TOOLS = new Set(['Agent', 'Task']);

// Stable palette for sub-agent lanes (matches teamModalBuilder's palette).
const SUBAGENT_PALETTE = ['#1668dc', '#52c41a', '#faad14', '#eb2f96', '#722ed1', '#13c2c2', '#fa541c', '#2f54eb'];

function respMsOf(req) {
  const ts = req?.response?.timestamp;
  const ms = ts ? Date.parse(ts) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

function startMsOf(req) {
  const ms = req?.timestamp ? Date.parse(req.timestamp) : NaN;
  return Number.isFinite(ms) ? ms : respMsOf(req);
}

function parseInput(block) {
  const inp = block?.input;
  if (inp == null) return {};
  if (typeof inp === 'string') {
    try { return JSON.parse(inp); } catch { return {}; }
  }
  return typeof inp === 'object' ? inp : {};
}

// Anchor timestamp for an assistant message: the producer request's ts
// (_generatedTs) when present, else the carrier ts (_timestamp).
function msgAnchorMs(msg) {
  const ts = msg?._generatedTs || msg?._timestamp;
  const ms = ts ? Date.parse(ts) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

// A divider span marking the thinking→tool split inside a sub-agent lane (the
// two tracks share one lane row; this is a visual boundary, not a real span).
function makeSeparator(laneId, startMs, endMs, color) {
  return {
    id: `sep:${laneId}`,
    laneId,
    startMs: startMs != null ? startMs : 0,
    endMs: endMs != null ? endMs : 0,
    kind: 'separator',
    label: '',
    status: 'ok',
    estimated: true,
    separator: true,
    color,
  };
}

// Blocks that represent main-agent "judgment" work on the thinking lane.
function isJudgmentBlock(block) {
  return block?.type === 'thinking' || block?.type === 'text';
}

/**
 * Restore a (possibly slimmed) entry once. Slimming only strips body big-fields
 * (messages/system); `response.body.content` survives on a slimmed entry, so the
 * classification + response-block passes can use the raw entry, while the
 * tool_result carrier pass needs the restored body.messages.
 */
function materialize(raw, requests) {
  return raw && raw._slimmed ? restoreSlimmedEntry(raw, requests) : raw;
}

/**
 * Build the agent-loop timeline model.
 *
 * @param {Array} requests - ChatView's `requests` prop (deep entries).
 * @param {Array} [mainAgentSessions] - ChatView's `mainAgentSessions` prop; used to
 *   derive per-turn breadcrumb anchors (user-prompt timestamps + text).
 * @param {object} [opts]
 * @param {number} [opts.idleGapMs] - idle threshold for gap detection.
 * @returns {{lanes:Array, subagents:Array, gaps:Array, turns:Array,
 *   dataStartMs:number|null, dataEndMs:number|null, estimated:true, hasMainAgent:boolean}}
 */
export function buildAgentLoopModel(requests, mainAgentSessions = null, opts = {}) {
  const idleGapMs = opts.idleGapMs ?? IDLE_GAP_MS;
  const empty = {
    lanes: [], subagents: [], gaps: [], turns: [],
    dataStartMs: null, dataEndMs: null,
    estimated: true, hasMainAgent: false,
  };
  if (!Array.isArray(requests) || requests.length === 0) return empty;

  const toolResultIndex = buildGlobalToolResultIndex(requests);

  // Single materialization pass: capture timing + build the tool_result carrier
  // index in the same walk (each request is restored at most once). A request's
  // body.messages is the cumulative prefix, so a tool_result only needs to be
  // recorded the first time its id is seen (later requests repeat the prefix).
  const carrierIndexByToolUseId = {};
  const rows = [];
  let hasMainAgent = false;
  for (let i = 0; i < requests.length; i++) {
    const raw = requests[i];
    if (!raw) continue;
    const req = materialize(raw, requests);
    const isMA = isMainAgent(req);
    if (isMA) hasMainAgent = true;
    rows.push({ i, req, isMA, startMs: startMsOf(req), respMs: respMsOf(req) });
    const msgs = req?.body?.messages;
    if (Array.isArray(msgs)) {
      for (const m of msgs) {
        if (m?.role !== 'user' || !Array.isArray(m.content)) continue;
        for (const b of m.content) {
          if (b?.type === 'tool_result' && b.tool_use_id && !(b.tool_use_id in carrierIndexByToolUseId)) {
            carrierIndexByToolUseId[b.tool_use_id] = i;
          }
        }
      }
    }
  }
  if (!hasMainAgent) return empty;

  const byIndex = new Map(rows.map(r => [r.i, r]));
  const mainRows = rows.filter(r => r.isMA && r.startMs != null);

  const thinkingSpans = [];
  const toolSpans = [];
  const subagents = [];
  const gaps = [];

  // ── Sub-agent identity: group EVERY sub-agent/teammate request by its owning
  // agent so each gets its own lane, including orphans whose spawn block is
  // outside the loaded window. Grouping rules (from the server ConvResolver):
  //   - SubAgent rows carry `req._v3Row.conv === "sub-<toolUseId.slice(-12)>"`;
  //     conv namespaces are per-session, so key on `${sessionId}|${conv}`.
  //   - Teammate rows always have conv === "main" (never separable by conv);
  //     group by `${sessionId}|${agentName}` instead.
  //   - Legacy rows (no _v3Row) fall back to the spawn toolUseId join.
  const spawnMap = buildAgentToolUseMap(requests);
  const subGroups = new Map(); // groupKey -> group

  const getOrCreateGroup = (key, hint = {}) => {
    let g = subGroups.get(key);
    if (!g) {
      g = {
        key,
        toolUseId: hint.toolUseId || null,
        name: hint.name || 'SubAgent',
        subType: hint.subType || null,
        description: hint.description || null,
        prompt: hint.prompt || '',
        spawnMs: null,
        endMs: null,
        matched: null,
        rows: [],
        lifecycle: null,
      };
      subGroups.set(key, g);
    } else {
      if (hint.name && (!g.name || g.name === 'SubAgent')) g.name = hint.name;
      if (hint.subType && !g.subType) g.subType = hint.subType;
      if (hint.description && !g.description) g.description = hint.description;
    }
    return g;
  };

  const spawnHintFor = (toolUseId) => {
    const joined = toolUseId && spawnMap.byToolUseId.get(toolUseId);
    return joined ? {
      toolUseId,
      name: joined.name || joined.subagentType || 'SubAgent',
      subType: joined.subagentType,
      description: joined.description,
      prompt: joined.prompt,
    } : { toolUseId };
  };

  // Register every spawn block (main + nested) so a spawn always yields a lane
  // even when its own requests aren't in the window.
  for (const [toolUseId] of spawnMap.byToolUseId) {
    getOrCreateGroup(`spawn:${toolUseId}`, spawnHintFor(toolUseId));
  }

  // Assign each sub-agent/teammate request to its owning SPAWN group. Every lane
  // is keyed by a spawn toolUseId (one lane per logical agent). Rows that resolve
  // to a spawn join it; a teammate resolves via its prompt prefix against the
  // spawn map (so it merges into its spawn lane instead of double-counting). Rows
  // that can't be attributed to any spawn (helper one-shot calls like sub-fp-*,
  // positional-only matches) are NOT given their own lane — they collapse into a
  // shared "internal" bucket that renders no lifecycle lane, so helper rows never
  // inflate the agent count.
  const helperRows = [];
  for (const row of rows) {
    if (row.isMA) continue;
    const cls = classifyRequest(row.req, requests[row.i + 1]);
    const isSub = cls.type === 'SubAgent';
    const isTm = cls.type === 'Teammate';
    if (!isSub && !isTm) continue;
    const identity = resolveSubAgentIdentity(requests, row.req, row.i, spawnMap);
    // Only join a spawn when the resolved id actually exists in the spawn map
    // (positional-tier ids may point at an unrelated agent and must not key a lane).
    const spawnId = identity.toolUseId && spawnMap.byToolUseId.has(identity.toolUseId)
      ? identity.toolUseId
      : null;
    if (isTm) {
      // A teammate always gets a lane: merge into its spawn group when the prompt
      // matches, else an orphan lane keyed by session+name (spawn outside window).
      const tmName = (row.req.agent && row.req.agent.agentName) || row.req.teammate || cls.subType || null;
      const sid = (row.req._v3Row && row.req._v3Row.sessionId) || row.req._seqEpoch || '';
      const key = spawnId ? `spawn:${spawnId}` : `tm|${sid}|${tmName || 'anon'}`;
      const g = getOrCreateGroup(key, spawnId ? spawnHintFor(spawnId) : { name: tmName || 'Teammate', subType: cls.subType || null });
      g.rows.push(row);
      if (spawnId && !g.toolUseId) g.toolUseId = spawnId;
      if (tmName && (!g.name || g.name === 'SubAgent')) g.name = tmName;
      if (identity.description && !g.description) g.description = identity.description;
      continue;
    }
    // SubAgent: join its spawn group when the spawn resolves in-window. A genuine
    // sub-agent whose spawn is OUTSIDE the loaded window (older than the windowed
    // history) still gets its own lane, keyed by the server's per-session conv
    // channel — the same orphan treatment teammates get. Only internal one-shot
    // helper calls (sub-fp-*, or rows with no conv channel and no resolvable spawn)
    // are dropped into the helper bucket, so they never inflate the agent count.
    if (!spawnId) {
      const conv = row.req._v3Row && typeof row.req._v3Row.conv === 'string' ? row.req._v3Row.conv : '';
      const sid = (row.req._v3Row && row.req._v3Row.sessionId) || row.req._seqEpoch || '';
      const isHelperConv = conv.startsWith('sub-fp-') || !conv.startsWith('sub-');
      if (isHelperConv) {
        helperRows.push(row);
        continue;
      }
      const g = getOrCreateGroup(`sa|${sid}|${conv}`, {
        name: identity.subagentType || 'SubAgent',
        subType: identity.subagentType || cls.subType || null,
        description: identity.description,
      });
      g.rows.push(row);
      if (identity.subagentType && !g.subType) g.subType = identity.subagentType;
      if (identity.description && !g.description) g.description = identity.description;
      continue;
    }
    const g = getOrCreateGroup(`spawn:${spawnId}`, spawnHintFor(spawnId));
    g.rows.push(row);
    if (!g.toolUseId) g.toolUseId = spawnId;
    if (identity.subagentType && !g.subType) g.subType = identity.subagentType;
    if (identity.description && !g.description) g.description = identity.description;
  }

  // Build a shared emit that pushes into a given lane pair. `timingOverrides` is
  // the optional server-provided precise-timing map ({toolUseId:{startMs,endMs}})
  // from the Claude Code transcript — when present it wins and marks the span
  // 'transcript' precision; otherwise the carrier-request upper bound is used.
  const timingOverrides = opts.timingOverrides || null;
  const makeEmitters = (thinkArr, toolArr, lanePrefix) => {
    // Dedupe tool_use spans by id per lane: a content-less request re-walks the
    // cumulative body.messages and would re-emit ids the content path already
    // produced, yielding duplicate span ids (React key collisions) and double bars.
    const seenToolIds = new Set();
    const seenJudgmentKeys = new Set();
    const emitTool = (block, key, startMs, endMs, matched, carrierRow, requestIndex) => {
      const toolUseId = block.id || null;
      const input = parseInput(block);
      const toolName = block.name || '';
      // End precision ladder: transcript line → carrier upper bound → slice → running.
      // Object.hasOwn guards against inherited keys (e.g. a "constructor" tool id).
      const override = toolUseId != null && timingOverrides && Object.hasOwn(timingOverrides, toolUseId)
        ? timingOverrides[toolUseId]
        : null;
      let toolEnd;
      let endSource;
      let status;
      if (override && Number.isFinite(override.endMs)) {
        toolEnd = override.endMs;
        endSource = 'transcript';
        status = matched ? (matched.isError ? 'error' : 'ok') : 'ok';
      } else if (matched) {
        toolEnd = carrierRow && carrierRow.startMs != null && carrierRow.startMs > startMs
          ? carrierRow.startMs
          : endMs;
        endSource = carrierRow && carrierRow.startMs != null && carrierRow.startMs > startMs
          ? 'carrier-upper-bound'
          : 'slice';
        status = matched.isError ? 'error' : 'ok';
      } else {
        // No result yet — do NOT fabricate an end; mark running with endMs null.
        toolEnd = null;
        endSource = 'running';
        status = 'running';
      }
      const span = {
        id: `tool:${lanePrefix}:${toolUseId ?? key}`,
        laneId: null,
        startMs: override && Number.isFinite(override.startMs) ? override.startMs : startMs,
        endMs: toolEnd,
        kind: 'tool',
        label: toolName,
        toolName,
        toolUseId,
        toolInput: input,
        resultText: matched && typeof matched.resultText === 'string' ? matched.resultText : '',
        status,
        endSource,
        estimated: endSource !== 'transcript',
        requestIndex,
        summary: input.description || input.command || input.file_path || '',
      };
      // Dedupe by tool id (first-seen wins); a duplicate is only a re-emission.
      if (toolUseId != null) {
        if (seenToolIds.has(toolUseId)) return { toolUseId, input, toolName, status, startMs: span.startMs, toolEnd, endSource, duplicate: true };
        seenToolIds.add(toolUseId);
      }
      toolArr.push(span);
      return { toolUseId, input, toolName, status, startMs: span.startMs, toolEnd, endSource };
    };
    const emitJudgment = (block, key, startMs, endMs, requestIndex) => {
      // Dedupe judgment blocks re-emitted from cumulative history. Scope the key
      // to the request (full text + requestIndex): the body.messages fallback
      // re-walks the SAME request's cumulative history, so a per-request key
      // still collapses those duplicates — but two genuinely separate turns that
      // happen to share text (e.g. both emit "Done.", or two thinkings with an
      // identical 60-char prefix and different tails) are distinct spans and must
      // not be dropped (a global key silently lost those bars).
      const text = typeof block.thinking === 'string' ? block.thinking
        : (typeof block.text === 'string' ? block.text : '');
      const dedupKey = `${requestIndex}:${block.type}:${text}`;
      if (seenJudgmentKeys.has(dedupKey)) return;
      seenJudgmentKeys.add(dedupKey);
      thinkArr.push({
        id: `think:${lanePrefix}:${requestIndex}:${block.type}:${text.length}`,
        laneId: null,
        startMs,
        endMs,
        kind: block.type === 'thinking' ? 'thinking' : 'text',
        text,
        status: 'ok',
        estimated: true,
        requestIndex,
      });
    };
    return { emitTool, emitJudgment };
  };

  const { emitTool, emitJudgment } = makeEmitters(thinkingSpans, toolSpans, 'main');

  // Derive one main request's spans. Sub-agent rows are NOT derived here — their
  // thinking is stripped from replayed body.messages and their tool_use blocks are
  // spread across rows, so each sub-agent lane is built as a UNION per lane below.
  const deriveRowSpans = (row, emitT, emitJ, onSpawn) => {
    const { req, i, startMs } = row;
    const respContent = req.response?.body?.content;
    if (Array.isArray(respContent) && respContent.length > 0) {
      const windowEnd = row.nextStartMs != null ? Math.max(row.nextStartMs, startMs)
        : (row.respMs != null && row.respMs > startMs ? row.respMs
          : (typeof req.duration === 'number' && req.duration > 0 ? startMs + req.duration : startMs));
      const ordered = respContent.filter(b => b && (isJudgmentBlock(b) || b.type === 'tool_use'));
      const windowSpan = Math.max(windowEnd - startMs, 0);
      const sliceDur = ordered.length > 0 ? windowSpan / ordered.length : 0;
      ordered.forEach((block, bi) => {
        const bStart = startMs + sliceDur * bi;
        if (block.type === 'tool_use') {
          const toolUseId = block.id || null;
          const carrierIdx = toolUseId != null ? carrierIndexByToolUseId[toolUseId] : undefined;
          const carrierRow = carrierIdx != null ? byIndex.get(carrierIdx) : null;
          const matched = toolUseId != null ? toolResultIndex[toolUseId] : null;
          const res = emitT(block, `${i}:${bi}`, bStart, bStart + sliceDur, matched, carrierRow, i);
          if (onSpawn && SPAWN_TOOLS.has(block.name || '')) onSpawn(res, block, matched, carrierRow);
        } else {
          emitJ(block, `${i}:${bi}`, bStart, bStart + sliceDur, i);
        }
      });
    } else {
      const msgs = req.body?.messages;
      if (!Array.isArray(msgs)) return;
      const seen = new Set();
      const blocks = [];
      for (const m of msgs) {
        if (!m || m.role !== 'assistant' || !Array.isArray(m.content)) continue;
        const anchor = msgAnchorMs(m);
        for (const block of m.content) {
          if (!block || !(isJudgmentBlock(block) || block.type === 'tool_use')) continue;
          const key = block.type === 'tool_use' && block.id ? `id:${block.id}` : null;
          if (key) { if (seen.has(key)) continue; seen.add(key); }
          blocks.push({ block, anchor });
        }
      }
      blocks.sort((a, b) => (a.anchor ?? Infinity) - (b.anchor ?? Infinity));
      const lastAnchor = blocks.length ? blocks[blocks.length - 1].anchor : null;
      const windowEnd = row.nextStartMs != null ? Math.max(row.nextStartMs, startMs)
        : (lastAnchor != null && lastAnchor > startMs ? lastAnchor
          : (row.respMs != null && row.respMs > startMs ? row.respMs : startMs));
      for (let idx = 0; idx < blocks.length; idx++) {
        const { block, anchor } = blocks[idx];
        const bStart = anchor != null ? anchor : startMs;
        const nextAnchor = idx + 1 < blocks.length ? blocks[idx + 1].anchor : null;
        if (block.type === 'tool_use') {
          const toolUseId = block.id || null;
          const carrierIdx = toolUseId != null ? carrierIndexByToolUseId[toolUseId] : undefined;
          const carrierRow = carrierIdx != null ? byIndex.get(carrierIdx) : null;
          const matched = toolUseId != null ? toolResultIndex[toolUseId] : null;
          const res = emitT(block, `msg:${i}:${idx}`, bStart, nextAnchor ?? windowEnd, matched, carrierRow, i);
          if (onSpawn && SPAWN_TOOLS.has(block.name || '')) onSpawn(res, block, matched, carrierRow);
        } else {
          emitJ(block, `msg:${i}:${idx}`, bStart, nextAnchor != null && nextAnchor > bStart ? nextAnchor : windowEnd, i);
        }
      }
    }
  };

  // Main rows: annotate nextStartMs and derive into the main lanes, registering
  // each spawn's lifecycle window (spawn → its tool_result carrier).
  for (let k = 0; k < mainRows.length; k++) {
    const row = mainRows[k];
    row.nextStartMs = mainRows[k + 1] ? mainRows[k + 1].startMs : null;
    deriveRowSpans(row, emitTool, emitJudgment, (res, block, matched, carrierRow) => {
      const g = getOrCreateGroup(`spawn:${res.toolUseId}`, spawnHintFor(res.toolUseId));
      const carrierStart = carrierRow && carrierRow.startMs != null ? carrierRow.startMs : null;
      // Prefer the precise transcript override end over the carrier upper bound.
      const overrideEnd = res.endSource === 'transcript' ? res.toolEnd : null;
      const endMs = overrideEnd != null ? overrideEnd
        : (carrierStart != null && carrierStart > res.startMs ? carrierStart : res.toolEnd);
      // FIRST WRITE WINS: a later content-less main row re-walks the cumulative
      // body.messages and would otherwise clobber the real spawn window to "now".
      if (g.spawnMs == null) {
        g.spawnMs = res.startMs;
        g.endMs = endMs;
        g.matched = matched;
        g.lifecycle = {
          id: `sub:${g.key}`,
          laneId: null,
          kind: 'subagent',
          label: g.name,
          name: g.name,
          subType: g.subType,
          description: g.description || '',
          prompt: g.prompt,
          toolUseId: res.toolUseId,
          startMs: res.startMs,
          endMs,
          endReason: matched ? 'tool_result' : 'running',
          status: matched ? (matched.isError ? 'error' : 'ok') : 'running',
          estimated: true,
          requestIndex: res.requestIndex,
          summary: res.input.description || '',
        };
      } else {
        // Backfill a missing end once matched/carrier/override becomes available.
        if (g.endMs == null && endMs != null) { g.endMs = endMs; g.lifecycle.endMs = endMs; }
      }
    });
    // Idle gap between this request's effective end and the next main request's start.
    if (row.nextStartMs != null) {
      const gapStart = row.respMs != null ? row.respMs : (row.startMs + (typeof row.req.duration === 'number' ? row.req.duration : 0));
      const gapDur = row.nextStartMs - gapStart;
      if (gapDur > idleGapMs) gaps.push({ startMs: gapStart, endMs: row.nextStartMs });
    }
  }

  // Sub-agent rows: derive each group's own thinking/tool spans and its time range.
  // Per-row derivation (response.content XOR body.messages) leaves a lane single-
  // tracked, because a row's thinking is stripped from its replayed body.messages
  // (only the row's own response.body.content has it) and its tool_use blocks are
  // spread across several rows. So derive the UNION per lane instead:
  //   - tool track: every assistant tool_use block across the group's body.messages
  //     (dedup by id) plus the group's own response.body.content blocks — reliable,
  //     with carrier-based end times;
  //   - thinking track: each row's OWN response.body.content judgment blocks
  //     (the only reliable thinking source), anchored at that row's start.
  const subagentLanes = [];
  let laneIdx = 0;
  for (const g of subGroups.values()) {
    const gRows = g.rows.slice().sort((a, b) => a.startMs - b.startMs);
    const gThink = [];
    const gTool = [];
    const { emitTool: gEmitTool, emitJudgment: gEmitJudgment } = makeEmitters(gThink, gTool, g.key);

    // Collect tool_use blocks from the union of the group's body.messages (and
    // each row's own response.content), deduped by id, anchored at the request
    // whose response actually emitted them (best available coordinate).
    const seenToolIds = new Set();
    const toolBlocks = [];
    const seenThink = new Set();
    for (const row of gRows) {
      // Tool blocks: scan the cumulative body.messages (authoritative union) for
      // assistant tool_use, deduped. A block's coordinate = this row's start
      // (the earliest request carrying it; later rows repeat the same prefix).
      const msgs = row.req.body?.messages;
      if (Array.isArray(msgs)) {
        for (const m of msgs) {
          if (!m || m.role !== 'assistant' || !Array.isArray(m.content)) continue;
          for (const block of m.content) {
            if (!block || block.type !== 'tool_use') continue;
            const id = block.id != null ? String(block.id) : null;
            if (id && seenToolIds.has(id)) continue;
            if (id) seenToolIds.add(id);
            toolBlocks.push({ block, row, startMs: msgAnchorMs(m) ?? row.startMs });
          }
        }
      }
      // Tool blocks from this row's own response (the turn that emitted them).
      const rc = row.req.response?.body?.content;
      if (Array.isArray(rc)) {
        for (const block of rc) {
          if (!block || block.type !== 'tool_use') continue;
          const id = block.id != null ? String(block.id) : null;
          if (id && seenToolIds.has(id)) continue;
          if (id) seenToolIds.add(id);
          toolBlocks.push({ block, row, startMs: row.startMs });
        }
      }
      // Thinking: only the row's own response.body.content judgment blocks.
      if (Array.isArray(rc)) {
        const judgment = rc.filter(b => b && isJudgmentBlock(b));
        for (const block of judgment) {
          const text = typeof block.thinking === 'string' ? block.thinking : (typeof block.text === 'string' ? block.text : '');
          const key = `${block.type}:${text.slice(0, 40)}`;
          if (seenThink.has(key)) continue;
          seenThink.add(key);
          gEmitJudgment(block, `${row.i}:${key.length}`, row.startMs, row.respMs != null && row.respMs > row.startMs ? row.respMs : row.startMs, row.i);
        }
      }
    }
    // Emit the deduped tool blocks, anchored and ended via carrier.
    for (const { block, row, startMs } of toolBlocks) {
      const toolUseId = block.id || null;
      const carrierIdx = toolUseId != null ? carrierIndexByToolUseId[toolUseId] : undefined;
      const carrierRow = carrierIdx != null ? byIndex.get(carrierIdx) : null;
      const matched = toolUseId != null ? toolResultIndex[toolUseId] : null;
      const fallbackEnd = carrierRow && carrierRow.startMs != null && carrierRow.startMs > startMs
        ? carrierRow.startMs
        : (row.respMs != null && row.respMs > startMs ? row.respMs : startMs);
      gEmitTool(block, `${row.i}:${toolUseId ?? 'x'}`, startMs, fallbackEnd, matched, carrierRow, row.i);
    }
    // The sub-agent's own time range: spawn (or first own request) → carrier/last request.
    const ownStart = g.spawnMs != null ? g.spawnMs : (gRows.length ? gRows[0].startMs : null);
    const ownLastRespMs = gRows.length ? Math.max(...gRows.map(r => r.respMs != null ? r.respMs : r.startMs)) : null;
    const ownEnd = g.endMs != null ? g.endMs : (ownLastRespMs != null ? ownLastRespMs : ownStart);
    // Lifecycle span covers the whole sub-agent even if it has no own requests in-window.
    const lifecycle = g.lifecycle || (ownStart != null ? {
      id: `sub:${g.key}`,
      laneId: null,
      kind: 'subagent',
      label: g.name,
      name: g.name,
      subType: g.subType,
      description: g.description || '',
      prompt: g.prompt,
      toolUseId: g.toolUseId,
      startMs: ownStart,
      endMs: ownEnd != null && ownEnd > ownStart ? ownEnd : ownStart,
      endReason: g.matched ? 'tool_result' : 'running',
      status: g.matched ? (g.matched.isError ? 'error' : 'ok') : 'running',
      estimated: true,
      requestIndex: gRows.length ? gRows[0].i : null,
      summary: g.description || '',
    } : null);
    if (!lifecycle) continue;
    subagents.push(lifecycle);
    const color = SUBAGENT_PALETTE[laneIdx % SUBAGENT_PALETTE.length];
    const laneId = `sub:${g.key}`;
    const spans = [];
    // The lifecycle span (spawn → exit) anchors the lane and shows the agent's
    // overall range even where it has no internal spans.
    lifecycle.laneId = laneId;
    spans.push(lifecycle);
    // Tag the thinking/tool tracks so the renderer stacks them (thinking on top,
    // tools on the bottom) inside one taller lane row.
    for (const s of gThink) { s.laneId = laneId; s.track = 'thinking'; spans.push(s); }
    if (gThink.length && gTool.length) spans.push(makeSeparator(laneId, ownStart, ownEnd, color));
    for (const s of gTool) { s.laneId = laneId; s.track = 'tool'; spans.push(s); }
    subagentLanes.push({ id: laneId, kind: 'subagent', label: g.name, subType: g.subType, color, spans });
    laneIdx++;
  }

  // Assemble lanes: main thinking, main tools, then one lane per sub-agent.
  const lanes = [];
  for (const s of thinkingSpans) s.laneId = THINKING_LANE_ID;
  for (const s of toolSpans) s.laneId = TOOL_LANE_ID;
  if (thinkingSpans.length) lanes.push({ id: THINKING_LANE_ID, kind: 'thinking', color: '#722ed1', spans: thinkingSpans });
  if (toolSpans.length) lanes.push({ id: TOOL_LANE_ID, kind: 'tool', color: '#1668dc', spans: toolSpans });
  for (const l of subagentLanes) lanes.push(l);

  // Data range across everything we placed.
  let dataStartMs = null;
  let dataEndMs = null;
  const consider = (s, e) => {
    if (s != null && (dataStartMs == null || s < dataStartMs)) dataStartMs = s;
    if (e != null && (dataEndMs == null || e > dataEndMs)) dataEndMs = e;
  };
  for (const lane of lanes) for (const s of lane.spans) consider(s.startMs, s.endMs);
  if (dataStartMs == null && mainRows.length) {
    dataStartMs = mainRows[0].startMs;
    dataEndMs = mainRows[mainRows.length - 1].startMs;
  }

  const turns = deriveTurns(mainAgentSessions);

  return { lanes, subagents, gaps, turns, dataStartMs, dataEndMs, estimated: true, hasMainAgent };
}

/**
 * Derive per-turn breadcrumb anchors from mainAgentSessions: one entry per user
 * prompt, with its timestamp and a truncated display text. Mirrors the
 * user-message extraction in teamModalBuilder (role:'user' + _timestamp).
 */
function deriveTurns(mainAgentSessions) {
  if (!Array.isArray(mainAgentSessions)) return [];
  const turns = [];
  mainAgentSessions.forEach((session, sessionIdx) => {
    for (const msg of session?.messages || []) {
      if (!msg || msg.role !== 'user') continue;
      const ts = msg._timestamp;
      const tsMs = ts ? Date.parse(ts) : NaN;
      if (!Number.isFinite(tsMs)) continue;
      const content = msg.content;
      let text = '';
      if (Array.isArray(content)) {
        const { textBlocks } = classifyUserContent(content);
        text = textBlocks.map(b => b.text || '').join(' ').trim();
      } else if (typeof content === 'string') {
        text = extractDisplayText(content) || '';
      }
      if (!text) continue;
      turns.push({ tsMs, text: truncate(text, 60), sessionIdx });
    }
  });
  turns.sort((a, b) => a.tsMs - b.tsMs);
  return turns;
}

function truncate(s, max) {
  const str = String(s).replace(/\s+/g, ' ').trim();
  return str.length > max ? str.slice(0, max) + '…' : str;
}

/**
 * TimeScale: a single, unified mapping between raw epoch ms and RELATIVE display
 * units (0 = data start, totalUnits = data end). Idle gaps collapse to a fixed
 * width so a long session with idle periods stays readable.
 *
 * One ordered segment table covers the whole data range:
 *   - real segments: slope 1 (raw ms == units)
 *   - gap segments: compressed to `collapseWidth = min(gapLen, collapseWidthU)`
 * Both directions are interpolated from the SAME table, so the map is monotonic,
 * continuous, and a bijection (incl. short/clipped gaps — no phantom bands).
 *
 * @param {Array<{startMs:number,endMs:number}>} gaps - idle gaps (raw ms).
 * @param {number} dataStartMs
 * @param {number} dataEndMs
 * @param {number} [collapseWidthU] - display width a full gap collapses to (default 8000).
 * @returns {{toUnits(ms):number, toMs(u):number, gapBands:Array, totalUnits:number,
 *   dataStartMs:number, dataEndMs:number, compress:boolean}}
 */
export function buildCompression(gaps, dataStartMs, dataEndMs, collapseWidthU = 8000) {
  // Clip gaps to the data range, drop empties, merge overlapping/touching.
  const clipped = (gaps || [])
    .filter(g => g && Number.isFinite(g.startMs) && Number.isFinite(g.endMs))
    .map(g => ({ startMs: Math.max(g.startMs, dataStartMs), endMs: Math.min(g.endMs, dataEndMs) }))
    .filter(g => g.endMs > g.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  const merged = [];
  for (const g of clipped) {
    const last = merged[merged.length - 1];
    if (last && g.startMs <= last.endMs) last.endMs = Math.max(last.endMs, g.endMs);
    else merged.push({ ...g });
  }

  const safeStart = Number.isFinite(dataStartMs) ? dataStartMs : 0;
  const safeEnd = Number.isFinite(dataEndMs) ? dataEndMs : safeStart;
  // Degenerate guard: never let totalUnits be 0 (renderers must always have a
  // positive span). Use at least 1 unit of display width.
  const baseSpan = Math.max(safeEnd - safeStart, 0);

  // Build the unified segment table in raw-ms order: alternating real / gap.
  // Each segment: { kind:'real'|'gap', startMs, endMs, startU, endU }.
  const segs = [];
  let cursor = safeStart;
  let u = 0;
  const pushReal = (a, b) => {
    if (b <= a) return;
    segs.push({ kind: 'real', startMs: a, endMs: b, startU: u, endU: u + (b - a) });
    u += b - a;
  };
  for (const g of merged) {
    pushReal(cursor, g.startMs);
    // A gap collapses to min(its own length, collapseWidthU) of display width.
    const gapLen = g.endMs - g.startMs;
    const w = Math.min(gapLen, collapseWidthU);
    segs.push({ kind: 'gap', startMs: g.startMs, endMs: g.endMs, startU: u, endU: u + w, widthU: w });
    u += w;
    cursor = g.endMs;
  }
  pushReal(cursor, safeEnd);
  let totalUnits = u;
  if (totalUnits <= 0) totalUnits = Math.max(baseSpan, 1);

  const toUnits = (ms) => {
    if (!Number.isFinite(ms) || ms <= safeStart) return 0;
    if (ms >= safeEnd) return totalUnits;
    // Walk the table; real segments map 1:1, gap segments map proportionally.
    for (const s of segs) {
      if (ms < s.startMs) break;
      if (ms < s.endMs) {
        if (s.kind === 'real') return s.startU + (ms - s.startMs);
        const frac = (ms - s.startMs) / (s.endMs - s.startMs);
        return s.startU + frac * s.widthU;
      }
    }
    return totalUnits;
  };
  const toMs = (units) => {
    if (!Number.isFinite(units) || units <= 0) return safeStart;
    if (units >= totalUnits) return safeEnd;
    for (const s of segs) {
      if (units < s.startU) break;
      if (units < s.endU) {
        if (s.kind === 'real') return s.startMs + (units - s.startU);
        const frac = (units - s.startU) / s.widthU;
        return s.startMs + frac * (s.endMs - s.startMs);
      }
    }
    return safeEnd;
  };

  const gapBands = segs.filter(s => s.kind === 'gap').map(s => ({ startUnits: s.startU, endUnits: s.endU }));
  return {
    compress: merged.length > 0,
    toUnits,
    toMs,
    gapBands,
    totalUnits,
    dataStartMs: safeStart,
    dataEndMs: safeEnd,
    _segs: segs,
  };
}


/**
 * SDK active-agents identity helpers (pure functions — no React, no SVG asset
 * imports), so this module is directly loadable by node:test.
 *
 * Active set = sdkTaskTracker tasks whose taskType is an agent task
 * (local_agent / in_process_teammate), whose status is not terminal, AND which
 * carry a non-empty promptSnippet. The promptSnippet gate is defensive: the
 * Agent-tool spawn prompt is an optional field in the SDK schema, so a missing
 * snippet means the task is not a real user-spawned agent (or the producer
 * failed to forward the prompt) and should not be counted.
 * Three consumers: the active-agent card (ActiveAgentsBar — identity resolution
 * for display), the SDK task tracker (sdkTaskTracker — the AGENT_TASK_TYPES
 * gate), and ChatView (resolveSubAgentIdentity + subAgentChatLabel — the
 * chat-bubble avatar/label alignment). The click-to-filter matching helpers used
 * to live here and were removed together with that feature.
 *
 * Identity resolution does NOT trust the task_started description prefix
 * ("name: prompt..."): real Agent-tool descriptions are short blurbs without a
 * "name:" prefix, and teammate names may contain spaces. The reliable source is
 * any Agent/Task tool_use block in the transcript (including teammate-spawned
 * nested subagents), joined by toolUseId (exact) or by prompt prefix
 * (PROMPT_PREFIX_LEN chars, the same heuristic resolveTeammateNames uses in
 * @ccv/core/contentFilter). The description prefix is only a last-resort
 * fallback.
 */

import { PROMPT_PREFIX_LEN } from '@ccv/core/contentFilter';
import { stripLeadingHarnessTags } from '@ccv/core/system-tags';

// Re-exported so existing importers of this module keep working; the value itself
// is sourced from @ccv/core/contentFilter (one shared definition, no drift).
export { PROMPT_PREFIX_LEN };

// task_started.task_type values that represent a user-visible agent (subagent
// or teammate). local_workflow / local_bash / remote_agent are excluded: they
// are workflow-internal agents or background shells, not a chat peer.
export const AGENT_TASK_TYPES = new Set(['local_agent', 'in_process_teammate']);

// Statuses after which an agent no longer counts as active. sdkTaskTracker maps
// killed/stopped to 'failed', so only these two are terminal here.
const TERMINAL_STATUSES = new Set(['completed', 'failed']);

// "name: rest" teammate prefix, used ONLY as a fallback when the tool_use join
// misses. Allows spaces in the name (up to the first colon) — names are not
// whitespace-restricted (agent-id.js only trims / caps at 64 chars). The space
// after the colon is optional: a full-width CJK colon "：" is conventionally
// followed by no space.
const NAME_PREFIX_RE = /^(.{1,64}?)\s*[:：]\s*\S/;

/**
 * Build a lookup of Agent/Task tool_use blocks across the whole transcript, keyed
 * by BOTH toolUseId (exact) and prompt prefix (first PROMPT_PREFIX_LEN chars), so
 * an active agent task can be joined back to its spawn input for the real
 * name / subagent_type / description.
 *
 * Why not mainAgent-only: in SDK mode a teammate can itself invoke the Agent tool
 * (spawning a nested subagent — teammates cannot spawn further teammates, but
 * subagents are allowed). Those nested spawn blocks land in the teammate's own
 * request rows (mainAgent === false), and the nested task's task_started frame is
 * still relayed under the main session. Indexing only mainAgent rows would leave
 * nested subagents unmatched, so their card rows would fall back to the short
 * Agent-tool description (e.g. "Read X") and inflate the visible agent count with
 * unnamed lookalikes. Indexing every Agent/Task block is safe: toolUseId is
 * globally unique, and prompt-prefix collisions resolve to the latest block
 * (same as resolveTeammateNames).
 *
 * @param {Array<object>} requests - the transcript request list (v1 shape).
 * @returns {{byToolUseId: Map<string, object>, byPromptPrefix: Map<string, object>}}
 *   values: { name, subagentType, description, prompt, promptPrefix }
 */
export function buildAgentToolUseMap(requests) {
  const byToolUseId = new Map();
  const byPromptPrefix = new Map();
  if (!Array.isArray(requests)) return { byToolUseId, byPromptPrefix };
  for (const req of requests) {
    if (!req) continue;
    const content = req.response?.body?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (!block || block.type !== 'tool_use') continue;
      if (block.name !== 'Agent' && block.name !== 'Task') continue;
      const inp = block.input;
      if (!inp || typeof inp !== 'object') continue;
      const prompt = typeof inp.prompt === 'string' ? inp.prompt : '';
      // Normalize the join key the same way extractFirstUserPrompt normalizes
      // the wire-side prompt: strip leading harness chrome so a spawn prompt that
      // itself opens with a chrome-named tag (e.g. `<context>…</context>`) still
      // joins. Identity transform for prompts that don't start with chrome.
      const promptPrefix = stripLeadingHarnessTags(prompt).trimStart().slice(0, PROMPT_PREFIX_LEN);
      const entry = {
        name: typeof inp.name === 'string' ? inp.name : null,
        subagentType: typeof inp.subagent_type === 'string' ? inp.subagent_type : null,
        description: typeof inp.description === 'string' ? inp.description : null,
        prompt,
        promptPrefix,
        // The spawn block's own tool_use id — the only reliable cross-reference
        // between an active task and a transcript row (prompt prefixes diverge).
        toolUseId: block.id != null ? String(block.id) : null,
      };
      if (block.id) byToolUseId.set(String(block.id), entry);
      // Later duplicates overwrite — idempotent and matches resolveTeammateNames.
      if (promptPrefix) byPromptPrefix.set(promptPrefix, entry);
    }
  }
  return { byToolUseId, byPromptPrefix };
}

// The single source of truth for a sub-agent's avatar-identity hash input. Both
// the active-agents card and the chat bubble must use this so their portraits
// stay identical (`sa:<toolUseId>`). Never inline the literal elsewhere.
// The key is the spawn block's tool_use id (immutable, present on BOTH the
// transcript and the SDK task frame) — NOT the volatile taskId, which would
// force the chat side to depend on the task store and break once the task
// completes / the store batch-resets.
export function subAgentAvatarKey(toolUseId) {
  return `sa:${toolUseId}`;
}

/**
 * Positional last-resort fallback for resolveSubAgentIdentity. Spawn anchor =
 * the nearest PRECEDING entry whose response carries one or more Agent/Task
 * tool_use blocks; the FIRST such block's id is used. Resolution is confined to
 * that ONE nearest spawn entry: the scan stops there whether or not it resolves,
 * so a row never falls through to an older turn and picks up an unrelated
 * agent's id.
 *
 * Known limitation (accepted): when one turn spawns several subagents in
 * parallel (multiple Agent blocks in one response), all of them resolve to that
 * turn's first spawn block — they share one portrait. In practice this tier is
 * only reached when the spawn block is outside the loaded window (the conv and
 * prompt joins in resolveSubAgentIdentity resolve everything in-window), so it
 * is a graceful degradation, not the primary path.
 *
 * NOTE: this positional scan is the LAST-RESORT fallback only. The primary
 * resolver is resolveSubAgentIdentity, which uses the row's conv/prompt and is
 * immune to interleaving (in real SDK transcripts this scan resolves almost
 * nothing — every turn after the first, every parallel sibling, and every
 * background spawn hits the `sawToolUse → null` short-circuit below).
 *
 * @param {Array<object>} requests - the transcript request list (v1 shape).
 * @param {number} requestIndex - index of the sub-agent request.
 * @returns {string|null} the spawn tool_use id, or null.
 */
export function resolveSubAgentSpawnToolUseId(requests, requestIndex) {
  if (!Array.isArray(requests) || !Number.isInteger(requestIndex) || requestIndex <= 0) return null;
  for (let i = requestIndex - 1; i >= 0; i--) {
    const content = requests[i] && requests[i].response?.body?.content;
    if (!Array.isArray(content)) continue;
    let sawToolUse = false;
    for (const block of content) {
      if (!block || block.type !== 'tool_use') continue;
      sawToolUse = true;
      if (block.name !== 'Agent' && block.name !== 'Task') continue;
      if (block.id != null) return String(block.id);
    }
    // Confine to the nearest entry that makes tool calls: the sub-agent's own
    // spawn turn is such an entry. Never fall through to an older turn's agent.
    if (sawToolUse) return null;
  }
  return null;
}

// Length of the trailing tool_use-id fragment the server bakes into a sub-agent
// conversation channel name (`sub-<suffix>`). ConvResolver (app/server v2
// identity.js) writes `sub-${toolUseId.slice(-12)}`; keep the constant in sync.
const CONV_SUFFIX_LEN = 12;

// Build a lookup from the trailing CONV_SUFFIX_LEN chars of a spawn tool_use id
// to the full id, so a sub-agent row's `sub-<suffix>` conversation channel can
// be resolved back to its spawn block without a positional scan. Ambiguous
// suffixes (two spawns colliding) map to null → caller falls back to the prompt
// join. Built ONCE per spawn map and cached on the map object (see
// getConvSuffixIndex) — never rebuilt per sub row.
function buildToolUseIdSuffixIndex(byToolUseId) {
  const suffixIndex = new Map();
  for (const id of (byToolUseId || new Map()).keys()) {
    const suffix = id.slice(-CONV_SUFFIX_LEN);
    // On collision keep a null marker — ambiguous, must not guess.
    suffixIndex.set(suffix, suffixIndex.has(suffix) ? null : id);
  }
  return suffixIndex;
}

// The cached suffix index for a spawn map, built lazily the first time a conv
// lookup is needed and reused across every sub row of the build pass. The cache
// lives on the map object itself (a plain buildAgentToolUseMap result), so the
// caller only memoizes the map by requests reference (mirroring the card).
function getConvSuffixIndex(map) {
  if (!map) return new Map();
  if (!map._convSuffixIndex) map._convSuffixIndex = buildToolUseIdSuffixIndex(map.byToolUseId);
  return map._convSuffixIndex;
}

// Extract a request row's FIRST user prompt (the spawn prompt), leading harness
// chrome tags stripped, mirroring the server ConvResolver's firstUserPromptText:
// first message whose role is 'user', concatenating its text blocks. Only LEADING
// harness-injected chrome tags are stripped (a user-authored leading tag such as
// `<task>…</task>` is preserved so the prefix stays symmetric with the raw spawn
// prompt used as the join key). Returns null when there is no usable prompt.
function extractFirstUserPrompt(messages) {
  if (!Array.isArray(messages)) return null;
  for (const msg of messages) {
    if (!msg || msg.role !== 'user') continue;
    const c = msg.content;
    const text = typeof c === 'string'
      ? c
      : Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('') : '';
    const stripped = stripLeadingHarnessTags(text);
    if (stripped.trim()) return stripped;
    // A user message that is ONLY reminders yields '' — keep scanning is wrong
    // (the spawn prompt is the first user message); return null instead.
    return null;
  }
  return null;
}

/**
 * Resolve a sub-agent row's spawn identity (toolUseId + description +
 * subagentType) using the same robust join the active-agents card uses — NOT the
 * positional backward scan of resolveSubAgentSpawnToolUseId, which fails on real
 * transcripts due to interleaved tool_use rows.
 *
 * Resolution order:
 *   1. conv channel: `req._v3Row.conv === "sub-<suffix>"` (server-baked, byte-
 *      exact vs the spawn block id) → suffix-index over the spawn map. Immune
 *      to interleaving and shared by every turn of the subagent.
 *   2. prompt prefix: the row's own first user prompt (reminder-stripped) joined
 *      against byPromptPrefix — same heuristic as resolveAgentIdentity. Covers
 *      legacy/adapter rows (no `_v3Row`) and `sub-fp-*` rows.
 *   3. positional fallback: resolveSubAgentSpawnToolUseId (last resort). NOTE:
 *      this tier is only reached when the spawn block is outside the loaded
 *      window (or conv+prompt both miss); it can then surface an unrelated
 *      agent's spawn block, so the label must never use its description. The
 *      caller gates the label on `joined` (the map lookup), which only succeeds
 *      for tiers 1-2 — a positional-only id has no map entry → null description.
 *
 * @param {Array<object>} requests - transcript request list (v1 shape).
 * @param {object} req - the sub-agent request row (entry carrying `req`).
 * @param {number} requestIndex - index of `req` in `requests` (for the fallback).
 * @param {{byToolUseId: Map, byPromptPrefix: Map}} map - buildAgentToolUseMap result.
 * @returns {{toolUseId: string|null, description: string|null, subagentType: string|null}}
 */
export function resolveSubAgentIdentity(requests, req, requestIndex, map) {
  const byToolUseId = (map && map.byToolUseId) || new Map();
  const byPromptPrefix = (map && map.byPromptPrefix) || new Map();
  const suffixIndex = getConvSuffixIndex(map);

  let toolUseId = null;
  // 1. conv channel suffix (v3 rows only).
  const conv = req && req._v3Row && typeof req._v3Row.conv === 'string' ? req._v3Row.conv : null;
  if (conv && conv.startsWith('sub-') && !conv.startsWith('sub-fp-')) {
    const suffix = conv.slice('sub-'.length);
    const hit = suffixIndex.get(suffix);
    if (hit) toolUseId = hit;
  }
  // 2. prompt-prefix join on the row's own first user prompt.
  if (!toolUseId) {
    const prompt = extractFirstUserPrompt(req && req.body && req.body.messages);
    if (prompt) {
      const prefix = prompt.trimStart().slice(0, PROMPT_PREFIX_LEN);
      const joined = byPromptPrefix.get(prefix);
      if (joined && joined.toolUseId) toolUseId = joined.toolUseId;
    }
  }
  // 3. positional fallback.
  if (!toolUseId && Number.isInteger(requestIndex)) {
    toolUseId = resolveSubAgentSpawnToolUseId(requests, requestIndex);
  }

  const joined = toolUseId && byToolUseId.has(toolUseId) ? byToolUseId.get(toolUseId) : null;
  // The label uses the spawn block's own description (or name); the glyph falls
  // back to its subagent_type. Both come ONLY from the map join (tiers 1-2), so
  // a positional-tier id — which may belong to a DIFFERENT agent — never leaks a
  // wrong description/glyph into the bubble.
  return {
    toolUseId: toolUseId || null,
    description: joined ? (joined.description || joined.name || null) : null,
    subagentType: joined ? (joined.subagentType || null) : null,
  };
}

/**
 * Display label + glyph for one sub-agent chat bubble, derived from the resolved
 * spawn identity. Extracted from ChatView so the label policy is unit-testable
 * without rendering. `saLabel` is the existing subtype label fallback
 * (formatRequestTag → `SubAgent:<subType>`); the description replaces it when
 * resolvable (all modes). The glyph comes from the spawn's subagent_type (NOT by
 * re-parsing the free-text label), so Search/Plan bubbles keep their themed
 * glyph even when labelled `SubAgent: <description>`.
 *
 * @param {{description: string|null, subagentType: string|null}} identity
 * @param {string} fallbackLabel - the existing `SubAgent:<subType>` label.
 * @returns {{label: string, avatarType: string}}
 */
export function subAgentChatLabel(identity, fallbackLabel) {
  const label = identity && identity.description ? `SubAgent: ${identity.description}` : fallbackLabel;
  // Legacy rows can have only a subtype label. Never infer a role from prose.
  const subtype = identity?.subagentType || fallbackLabel?.match(/^SubAgent:\s*(Explore|Search|Plan)$/i)?.[1];
  const avatarType = avatarTypeFromSubType(subtype);
  return { label, avatarType };
}

/** Fallback teammate-name parse from a "name: prompt..." description. */
function parseNamePrefix(text) {
  if (typeof text !== 'string') return null;
  const m = NAME_PREFIX_RE.exec(text.trim());
  if (!m) return null;
  const name = m[1].trim();
  // Guard against treating a bare imperative sentence ("Fix the bug") as a name:
  // require the captured prefix to look name-ish (short, no sentence punctuation).
  if (!name || name.length > 32) return null;
  return name;
}

// Shared robot categories for the conversation, task card and filter chips.
export function avatarTypeFromSubType(subType) {
  const st = String(subType || '').toLowerCase();
  if (st === 'explore' || st === 'search') return 'sub-search';
  if (st === 'plan') return 'sub-plan';
  return 'sub';
}

/**
 * Derive the active agent list from a taskStore snapshot's task array.
 * Identity (name) is intentionally NOT resolved here — it needs the transcript
 * (buildAgentToolUseMap), which this pure module must not depend on. The caller
 * joins each entry via resolveAgentIdentity.
 *
 * @param {Array<object>} tasks - taskStore snapshot tasks.
 * @returns {Array<{taskId:string, toolUseId:string|null, kind:'teammate'|'subagent',
 *   taskType:string, prompt:string, description:string, status:string,
 *   lastToolName:string|null, createdAt:number|null}>}
 *   in taskStore insertion (creation) order.
 */
export function deriveActiveAgents(tasks) {
  const out = [];
  for (const task of tasks || []) {
    if (!task || !AGENT_TASK_TYPES.has(task.taskType)) continue;
    if (TERMINAL_STATUSES.has(task.status)) continue;
    const taskId = String(task.taskId ?? '');
    if (!taskId) continue;
    // Only true Agent-tool spawns (subagent / teammate) carry the original prompt
    // (captured into promptSnippet by sdkTaskTracker). Pseudo-tasks emitted by the
    // SDK for a teammate's internal tool calls (description-only, e.g. "Read X",
    // "Check Y") have no prompt — without this filter the card counts every
    // teammate-internal tool call as its own "active agent" and the count
    // inflates well past the real teammate count.
    if (!task.promptSnippet) continue;
    out.push({
      taskId,
      toolUseId: task.toolUseId != null ? String(task.toolUseId) : null,
      kind: task.taskType === 'in_process_teammate' ? 'teammate' : 'subagent',
      taskType: task.taskType,
      prompt: typeof task.promptSnippet === 'string' ? task.promptSnippet : '',
      description: typeof task.subject === 'string' ? task.subject : '',
      status: task.status,
      // Live per-task fields the card renders directly (current-tool pill,
      // elapsed clock); carried here so the caller needs no second join.
      lastToolName: typeof task.lastToolName === 'string' ? task.lastToolName : null,
      createdAt: Number.isFinite(task.createdAt) ? task.createdAt : null,
    });
  }
  return out;
}

/**
 * Resolve one active agent's display identity against the transcript.
 *
 * @param {object} agent - a deriveActiveAgents entry.
 * @param {{byToolUseId: Map, byPromptPrefix: Map}} toolUseMap - from buildAgentToolUseMap.
 * @returns {{key:string, taskId:string, kind:'teammate'|'subagent', name:string|null,
 *   avatarType:string, title:string, matchable:boolean, promptPrefix:string, toolUseId:string|null}}
 */
export function resolveAgentIdentity(agent, toolUseMap) {
  const { byToolUseId, byPromptPrefix } = toolUseMap || { byToolUseId: new Map(), byPromptPrefix: new Map() };
  // Same chrome-strip normalization as the map key (buildAgentToolUseMap), so a
  // task/snippet prompt that opens with a chrome-named tag still joins.
  const promptPrefix = stripLeadingHarnessTags(agent.prompt || '').trimStart().slice(0, PROMPT_PREFIX_LEN);

  // Join priority: exact toolUseId, then prompt prefix.
  let joined = null;
  if (agent.toolUseId && byToolUseId.has(agent.toolUseId)) joined = byToolUseId.get(agent.toolUseId);
  if (!joined && promptPrefix && byPromptPrefix.has(promptPrefix)) joined = byPromptPrefix.get(promptPrefix);

  if (agent.kind === 'teammate') {
    const name = (joined && joined.name) || parseNamePrefix(agent.description) || null;
    return {
      key: name ? `tm:${name.toLowerCase()}` : `tm-task:${agent.taskId}`,
      taskId: agent.taskId,
      kind: 'teammate',
      name,
      avatarType: 'teammate',
      title: name || agent.description || '',
      matchable: !!name,
      promptPrefix,
    };
  }
  // subagent
  const subType = joined && joined.subagentType;
  const avatarType = subType ? avatarTypeFromSubType(subType) : 'sub';
  const title = (joined && (joined.description || joined.name)) || agent.description || '';
  // Avatar identity key = the spawn tool_use id (immutable, shared with the
  // chat bubble), NOT the taskId — the bubble has no access to the task store.
  const resolvedToolUseId = agent.toolUseId || (joined && joined.toolUseId) || null;
  return {
    key: subAgentAvatarKey(resolvedToolUseId || `task:${agent.taskId}`),
    taskId: agent.taskId,
    kind: 'subagent',
    name: null,
    avatarType,
    title,
    matchable: true,
    promptPrefix,
    // The spawn anchor when the join resolved a tool_use block (the exact
    // cross-reference between an active task and its transcript spawn). Prefer
    // the task frame's own toolUseId; fall back to the joined block's id.
    toolUseId: agent.toolUseId || (joined && joined.toolUseId) || null,
  };
}

/**
 * sdk-manager.js — Agent SDK session lifecycle manager (per-cwd multi-session).
 *
 * Wraps @anthropic-ai/claude-agent-sdk query() to provide:
 * - User-message input over a RESIDENT streaming-input query (one CLI child process
 *   per ccv session; turns are pushed as SDKUserMessages into a never-ending input
 *   queue). Resident mode unlocks the real control surface (interrupt() etc.) —
 *   single-prompt mode cannot interrupt and had to kill the child on every Stop.
 * - canUseTool callback for AskUserQuestion + permission approval
 * - Turn-end signaling (SDK 'result' message → Stop-hook equivalent)
 *
 * Registry (2026-11, multi-instance): keyed by instanceKey, so ONE cwd may host several
 * concurrent Sessions (file-explorer "New Workspace (Session)" on the current root is a
 * +1 sibling, not a replace). `_activeKey` holds the active session's instanceKey (the
 * SDK analogue of pty-manager's activePtyKey). Sessions are kept alive across workspace
 * switches. Each Session is a factory closure — NO classes (avoids this-binding traps).
 * State is GLOBAL, deliberately kept module-level: `_query`
 * (test injection must be settable before any init — 161+ test cases depend on
 * set-then-init), `_onTurnEnd`/`_onQueryError`/`_broadcastWs`/`_runWaterfallHook`
 * (cli.js registers ONE wiring for the whole process; every session reuses it),
 * constants, and the pure helpers (_makePushQueue/_userMessage/_normalizeSdkTask).
 *
 * Display/persistence is NOT synthesized here: the SDK child process talks to
 * the Anthropic API through cc-viewer's loopback proxy (ANTHROPIC_BASE_URL is
 * injected via options.env + options.settings), so request/response capture,
 * streaming typewriter chunks, and v2 storage all flow through the exact same
 * wire path as PTY mode (proxy → fetch hook → V2Writer → SSE).
 */

import { ASK_TIMEOUT_MS } from './ask/ask-constants.js';
import { withDefaultThinkingDisplay, resolveLaunchSystemPrompt, launchArgsToExtraArgs } from './launch-config.js';
import { APPROVAL_TOOLS, isOverTrustDir, isPublishCommand } from './approval-policy.js';
import { reportSwallowed } from '../lib/error-report.js';
import * as queueStore from './queue-store.js';
import { resolve as _pathResolve, dirname as _pathDirname, sep as _pathSep } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { registerSdkSessionLister } from './sdk-session-index.js';
import { seedSessionProxyProfile, clearSessionProxyProfile, clearSessionProxyProfiles } from './proxy-session-registry.js';
import { readPrefsRaw } from './prefs-store.js';
import { projectKeyForCwd } from './system-prompt-snapshots.js';
import { AGENT_PROMPT_SNIPPET_LEN } from '@ccv/core/contentFilter';
import { hasWireTaskLabel } from '@ccv/core/sdk-task-label';
import {
  computeAutoApprove,
  createAutoApproveState,
  cancelAutoApproveState,
  replayAutoApproveFields,
  isAutoApproveEnabledValue,
  AUTO_APPROVE_FULL,
} from './auto-approve.js';
import {
  computeAskAutoAnswer,
  createAskAutoAnswerState,
  cancelAskAutoAnswerState,
  replayAskAutoAnswerFields,
  pickAutoAnswers,
} from './ask-auto-answer.js';

let _query;
try {
  const sdk = await import('@anthropic-ai/claude-agent-sdk');
  _query = sdk.query;
} catch (err) {
  console.warn('[SDK] Agent SDK not available:', err.message);
}

// Test seam — inject a fake query() (following im-bridge-core.js's __setFetchForTests
// convention). Only lets unit tests inject a fake async-generator; no business logic changes.
// MUST stay module-level (outside any Session closure): tests set it BEFORE initSdkSession.
export function __setQueryForTests(fn) { _query = fn; }

// Test seams for the ephemeral-spawn wiring: observe the module-level turn-end callback
// and the ephemeral-host set without a full initSdkSession.
export function __setOnTurnEndForTests(fn) { _onTurnEnd = fn; }
export function __ephemeralHostCountForTests() { return _ephemeralHosts.size; }
export function __ephemeralAbortCountForTests() { return _ephemeralAborts.size; }

// ── Session registry ─────────────────────────────────────────────────────────
// Multi-instance (2026-11): keyed by instanceKey (NOT cwd) so one cwd may host
// several concurrent Sessions (file-explorer "New Workspace (Session)" on the
// current root is +1, not a replace). Each Session records its own `cwd`; cwd
// lookups scan _sessions.values() (n is tiny — a second index would just be a
// second source of truth). `_activeKey` holds the active session's instanceKey —
// the SDK analogue of pty-manager's activePtyKey. cwd is normalized only, NO
// realpath (house exact-string convention, routes/resume.js).
const _sessions = new Map(); // Map<instanceKey, Session>
let _activeKey = null;       // instanceKey of the active session
// Set by the restart handler before launchRestart: a self-restart/update KEEPS each session's
// persisted queue so the replacement process restores it. A deliberate stopSession deletes it.
let _restartIntent = false;
// Ephemeral-turn hosts (scheduled-task spawn): sessions whose approval plumbing is
// currently borrowed by a standalone run. resolveApproval/cancelApproval/
// getPendingApprovals scan the UNION of _sessions and this set, so an ephemeral run's
// approvals stay resolvable even if the user closes the host workspace mid-run.
const _ephemeralHosts = new Set();
// AbortControllers of in-flight ephemeral turns, so stopSession() can abort them on
// shutdown (Electron stop/start, process exit) instead of leaking a hung child.
const _ephemeralAborts = new Set();

function _normalizeCwd(cwd) {
  if (typeof cwd !== 'string' || !cwd) return '';
  try { return _pathResolve(cwd); } catch { return String(cwd); }
}

// The PRIMARY session for a cwd: the active one when it lives in that cwd, else the
// deterministic boot session (its key is re-created on relaunch — the stable identity a
// plain launch/bound view should land on), else the most-recently-registered. A plain
// launch (non-forceNew) reuses this session rather than spawning a sibling.
// The deterministic-boot-first / newest-fallback scan shared by _primaryForCwd and
// resolveBoundPrimaryInstanceKey — the two MUST agree on the "which session is the cwd's
// stable primary" tie-break, so the loop body lives here once (a future weighting change
// then can't drift them apart). `_primaryForCwd` prepends an active-first head on top.
function _deterministicOrLatestForCwd(n) {
  let det = null; let latest = null;
  for (const s of _sessions.values()) {
    if (_normalizeCwd(s.cwd) !== n) continue;
    latest = s; // Map insertion order → last match is the newest
    if (!s.isFreshKey) det = s;
  }
  return det || latest;
}

function _primaryForCwd(cwd) {
  const n = _normalizeCwd(cwd);
  if (!n) return null;
  const active = _active();
  if (active && _normalizeCwd(active.cwd) === n) return active;
  return _deterministicOrLatestForCwd(n);
}

// Get-or-create the cwd's PRIMARY Session (deterministic key). Only creates when the
// cwd has no session at all — never spawns a sibling. Used by initSdkSession (plain
// launch). The record holds the launch config so a kept-alive background session can
// reconstruct with ITS OWN config.
function _getOrCreateSession(cwd) {
  const existing = _primaryForCwd(cwd);
  if (existing) return existing;
  const s = _createSession(cwd); // deterministic boot key
  _sessions.set(s.instanceKey, s);
  return s;
}

// The ACTIVE session (the one the composer talks to). May be null before any init.
function _active() { return _activeKey != null ? _sessions.get(_activeKey) : null; }

function _matchesProject(sess, project) {
  const rawBase = String(sess.cwd || '').replace(/\\/g, '/').split('/').filter(Boolean).pop();
  const sanitized = rawBase ? rawBase.replace(/[^a-zA-Z0-9_\-.]/g, '_') : null;
  return sanitized === project || rawBase === project;
}

// A project stamp matches a session when it names the session's exact normalized cwd
// (absolute-path form) or its sanitized/raw basename (the web client's usual form).
function _sessionMatchesProject(sess, project) {
  return _normalizeCwd(sess.cwd) === _normalizeCwd(project) || _matchesProject(sess, project);
}

// Resolve an anchor { instanceKey|cwd|project } to a Session WITHOUT switching active.
// `cwd` is an absolute path; `project` is the SANITIZED project name the web client sends
// (ChatView stamps `viewProject || projectName`). Multi-instance: instanceKey is the only
// unambiguous anchor.
// Ambiguity policy (2026-11): for an ACTION (a user message/Stop — better routed to the
// workspace's default session than dropped), a cwd/project matching 2+ same-cwd siblings
// resolves to that cwd's PRIMARY (`allowPrimaryFallback: true`); for a DESTRUCTIVE op
// (close/attach — never guess), it resolves to null. Returns null when nothing resolves.
function _sessionForAnchor(anchor, { allowPrimaryFallback = false } = {}) {
  if (!anchor || typeof anchor !== 'object') return null;
  const instanceKey = (typeof anchor.instanceKey === 'string' && anchor.instanceKey) || null;
  const cwd = (typeof anchor.cwd === 'string' && anchor.cwd) || null;
  const project = (typeof anchor.project === 'string' && anchor.project) || null;
  if (instanceKey) {
    const byInstance = _sessions.get(instanceKey) || null;
    // An exact instance that no longer exists must never fall back to a
    // same-basename sibling — that would execute the user's action in the
    // wrong workspace. The caller's unknown-anchor path drops + reports it.
    if (!byInstance) return null;
    // The web client stamps project and instance TOGETHER. A stale/mismatched pair
    // must not let instance priority execute/read in a project other than the one
    // the viewer named — resolve the pair to null instead (never fall through to
    // project-only resolution, which could pick an unrelated sibling).
    if (project && !_sessionMatchesProject(byInstance, project)) return null;
    return byInstance;
  }
  // Multi-match helper for an ACTION anchor (allowPrimaryFallback): exact sole match → it;
  // several matches IN THE SAME cwd → that cwd's primary (a same-cwd sibling set). Matches
  // spanning DIFFERENT cwds (two same-named dirs) are genuinely ambiguous — the anchor named
  // no directory, so never guess across workspaces → null. Destructive anchors never guess.
  const pick = (matches) => {
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      if (!allowPrimaryFallback) return null;
      const cwds = new Set(matches.map((s) => _normalizeCwd(s.cwd)));
      if (cwds.size !== 1) return null; // same project name across different directories — ambiguous
      const p = _primaryForCwd(matches[0].cwd);
      return (p && matches.includes(p)) ? p : matches[0];
    }
    return null;
  };
  if (cwd) {
    const n = _normalizeCwd(cwd);
    return pick([..._sessions.values()].filter((s) => _normalizeCwd(s.cwd) === n));
  }
  if (!project) return null;
  const matches = [..._sessions.values()].filter((s) => _sessionMatchesProject(s, project));
  return pick(matches);
}

// Test seams (house `__…ForTests` convention) — assert registry behavior without a real SDK query.
export function __listSessionsForTests() { return [..._sessions.keys()]; } // instanceKeys

/** Enumerate the SDK session registry for live workspace routing. Each entry:
 * { key, cwd, active, instanceKey, freshLaunch, isFreshKey }. Read-only. `key` IS the
 * instanceKey (multi-instance registry; matches the attach/close responses' key alias,
 * which resume.js consumes as `r.key === reattachedTo`). */
export function listSdkSessions() {
  return [..._sessions.values()].map((s) => ({ key: s.instanceKey, cwd: s.cwd, active: s.instanceKey === _activeKey, instanceKey: s.instanceKey, freshLaunch: s.freshLaunch === true, isFreshKey: s.isFreshKey === true, sessionId: s.getSessionId() }));
}

registerSdkSessionLister(listSdkSessions);

/** Resolve the owning workspace's project key for a session by instanceKey — read-only.
 *  Used by the session-scope proxy hot-switch to mirror the user's choice into the OWNING
 *  session's workspace active-profile.json (which may differ from the currently-bound
 *  workspace). Returns null when the instanceKey is unknown (closed/foreign session) so the
 *  caller can skip the best-effort persist. */
export function getSessionProjectKey(instanceKey) {
  const sess = typeof instanceKey === 'string' ? _sessions.get(instanceKey) : undefined;
  if (!sess) return null;
  return projectKeyForCwd(sess.cwd) || null;
}

/** Whether a session is registered for the given anchor (cwd/project/instanceKey).
 *  Used by the IM worker's isSessionAvailable so a dropped/closed session fails fast
 *  (noSession) instead of queuing into a 2-minute timeout (review-concurrency P1-2). */
export function hasSession(anchor) {
  if (!anchor) return _active() != null;
  return _sessionForAnchor(anchor, { allowPrimaryFallback: true }) != null;
}

/**
 * The BOUND cwd's primary session instanceKey (2026-11, WS attach-stamp coherence).
 * The single source of truth for the bound identity: resume.js's `/api/live-processes`
 * `currentInstanceKey` delegates here, and server.js's WS `_ccvViewInstance` coherence
 * (`_cohereAttachInstance`) resolves through it, so the header's `boundInstance` and the WS
 * stamp always agree on the same instance for the same cwd. Returns the deterministic boot
 * session (non-fresh key) — NOT the ACTIVE sibling (`_primaryForCwd` is active-first for
 * input-side routing; the bound identity must stay stable while a fresh sibling is active).
 * Falls back to the newest same-cwd row; null when the cwd has no live session. Read-only.
 */
export function resolveBoundPrimaryInstanceKey(boundCwd) {
  const n = _normalizeCwd(boundCwd);
  if (!n) return null;
  const primary = _deterministicOrLatestForCwd(n);
  return primary ? primary.instanceKey : null;
}

// The turn can legally wait on approval ceilings: perm/plan = 5min, AskUserQuestion =
// 24h ("GUI effectively has no timeout" is a product contract). A pending approval
// exempts the turn from probing entirely (the child is parked awaiting our response).
const INTERRUPT_GRACE_MS = 10 * 1000;
// Activity-probe tuning: how long a turn may produce NOTHING before we start pinging
// the child's control plane, how often we re-ping, and how many consecutive unanswered
// probes convict the child as wedged. A legal long turn (multi-hour tool, user away) is
// silent yet answers probes, so it is never convicted on silence alone. The probe must
// be a REAL control round-trip (getContextUsage — supportedCommands/initializationResult
// are cached init promises in the SDK and resolve even against a wedged event loop).
const ACTIVITY_PROBE_IDLE_MS = 10 * 60 * 1000;
const ACTIVITY_PROBE_INTERVAL_MS = 3 * 60 * 1000;
const ACTIVITY_PROBE_MAX_FAILURES = 2;
// HTTP statuses the CLI/ccv treat as retryable API errors (drives the manual [retry]
// affordance). error_status === null (a network error with no HTTP response) is also
// retryable; auth (401/403) and billing failures are not — retrying them is pointless.
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504, 529]);
// Synthetic continue instruction pushed by the manual [retry] affordance. Marked with a
// sentinel the web UI hides from the chat bubble (the model still reads the instruction).
// It does NOT resend the user's original message — that is already in the history.
const RETRY_CONTINUE_PROMPT =
  '[cc-viewer:retry] The previous response was interrupted by an API error. ' +
  'Continue the same task from where it stopped. Do not repeat completed work; ' +
  'finish the remaining steps and reply concisely.';
// How often to re-broadcast sdk-session-state while a turn is active (keeps the client's
// Stop button/spinner alive past its 30s stale sweep and re-seeds it after a view switch).
const STATE_HEARTBEAT_MS = 10 * 1000;
// Message-level activity coalescing: every non-boundary SDK message (assistant/user/
// tool_progress/system task_*/status/api_retry/compact) refreshes turn liveness, but
// rebroadcasting per message would flood the terminal WS on busy turns. Activity frames
// reuse the sdk-session-state shape (heartbeat+activity flags) so clients need no new
// handler, and are capped at one per ACTIVITY_MIN_INTERVAL_MS per turn.
const ACTIVITY_MIN_INTERVAL_MS = 1000;
// getContextUsage control requests have no SDK-side timeout — bound the wait so a live-but-
// unresponsive child can't wedge the in-flight gate forever.
const CTX_USAGE_TIMEOUT_MS = 10 * 1000;

// Cap the pending backlog so a stuck/busy resident query can't grow it unbounded
// (chat-queue.js MAX_ITEMS / im-bridge-core MAX_QUEUE parity). On overflow the item
// is NOT pushed and a `queue-rejected` frame goes out instead of `queue-state` — the
// frontend's `queueFull` toast (ChatView.jsx) is the user-visible signal.
const MAX_QUEUE_ITEMS = 50;

// Callbacks registered by cli.js (one wiring for the whole process; every session
// reuses the same callbacks — they broadcast to the shared terminal WS).
let _onTurnEnd = null; // SDK mode has no Stop hook (ensureHooks() skipped) — fire turnEnd directly when the SDK 'result' message arrives
let _onQueryError = null; // query-level failure → (message: string, meta: {cwd, sessionId, instanceKey}) => void; cli.js forwards it as a scoped sdk-error WS frame (dialogue row + toast)
let _broadcastWs = null;
let _runWaterfallHook = null;
// Authoritative per-turn loop boundaries (voice/plugin/SSE agent_loop_*). Unlike the
// debounced turn_end, these fire exactly once per accepted turn at push time (start) and
// at the turn's real settlement (end) — see _emitAgentLoopStart/_emitAgentLoopEnd.
let _onAgentLoopStart = null;
let _onAgentLoopEnd = null;
// Durable process-level wiring registered ONCE by cli.js. Unlike the mutable callbacks
// above (which stopSession clears), this survives a workspace stop→relaunch so a launch
// route that omits the callbacks still restores them (see _adoptProcessWiring). Tests
// never register it, so stopSession's "clear the wiring" contract for tests is unchanged.
let _processWiring = null;
export function setSdkProcessWiring(w) {
  _processWiring = (w == null) ? null : {
    onTurnEnd: w.onTurnEnd || null,
    onQueryError: w.onQueryError || null,
    broadcastWs: w.broadcastWs || null,
    runWaterfallHook: w.runWaterfallHook || null,
    onAgentLoopStart: w.onAgentLoopStart || null,
    onAgentLoopEnd: w.onAgentLoopEnd || null,
  };
}
/** Mark that the upcoming stopSession() is part of a self-restart/update — keep each session's
 *  persisted queue so the replacement process can restore it. Called by cli.js's restart handler
 *  before launchRestart. */
export function markRestartIntent() { _restartIntent = true; }

/** Undo markRestartIntent when launchRestart itself failed (no replacement is coming) — otherwise
 *  a later deliberate stop would wrongly keep the file and resurrect abandoned prompts. */
export function clearRestartIntent() { _restartIntent = false; }

function _adoptProcessWiring() {
  if (!_processWiring) return;
  if (!_onTurnEnd) _onTurnEnd = _processWiring.onTurnEnd;
  if (!_onQueryError) _onQueryError = _processWiring.onQueryError;
  if (!_broadcastWs) _broadcastWs = _processWiring.broadcastWs;
  if (!_runWaterfallHook) _runWaterfallHook = _processWiring.runWaterfallHook;
  if (!_onAgentLoopStart) _onAgentLoopStart = _processWiring.onAgentLoopStart;
  if (!_onAgentLoopEnd) _onAgentLoopEnd = _processWiring.onAgentLoopEnd;
}

// Process-level SDK LAUNCH-CONFIG template (2026-10-12). cli.js registers it once at boot
// (the env carries the loopback-proxy URL + the per-cwd header is added per session). The
// workspace-launch route uses it to register a session for a NEW cwd — without it the new
// session would inherit process.env (no ANTHROPIC_BASE_URL → bypass the ccv proxy → no
// transcript, no per-cwd routing, model/permission/executable lost). launchResume is
// excluded (it is a startup-only intent for the boot cwd, not for later workspaces).
let _launchConfigTemplate = null;
export function setSdkLaunchConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return;
  _launchConfigTemplate = {
    permissionMode: cfg.permissionMode || 'default',
    env: cfg.env || null,
    settings: cfg.settings || null,
    model: cfg.model || null,
    userArgs: Array.isArray(cfg.userArgs) ? cfg.userArgs : [],
    claudeExecutable: cfg.claudeExecutable || null,
  };
}
export function getSdkLaunchConfig() { return _launchConfigTemplate; }

function _makeQueueItem(text) {
  return {
    id: 'q_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8),
    text,
    ts: Date.now(),
  };
}

/**
 * Never-ending push queue used as the resident query's streaming input.
 * HARD INVARIANT: with canUseTool mounted, the SDK ends the child's stdin (killing
 * the session) when this iterable completes — close() is reserved for teardown, and
 * push() after close must silently drop (never throw: a throw would propagate into
 * the SDK's streamInput catch and abort the whole query).
 */
function _makePushQueue() {
  const items = [];
  let waiter = null;
  let closed = false;
  const q = {
    push(item) {
      if (closed) return; // teardown race — drop, never throw (see header comment)
      if (waiter) { const w = waiter; waiter = null; w({ value: item, done: false }); }
      else items.push(item);
    },
    close() {
      if (closed) return;
      closed = true;
      items.length = 0; // a dying generation must not leak its items into the next one
      if (waiter) { const w = waiter; waiter = null; w({ value: undefined, done: true }); }
    },
    isClosed() { return closed; },
    next() {
      if (items.length) return Promise.resolve({ value: items.shift(), done: false });
      // A closed queue keeps resolving done on EVERY call — the SDK's consumer stops
      // iterating after the first done, and a stale waiter must never capture a
      // future generation's message.
      if (closed) return Promise.resolve({ value: undefined, done: true });
      return new Promise((resolve) => { waiter = resolve; });
    },
    async return() { q.close(); return { value: undefined, done: true }; },
    [Symbol.asyncIterator]() { return this; },
  };
  return q;
}

function _userMessage(text) {
  return {
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] },
    parent_tool_use_id: null,
  };
}

// Bare "/clear" is the CLI's context-reset command; arguments/case variants are not the
// reset command. Trim only surrounding whitespace (composer newlines/padding).
function _isBareClearCommand(text) {
  return typeof text === 'string' && text.trim() === '/clear';
}

function _isCompactionOverride(text) {
  return _isBareClearCommand(text) || (typeof text === 'string' && /^\s*\/compact(?:\s|$)/.test(text));
}

/**
 * Normalize an SDK `task_*` system message into the camelCase relay payload
 * broadcast as `{ type: 'sdk-task', ... }`. Lossless pass-through (snake→camel
 * only) — no status mapping, no server-side merge: `task_updated.patch` stays a
 * delta for the client to apply, and `skip_transcript` is forwarded as
 * `skipTranscript` so the UI stage can decide whether to hide ambient tasks.
 *
 * Two constraints the UI stage MUST respect:
 *  - TWO status vocabularies share the wire: `task_notification.status` is
 *    `completed|failed|stopped`, while `task_updated.patch.status` is
 *    `pending|running|completed|failed|killed` — adjacent but disjoint domains.
 *    A client that naively merges `{...task, ...frame}` then `{...frame.patch}`
 *    will mis-render; discriminate by `subtype` before reading `status`.
 *  - The live relay is delta-only, but every frame is ALSO folded into a bounded
 *    per-session table (taskId → latest folded state, cap 64, reset on session
 *    boundaries) and replayed as an authoritative `sdk-task-snapshot` on WS
 *    reconnect — a frame missed during a gap is recoverable, and an empty table
 *    replays as `tasks: []` so the client reconciles to "no tasks".
 *
 * Note: the 4 subtypes relayed here are the PUBLIC contract (sdk.d.ts SDKMessage
 * union). The SDK additionally emits @internal `task_summary` / `post_turn_summary`
 * system subtypes which are deliberately NOT relayed this round — pending real-device
 * observation (smoke item ⑧) of whether they carry signal worth a sniff-relay.
 */
function _normalizeSdkTask(msg) {
  const out = {
    subtype: msg.subtype,
    sessionId: msg.session_id || null,
    taskId: msg.task_id != null ? String(msg.task_id) : null,
  };
  if (msg.tool_use_id != null) out.toolUseId = msg.tool_use_id;
  if (msg.description != null) out.description = msg.description;
  if (msg.summary != null) out.summary = msg.summary;
  if (msg.status != null) out.status = msg.status;
  if (msg.task_type != null) out.taskType = msg.task_type;
  if (msg.workflow_name != null) out.workflowName = msg.workflow_name;
  if (msg.last_tool_name != null) out.lastToolName = msg.last_tool_name;
  if (msg.output_file != null) out.outputFile = msg.output_file;
  if (msg.prompt != null) out.prompt = msg.prompt;
  if (msg.skip_transcript != null) out.skipTranscript = msg.skip_transcript === true;
  if (msg.usage && typeof msg.usage === 'object') {
    out.usage = {
      totalTokens: msg.usage.total_tokens ?? null,
      toolUses: msg.usage.tool_uses ?? null,
      durationMs: msg.usage.duration_ms ?? null,
    };
  }
  // task_updated: patch is a merge delta (wire-safe subset of TaskState). Forward
  // verbatim-in-shape (camelCased) so the client merges into its own task map.
  // An all-empty patch ({}) is a harmless no-op frame — skip it to spare a broadcast.
  if (msg.patch && typeof msg.patch === 'object') {
    const p = msg.patch;
    const patch = {};
    if (p.status != null) patch.status = p.status;
    if (p.description != null) patch.description = p.description;
    if (p.end_time != null) patch.endTime = p.end_time;
    if (p.total_paused_ms != null) patch.totalPausedMs = p.total_paused_ms;
    if (p.error != null) patch.error = p.error;
    if (p.is_backgrounded != null) patch.isBackgrounded = p.is_backgrounded;
    if (Object.keys(patch).length > 0) out.patch = patch;
  }
  return out;
}

/**
 * Fold one normalized sdk-task frame into a server-side table entry (the latest
 * known state per taskId). task_started seeds; task_progress/updated merge fields
 * (patch.status is authoritative for updated); task_notification marks terminal.
 * Kept deliberately small — the full prompt is retained only as a bounded snippet,
 * shared via @ccv/core's AGENT_PROMPT_SNIPPET_LEN so the client tracker truncates
 * identically.
 */
const _SDK_TASK_TERMINAL = new Set(['completed', 'failed', 'stopped', 'killed']);
function _foldSdkTask(prev, frame) {
  const next = { ...(prev || {}), taskId: frame.taskId };
  // A task_started re-fire opens a NEW run for this taskId (the client tracker
  // does the same — sdkTaskTracker.js resets status to in_progress on re-fire,
  // "a task id may be reused after session reset or completion"). Reset the
  // run-scoped fields so a previous incarnation's terminal state does not leak
  // into the new run: a status-only task_notification/summary/usage/endTime
  // from the old run must not survive, and the new run starts in 'running'.
  // Without this, merge semantics (post fold-bug fix) would let `completed`
  // stick across the re-fire, and the next reconnect replay would clobber the
  // client's correct in_progress row back to the stale terminal one.
  if (frame.subtype === 'task_started') {
    delete next.status;
    delete next.summary;
    delete next.usage;
    delete next.endTime;
  }
  if (frame.sessionId != null) next.sessionId = frame.sessionId;
  if (frame.toolUseId != null) next.toolUseId = frame.toolUseId;
  if (frame.taskType != null) next.taskType = frame.taskType;
  if (frame.description != null) next.description = frame.description;
  if (frame.patch && frame.patch.description != null) next.description = frame.patch.description; // task_updated delta
  if (frame.summary != null) next.summary = frame.summary;
  if (frame.prompt != null) next.promptSnippet = String(frame.prompt).slice(0, AGENT_PROMPT_SNIPPET_LEN);
  // Retained so getSdkTaskSnapshot can hide ambient tasks from the replay while the
  // entry still participates in session-boundary detection (a skipTranscript first
  // frame may be the only task frame carrying the new sessionId).
  if (frame.skipTranscript != null) next.skipTranscript = frame.skipTranscript === true;
  if (frame.workflowName != null) next.workflowName = frame.workflowName;
  if (frame.lastToolName != null) next.lastToolName = frame.lastToolName;
  if (frame.usage != null) next.usage = frame.usage;
  // Status: notification carries the terminal word; updated carries it in patch.
  if (frame.subtype === 'task_notification' && frame.status != null) next.status = frame.status;
  else if (frame.patch && frame.patch.status != null) next.status = frame.patch.status;
  else if (frame.status != null) next.status = frame.status;
  else if (!next.status) next.status = frame.subtype === 'task_started' ? 'running' : 'pending';
  next.terminal = _SDK_TASK_TERMINAL.has(next.status);
  next.updatedAt = Date.now();
  return next;
}

// ── Per-session factory ──────────────────────────────────────────────────────
// ONE closure = ONE workspace's resident SDK session. Every variable the current
// (single-session) module held in module-level `let` lives here EXCEPT the ones
// that are process-global by contract (see file header). Arrays stay closure
// `let` (rebinding, not a frozen property) so assignment paths like
// `_messageQueue = []` keep working.
function _createSession(cwd, { freshKey = false } = {}) {
  // instanceKey identity: deterministic `ccv-sha256(normalizedCwd)` for the cwd's primary
  // (boot) session so a close/restart re-registers the same identity (pre-existing dirs
  // stay resolvable); a forceNew "New Workspace (Session)" generation and an isolated
  // ephemeral host get a FRESH random key (freshKey) so their dirs/frames are
  // distinguishable from the resident sibling's — the same identity separation PTY gets
  // from _mintInstanceKey.
  const instanceKey = freshKey
    ? `ccv-${randomBytes(16).toString('hex')}`
    : `ccv-${createHash('sha256').update(_normalizeCwd(cwd)).digest('hex').slice(0, 32)}`;
  // Whether this generation's instanceKey is a random per-generation key (forceNew) rather
  // than the deterministic cwd-derived one. The deterministic key is RE-CREATED whenever the
  // registry slot is rebuilt (close + normal relaunch), so it must NEVER be writer-retired —
  // retiring it would permanently gate the legitimate recreated session. Only random fresh
  // keys (never reused) are safe to retire.
  const _isFreshKey = freshKey === true;
  // Launch config (per-session identity; adopted on lazy reconstruction)
  let _cwd = cwd;
  let _permissionMode = 'default';
  let _childEnv = null;      // env handed to the SDK child (proxy injection etc.)
  let _settings = null;      // merged Settings object for options.settings
  let _launchModel = null;   // --model lifted from user args (options.model)
  let _launchResume = null;  // startup continuation intent { continue, resumeId, forkSession } — first query only
  let _userArgs = [];        // remaining user args → options.extraArgs passthrough
  let _claudeExecutable = null; // pathToClaudeCodeExecutable — resolved with the same priority as PTY mode (configured → codefuse → native → PATH → npm) so SDK sessions don't fall back to a PATH claude that host security policy may kill on headless spawn
  let _insideLogDir = false; // caller asserts the cwd is the IM worker dir under LOG_DIR (cli.js passes true) → skip model-prompt matching so the IM persona wins
  // Resident-query state. `_activeQuery` (the Query handle) and `_queryBusy` (a turn in
  // flight) are deliberately decoupled: an idle resident query is alive but not busy.
  let _activeQuery = null;
  let _inputQueue = null;   // push-queue AsyncIterable handed to query() as the prompt
  let _queryBusy = false;   // a turn is in flight (including ensure + interrupt unwind)
  let _switching = false;   // teardown window of switchToSession — rejects new turns/switches
  let _pendingTurns = [];   // FIFO [{ resolve, interrupted, settled }] — one per pushed message
  let _turnInFlight = false; // sticky "a pushed turn has not produced its result" flag —
                             // interruptTurn keys off this, NOT _pendingTurns.length (the
                             // grace/watchdog force-settle paths drain the FIFO while the
                             // CLI-side turn may still be running; without the sticky flag a
                             // second Stop would silently no-op).
  let _settleGraceTimer = null; // backstop after interrupt: force-settle if no result arrives
  let _lostResultTimer = null;  // lost-result backstop handle (cleared on turn settle/teardown)
  // Generation guard for late results (replaces the old _lateResultTombstones counter).
  // Result frames carry no turn id, so a force-settled turn's late result is
  // indistinguishable from the NEXT turn's result on arrival order alone. The counter
  // solved this by counting "results still owed", but it only reset on teardown/reset —
  // so when the owed result NEVER arrived (the lost-result case), the count outlived its
  // turn and swallowed the NEXT turn's result (no shift, no turn_end → that turn then
  // force-settled as turn-stuck too). The guard instead binds the debt to the force-settled
  // turn's epoch: a result is discarded only while it provably belongs to the dead
  // generation. Once a NEWER turn is in flight, its own result pairs normally — the stale
  // debt is dropped (the old result may never come, and must not tax the live turn).
  let _turnEpoch = 0;        // advanced per _beginTurn; rec.epoch snapshots it
  let _lateResultEpoch = 0;  // epoch of the force-settled turn awaiting a late result (0 = none)
  let _consecutiveDeaths = 0;   // backstop against respawn storms in a broken environment
  // Activity probe (replaces the old fixed 25min silence watchdog): re-armed on every
  // incoming SDK message. When a turn stays silent past ACTIVITY_PROBE_IDLE_MS it pings
  // the CLI's control plane (getContextUsage — a REAL round-trip; the init-cached
  // supportedCommands/initializationResult would resolve even against a wedged child).
  // Only consecutive unanswered probes mean the child is genuinely wedged (a legal
  // multi-hour tool turn keeps its event loop responsive and answers). This never kills
  // a long turn for being merely quiet.
  let _activityProbe = null;
  let _probeFailures = 0;
  let _probeEpoch = 0; // bumped on any message/interrupt → invalidates an in-flight probe
  // Monotonic inbound-message counter, bumped ONCE per received SDK message (not by
  // watchdog arms/clears like _probeEpoch). The lost-result backstop snapshots it at
  // arm time: any message arriving afterwards proves the head turn is producing work,
  // so a mis-armed conviction (uncorrelatable-idle hazard) disarms instead of firing.
  let _inboundMsgSeq = 0;
  // Suspect generation: set when an interrupt grace expires with no result (the CLI never
  // answered our Stop) or a probe convicts the child. The wedged query is torn down LAZILY
  // — on the next push rather than at conviction time — so we never SIGTERM a child that
  // may just be slow, and the rebuild resumes _sessionId for continuity.
  let _suspectGeneration = false;
  let _lastFailedTurn = null; // { turnId, retryable, apiStatus, attempt, maxRetries, code, ts } — drives the manual [retry] affordance
  let _sessionId = null;
  // forceNew (2026-11): true while this is a freshly forceNew'd generation that has not yet
  // written its own main-turn session. events.js reads it (via the listSdkSessions projection)
  // to suppress the same-cwd cold-load fallback so the new conversation starts EMPTY. Cleared
  // when the writer binds this generation's first session (see setOnSessionResolved wiring in
  // server.js → clearSdkFreshLaunch) and on switchToSession. NOT cleared by _resetFullState —
  // a re-init/self-heal of a still-fresh generation must keep suppressing the OLD twin's history.
  let _freshLaunch = false;
  let _initAnnouncedSid = ''; // sessionId whose slash-command surface was already announced (reset on full reset)
  let _lastInitSnapshot = null; // last sdk-init payload for WS reconnect replay
  // Last sdk-skills frame (supportedCommands() result) for WS reconnect replay, and the
  // resident query it was loaded from (dedupes the once-per-query-generation fetch).
  let _lastSkillsSnapshot = null;
  let _skillsLoadedQuery = null;
  // init 帧的 skills 白名单（name / plugin:skill / :suffix 形式），用于把 supportedCommands()
  // 的全量命令面收敛为纯 skill 面；null = 该 init 帧未提供（不做过滤，保守放行）。
  let _initSkills = null;
  // Last announced session state ('idle' | 'running' | 'requires_action' | null) — the
  // turn-level busy truth for the conversation spinner. Sources, most authoritative
  // first: CLI-emitted session_state_changed (gated behind CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS,
  // injected by cli.js) > push-running / result-idle fallbacks below. Retained for WS
  // reconnect replay like _lastInitSnapshot; reset alongside it on switch/reset.
  let _lastSessionState = null;
  let _stateHeartbeat = null;   // setInterval re-broadcasting sdk-session-state while a turn is active
  // Message-activity coalescer state (see ACTIVITY_MIN_INTERVAL_MS): pending throttled
  // activity frame plus the wall-clock turn stamp used as the wire-level turnStartedAt.
  let _lastActivityAt = 0;
  let _activityPending = null;  // { kind, rec }
  let _activityTimer = null;
  let _lastTurnStartedAt = 0;   // wire turnStartedAt for frames emitted with no head turn (idle settles)
  let _lastContextUsage = null;   // last sdk-context-usage frame for WS reconnect replay
  let _ctxUsageFetching = false;  // one getContextUsage control request in flight
  let _ctxUsageQueued = false;    // a turn-end/compact arrived while in flight → rerun once (coalesce)
  // Generation counter for the in-flight gate AND stale-refresh suppression:
  // _clearContextUsage bumps it so (a) a stale request's .finally can't clear the flag of a
  // NEWER in-flight request started after a clear/switch (the flag is only reset by the
  // generation that set it) and (b) a request that resolves after a clear cannot retain or
  // broadcast its pre-clear snapshot.
  let _ctxUsageSeq = 0;
  let _ctxUsageClearEpoch = 0;
  let _ctxUsageClearPending = false;
  let _ctxUsageStartSeq = 0;
  // Last sdk-mcp-status frame for WS reconnect replay. mcpServerStatus() is on-demand only
  // (HTTP pull + reconnect replay + clear-on-switch) — unlike context usage it is NOT
  // turn-correlated, so it gets no turn-end/compact trigger and none of the in-flight gate
  // (fetching/queued/seq) machinery above. It reuses the same CTX_USAGE_TIMEOUT_MS bound.
  let _lastMcpStatus = null;
  // Bounded server-side sdk-task table (review: stale active-agents strip). Until now
  // the relay was stateless — a frame missed during a WS gap was unrecoverable, so a
  // late/refreshed client never learned an in-flight agent, and a client whose
  // terminal frame was lost kept the agent "active" forever. This bounded map (one
  // entry per taskId, per sessionId) lets a reconnecting client reconcile to the
  // server's authoritative view. Cleared on session boundaries like _lastInitSnapshot.
  let _sdkTaskTable = new Map(); // taskId -> normalized sdk-task frame (latest)
  let _sdkTaskTableSessionId = null; // sessionId the table belongs to
  const _SDK_TASK_TABLE_CAP = 64; // bounded: oldest evicted beyond this
  // Pending canUseTool promises: id → { kind, resolve, replay, startedAt, timeoutMs }
  // replay is the exact broadcast payload that announced this approval — retained so a
  // fresh WS connection can re-announce it (server.js connection replay), otherwise a
  // reconnect mid-approval orphans the modal and the wait silently times out to deny.
  const _pendingApprovals = new Map();
  // Message queue for messages sent while a query is running. Items are { id, text, ts } —
  // the id lets web clients act on individual queued bubbles (send-now / remove) and the
  // queue-state WS broadcast keeps every client in sync (server is the source of truth).
  let _autoCompact = null;
  let _messageQueue = [];
  // Restart survivors recovered from disk, parked OUTSIDE `_messageQueue` so they are NEVER
  // auto-drained by _maybeDrain / the death-requeue path into a (possibly brand-new) session.
  // Merged read-only into the snapshot with `restored: true`; the user explicitly sends/removes.
  let _restored = [];
  let _restoredHydrated = false; // hydrate-once guard (per session per process)
  // Single in-transit slot between the queued FIFO and an ACCEPTED turn. An item is moved
  // here before the interrupt (busy send-now) or before the drain start, so it is no longer
  // actionable but stays visible in the snapshot as status: 'dispatching' (disabled bubble)
  // until _startTurn commits it with a successful inputQueue.push. A pre-push failure puts
  // it back at the queue head; a pushed message is never requeued, even if its turn fails.
  let _dispatching = null;
  let _dispatchingStarting = false; // _startTurn is running for _dispatching (pre-push)
  let _dispatchAttempts = 0;
  // Stop semantics (product decision): Stop parks the queue instead of dropping it —
  // interruptTurn sets this flag so sendUserMessage's drain loop exits without running the
  // parked items; cleared when a fresh user message / send-now starts a new turn.
  let _suppressDrain = false;

    // Wrap the process-global _broadcastWs so EVERY frame this session emits carries
    // its routing identity (cwd + sessionId + instanceKey): with concurrent sessions on
    // one WS, the frontend/server filter frames by workspace+instance — without it every
    // workspace's (or same-basename twin's) clients would see every other workspace's
    // spinner/queue/modal frames.
  function _broadcast(payload) {
    if (!_broadcastWs) return;
    try {
      _broadcastWs({ cwd: _cwd, sessionId: _sessionId || null, instanceKey, ...payload });
    } catch (err) { reportSwallowed('sdk-manager.broadcast', err); }
  }

    /** Adopt launch config (initSdkSession writes it here). */
  function _init({ permissionMode, env, settings, model, launchResume, userArgs, claudeExecutable, unattended, insideLogDir }) {
    _permissionMode = permissionMode || 'default';
    _childEnv = env || null;
    _settings = settings || null;
    _launchModel = model || null;
    _launchResume = launchResume || null;
    _userArgs = Array.isArray(userArgs) ? userArgs : [];
    _claudeExecutable = claudeExecutable || null;
    _insideLogDir = insideLogDir === true;
    // Re-init (tests / hot reload) must not leave a zombie resident generation alive.
    _teardownResident();
    _resetFullState();
  }

  // ── Turn records (FIFO pairing of pushed messages ↔ result messages) ──
  // Every pushed user message eventually yields exactly one result from the CLI
  // (an interrupted turn still synthesizes an error_during_execution result). All
  // settle paths (result / grace force-settle / teardown settleAll) go through
  // _settleTurn, which is idempotent via rec.settled.
  let _turnSeq = 0;
  function _beginTurn() {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    const rec = {
      id: 'turn_' + (++_turnSeq).toString(36) + '_' + Math.random().toString(36).slice(2, 8),
      resolve, interrupted: false, settled: false,
      epoch: ++_turnEpoch, // generation this turn belongs to — the late-result guard keys off it
      startedAt: Date.now(), // wall-clock turn stamp — the wire-level turnStartedAt (restart-safe, unlike the counter epoch)
      loopStarted: false, loopEnded: false, // idempotence for the agent_loop boundary callbacks
      apiRetry: { count: 0, attempt: 0, maxRetries: 0, lastStatus: null, lastError: null },
    };
    _pendingTurns.push(rec);
    _lastTurnStartedAt = rec.startedAt;
    return { rec, promise };
  }

  function _settleTurn(rec) {
    if (!rec || rec.settled) return;
    rec.settled = true;
    _clearGraceTimer();
    rec.resolve();
  }

  function _settleAllTurns() {
    _finishAutoCompact('session-ended');
    for (const rec of _pendingTurns) _settleTurn(rec);
    _pendingTurns = [];
    _queryBusy = false;
    _turnInFlight = false;
    _clearTurnWatchdog();
    _clearLostResultBackstop();
  }

  function _clearGraceTimer() {
    if (_settleGraceTimer) { clearTimeout(_settleGraceTimer); _settleGraceTimer = null; }
  }

  /** Activity probe (replaces the old fixed 25min silence watchdog). Re-armed on every
   * incoming SDK message, so it only fires after ACTIVITY_PROBE_IDLE_MS of total silence.
   * Instead of force-killing the turn for being quiet (which would murder a legal
   * multi-hour tool run), it pings the CLI's control plane: a live child answers, a wedged
   * one does not. Only ACTIVITY_PROBE_MAX_FAILURES consecutive unanswered probes convict
   * the child and trigger recovery. Pending approvals also prove liveness (the child is
   * parked awaiting our control response), so probes are not even sent then.
   *
   * `_probeFailures` deliberately survives re-arms: _clearTurnWatchdog only cancels the
   * pending timer, and the counter is reset by a successful/answered probe (or a full
   * teardown/reset) — otherwise conviction at MAX_FAILURES would be unreachable. */
  function _armTurnWatchdog() {
    // NOTE: cancel + bump the epoch FIRST (any arm is triggered by observed activity
    // and must invalidate an in-flight probe), then decide whether a timer is needed.
    _clearTurnWatchdog();
    if (_pendingTurns.length === 0) return;
    if (_pendingApprovals.size > 0) {
      // Approval pending = the child is parked awaiting our control response, which
      // itself proves liveness — do not even probe. No timer is armed here; probing
      // resumes via _rearmWatchdogAfterApprovalSettled when the last approval settles.
      return;
    }
    _activityProbe = setTimeout(() => {
      _activityProbe = null;
      if (_pendingTurns.length === 0) return;
      if (_pendingApprovals.size > 0) { _armTurnWatchdog(); return; } // approval parked mid-wait — stand down
      _runActivityProbe();
    }, _probeFailures === 0 ? ACTIVITY_PROBE_IDLE_MS : ACTIVITY_PROBE_INTERVAL_MS);
    if (_activityProbe.unref) _activityProbe.unref();
  }

  /** Re-arm the activity probe after the LAST pending approval settles (answered,
   * cancelled, or timed out). _armTurnWatchdog deliberately arms NO timer while an
   * approval is parked (the park itself proves liveness), so without this hook a
   * child that wedges AFTER the approval clears would never be probed again — the
   * watchdog would be permanently disarmed for the rest of the turn. Only re-arm
   * when the approval map just emptied; a still-pending sibling approval keeps the
   * park (and its liveness guarantee) intact. */
  function _rearmWatchdogAfterApprovalSettled() {
    if (_pendingTurns.length === 0) return;
    if (_pendingApprovals.size > 0) return;
    _armTurnWatchdog();
  }

  function _clearTurnWatchdog() {
    if (_activityProbe) { clearTimeout(_activityProbe); _activityProbe = null; }
    // Any arm/clear is triggered by observed activity (a message re-arms on every frame,
    // a settle clears) — invalidate an in-flight probe and reset consecutive-failure
    // counting so a slow probe on the PREVIOUS quiet stretch cannot convict a live turn.
    _probeEpoch++;
    if (_pendingTurns.length === 0) _probeFailures = 0;
  }

  /** Ping the child's control plane once with a REAL control round-trip (getContextUsage;
   * supportedCommands/initializationResult resolve from the cached init promise and prove
   * nothing). An answer — resolve OR reject — means the event loop is responsive: reset
   * the failure count and keep waiting silently. No answer within the timeout counts one
   * failure; ACTIVITY_PROBE_MAX_FAILURES consecutive failures convict the child as wedged.
   * Both outcomes re-check the generation + FIFO: a probe started on query A must never
   * convict generation B, and a turn that completed mid-probe must not be "recovered".
   * A probe that never resolves leaks one in-flight control request per conviction —
   * bounded, and the pending reject on teardown (Query.cleanup) is swallowed by `done`. */
  function _runActivityProbe() {
    const q = _activeQuery;
    if (!q || typeof q.getContextUsage !== 'function') { _armTurnWatchdog(); return; }
    // Bind the verdict to the TURN probed AND the probe epoch: any message/interrupt
    // observed since this probe started proves the child is alive, so its timeout must be
    // discarded rather than charged. (a new turn as head also invalidates the verdict.)
    const probeRec = _pendingTurns[0] || null;
    const epoch = _probeEpoch;
    let timer = null;
    let done = false;
    // NOTE: own .then/.catch handlers instead of Promise.race — under node:test mocked
    // timers a Promise.race([neverSettlingPromise, mockedTimerPromise]) never runs its
    // reactions (race subscribes to the pending promise first; the mocked timer's later
    // settle does not flush the race's capability). Plain handlers are immune.
    timer = setTimeout(() => {
      if (done) return;
      done = true;
      timer = null;
      finish('timeout');
    }, CTX_USAGE_TIMEOUT_MS);
    if (timer.unref) timer.unref();
    let probeCall;
    try { probeCall = q.getContextUsage(); }
    catch { finish('answered'); return; } // a sync throw still proves the event loop runs
    if (!probeCall || typeof probeCall.then !== 'function') { finish('answered'); return; } // non-Promise impl = responsive
    probeCall.then(
      () => { if (done) return; done = true; if (timer) { clearTimeout(timer); timer = null; } finish('answered'); },
      () => { if (done) return; done = true; if (timer) { clearTimeout(timer); timer = null; } finish('answered'); },
    );
    function finish(outcome) {
      // Stale generation / settled-or-switched turn / activity since the probe started /
      // a user interrupt / a parked approval: the probe's verdict no longer applies.
      if (_activeQuery !== q || _pendingTurns.length === 0 || _pendingTurns[0] !== probeRec) return;
      if (epoch !== _probeEpoch) return; // activity observed mid-probe — the child is alive
      if (probeRec && probeRec.interrupted) return;
      if (_pendingApprovals.size > 0) return;
      if (outcome === 'timeout') {
        _probeFailures += 1;
        if (_probeFailures < ACTIVITY_PROBE_MAX_FAILURES) { _armTurnWatchdog(); return; }
        console.warn('[sdk-manager] turn unresponsive to control probes — recovering the wedged query');
        _recoverFromStuckTurn(_pendingTurns[0] || null);
        return;
      }
      // resolve OR reject both prove the control plane (event loop) is responsive.
      _probeFailures = 0;
      _armTurnWatchdog(); // still no turn output — schedule the next idle probe
    }
  }

  /** Recover from a genuinely wedged query (proven by control probes, or an interrupt the
   * CLI never answered). Settles turn promises, announces idle, records a retryable failure
   * so the UI can offer a manual [retry], and marks the generation suspect. The teardown
   * itself is LAZY — deferred to the next push (_startTurn consults _suspectGeneration) —
   * so we never SIGTERM a merely-slow child mid-side-effect; the rebuild resumes
   * _sessionId for continuity. */
  function _recoverFromStuckTurn(stalledRec) {
    _suspectGeneration = true;
    // Cancel any parked approvals: they belong to the (now suspect) generation's canUseTool,
    // and leaving them would replay a ghost modal on attach AND suppress probing on the
    // rebuilt generation (size > 0 = "alive"). They time out / deny as their own path.
    _cancelAllApprovals();
    // Mark the result that a merely-slow child may still emit before the lazy teardown —
    // otherwise it would fire a spurious turn_end for an already-failed turn. Bound to the
    // head turn's epoch so it cannot tax a later turn if the result never arrives.
    if (_pendingTurns[0]) _lateResultEpoch = _pendingTurns[0].epoch;
    const stuckRecs = [..._pendingTurns];
    _settleAllTurns();
    for (const r of stuckRecs) _emitAgentLoopEnd(r, 'turn-stuck');
    _announceSessionState('idle', stalledRec || null);
    _clearActivity();
    // Retry is only possible if a session id was captured to resume — a first turn that
    // wedges before any init frame has nothing to continue, so don't offer [retry].
    const retryable = !stalledRec?.dispatchItem?.internal && !!(_sessionId || _launchResume);
    _lastFailedTurn = {
      turnId: stalledRec?.id || null, retryable, apiStatus: null,
      attempt: stalledRec?.apiRetry?.attempt || 0, maxRetries: stalledRec?.apiRetry?.maxRetries || 0,
      code: 'turn-stuck', ts: Date.now(),
    };
    _notifyQueryError(new Error('The turn became unresponsive; the SDK session will restart on the next message.'), {
      code: 'turn-stuck', retryable, turnId: stalledRec?.id || null,
    });
    _maybeDrain(); // a queued backlog must not stall behind the recovered turn
  }

  /**
   * Send a user message. Lazily constructs the resident query on the first message
   * (a startup-continuation launchResume applies to that first construction only).
   * Queues the message if a turn is already in flight (ccv's queue remains the single
   * source of truth — only one message is pushed to the SDK per turn boundary, so the
   * CLI's own command queue stays empty and Stop keeps its "park the bubbles" semantics).
   *
   * Never rejects for turn/session failures (those surface via onQueryError toasts);
   * the only throw is the synchronous "SDK not available" guard cli.js relies on.
   */
  async function _sendUserMessage(text) {
    if (!_query) throw new Error('Agent SDK not available');

    // If a turn is already running, queue this message and return
    if (_queryBusy || _autoCompact) {
      const clean = String(text == null ? '' : text);
      // Cap length at the persistence limit so a queued prompt is never silently truncated on restore.
      if (clean.length > queueStore.MAX_PERSIST_TEXT_LEN) {
        console.warn('[sdk-manager] message over persistence length cap, rejecting');
        try { if (_broadcastWs) _broadcastWs({ type: 'queue-rejected', reason: 'full', cwd: _cwd, project: projectKeyForCwd(_cwd) || undefined, sessionId: _sessionId || null, instanceKey }); }
        catch (err) { reportSwallowed('sdk-manager.reject-broadcast', err); }
        return;
      }
      if (_liveQueueLength() >= MAX_QUEUE_ITEMS) {
        // Negative ack: the frontend cleared the composer optimistically — never fail
        // silently. Only the reject frame goes out (no queue-state — nothing changed).
        console.warn('[sdk-manager] queue full, rejecting message');
        try { if (_broadcastWs) _broadcastWs({ type: 'queue-rejected', reason: 'full', cwd: _cwd, project: projectKeyForCwd(_cwd) || undefined, sessionId: _sessionId || null, instanceKey }); }
        catch (err) { reportSwallowed('sdk-manager.reject-broadcast', err); }
        return;
      }
      _messageQueue.push(_makeQueueItem(text));
      // An accepted override may arrive behind an already queued continuation.
      // Rejecting a full queue must not cancel the current work.
      if (_isCompactionOverride(text)) _finishAutoCompact('user-command');
      _persistQueue(); // write-through: the composer already cleared, this is the only copy
      _broadcastQueueState();
      return;
    }

    // A fresh user-initiated turn re-arms automatic draining of parked (Stop-kept) items.
    _suppressDrain = false;
    _consecutiveDeaths = 0; // explicit user action re-arms the death-drain backstop
    const { started, promise, notified } = await _startTurn(text);
    // A pre-push delivery failure (teardown raced / query closed) would otherwise leave
    // the user with a cleared composer and no signal. _startTurn already settled the turn
    // promise (so `promise` won't hang); reject HERE with a code so server.js can route a
    // directed sdk-send-failed to the initiator. Construction failures are excluded
    // (notified:true) — they already fired _notifyQueryError (a second toast would
    // double-report).
    if (!started && !notified) {
      const err = new Error('message not delivered to the SDK session');
      err.code = 'not-delivered';
      throw err;
    }
    return promise;
  }

  /** Queue snapshot. The optional dispatching item is listed first (it has been selected
   * as the next turn) and carries status 'dispatching' until _startTurn accepts it; queued
   * items carry status 'queued'. Both the broadcast and the reconnect snapshot use this
   * one shape so every client converges on the same actionable set. */
  function _getQueueSnapshot() {
    const items = [];
    if (_dispatching && !_dispatching.internal) items.push({ id: _dispatching.id, text: _dispatching.text, ts: _dispatching.ts, status: 'dispatching', ...(_dispatching._restoredOrigin ? { restored: true } : {}) });
    for (const item of _messageQueue) if (!item.internal) items.push({ id: item.id, text: item.text, ts: item.ts, status: 'queued' });
    for (const item of _restored) items.push({ id: item.id, text: item.text, ts: item.ts, status: 'queued', restored: true, ...(item.restoredUncertain ? { restoredUncertain: true } : {}) });
    return items;
  }

  /** Live-only snapshot (no restored items) — internal drain/fairness decisions use this so a
   *  parked restored item never auto-drains nor blocks scheduling. */
  function _liveQueueLength() {
    return _messageQueue.filter(item => !item.internal).length + (_dispatching && !_dispatching.internal ? 1 : 0);
  }

  // ─── Restart persistence (disk mirror) ─────────────────────────────────────────────
  // Only the deterministic boot key (ccv-sha256(cwd)) can re-bind after a restart; random
  // freshKey sessions can never be re-attached, so they are NOT persisted.
  function _persistQueue() {
    if (_isFreshKey) return;
    try {
      queueStore.saveQueueStore('sdk', instanceKey, {
        items: [..._restored, ..._messageQueue.filter(item => !item.internal)],
        dispatch: _dispatching && !_dispatching.internal ? { item: _dispatching, phase: _dispatchingStarting ? 'writing' : 'selected' } : null,
      });
    } catch (err) { reportSwallowed('sdk-manager.persist', err); }
  }

  /** Hydrate `_restored` from disk after a server restart. Runs once per session per process,
   *  AFTER init's `_resetFullState` (which wipes the in-memory queue). Read-only w.r.t. disk. */
  function _hydrateRestoredQueue() {
    if (_isFreshKey || _restoredHydrated) return;
    let adopted = [];
    // Adopt ONLY this session's scope: one process hosts many workspace sessions, each hydrating
    // independently — an unfiltered adopt would consume (and delete) every workspace's file.
    // A throw here must NOT mark hydration done (it would permanently disable restore for this
    // session) — leave _restoredHydrated false so a later init retries.
    try { adopted = queueStore.adoptOrphanedQueues('sdk', instanceKey); } catch (err) { reportSwallowed('sdk-manager.hydrate', err); return; }
    _restoredHydrated = true;
    const mine = adopted.filter((a) => a.scopeKey === instanceKey);
    if (!mine.length) return;
    const seen = new Set([..._restored, ..._messageQueue].map((i) => i.id));
    for (const { items, dispatch } of mine) {
      for (const it of items) { if (seen.has(it.id)) continue; seen.add(it.id); _restored.push({ ...it }); }
      if (dispatch && dispatch.item && !seen.has(dispatch.item.id)) {
        seen.add(dispatch.item.id);
        _restored.push({ ...dispatch.item, restoredUncertain: dispatch.phase === 'writing' });
      }
    }
    _persistQueue(); // re-adopt under this process's ownership
    _broadcastQueueState();
  }

  /** Delete this session's persisted file (queue-clear / session switch / close). Never called
   *  from _resetFullState — that would erase the crashed queue during the very boot that
   *  restores it. */
  function _deletePersistedQueue() {
    if (_isFreshKey) return;
    try { queueStore.deleteQueueStore('sdk', instanceKey); } catch (err) { reportSwallowed('sdk-manager.persist-delete', err); }
  }

  /** Broadcast the queue snapshot to all terminal-WS clients (drives the floating bubbles). */
  function _broadcastQueueState() {
    if (!_broadcastWs) return;
    try {
      _broadcastWs({ type: 'queue-state', cwd: _cwd, project: projectKeyForCwd(_cwd) || undefined, sessionId: _sessionId || null, instanceKey, items: _getQueueSnapshot() });
    } catch (err) { console.warn('[sdk-manager] queue-state broadcast threw:', err?.message); }
  }

  /**
   * Start one turn: park a turn record, ensure the resident query exists, push the
   * message. Returns { started, promise }:
   *  - started: true only once the message was ACCEPTED by inputQueue.push (the commit
   *    point). False means construction/teardown/push failed before delivery, so a
   *    dispatching caller restores its queued item instead of treating it as sent.
   *  - promise: resolves when the turn settles (result / teardown / death). It never
   *    rejects; a later turn failure must NOT put an already-pushed message back.
   */
  async function _startTurn(text, dispatch = null) {
    // A convicted/suspect generation is torn down HERE — lazily, just before the next
    // push — rather than at conviction time. Deferring avoids SIGTERM-ing a merely-slow
    // child mid-side-effect; rebuilding now lets _ensureResidentQuery resume _sessionId.
    // This MUST run before _beginTurn(): teardown settles every pending turn record, so a
    // record created first would be settled (and its message silently dropped) by its own
    // teardown, leaving _queryBusy wedged with an empty FIFO.
    if (_suspectGeneration) {
      _suspectGeneration = false;
      _teardownResident();
    }
    const { rec, promise } = _beginTurn();
    if (dispatch) rec.dispatchItem = dispatch;
    _queryBusy = true;
    try {
      await _ensureResidentQuery();
    } catch (err) {
      // Construction itself failed (e.g. options assembly) — settle immediately.
      _pendingTurns = _pendingTurns.filter((r) => r !== rec);
      _settleTurn(rec);
      _queryBusy = false;
      _notifyQueryError(err);
      // notified:true tells _sendUserMessage NOT to also reject not-delivered — the user
      // already got the query-error toast; a second rejection would double-report.
      return { started: false, promise, turnId: rec.id, notified: true };
    }
    // Teardown/stop raced with construction — the settle already happened; don't push.
    if (dispatch?.internal && _dispatching === dispatch && !_autoTargetCurrent()) _finishAutoCompact('target-changed');
    if (rec.settled || (dispatch && _dispatching !== dispatch)) {
      if (!rec.settled) {
        _pendingTurns = _pendingTurns.filter((turn) => turn !== rec);
        _settleTurn(rec);
        if (_dispatching !== dispatch) _queryBusy = false;
      }
      return { started: false, promise, turnId: rec.id };
    }
    if (!_activeQuery || !_inputQueue || (typeof _inputQueue.isClosed === 'function' && _inputQueue.isClosed()) || (dispatch && _dispatching !== dispatch)) {
      _pendingTurns = _pendingTurns.filter((turn) => turn !== rec);
      _settleTurn(rec);
      _queryBusy = false;
      return { started: false, promise, turnId: rec.id };
    }
    // Typed /clear is detected at EXECUTION time (never at enqueue time): a clear queued
    // behind a busy turn must not wipe the running turn's usage panel. Invalidate the
    // retained snapshot before the CLI sees the command; the /clear turn's own result then
    // refreshes it with the post-clear numbers.
    // A command queued before the forced compact (or edited in place) can
    // supersede it without changing the session id. Recheck at execution.
    if (!dispatch?.internal && _isCompactionOverride(text)) _finishAutoCompact('user-command');
    if (_isBareClearCommand(text)) _clearContextUsage('context-cleared');
    try {
      // The push below is the acceptance point watched by the dispatching slot. The push
      // queue itself never throws (a closed queue silently drops), and teardown nulls the
      // handles synchronously before closing, so the checks above plus this call are the
      // complete pre-push failure surface.
      _inputQueue.push(_userMessage(text));
    } catch (err) {
      _pendingTurns = _pendingTurns.filter((r) => r !== rec);
      _settleTurn(rec);
      _queryBusy = false;
      reportSwallowed('sdk-manager.queue-push', err);
      return { started: false, promise, turnId: rec.id };
    }
    _turnInFlight = true;
    if (dispatch?.internal === 'compact') {
      _autoCompact.turn = rec;
      _autoCompact.onPhase('compacting');
    } else if (dispatch?.internal === 'continue') {
      _finishAutoCompact();
    }

    // Turn-level loading fallback: light the spinner the moment the turn is pushed.
    // The CLI's own session_state_changed(running) arrives later and is idempotent
    // against this — on CLIs that never emit it (no env gate / older build) this is
    // the only "on" signal, paired with the result-idle broadcast in _processMessage.
    _announceSessionState('running', rec);
    // Authoritative loop start (voice/plugin/SSE agent_loop_start) — fires once, only
    // after the push is accepted (queued/undelivered messages never ring).
    _emitAgentLoopStart(rec);
    _armTurnWatchdog();
    return { started: true, promise, turnId: rec.id };
  }

  /**
   * Construct the resident query exactly once (no-op while one is alive). The first
   * construction consumes the startup continuation intent (_launchResume); later
   * reconstructions (after a session-level death) resume the captured _sessionId.
   */
  async function _ensureResidentQuery() {
    if (_activeQuery) return;
    if (!_query) throw new Error('Agent SDK not available');

    const options = {
      cwd: _cwd,
      permissionMode: _permissionMode,
      // canUseTool is mounted in EVERY mode (including bypassPermissions) so the
      // npm-publish hard gate survives --d, mirroring perm-bridge.js's bypass
      // exemption. In bypass mode the callback early-allows everything except
      // publish commands and the two interactive tools (see _handleCanUseTool);
      // the only publish exemption is the explicit full auto-approve tier (-2).
      canUseTool: _handleCanUseTool,
      ..._permissionMode === 'bypassPermissions' && { allowDangerouslySkipPermissions: true },
    };
    // env carries the loopback-proxy base URL — the SDK passes it through to the
    // spawned CLI verbatim (verified against sdk.mjs: env defaults to process.env
    // and is only ever added to, never filtered).
    if (_childEnv) options.env = _childEnv;
    // Per-cwd transcript routing (multi-session, PTY parity): tag this session's requests with
    // `x-ccv-project-dir` = ITS cwd, exactly like PTY spawn (pty-manager.js:397-405). Without
    // it every session's requests fall back to the server's single bound project and concurrent
    // workspaces would double-write one transcript. Mutates options.env in place (PTY parity:
    // the same object is passed through — a copy would break reference-identity callers).
    if (options.env && _cwd) {
      const headerCwd = String(_cwd).replace(/[\r\n\x00-\x1f\x7f]/g, '');
      if (headerCwd) {
        const projectHeader = `x-ccv-project-dir: ${headerCwd}`;
        // Same-name twin isolation (review P2): also self-report this session's stable
        // instanceKey so the interceptor stamps `_ccvInstance` → v2 meta.instance →
        // scoped instance routing, exactly like a PTY spawn. Without it, two same-basename
        // SDK workspaces share project-scoped frames (close teardown kills the twin's
        // spinner/queue bubbles) and cold-load instance filters never match SDK sessions.
        const instanceHeader = `x-ccv-instance: ${instanceKey}`;
        const injected = `${projectHeader}\n${instanceHeader}`;
        // Strip-then-append (forceNew / re-init hygiene): options.env is the SHARED launch
        // env object (cli.js hands the same childEnv to the boot session and every new cwd),
        // so without stripping, a re-mint / re-construction would stack a SECOND
        // x-ccv-project-dir/x-ccv-instance pair. The interceptor validates instance against
        // /^ccv-[0-9a-f]+$/ and DROPS a combined value (interceptor.js) — the fresh
        // generation's requests would fall back to project/_currentSid routing and write into
        // the OLD generation's dir. Strip stale ccv routing lines (case-insensitive,
        // CRLF-tolerant), keep every unrelated header, then append exactly one fresh pair.
        const prior = typeof options.env.ANTHROPIC_CUSTOM_HEADERS === 'string'
          ? options.env.ANTHROPIC_CUSTOM_HEADERS
              .split('\n')
              .filter((l) => !/^x-ccv-(project-dir|instance)\s*:/i.test(l.trim()))
              .join('\n')
              .trim()
          : '';
        options.env.ANTHROPIC_CUSTOM_HEADERS = prior ? `${prior}\n${injected}` : injected;
      }
    }
    if (_settings) options.settings = _settings;
    if (_launchModel) options.model = _launchModel;
    // Same executable priority as PTY mode — without this the SDK resolves claude from
    // PATH, which on guarded hosts picks a binary that gets SIGKILLed on headless spawn.
    if (_claudeExecutable) options.pathToClaudeCodeExecutable = _claudeExecutable;

    // Resume semantics: a captured session id (mid-session reconstruction) resumes it;
    // the FIRST construction of a startup-continuation launch (-c/-r/--fork-session)
    // uses the launch intent. options.resume only takes effect at construction time —
    // switching sessions therefore means teardown + reconstruct (see switchToSession).
    let resumeIntent = null;
    if (_sessionId) {
      options.resume = _sessionId;
      resumeIntent = { resumeValue: _sessionId, picker: false, fork: false };
    } else if (_launchResume) {
      if (_launchResume.resumeId) options.resume = _launchResume.resumeId;
      else if (_launchResume.continue) options.continue = true;
      if (_launchResume.forkSession) options.forkSession = true;
      resumeIntent = { resumeValue: _launchResume.resumeId ?? null, picker: false, fork: !!_launchResume.forkSession };
    }

    // System-prompt injection, byte-identical to the PTY link (shared pipeline in
    // lib/launch-config.js): fresh launch → sentinel/model-matched files (rendered);
    // resume turn → pinned snapshot bytes (never re-rendered). Resume-turn pendings are
    // NOT persisted — their only consumer (SessionStart-hook Bind B) is dormant in SDK mode.
    // Injection failure must never block the query (PTY parity: PR#128 fallback).
    const launchArgs = process.env.CCV_SKIP_THINKING_DISPLAY === '1' ? _userArgs : withDefaultThinkingDisplay(_userArgs);
    try {
      const lc = resolveLaunchSystemPrompt({
        spawnDir: _cwd,
        extraArgs: launchArgs,
        env: _childEnv || process.env,
        launchSettings: _settings,
        resume: resumeIntent,
        persistPending: !resumeIntent,
        // IM worker (runImSdkMode): skip the model-prompt pin/match machinery so the
        // IM_<id>/CC_APPEND_SYSTEM.md persona is not replaced by a LOG_DIR/system_prompt entry.
        insideLogDir: _insideLogDir === true,
      });
      options.extraArgs = launchArgsToExtraArgs([...launchArgs, ...lc.sysPrompt.args]);
    } catch (err) {
      console.warn('[SDK] launch system-prompt resolution failed, querying without injected prompt:', err?.message || err);
      options.extraArgs = launchArgsToExtraArgs(launchArgs);
    }

    const inputQueue = _makePushQueue();
    const query = _query({ prompt: inputQueue, options });
    _inputQueue = inputQueue;
    _activeQuery = query;
    // Background iteration — messages flow in for the life of the session. Its end
    // (clean or thrown) means the child process is gone: session-level death.
    _drainResidentIterator(query, inputQueue);
  }

  /**
   * Run ONE standalone prompt in an ephemeral query that shares THIS session's approval
   * plumbing (canUseTool host) but never touches resident state: not registered in
   * `_sessions`, doesn't change `_activeKey`, doesn't go through `_processMessage`
   * (so `_sessionId`/`_queryBusy`/lifecycle frames/watchdog are all untouched), and the
   * result is judged directly from the query's own `result` message.
   *
   * Used by scheduled-task "spawn" mode: each run is a fresh, isolated headless session
   * whose transcript routes to the task's project via cloned env headers (the resident
   * session's env object is mutated in place by _ensureResidentQuery, so we must NOT
   * reuse its reference — see _cloneEphemeralEnv).
   *
   * Returns { ok:true, sessionId, subtype, durationMs }
   *      or { ok:false, reason, error?, sessionId? }.
   */
  async function _runEphemeralTurn(prompt, { timeoutMs = 30 * 60 * 1000, signal, permissionMode } = {}) {
    if (!_query) return { ok: false, reason: 'sdk_unavailable' };
    const ctx = { sessionId: null, approvalIds: [] };
    const abort = new AbortController();
    _ephemeralAborts.add(abort);
    // Pre-aborted signal: bail BEFORE registering listeners / spawning (the abort listener
    // would never fire for an already-aborted signal, wedging the run until the 30min
    // timeout — review P3-7).
    if (signal && signal.aborted) { _ephemeralAborts.delete(abort); return { ok: false, reason: 'aborted' }; }
    const onOuterAbort = () => abort.abort();
    if (signal) { try { signal.addEventListener('abort', onOuterAbort, { once: true }); } catch { /* best-effort */ } }

    // Assemble options by reusing this host session's config, but with a CLONED env so
    // the resident query's in-place header append can't leak the host's project/instance
    // routing into this isolated child (and vice versa).
    const env = _cloneEphemeralEnv(_childEnv);
    if (!env) {
      _ephemeralAborts.delete(abort);
      if (signal) { try { signal.removeEventListener('abort', onOuterAbort); } catch { /* best-effort */ } }
      return { ok: false, reason: 'not_initialized' };
    }
    const ephInstanceKey = `ccv-${randomBytes(16).toString('hex')}`; // matches interceptor's /^ccv-[0-9a-f]+$/
    // Permission mode (review: security P1-3): a spawn task runs unattended, so it must NOT
    // silently inherit a bypassPermissions host. Default to 'default' unless the task
    // explicitly opted into inheriting the host's mode.
    const ephPermissionMode = (typeof permissionMode === 'string' && permissionMode) ? permissionMode : 'default';
    const options = {
      cwd: _cwd,
      permissionMode: ephPermissionMode,
      canUseTool: (tool, input, opts) => _handleCanUseTool(tool, input, opts, ctx),
      ...ephPermissionMode === 'bypassPermissions' && { allowDangerouslySkipPermissions: true },
    };
    options.env = env;
    // Route this child's transcript to ITS project (the task's cwd) under a synthetic
    // instance, exactly like the resident path tags x-ccv-project-dir/x-ccv-instance.
    try {
      const headerCwd = String(_cwd).replace(/[\r\n\x00-\x1f\x7f]/g, '');
      if (headerCwd) {
        const injected = `x-ccv-project-dir: ${headerCwd}\nx-ccv-instance: ${ephInstanceKey}`;
        options.env.ANTHROPIC_CUSTOM_HEADERS = options.env.ANTHROPIC_CUSTOM_HEADERS
          ? `${options.env.ANTHROPIC_CUSTOM_HEADERS}\n${injected}` : injected;
      }
    } catch (err) { reportSwallowed('sdk-manager.ephemeral-headers', err); }
    if (_settings) options.settings = _settings;
    if (_launchModel) options.model = _launchModel;
    if (_claudeExecutable) options.pathToClaudeCodeExecutable = _claudeExecutable;
    // Fresh session: no resume; inject the startup system prompt like a new launch.
    try {
      const launchArgs = process.env.CCV_SKIP_THINKING_DISPLAY === '1' ? _userArgs : withDefaultThinkingDisplay(_userArgs);
      const lc = resolveLaunchSystemPrompt({
        spawnDir: _cwd, extraArgs: launchArgs, env: env || process.env,
        launchSettings: _settings, resume: null, persistPending: true,
      });
      options.extraArgs = launchArgsToExtraArgs([...launchArgs, ...lc.sysPrompt.args]);
    } catch (err) {
      reportSwallowed('sdk-manager.ephemeral-sysprompt', err);
      try { options.extraArgs = launchArgsToExtraArgs(_userArgs); } catch { /* best-effort */ }
    }

    // _query() can throw synchronously (bad options); that must still release the abort
    // handle registered above instead of leaking it into _ephemeralAborts (review P3).
    let q;
    try {
      q = _query({ prompt: String(prompt == null ? '' : prompt), options });
    } catch (err) {
      _ephemeralAborts.delete(abort);
      if (signal) { try { signal.removeEventListener('abort', onOuterAbort); } catch { /* best-effort */ } }
      return { ok: false, reason: 'internal', error: String(err?.message || err) };
    }
    const startedAt = Date.now();

    const cleanupApprovals = (reason) => {
      // Resolve + dismiss any approvals THIS run left pending so they don't ghost in the
      // host's map for 24h (AskUserQuestion) and replay as phantom modals on reconnect.
      for (const id of ctx.approvalIds) {
        const pending = _pendingApprovals.get(id);
        try { pending?.resolve(null); } catch { /* best-effort */ }
        try { _pendingApprovals.delete(id); } catch { /* best-effort */ }
        if (pending) { try { _broadcastApprovalDismiss(pending.kind, id, reason); } catch { /* best-effort */ } }
      }
      ctx.approvalIds.length = 0;
    };

    const run = (async () => {
      let resultMsg = null;
      try {
        for await (const msg of q) {
          if (msg?.type === 'system' && msg.subtype === 'init' && msg.session_id) ctx.sessionId = msg.session_id;
          if (msg?.type === 'result') { resultMsg = msg; if (msg.session_id) ctx.sessionId = msg.session_id; }
        }
      } catch (err) {
        if (abort.signal.aborted) return { ok: false, reason: 'aborted', sessionId: ctx.sessionId };
        return { ok: false, reason: 'internal', error: String(err?.message || err), sessionId: ctx.sessionId };
      }
      if (!resultMsg) return { ok: false, reason: 'internal', error: 'no result message', sessionId: ctx.sessionId };
      const isError = resultMsg.is_error === true || (resultMsg.subtype && resultMsg.subtype !== 'success');
      if (!isError) {
        return { ok: true, sessionId: ctx.sessionId || resultMsg.session_id || null, subtype: resultMsg.subtype, durationMs: Date.now() - startedAt };
      }
      const detail = Array.isArray(resultMsg.errors) && resultMsg.errors.length
        ? resultMsg.errors.join('; ')
        : (typeof resultMsg.result === 'string' && resultMsg.result) || resultMsg.subtype || 'unknown error';
      return { ok: false, reason: 'turn-error', error: String(detail), sessionId: ctx.sessionId || resultMsg.session_id || null, durationMs: Date.now() - startedAt };
    })();

    let timer = null;
    let timedOut = false;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        try { abort.abort(); } catch {}
        try { q.close?.(); } catch {}
        resolve({ ok: false, reason: 'timeout', sessionId: ctx.sessionId });
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    });
    const aborted = new Promise((resolve) => {
      try {
        abort.signal.addEventListener('abort', () => {
          // A timeout-driven abort reports as 'timeout', not 'aborted' — the timeout
          // branch wins the race semantics even though both fire on the same signal.
          if (timedOut) return;
          try { q.close?.(); } catch {}
          resolve({ ok: false, reason: 'aborted', sessionId: ctx.sessionId });
        }, { once: true });
      } catch { /* best-effort */ }
    });

    try {
      const r = await Promise.race([run, timeout, aborted]);
      // Emit a turn-end so the panel's new session card leaves the "running" state
      // (review P1-2): module-level _onTurnEnd doesn't touch host state.
      if (ctx.sessionId && _onTurnEnd) {
        try { _onTurnEnd({ sessionId: ctx.sessionId, ts: Date.now(), cwd: _cwd }); }
        catch (err) { reportSwallowed('sdk-manager.ephemeral-turn-end', err); }
      }
      if (ctx.approvalIds.length) cleanupApprovals(r.ok ? 'completed' : (r.reason || 'ended'));
      return r;
    } finally {
      if (timer) clearTimeout(timer);
      _ephemeralAborts.delete(abort);
      try { abort.abort(); } catch { /* release listeners */ }
      if (signal) { try { signal.removeEventListener('abort', onOuterAbort); } catch { /* best-effort */ } }
    }
  }

  async function _drainResidentIterator(query, inputQueue) {
    try {
      for await (const msg of query) {
        // Generation guard: after a teardown/switch, a stale generation's late frames must
        // NOT be processed — they belong to the dead child and would mis-settle the NEW
        // generation's pending turns. Bail out and let _onResidentDeath dismiss it as stale.
        if (_activeQuery !== query) break;
        // A message-processing failure (e.g. a broadcast callback throwing) must NOT be
        // mistaken for session death — the child is still alive; only the iterator's
        // end/throw is a death signal.
        try {
          _processMessage(msg);
        } catch (msgErr) {
          reportSwallowed('sdk-manager.process-message', msgErr);
        }
        // Any message proves the child is alive: reset consecutive-failure counting too,
        // so a probe that timed out on the PREVIOUS quiet stretch cannot convict a turn
        // that has since demonstrably produced output.
        _probeFailures = 0;
        _inboundMsgSeq++;
        _armTurnWatchdog(); // reset the activity probe on observed activity
        _noteActivity(msg); // coalesced UI liveness (≤1/s sdk-session-state activity frame)
      }
      _onResidentDeath(query, inputQueue, null);
    } catch (err) {
      _onResidentDeath(query, inputQueue, err);
    }
  }

  /**
   * Session-level death (iterator ended or threw). Stale generations (a query already
   * replaced by teardown/switch) are ignored. The message queue PARKS instead of
   * draining — the next explicit user message / send-now lazily reconstructs the
   * resident query (resuming _sessionId when one was captured).
   */
  function _onResidentDeath(query, inputQueue, err) {
    if (_activeQuery !== query) return; // stale generation — teardown already moved on
    _activeQuery = null;
    _inputQueue = null;
    // The (possibly wedged) child exited on its own — the suspicion dies with it, so the
    // next push must not run a pointless teardown against an already-dead generation.
    _suspectGeneration = false;
    _probeFailures = 0;
    if (_ctxUsageClearPending) {
      // A child that exits while applying /clear must not resume the cleared session on the
      // next message. Start fresh, allow the next init/read, and invalidate older controls.
      _ctxUsageClearPending = false;
      _ctxUsageClearEpoch++;
      _sessionId = null;
      _launchResume = null;
    }
    _clearGraceTimer();
    _clearTurnWatchdog();
    _clearStateHeartbeat();
    _clearActivity();
    // Clear any stale late-result debt: the dead generation's frames are filtered by the
    // _activeQuery guard, so the owed result can never arrive — leaving the debt would
    // suppress the next generation's api_retry frames (and its retry affordance).
    _lateResultEpoch = 0;
    const hadTurns = _pendingTurns.length > 0;
    const headTurn = _pendingTurns[0] || null;
    // Session died mid-turn: no result will arrive, so without this the spinner would
    // hang forever. The turn is unambiguously over. `headTurn` stamps the idle with the
    // dead turn's id, and every pending turn reports its loop end (session-ended).
    _announceSessionState('idle', headTurn);
    // Only a turn that actually STARTED reports an end — a record that never reached the
    // push (construction raced with this death) must not emit an end with no matching start.
    if (hadTurns) { for (const rec of _pendingTurns) { if (rec.loopStarted) _emitAgentLoopEnd(rec, 'session-ended'); } }
    if (err && err.name !== 'AbortError') {
      console.error('[SDK] Resident query error:', err.message);
      _notifyQueryError(err);
    } else if (!err && hadTurns) {
      // Clean exit with a turn still in flight is itself a failure — the user would
      // otherwise see only "idle" with no error. If the CLI exhausted API retries
      // before dying, keep it retryable so the manual [retry] affordance appears.
      const retried = !headTurn?.dispatchItem?.internal && (headTurn?.apiRetry?.count || 0) > 0;
      if (retried) {
        const status = headTurn.apiRetry.lastStatus;
        _lastFailedTurn = {
          turnId: headTurn.id, retryable: (status == null || RETRYABLE_STATUS.has(status)) && !!(_sessionId || _launchResume),
          apiStatus: status, attempt: headTurn.apiRetry.attempt, maxRetries: headTurn.apiRetry.maxRetries,
          code: 'session-ended', ts: Date.now(),
        };
      }
      _notifyQueryError(new Error('Agent SDK session ended before the turn completed'), { code: 'session-ended', retryable: retried && !!(_sessionId || _launchResume), turnId: headTurn?.id || null });
    }
    _settleAllTurns();
    // A dispatching item waiting on an interrupt unwind never reached the SDK. Death
    // parks the backlog, so put it back at the queue head (actionable again) instead of
    // leaving it locked in the slot; the drain below may immediately re-select it. Once
    // _startTurn is running the item is mid-commit and must not be resurrected here.
    if (_dispatching && !_dispatchingStarting) {
      _unshiftBack(_dispatching);
      _dispatching = null;
      _persistQueue(); // dispatch slot parked back (death before push commit)
      _broadcastQueueState();
    }
    // Flush pending approvals with a dismiss broadcast, else their modals hang forever.
    const pending = Array.from(_pendingApprovals, ([id, p]) => ({ id, kind: p.kind || null }));
    for (const { id, kind } of pending) {
      _pendingApprovals.get(id)?.resolve(null);
      _broadcastApprovalDismiss(kind, id, 'session-ended');
    }
    _pendingApprovals.clear();
    // Best-effort child cleanup: if the iterator died without the process exiting (rare
    // but possible on transport errors), don't orphan the resident CLI.
    try { if (typeof query.close === 'function') query.close(); }
    catch (closeErr) { reportSwallowed('sdk-manager.death-close', closeErr); }
    // Release the SDK's streamInput consumer parked on the old queue's next() waiter.
    if (inputQueue && !inputQueue.isClosed()) inputQueue.close();
    // Keep the pipeline moving: the queue is not suppressed here (only interruptTurn/Stop
    // parks it), so a queued message drains into a lazily-reconstructed session. A broken
    // environment stops that loop after two consecutive deaths (drain pauses parked;
    // the next explicit user message re-arms it) instead of burning one spawn + error
    // toast per queued message.
    _consecutiveDeaths++;
    if (_consecutiveDeaths <= 2) _maybeDrain();
  }

  /**
   * Orderly teardown of the resident query (stopSession / session switch). Nulls the
   * handles FIRST so the dying iterator's end is dismissed as stale, then ends the
   * input queue (lets the SDK close stdin gracefully) and closes the query (terminates
   * the child). Settles every in-flight turn promise so no caller hangs.
   */
  function _teardownResident() {
    const query = _activeQuery;
    const inputQueue = _inputQueue;
    _activeQuery = null;
    _inputQueue = null;
    _skillsLoadedQuery = null; // next resident query re-pulls supportedCommands() on init
    _initSkills = null;        // re-captured from the next init frame
    _clearGraceTimer();
    _clearTurnWatchdog();
    _probeFailures = 0;
    _clearStateHeartbeat();
    _clearActivity();
    // Teardown filters the dead generation's late frames via _activeQuery, so its owed
    // result can never arrive — clear the debt or it would suppress the rebuilt turn's
    // api_retry frames. (_lastFailedTurn survives on purpose; the debt must not.)
    _lateResultEpoch = 0;
    // NOTE: _lastFailedTurn deliberately survives teardown — the lazy rebuild path
    // (_startTurn's suspect-generation teardown) must keep the recorded failure so the
    // manual [retry] affordance stays available. User-facing session boundaries clear it
    // instead: _resetFullState / _switchToSession (which funnel close/teardown/stop).
    // Teardown is also a loop boundary: any turn that STARTED must report its end, or
    // SSE clients / onAgentLoopEnd plugins see a start with no end (killed workspace,
    // session switch mid-turn). Guard on loopStarted so a never-pushed record stays silent.
    for (const rec of _pendingTurns) { if (rec.loopStarted) _emitAgentLoopEnd(rec, 'session-ended'); }
    _settleAllTurns();
    if (inputQueue) inputQueue.close();
    if (query) {
      try { if (typeof query.close === 'function') query.close(); }
      catch (err) { reportSwallowed('sdk-manager.teardown-close', err); }
    }
  }

  /** Query-level error signal; the routing envelope always comes from this
   * session's closure (callback throw must never break the caller). `extra` carries
   * failure metadata (code/retryable/turnId/apiStatus) through to the sdk-error frame. */
  function _notifyQueryError(err, extra = {}) {
    if (!_onQueryError) return;
    const context = { cwd: _cwd, sessionId: _sessionId || null, instanceKey, ...extra };
    try { _onQueryError(String(err?.message || err), context); }
    catch (cbErr) { console.warn('[sdk-manager] onQueryError threw:', cbErr?.message); }
  }

  /** Return a dispatch item to its origin on failure: a restored (restart-survivor) goes back
   *  to the parked `_restored` list (NEVER the auto-drain FIFO); a normal item to `_messageQueue`. */
  function _unshiftBack(item) {
    if (item?.internal) { _finishAutoCompact('not-delivered'); return; }
    if (item && item._restoredOrigin) { delete item._restoredOrigin; _restored.unshift(item); return; }
    _messageQueue.unshift(item);
  }

  /**
   * Start the dispatching item. The slot was claimed synchronously by the caller (auto
   * drain or idle send-now), so repeated drains cannot start it twice. The item stays in
   * the snapshot as 'dispatching' until _startTurn reports acceptance; if construction or
   * the push fails before delivery it returns to the queue head, enabled again.
   */
  function _startDispatch() {
    const item = _dispatching;
    if (!item || _dispatchingStarting) return;
    _dispatchingStarting = true;
    _dispatchAttempts += 1;
    _persistQueue(); // dispatch slot claimed; _dispatchingStarting=true → phase 'writing'
    _startTurn(item.text, item).then(({ started, promise }) => {
      // A reset/clear that superseded this dispatch already swept the slot — never
      // resurrect its item across that boundary.
      if (_dispatching !== item) {
        // A superseded start may have cleared _queryBusy while a newer dispatch
        // is waiting. Resume only the current item, never the cancelled one.
        _maybeDrain();
        return;
      }
      _dispatchingStarting = false;
      if (!started) {
        // A pre-push failure has not committed this item. Retry the SAME slot once
        // without depending on an unrelated legacy turn's busy flag or a result.
        if (!item.internal && _dispatchAttempts < 2 && !_suppressDrain && !_switching) {
          _broadcastQueueState();
          _startDispatch();
          return;
        }
        _dispatching = null;
        _dispatchAttempts = 0;
        _unshiftBack(item);
        _persistQueue(); // dispatch failed pre-push — item back at the queue head / parked list
        _broadcastQueueState();
        return;
      }
      _dispatching = null;
      _persistQueue(); // push accepted — slot cleared (item is now the running turn)
      // Push accepted: the item is now the running turn, not a queued bubble. Clearing
      // the slot here also means a later turn failure (error result / interrupt / death)
      // can never requeue it.
      _broadcastQueueState();
      _dispatchAttempts = 0;
      _consecutiveDeaths = 0; // only an accepted push re-arms the death-drain backstop
      // The turn may already have settled inside the same microtask window (fast fake or
      // CLI); continue the queue now when the normal result-driven drain could not.
      _maybeDrain();
      promise.catch((err) => reportSwallowed('sdk-manager.dispatch-turn', err));
    }).catch((err) => {
      if (_dispatching !== item) {
        // A superseded start may have cleared _queryBusy while a newer dispatch
        // is waiting. Resume only the current item, never the cancelled one.
        _maybeDrain();
        return;
      }
      _dispatchingStarting = false;
      _dispatching = null;
      _dispatchAttempts = 0;
      _unshiftBack(item);
      _persistQueue(); // dispatch threw — item back at the queue head / parked list
      _broadcastQueueState();
      reportSwallowed('sdk-manager.dispatch', err);
    });
  }

  /** Drain one queued message after a turn boundary (result-driven, not loop-driven). */
  function _maybeDrain() {
    if (_autoCompact?.turn && !_autoCompact.queued) return; // result/status grace
    if (_suppressDrain || _queryBusy || _switching || _dispatchingStarting) return;
    if (!_dispatching) {
      if (_messageQueue.length === 0) return;
      _dispatching = _messageQueue.shift();
      _persistQueue(); // item moved into the dispatch slot (phase 'selected' — not yet pushing)
      // Make the bubble visible-but-disabled while the turn is constructed/pushed.
      _broadcastQueueState();
    }
    _startDispatch();
  }

  /**
   * Announce a turn-level session state to WS clients (spinner source in SDK mode).
   * State-change guarded + retained for reconnect replay. Broadcast failures are
   * swallowed inside this helper — the message loop must never die on a UI signal.
   *
   * Every frame carries turn correlation (turnId + turnStartedAt): the CLI's
   * session_state_changed has no turn id of its own, so a late frame from the PREVIOUS
   * turn (e.g. its idle arriving after a fresh push) would otherwise clear the new
   * turn's spinner. `rec` is the turn this state belongs to — internal settle paths
   * pass it explicitly because the FIFO head may already have shifted.
   */
  function _announceSessionState(state, rec = null) {
    const valid = state === 'idle' || state === 'running' || state === 'requires_action';
    if (!valid || state === _lastSessionState) return;
    _lastSessionState = state;
    const owner = rec || _pendingTurns[0] || null;
    // _broadcast carries the routing envelope (cwd + sessionId + instanceKey) — every
    // frame needs it so concurrent sessions' clients filter correctly.
    _broadcast({
      type: 'sdk-session-state', state,
      turnId: owner ? owner.id : null,
      turnStartedAt: owner ? owner.startedAt : _lastTurnStartedAt,
    });
    _syncStateHeartbeat();
  }

  /** One-shot agent-loop boundary callbacks (voice/plugin/SSE agent_loop_*). Idempotent
   * per turn record — every settle path (result, interrupt grace, lost result, stuck
   * recovery, death) funnels through _emitAgentLoopEnd exactly once. Callback throws are
   * isolated so a broken host can never wedge the message loop. */
  function _emitAgentLoopStart(rec) {
    if (!rec || rec.loopStarted) return;
    rec.loopStarted = true;
    if (!_onAgentLoopStart) return;
    try { _onAgentLoopStart({ sessionId: _sessionId || null, ts: Date.now(), cwd: _cwd, instanceKey, turnId: rec.id, turnStartedAt: rec.startedAt }); }
    catch (err) { reportSwallowed('sdk-manager.agent-loop-start', err); }
  }
  function _emitAgentLoopEnd(rec, reason) {
    if (!rec || rec.loopEnded) return;
    rec.loopEnded = true;
    if (!_onAgentLoopEnd) return;
    try { _onAgentLoopEnd({ sessionId: _sessionId || null, ts: Date.now(), cwd: _cwd, instanceKey, turnId: rec.id, turnStartedAt: rec.startedAt, reason }); }
    catch (err) { reportSwallowed('sdk-manager.agent-loop-end', err); }
  }

  /** Coalesced message-level liveness: any non-boundary SDK message (assistant/user/
   * tool_progress / system task_* frames / status / api_retry / compact …) proves the
   * loop is alive mid-turn — including tool/compaction/hook phases the proxy's per-API
   * streaming_status cannot see. Frames reuse the sdk-session-state shape with
   * heartbeat+activity flags (no new client handler) and are capped at one per
   * ACTIVITY_MIN_INTERVAL_MS. */
  function _noteActivity(msg) {
    if (_pendingTurns.length === 0 || !msg) return;
    const t = msg.type;
    if (t === 'result') return; // boundary, not progress
    if (t === 'system' && msg.subtype === 'session_state_changed') return; // state frame, not activity
    const rec = _pendingTurns[0];
    const kind = t === 'system' ? `system:${msg.subtype || ''}`
      : t === 'stream_event' ? `stream:${(msg.event && msg.event.type) || ''}` : t;
    _activityPending = { kind, rec };
    const wait = Math.max(0, ACTIVITY_MIN_INTERVAL_MS - (Date.now() - _lastActivityAt));
    if (wait === 0) _flushActivity();
    else if (!_activityTimer) {
      _activityTimer = setTimeout(_flushActivity, wait);
      if (_activityTimer.unref) _activityTimer.unref();
    }
  }
  function _flushActivity() {
    if (_activityTimer) { clearTimeout(_activityTimer); _activityTimer = null; }
    const p = _activityPending; _activityPending = null;
    if (!p || p.rec.settled || _pendingTurns[0] !== p.rec) return;
    if (_lastSessionState !== 'running' && _lastSessionState !== 'requires_action') return;
    _lastActivityAt = Date.now();
    _broadcast({
      type: 'sdk-session-state', state: _lastSessionState, heartbeat: true, activity: true,
      kind: p.kind, turnId: p.rec.id, turnStartedAt: p.rec.startedAt,
      pendingApprovals: _pendingApprovals.size,
    });
  }
  function _clearActivity() {
    if (_activityTimer) { clearTimeout(_activityTimer); _activityTimer = null; }
    _activityPending = null;
    _lastActivityAt = 0;
  }

  // The in-flight turn is the FIFO HEAD (the result branch shifts from the head).
  const _currentTurnId = () => (_pendingTurns.length ? _pendingTurns[0].id : null);

  /** While a turn is running/requires_action, re-broadcast the session state every
   * STATE_HEARTBEAT_MS so clients (a) keep their Stop button / spinner alive past the
   * frontend's 30s no-signal stale sweep, and (b) can re-derive it after a view switch.
   * The heartbeat does NOT re-arm the activity probe (silence semantics unchanged) and
   * is cleared on idle/teardown/reset/switch/death. */
  function _syncStateHeartbeat() {
    const active = _lastSessionState === 'running' || _lastSessionState === 'requires_action';
    if (active && !_stateHeartbeat) {
      _stateHeartbeat = setInterval(() => {
        if (_lastSessionState !== 'running' && _lastSessionState !== 'requires_action') return;
        const head = _pendingTurns[0] || null;
        _broadcast({
          type: 'sdk-session-state', state: _lastSessionState, heartbeat: true,
          turnId: _currentTurnId(), turnStartedAt: head ? head.startedAt : _lastTurnStartedAt,
          pendingApprovals: _pendingApprovals.size,
        });
      }, STATE_HEARTBEAT_MS);
      if (_stateHeartbeat.unref) _stateHeartbeat.unref();
    } else if (!active && _stateHeartbeat) {
      clearInterval(_stateHeartbeat);
      _stateHeartbeat = null;
    }
  }

  function _clearStateHeartbeat() {
    if (_stateHeartbeat) { clearInterval(_stateHeartbeat); _stateHeartbeat = null; }
  }

  /**
   * Process a single SDK message. Display/persistence flows through the wire path
   * (proxy → fetch hook → v2 transcript), same as PTY mode — here we only track session
   * continuity, fire turn-end on 'result', surface turn errors, and broadcast the
   * SDK-only lifecycle metadata (sdk-init / sdk-compact) the wire path never sees.
   */
  function _processMessage(msg) {
    if (_autoCompact && msg.session_id && msg.session_id !== _autoCompact.sessionId) {
      _finishAutoCompact('session-changed');
    }
    switch (msg.type) {
      case 'system':
        if (msg.session_id) _sessionId = msg.session_id;
        // The CLI's authoritative turn-level state machine (idle / running /
        // requires_action — 'idle' fires only after the whole turn, tools included,
        // settles). Emission is gated behind CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS
        // which cli.js injects into the child env; on CLIs that never emit it the
        // push/result fallbacks keep the spinner correct at result granularity.
        if (msg.subtype === 'session_state_changed') {
          // Late-idle suppression (LOAD-BEARING gate): session_state_changed carries no
          // turn id, so an idle that settles the PREVIOUS turn can arrive after a fresh
          // push. If the head turn has never been seen running/requires_action by the CLI,
          // this idle cannot belong to it — drop it, or it would kill the new turn's
          // spinner. The frontend's turnStartedAt guard is NOT a substitute here: a stale
          // idle processed AFTER the new push is stamped with the NEW head's epoch, so the
          // client cannot tell it apart — only this server-side cliStateSeen gate can (the
          // client guard only helps against transport-level reordering of older-stamped
          // frames). Residual hazard (new turn's running lands before the old idle): the
          // gate passes it; the lost-result backstop's armedSeq check below disarms the
          // resulting mis-armed conviction when the head turn is still producing messages.
          const head = _pendingTurns[0] || null;
          const staleIdle = msg.state === 'idle' && head && !head.cliStateSeen;
          if (!staleIdle) {
            _announceSessionState(msg.state, head);
            // A CLI-emitted running/requires_action proves the head turn is genuinely
            // in-flight on the child (vs a freshly-drained turn whose own CLI frames have
            // not arrived yet). Lost-result only arms for such a turn — a LATE idle frame
            // from the previous turn must not convict the just-pushed one.
            if ((msg.state === 'running' || msg.state === 'requires_action') && head) head.cliStateSeen = true;
            // Lost-result backstop: the CLI says the turn settled (idle) but no result
            // message arrived for our pending FIFO. Without this _queryBusy would wedge
            // forever now that the 25min silence watchdog is gone. Give the result a short
            // grace to arrive first (frame ordering within a turn end is not guaranteed),
            // then settle as a retryable failure.
            if (msg.state === 'idle' && head && head.cliStateSeen) _armLostResultBackstop();
          }
        } else if (msg.subtype === 'status' && msg.compact_result) {
          if (_autoCompact?.turn && _autoCompact.queued && msg.compact_result === 'failed') {
            _finishAutoCompact('compact-failed');
          } else if (_autoCompact?.turn && !_autoCompact.queued) {
            if (msg.compact_result === 'failed') _autoCompact.failed = true;
            else if (msg.compact_result === 'success') _autoCompact.success = true;
          }
        } else if (msg.subtype === 'api_retry') {
          if (_pendingTurns[0]?.dispatchItem?.internal) break;
          // The CLI's own retry of a retryable API error (502/429/5xx/network). It carries
          // no turn id, so we attribute it to the head pending turn — approximate but
          // correct in the common single-turn case. Skipped only while a late-result debt
          // is pending AND no live turn could own the frame (a late retry of an
          // already-interrupted turn must not relight the bar). The gate mirrors the
          // result branch's orphan rule: a stale debt must never suppress a live turn's
          // own retry frames, and must not outlive the teardown/reset that orphaned it.
          if (_lateResultEpoch === 0 || _pendingTurns.length > 0) {
            const rec = _pendingTurns.length ? _pendingTurns[0] : null;
            if (rec) {
              rec.apiRetry.count += 1;
              rec.apiRetry.attempt = Number(msg.attempt) || rec.apiRetry.count;
              rec.apiRetry.maxRetries = Number(msg.max_retries) || 0;
              rec.apiRetry.lastStatus = (typeof msg.error_status === 'number') ? msg.error_status : null;
              rec.apiRetry.lastError = msg.error || null;
              _broadcast({
                type: 'sdk-retry-state', phase: 'retrying', turnId: rec.id,
                attempt: rec.apiRetry.attempt, maxRetries: rec.apiRetry.maxRetries,
                retryDelayMs: Number(msg.retry_delay_ms) || 0,
                errorStatus: rec.apiRetry.lastStatus, error: rec.apiRetry.lastError || null,
                ts: Date.now(),
              });
            }
          }
        } else if (msg.subtype === 'init') {
          // /clear may reinitialize instead of returning a normal result. The new session is
          // now authoritative, so context reads may resume (without resuming the old session).
          if (_ctxUsageClearPending && msg.session_id) _ctxUsageClearPending = false;
          // Session boundary for the task table: /clear re-inits with a new session_id but
          // may emit no task frame until the next task starts (the task-frame boundary in
          // the task branch only fires once one arrives), and a task that was in flight
          // gets no terminal frame — without this reset a reconnect would resurrect it.
          if (msg.session_id && msg.session_id !== _sdkTaskTableSessionId) {
            _sdkTaskTable = new Map();
            _sdkTaskTableSessionId = msg.session_id;
          }
          if (_broadcastWs && Array.isArray(msg.slash_commands) && msg.slash_commands.length > 0
            && msg.session_id !== _initAnnouncedSid) {
            _initAnnouncedSid = msg.session_id;
            _lastInitSnapshot = {
              type: 'sdk-init',
              sessionId: msg.session_id,
              model: msg.model,
              slashCommands: msg.slash_commands,
              tools: msg.tools,
              cwd: _cwd,
              instanceKey,
            };
            _broadcastWs(_lastInitSnapshot);
          }
          // Skill menu surface: pull the full supportedCommands() (name + description +
          // argumentHint) once per resident-query generation. Done even when slash_commands
          // is empty/absent — a session with no TUI commands can still expose skills.
          // supportedCommands() returns the whole command surface (incl. /clear, /compact,
          // /model, /usage), so keep ONLY real skills: intersect with the init frame's
          // `skills` allowlist (name / plugin:skill / :suffix forms) to honour the
          // "slash menu indexes skills only" decision.
          if (_broadcastWs && _activeQuery && _skillsLoadedQuery !== _activeQuery) {
            _skillsLoadedQuery = _activeQuery;
            _initSkills = Array.isArray(msg.skills) ? msg.skills : null;
            _loadSupportedCommands();
          }
        } else if (msg.subtype === 'compact_boundary') {
          if (_autoCompact?.turn && !_autoCompact.queued) _autoCompact.boundary = true;
          const meta = msg.compact_metadata;
          _broadcast({
            type: 'sdk-compact',
            trigger: meta && meta.trigger,
            preTokens: meta && meta.pre_tokens,
            postTokens: meta && meta.post_tokens,
            cwd: _cwd,
            sessionId: _sessionId || null,
            instanceKey,
          });
          // Compaction is the only non-turn event that materially shrinks context — refresh
          // the usage panel. Coalesced with the turn-end refresh via the in-flight gate.
          _refreshContextUsage('compact');
        } else if (_broadcastWs
          && (msg.subtype === 'task_started' || msg.subtype === 'task_progress'
            || msg.subtype === 'task_notification' || msg.subtype === 'task_updated')) {
          // SDK background-task / subagent progress (SDK 0.2.x system subtypes). The TODO
          // HUD (TaskProgressHud) is hook-fed and never fires in SDK mode; this is a
          // separate, lossless relay so clients can observe task lifecycle (incl.
          // failed/stopped/killed terminal states the TODO HUD vocabulary lacks). Folded
          // into a bounded server-side table for reconnect replay (a frame lost in a WS
          // gap is no longer unrecoverable); merge semantics stay client-side.
          const sdkTaskFrame = { type: 'sdk-task', cwd: _cwd, instanceKey, ..._normalizeSdkTask(msg) };
          // Maintain the authoritative table (sessionId-scoped, bounded). A new sessionId
          // resets the table so a /clear or in-place resume never leaks the prior session's
          // tasks into a reconnecting client's view.
          if (sdkTaskFrame.taskId) {
            if (sdkTaskFrame.sessionId && sdkTaskFrame.sessionId !== _sdkTaskTableSessionId) {
              _sdkTaskTable = new Map();
              _sdkTaskTableSessionId = sdkTaskFrame.sessionId;
            }
            // Read prev BEFORE the LRU delete — otherwise _foldSdkTask always
            // sees undefined and "merge" silently becomes "replace", wiping the
            // started frame's description/toolUseId/promptSnippet on any
            // status-only task_updated / task_notification.
            const prev = _sdkTaskTable.get(sdkTaskFrame.taskId);
            _sdkTaskTable.delete(sdkTaskFrame.taskId); // re-insert for LRU order
            _sdkTaskTable.set(sdkTaskFrame.taskId, _foldSdkTask(prev, sdkTaskFrame));
            while (_sdkTaskTable.size > _SDK_TASK_TABLE_CAP) {
              const oldest = _sdkTaskTable.keys().next().value;
              _sdkTaskTable.delete(oldest);
            }
          }
          _broadcastWs(sdkTaskFrame);
        }
        break;

      case 'user':
      case 'assistant':
        // Conversation content is persisted by the wire path (proxy → fetch hook → v2),
        // not here — the SDK child's API traffic reaches ccv's proxy and is captured with
        // full fidelity (real user prompts + tool calls), so accumulating it again would
        // double-write. Here we only track session continuity.
        if (msg.session_id) _sessionId = msg.session_id;
        break;

      case 'result': {
        if (msg.session_id) _sessionId = msg.session_id;
        // Background-task wake results are NOT turn boundaries: while local_agent /
        // local_workflow tasks are active the CLI holds the turn's real result back, and
        // each answered task notification can yield a synthetic result (num_turns: 0,
        // empty result). Treating one as end-of-turn fires a phantom turn_end (and would
        // ring the voice pack / clear the spinner mid-loop), so skip it entirely.
        if (msg.origin && msg.origin.kind === 'task-notification') break;
        // Generation guard for late results. Result frames carry no turn id, so a result
        // that arrives AFTER its turn was force-settled is indistinguishable from the NEXT
        // turn's result on arrival order alone. The guard resolves this by generation:
        // a force-settled turn is REMOVED from the FIFO (shift / settleAll), so when a
        // result arrives and the FIFO is EMPTY, nothing live could own it — it is the dead
        // generation's late result and is discarded (no turn_end, no error attribution).
        //
        // Deliberate trade-off (NOT a guarantee): when a NEWER turn is already in flight,
        // an arriving result is paired with it (`head.epoch > _lateResultEpoch`), because
        // swallowing the live turn's own result is the worse failure (that was the original
        // bug — the stuck turn got mis-settled as turn-stuck and re-ran). The cost is that
        // a genuinely-late result of the dead generation CAN be mis-paired to the live turn
        // here (an early/extra turn_end, or a wrong error toast attributed to it) — accepted
        // because the live turn must not lose its own result. This window is narrow: the
        // late result must arrive after the backstop AND after a newer turn has started.
        if (_lateResultEpoch !== 0) {
          const head = _pendingTurns[0] || null;
          if (!head) {
            // No live turn could own this result — it is the dead generation's late result.
            _lateResultEpoch = 0;
            _clearGraceTimer();
            _queryBusy = false;
            _turnInFlight = false;
            // The dead generation is over — but a NEWER turn may already be in flight
            // (Stop → grace settle → user re-sent → late result of the old turn arrives).
            // Only announce idle when no turn is pending, else we'd kill turn 2's spinner.
            if (_pendingTurns.length === 0) {
              _announceSessionState('idle');
              _clearTurnWatchdog();
              _clearActivity();
            }
            _maybeDrain();
            break;
          }
          // A NEWER generation is in flight: this result is that live turn's own, so fall
          // through to pair it normally — and drop the never-arriving late result's debt.
          _lateResultEpoch = 0;
        }
        const rec = _pendingTurns.shift();
        if (rec && rec === _autoCompact?.turn) _onCompactResult(msg, rec);
        // 502/retry state machine. An error result after observed CLI retries records a
        // retryable _lastFailedTurn (drives the manual [retry] affordance). ANY success
        // unconditionally closes a recorded failure — including a manual retry that
        // succeeds on its first API attempt (apiRetry.count === 0) — and clears
        // _lastFailedTurn; `retryOf` carries the FAILED turn's id (rec.retryOf when this
        // turn is itself a manual retry) because the frontend matches cleanup by it.
        if (rec && !rec.dispatchItem?.internal) {
          const isError = msg.is_error === true || (msg.subtype && msg.subtype !== 'success');
          // User FIFO runs before the hidden continuation. On failure retain
          // the user's later messages, but never silently continue past it.
          if (_autoCompact?.queued && isError) _finishAutoCompact('queued-turn-error');
          if (isError && !rec.interrupted) {
            const status = rec.apiRetry.lastStatus;
            const retryable = rec.apiRetry.count > 0 && (status == null || RETRYABLE_STATUS.has(status));
            _lastFailedTurn = {
              turnId: rec.id, retryable, apiStatus: status,
              attempt: rec.apiRetry.attempt, maxRetries: rec.apiRetry.maxRetries, code: null, ts: Date.now(),
            };
          } else if (!isError && _lastFailedTurn && (rec.apiRetry.count > 0 || rec.retryOf === _lastFailedTurn.turnId)) {
            // recovered only when there IS a recorded failure AND this turn closes it
            // (a manual retry of it — even on its first attempt — or a turn that itself
            // saw CLI retries). A clean success (no _lastFailedTurn) emits nothing; an
            // unrelated later success neither clears the affordance nor spams the frame.
            _broadcast({ type: 'sdk-retry-state', phase: 'recovered', turnId: rec.id, retryOf: rec.retryOf || _lastFailedTurn.turnId, ts: Date.now() });
            _lastFailedTurn = null;
          }
        }
        // An interrupted turn's result is expected to be an error (turn aborted) — don't
        // toast it. Turn-end still fires, matching the PTY Stop-hook semantics.
        if (rec && !rec.interrupted && !rec.dispatchItem?.internal) _notifyTurnError(msg, rec);
        // SDK turn-end signal. Equivalent to Claude Code's Stop hook
        // in CLI mode — fires once per user-prompt response when the whole chain
        // (assistant text + all tool calls + final reply) completes. SDK mode
        // doesn't go through ensureHooks() so this in-process callback is the
        // only way the renderer learns the turn is over. NOTE: deliberately NOT
        // gated on `rec` — the late-result trade-off (see the generation-guard
        // comment above) pairs a dead turn's late result with the live turn, and
        // the live turn's OWN result can then arrive with an empty FIFO; phantom
        // ringing from background tasks is prevented by the task-notification
        // filter above, not by requiring a FIFO record.
        if (_onTurnEnd) {
          // Per-workspace (2026-10): carry the session's own cwd so the server
          // can route turn_end to THIS workspace's SSE scope (SDK mode has no
          // Stop-hook POST, so this callback is the only turn-end producer).
          try { _onTurnEnd({ sessionId: _sessionId, ts: Date.now(), cwd: _cwd,
            // resultText: the authoritative final assistant text from the SDK result message.
            // IM workers (runImSdkMode) have no transcript_path, so the bridge falls back to
            // this when the interceptor live text is empty. Purely additive — existing
            // consumers ignore it.
            resultText: typeof msg.result === 'string' ? msg.result : null }); }
          catch (err) { console.warn('[sdk-manager] onTurnEnd threw:', err?.message); }
        }
        if (rec) _settleTurn(rec);
        // Authoritative loop end for THIS turn — immediate, per-turn (turnId/turnStartedAt
        // correlated), unlike the debounced turn_end above. `is_error`/non-success
        // subtypes distinguish error ends; interrupted turns report their own reason.
        if (rec) {
          const errored = msg.is_error === true || (msg.subtype && msg.subtype !== 'success');
          _emitAgentLoopEnd(rec, rec.interrupted ? 'interrupted' : (errored ? 'error' : 'success'));
        }
        _clearGraceTimer();
        _clearActivity();
        _queryBusy = false;
        _turnInFlight = false;
        // Turn-level spinner clear at result time — immediate, unlike the debounced
        // `turn_end` SSE (voice-pack semantics). Idempotent against a real
        // session_state_changed(idle) arriving before/after. `rec` is passed explicitly:
        // the FIFO head has already shifted, so the default head lookup would stamp this
        // idle with the NEXT turn's id.
        _announceSessionState('idle', rec);
        if (_pendingTurns.length === 0) _clearTurnWatchdog();
        _maybeDrain();
        // Refresh the context-usage panel AFTER the turn fully settles (fire-and-forget,
        // never awaited in this message loop). Placement after settle/drain guarantees a
        // synchronous throw here can't truncate turn settlement. The CLI has now completed
        // the /clear turn, so a fresh read is allowed again.
        _ctxUsageClearPending = false;
        _refreshContextUsage('turn-end');
        break;
      }

      default:
        break;
    }
  }

  /**
   * Surface a failed turn to the Web UI — the wire path persists the failed entry but
   * never signals it, so a dead/errored turn would otherwise look like a hang. The
   * sdk-error frame renders as a persistent dialogue row plus a toast client-side.
   */
  function _notifyTurnError(resultMsg, rec = null) {
    const isError = resultMsg.is_error === true || (resultMsg.subtype && resultMsg.subtype !== 'success');
    if (!isError) return;
    const errs = Array.isArray(resultMsg.errors) && resultMsg.errors.length
      ? resultMsg.errors.join('; ')
      : (typeof resultMsg.result === 'string' && resultMsg.result) || resultMsg.subtype || 'unknown error';
    const retry = rec?.apiRetry || null;
    const status = retry?.lastStatus ?? null;
    const retryable = !!retry?.count && (status == null || RETRYABLE_STATUS.has(status));
    if (_broadcastWs) {
      try { _broadcastWs({ type: 'sdk-error', message: String(errs), turnId: rec?.id || null, retryable, apiStatus: status, attempt: retry?.attempt || 0, maxRetries: retry?.maxRetries || 0, cwd: _cwd, sessionId: _sessionId || null, instanceKey }); } catch (err) { console.warn('[sdk-manager] sdk-error broadcast threw:', err?.message); }
    }
  }

  /**
   * Collect a context-usage snapshot via the Query control surface (`get_context_usage`).
   * Returns { ok:true, snapshot } | { ok:false, reason:'session-inactive'|'control-failed' }.
   * Never throws — the panel is best-effort; failures must not surface as sdk-error toasts.
   *
   * Identity/generation guards (not just a null check): teardown nulls `_activeQuery`, but a
   * subsequent user message lazily rebuilds it into a NEW query object. A late-resolving
   * control promise from the dead generation must not broadcast that session's numbers into
   * the new panel. `generation` additionally rejects a request that outlived a context clear
   * on the SAME query (typed /clear), so its pre-clear numbers are neither retained nor
   * returned. Manual pulls capture the same epoch, and every pull is newest-start-wins so
   * an older response cannot overwrite a newer turn-end snapshot.
   */
  async function _collectContextUsage(trigger, generation, clearEpoch = _ctxUsageClearEpoch) {
    if (_ctxUsageClearPending) return { ok: false, reason: 'session-inactive' };
    const q = _activeQuery;
    if (!q || typeof q.getContextUsage !== 'function') return { ok: false, reason: 'session-inactive' };
    const startSeq = ++_ctxUsageStartSeq;
    let timeoutId;
    try {
      // SDK request() has no built-in timeout — race a bound so a live-but-unresponsive
      // child can't hold the in-flight gate forever. unref so the timer never delays process
      // exit; cleared once the request settles so the handle doesn't linger.
      const timeout = new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('getContextUsage timeout')), CTX_USAGE_TIMEOUT_MS);
        if (timeoutId.unref) timeoutId.unref();
      });
      const usage = await Promise.race([q.getContextUsage(), timeout]);
      if (_activeQuery !== q) return { ok: false, reason: 'session-inactive' }; // stale generation
      // Cleared/superseded while this request was in flight — the numbers describe the
      // PRE-clear context and must not land in the retained snapshot.
      if (generation != null && generation !== _ctxUsageSeq) return { ok: false, reason: 'session-inactive' };
      if (clearEpoch !== _ctxUsageClearEpoch || _ctxUsageClearPending || startSeq !== _ctxUsageStartSeq) return { ok: false, reason: 'session-inactive' };
      // Degenerate resolve (null/undefined/{}) — skip rather than broadcast a usage-less frame.
      if (!usage || typeof usage !== 'object' || Array.isArray(usage) || Object.keys(usage).length === 0) {
        return { ok: false, reason: 'control-failed' };
      }
      _lastContextUsage = { type: 'sdk-context-usage', sessionId: _sessionId, ts: Date.now(), trigger, usage, cwd: _cwd, instanceKey };
      return { ok: true, snapshot: _lastContextUsage };
    } catch (err) {
      reportSwallowed('sdk-manager.context-usage', err);
      return { ok: false, reason: 'control-failed' };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  /**
   * Fire-and-forget refresh for turn-boundary hooks (result / compact_boundary). Never
   * awaited by the message loop. In-flight requests coalesce: a second trigger while one is
   * running queues exactly one rerun. The fetching flag is ALWAYS reset in finally (incl.
   * stale-generation early returns) so the gate can't wedge.
   */
  function _refreshContextUsage(trigger) {
    if (_ctxUsageFetching) { _ctxUsageQueued = true; return; }
    _ctxUsageFetching = true;
    const seq = ++_ctxUsageSeq; // capture this generation; a clear/session switch bumps it
    _collectContextUsage(trigger, seq).then((r) => {
      // A clear/switch landed while this request was in flight: its numbers are from the
      // old generation and must not reach clients (the snapshot write is guarded inside
      // _collectContextUsage for the same reason).
      if (seq !== _ctxUsageSeq) return;
      if (r.ok && _broadcastWs) {
        try { _broadcastWs(r.snapshot); }
        catch (err) { reportSwallowed('sdk-manager.context-usage-broadcast', err); }
      }
    }).finally(() => {
      // Only the generation that set the flag may clear it — a stale request's finally must
      // not clobber a NEWER in-flight request started after a session switch.
      if (seq !== _ctxUsageSeq) return;
      _ctxUsageFetching = false;
      if (_ctxUsageQueued) { _ctxUsageQueued = false; _refreshContextUsage('coalesced'); }
    });
  }

  /**
   * Clear the usage snapshot on a context boundary (session switch / full reset / typed
   * /clear). A usage:null clear frame is emitted when a snapshot was present, and always
   * for an explicit /clear (a synchronization signal even when no snapshot existed).
   * The death path deliberately does NOT clear (same-session resume keeps the last known value,
   * matching _lastInitSnapshot's death behavior).
   */
  function _clearContextUsage(trigger) {
    const had = _lastContextUsage !== null;
    _lastContextUsage = null;
    _ctxUsageSeq++; // invalidate any in-flight generation so its finally can't clear a newer gate
    _ctxUsageClearEpoch++;
    _ctxUsageClearPending = trigger === 'context-cleared';
    _ctxUsageFetching = false;
    _ctxUsageQueued = false;
    if ((had || trigger === 'context-cleared') && _broadcastWs) {
      try { _broadcastWs({ type: 'sdk-context-usage', sessionId: _sessionId, ts: Date.now(), trigger, usage: null, cwd: _cwd, instanceKey }); }
      catch (err) { reportSwallowed('sdk-manager.context-usage-broadcast', err); }
    }
  }

  /**
   * Pull the SDK's supportedCommands() (skill surface: name + description + argumentHint)
   * once per resident-query generation and broadcast it as an `sdk-skills` frame, retained
   * for WS reconnect replay. Fire-and-forget from the init branch — never awaited. Bounded
   * by CTX_USAGE_TIMEOUT_MS; on timeout/rejection/stale generation it reports and broadcasts
   * nothing (clients fall back to /api/skills). Raw commands are passed through; the web
   * client's normalizeSdkCommands does the safe-name filtering.
   */
  function _loadSupportedCommands() {
    const q = _activeQuery;
    if (!q || typeof q.supportedCommands !== 'function') return;
    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('supportedCommands timeout')), CTX_USAGE_TIMEOUT_MS);
      if (timeoutId.unref) timeoutId.unref();
    });
    Promise.race([Promise.resolve().then(() => q.supportedCommands()), timeout]).then((commands) => {
      if (_activeQuery !== q) return; // stale generation (session switch/death) — drop
      // Keep only real skills: supportedCommands() also returns TUI built-ins (/clear,
      // /compact, /model, /usage). When the init frame supplied a skills allowlist, filter
      // by it (name, plugin:skill, or :suffix). No allowlist → pass through (conservative).
      let filtered = Array.isArray(commands) ? commands : [];
      if (Array.isArray(_initSkills) && _initSkills.length > 0) {
        const allow = new Set();
        for (const s of _initSkills) {
          if (typeof s !== 'string' || !s) continue;
          allow.add(s);                       // exact (name or plugin:skill)
          const idx = s.lastIndexOf(':');
          if (idx >= 0) allow.add(s.slice(idx + 1)); // :suffix form → bare name
        }
        filtered = filtered.filter(c => c && (allow.has(c.name)
          || (typeof c.name === 'string' && allow.has(c.name.replace(/^plugin.*:/, '')))));
      }
      _lastSkillsSnapshot = {
        type: 'sdk-skills',
        sessionId: _sessionId || null,
        ts: Date.now(),
        cwd: _cwd,
        instanceKey,
        commands: filtered,
      };
      if (_broadcastWs) {
        try { _broadcastWs(_lastSkillsSnapshot); }
        catch (err) { reportSwallowed('sdk-manager.skills-broadcast', err); }
      }
    }).catch((err) => {
      reportSwallowed('sdk-manager.supported-commands', err);
    }).finally(() => {
      if (timeoutId) clearTimeout(timeoutId);
    });
  }

  /**
   * Collect an MCP-server-status snapshot via the Query control surface (`mcp_status`).
   * Returns { ok:true, snapshot } | { ok:false, reason:'session-inactive'|'control-failed' }.
   * Never throws — the panel is best-effort; failures must not surface as sdk-error toasts.
   *
   * Mirrors _collectContextUsage with ONE inversion: mcpServerStatus() resolves to an ARRAY
   * (McpServerStatus[]), so the degenerate guard accepts any array — an EMPTY array is a
   * legitimate "no MCP servers configured" result that must be broadcast, not a failure —
   * and rejects non-arrays. Same identity guard (stale-generation) and 10s timeout bound.
   */
  async function _collectMcpStatus(trigger) {
    const q = _activeQuery;
    if (!q || typeof q.mcpServerStatus !== 'function') return { ok: false, reason: 'session-inactive' };
    let timeoutId;
    try {
      const timeout = new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('mcpServerStatus timeout')), CTX_USAGE_TIMEOUT_MS);
        if (timeoutId.unref) timeoutId.unref();
      });
      const servers = await Promise.race([q.mcpServerStatus(), timeout]);
      if (_activeQuery !== q) return { ok: false, reason: 'session-inactive' }; // stale generation
      // Degenerate resolve (non-array) — skip rather than broadcast a malformed frame.
      if (!Array.isArray(servers)) return { ok: false, reason: 'control-failed' };
      _lastMcpStatus = { type: 'sdk-mcp-status', sessionId: _sessionId, ts: Date.now(), trigger, servers, cwd: _cwd };
      return { ok: true, snapshot: _lastMcpStatus };
    } catch (err) {
      reportSwallowed('sdk-manager.mcp-status', err);
      return { ok: false, reason: 'control-failed' };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  /**
   * Clear the MCP-status snapshot on a session boundary (switch / full reset). Broadcasts a
   * servers:null clear frame ONLY when a snapshot was present. No seq bump — there is no
   * in-flight gate to invalidate; the identity guard already covers the stale case. The
   * death path deliberately does NOT clear (same-session resume keeps the last known value).
   */
  function _clearMcpStatus(trigger) {
    const had = _lastMcpStatus !== null;
    _lastMcpStatus = null;
    if (had && _broadcastWs) {
      try { _broadcastWs({ type: 'sdk-mcp-status', sessionId: _sessionId, ts: Date.now(), trigger, servers: null, cwd: _cwd, instanceKey }); }
      catch (err) { reportSwallowed('sdk-manager.mcp-status-broadcast', err); }
    }
  }

  /**
   * canUseTool callback — handles AskUserQuestion + permission approval.
   *
   * Check order mirrors perm-bridge.js precedence:
   *   1. npm-publish hard gate — forced through the perm approval branch even in
   *      bypassPermissions mode (perm-bridge.js's bypass exemption equivalent);
   *   2. bypass early-allow — bypass auto-approves everything else, but NEVER
   *      short-circuits the ExitPlanMode/AskUserQuestion interactive branches;
   *   4. the three regular branches (plan / ask / perm).
   */
  async function _handleCanUseTool(toolName, input, options, ctx = null) {
    const id = options?.toolUseID || `sdk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    // Ephemeral-turn override (scheduled-task spawn): the approval payloads below carry
    // the ephemeral run's own sessionId (tracked in ctx as the init/result messages
    // stream in), NOT this host session's `_sessionId` — otherwise the pending modal is
    // attributed to the host's conversation. Frontend dismiss matches on `id` only, so
    // the host's sessionId stays untouched on the dismiss path.
    const effSessionId = () => (ctx && ctx.sessionId) || _sessionId || null;
    // Origin marker (security P2-1): an ephemeral/scheduled-task run's approval modal must
    // be identifiable as coming from an unattended task, not the user's live conversation.
    const origin = ctx ? { origin: 'scheduled-task' } : {};
    // Approval-id tracking happens inside _waitForApproval (only reached when a tool truly
    // parks for user input) so auto-allowed tools don't grow ctx.approvalIds unboundedly.

    // 1. npm publish is not auto-allowed by default, even under --d (safety floor) —
    // the only exception is the explicit full auto-approve tier (-2) resolved in the
    // perm branch below.
    const isPublish = isPublishCommand(toolName, input);

    // 2. Bypass mode auto-approves everything except publish and the two
    // interactive tools — those keep their UI channels so a forwarded
    // ExitPlanMode/AskUserQuestion still reaches the user.
    if (_permissionMode === 'bypassPermissions' && !isPublish
      && toolName !== 'ExitPlanMode' && toolName !== 'AskUserQuestion') {
      return { behavior: 'allow', updatedInput: input };
    }

    if (toolName === 'ExitPlanMode') {
      if (_runWaterfallHook) {
        try {
          const hookResult = await _runWaterfallHook('onPlanRequest', { id, input, mode: 'sdk' });
          if (hookResult.approve !== undefined) {
            if (hookResult.approve === false) {
              return { behavior: 'deny', message: hookResult.feedback || 'Plugin rejected the plan' };
            }
            return { behavior: 'allow', updatedInput: input };
          }
        } catch (err) { reportSwallowed('sdk-manager.waterfall.plan', err); }
      }
      // Server-side auto-approve countdown (armed from request arrival, wall-clock):
      // the pending frame carries the absolute deadline so clients render the remaining
      // time instead of arming their own full-length timer; the server resolves the
      // approval itself at deadline + 1s buffer when no client answered.
      // Unattended scheduled-task runs (ctx != null → origin 'scheduled-task') are exempt
      // from the server-side auto-approve fallback — with no human watching, an ephemeral
      // run must wait for a decision (5-min deny), symmetric to the npm-publish floor below.
      const planAuto = ctx ? { enabled: false } : computeAutoApprove('plan', _cwd);
      // Always stamp autoApproveSeconds (0 = server says OFF): the client's local pref
      // can disagree with the fork-resolved server value, and absence would make the
      // client fall back to its own countdown and defeat a fork-level off.
      const planPayload = { type: 'sdk-plan-pending', id, input, cwd: _cwd, sessionId: effSessionId(), instanceKey, ...origin,
        autoApproveSeconds: planAuto.enabled ? planAuto.seconds : 0,
        ...(planAuto.enabled ? { autoApproveAt: planAuto.autoApproveAt } : {}) };
      if (_broadcastWs) {
        _broadcastWs(planPayload);
      }
      const result = await _waitForApproval(id, 5 * 60 * 1000, 'plan', planPayload, options?.signal, ctx, planAuto);
      if (result === null) {
        return { behavior: 'deny', message: 'Timeout waiting for plan approval' };
      }
      // cancel sentinel guard: cancelApproval shares the _pendingApprovals Map; if an
      // ask-cancel collides with a plan id (the kind tag already guards this, but the sentinel
      // guard is kept as defensive depth), it must not fall through to allow.
      if (result && typeof result === 'object' && result.__cancelled__ === true) {
        return { behavior: 'deny', message: result.reason || 'User aborted' };
      }
      if (typeof result === 'object' && result.approve === false) {
        return { behavior: 'deny', message: result.feedback || 'User rejected the plan' };
      }
      return { behavior: 'allow', updatedInput: input };
    }

    if (toolName === 'AskUserQuestion') {
      if (_runWaterfallHook) {
        try {
          const hookResult = await _runWaterfallHook('onAskRequest', { id, questions: input.questions, mode: 'sdk' });
          if (hookResult.answers) {
            return { behavior: 'allow', updatedInput: { questions: input.questions, answers: hookResult.answers } };
          }
        } catch (err) { reportSwallowed('sdk-manager.waterfall.ask', err); }
      }
      // 24h — same source as the hook path (server.js ASK_HOOK_TIMEOUT_MS), honoring the
      // "GUI effectively has no timeout" promise. The actual constant lives in
      // server/lib/ask/ask-constants.js.
      const askTimeoutMs = ASK_TIMEOUT_MS;
      const askStartedAt = Date.now();
      // Server-side hosting ("问答题自动托管"): approvalModal.askAutoAnswerMinutes
      // (0 = instant, N = N minutes) answers the ask at the wall-clock deadline even
      // with no browser connected. Unlike plan/perm this deliberately applies to
      // unattended scheduled-task runs (ctx != null): hosting is opt-in (default off)
      // and the 0-minute tier exists precisely for those flows — without it an
      // ephemeral run would hang the full 24h. The pick prefers the first option
      // carrying a localized "Recommended" marker, else the first option.
      const askAuto = computeAskAutoAnswer(_cwd);
      const askAutoAnswers = askAuto.enabled ? pickAutoAnswers(input.questions) : null;
      const askHosting = askAuto.enabled && !!askAutoAnswers;
      const askPayload = { type: 'sdk-ask-pending', id, questions: input.questions, startedAt: askStartedAt, timeoutMs: askTimeoutMs, cwd: _cwd, sessionId: effSessionId(), instanceKey, ...origin,
        // Always stamp the hosting fields (null when off) so a client whose global pref
        // disagrees with the fork-resolved server value never re-arms locally.
        ...replayAskAutoAnswerFields(askHosting ? askAuto : null, false) };
      if (_broadcastWs) {
        _broadcastWs(askPayload);
      }
      const answers = await _waitForApproval(id, askTimeoutMs, 'ask', askPayload, options?.signal, ctx,
        askHosting ? askAuto : null, askHosting ? askAutoAnswers : undefined);
      if (answers === null) {
        return { behavior: 'deny', message: 'Timeout waiting for user answer' };
      }
      // cancel sentinel: the { __cancelled__: true, reason } injected by cancelApproval via
      // _waitForApproval. Equivalent to terminal Claude Code's onAbort path — the SDK package
      // turns this deny into tool_result.is_error=true before injecting it into the
      // transcript, so the next request's transcript closes and the session does not wedge.
      // The [cc-viewer:cancel] prefix is a protocol-level sentinel — toolResultBuilder.js uses
      // prefix matching to tell cancelled vs rejected apart.
      if (answers && typeof answers === 'object' && answers.__cancelled__ === true) {
        return { behavior: 'deny', message: '[cc-viewer:cancel] ' + (answers.reason || 'User aborted') };
      }
      return { behavior: 'allow', updatedInput: { questions: input.questions, answers } };
    }

    // Tools that need explicit user approval via Web UI (mutating or external access).
    // The six-tool set is shared with the PTY perm-bridge via approval-policy.js.
    if (!APPROVAL_TOOLS.has(toolName)) {
      // Read/Glob/Grep outside the session cwd would still hit Claude Code's own ask
      // rules even if we allow here. Only add a session-level directory grant when the
      // user has enabled auto-approval; otherwise the plain allow still stands but the
      // directory is not trusted for subsequent calls.
      if (toolName === 'Read' || toolName === 'Glob' || toolName === 'Grep') {
        const prefs = readPrefsRaw();
        const shouldGrantDir = isAutoApproveEnabledValue(prefs.autoApproveSeconds);
        const sessionCwd = _cwd || process.env.CCV_PROJECT_DIR;
        if (sessionCwd && shouldGrantDir) {
          let targetDir = null;
          if (toolName === 'Read' && typeof input?.file_path === 'string') {
            targetDir = _pathDirname(_pathResolve(input.file_path));
          } else if ((toolName === 'Glob' || toolName === 'Grep') && typeof input?.pattern === 'string') {
            targetDir = input.path ? _pathResolve(input.path) : _pathResolve(sessionCwd);
          }
          if (targetDir) {
            const root = _pathResolve(sessionCwd);
            if (!(targetDir === root || targetDir.startsWith(root + _pathSep))) {
              if (!isOverTrustDir(targetDir)) {
                return {
                  behavior: 'allow',
                  updatedInput: input,
                  updatedPermissions: [
                    { type: 'addDirectories', directories: [targetDir], destination: 'session' },
                  ],
                };
              }
            }
          }
        }
      }
      return { behavior: 'allow', updatedInput: input };
    }

    // Permission approval for mutating tools
    const suggestions = options?.suggestions;
    if (_runWaterfallHook) {
      try {
        const hookResult = await _runWaterfallHook('onPermRequest', { id, toolName, input, mode: 'sdk' });
        if (hookResult.decision === 'allow') {
          const response = { behavior: 'allow', updatedInput: input };
          if (hookResult.allowSession && Array.isArray(suggestions) && suggestions.length > 0) {
            response.updatedPermissions = suggestions;
          }
          return response;
        }
        if (hookResult.decision === 'deny') {
          return { behavior: 'deny', message: 'Plugin denied' };
        }
        // unknown decision → fall through to normal approval flow
      } catch (err) { reportSwallowed('sdk-manager.waterfall.perm', err); }
    }
    // npm publish is a hard safety floor: it must wait for a HUMAN decision at
    // every tier EXCEPT the explicit full auto-approve (-2, 完全免审批), which
    // opts into letting high-risk commands through (intended for isolated
    // containers). Same exemption for unattended scheduled-task runs (ctx != null)
    // — those never auto-approve at any tier.
    const permComputed = computeAutoApprove('perm', _cwd);
    const permAuto = (ctx || (isPublish && permComputed.seconds !== AUTO_APPROVE_FULL))
      ? { enabled: false }
      : permComputed;
    const permPayload = { type: 'perm-hook-pending', id, toolName, input, cwd: _cwd, sessionId: effSessionId(), instanceKey, ...origin,
      autoApproveSeconds: permAuto.enabled ? permAuto.seconds : 0,
      ...(permAuto.enabled ? { autoApproveAt: permAuto.autoApproveAt } : {}) };
    if (_broadcastWs) {
      _broadcastWs(permPayload);
    }

    const result = await _waitForApproval(id, 5 * 60 * 1000, 'perm', permPayload, options?.signal, ctx, permAuto);
    if (result === null) {
      return { behavior: 'deny', message: 'Timeout waiting for user approval' };
    }
    // cancel sentinel guard: same as the plan branch — prevents a cancelApproval colliding
    // with a perm id from wrongly allowing
    if (result && typeof result === 'object' && result.__cancelled__ === true) {
      return { behavior: 'deny', message: result.reason || 'User aborted' };
    }
    const decision = typeof result === 'object' ? result.decision : result;
    const allowSession = typeof result === 'object' && result.allowSession;
    if (decision === 'deny') {
      return { behavior: 'deny', message: 'User denied via cc-viewer' };
    }
    const response = { behavior: 'allow', updatedInput: input };
    if (allowSession && Array.isArray(suggestions) && suggestions.length > 0) {
      response.updatedPermissions = suggestions;
    }
    return response;
  }

  /**
   * Broadcast a modal-dismiss for a pending approval that ended WITHOUT a user answer
   * (timeout / session teardown / CLI-side abort). Maps to the close types the web
   * clients already handle by id:
   *   ask → 'sdk-ask-timeout' (askFlowController), plan → 'sdk-plan-resolved',
   *   perm → 'perm-hook-timeout' (same type the PTY hook path emits).
   * Deliberately NOT routed through sdk-adapter's sdkApprovalCloseType: that maps ask →
   * 'ask-hook-cancelled', whose handler flushes the user message parked behind the ask —
   * wrong for a timeout/dismiss. Frontend handlers match on `id` only; extra fields are inert.
   */
  function _broadcastApprovalDismiss(kind, id, reason) {
    if (!_broadcastWs) return;
    const type = kind === 'ask' ? 'sdk-ask-timeout'
      : kind === 'plan' ? 'sdk-plan-resolved'
      : 'perm-hook-timeout';
    try {
      _broadcastWs({ type, id, reason, cwd: _cwd, sessionId: _sessionId || null, instanceKey });
    } catch (err) { console.warn('[sdk-manager] approval-dismiss broadcast threw:', err?.message); }
  }

  function _waitForApproval(id, timeoutMs, kind, replay = null, signal = null, ctx = null, autoMeta = null, autoValue = undefined) {
    // Record the id on the ephemeral run's ctx ONLY when it actually parks (the three
    // callers below sit after every auto-allow/hard-deny early-return, so an auto-allowed
    // tool never lands here) — keeps ctx.approvalIds bounded (review P3: no unbounded growth).
    if (ctx && Array.isArray(ctx.approvalIds)) ctx.approvalIds.push(id);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const cur = _pendingApprovals.get(id);
        if (cur?.auto) cancelAutoApproveState(cur.auto);
        _pendingApprovals.delete(id);
        // Close the modal on every client — a silent deny would leave it hanging forever.
        _broadcastApprovalDismiss(kind, id, 'timeout');
        resolve(null);
        _rearmWatchdogAfterApprovalSettled();
      }, timeoutMs);
      const entry = {
        kind,  // 'ask' | 'plan' | 'perm' — lets cancelApproval distinguish types so an
        // ask-cancel does not collide with a plan/perm id
        replay,  // exact broadcast payload announced to clients — replayed to a fresh WS connection
        startedAt: Date.now(),
        timeoutMs,
        // Durable auto-approve cancellation: a client cancel marks this and clears the
        // server fallback timer, the approval stays pending for a manual decision, and
        // the flag is replayed to fresh clients so they never re-arm the countdown.
        autoCancelled: false,
        auto: null,
        resolve: (value) => {
          clearTimeout(timer);
          const cur = _pendingApprovals.get(id);
          if (cur?.auto) cancelAutoApproveState(cur.auto);
          _pendingApprovals.delete(id);
          resolve(value);
          _rearmWatchdogAfterApprovalSettled();
        },
      };
      _pendingApprovals.set(id, entry);
      // Arm the server-side fallback AFTER the entry is in the map: instant (-1 for
      // plan, -1/-2 for perm, 0 minutes for ask hosting) fires synchronously and resolves
      // through the same first-wins wrapper. Ask hosting arms its own state factory (minute
      // semantics) and resolves the pre-picked answers map; plan/perm keep the generic
      // auto-approve state. A null autoValue (no selectable option) never reaches here —
      // the ask caller passes autoMeta only when answers were actually picked, otherwise
      // resolve(null) would be misread as the timeout/deny path.
      if (autoMeta?.enabled) {
        const fireResolveValue = autoValue !== undefined
          ? autoValue
          : (kind === 'plan' ? { approve: true, feedback: '' } : { decision: 'allow' });
        const fireResolvedType = kind === 'ask' ? 'sdk-ask-resolved' : (kind === 'plan' ? 'sdk-plan-resolved' : 'perm-hook-resolved');
        const fireReason = kind === 'ask' ? 'auto-answered' : 'auto-approved';
        entry.auto = (kind === 'ask' ? createAskAutoAnswerState : createAutoApproveState)(autoMeta, () => {
          const p = _pendingApprovals.get(id);
          if (!p || p.autoCancelled) return;
          p.resolve(fireResolveValue);
          try {
            _broadcastWs?.({ type: fireResolvedType, id, reason: fireReason, cwd: _cwd, sessionId: (ctx && ctx.sessionId) || _sessionId || null, instanceKey });
          } catch (err) { reportSwallowed('sdk-manager.auto-approve-broadcast', err); }
        });
      }
      // CLI-side abort of the in-flight control request (e.g. interrupt while the modal is
      // open): settle through the same first-wins path as a timeout so the promise resolves
      // to deny and the modal closes everywhere. { once: true } prevents listener leaks.
      if (signal && typeof signal.addEventListener === 'function') {
        if (signal.aborted) {
          const pending = _pendingApprovals.get(id);
          if (pending) { _broadcastApprovalDismiss(kind, id, 'aborted'); pending.resolve(null); }
        } else {
          signal.addEventListener('abort', () => {
            const pending = _pendingApprovals.get(id);
            if (pending) { _broadcastApprovalDismiss(kind, id, 'aborted'); pending.resolve(null); }
          }, { once: true });
        }
      }
    });
  }

  /**
   * Resolve a pending canUseTool approval.
   * Called by server.js when a WS message arrives.
   */
  function _resolveApproval(id, value) {
    const pending = _pendingApprovals.get(id);
    if (pending) {
      pending.resolve(value);
      return true;
    }
    return false;
  }

  /**
   * Snapshot of pending approvals for WS-reconnect replay (server.js connection
   * handler). Returns [ { id, kind, replay, startedAt, timeoutMs } ] with remaining
   * time computed at call time; entries already past their timeout are excluded.
   * The resolve closures are deliberately not exposed.
   */
  function _getPendingApprovals() {
    const now = Date.now();
    const out = [];
    for (const [id, p] of _pendingApprovals) {
      const remaining = (p.timeoutMs ?? 0) - (now - (p.startedAt ?? now));
      if (remaining <= 0) continue;
      out.push({
        id, kind: p.kind || null, replay: p.replay || null, remainingMs: remaining,
        // Ask hosting replays under its own field names (autoAnswerAt/…) — an ask
        // entry must never advertise autoApproveAt (plan/perm-only contract, pinned
        // by sdk-manager-auto-approve.test.js).
        ...(p.kind === 'ask'
          ? replayAskAutoAnswerFields(p.auto, p.autoCancelled)
          : replayAutoApproveFields(p.auto, p.autoCancelled)),
      });
    }
    return out;
  }

  /**
   * Cancel the SERVER-SIDE auto-approve / hosting countdown for a pending plan/perm/ask
   * approval (client clicked the countdown-cancel button). Unlike cancelApproval this does NOT
   * resolve the approval — it stays pending for a manual decision; only the fallback
   * timer is destroyed and the cancelled flag is replayed to fresh clients so they
   * never re-arm. Returns true when the id matched a pending approval of that kind
   * (even on a repeat cancel — the state change is durable while pending); false when
   * nothing matched (caller falls back to the legacy relay-only behavior).
   * For ask specifically, false is also returned when no hosting timer was armed
   * (hosting off / no selectable option) so the caller can fall through to the
   * PTY-hook entry.
   */
  function _autoCancelApproval(id, kind) {
    if (kind !== 'plan' && kind !== 'perm' && kind !== 'ask') return false;
    const pending = _pendingApprovals.get(id);
    // A kind-collision (the id belongs to a plan/perm pending) must NOT be treated as
    // handled: return false so the caller falls through to the PTY-hook entry, which may
    // legitimately own that ask id. Without this the hosting cancel is silently dropped.
    if (!pending || pending.kind !== kind) return false;
    // Ask with no armed hosting timer: nothing to cancel, but the durable latch is still
    // stamped (harmless) and the caller falls through to relay the broadcast so sibling
    // tabs stop their countdown.
    if (kind === 'ask' && !pending.auto) return false;
    const first = kind === 'ask' ? cancelAskAutoAnswerState(pending) : cancelAutoApproveState(pending);
    if (first && _broadcastWs) {
      try {
        _broadcastWs({ type: kind === 'plan' ? 'sdk-plan-auto-cancel' : (kind === 'ask' ? 'ask-auto-cancel' : 'perm-hook-auto-cancel'), id, cwd: _cwd, sessionId: _sessionId || null, instanceKey });
      } catch (err) { reportSwallowed('sdk-manager.auto-cancel-broadcast', err); }
    }
    return true;
  }

  /**
   * Cancel a pending canUseTool approval — used by ask-cancel WS handler
   * (user clicked Cancel button or typed-interrupt in input bar).
   *
   * Not equivalent to resolveApproval(id, null): null already occupies the timeout semantics
   * in _waitForApproval. Here we resolve a { __cancelled__: true, reason } sentinel so
   * canUseTool takes the deny branch rather than allow (see the _handleCanUseTool
   * AskUserQuestion block).
   *
   * kind check: the ask-cancel protocol only applies to ask-type approvals. Colliding with a
   * plan / perm id returns false and is not handled — so a cancel-ask signal cannot be
   * mistaken for "the user rejected the plan", which would write a wrong reason into the
   * model context.
   *
   * Shares the same _pendingApprovals Map and the same first-wins atomic guard
   * (pending.resolve clearTimeout + delete) as resolveApproval, so a cancel racing an answer
   * is a no-op for whichever arrives second.
   */
  function _cancelApproval(id, reason) {
    const pending = _pendingApprovals.get(id);
    if (!pending) return false;
    if (pending.kind && pending.kind !== 'ask') return false;
    pending.resolve({ __cancelled__: true, reason: typeof reason === 'string' ? reason : 'User aborted' });
    return true;
  }

  /**
   * Cancel all in-flight approvals (else their canUseTool promises stay parked and the
   * timeout timers leak, and clients keep a ghost approval modal open).
   *
   * Returns the list of approvals that were pending (`[{ id, kind }]`) so the caller
   * (server.js) can broadcast modal-close messages to every client. Always an array.
   */
  function _cancelAllApprovals() {
    const cancelled = Array.from(_pendingApprovals, ([id, pending]) => ({ id, kind: pending.kind || null }));
    for (const { id } of cancelled) {
      _pendingApprovals.get(id)?.resolve(null);
    }
    _pendingApprovals.clear();
    return cancelled;
  }

  /** Backstop: if no result shows up within the grace window after an interrupt, settle
   * the head turn (keeping _queryBusy from wedging forever) and mark the generation
   * suspect — the CLI never answered our Stop, so the child may be wedged. The actual
   * teardown is deferred to the next push (_startTurn) so we never SIGTERM a child that
   * was merely slow to unwind; the rebuild resumes _sessionId. A tombstone discards the
   * late result if it ever arrives. */
  function _armSettleGrace() {
    _clearGraceTimer();
    _settleGraceTimer = setTimeout(() => {
      _settleGraceTimer = null;
      const rec = _pendingTurns[0];
      if (!rec || !rec.interrupted) return;
      console.warn('[sdk-manager] no result within interrupt grace — settling the turn and marking the generation suspect');
      _finishAutoCompact('interrupt-timeout');
      _lateResultEpoch = rec.epoch; // discard this generation's late result, never a later turn's
      _pendingTurns.shift();
      _settleTurn(rec);
      _emitAgentLoopEnd(rec, 'interrupt-timeout');
      _queryBusy = false;
      _suspectGeneration = true;
      // The CLI never answered the interrupt — no result is coming, so clear the
      // spinner here rather than waiting on a dead signal.
      _announceSessionState('idle', rec);
      _clearActivity();
      if (_pendingTurns.length === 0) _clearTurnWatchdog();
      _maybeDrain();
    }, INTERRUPT_GRACE_MS);
    if (_settleGraceTimer.unref) _settleGraceTimer.unref();
  }

  /** Lost-result backstop: the CLI announced session_state_changed('idle') (turn over,
   * tools included) but never produced a result message for our pending FIFO. Give the
   * result a short grace to arrive (frame ordering at turn end is not guaranteed), then
   * settle as a retryable failure — without this _queryBusy would wedge forever now that
   * the fixed silence watchdog is gone. */
  function _armLostResultBackstop() {
    const GRACE_MS = 5000;
    // Capture the pending turn at arm time and re-verify identity at fire time: a stale
    // backstop from turn A must never settle turn B (which may be parked on the SAME idle
    // state). The interrupt-grace path owns user-cancelled turns — skip those here.
    const armedRec = _pendingTurns[0] || null;
    const armedSeq = _inboundMsgSeq; // any message arriving after arming bumps this
    _lostResultTimer = setTimeout(() => {
      _lostResultTimer = null;
      const rec = _pendingTurns[0];
      if (!rec || rec !== armedRec || rec.interrupted) return;   // stale arm / different turn / user-cancelled
      if (_queryBusy === false) return;
      if (_lastSessionState !== 'idle') return; // a newer turn started running — not lost
      // Mitigation for the uncorrelatable-idle hazard: if the accepted idle actually
      // belonged to the PREVIOUS turn (the new turn's `running` landed first, so
      // cliStateSeen was already true and the gate passed it), the head turn may still
      // be alive. A message arriving after arming proves the head turn is producing
      // work — not lost. Disarm rather than convict it as turn-stuck. (armedSeq is read
      // inside _processMessage, BEFORE the drain loop increments the seq for the very
      // idle that armed us — so exactly ONE bump is expected from the arming message;
      // anything beyond it is post-arm activity.)
      if (_inboundMsgSeq > armedSeq + 1) return;
      console.warn('[sdk-manager] session idle but a turn result never arrived — settling as lost result');
      // Mark the head turn's epoch as owing a result: without it a late result would
      // consume the NEXT turn's FIFO record (settling it early and mispairing turn-end).
      // Binding to the epoch (not a count) is the fix for the swallowed-next-result bug —
      // this result never arriving must not let the debt outlive its generation.
      if (_pendingTurns[0]) _lateResultEpoch = _pendingTurns[0].epoch;
      const lostRecs = [..._pendingTurns];
      _settleAllTurns();
      _clearActivity();
      for (const r of lostRecs) _emitAgentLoopEnd(r, 'lost-result');
      const retryable = !rec.dispatchItem?.internal && !!(_sessionId || _launchResume);
      _lastFailedTurn = {
        turnId: rec.id || null, retryable, apiStatus: rec.apiRetry?.lastStatus ?? null,
        attempt: rec.apiRetry?.attempt || 0, maxRetries: rec.apiRetry?.maxRetries || 0,
        code: 'turn-stuck', ts: Date.now(),
      };
      _notifyQueryError(new Error('The turn ended without a result; you can retry it.'), {
        code: 'turn-stuck', retryable, turnId: rec.id || null,
      });
      _maybeDrain();
    }, GRACE_MS);
    if (_lostResultTimer.unref) _lostResultTimer.unref();
  }

  function _clearLostResultBackstop() {
    if (_lostResultTimer) { clearTimeout(_lostResultTimer); _lostResultTimer = null; }
  }

  /**
   * Interrupt the current turn (user clicked the Stop button) while KEEPING the
   * session alive: the resident query is a streaming-input session, so interrupt()
   * is a real control request — the CLI aborts the current turn and synthesizes an
   * error result for it, and the conversation (and child process) survives.
   *
   * Contrast with `stopSession()` below, which is the hard process-exit cleanup
   * that also nulls `_sessionId` (loses conversation continuity).
   *
   * Stop KEEPS queued messages (product decision, matching the web UX where queued bubbles
   * stay parked after Stop): `_suppressDrain` stops the result-driven drain from running
   * them right after the interrupt; the park lifts when a fresh user message / send-now
   * starts a new turn. The queue-state broadcast lets clients keep their bubbles.
   *
   * Returns the list of approvals that were pending at interrupt time
   * (`[{ id, kind }]`) so the caller (server.js) can broadcast modal-close
   * messages to every client. Always an array (empty when nothing was pending).
   *
   * `keepDispatch` is set only by send-now's own preemption: the dispatching item it
   * just selected must survive this interrupt. A user Stop (no options) parks the whole
   * backlog, so a selected-but-not-yet-started item returns to the queue head and its
   * bubble becomes actionable again. An item whose _startTurn is already running cannot
   * be recalled (the push is synchronous once construction resolves), so it stays put.
   */
  function _interruptTurn({ keepDispatch = false } = {}) {
    if (!keepDispatch) _finishAutoCompact('stop');
    const cancelled = _cancelAllApprovals();
    const q = _activeQuery;
    // Key off the sticky in-flight flag, not the FIFO: the grace/watchdog force-settle
    // paths drain _pendingTurns while the CLI-side turn may still be running — keying on
    // the FIFO length would make a second Stop silently skip the interrupt request.
    if (q && _turnInFlight) {
      _turnInFlight = false; // don't send duplicate interrupts while the abort unwinds
      if (_pendingTurns.length > 0) _pendingTurns[0].interrupted = true;
      if (typeof q.interrupt === 'function') {
        try {
          // A reject here (e.g. the control request can't reach a dying child) is NOT a
          // death signal — only the iterator ending is. Report and move on.
          q.interrupt().catch((err) => reportSwallowed('sdk-manager.interrupt', err));
        } catch (err) { reportSwallowed('sdk-manager.interrupt', err); }
      }
      _armSettleGrace();
    }
    if (_dispatching && !_dispatchingStarting && !keepDispatch) {
      _unshiftBack(_dispatching);
      _dispatching = null;
      _persistQueue(); // Stop parks the backlog — the dispatch item rejoins its list
    }
    _suppressDrain = true;
    _broadcastQueueState();
    return cancelled;
  }

  /**
   * Send-now on a queued bubble: move this message into the single dispatching slot and
   * make it the next turn. While busy it interrupts the running turn first, then the
   * result-driven drain starts the dispatching item as soon as the abort settles. While
   * idle (parked queue after Stop) it runs immediately. Both paths share _startDispatch's
   * lifecycle: the bubble stays in the snapshot as 'dispatching' (disabled) until
   * _startTurn accepts it; a pre-push failure restores it to the queue.
   *
   * Only ONE item may be in flight through that lifecycle: a second send-now (including a
   * repeat click on the same bubble) is rejected — it must not fire a second interrupt or
   * reorder the selected item. The current snapshot is re-broadcast so stale clients
   * converge on the disabled state. Removing the dispatching bubble is rejected for the
   * same reason; other queued bubbles remain removable.
   *
   * Known semantic: if the FIRST turn is interrupted before its system/init message was
   * processed, `_sessionId` is still null and the prioritized message starts a fresh session
   * (the aborted first turn is not resumable) — same as Stop-then-send on turn one.
   *
   * Returns the cancelled-approvals list (same shape as interruptTurn) so server.js can
   * close approval modals on all clients.
   */
  function _sendQueuedNow(id) {
    if (_dispatching && !_dispatching.internal) {
      // The slot already owns the interrupt/drain window. Re-broadcast for convergence
      // (a client may still render the bubble as actionable), but do not act twice.
      _broadcastQueueState();
      return [];
    }
    // A restored (restart-parked) item is sent now by moving it into the dispatch slot. SDK
    // items carry no per-item anchor — the routing identity IS this session, so no re-anchor
    // is needed (the session already resolved to the cwd the user is viewing).
    let item = null;
    let fromRestored = false;
    const rIdx = _restored.findIndex((it) => it.id === id);
    if (rIdx >= 0) { item = _restored.splice(rIdx, 1)[0]; fromRestored = true; }
    else {
      const idx = _messageQueue.findIndex((it) => it.id === id && (!it.internal || _autoCompact?.commandId === id));
      if (idx < 0) {
        _broadcastQueueState();
        return []; // unknown / already dispatched — converge stale clients, never interrupt
      }
      item = _messageQueue.splice(idx, 1)[0];
    }
    // Only a valid user selection can preempt an internal slot. An old
    // bubble id from another client must leave the compact untouched.
    if (!item.internal) _finishAutoCompact('send-now');
    if (fromRestored) { delete item.restoredUncertain; item._restoredOrigin = true; }
    _dispatching = item;
    _persistQueue(); // item left its list into the dispatch slot
    // Send-now ALWAYS means "run this now" — lift a Stop-park even when the aborted turn's
    // unwind is still in flight (_queryBusy still true). Without this, the drain's
    // `!_suppressDrain` condition would exit with the item parked in the slot → silent loss.
    _suppressDrain = false;

    if (_queryBusy) {
      // The interrupt broadcasts the snapshot itself (including this dispatching item).
      const cancelled = _interruptTurn({ keepDispatch: true });
      _suppressDrain = false; // send-now overrides the Stop-park interruptTurn just set
      return cancelled;
    }

    // Parked queue, idle session: same lifecycle as automatic drain — announce the
    // dispatching state before starting, then let _startDispatch commit/restore it.
    _broadcastQueueState();
    _startDispatch();
    return [];
  }

  /**
   * Legacy forced injection only: skips the idle gate and directly "enqueues one + send-now immediately",
   * equivalent to the user manually sending now — after interrupting the current turn (q.interrupt), drain pushes this item out as the next turn.
   * Reuses _sendQueuedNow's full lifecycle (occupies the dispatch slot / _interruptTurn / _suppressDrain reset),
   * avoiding the naive "interrupt + sendUserMessage" combination getting the message stuck in the queue (_interruptTurn sets
   * _suppressDrain=true, and busy enqueue does not reset it). Returns _sendQueuedNow's result (the cancelled list).
   */
  function _forceSendUserMessage(text) {
    if (!_query) throw new Error('Agent SDK not available');
    // The dispatch slot is owned by another in-flight send-now/drain: forcing now would have to
    // preempt THAT, which the queue model forbids. Enqueue-then-send-now would silently park the
    // /compact at the FIFO tail and still look like a success upstream (the "fake success" the
    // rollback path exists to prevent). Fail fast so the caller reports a real, retryable failure.
    if (_dispatching) {
      const err = new Error('force-send while another message is dispatching');
      err.code = 'busy';
      throw err;
    }
    const item = _makeQueueItem(text);
    _messageQueue.push(item);
    const cancelled = _sendQueuedNow(item.id);
    // _sendQueuedNow succeeded only if it actually took the dispatch slot (item no longer queued).
    const stillQueued = _messageQueue.some((it) => it.id === item.id);
    if (stillQueued) {
      // Defensive: slot was free a moment ago but the item wasn't dispatched — don't leave a ghost.
      _messageQueue = _messageQueue.filter((it) => it.id !== item.id);
      const err = new Error('force-send did not take the dispatch slot');
      err.code = 'busy';
      throw err;
    }
    return { ok: true, cancelled: Array.isArray(cancelled) ? cancelled : [] };
  }

  // Only the resident that owned the interrupted turn may receive these messages.
  // They share the send-now slot and FIFO, but never the user queue's recovery paths.
  function _autoTargetCurrent() {
    const flow = _autoCompact;
    return flow && flow.query === _activeQuery && flow.sessionId === _sessionId &&
      !flow.signal.aborted && flow.isCurrent();
  }

  function _finishAutoCompact(reason) {
    const flow = _autoCompact;
    if (!flow) return;
    _autoCompact = null;
    clearTimeout(flow.grace);
    flow.signal.removeEventListener('abort', flow.abort);
    _messageQueue = _messageQueue.filter(item => !item.internal);
    if (_dispatching?.internal) {
      _dispatching = null;
      _dispatchingStarting = false;
      _dispatchAttempts = 0;
    }
    flow.onFinish(reason ? { ok: false, reason } : { ok: true });
    // Stop/switch update the normal drain guards synchronously.
    queueMicrotask(_maybeDrain);
  }

  function _onCompactResult(msg, rec) {
    const flow = _autoCompact;
    if (rec.interrupted || msg.is_error || (msg.subtype && msg.subtype !== 'success')) {
      _finishAutoCompact('compact-error');
      return;
    }
    // Some CLI versions emit status/boundary AFTER result. Keep the FIFO parked
    // briefly so a late failure wins, even if a boundary was already observed.
    flow.grace = setTimeout(() => {
      if (_autoCompact !== flow) return;
      if (!_autoTargetCurrent()) return _finishAutoCompact('target-changed');
      if (flow.failed) return _finishAutoCompact('compact-failed');
      if (!flow.success && !flow.boundary) return _finishAutoCompact('missing-confirmation');
      if (!flow.interruptedTurn) return _finishAutoCompact();
      flow.queued = true;
      _messageQueue.push({ ..._makeQueueItem(flow.continuation), internal: 'continue' });
      flow.onPhase('continue-queued');
      _maybeDrain();
    }, 350);
    flow.grace.unref?.();
  }

  function _startAutoCompaction(anchor, options) {
    if (!_activeQuery || _switching || _suspectGeneration || _suppressDrain || _ctxUsageClearPending ||
        _sessionId !== anchor.sessionId || options.signal.aborted || !options.isCurrent()) {
      return { ok: false, reason: 'inactive' };
    }
    const head = _pendingTurns[0];
    if (_autoCompact || _dispatching || (_queryBusy && (!_turnInFlight || head?.interrupted || head?.dispatchItem?.internal === 'compact'))) {
      return { ok: false, reason: 'busy' };
    }
    if (head && anchor.turnId !== undefined && anchor.turnId !== head.id) return { ok: false, reason: 'turn-changed' };
    const command = { ..._makeQueueItem(options.command), internal: 'compact' };
    const flow = _autoCompact = {
      ...options, commandId: command.id, query: _activeQuery, sessionId: _sessionId,
      interruptedTurn: options.shouldContinue && _turnInFlight ? head : null,
      abort: () => {
        const running = flow.turn && _pendingTurns[0] === flow.turn;
        _finishAutoCompact('cancelled');
        if (running && flow.signal.reason === 'timeout') {
          _interruptTurn();
          _suppressDrain = false;
        }
      },
    };
    options.signal.addEventListener('abort', flow.abort, { once: true });
    _messageQueue.push(command);
    return { ok: true, cancelled: _sendQueuedNow(command.id) };
  }

  /** Remove one queued message (bubble ×). Returns true when found. The dispatching
   * item is locked until _startTurn accepts it: reject and re-broadcast so a stale
   * enabled bubble converges instead of silently dropping a message mid-commit. */
  function _removeQueued(id) {
    if (_dispatching && _dispatching.id === id) {
      _broadcastQueueState();
      return false;
    }
    // Restored (restart-parked) items live outside `_messageQueue`.
    const rIdx = _restored.findIndex((it) => it.id === id);
    if (rIdx >= 0) {
      _restored.splice(rIdx, 1);
      _persistQueue();
      _broadcastQueueState();
      return true;
    }
    const idx = _messageQueue.findIndex((it) => it.id === id);
    if (idx < 0) return false;
    _messageQueue.splice(idx, 1);
    _persistQueue();
    _broadcastQueueState();
    return true;
  }

  /** Edit one queued message's text in place (re-edit bubble). Returns true when applied.
   * Mirrors _removeQueued's dispatch-slot lock and restored/live split; the text is re-capped
   * at the persistence limit like the busy enqueue path so a restart never silently truncates
   * an over-long edit. FIFO position, id and ts are preserved; restored provenance survives. */
  function _updateQueued(id, text) {
    if (_dispatching && _dispatching.id === id) {
      _broadcastQueueState();
      return false;
    }
    const clean = String(text == null ? '' : text).trim();
    if (!clean) return false;
    if (clean.length > queueStore.MAX_PERSIST_TEXT_LEN) {
      _broadcastQueueState(); // converge any client that optimistically applied the edit
      return false;
    }
    // Restored (restart-parked) items live outside `_messageQueue`.
    const rIdx = _restored.findIndex((it) => it.id === id);
    if (rIdx >= 0) {
      _restored[rIdx].text = clean;
      _persistQueue();
      _broadcastQueueState();
      return true;
    }
    const idx = _messageQueue.findIndex((it) => it.id === id);
    if (idx < 0) return false;
    _messageQueue[idx].text = clean;
    _persistQueue();
    _broadcastQueueState();
    return true;
  }

  /** Drop all queued messages WITHOUT touching the running turn (session switch).
   * A dispatching item is still part of the backlog until its push starts; once
   * _startTurn is running it is already being accepted and cannot be recalled.
   * Restored (restart-parked) items are EXEMPT: the client's session-switch clear also fires
   * on the automatic history reload after a reconnect/restart (it cannot tell a real switch
   * from a re-sync), so dropping them here would silently destroy the very restart survivors
   * this feature exists to keep. They stay parked; the persisted file is deleted only by
   * stopSession / closeSdkSession (a true process stop or workspace close), never here. */
  function _clearQueued() {
    _finishAutoCompact('clear');
    if (_messageQueue.length === 0 && !_dispatching) {
      // Nothing live to clear — but if restored items exist, rebroadcast so the client (which
      // wiped its local queue on the switch) resurfaces them instead of leaving them invisible.
      if (_restored.length) _broadcastQueueState();
      return;
    }
    _messageQueue = [];
    // Selection is not delivery: even while _startTurn is awaiting construction,
    // a scope clear must invalidate the queued input before it can be accepted.
    // The completion checks this identity and will not resurrect the item.
    _dispatching = null;
    _dispatchingStarting = false;
    _persistQueue(); // mirror the surviving set (restored items are kept, not persisted away)
    _broadcastQueueState();
  }

  /**
   * Manual [retry] of the last failed turn. The original user message is still in the
   * session history (the CLI closed the failed turn with a synthetic API-error entry and
   * stayed alive), so we do NOT resend it — we push a tiny synthetic continue instruction
   * that makes the model redo the interrupted step with full context. Refuses with a
   * reason unless there is a retryable recorded failure and the session is idle.
   */
  async function _retryInterruptedTurn(turnId = null) {
    if (_autoCompact || _queryBusy || _dispatchingStarting || _dispatching) return { ok: false, reason: 'busy' };
    if (_switching) return { ok: false, reason: 'busy' }; // a session switch must not race a retry push
    if (!_lastFailedTurn) return { ok: false, reason: 'nothing-to-retry' };
    if (turnId && _lastFailedTurn.turnId && turnId !== _lastFailedTurn.turnId) return { ok: false, reason: 'stale' };
    if (_lastFailedTurn.retryable === false) return { ok: false, reason: 'not-retryable' };
    if (!_sessionId && !_launchResume) return { ok: false, reason: 'no-session' };
    const retryOf = _lastFailedTurn.turnId; // snapshot BEFORE the await (a new turn mutates state)
    _suppressDrain = false;
    const { started, promise, turnId: newTurnId } = await _startTurn(RETRY_CONTINUE_PROMPT);
    if (!started) return { ok: false, reason: 'not-delivered' };
    // Stamp the lineage on the new turn's record so the result branch's `recovered`
    // frame can name the FAILED turn (the frontend matches cleanup by retryOf).
    // Look the new turn up by id (not index) — a fast result could have shifted the FIFO
    // in the microtask gap, and the retryOf stamp must land on the retry turn itself.
    const newRec = _pendingTurns.find(r => r.id === newTurnId) || null;
    if (newRec) newRec.retryOf = retryOf;
    _broadcast({ type: 'sdk-retry-state', phase: 'recovering', turnId: newTurnId, retryOf, ts: Date.now() });
    promise.catch((err) => reportSwallowed('sdk-manager.retry-turn', err));
    return { ok: true, turnId: newTurnId };
  }

  /**
   * Switch the session to a different session id (web "resume session" entry — SDK-mode
   * counterpart of the PTY /resume injection). options.resume only applies at query
   * construction, so the switch tears down the resident query; the next user message
   * lazily reconstructs it with options.resume = sessionId.
   *
   * Returns { ok: true } on success; { ok: false, reason } with 'busy' (a turn or another
   * switch is in flight), 'unavailable' (SDK missing), or 'bad-id' otherwise.
   */
  function _switchToSession(sessionId) {
    if (!_query) return { ok: false, reason: 'unavailable' };
    if (typeof sessionId !== 'string' || !sessionId) return { ok: false, reason: 'bad-id' };
    if (_queryBusy || _switching) return { ok: false, reason: 'busy' };
    _finishAutoCompact('switch');
    _switching = true;
    try {
      _teardownResident();
      // Defensive: no approvals can be pending while idle, but never leak one across
      // a session boundary (WS reconnect replay would show a ghost modal).
      for (const { id, kind } of _cancelAllApprovals()) {
        _broadcastApprovalDismiss(kind, id, 'session-switch');
      }
      _sessionId = sessionId;
      _launchResume = null;
      // Switching INTO a concrete existing conversation lifts the forceNew empty-view
      // suppression — this generation now owns real content (the resumed one).
      _freshLaunch = false;
      _initAnnouncedSid = '';
      _lastInitSnapshot = null; // don't replay the OLD session's sdk-init to the new one
      _lastSkillsSnapshot = null; // same for the skill surface
      _lastSessionState = null; // same for the session-state snapshot — new session starts idle
      _sdkTaskTable = new Map(); // drop the outgoing session's task table
      _sdkTaskTableSessionId = null;
      _clearStateHeartbeat();
      _suspectGeneration = false;
      _lastFailedTurn = null; // the failure belongs to the outgoing session — never retry it into this one
      _clearContextUsage('session-switched');
      _clearMcpStatus('session-switched');
      _clearQueued(); // broadcasts the emptied queue-state
      _suppressDrain = false;
      return { ok: true };
    } finally {
      _switching = false;
    }
  }

  /**
   * Reset all session state.
   */
  function _resetFullState() {
    _sessionId = null;
    _queryBusy = false;
    _switching = false;
    _turnInFlight = false;
    _initAnnouncedSid = '';
    _lastInitSnapshot = null;
    _lastSkillsSnapshot = null;
    _sdkTaskTable = new Map(); // full reset: drop the task table too
    _sdkTaskTableSessionId = null;
    // Tell clients BEFORE nulling the snapshot: a re-init/launch mid-turn would
    // otherwise leave the spinner lit with no frame ever clearing it (the new
    // session starts idle and the state-change guard would swallow the first
    // legit idle). Skip the broadcast when nothing was ever announced.
    if (_lastSessionState && _lastSessionState !== 'idle') _announceSessionState('idle');
    _lastSessionState = null;
    _clearStateHeartbeat();
    _clearActivity();
    _lastTurnStartedAt = 0;
    _clearContextUsage('session-switched');
    _clearMcpStatus('session-switched');
    _pendingTurns = [];
    _lateResultEpoch = 0; // session boundary: a stale debt must not follow into the new session
    _consecutiveDeaths = 0;
    _suspectGeneration = false;
    _lastFailedTurn = null;
    _clearGraceTimer();
    _clearTurnWatchdog();
    const hadQueued = _messageQueue.length > 0 || !!_dispatching;
    _messageQueue = [];
    // Hard reset sweeps the dispatching slot too; a pending _startTurn callback checks
    // slot identity and therefore will not resurrect the item into the cleared queue.
    _dispatching = null;
    _dispatchingStarting = false;
    _dispatchAttempts = 0;
    _suppressDrain = false;
    // Restored (restart-parked) items are KEPT across a reset: `_resetFullState` runs inside
    // `init` on every (re)launch AND on a session switch, neither of which is an explicit
    // discard of restart survivors. The persisted file is likewise untouched here — deleting
    // it on init would erase the crashed queue before hydration reads it. Explicit removal is
    // `removeQueued` (per item); file deletion is `stopSession`/`closeSdkSession` only.
    // Only broadcast on an actual change — initSdkSession calls this before any client cares,
    // and an empty-to-empty broadcast would just be noise on the wire.
    if (hadQueued) _broadcastQueueState();
    // Reject all pending approvals
    for (const [, pending] of _pendingApprovals) {
      pending.resolve(null);
    }
    _pendingApprovals.clear();
  }

  // ── Exposed Session surface ──────────────────────────────────────────────
  // `teardown` = _teardownResident + _resetFullState (the old module-level stopSession
  // body, now per-session). `init` = config adoption + that teardown/reset pair.
  return {
    instanceKey,
    get cwd() { return _cwd; },
    // forceNew (2026-11): whether this generation is a fresh "New Workspace (Session)"
    // instance that has not yet written its own main-turn session. Read live (getter) —
    // events.js / resume.js see it through the listSdkSessions projection.
    get freshLaunch() { return _freshLaunch === true; },
    // True when this generation's instanceKey is a random per-generation key (safe to retire);
    // false for the deterministic cwd-derived key (re-created on relaunch — never retire it).
    get isFreshKey() { return _isFreshKey; },
    get config() {
      return {
        permissionMode: _permissionMode,
        env: _childEnv,
        settings: _settings,
        model: _launchModel,
        launchResume: _launchResume,
        userArgs: _userArgs,
        claudeExecutable: _claudeExecutable,
      };
    },
    init: _init,
    sendUserMessage: _sendUserMessage,
    interruptTurn: _interruptTurn,
    sendQueuedNow: _sendQueuedNow,
    forceSendUserMessage: _forceSendUserMessage,
    startAutoCompaction: _startAutoCompaction,
    removeQueued: _removeQueued,
    updateQueued: _updateQueued,
    clearQueued: _clearQueued,
    getQueueSnapshot: _getQueueSnapshot,
    // Restart-queue persistence hooks: hydrate AFTER `init` (which resets the in-memory queue),
    // delete on an explicit user walk-away (clear/switch/close) — never from init/reset.
    hydrateRestoredQueue: _hydrateRestoredQueue,
    deletePersistedQueue: _deletePersistedQueue,
    resolveApproval: _resolveApproval,
    cancelApproval: _cancelApproval,
    autoCancelApproval: _autoCancelApproval,
    getPendingApprovals: _getPendingApprovals,
    getSdkInitSnapshot: () => _lastInitSnapshot,
    getSessionStateSnapshot: () => {
      if (!_lastSessionState) return null;
      const head = _pendingTurns[0] || null;
      return { type: 'sdk-session-state', state: _lastSessionState, sessionId: _sessionId || null, cwd: _cwd, instanceKey, turnId: _currentTurnId(), turnStartedAt: head ? head.startedAt : _lastTurnStartedAt, pendingApprovals: _pendingApprovals.size };
    },
    // Atomic "can a turn start immediately" gate snapshot (used by compact injection etc.): returns all fields needed for live busy/idle in one call.
    // Difference from getSessionStateSnapshot: state is derived from the live `_queryBusy`/`_pendingTurns`,
    // not `_lastSessionState` (the latter still lingers at 'idle' during _startTurn's ensure window, causing misjudgment).
    // When a fresh/resume session has not announced yet, _lastSessionState is null → state is derived as 'idle'
    // (in that case _queryBusy/_pendingTurns are the truth for busy/idle).
    getTurnGate: () => {
      // Live queue only: a parked restored (restart-survivor) item never auto-drains, so it
      // must not make the gate report non-idle / block an immediate inject.
      const queueLen = _liveQueueLength();
      const busy = _queryBusy || _pendingTurns.length > 0;
      const pendingApprovals = _pendingApprovals.size;
      return {
        exists: true,
        state: busy ? 'running' : (_lastSessionState || 'idle'),
        turnId: _currentTurnId(),
        pendingApprovals,
        queueLen,
        instanceKey,
        // Judgment for injecting a turn immediately: idle + no turn in flight + no pending approval + empty queue.
        idle: !busy && pendingApprovals === 0 && queueLen === 0,
      };
    },
    getContextUsageSnapshot: () => _lastContextUsage,
    getMcpStatusSnapshot: () => _lastMcpStatus,
    getSkillsSnapshot: () => _lastSkillsSnapshot,
    // Authoritative sdk-task table for WS reconnect replay: a refreshed/reconnected
    // client reconciles its delta-only tracker to this snapshot (sessionId-scoped).
    // ALWAYS returns a frame — an empty `tasks: []` is authoritative ("no tasks"),
    // otherwise a client that missed the session boundary keeps its stale agents.
    // skipTranscript entries are tracked (they carry the session boundary) but hidden
    // from the replay, matching the live path that never shows ambient tasks.
    // Label-less TERMINAL entries are also hidden: the predicate (hasWireTaskLabel)
    // is shared with the client tracker and treats null/empty/whitespace-only
    // description+summary as "no label" — a terminal ghost would render as a bare
    // `#id` on the HUD with no live update to relabel it. In-flight entries stay
    // visible regardless of label so a later task_progress(description) frame
    // can still enrich them. Label-less entries still live in the table for
    // session-boundary detection and LRU bookkeeping; the filter only spares
    // the replay payload.
    getSdkTaskSnapshot: () => ({
      type: 'sdk-task-snapshot',
      cwd: _cwd,
      instanceKey,
      sessionId: _sdkTaskTableSessionId,
      tasks: [..._sdkTaskTable.values()].filter((t) =>
        t.skipTranscript !== true && hasWireTaskLabel(t)),
    }),
    fetchContextUsage: async () => {
      // On-demand fetch for the HTTP route: refresh the snapshot, broadcast to all clients,
      // then reply. Unlike _refreshContextUsage this bypasses the in-flight gate (an explicit
      // user refresh should not be swallowed by a queued turn-end) and returns the outcome.
      const r = await _collectContextUsage('request', null, _ctxUsageClearEpoch);
      if (r.ok && _broadcastWs) {
        try { _broadcastWs(r.snapshot); }
        catch (err) { reportSwallowed('sdk-manager.context-usage-broadcast', err); }
      }
      return r;
    },
    fetchMcpStatus: async () => {
      // On-demand fetch for the HTTP route: refresh the snapshot, broadcast to all clients,
      // then reply. fetchContextUsage parity — bypasses any gate (explicit user refresh).
      const r = await _collectMcpStatus('request');
      if (r.ok && _broadcastWs) {
        try { _broadcastWs(r.snapshot); }
        catch (err) { reportSwallowed('sdk-manager.mcp-status-broadcast', err); }
      }
      return r;
    },
    switchToSession: _switchToSession,
    getSessionId: () => _sessionId,
    // forceNew (2026-11): the writer's main-turn `_onSessionResolved` calls this once the
    // new generation owns its first session dir — the empty-view suppression lifts (PTY
    // parity with setPtySessionIdForInstance clearing the PTY record's freshLaunch).
    clearFreshLaunch: () => { _freshLaunch = false; },
    // createSdkSession marks the freshly-ADDED sibling generation (NOT a method for general use).
    _markFreshLaunch: () => { _freshLaunch = true; },
    retryInterruptedTurn: _retryInterruptedTurn,
    runEphemeralTurn: _runEphemeralTurn,
    close: () => {
      for (const { id, kind } of _cancelAllApprovals()) {
        _broadcastApprovalDismiss(kind, id, 'session-closed');
      }
      _teardownResident();
      _resetFullState();
    },
    teardown: () => {
      _teardownResident();
      _resetFullState();
    },
  };
}

export function isSdkAvailable() {
  return typeof _query === 'function';
}

/**
 * Clone the host launch env for an ephemeral child, stripping any x-ccv-project-dir /
 * x-ccv-instance lines the resident query already appended IN PLACE (cli.js hands the
 * same childEnv object to initSdkSession AND setSdkLaunchConfig; _ensureResidentQuery
 * mutates it). Without this the isolated child would report the HOST's routing headers
 * and its transcript would be written under the wrong project/instance.
 * Returns null when there is no env to clone (SDK children default to process.env only
 * when `env` is omitted entirely — passing `{}` would spawn with an EMPTY environment).
 */
function _cloneEphemeralEnv(env) {
  if (!env || typeof env !== 'object') return null;
  const out = { ...env };
  if (typeof out.ANTHROPIC_CUSTOM_HEADERS === 'string') {
    out.ANTHROPIC_CUSTOM_HEADERS = out.ANTHROPIC_CUSTOM_HEADERS
      .split('\n')
      .filter(l => !/^x-ccv-(project-dir|instance):/i.test(l.trim()))
      .join('\n');
  }
  return out;
}

/**
 * Spawn a standalone, single-prompt SDK session for a scheduled task ("spawn" mode).
 * The run is isolated from the user's resident conversation: it never enters
 * `_sessions`, never changes `_activeKey`, and its result is judged from the query's
 * own `result` message. Approval capability is borrowed from a host session for the
 * task's cwd (the existing resident session when one is registered, else a temporary
 * isolated host that is created just to carry approvals and torn down right after).
 *
 * SDK-mode only: without a launch-config template (setSdkLaunchConfig) the child would
 * bypass ccv's loopback proxy and produce no transcript, so we refuse.
 *
 * Returns { ok:true, sessionId, subtype, durationMs }
 *      or { ok:false, reason:'sdk_unavailable'|'not_initialized'|'timeout'|'aborted'|'turn-error'|'internal', error?, sessionId? }.
 */
export async function spawnEphemeralSession(prompt, { cwd, project, timeoutMs = 30 * 60 * 1000, signal, permissionMode } = {}) {
  if (!_query) return { ok: false, reason: 'sdk_unavailable' };
  const cfg = _launchConfigTemplate;
  if (!cfg) return { ok: false, reason: 'not_initialized' };
  if (!cwd) return { ok: false, reason: 'not_initialized' };

  const key = _normalizeCwd(cwd);
  // Borrow the cwd's resident session to carry approvals (its canUseTool plumbing).
  // Active-first so a same-cwd sibling set resolves to the foreground workspace. No
  // resident session → an isolated, unregistered host is created below.
  let host = _primaryForCwd(cwd);
  let created = false;
  if (!host) {
    // No resident session for this cwd in this boot: create an isolated host purely to
    // carry approvals (its canUseTool plumbing). It is NOT registered in _sessions. A fresh
    // random key keeps its approval frames distinct from any FUTURE resident boot session
    // for this cwd (a deterministic key would alias them).
    host = _createSession(cwd, { freshKey: true });
    host.__ephemeralCwd = key; // test seam marker (isolated host for an unregistered cwd)
    try { host.init({ ...cfg }); }
    catch (err) { reportSwallowed('sdk-manager.ephemeral-init', err); return { ok: false, reason: 'not_initialized', error: String(err?.message || err) }; }
    created = true;
  }
  _ephemeralHosts.add(host);
  try {
    const r = await host.runEphemeralTurn(prompt, { timeoutMs, signal, permissionMode });
    return { ...r, sessionId: r.sessionId || null };
  } finally {
    _ephemeralHosts.delete(host);
    if (created) { try { host.teardown(); } catch (err) { reportSwallowed('sdk-manager.ephemeral-teardown', err); } }
  }
}

/** Test seam: is a cwd's session currently hosting an ephemeral run? Checks the ephemeral
 * host set directly (an isolated host for an unregistered cwd never enters _sessions). */
export function __isEphemeralHostForTests(cwd) {
  const key = _normalizeCwd(cwd);
  for (const host of _ephemeralHosts) {
    if (host.__ephemeralCwd === key || _normalizeCwd(host.cwd) === key) return true;
  }
  return false;
}

// Seed the per-session proxy binding for a session (no-op when already bound, so a
// re-init/attach never clobbers a user's choice). The seed VALUE comes from the registry's
// provider (the currently-bound workspace's effective active/roles); the WORKSPACE tag comes
// from the session's own cwd, so a later change to that workspace can re-align the binding.
// Known limitation: when a session whose cwd ≠ the currently-bound workspace is seeded
// (e.g. attaching a session from another workspace, or IM-SDK mode where cwd is LOG_DIR/IM_*),
// the value reflects the bound workspace while the tag is the session's own — it self-heals
// the next time that workspace is activated (initForWorkspace → reconcile).
function _seedProxyBindingForSession(sess) {
  if (!sess || !sess.instanceKey) return;
  seedSessionProxyProfile(sess.instanceKey, projectKeyForCwd(sess.cwd));
}

/**
 * Initialize (or re-initialize) a workspace's SDK session.
 * Does NOT start a query — waits for the first user message via sendUserMessage().
 * Registering a DIFFERENT cwd does not touch other registered sessions (they stay
 * resident in the registry; concurrent workspaces keep their state).
 *
 * @param {string} cwd
 * @param {string} projectName
 * @param {object} deps
 * @param {function} deps.onTurnEnd — ({sessionId, ts}) => void, fired on SDK 'result'
 * @param {function} [deps.onQueryError] — (message: string, meta: {cwd, sessionId, instanceKey}) => void,
 *   fired when the query itself fails (spawn/protocol/iterator errors); meta carries the session's
 *   routing envelope so the sdk-error frame scopes to the owning workspace's viewers
 * @param {function} deps.broadcastWs — (msg) => void, terminal-WS broadcast for approvals
 * @param {string} [deps.permissionMode]
 * @param {function} [deps.runWaterfallHook] — plugin waterfall (onPlanRequest/onAskRequest/onPermRequest)
 * @param {function} [deps.onAgentLoopStart] — ({sessionId, ts, cwd, instanceKey, turnId, turnStartedAt}) => void, fired once per accepted turn
 * @param {function} [deps.onAgentLoopEnd] — (same + reason) => void, fired once at the turn's real settlement
 * @param {object} [deps.env] — child env (must already contain ANTHROPIC_BASE_URL → ccv proxy)
 * @param {object} [deps.settings] — merged Settings object (env.ANTHROPIC_BASE_URL double-injection)
 * @param {string} [deps.model] — --model lifted from user args (options.model)
 * @param {object} [deps.launchResume] — startup continuation { continue, resumeId, forkSession }
 * @param {string[]} [deps.userArgs] — remaining user args (extraArgs passthrough)
 * @param {string} [deps.claudeExecutable] — resolved claude binary (options.pathToClaudeCodeExecutable);
 *   must come from the same selection as PTY mode, else the SDK spawns a PATH claude that
 *   host security tooling (e.g. agent-security headless guards) may SIGKILL on spawn
 */
export function initSdkSession(cwd, projectName, { onTurnEnd, onQueryError, broadcastWs, permissionMode, runWaterfallHook, onAgentLoopStart, onAgentLoopEnd, env, settings, model, launchResume, userArgs, claudeExecutable, unattended, insideLogDir } = {}) {
  void projectName; // reserved (display name comes from the wire path)
  // Process-global callbacks (cli.js registers one wiring; every session reuses it). Only
  // OVERWRITE when a callback is actually passed — a later per-workspace init (the launch
  // route registers a fresh session) may omit them, and blindly assigning undefined would
  // kill every workspace's broadcasts/turn-end/approvals process-wide (2026-10-12 regression).
  if (onTurnEnd !== undefined) _onTurnEnd = onTurnEnd;
  if (onQueryError !== undefined) _onQueryError = onQueryError || null;
  if (broadcastWs !== undefined) _broadcastWs = broadcastWs;
  if (runWaterfallHook !== undefined) _runWaterfallHook = runWaterfallHook || null;
  if (onAgentLoopStart !== undefined) _onAgentLoopStart = onAgentLoopStart || null;
  if (onAgentLoopEnd !== undefined) _onAgentLoopEnd = onAgentLoopEnd || null;
  // Restore any callback stopSession() cleared from the durable process wiring (cli.js's
  // registration). A workspace stop→relaunch omits these callbacks, so without this every
  // sdk-* frame would silently stop broadcasting after returning to the workspace list.
  _adoptProcessWiring();
  // Register this cwd's PRIMARY session (re-using the record on re-init — a plain launch
  // never spawns a same-cwd sibling) and make it active. init() adopts the launch config
  // and tears down ONLY this session's prior generation (tests / hot reload) — other
  // workspaces' sessions (and same-cwd siblings) are untouched.
  const sess = _getOrCreateSession(cwd);
  sess.init({ permissionMode, env, settings, model, launchResume, userArgs, claudeExecutable, unattended, insideLogDir });
  _activeKey = sess.instanceKey;
  _seedProxyBindingForSession(sess);
  // Restore any restart-surviving queued prompts AFTER init() reset the in-memory queue.
  // Hydration re-parks them (never auto-drains) and rebroadcasts so reconnecting clients see them.
  sess.hydrateRestoredQueue();
}

/**
 * "New Workspace (Session)" on the CURRENT root for SDK mode (2026-11) — a same-cwd
 * SIBLING, not a replacement. The resident registry is keyed by instanceKey so one cwd
 * may host several concurrent Sessions. This APPENDS a fresh Session carrying a random
 * instanceKey (PTY-style generation identity) and leaves every existing same-cwd session
 * alive (its resident query, conversation, and writer routing untouched). The new
 * generation's dirs/frames are distinguishable via the new meta.instance key; the old
 * sibling's dirs keep the OLD key, so instance-scoped readers (cold-load picker, live
 * feed, SSE attach) keep each view on its own conversation.
 *
 * Unlike PTY's retired-generation model, the old sibling stays live — so the route must
 * NOT retireInstance the old key (retirement freezes a LIVE session's routing). The new
 * session is marked freshLaunch so its cold-load starts EMPTY instead of falling back to
 * the sibling's history; the mark lifts on its first main-turn bind.
 *
 * Returns { instanceKey } for the route to pin the client view to the new instance.
 */
export function createSdkSession(cwd, cfg) {
  const key = _normalizeCwd(cwd);
  if (!key) return null;
  // Capture a same-cwd sibling's config BEFORE registering the new one (fallback for
  // direct/test callers with no process template registered).
  const sibling = _primaryForCwd(cwd);
  const sess = _createSession(cwd, { freshKey: true }); // random per-generation key
  _sessions.set(sess.instanceKey, sess);
  // Adopt the process-level launch config template so the fresh query gets the proxy env /
  // model / permission / executable; launchResume is forced null (a boot -c/-r intent must
  // never resume into a forceNew conversation).
  const base = cfg || _launchConfigTemplate || (sibling && sibling.config) || {};
  try {
    sess.init({ ...base, launchResume: null });
  } catch (err) {
    // init failed — roll back the registration so the registry never holds a half-init'd
    // session, and leave _activeKey on the previous session.
    _sessions.delete(sess.instanceKey);
    reportSwallowed('sdk-manager.create-session-init', err);
    return null;
  }
  sess._markFreshLaunch();
  _adoptProcessWiring();
  _activeKey = sess.instanceKey;
  _seedProxyBindingForSession(sess);
  return { instanceKey: sess.instanceKey };
}

/**
 * Lift a forceNew generation's empty-view suppression. Called from server.js's
 * v2-writer `_onSessionResolved` wiring (the main-turn gate) once the instance owns its
 * first session dir — PTY parity with setPtySessionIdForInstance clearing the PTY mark.
 */
export function clearSdkFreshLaunch(instanceKey) {
  if (typeof instanceKey !== 'string' || !/^ccv-[0-9a-f]+$/.test(instanceKey)) return;
  for (const s of _sessions.values()) {
    if (s.instanceKey === instanceKey && typeof s.clearFreshLaunch === 'function') { s.clearFreshLaunch(); return; }
  }
}

/**
 * Send a user message to the ACTIVE session, or to the session an anchor
 * { cwd | project } resolves to (switching active to it first — a send is an ACTION).
 * An anchor that resolves to no registered session is reported and dropped.
 *
 * Never rejects for turn/session failures (those surface via onQueryError toasts);
 * the only throw is the synchronous "SDK not available" guard cli.js relies on.
 */
export async function sendUserMessage(text, anchor) {
  if (!_query) throw new Error('Agent SDK not available');
  if (anchor && (anchor.cwd || anchor.project || anchor.instanceKey)) {
    // An action anchor: a same-cwd ambiguous cwd/project resolves to the cwd's PRIMARY
    // rather than dropping the user's message (Mobile / pre-poll desktop sends carry no
    // instanceKey).
    const target = _sessionForAnchor(anchor, { allowPrimaryFallback: true });
    if (!target) {
      // A mis-resolved anchor must not silently drop the user's message — log + report,
      // and surface a toast through the same channel query errors use (the composer was
      // already cleared client-side; without this the text vanishes without a trace).
      const targetName = anchor.cwd || anchor.project || anchor.instanceKey;
      console.warn(`[sdk-manager] no SDK session registered for "${targetName}" — message dropped`);
      reportSwallowed('sdk-manager.route', new Error(`no SDK session for ${targetName}`));
      if (_onQueryError) {
        // Module-level fallback has no session closure. Anchors never carry cwd
        // (server.js builds {project, instanceKey} only) — pass the project key so
        // broadcastWsMessage can scope the frame; instanceKey narrows further when present.
        const meta = { cwd: anchor.cwd || null, sessionId: null, instanceKey: anchor.instanceKey || null, project: anchor.project || null };
        try { _onQueryError(`Workspace "${targetName}" is no longer available — message not sent.`, meta); }
        catch (err) { console.warn('[sdk-manager] onQueryError threw:', err?.message); }
      }
      return;
    }
    if (target.instanceKey !== _activeKey) {
      _activeKey = target.instanceKey; // an action re-routes the active session (lazy: no teardown)
    }
    return target.sendUserMessage(text);
  }
  const sess = _active();
  if (!sess) {
    // Uninitialized — the old module's state machine only came alive after
    // initSdkSession; a pre-init send just resolves (the SDK-unavailable guard
    // above already covered the only documented throw).
    return;
  }
  return sess.sendUserMessage(text);
}

/**
 * Resolve a pending canUseTool approval by id, scanning EVERY session (ids are
 * globally unique — `sdk_<ts>_<rand>` or the CLI's own toolUseID). Called by
 * server.js when a WS message arrives. Does not switch active.
 */
export function resolveApproval(id, value) {
  // Scan the union of resident sessions and ephemeral hosts: an ephemeral run's
  // approvals must stay resolvable even if the user closed the host workspace mid-run.
  for (const sess of new Set([..._sessions.values(), ..._ephemeralHosts])) {
    if (sess.resolveApproval(id, value)) return true;
  }
  return false;
}

/**
 * Cancel a pending canUseTool approval by id, scanning EVERY session (ask-cancel
 * WS handler). Does not switch active.
 */
export function cancelApproval(id, reason) {
  for (const sess of new Set([..._sessions.values(), ..._ephemeralHosts])) {
    if (sess.cancelApproval(id, reason)) return true;
  }
  return false;
}

/**
 * Cancel the server-side auto-approve countdown for a plan/perm approval, or the
 * hosting ("问答题自动托管") timer for an AskUserQuestion approval, scanning EVERY
 * session (auto-cancel WS handlers). The approval stays pending for a manual
 * decision. Returns false when no pending approval matched, so the caller can fall
 * back to the legacy relay-only broadcast.
 */
export function autoCancelApproval(id, kind) {
  for (const sess of new Set([..._sessions.values(), ..._ephemeralHosts])) {
    if (sess.autoCancelApproval(id, kind)) return true;
  }
  return false;
}

/**
 * Snapshot of pending approvals for WS-reconnect replay (server.js connection
 * handler). WITHOUT an anchor: aggregated across ALL sessions; WITH an anchor:
 * only that session's pendings.
 */
export function getPendingApprovals(anchor) {
  const target = anchor ? _sessionForAnchor(anchor) : null;
  if (target) return target.getPendingApprovals();
  const out = [];
  for (const sess of new Set([..._sessions.values(), ..._ephemeralHosts])) out.push(...sess.getPendingApprovals());
  return out;
}

/** Interrupt the ACTIVE session's turn (Stop). An anchor targets another session
 * (switching active to it first — an interrupt is an ACTION). Returns the
 * cancelled-approval list (see the Session factory's interruptTurn). */
export function interruptTurn(anchor) {
  if (anchor) {
    // An action anchor: an ambiguous cwd/project resolves to the cwd's primary so a
    // Stop without an instanceKey (Mobile) still halts the workspace's default session.
    const target = _sessionForAnchor(anchor, { allowPrimaryFallback: true });
    if (target) {
      if (target.instanceKey !== _activeKey) _activeKey = target.instanceKey;
      return target.interruptTurn();
    }
    // Unknown anchor: nothing to interrupt — same empty array the idle path returns.
    return [];
  }
  const sess = _active();
  return sess ? sess.interruptTurn() : [];
}

/** Send-now on a queued bubble of the ACTIVE session (or an anchor's session —
 * an action, switches active). Returns the cancelled-approval list. */
export function sendQueuedNow(id, anchor) {
  const sess = anchor ? _sessionForAnchor(anchor, { allowPrimaryFallback: true }) : _active();
  if (anchor && sess && sess.instanceKey !== _activeKey) _activeKey = sess.instanceKey;
  return sess ? sess.sendQueuedNow(id) : [];
}

// Background compaction must never change the active workspace or infer an instance.
export function startAutoCompaction(anchor, options) {
  const sess = anchor?.instanceKey && _sessionForAnchor(anchor);
  if (!sess || !anchor.sessionId || !anchor.cwd || !anchor.project || _normalizeCwd(anchor.cwd) !== _normalizeCwd(sess.cwd)) {
    return { ok: false, reason: 'invalid-target' };
  }
  return sess.startAutoCompaction(anchor, options);
}

/** Legacy force-inject frames are explicit client actions. */
export function forceSendUserMessage(text, anchor) {
  if (!_query) throw new Error('Agent SDK not available');
  const sess = anchor ? _sessionForAnchor(anchor, { allowPrimaryFallback: true }) : _active();
  if (!sess) {
    const targetName = (anchor && (anchor.cwd || anchor.project || anchor.instanceKey)) || 'active';
    console.warn(`[sdk-manager] no SDK session for force-send to "${targetName}"`);
    const err = new Error('no SDK session for force send');
    err.code = 'not-delivered';
    throw err;
  }
  if (anchor && sess.instanceKey !== _activeKey) _activeKey = sess.instanceKey;
  return sess.forceSendUserMessage(text);
}

/** Remove one queued message of the ACTIVE session (or an anchor's session —
 * a targeted action; does not switch active). */
export function removeQueued(id, anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  return sess ? sess.removeQueued(id) : false;
}

/** Edit one queued message's text of the ACTIVE session (or an anchor's session —
 * a targeted action; does not switch active). */
export function updateQueued(id, text, anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  return sess ? sess.updateQueued(id, text) : false;
}

/** Drop all queued messages of the ACTIVE session (or an anchor's session).
 * queue-clear is a targeted reset, not a send — it does NOT switch active. */
export function clearQueued(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  if (sess) sess.clearQueued();
}

/** Queue snapshot for WS-reconnect replay: no anchor → active session; with an
 * anchor → that session. Empty array when there is nothing to replay. */
export function getQueueSnapshot(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  return sess ? sess.getQueueSnapshot() : [];
}

/**
 * Stop the active SDK session (hard cleanup): tear down the resident query and reset
 * all session state, losing conversation continuity. Tears down EVERY registered
 * session and clears the registry + the active pointer (process-exit cleanup path).
 */
export function stopSession() {
  // Abort any in-flight ephemeral turns FIRST (their host may be about to be torn down),
  // then tear down resident sessions and ephemeral hosts.
  for (const abort of _ephemeralAborts) { try { abort.abort(); } catch { /* best-effort */ } }
  _ephemeralAborts.clear();
  for (const host of _ephemeralHosts) { try { host.teardown(); } catch (err) { reportSwallowed('sdk-manager.ephemeral-stop', err); } }
  _ephemeralHosts.clear();
  for (const sess of _sessions.values()) {
    try { sess.teardown(); }
    catch (err) { reportSwallowed('sdk-manager.stop', err); }
    // Deliberate process stop: drop the persisted queue. A self-restart/update (restartIntent)
    // keeps it so the replacement process restores the parked prompts.
    if (!_restartIntent) { try { sess.deletePersistedQueue(); } catch (err) { reportSwallowed('sdk-manager.persist-delete', err); } }
  }
  _sessions.clear();
  _activeKey = null;
  clearSessionProxyProfiles();
  // Process-global wiring is cleared on the HARD teardown boundary. initSdkSession only
  // overwrites a callback when one is actually passed (so a per-workspace launch init
  // cannot wipe cli.js's process-wide wiring mid-run); that guard means an init that
  // omits a callback KEEPS the previous one. stopSession is the process-exit / test-reset
  // boundary, so it must drop the wiring entirely — otherwise a prior registrant's
  // runWaterfallHook (e.g. a test's onPermRequest deny) would leak into the next init.
  _onTurnEnd = null;
  _onQueryError = null;
  _broadcastWs = null;
  _runWaterfallHook = null;
  _onAgentLoopStart = null;
  _onAgentLoopEnd = null;
}

/**
 * Switch the ACTIVE session to a different workspace (cwd). Concurrent-keep semantics:
 * NO teardown of any session — the outgoing session stays resident in the registry
 * (its transcript is preserved on disk by the wire path), and the target session
 * reconstructs its resident query LAZILY on its next message (resuming its own
 * captured sessionId). Unknown cwd → false (no switch); already-active → true (no-op).
 */
export function setActiveSdkSession(cwd) {
  const sess = _primaryForCwd(cwd);
  if (!sess) return false;
  _activeKey = sess.instanceKey; // lazy switch: the target's state machine is intact by construction
  return true;
}

/** Activate a workspace by the same exact instance/cwd/project anchor used by SDK actions. */
export function attachSdkSession(anchor) {
  if (anchor && anchor.project && !anchor.instanceKey && !anchor.cwd) {
    const matches = [..._sessions.values()].filter((s) => _matchesProject(s, anchor.project));
    if (matches.length > 1) {
      return {
        ok: false,
        reason: 'ambiguous',
        candidates: matches.map((s) => ({ key: s.instanceKey /* aliases instanceKey for killPtyFor-shape parity */, instanceKey: s.instanceKey, cwd: s.cwd })),
      };
    }
  }
  const sess = _sessionForAnchor(anchor);
  if (!sess) return { ok: false, reason: 'not-found' };
  const switched = sess.instanceKey !== _activeKey;
  _activeKey = sess.instanceKey;
  // Activating a session binds its proxy (seeded from the global default when the
  // session predates the mapping or its binding was cleared).
  _seedProxyBindingForSession(sess);
  return { ok: true, key: sess.instanceKey, instanceKey: sess.instanceKey, cwd: sess.cwd, switched };
}

/**
 * Close exactly one registered SDK workspace. A name-only anchor refuses
 * same-basename ambiguity; an exact instance key never falls back to a name.
 */
export function closeSdkSession(anchor = {}) {
  const instanceKey = typeof anchor.instanceKey === 'string' ? anchor.instanceKey : '';
  let sess = null;
  if (instanceKey) {
    sess = _sessionForAnchor({ instanceKey });
    if (!sess) return { ok: false, reason: 'not-found' };
  } else if (anchor.cwd) {
    // cwd anchor: refuse same-cwd ambiguity (a same-cwd sibling must be addressed by
    // instanceKey — closing the wrong twin would kill a live conversation).
    const n = _normalizeCwd(anchor.cwd);
    const matches = [..._sessions.values()].filter((s) => _normalizeCwd(s.cwd) === n);
    if (matches.length > 1) {
      return { ok: false, reason: 'ambiguous', candidates: matches.map((s) => ({ key: s.instanceKey, instanceKey: s.instanceKey, cwd: s.cwd })) };
    }
    sess = matches[0] || null;
  } else if (anchor.project) {
    const matches = [..._sessions.values()].filter((s) => _matchesProject(s, anchor.project));
    if (matches.length > 1) {
      return {
        ok: false,
        reason: 'ambiguous',
        candidates: matches.map((s) => ({ key: s.instanceKey /* aliases instanceKey for killPtyFor-shape parity */, instanceKey: s.instanceKey, cwd: s.cwd })),
      };
    }
    sess = matches[0] || null;
  }
  if (!sess) return { ok: false, reason: 'not-found' };

  const killedActive = sess.instanceKey === _activeKey;
  const result = {
    ok: true,
    // `key` aliases instanceKey (killPtyFor-shape parity: resume.js matches
    // `p.key === killResult.reattachedTo`).
    key: sess.instanceKey,
    instanceKey: sess.instanceKey,
    cwd: sess.cwd,
    // Tells the route how to retire the closed instance's writer routing: a random
    // per-generation key is safe to retire; the deterministic cwd key is RE-created on a
    // normal relaunch, so it must be RELEASED (cleared), never retired (permanently frozen).
    wasFreshKey: sess.isFreshKey === true,
    killedActive,
    reattachedTo: null,
  };
  // Remove the registry identity BEFORE user-callback-facing teardown frames. A
  // close/relaunch triggered by one of those frames must register a fresh session,
  // never be deleted by the tail of the older close operation.
  _sessions.delete(sess.instanceKey);
  clearSessionProxyProfile(sess.instanceKey);
  if (killedActive) {
    // Prefer a SAME-CWD sibling (the twin the user most likely wants next), else fall
    // back to the next registered session (Map insertion order).
    const n = _normalizeCwd(sess.cwd);
    let survivor = null;
    for (const s of _sessions.values()) { if (_normalizeCwd(s.cwd) === n) { survivor = s; break; } }
    if (!survivor) survivor = _sessions.values().next().value || null;
    _activeKey = survivor ? survivor.instanceKey : null;
    result.reattachedTo = survivor ? survivor.instanceKey : null;
  }
  try {
    sess.close();
  } catch (err) {
    reportSwallowed('sdk-manager.close', err);
  }
  // Closing a workspace is an explicit user walk-away: drop its persisted restart queue so a
  // later relaunch does not resurrect prompts the user abandoned.
  try { sess.deletePersistedQueue(); } catch (err) { reportSwallowed('sdk-manager.persist-delete', err); }
  return result;
}

/** The active session's cwd (header/switch addressing). '' when none. */
export function getActiveSdkCwd() {
  const sess = _active();
  return sess ? sess.cwd : '';
}

/**
 * Switch the ACTIVE session's session id (web "resume session" entry — SDK-mode
 * counterpart of the PTY /resume injection). An anchor targets another workspace's
 * session (switching active to it first — a resume is an ACTION); no anchor → the
 * active session. See the Session factory's switchToSession for the return contract.
 */
export function switchToSession(sessionId, anchor) {
  if (!_query) return { ok: false, reason: 'unavailable' }; // route maps this to 409 — must fire BEFORE any session lookup
  const sess = anchor ? _sessionForAnchor(anchor, { allowPrimaryFallback: true }) : _active();
  if (!sess) return { ok: false, reason: 'bad-id' };
  if (anchor && sess.instanceKey !== _activeKey) _activeKey = sess.instanceKey;
  return sess.switchToSession(sessionId);
}

/** The active session's id (for resume); null before any init/turn. */
export function getSessionId(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  return sess ? sess.getSessionId() : null;
}

/** The sessionId a SPECIFIC instance currently holds (SDK-side, generation-scoped: cleared
 *  on teardown/reset), or null. Unlike the writer's per-instance routing pointer, this
 *  cannot survive a stopSession/rebuild — so it is the safe "is this instance actively on
 *  this conversation NOW" check for the resume twin-ownership guard. */
export function getSessionIdForInstance(instanceKey) {
  if (typeof instanceKey !== 'string' || !instanceKey) return null;
  const s = _sessions.get(instanceKey);
  return s ? s.getSessionId() : null;
}

/**
 * Manual [retry] of the last failed turn on the active (or anchored) session. Pushes a
 * synthetic continue instruction instead of resending the user's original message.
 * Returns the session's { ok, reason? , turnId? } verdict.
 */
export async function retryInterruptedTurn(turnId, anchor) {
  if (!_query) return { ok: false, reason: 'unavailable' };
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  if (!sess) return { ok: false, reason: 'not-found' };
  const r = await sess.retryInterruptedTurn(turnId);
  // Only a SUCCESSFUL retry re-routes the process-wide active session — a rejected retry
  // (busy/stale/no-session) must not steal the active anchor from the foreground view.
  if (r && r.ok && anchor && sess.instanceKey !== _activeKey) _activeKey = sess.instanceKey;
  return r;
}

/**
 * The last sdk-init snapshot for WS reconnect replay. No anchor → active session;
 * with an anchor → that session. Returns null if no init has been announced yet
 * (e.g. session without slash commands).
 */
export function getSdkInitSnapshot(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  return sess ? sess.getSdkInitSnapshot() : null;
}

/**
 * Last sdk-skills frame (supportedCommands() result) for WS reconnect replay. Null until
 * the first init-driven pull resolves; an absent frame leaves the client on its /api/skills
 * fallback. No anchor → active session.
 */
export function getSkillsSnapshot(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  return sess ? sess.getSkillsSnapshot() : null;
}

/**
 * Last announced session-state frame for WS reconnect replay (sdk-init snapshot
 * parity). Null until the first state transition — a fresh session is idle, and an
 * absent frame leaves the client at its own idle default. No anchor → active session.
 */
export function getSessionStateSnapshot(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  return sess ? sess.getSessionStateSnapshot() : null;
}

/**
 * Atomic "can a turn start right now" gate for the anchored session (compaction inject).
 * Resolved with allowPrimaryFallback:true — the SAME resolver sendUserMessage uses — so the
 * gate's target is the session a send would actually land on (a same-cwd ambiguous project
 * anchor resolves to the primary rather than reporting "no session"). Returns null when the
 * anchor resolves to no registered session (callers treat that as not-idle / target-gone).
 */
export function getTurnGate(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor, { allowPrimaryFallback: true }) : _active();
  return sess ? sess.getTurnGate() : null;
}

/** WS reconnect replay getter for the context-usage frame. No anchor → active session. */
export function getContextUsageSnapshot(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  return sess ? sess.getContextUsageSnapshot() : null;
}

/** WS reconnect replay getter for the MCP-status frame. No anchor → active session. */
export function getMcpStatusSnapshot(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  return sess ? sess.getMcpStatusSnapshot() : null;
}

/**
 * WS reconnect replay getter for the authoritative sdk-task table.
 *
 * `anchor` (optional, skills-snapshot parity — resolved by _sessionForAnchor):
 *   - { instanceKey }            exact registered instance
 *   - { cwd }                    exact normalized cwd
 *   - { project }                sanitized/raw basename; ambiguous → null
 * No anchor → the ACTIVE session. Returns the always-present `sdk-task-snapshot`
 * frame ({ type, cwd, instanceKey, sessionId, tasks }) — tasks may be empty — or
 * null only when the anchor resolves to no registered session (the caller sends
 * nothing; an anchor failure must not replay a foreign workspace's table).
 */
export function getSdkTaskSnapshot(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  return sess ? sess.getSdkTaskSnapshot() : null;
}

/**
 * On-demand context-usage fetch for the HTTP route (see the Session factory's
 * fetchContextUsage). No anchor → the active session. Returns
 * { ok:false, reason:'session-inactive' } when there is no active session at all.
 */
export async function fetchContextUsage(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  if (!sess) return { ok: false, reason: 'session-inactive' };
  return sess.fetchContextUsage();
}

/**
 * On-demand MCP-status fetch for the HTTP route (see the Session factory's
 * fetchMcpStatus). No anchor → the active session. Returns
 * { ok:false, reason:'session-inactive' } when there is no active session at all.
 */
export async function fetchMcpStatus(anchor) {
  const sess = anchor ? _sessionForAnchor(anchor) : _active();
  if (!sess) return { ok: false, reason: 'session-inactive' };
  return sess.fetchMcpStatus();
}

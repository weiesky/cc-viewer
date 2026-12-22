/**
 * chat-queue.js — Server-side busy queue for chat-composer messages (PTY / terminal-hidden mode).
 *
 * When Claude is mid-run and the user presses Enter in the web chat composer, the message is
 * held here instead of being typed into the TUI immediately. The server broadcasts the queue
 * (`queue-state`) so every client can render floating bubbles above the composer, and drains
 * the queue into the PTY (bracketed paste + Enter) once the turn really ends.
 *
 * Queue status is server-authoritative: snapshot items are `queued` until the dispatcher takes
 * one, then `dispatching` until the paste write completes. A single dispatch slot owns the
 * item currently being interrupted/awaited/written, so a dispatching bubble stays visible and
 * cannot be removed or re-sent by a second click; if dispatch fails it returns to its original
 * FIFO position. Snapshot items also carry their sanitized anchor (project/sessionId/
 * instanceKey) so views can filter per scope; every item-triggered broadcast repeats that
 * scope on the message and passes the public item as the optional second `broadcastWs` arg
 * (the server-side callback is upgraded separately).
 *
 * Per-bubble actions:
 * - "Send now" (queue-send-now) interrupts the running turn (focus-in + ESC, same bytes as the
 *   web Stop button) and injects that message as soon as the TUI is observably idle.
 * - "Remove" (queue-remove) drops it — except while it is dispatching.
 * Stop keeps the queue parked (product decision): `suppressNextDrain()` blocks the automatic
 * turn-end drain until a NEW turn starts (streaming rising edge) or a message is sent now.
 *
 * Design notes:
 * - This module NEVER imports pty-manager / server.js. All PTY access + state probes are
 *   injected via initChatQueue(deps), so unit tests run without node-pty (im-bridge-core
 *   convention).
 * - Injection is single-flight (`_injecting`) and mutually exclusive with the IM bridge's
 *   own injection slot via the injected `hasExternalInjection` probe (im-bridge-core's
 *   anyActiveInjection).
 * - Known limitation: keystrokes typed directly into a VISIBLE terminal are not serialized
 *   against an in-flight inject (same accepted risk class as the IM bridge today).
 */

import { reportSwallowed } from '../lib/error-report.js';
import { bracketPasteSubmit, sanitizeInbound } from './im/im-bridge-core.js';
import * as queueStore from './queue-store.js';

const MAX_PERSIST_TEXT_LEN = queueStore.MAX_PERSIST_TEXT_LEN;

const MAX_ITEMS = 50;             // im-bridge-core MAX_QUEUE parity
const STOP_ESC_DELAY_MS = 50;     // focus-in → ESC gap, mirrors ChatView's STOP_FOCUS_IN_ESC_DELAY_MS
const INJECT_POLL_MS = 100;       // idle poll cadence before injecting
const INJECT_POLL_MAX_MS = 2000;  // give up polling after this; NEVER inject unconditionally
const RESCUE_AFTER_MS = 3000;     // stale-busy rescue: frontend guessed busy while the turn already ended

// Anchor fields exposed on snapshots / broadcasts. strictAnchor (scheduled tasks) is an
// internal write-path flag and must never leak into client-visible state.
const SCOPE_KEYS = ['project', 'sessionId', 'instanceKey'];

// Injected deps (see initChatQueue). Null until wired; every public entry no-ops safely then.
const _autoFlows = new Map(); // exact instance -> in-memory command + continuation
let _detachPtyInput = null;
let _deps = null;
let _items = [];            // [{ id, text, ts, anchor }] queued FIFO (dispatching item is NOT here)
let _restored = [];         // [{ id, text, ts, anchor, restoredUncertain? }] items recovered from disk after a
                            // server restart. Kept OUT of the FIFO so they are NEVER auto-drained into a
                            // (possibly wrong / brand-new) conversation; the user explicitly sends or removes
                            // them. Merged read-only into snapshots with `restored: true`.
let _dispatch = null;       // { item, index } single dispatch slot: at most one item is dispatching
let _injecting = false;     // single-flight guard around one bracket-paste inject sequence
let _rescueTimer = null;    // stale-busy rescue timer
let _pollTimer = null;      // active idle-poll interval (single slot — see _pollUntilSafe)
let _escTimer = null;       // sendNow's focus-in → ESC gap timer
let _suppressDrain = false; // Stop pressed → park the queue until a new turn starts
let _gen = 0;               // generation counter: clear()/stop() invalidate in-flight injects
let _restartIntent = false; // set by the restart handler before launchRestart: stop() keeps the
                            // persisted file across a self-restart/update instead of deleting it.

/**
 * @param {object} deps
 * @param {function} deps.writeToPty — (data:string) => void
 * @param {function} deps.writeToPtySequential — (chunks:string[], onComplete:(ok:boolean)=>void, opts?) => void
 * @param {function} [deps.writeToPtySequentialFor] — anchor-routed variant (strict scheduled tasks)
 * @param {function} [deps.onPtyInput] — subscribe to competing input by actual PTY instance
 * @param {function} deps.getPtyKind — () => 'claude' | 'shell' | null
 * @param {function} deps.isStreaming — () => boolean (per-API-call streaming flag; flickers between tool calls)
 * @param {function} deps.hasPendingApproval — () => boolean (web-visible ask/perm modal open)
 * @param {function} [deps.hasExternalInjection] — () => boolean (IM bridge injection slot busy)
 * @param {function} [deps.hasLivePtyFor] — (anchor) => boolean|undefined; false only when
 *   the exact target is provably dead. Unknown/unavailable means a transient write failure.
 * @param {function} [deps.cwdForAnchor] — (anchor) => string|undefined; resolves the anchor's
 *   ABSOLUTE cwd (restart-stable), used to disambiguate same-basename projects on restore.
 * @param {function} deps.broadcastWs — (msg:object, item?:object) => void
 *   `item` is the sanitized snapshot item that triggered the change (routing hint for the
 *   per-view broadcast upgrade); the message itself carries `scope` when one is known.
 */
export function initChatQueue(deps) {
  _detachPtyInput?.();
  _deps = deps;
  _detachPtyInput = deps?.onPtyInput?.(instanceKey => _cancelAutoFor(instanceKey, 'user-input'));
}

/** Whether initChatQueue has wired the deps (enqueue() returns null until then). */
export function isInitialized() {
  return _deps != null;
}

/** Whether an id belongs to a parked restored (restart-survivor) item — server.js routes its
 *  send-now/remove to the re-anchoring restored verbs instead of the live-FIFO ones. */
export function isRestored(id) {
  return _restored.some((it) => it.id === id);
}

// ─── Restart persistence (disk mirror) ───────────────────────────────────────────────────
// The PTY busy queue is a single global FIFO (see the KNOWN LIMITATION note on _safeToInject),
// so the persisted file uses an empty scope key. The in-memory queue stays authoritative; the
// file is a best-effort mirror that only a server restart reads back.

/** Mark that the upcoming stop() is part of a self-restart/update — keep the persisted queue
 *  so the replacement process can restore it. Called by the restart handler before launchRestart. */
export function markRestartIntent() { _restartIntent = true; }

/** Undo markRestartIntent when launchRestart itself failed (no replacement is coming) — otherwise
 *  a later deliberate stop would wrongly keep the file and resurrect abandoned prompts. */
export function clearRestartIntent() { _restartIntent = false; }

/** Write-through the current queue (live FIFO + dispatch slot + restored) to disk. */
function _persistNow(phase) {
  if (!_deps) return;
  try {
    queueStore.saveQueueStore('pty', null, {
      items: [..._restored, ..._items.filter(item => !item.internal)],
      dispatch: _dispatch && !_dispatch.item.internal ? { item: _dispatch.item, phase: phase || (_injecting ? 'writing' : 'selected') } : null,
    });
  } catch (err) { reportSwallowed('chat-queue.persist', err); }
}

/**
 * Hydrate `_restored` from disk after a server restart. Called once at init (terminalWss may
 * not exist yet — no broadcast; the reconnect replay surfaces the items). Restored items are
 * validated/re-sanitized by queue-store and parked (never auto-drained). Read-only w.r.t. disk.
 */
export function hydrateRestoredQueue() {
  if (!_deps) return;
  let adopted = [];
  try { adopted = queueStore.adoptOrphanedQueues('pty'); } catch (err) { reportSwallowed('chat-queue.hydrate', err); return; }
  const seen = new Set([..._restored, ..._items].map((i) => i.id));
  for (const { items, dispatch } of adopted) {
    for (const it of items) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      _restored.push({ ...it });
    }
    if (dispatch && dispatch.item && !seen.has(dispatch.item.id)) {
      seen.add(dispatch.item.id);
      // `selected` (no bytes sent) → plain parked; `writing` (paste may have landed) → flag it.
      _restored.push({ ...dispatch.item, restoredUncertain: dispatch.phase === 'writing' });
    }
  }
  // Persist the adopted set under THIS process's ownership so a second restart re-adopts it,
  // and so the orphan files (now consumed) don't linger.
  if (adopted.length) _persistNow();
}

/** Remove the persisted file (deliberate stop / queue-clear / session switch). Honors the
 *  restart-intent flag so a self-restart keeps the queue for the replacement process. */
function _deletePersisted() {
  if (_restartIntent) return;
  try { queueStore.deleteQueueStore('pty', null); } catch (err) { reportSwallowed('chat-queue.persist-delete', err); }
}

function _normalizeScope(anchor) {
  const scope = {};
  if (!anchor || typeof anchor !== 'object') return scope;
  for (const key of SCOPE_KEYS) {
    if (typeof anchor[key] === 'string' && anchor[key]) scope[key] = anchor[key];
  }
  return scope;
}

function _hasScope(scope) {
  return SCOPE_KEYS.some((key) => !!scope[key]);
}

/** Public (sanitized) scope of an item; null when the item carries no usable anchor. */
function _scopeOf(item) {
  const scope = _normalizeScope(item && item.anchor);
  return _hasScope(scope) ? scope : null;
}

/** A scope filter matches when every supplied field matches (instanceKey narrows project). */
function _matchesScope(itemAnchor, filter) {
  const scopeFilter = filter || {};
  const itemScope = _normalizeScope(itemAnchor);
  if (scopeFilter.project && itemScope.project !== scopeFilter.project) return false;
  if (scopeFilter.sessionId && itemScope.sessionId !== scopeFilter.sessionId) return false;
  if (!scopeFilter.instanceKey || !itemScope.instanceKey) return true;
  return itemScope.instanceKey === scopeFilter.instanceKey;
}

/** Snapshot shape: public fields + derived status + sanitized anchor, never internal flags. */
function _publicItem(item, status) {
  const out = {
    id: item.id,
    text: item.text,
    ts: item.ts,
    status,
    anchor: _scopeOf(item),
  };
  // `restored` rides alongside the (unchanged) queued|dispatching status enum: a restored item
  // being sent is 'dispatching' AND restored, so provenance survives the dispatch transition.
  if (item.restoredUncertain) out.restoredUncertain = true;
  return out;
}

/** A restored (parked) item as a snapshot entry: 'queued' status + the restored flag. */
function _publicRestoredItem(item) {
  return { ..._publicItem(item, 'queued'), restored: true };
}

/**
 * Live-only snapshot (no restored items). Used by the /compact fairness probe so a parked
 * restored bubble doesn't permanently block compaction injection.
 */
function _liveSnapshot(anchor) {
  const filter = _normalizeScope(anchor);
  const scoped = _hasScope(filter);
  const include = (item) => !item.internal && (!scoped || _matchesScope(item.anchor, filter));
  const snapshot = _items.filter(include).map((item) => _publicItem(item, 'queued'));
  if (!_dispatch || !include(_dispatch.item)) return snapshot;
  const before = _items.slice(0, _dispatch.index).filter(include).length;
  const dispatchEntry = _publicItem(_dispatch.item, 'dispatching');
  if (_dispatch.restored) dispatchEntry.restored = true; // keep provenance through the dispatch transition
  snapshot.splice(Math.max(0, Math.min(before, snapshot.length)), 0, dispatchEntry);
  return snapshot;
}

/**
 * Server-authoritative queue snapshot. `anchor` optionally filters to one view scope (all
 * supplied fields must match; unscoped items never match a scoped filter). Default call keeps
 * the historical "whole queue" behavior. The dispatching item stays in FIFO position with
 * status 'dispatching'; the rest are 'queued'. Parked restored items (restart survivors) are
 * appended read-only with `restored: true` — they are NOT part of the auto-drain FIFO.
 */
export function getSnapshot(anchor) {
  const snapshot = _liveSnapshot(anchor);
  const filter = _normalizeScope(anchor);
  const scoped = _hasScope(filter);
  // Resolve the VIEW's cwd once for same-basename disambiguation of restored items.
  const viewCwd = _viewCwd(anchor);
  for (const item of _restored) {
    if (scoped && !_matchesScope(item.anchor, filter)) continue;
    if (!_cwdMatches(item.anchor, viewCwd)) continue; // same basename, different workspace → hide
    snapshot.push(_publicRestoredItem(item));
  }
  return snapshot;
}

/** Resolve an anchor's absolute cwd via the injected probe (undefined when unwired/unknown). */
function _viewCwd(anchor) {
  if (typeof _deps?.cwdForAnchor !== 'function') return undefined;
  try { return _deps.cwdForAnchor(anchor) || undefined; } catch { return undefined; }
}

/** A restored item matches the view's workspace unless BOTH carry a cwd AND they differ. When
 *  either cwd is unknown we fall back to the (basename) project match — fail-open for visibility. */
function _cwdMatches(itemAnchor, viewCwd) {
  const itemCwd = itemAnchor && typeof itemAnchor.cwd === 'string' ? itemAnchor.cwd : null;
  if (!itemCwd || !viewCwd) return true;
  return itemCwd === viewCwd;
}

/**
 * Broadcast a queue-state frame. `triggerItem` supplies the item scope for per-view routing:
 * the scope is repeated on the message and the public item is passed as broadcastWs's optional
 * second argument. A trigger without an id (synthetic `{ anchor }`) contributes only the scope.
 */
function _broadcast(triggerItem, triggerStatus) {
  if (triggerItem?.internal || !_deps || !_deps.broadcastWs) return;
  const msg = { type: 'queue-state', items: getSnapshot() };
  const scope = _scopeOf(triggerItem);
  if (scope) msg.scope = scope;
  try {
    if (triggerItem && triggerItem.id) {
      _deps.broadcastWs(msg, _publicItem(triggerItem, triggerStatus || 'queued'));
    } else {
      _deps.broadcastWs(msg);
    }
  } catch (err) { reportSwallowed('chat-queue.broadcast', err); }
}

/** Negative ack (enqueue full / strict target gone), scoped to the affected item/anchor. */
function _broadcastRejected(reason, item, anchor) {
  if (!_deps || !_deps.broadcastWs) return;
  const scope = _normalizeScope(anchor || (item && item.anchor));
  const msg = { type: 'queue-rejected', reason };
  if (item && item.id) msg.id = item.id;
  if (_hasScope(scope)) msg.scope = scope;
  try {
    if (item && item.id) {
      _deps.broadcastWs(msg, _publicItem(item, 'queued'));
    } else {
      _deps.broadcastWs(msg);
    }
  } catch (err) { reportSwallowed('chat-queue.reject-broadcast', err); }
}

function _makeItem(text, anchor) {
  const a = anchor ? { ...anchor } : null;
  // Stamp the restart-stable absolute cwd so a restored item (whose instanceKey is dead) can be
  // matched to the RIGHT workspace even when two projects share a basename (`/a/work` vs `/b/work`).
  if (a && !a.cwd && typeof _deps?.cwdForAnchor === 'function') {
    try { const cwd = _deps.cwdForAnchor(a); if (typeof cwd === 'string' && cwd) a.cwd = cwd; }
    catch (err) { reportSwallowed('chat-queue.cwd-resolve', err); }
  }
  return {
    id: 'q_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8),
    text,
    ts: Date.now(),
    anchor: a,   // { project, sessionId, instanceKey[, strictAnchor][, cwd] } (2026-10-05)
  };
}

function _clearRescueTimer() {
  if (_rescueTimer) { clearTimeout(_rescueTimer); _rescueTimer = null; }
}

function _clearPollTimer() {
  if (_pollTimer) { clearInterval(_pollTimer); _pollTimer = null; }
}

function _clearEscTimer() {
  if (_escTimer) { clearTimeout(_escTimer); _escTimer = null; }
}

/**
 * True only when injecting is observably safe: claude TUI (not a bare shell), no API call in
 * flight, no web-visible approval modal, no external (IM) injection holding the PTY.
 * NOTE: a TUI-native fallback question (ask-bridge terminal fallback) is invisible to
 * hasPendingApproval — which is why poll timeouts must NEVER fall through to an inject.
 * NOTE 2: `isStreaming` (streamingState.active) flickers false between tool calls mid-turn;
 * injecting into that gap is harmless (the TUI natively queues the paste) but it means an
 * "immediate" inject can land inside the current turn's chain — accepted risk class.
 * KNOWN LIMITATION (multi-project, 2026-10-05): the busy gate is global/bound-scoped —
 * `isStreaming` reads the bound project's streamingState and `getPtyKind` follows the
 * global active PTY, and `_items` is a single FIFO across projects. A message queued on
 * project A can be head-of-line blocked by (or misjudge the busyness of) project B.
 * Injection itself IS anchor-routed (item.anchor), so a queued message still lands on
 * the project it was written in; only the timing/busy heuristic is not per-project.
 * Per-project streaming state + queue isolation is a follow-up.
 */
function _safeToInject() {
  if (!_deps) return false;
  if (_injecting) return false;
  // A throwing probe means the wiring regressed — fail safe (no inject) but never silently:
  // an untagged swallow here would wedge the whole queue with no diagnostic.
  try { if (_deps.getPtyKind && _deps.getPtyKind() !== 'claude') return false; }
  catch (err) { reportSwallowed('chat-queue.probe', err); return false; }
  try { if (_deps.isStreaming && _deps.isStreaming()) return false; }
  catch (err) { reportSwallowed('chat-queue.probe', err); return false; }
  try { if (_deps.hasPendingApproval && _deps.hasPendingApproval()) return false; }
  catch (err) { reportSwallowed('chat-queue.probe', err); return false; }
  try { if (_deps.hasExternalInjection && _deps.hasExternalInjection()) return false; }
  catch (err) { reportSwallowed('chat-queue.probe', err); return false; }
  return true;
}

/**
 * Take an item out of the queued FIFO into the single dispatch slot and broadcast it as
 * 'dispatching' BEFORE any timer/write starts. `index` is its original FIFO position so a
 * failed dispatch can be restored there (never silently promoted to the head).
 */
function _startDispatch(item, index) {
  _dispatch = { item, index, restored: !!item._restoredOrigin };
  _persistNow('selected'); // slot taken, no bytes written yet — safe to restore as parked on crash
  _broadcast(_dispatch.restored ? _publicRestoredItem(item) : item, 'dispatching');
}

/** Put the dispatching item back: to its FIFO slot (normal) or to the parked restored list
 *  (a restart-survivor send-now that failed — NEVER back into the auto-drain FIFO). */
function _restoreDispatch() {
  if (!_dispatch) return false;
  const { item, index, restored } = _dispatch;
  _dispatch = null;
  if (item.internal) { _finishAuto(item.flow, 'idle-timeout'); return true; }
  if (restored) {
    delete item._restoredOrigin;
    _restored.push(item);
    _persistNow();
    _broadcast(_publicRestoredItem(item), 'queued');
    return true;
  }
  const at = Math.max(0, Math.min(index, _items.length));
  _items.splice(at, 0, item);
  _persistNow(); // slot cleared, item back in the FIFO
  _broadcast(item, 'queued');
  return true;
}

function _targetGone(item) {
  if (item.anchor && item.anchor.strictAnchor) return true;
  if (!item.anchor || typeof _deps?.hasLivePtyFor !== 'function') return false;
  try { return _deps.hasLivePtyFor(item.anchor) === false; }
  catch (err) { reportSwallowed('chat-queue.liveness-probe', err); return false; }
}

/** Resolve a failed dispatch without resurrecting a superseded item or poisoning FIFO. */
function _failDispatch(item, gen, tag) {
  if (gen !== _gen || !_dispatch || _dispatch.item.id !== item.id) return;
  // A restored (restart-survivor) send-now never drops the item on a dead/failed target — it
  // returns to the parked restored list so the user can retry against a live conversation.
  if (item.internal) { _finishAuto(item.flow, 'write-failed'); return; }
  if (_dispatch.restored) { _restoreDispatch(); return; }
  if (!_targetGone(item)) { _restoreDispatch(); return; }
  _dispatch = null;
  _persistNow(); // dispatch slot cleared (item dropped for a dead target)
  _broadcast(item, 'dispatching');
  reportSwallowed('chat-queue.target-gone', new Error('queued prompt target is no longer live'));
  _broadcastRejected('target-gone', item, item.anchor);
  if (tag === 'chat-queue.inject' && gen === _gen && !_suppressDrain && !_dispatch && !_injecting && !_pollTimer && !_escTimer) {
    _injectHead();
  }
}

/**
 * Write the dispatching item as bracket paste, then resolve the slot:
 * - success: remove it (dispatch slot cleared, snapshot rebroadcast),
 * - confirmed dead target: drop it and negatively ack instead of blocking other scopes,
 * - any other failure/throw: restore it to its original FIFO position.
 * A generation bump (clear/stop) invalidates the completion before any of the above.
 */
function _writeDispatch(item, gen, tag) {
  if (item.internal && !_currentAuto(item.flow)) return _finishAuto(item.flow, 'stale-target');
  // Route the inject by the enqueueing client's anchor when one was captured,
  // so a message queued while viewing project A never lands in project B's PTY.
  // strictAnchor (scheduled tasks) additionally forbids the drain path's
  // project/active fallback: a dead explicit instance fails the write instead of
  // landing in the wrong conversation (review P0-2).
  const strict = !!(item.anchor && Object.keys(item.anchor).length > 0);
  const write = _deps.writeToPtySequentialFor && item.anchor
    ? (chunks, done, opts) => _deps.writeToPtySequentialFor(chunks, done, { ...(opts || {}), strict }, item.anchor)
    : _deps.writeToPtySequential;
  _injecting = true;
  _persistNow('writing'); // bytes are about to hit the PTY — a crash here is "may have been sent"
  try {
    write(bracketPasteSubmit(item.text), (ok) => {
      _injecting = false;
      if (gen !== _gen) return; // clear()/stop() mid-flight: never re-park into a fresh queue
      if (!_dispatch || _dispatch.item.id !== item.id) return;
      if (ok) {
        _dispatch = null;
        if (item.internal === 'compact') {
          const flow = item.flow;
          // Legacy writers may only report completion of the whole sequence.
          flow.submittedAt ??= Date.now();
          flow.sent = true;
          flow.onPhase('compacting');
          if (flow.confirmed) _afterCompact(flow);
          return;
        }
        if (item.internal === 'continue') return _finishAuto(item.flow);
        _persistNow(); // delivered — dispatch slot cleared
        _broadcast(item, 'dispatching');
        return;
      }
      _failDispatch(item, gen, tag);
    }, {
      settleMs: 250,
      // Existing FIFO prompts precede the continuation. Commands and explicit
      // send-now writes are competing input and must still notify the listener.
      queueOwned: !!item.internal || (tag === 'chat-queue.inject' && !item.text.startsWith('/')),
      ...(item.internal && { canWrite: () => _currentAuto(item.flow) }),
      ...(item.internal === 'compact' && { onSubmitted: () => { item.flow.submittedAt = Date.now(); } }),
    });
  } catch (err) {
    _injecting = false;
    _failDispatch(item, gen, tag);
    reportSwallowed(tag, err);
  }
}

function _headIdle() {
  const item = _items[0];
  if (!item) return false;
  const flow = _autoFlows.get(item.anchor?.instanceKey);
  if (!flow) {
    // Legacy project-only queue items cannot safely bypass a same-project compact.
    if (!item.anchor?.instanceKey && [..._autoFlows.values()].some(f =>
      !f.confirmed && _matchesScope(f.anchor, item.anchor))) return false;
    return _safeToInject();
  }
  if (!flow.confirmed || !flow.sent || _injecting) return false;
  try {
    if (!_currentAuto(flow)) { _finishAuto(flow, 'stale-target'); return false; }
    return !_deps.isTurnActiveFor(flow.anchor) && !_deps.isStreamingFor(flow.anchor) &&
      !_deps.hasPendingApproval?.() && !_deps.hasExternalInjection?.();
  } catch (err) {
    reportSwallowed('chat-queue.compact-probe', err);
    return false;
  }
}

/**
 * Inject the head item. Caller must have verified _safeToInject() first (except the internal
 * re-checks here, which keep this self-guarding for direct calls). The item moves into the
 * dispatch slot (and is broadcast as 'dispatching') before the PTY write starts; a failed
 * write restores it at the head.
 */
function _injectHead() {
  if (!_deps || _dispatch) return false;
  if (_items.length === 0 || !_headIdle()) return false;
  const item = _items.shift();
  const gen = _gen;
  _startDispatch(item, 0);
  _writeDispatch(item, gen, 'chat-queue.inject');
  return true;
}

/**
 * Poll (≤ INJECT_POLL_MAX_MS) until the idle probe passes, then run fn. On timeout: do NOT inject —
 * invoke onTimeout instead (caller decides: keep queued / restore item). A timed-out blind
 * write could land in a TUI-native question prompt and be submitted as its answer.
 * Tick-counted (not Date-based) so mock.timers without Date mocking can drive it in tests.
 *
 * `probe` defaults to the global `_safeToInject`; anchor-targeted injects (injectCommand) pass
 * their target-scoped probe so the poll watches the SAME workspace the initial check gated on.
 */
function _pollUntilSafe(fn, onTimeout, probe) {
  const isIdle = typeof probe === 'function' ? probe : _safeToInject;
  _clearPollTimer();
  const maxTicks = Math.ceil(INJECT_POLL_MAX_MS / INJECT_POLL_MS);
  let ticks = 0;
  _pollTimer = setInterval(() => {
    ticks += 1;
    if (ticks > maxTicks) {
      _clearPollTimer();
      if (onTimeout) onTimeout();
      return;
    }
    if (!isIdle()) return;
    _clearPollTimer();
    fn();
  }, INJECT_POLL_MS);
  if (typeof _pollTimer.unref === 'function') _pollTimer.unref();
}

/**
 * Enqueue a chat-composer message (Claude believed busy). Sanitizes control bytes (a crafted
 * `\x1b[201~` would otherwise break the paste frame), broadcasts, and arms a rescue timer for
 * the stale-busy case (frontend's isStreaming lags the real turn end by up to its debounce).
 */
export function enqueue(text, anchor) {
  if (!_deps) return null;
  let clean = sanitizeInbound(text == null ? '' : String(text)).trim();
  if (!clean) return null;
  // Cap length at the persistence limit so a queued prompt is NEVER silently truncated on
  // restore — what's queued is exactly what comes back. Over-length is rejected like queue-full.
  // strictAnchor items (scheduled tasks / remote prompts) are never persisted, so the cap would
  // be a pure new failure for them — exempt them.
  const isStrictAnchor = !!(anchor && anchor.strictAnchor);
  if (!isStrictAnchor && clean.length > MAX_PERSIST_TEXT_LEN) {
    console.warn('[chat-queue] message over persistence length cap, rejecting');
    _broadcastRejected('full', null, anchor);
    return null;
  }
  // The dispatch slot is still an outstanding message: count it against the cap.
  if (_items.filter(item => !item.internal).length + (_dispatch && !_dispatch.item.internal ? 1 : 0) >= MAX_ITEMS) {
    // Negative ack: the frontend cleared the composer optimistically — never fail silently.
    console.warn('[chat-queue] queue full, rejecting message');
    _broadcastRejected('full', null, anchor);
    return null;
  }
  const item = _makeItem(clean, anchor);
  // A new prompt supersedes the automatic continuation. Let a compact already
  // in progress finish before draining this prompt, preserving FIFO order.
  const flow = _autoFlows.get(anchor?.instanceKey);
  if (flow?.confirmed && flow.sent) _finishAuto(flow, 'user-input');
  else if (flow) flow.shouldContinue = false;
  _items.push(item);
  _persistNow(); // write-through: the composer already cleared, so this is the only copy
  _clearRescueTimer();
  _broadcast(item, 'queued');
  let streaming = false;
  try { streaming = !!(_deps.isStreaming && _deps.isStreaming()); } catch { streaming = false; }
  if (!streaming) {
    // Frontend guessed busy but the server sees no API call in flight: the turn may have ended
    // just before enqueue and its turn-end hook already ran. Rescue after a short settle —
    // falling back to the idle poll (not a single shot) so a transient busy/approval state
    // retries within the poll budget instead of stranding the item.
    _rescueTimer = setTimeout(() => {
      _rescueTimer = null;
      // Parked, or a drain/send-now poll/dispatch already owns the next inject.
      if (_suppressDrain || _pollTimer || _dispatch) return;
      if (_safeToInject()) { _injectHead(); return; }
      _pollUntilSafe(() => { if (!_suppressDrain && !_dispatch) _injectHead(); }, () => { /* keep queued */ });
    }, RESCUE_AFTER_MS);
    if (typeof _rescueTimer.unref === 'function') _rescueTimer.unref();
  }
  return item;
}

/**
 * Remove one queued item by id. Returns true when found.
 * A dispatching item is owned by the dispatch slot: the removal is rejected and the current
 * snapshot is rebroadcast so a client that optimistically hid the bubble restores it.
 */
export function remove(id, anchor) {
  if (_dispatch && _dispatch.item.id === id) {
    _broadcast(_dispatch.item, 'dispatching');
    return false;
  }
  // Restored (restart-parked) items live outside the FIFO; removing one never touches _items.
  const rIdx = _restored.findIndex((it) => it.id === id);
  if (rIdx >= 0) {
    const candidate = _restored[rIdx];
    // Same scope AND same workspace (cwd) required — a same-basename twin view must not delete
    // another workspace's parked prompt.
    if (!_matchesScope(candidate.anchor, _normalizeScope(anchor)) || !_cwdMatches(candidate.anchor, _viewCwd(anchor))) {
      _broadcast(_publicRestoredItem(candidate), 'queued');
      return false;
    }
    const [removed] = _restored.splice(rIdx, 1);
    _persistNow();
    _broadcast(_publicRestoredItem(removed), 'queued');
    return true;
  }
  const idx = _items.findIndex((it) => it.id === id);
  if (idx < 0) return false;
  const item = _items[idx];
  if (!_matchesScope(item.anchor, _normalizeScope(anchor))) {
    _broadcast(item, 'queued');
    return false;
  }
  _items.splice(idx, 1);
  // Keep the dispatch slot's remembered FIFO position meaningful after a removal ahead of it.
  if (_dispatch && idx < _dispatch.index) _dispatch.index -= 1;
  _persistNow();
  _broadcast(item, 'queued');
  return true;
}

/**
 * Edit one queued item's text in place, preserving its FIFO position, id, ts and anchor.
 * Mirrors remove()'s guards: a dispatching item is owned by the dispatch slot (rejected + the
 * current snapshot rebroadcast), and scope/cwd checks stop a same-basename twin from editing
 * another workspace's prompt. The text is re-sanitized/capped exactly like enqueue() so the
 * bracketed-paste dispatch can never be broken by a crafted control byte and a restart never
 * silently truncates an over-long edit. Returns true when the edit was applied.
 */
export function update(id, text, anchor) {
  if (!_deps) return false;
  if (_dispatch && _dispatch.item.id === id) {
    _broadcast(_dispatch.item, 'dispatching');
    return false;
  }
  const clean = sanitizeInbound(text == null ? '' : String(text)).trim();
  if (!clean) return false;

  // Restored (restart-parked) items live outside the FIFO; editing one never touches _items.
  const rIdx = _restored.findIndex((it) => it.id === id);
  if (rIdx >= 0) {
    const candidate = _restored[rIdx];
    if (!_matchesScope(candidate.anchor, _normalizeScope(anchor)) || !_cwdMatches(candidate.anchor, _viewCwd(anchor))) {
      _broadcast(_publicRestoredItem(candidate), 'queued');
      return false;
    }
    if (clean.length > MAX_PERSIST_TEXT_LEN) return false;
    candidate.text = clean;
    _persistNow();
    _broadcast(_publicRestoredItem(candidate), 'queued');
    return true;
  }

  const idx = _items.findIndex((it) => it.id === id);
  if (idx < 0) return false;
  const item = _items[idx];
  if (!_matchesScope(item.anchor, _normalizeScope(anchor))) {
    _broadcast(item, 'queued');
    return false;
  }
  // strictAnchor items are never persisted, so the cap would be a pure new failure — exempt them.
  const isStrictAnchor = !!(item.anchor && item.anchor.strictAnchor);
  if (!isStrictAnchor && clean.length > MAX_PERSIST_TEXT_LEN) return false;
  item.text = clean;
  _persistNow();
  _broadcast(item, 'queued');
  return true;
}

/**
 * Drop queued items (session/workspace switch). With no anchor this keeps the historical
 * full-clear behavior; with an anchor only items whose sanitized scope matches every supplied
 * field are dropped. Also cancels pending timers and invalidates any in-flight inject whose
 * dispatch slot was dropped (gen bump) so an old-session message can never land in a fresh PTY.
 * Cannot cancel bytes already written to the PTY (best-effort, ~330ms window).
 */
export function clear(anchor) {
  for (const flow of _autoFlows.values()) {
    if (_matchesScope(flow.anchor, anchor)) _finishAuto(flow, 'clear');
  }
  const filter = _normalizeScope(anchor);
  if (!_hasScope(filter)) {
    // Full clear (legacy callers and stop/start paths).
    _gen++;
    _clearRescueTimer();
    _clearPollTimer();
    _clearEscTimer();
    const hadState = !!_dispatch || _items.length > 0 || _restored.length > 0;
    _dispatch = null;
    _items = [];
    _restored = [];
    _persistNow(); // mirror the (now empty) queue; restart-intent decides file deletion in stop()
    if (hadState) _broadcast();
    return;
  }

  // Scoped clear: keep other views' queued items AND their in-flight dispatch untouched.
  // Restored (restart-parked) items are EXEMPT — they survived a restart and must not be
  // silently dropped by an unrelated session/workspace switch (they'd become invisible
  // zombies the client already cleared locally).
  let removedQueued = false;
  const dispatchIndex = _dispatch ? _dispatch.index : 0;
  let removedBeforeDispatch = 0;
  const kept = [];
  _items.forEach((item, idx) => {
    if (_matchesScope(item.anchor, filter)) {
      removedQueued = true;
      if (_dispatch && idx < dispatchIndex) removedBeforeDispatch += 1;
    } else {
      kept.push(item);
    }
  });
  _items = kept;
  if (_dispatch) _dispatch.index = Math.max(0, dispatchIndex - removedBeforeDispatch);

  const droppedItem = _dispatch && _matchesScope(_dispatch.item.anchor, filter) ? _dispatch.item : null;
  if (droppedItem) {
    // This dispatch belonged to the cleared scope: invalidate its completion so a late
    // failure cannot requeue it after the switch.
    _gen++;
    _clearPollTimer();
    _clearEscTimer();
    _dispatch = null;
  }
  if (_items.length === 0 && !_dispatch) _clearRescueTimer();
  _persistNow(); // mirror the surviving queue (restored items are kept, not persisted away)
  if (removedQueued || droppedItem) {
    // A dropped dispatch carries its own scope; a pure queued-item clear is scoped by the
    // filter itself (synthetic trigger, no item second argument).
    _broadcast(droppedItem || { anchor: filter }, droppedItem ? 'dispatching' : undefined);
  } else if (_restored.length) {
    // The client already wiped its local queue on the switch (ChatView.jsx). If we skipped any
    // restored items, rebroadcast so they resurface instead of becoming invisible server-side.
    _broadcast({ anchor: filter });
  }
}

/**
 * Send-now: interrupt the running turn and inject this item immediately.
 * The item moves into the dispatch slot BEFORE the focus/ESC timer or any write, so it stays
 * visible as 'dispatching' throughout the interrupt/poll/write phases and cannot be acted on
 * twice. On poll timeout / write failure / throw it returns to its original FIFO position.
 *
 * Guard order matters (review P0): refuse BEFORE touching the queue when an inject or another
 * dispatch is in flight, so a double-action can never strand a removed-but-unsent message.
 * Rejections that target a known item rebroadcast the snapshot (clients replay dispatching).
 */
export function sendNow(id, anchor) {
  if (!_deps) return false;

  const filter = _normalizeScope(anchor);
  // Double click on the item already dispatching: reject + replay its dispatching snapshot.
  if (_dispatch && _dispatch.item.id === id) {
    _broadcast(_dispatch.item, 'dispatching');
    return false;
  }
  let queuedIdx = _items.findIndex((it) => it.id === id && !it.internal);
  if (queuedIdx >= 0 && !_matchesScope(_items[queuedIdx].anchor, filter)) {
    _broadcast(_items[queuedIdx], 'queued');
    return false;
  }
  if (queuedIdx >= 0) {
    const item = _items[queuedIdx];
    _cancelAutoFor(item.anchor?.instanceKey || filter.instanceKey, 'send-now');
    queuedIdx = _items.indexOf(item); // cancelling can remove a hidden continuation
  }
  // `_dispatch` covers any send-now/drain dispatch in flight (including its ESC-delay window);
  // `_injecting` covers an in-flight paste; `_pollTimer` also covers a resume/drain poll.
  if (_dispatch || _injecting || _pollTimer) {
    // Rejected operation on a known item: replay so a client-side optimistic action reverts.
    if (queuedIdx >= 0) _broadcast(_dispatch ? _dispatch.item : _items[queuedIdx], _dispatch ? 'dispatching' : 'queued');
    return false;
  }
  try {
    if (_deps.hasExternalInjection && _deps.hasExternalInjection()) {
      if (queuedIdx >= 0) _broadcast(_items[queuedIdx], 'queued');
      return false;
    }
  } catch { return false; }
  if (queuedIdx < 0) return false;
  const [item] = _items.splice(queuedIdx, 1);
  // NOTE: no persist here — _runSendNow → _startDispatch persists the slot claim ('selected').
  // A persist in this gap (item spliced out, slot not yet claimed) would write a snapshot that
  // contains the item NOWHERE, so a kill in that window would lose it.
  _runSendNow(item, queuedIdx);
  return true;
}

/**
 * Send a parked restored (restart-survivor) item NOW, into the caller's CURRENT conversation.
 * The stored anchor's instanceKey is dead after a restart, so the item is RE-ANCHORED to the
 * requesting view's `{project, instanceKey}` — this is what makes "立即追加" land in the
 * conversation the user is actually looking at, not a stale/ambiguous target. On any failure
 * the item returns to the parked restored list (never the auto-drain FIFO).
 */
export function sendRestoredNow(id, callerAnchor) {
  if (!_deps) return false;
  if (_dispatch && _dispatch.item.id === id) { _broadcast(_publicRestoredItem(_dispatch.item), 'dispatching'); return false; }
  const rIdx = _restored.findIndex((it) => it.id === id);
  if (rIdx < 0) return false;
  const candidate = _restored[rIdx];
  // Same-basename guard: refuse to send a prompt recovered for workspace A into workspace B's
  // conversation. Compared on the restart-stable absolute cwd; unknown cwd falls back to allow.
  if (!_cwdMatches(candidate.anchor, _viewCwd(callerAnchor))) { _broadcast(_publicRestoredItem(candidate), 'queued'); return false; }
  _cancelAutoFor(callerAnchor?.instanceKey, 'send-now');
  if (_dispatch || _injecting || _pollTimer) { _broadcast(_publicRestoredItem(candidate), 'queued'); return false; }
  try { if (_deps.hasExternalInjection && _deps.hasExternalInjection()) { _broadcast(_publicRestoredItem(candidate), 'queued'); return false; } }
  catch { return false; }
  const [item] = _restored.splice(rIdx, 1);
  // Re-anchor to the caller's live view scope (drop the dead instanceKey, keep project + cwd).
  const ca = _normalizeScope(callerAnchor);
  const newAnchor = {};
  if (ca.project) newAnchor.project = ca.project;
  if (ca.instanceKey) newAnchor.instanceKey = ca.instanceKey;
  if (item.anchor && item.anchor.sessionId) newAnchor.sessionId = item.anchor.sessionId;
  if (item.anchor && item.anchor.cwd) newAnchor.cwd = item.anchor.cwd;
  item.anchor = Object.keys(newAnchor).length ? newAnchor : item.anchor;
  item._restoredOrigin = true; // dispatch failure must return this to _restored, not the FIFO
  _runSendNow(item, 0);
  return true;
}

/** Shared send-now dispatch body: moves `item` into the dispatch slot and drives the
 *  interrupt / idle-poll / inject lifecycle. Failures restore via `_restoreDispatch`, which
 *  honors the item's restored origin. */
function _runSendNow(item, fromIndex) {
  _clearRescueTimer();

  const gen = _gen; // a clear()/stop() mid-flight invalidates the completion handlers below
  _startDispatch(item, fromIndex);

  const inject = () => {
    if (gen !== _gen) return;
    if (!_dispatch || _dispatch.item.id !== item.id) return;
    _writeDispatch(item, gen, 'chat-queue.send-now.inject');
  };
  const restore = () => {
    // Never blind-inject (see _pollUntilSafe). Park the item back at its original FIFO slot.
    if (gen !== _gen) return;
    if (!_dispatch || _dispatch.item.id !== item.id) return;
    _restoreDispatch();
  };

  // Busy check for the ITEM's own scope (anchor-scoped when available), not whichever PTY is
  // globally active: a background workspace's streaming must not decide whether THIS target gets
  // interrupted, and this target's streaming must not be masked by an idle global bucket (review:
  // force compaction would otherwise paste /compact into a busy target without interrupting it).
  const itemAnchor = item.anchor || null;
  const _scopedProbes = itemAnchor && typeof _deps.isTurnActiveFor === 'function' && typeof _deps.isStreamingFor === 'function';
  // Target-scoped idle probe for the poll/inject path: prefers the anchor-aware probes, plus the
  // claude-TUI kind + approval/external-injection guards; falls back to the global _safeToInject
  // when no scoped probe is wired. Mirrors _injectTextWhenIdle's targetIdle (review P1-1).
  const idleProbe = _scopedProbes
    ? (() => {
        if (!_deps) return false;
        if (_injecting) return false;
        try {
          if (_deps.isTurnActiveFor(itemAnchor)) return false;
          if (_deps.isStreamingFor(itemAnchor)) return false;
          if (typeof _deps.getPtyKindFor === 'function' && _deps.getPtyKindFor(itemAnchor) !== 'claude') return false;
          if (_deps.hasPendingApproval && _deps.hasPendingApproval()) return false;
          if (_deps.hasExternalInjection && _deps.hasExternalInjection()) return false;
        } catch (err) { reportSwallowed('chat-queue.probe', err); return false; }
        return true;
      })
    : _safeToInject;
  let streaming = false;
  try {
    if (_scopedProbes) {
      streaming = !!(_deps.isTurnActiveFor(itemAnchor) || _deps.isStreamingFor(itemAnchor));
    } else {
      streaming = !!(_deps.isStreaming && _deps.isStreaming());
    }
  } catch { streaming = false; }
  // Pending-approval guard (regression): the anchor-scoped busy check treats "turn active while a
  // tool approval is waiting" as streaming, but writing ESC here would cancel the user's pending
  // approval prompt — the OLD global-isStreaming path never did that (API-call-level idle during an
  // approval wait fell through to the idle poll). Don't touch the PTY while an approval is open;
  // just poll until it's answered, then inject.
  let pendingApproval = false;
  try { pendingApproval = !!(_deps.hasPendingApproval && _deps.hasPendingApproval()); } catch { pendingApproval = false; }
  if (item.internal && !streaming) item.flow.shouldContinue = false;
  if (streaming && pendingApproval) {
    _pollUntilSafe(inject, restore, idleProbe);
    return true;
  }
  if (streaming) {
    // Interrupt the item's own session, not whichever PTY is globally active.
    const writeFocus = (data, tag) => {
      try {
        if (item.internal && !_currentAuto(item.flow)) { _finishAuto(item.flow, 'stale-target'); return false; }
        if (item.anchor && typeof _deps.writeToPtyFor !== 'function') return false;
        const sent = item.anchor
          ? _deps.writeToPtyFor(data, { ...item.anchor, strict: true, ...(item.internal && { queueOwned: true }) }) !== false
          : _deps.writeToPty(data) !== false;
        if (sent === false) {
          _failDispatch(item, gen, tag);
          return false;
        }
        return true;
      } catch (err) {
        _failDispatch(item, gen, tag);
        reportSwallowed(tag, err);
        return false;
      }
    };
    if (writeFocus('\x1b[I', 'chat-queue.send-now.focus') === false) return true;
    _escTimer = setTimeout(() => {
      _escTimer = null;
      if (gen !== _gen || !_dispatch || _dispatch.item.id !== item.id) return;
      if (writeFocus('\x1b', 'chat-queue.send-now.esc') === false) return;
      // ESC does not cause a Stop hook. Release only the interrupted turn.
      if (item.internal) _deps.clearTurnActiveFor(item.anchor);
      _pollUntilSafe(inject, restore, idleProbe);
    }, STOP_ESC_DELAY_MS);
    if (typeof _escTimer.unref === 'function') _escTimer.unref();
  } else if (idleProbe()) {
    // Idle / parked queue (e.g. after Stop): no interrupt needed — inject right away.
    inject();
  } else {
    _pollUntilSafe(inject, restore, idleProbe);
  }
  return true;
}

function _currentAuto(flow) {
  return _autoFlows.get(flow.anchor.instanceKey) === flow && !flow.signal.aborted &&
    flow.isCurrent() && _deps.isAutoTargetLive(flow.anchor);
}

function _cancelAutoFor(instanceKey, reason) {
  const flow = _autoFlows.get(instanceKey);
  if (flow) _finishAuto(flow, reason);
}

function _finishAuto(flow, reason) {
  if (_autoFlows.get(flow.anchor.instanceKey) !== flow) return;
  _autoFlows.delete(flow.anchor.instanceKey);
  flow.signal.removeEventListener('abort', flow.abort);
  _items = _items.filter(item => item.flow !== flow);
  if (_dispatch?.item.flow === flow) {
    _clearPollTimer();
    _clearEscTimer();
    _dispatch = null;
  }
  flow.onFinish(reason ? { ok: false, reason } : { ok: true });
}

function _afterCompact(flow) {
  if (!_currentAuto(flow)) return _finishAuto(flow, 'stale-target');
  if (flow.shouldContinue) {
    _items.push({ ..._makeItem(flow.continuation, flow.anchor), internal: 'continue', flow });
    flow.onPhase('continue-queued');
  } else {
    _finishAuto(flow);
  }
  // Slash commands may never fire Stop. Reuse the idle drain, never send a second ESC.
  onTurnEnd();
}

export function onAutoCompactionSessionStart(payload) {
  if (!payload || payload.agentId || payload.source !== 'compact') return;
  const flow = _autoFlows.get(payload.instanceKey);
  if (!flow || flow.confirmed || payload.cwd !== flow.anchor.cwd ||
      payload.sessionId !== flow.anchor.sessionId || !Number.isFinite(payload.ts)) return;
  // A matching hook before Return belongs to another compaction. Do not
  // submit a second /compact or treat that hook as our success.
  if (flow.submittedAt == null) return _finishAuto(flow, 'unrelated-compact');
  if (payload.ts < flow.submittedAt) return;
  if (!_currentAuto(flow)) return _finishAuto(flow, 'stale-target');
  flow.confirmed = true;
  _deps.clearTurnActiveFor(flow.anchor);
  // A fast hook can beat the sequential writer's completion callback.
  if (flow.sent) _afterCompact(flow);
}

export function startAutoCompaction(anchor, options) {
  if (!anchor?.instanceKey || !anchor.sessionId || !anchor.project || !anchor.cwd ||
      !_deps?.writeToPtySequentialFor || !_deps.writeToPtyFor || !_deps.clearTurnActiveFor ||
      !_deps.isTurnActiveFor || !_deps.isStreamingFor || !_deps.isAutoTargetLive?.(anchor) ||
      options.signal.aborted || !options.isCurrent()) return { ok: false, reason: 'invalid-target' };
  if (_dispatch || _injecting || _pollTimer || _autoFlows.has(anchor.instanceKey) ||
      _deps.hasExternalInjection?.() || _deps.hasPendingApproval?.()) return { ok: false, reason: 'busy' };
  const flow = { ...options, anchor: { ...anchor, strictAnchor: true } };
  flow.abort = () => _finishAuto(flow, 'cancelled');
  flow.signal.addEventListener('abort', flow.abort, { once: true });
  _autoFlows.set(anchor.instanceKey, flow);
  const item = { ..._makeItem(sanitizeInbound(options.command), flow.anchor), internal: 'compact', flow };
  _runSendNow(item, 0);
  return { ok: true };
}

/**
 * Turn-end hook (Stop-hook POST arrival + debounced emit; idempotent). Drains the head item
 * once the TUI is observably idle. Suppressed after a user Stop until a new turn starts.
 */
export function onTurnEnd() {
  if (!_deps || _items.length === 0 || _injecting) return;
  // A dispatch (send-now or drain) or another pending poll already owns the next inject; let
  // it finish rather than clear a timer out from under it (clearing would strand the item).
  if (_dispatch || _pollTimer) return;
  _clearRescueTimer();
  if (_suppressDrain) return;
  if (_headIdle()) { _injectHead(); return; }
  _pollUntilSafe(() => { if (!_suppressDrain && !_dispatch) _injectHead(); }, () => { /* keep queued; next turn-end retries */ }, _headIdle);
}

/** Park the queue: the next turn-end(s) must not auto-drain (user pressed Stop). */
export function suppressNextDrain() {
  _suppressDrain = true;
  _clearRescueTimer();
}

/** A new turn started (streaming rising edge): re-arm automatic draining. */
export function onStreamingActivated() {
  _suppressDrain = false;
}

/** Server shutdown: drop timers AND queue state — parked items belong to the dying session
 *  and must not drain into the fresh PTY after a stop/start cycle.
 *  Persistence: on a deliberate stop the persisted file is deleted (the user walked away);
 *  on a self-restart/update (restartIntent set by the restart handler) the file is KEPT so
 *  the replacement process can restore the parked queue. */
export function stop() {
  _detachPtyInput?.();
  _detachPtyInput = null;
  for (const flow of _autoFlows.values()) _finishAuto(flow, 'shutdown');
  _clearRescueTimer();
  _clearPollTimer();
  _clearEscTimer();
  _injecting = false;
  _dispatch = null;
  _items = [];
  _restored = [];
  _suppressDrain = false;
  _gen++;
  _deletePersisted();
}

const RESUME_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Shared "inject a slash-command paste only when observably idle" core (2026-11).
 * Owns the single `_dispatch`/`_injecting`/`_pollTimer` slot discipline: refuses up-front when
 * any is owned (mirrors sendNow's guard) instead of clobbering a pending dispatch / drain poll
 * and stranding a queued message.
 *
 * Anchor-targeted busy probe: when the caller passes an anchor AND deps expose the target-scoped
 * probes (`isStreamingFor` / `getPtyKindFor`), the idle check is scoped to the TARGET workspace,
 * not the globally-bound one (the generic `_safeToInject` reads the bound project's streaming
 * state — a known multi-project limitation that would inject into a busy target or refuse an
 * idle one). Falls back to the global probes when target-scoped ones are not wired.
 *
 * @param {string} text — already-validated command text (caller sanitizes/validates shape)
 * @param {object|null} anchor — { project?, instanceKey? } routing target
 * @param {object} [opts] — { strict:boolean } forwarded to writeToPtySequentialFor
 * @returns Promise<{ok:true}|{ok:false,reason:'busy'|'no-deps'|'no-anchor'|'write-failed'}>
 */
function _injectTextWhenIdle(text, anchor, { strict = false } = {}) {
  return new Promise((resolve) => {
    if (!_deps) { resolve({ ok: false, reason: 'no-deps' }); return; }
    // Refuse BEFORE touching _pollUntilSafe: a dispatch (even in its ESC-delay window) or a
    // drain's poll owns the single timer slots — barging in would strand a queued message.
    if (_dispatch || _injecting || _pollTimer) { resolve({ ok: false, reason: 'busy' }); return; }

    // Target-scoped idle check. Uses the anchor-aware probes when available; falls back to the
    // global _safeToInject otherwise. Never falls through to an inject on a throwing probe.
    //   - isStreamingFor(anchor)  → target scope streaming (server wires streamingStateFor(scopeKeyOf(...)))
    //   - isTurnActiveFor(anchor) → target scope turn-level busy (turnStateFor); a turn-level truth
    //                               covers the per-API-call flicker gap the streaming probe has.
    //   - getPtyKindFor(anchor)   → target is a claude TUI
    const targetIdle = () => {
      if (!_deps) return false;
      if (_injecting) return false;
      try {
        if (typeof _deps.isTurnActiveFor === 'function' && _deps.isTurnActiveFor(anchor)) return false;
        if (typeof _deps.isStreamingFor === 'function' && _deps.isStreamingFor(anchor)) return false;
        if (typeof _deps.getPtyKindFor === 'function' && _deps.getPtyKindFor(anchor) !== 'claude') return false;
        // Fall back to the global probes only when no scoped probe is wired at all.
        if (typeof _deps.isStreamingFor !== 'function' && typeof _deps.isTurnActiveFor !== 'function') {
          if (_deps.getPtyKind && _deps.getPtyKind() !== 'claude') return false;
          if (_deps.isStreaming && _deps.isStreaming()) return false;
        }
        if (_deps.hasPendingApproval && _deps.hasPendingApproval()) return false;
        if (_deps.hasExternalInjection && _deps.hasExternalInjection()) return false;
      } catch (err) { reportSwallowed('chat-queue.probe', err); return false; }
      return true;
    };

    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    const inject = () => {
      _injecting = true;
      try {
        _deps.writeToPtySequentialFor(bracketPasteSubmit(text), (ok) => {
          _injecting = false;
          done(ok ? { ok: true } : { ok: false, reason: 'write-failed' });
        }, { settleMs: 250, strict }, anchor || {});
      } catch (err) {
        _injecting = false;
        reportSwallowed('chat-queue.inject', err);
        done({ ok: false, reason: 'write-failed' });
      }
    };
    if (targetIdle()) { inject(); return; }
    _pollUntilSafe(inject, () => done({ ok: false, reason: 'busy' }), targetIdle);
  });
}

/**
 * True /resume (2026-10-06): inject `/resume <uuid>` into a target project's running claude
 * PTY so the process switches INTO that session in place (Claude Code's native SessionStart
 * hook then re-binds the v2 writer via beginResumeSwitch). This is the in-process switch —
 * NOT a respawn — and must only happen when the TUI is observably idle.
 *
 * Promise-returning so the route can map the outcome to HTTP. Resolves:
 *   { ok:true }                 — the paste was written
 *   { ok:false, reason:'busy' } — TUI streaming / approval open / another inject, poll, or
 *                                 dispatch in flight / timed out waiting for idle (never blind-injects)
 *   { ok:false, reason:'bad-uuid' }     — sessionUuid is not a UUID shape
 *   { ok:false, reason:'no-deps' }      — initChatQueue never ran (SDK mode / not wired)
 *   { ok:false, reason:'write-failed' } — the PTY write failed or threw
 */
export function injectResumeCommand(sessionUuid, anchor) {
  if (!_deps) return Promise.resolve({ ok: false, reason: 'no-deps' });
  const uuid = sanitizeInbound(String(sessionUuid == null ? '' : sessionUuid)).trim();
  if (!RESUME_UUID_RE.test(uuid)) return Promise.resolve({ ok: false, reason: 'bad-uuid' });
  for (const flow of _autoFlows.values()) {
    if (_matchesScope(flow.anchor, anchor)) _finishAuto(flow, 'switch');
  }
  return _injectTextWhenIdle(`/resume ${uuid}`, anchor);
}

const COMPACT_CMD_RE = /^\/compact(\s|$)/;
const INJECT_CMD_MAX_LEN = 20000;

/**
 * Inject a `/compact <script>` (context compaction) command into the anchored claude PTY.
 * Stricter than injectResumeCommand on routing: strict:true is ALWAYS passed so an unresolved /
 * dead anchor fails (`target-gone`/`write-failed`) instead of falling back to the active PTY and
 * compacting the WRONG conversation (review P0). The target is also liveness-probed up front, and
 * a non-empty FIFO for the same scope returns `busy` (compaction must not jump ahead of queued
 * user messages).
 *
 * Resolves:
 *   { ok:true }                    — the paste was written to the anchored PTY
 *   { ok:false, reason:'busy' }    — target busy / slot owned / poll timeout (retryable)
 *   { ok:false, reason:'target-gone' } — anchor resolves to no live claude PTY
 *   { ok:false, reason:'bad-text' }    — not a `/compact` command / empty / over-length
 *   { ok:false, reason:'no-anchor' }   — no project/instance routing key supplied
 *   { ok:false, reason:'no-deps' }     — initChatQueue never ran (SDK mode / not wired)
 *   { ok:false, reason:'write-failed'} — the PTY write failed or threw
 */
export function injectCommand(text, anchor) {
  return new Promise((resolve) => {
    if (!_deps) { resolve({ ok: false, reason: 'no-deps' }); return; }
    const clean = sanitizeInbound(String(text == null ? '' : text)).trim();
    if (!clean || clean.length > INJECT_CMD_MAX_LEN || !COMPACT_CMD_RE.test(clean)) { resolve({ ok: false, reason: 'bad-text' }); return; }
    const a = anchor && typeof anchor === 'object' ? anchor : null;
    if (!a || !(a.project || a.instanceKey)) { resolve({ ok: false, reason: 'no-anchor' }); return; }
    // Liveness pre-flight: a dead/mis-resolved target never enters the poll loop.
    if (typeof _deps.hasLivePtyFor === 'function') {
      let live;
      try { live = _deps.hasLivePtyFor(a); } catch (err) { reportSwallowed('chat-queue.liveness-probe', err); live = undefined; }
      if (live === false) { resolve({ ok: false, reason: 'target-gone' }); return; }
    }
    // Fairness: refuse to jump ahead of queued user messages for the same scope. Live-only:
    // a parked restored (restart-survivor) bubble must NOT permanently block compaction.
    const qlen = _liveSnapshot(a).length;
    if (qlen > 0) { resolve({ ok: false, reason: 'busy' }); return; }
    _cancelAutoFor(a.instanceKey, 'manual-compact');
    resolve(_injectTextWhenIdle(clean, a, { strict: true }));
  });
}

export function __resetForTests() {
  stop();
  _restored = [];
  _restartIntent = false;
  _deps = null;
}

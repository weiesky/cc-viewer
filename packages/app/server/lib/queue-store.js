// queue-store.js — Disk persistence for the chat-composer busy queue (server restart survival).
//
// The queue is server-authoritative and lives in process memory (chat-queue.js `_items`,
// sdk-manager.js `_messageQueue`). A plain browser refresh already restores it via the
// reconnect `queue-state` replay; the ONLY gap is a Node process restart, which wipes the
// in-memory queue. This module mirrors the queue to a JSON file under LOG_DIR so a restart
// (crash / self-update) can restore it.
//
// Design (mirrors ask-store.js: in-memory authoritative, disk is a best-effort mirror):
// - In-memory queue stays authoritative; every mutator write-throughs a whole-file snapshot
//   via writeJsonAtomic (sync, tmp+rename). Persistence failure never breaks queue logic.
// - Per-owner files (`chat-queue-pty.<pid>.json`, `chat-queue-sdk.<instanceKey>.<pid>.json`)
//   so multiple cc-viewer processes sharing one LOG_DIR (ports auto-increment) never clobber
//   each other. At boot a process adopts only files whose recorded owner pid is DEAD.
// - Restore is "parked": callers re-add items as `restored` (never auto-drained) — a PTY
//   instanceKey is random per spawn and always dead after restart, so an auto-drained item
//   could paste into the wrong (brand-new) conversation. See chat-queue.js.
// - Read/hydrate NEVER touches the disk beyond reading (no mkdir) — only the write path
//   creates the directory (json-store's writeJsonAtomic mkdirs). Read-side no-side-effect.
//
// Boundary: L1-lib. Imports node builtins + ./json-store.js + ./error-report.js +
// ./pid-alive.js + ./im/im-bridge-core.js + ../../findcc.js (L0). No new allowlist entries.

import { existsSync, readFileSync, readdirSync, unlinkSync, renameSync } from 'node:fs';
import { upgradeProjectKey } from '@ccv/core/project-key';
import { join } from 'node:path';
import { writeJsonAtomic } from './json-store.js';
import { reportSwallowed } from './error-report.js';
import { isPidAlive } from './pid-alive.js';
import { sanitizeInbound } from './im/im-bridge-core.js';
import { LOG_DIR } from '../../findcc.js';

const SCHEMA_VERSION = 1;
const MAX_ITEMS = 50;                 // chat-queue.js / sdk-manager.js parity
const TTL_MS = 24 * 60 * 60 * 1000;   // drop items older than 24h
// Max persisted prompt length. Exported so the enqueue paths cap at the SAME limit — a queued
// prompt is then never silently truncated on restore. (im-bridge-core INJECT_CMD_MAX_LEN parity)
export const MAX_PERSIST_TEXT_LEN = 20000;
const MAX_TEXT_LEN = MAX_PERSIST_TEXT_LEN;
const FUTURE_SKEW_MS = 5 * 60 * 1000; // tolerate small forward clock skew on ts

// Process-level one-shot warn: a persistent disk failure (full / EACCES / SIGPIPE) would
// otherwise warn on every enqueue. Log once so the cause stays discoverable without spam.
let _loggedPersistError = false;

function _filePrefix(mode) { return mode === 'sdk' ? 'chat-queue-sdk.' : 'chat-queue-pty.'; }

/** The file this process owns for the given scope. Resolved lazily: setLogDir/--log-dir can
 *  change LOG_DIR at runtime, so never cache the path at module load. `scopeKey` is validated
 *  to a safe charset — it is interpolated into the file name, so an unvalidated key would be a
 *  path-traversal vector (defense-in-depth; today's only caller passes a `ccv-<hex>` key). */
export function queueStoreFile(mode, scopeKey) {
  const scope = (typeof scopeKey === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(scopeKey)) ? `.${scopeKey}` : '';
  return join(LOG_DIR, `${_filePrefix(mode)}${scope ? scope + '.' : ''}${process.pid}.json`);
}

function _scopeFromName(name, mode) {
  // Strip `chat-queue-<mode>.` prefix and `.<pid>.json` suffix → the middle scope key (sdk
  // instanceKey) or '' (pty, no scope). Returns null for non-matching / malformed names.
  const prefix = _filePrefix(mode);
  if (!name.startsWith(prefix) || !name.endsWith('.json')) return null;
  const mid = name.slice(prefix.length, -'.json'.length); // `<scope>.<pid>` or `<pid>`
  const dot = mid.lastIndexOf('.');
  if (dot < 0) return { scopeKey: '', pid: Number(mid) };
  return { scopeKey: mid.slice(0, dot), pid: Number(mid.slice(dot + 1)) };
}

/** Sanitize + validate one persisted item. Returns a clean item or null (drop). Never throws. */
function _cleanItem(raw, mode) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(raw.id) ? raw.id : null;
  if (!id) return null;
  const ts = Number(raw.ts);
  if (!Number.isFinite(ts)) return null;
  const now = Date.now();
  if (ts > now + FUTURE_SKEW_MS) return null;          // corrupt/future timestamp
  if (now - ts > TTL_MS) return null;                  // stale
  let text = typeof raw.text === 'string' ? raw.text : '';
  if (!text) return null;
  if (text.length > MAX_TEXT_LEN) text = text.slice(0, MAX_TEXT_LEN);
  text = sanitizeInbound(text).trim();
  if (!text) return null;
  const item = { id, text, ts };
  if (raw.restoredUncertain === true) item.restoredUncertain = true; // "may already have been sent"
  if (mode === 'pty') {
    const a = raw.anchor && typeof raw.anchor === 'object' ? raw.anchor : null;
    // strictAnchor (scheduled tasks / remote prompts) is machine-originated and bound to a
    // live instance; persisting it would either drop noisily or misroute. Never persist.
    if (a && a.strictAnchor) return null;
    const anchor = {};
    if (a && typeof a.project === 'string' && a.project) anchor.project = upgradeProjectKey(a.project, a.cwd);
    if (a && typeof a.sessionId === 'string' && a.sessionId) anchor.sessionId = a.sessionId;
    // Keep the restart-stable absolute cwd: it disambiguates same-basename projects on restore.
    if (a && typeof a.cwd === 'string' && a.cwd) anchor.cwd = a.cwd;
    // instanceKey is deliberately DROPPED: it is random per spawn and always dead after a
    // restart; keeping it would make the item invisible to the re-attached view and block the
    // sessionId route. The project is the durable scope. An item with no project is
    // unscopeable → drop (never resurrect into an unrelated conversation).
    if (!anchor.project) return null;
    item.anchor = anchor;
  }
  return item;
}

/** Apply TTL + cap to a cleaned item list, preserving FIFO order (never re-sort). */
function _evict(items) {
  const now = Date.now();
  const fresh = items.filter((it) => Number.isFinite(it.ts) && it.ts <= now + FUTURE_SKEW_MS && (now - it.ts) <= TTL_MS);
  // Keep the NEWEST MAX_ITEMS by FIFO position (the tail), counting the whole list.
  return fresh.length > MAX_ITEMS ? fresh.slice(fresh.length - MAX_ITEMS) : fresh;
}

/**
 * Load + clean the persisted queue for this process's own file (restart-in-place is not the
 * normal path — see adoptOrphanedQueues). Returns { items, dispatch } with items cleaned and
 * evicted. Read-only: never mkdir, never writes. Missing/corrupt → empty.
 */
export function loadQueueStore(mode, scopeKey) {
  return _readAndClean(queueStoreFile(mode, scopeKey), mode);
}

function _readAndClean(file, mode) {
  let raw;
  try {
    if (!existsSync(file)) return { items: [], dispatch: null, readFailed: false };
    raw = readFileSync(file, 'utf-8');
  } catch (err) {
    // Read-side failure (EMFILE/ENFILE/EIO/perm) is TRANSIENT and distinct from corruption —
    // the caller must NOT delete the only copy on this signal.
    reportSwallowed('queue-store.read', err);
    return { items: [], dispatch: null, readFailed: true };
  }
  try {
    if (!raw.trim()) return { items: [], dispatch: null, readFailed: false };
    let data;
    try { data = JSON.parse(raw); }
    catch (err) { reportSwallowed('queue-store.parse', err); return { items: [], dispatch: null, readFailed: false, corrupt: true }; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { items: [], dispatch: null, readFailed: false, corrupt: true };
    if (data.v !== SCHEMA_VERSION || data.mode !== mode) return { items: [], dispatch: null, readFailed: false, corrupt: true };
    const items = _evict((Array.isArray(data.items) ? data.items : []).map((r) => _cleanItem(r, mode)).filter(Boolean));
    // The in-flight dispatch slot: `selected` (no bytes yet) restores as a normal parked item;
    // `writing` (paste/push begun) is ambiguous — it may have been delivered, so it is flagged
    // `restoredUncertain` and NEVER auto-drained. It rejoins the parked list, not the FIFO.
    let dispatch = null;
    const d = data.dispatch;
    if (d && typeof d === 'object') {
      const cleanD = _cleanItem(d.item || {}, mode);
      if (cleanD) dispatch = { item: cleanD, phase: d.phase === 'writing' ? 'writing' : 'selected' };
    }
    return { items, dispatch, readFailed: false };
  } catch (err) {
    reportSwallowed('queue-store.read', err);
    return { items: [], dispatch: null, readFailed: false, corrupt: true };
  }
}

/**
 * Write-through the whole queue snapshot for this process's scope. Best-effort: a persistence
 * failure is reported (once) and swallowed, never breaking the queue. `items` are the parked
 * FIFO entries; `dispatch` is the optional in-flight `{ item, phase }`.
 */
export function saveQueueStore(mode, scopeKey, { items, dispatch } = {}) {
  const file = queueStoreFile(mode, scopeKey);
  const body = {
    v: SCHEMA_VERSION,
    mode,
    savedAt: Date.now(),
    owner: { pid: process.pid, startedAt: _startedAt() },
    // strictAnchor items (scheduled tasks / remote prompts) are machine-originated and bound
    // to a live instance — they must never be persisted (they'd drop noisily or misroute).
    items: (Array.isArray(items) ? items : []).filter((it) => !(it && it.anchor && it.anchor.strictAnchor)).map(_serializeItem),
    dispatch: dispatch && dispatch.item && !(dispatch.item.anchor && dispatch.item.anchor.strictAnchor)
      ? { item: _serializeItem(dispatch.item), phase: dispatch.phase === 'writing' ? 'writing' : 'selected' }
      : null,
  };
  try {
    writeJsonAtomic(file, body, { mode: 0o600 });
  } catch (err) {
    if (!_loggedPersistError) {
      _loggedPersistError = true;
      try { console.warn(`[cc-viewer] queue-store persistence failed (will retry silently): ${err?.message || err}`); } catch {}
    }
    reportSwallowed('queue-store.write', err);
  }
}

function _serializeItem(item) {
  const out = { id: item.id, text: item.text, ts: item.ts };
  if (item.restoredUncertain) out.restoredUncertain = true; // survives a further restart
  if (item.anchor && typeof item.anchor === 'object') {
    const a = {};
    if (typeof item.anchor.project === 'string' && item.anchor.project) a.project = item.anchor.project;
    if (typeof item.anchor.sessionId === 'string' && item.anchor.sessionId) a.sessionId = item.anchor.sessionId;
    if (typeof item.anchor.cwd === 'string' && item.anchor.cwd) a.cwd = item.anchor.cwd;
    if (Object.keys(a).length) out.anchor = a;
  }
  return out;
}

let _processStartedAt = 0;
function _startedAt() {
  if (!_processStartedAt) _processStartedAt = Date.now();
  return _processStartedAt;
}

/** Delete this process's persisted queue file for the scope (deliberate stop / clear / switch). */
export function deleteQueueStore(mode, scopeKey) {
  const file = queueStoreFile(mode, scopeKey);
  try { if (existsSync(file)) unlinkSync(file); } catch (err) { reportSwallowed('queue-store.delete', err); }
}

/**
 * Boot-time adoption: scan LOG_DIR for orphaned queue files of this mode (owner pid dead) and
 * return their cleaned contents, claiming each via an atomic rename so two concurrent boots
 * cannot double-adopt. Live-owner files are left untouched (pid reuse fails safe: skipped).
 * Also sweeps stale tmp files and files past the TTL. Read+rename only on orphaned files;
 * never creates the directory.
 *
 * `scopeKey` (optional) restricts adoption to ONE scope's file. CRITICAL for SDK mode: one
 * process hosts many workspace sessions, and each hydrates independently — without the filter
 * the first session to init would consume (and delete) EVERY workspace's queue file, silently
 * losing the others' parked prompts. PTY mode is a single global queue (scopeKey ''), so it
 * adopts unfiltered.
 *
 * Returns an array of { scopeKey, items, dispatch } for the caller to hydrate from.
 */
export function adoptOrphanedQueues(mode, scopeKey) {
  const adopted = [];
  let names;
  try {
    if (!existsSync(LOG_DIR)) return adopted;
    names = readdirSync(LOG_DIR);
  } catch (err) { reportSwallowed('queue-store.restore', err); return adopted; }
  const prefix = _filePrefix(mode);
  const now = Date.now();
  // Extract the trailing pid from a litter name (`...json.tmp-<pid>-<rand>` or
  // `...json.restoring-<pid>`). Returns null when unparseable.
  const litterPid = (name, marker) => {
    const i = name.indexOf(marker);
    if (i < 0) return null;
    const rest = name.slice(i + marker.length);            // `<pid>-<rand>` or `<pid>`
    const m = /^(\d+)/.exec(rest);
    return m ? Number(m[1]) : null;
  };
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    // Crash litter from a mid-write (`…tmp-<pid>-<rand>`): sweep only when the WRITING pid is
    // dead — a live concurrent process's in-flight tmp must be left alone.
    if (name.includes('.json.tmp-')) {
      const p = litterPid(name, '.json.tmp-');
      if (p !== null && p !== process.pid && !isPidAlive(p)) { try { unlinkSync(join(LOG_DIR, name)); } catch {} }
      continue;
    }
    // A `.restoring-<pid>` file is a claim whose adopter CRASHED between rename and read — the
    // queue's only copy lives here, so ADOPT it (when its claiming pid is dead), never delete it.
    // A live adopter's claim is left for it to finish.
    if (name.includes('.json.restoring-')) {
      const p = litterPid(name, '.json.restoring-');
      if (p === null || p === process.pid || isPidAlive(p)) continue;
      const parsed = _scopeFromName(name.replace(/\.json\.restoring-\d+$/, '.json'), mode);
      if (!parsed) continue;
      if (scopeKey !== undefined && parsed.scopeKey !== scopeKey) continue;
      const full = join(LOG_DIR, name);
      const { items, dispatch, readFailed, corrupt } = _readAndClean(full, mode);
      if (readFailed) continue;                       // transient read error — keep the only copy for next boot
      if (corrupt) { try { renameSync(full, `${full}.corrupt-${process.pid}`); } catch {} continue; } // preserve, don't destroy
      try { unlinkSync(full); } catch {}
      const newest = items.length ? items[items.length - 1].ts : 0;
      if ((items.length || dispatch) && !(items.length && (now - newest) > TTL_MS)) adopted.push({ scopeKey: parsed.scopeKey, items, dispatch });
      continue;
    }
    const parsed = _scopeFromName(name, mode);
    if (!parsed) continue;
    if (scopeKey !== undefined && parsed.scopeKey !== scopeKey) continue; // adopt only the caller's own scope
    if (!Number.isInteger(parsed.pid) || parsed.pid <= 0) continue;
    if (parsed.pid === process.pid) continue;             // our own live file — not an orphan
    if (isPidAlive(parsed.pid)) continue;                 // live owner — never touch (pid-reuse safe)
    const file = join(LOG_DIR, name);
    // Claim by atomic rename before reading so a concurrent boot cannot adopt the same file.
    const claim = `${file}.restoring-${process.pid}`;
    try { renameSync(file, claim); } catch (err) { if (err && err.code !== 'ENOENT') reportSwallowed('queue-store.restore', err); continue; }
    const { items, dispatch, readFailed, corrupt } = _readAndClean(claim, mode);
    if (readFailed) { try { renameSync(claim, file); } catch {} continue; } // transient — restore the original name, keep the only copy
    if (corrupt) { try { renameSync(claim, `${file}.corrupt-${process.pid}`); } catch {} continue; } // preserve, don't destroy
    try { unlinkSync(claim); } catch {}
    // Drop files whose newest item is already past the TTL (nothing actionable to restore).
    const newest = items.length ? items[items.length - 1].ts : 0;
    if (!items.length && !dispatch) continue;
    if (items.length && (now - newest) > TTL_MS) continue;
    adopted.push({ scopeKey: parsed.scopeKey, items, dispatch });
  }
  return adopted;
}

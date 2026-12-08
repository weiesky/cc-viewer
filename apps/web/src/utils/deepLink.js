/**
 * Session deep-link (hash anchor) helpers — `#/<token>`.
 *
 * A shared URL carries the session's identity in the hash so copying the
 * address bar lets a teammate (or a later self) open the exact conversation.
 * The token is a single bare value — never a project/instance qualifier stack:
 *   - `#/<sessionId>`  — UUID-shaped → the session itself.
 *   - `#/<projectName>` — anything else → the project's newest session
 *     (server resolves meta.startTs DESC; same-named multi-session picks latest).
 *   - `#/tmp-<rand>`   — a session that has not minted its real sessionId yet
 *     (Claude only assigns one on the first turn). A localStorage map bridges
 *     the tmp id to the real sessionId once it appears; the mapping is local to
 *     the browser that created it (a tmp link opened elsewhere cannot resolve).
 *
 * Pure + dependency-free (no DOM/React) so it is node-testable; the `storage`
 * and `win` parameters are the test seams (house precedent:
 * utils/viewedWorkspaceStorage.js). All storage access is best-effort.
 */

export const DEEP_LINK_TMP_MAP_KEY = 'ccv_deepLinkTmpMap';

const SID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TMP_RE = /^tmp-[0-9a-f]{8,}$/i;
const TMP_PREFIX = 'tmp-';
// Cap + TTL keep the tmp map from growing unbounded (abandoned sessions never
// mint a real id, so their entries would otherwise linger forever).
const TMP_MAP_MAX = 50;
const TMP_MAP_TTL_MS = 7 * 24 * 3600 * 1000;

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function defaultWindow() {
  try {
    return typeof window !== 'undefined' ? window : null;
  } catch {
    return null;
  }
}

/** The hash token without the leading `#`/`#/`, or '' when absent. */
export function readDeepLinkToken(win = defaultWindow()) {
  if (!win || !win.location) return '';
  const hash = typeof win.location.hash === 'string' ? win.location.hash : '';
  const trimmed = hash.replace(/^#\/?/, '');
  return trimmed;
}

/**
 * Classify a deep-link token.
 * @returns {{ kind: 'session'|'project'|'tmp', value: string } | null}
 *   session = UUID-shaped sessionId; project = a project name; tmp = a
 *   not-yet-minted session placeholder. null = empty/blank.
 */
export function classifyDeepLinkToken(token) {
  const t = typeof token === 'string' ? token.trim() : '';
  if (!t) return null;
  if (TMP_RE.test(t)) return { kind: 'tmp', value: t };
  if (SID_RE.test(t)) return { kind: 'session', value: t.toLowerCase() };
  return { kind: 'project', value: t };
}

/** True when `token` is a real sessionId (UUID) — i.e. safe to write/share. */
export function isSessionIdToken(token) {
  return typeof token === 'string' && SID_RE.test(token);
}

/**
 * Write the hash to `#/<token>` without a navigation or a history entry.
 * No-op for empty tokens and when the hash already matches. Never throws.
 */
export function writeDeepLinkToken(token, win = defaultWindow()) {
  if (!win || !win.location || !win.history) return;
  const t = typeof token === 'string' ? token.trim() : '';
  if (!t) return;
  const target = `#/${t}`;
  try {
    if (win.location.hash === target) return;
    const url = `${win.location.pathname || ''}${win.location.search || ''}${target}`;
    win.history.replaceState(null, '', url);
  } catch { /* best-effort; hash sync must never break the view */ }
}

/** Clear the hash (back to no anchor). Best-effort. */
export function clearDeepLinkToken(win = defaultWindow()) {
  if (!win || !win.location || !win.history) return;
  try {
    if (!win.location.hash) return;
    const url = `${win.location.pathname || ''}${win.location.search || ''}`;
    win.history.replaceState(null, '', url);
  } catch { /* ignore */ }
}

// ─── tmp → sessionId mapping (localStorage) ────────────────────────────────

function readMap(storage) {
  if (!storage) return {};
  let raw = null;
  try { raw = storage.getItem(DEEP_LINK_TMP_MAP_KEY); } catch { return {}; }
  if (!raw) return {};
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return {}; }
  return (parsed && typeof parsed === 'object') ? parsed : {};
}

function writeMap(map, storage) {
  if (!storage) return;
  try { storage.setItem(DEEP_LINK_TMP_MAP_KEY, JSON.stringify(map)); } catch { /* quota/private mode */ }
}

function pruneMap(map, now) {
  // Keep well-formed entries (a real sessionId string OR an unresolved null) that
  // are still within the TTL; drop malformed rows. Newest-first, capped.
  const entries = Object.entries(map)
    .filter(([, v]) => v && (typeof v.sessionId === 'string' || v.sessionId === null) && typeof v.ts === 'number' && (now - v.ts) < TMP_MAP_TTL_MS);
  entries.sort((a, b) => b[1].ts - a[1].ts);
  return Object.fromEntries(entries.slice(0, TMP_MAP_MAX));
}

/** Record (or refresh) a tmp id that has no real sessionId yet. */
export function registerTmpDeepLink(tmpId, storage = defaultStorage(), now = Date.now()) {
  if (!TMP_RE.test(typeof tmpId === 'string' ? tmpId : '')) return;
  const map = readMap(storage);
  map[tmpId] = { sessionId: null, ts: now };
  writeMap(pruneMap(map, now), storage);
}

/** Bind a tmp id to its real sessionId once the session mints one. */
export function resolveTmpDeepLink(tmpId, sessionId, storage = defaultStorage(), now = Date.now()) {
  if (!TMP_RE.test(typeof tmpId === 'string' ? tmpId : '')) return;
  if (!isSessionIdToken(sessionId)) return;
  const map = readMap(storage);
  map[tmpId] = { sessionId, ts: now };
  writeMap(pruneMap(map, now), storage);
}

/** Resolve a tmp id to its real sessionId, or null when unknown/expired. */
export function lookupTmpDeepLink(tmpId, storage = defaultStorage(), now = Date.now()) {
  if (!TMP_RE.test(typeof tmpId === 'string' ? tmpId : '')) return null;
  const map = readMap(storage);
  const rec = map[tmpId];
  if (!rec || typeof rec.sessionId !== 'string' || !rec.sessionId) return null;
  if (typeof rec.ts === 'number' && (now - rec.ts) >= TMP_MAP_TTL_MS) return null;
  return isSessionIdToken(rec.sessionId) ? rec.sessionId : null;
}

/** Mint a fresh tmp id for a session that has no real sessionId yet. */
export function mintTmpDeepLinkId(rand = Math.random) {
  // 16 hex chars from crypto-less randomness; collisions across the TTL window
  // are improbable and only cost a missed tmp mapping (fails open to bound).
  let s = '';
  for (let i = 0; i < 16; i++) s += Math.floor(rand() * 16).toString(16);
  return `${TMP_PREFIX}${s}`;
}

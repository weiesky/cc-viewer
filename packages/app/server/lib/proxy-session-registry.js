// Per-session (per SDK instance) proxy binding. Maps an SDK instanceKey to the
// session's proxy choice ({ main, roles, origin, workspace? }) so one session's
// proxy change never leaks into another session sharing the same ccv process.
//
// This is intentionally process-local and IN-MEMORY ONLY: bindings are seeded when
// a session is registered/activated and dropped when it closes or the process stops.
// The live binding itself is never persisted here — but a session-scope POST
// (routes/preferences.js) mirrors the user's choice into the OWNING workspace's
// session-pick.json slot so a restart re-seeds NEW sessions from the last pick
// (see writeSessionPickFor in interceptor.js). That slot is NOT the workspace
// default file, so it never re-aligns running seed-origin sibling sessions.
//
// Boundary: this is an L1 lib. It must NOT import sdk-manager (that would eagerly
// load the Agent SDK in PTY mode) or interceptor (an L2 consumer). interceptor
// registers a global-default provider here; proxy.js and the fetch hook read the
// per-request override through interceptor, never from sdk-manager directly.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOG_DIR } from '../../findcc.js';
import { reportSwallowed } from './error-report.js';

const INSTANCE_KEY_RE = /^ccv-[0-9a-f]+$/;
const MAX_ENTRIES = 1024; // defensive cap: an unbounded map would be a slow leak

// instanceKey -> {
//   main: profileId|'max',
//   roles: { subagent, teammate },
//   origin: 'seed'|'user',   // provenance: snapshotted at seed vs explicit session-scope choice
//   workspace?: string,      // owning workspace's project key (opaque to this module);
//                            // set at seed and preserved across user writes so a later
//                            // session-scope POST can mirror the choice to that workspace
// }
// 'max' is the explicit "Default" (no rewrite) value and MUST be stored verbatim —
// an absent mapping means "not bound" (fall back to the process-global profile),
// which is a different thing from "this session explicitly chose Default".
//
// `origin` exists so a workspace active/roles change can re-align ONLY the bindings that
// were auto-seeded from the workspace ('seed') and never the ones a user explicitly picked
// ('user'). Entries without `origin` (in-memory survivors of a hot reload) are treated as
// 'user' — we never auto-overwrite a choice we cannot prove was seeded.
const _byInstance = new Map();

let _globalDefaultProvider = null;
// Returns { main, roles } used to SEED a fresh session's binding — the workspace-effective
// main (getActiveProfileId: workspace override > profile.json.active) and the workspace's
// stored role assignments, so a seeded session matches the legacy behavior exactly (same
// upstream as an unbound request AND the same sub/teammate routing).
let _seedProvider = null;

export function isValidInstanceKey(key) {
  return typeof key === 'string' && INSTANCE_KEY_RE.test(key);
}

// interceptor registers the live global-default reader (profile.json.active) here so
// seeding can resolve the default without this module importing interceptor (L2).
export function registerGlobalDefaultProvider(fn) {
  _globalDefaultProvider = typeof fn === 'function' ? fn : null;
}

// interceptor registers the workspace-effective seed reader ({ main, roles }).
export function registerSeedProvider(fn) {
  _seedProvider = typeof fn === 'function' ? fn : null;
}

// The global default profile id: the registered provider first (live value), then a
// one-off disk read of profile.json.active (so sdk-manager tests / early boot that
// haven't registered a provider still resolve), then 'max'.
export function getGlobalDefaultProfileId() {
  if (_globalDefaultProvider) {
    try {
      const v = _globalDefaultProvider();
      if (typeof v === 'string' && v) return v;
    } catch (err) {
      reportSwallowed('proxy-session-registry.defaultProvider', err);
    }
  }
  try {
    const data = JSON.parse(readFileSync(join(LOG_DIR, 'profile.json'), 'utf8'));
    if (typeof data?.active === 'string' && data.active) return data.active;
  } catch { /* missing/corrupt profile.json → fall through to 'max' */ }
  return 'max';
}

// The seed { main, roles } for a fresh session: the registered seed provider first;
// falls back to the global default main with follow/follow roles.
function _seedValue() {
  if (_seedProvider) {
    try {
      const v = _seedProvider();
      if (v && typeof v === 'object' && typeof v.main === 'string' && v.main) {
        return {
          main: v.main,
          roles: {
            subagent: typeof v.roles?.subagent === 'string' && v.roles.subagent ? v.roles.subagent : 'follow',
            teammate: typeof v.roles?.teammate === 'string' && v.roles.teammate ? v.roles.teammate : 'follow',
          },
        };
      }
    } catch (err) {
      reportSwallowed('proxy-session-registry.seedProvider', err);
    }
  }
  return { main: getGlobalDefaultProfileId(), roles: { subagent: 'follow', teammate: 'follow' } };
}

export function getSessionProxy(instanceKey) {
  if (!isValidInstanceKey(instanceKey)) return undefined;
  return _byInstance.get(instanceKey);
}

// Normalize a { main, roles } payload into the stored shape. 'max' is a valid explicit
// Default for main and for each role; unknown/invalid values fall back to the global
// default main and follow/follow roles.
function _normalizeBinding({ main, roles } = {}) {
  return {
    main: typeof main === 'string' && main ? main : getGlobalDefaultProfileId(),
    roles: {
      subagent: typeof roles?.subagent === 'string' && roles.subagent ? roles.subagent : 'follow',
      teammate: typeof roles?.teammate === 'string' && roles.teammate ? roles.teammate : 'follow',
    },
  };
}

// Validate + FIFO-evict + write. `origin` records the caller's intent ('user' vs 'seed');
// `workspace` (owning workspace's project key) is stored for any origin when provided —
// seeds set it, and user writes carry it forward so the choice can later be mirrored to
// the owning workspace's active-profile.json.
function _writeBinding(instanceKey, value, origin, workspace) {
  if (!isValidInstanceKey(instanceKey)) return false;
  const binding = { ..._normalizeBinding(value), origin };
  if (typeof workspace === 'string' && workspace) binding.workspace = workspace;
  if (_byInstance.size >= MAX_ENTRIES && !_byInstance.has(instanceKey)) {
    // Evict the oldest entry (Map preserves insertion order).
    const oldest = _byInstance.keys().next().value;
    _byInstance.delete(oldest);
  }
  _byInstance.set(instanceKey, binding);
  return true;
}

// Overwrite a session's binding (user-driven change). Once a user has explicitly chosen,
// the binding is pinned as 'user' and is never auto-overwritten by a workspace change for
// the life of the session (it is only dropped when the session closes or the process stops).
// The owning workspace tag set at seed time is carried forward so the choice can be
// mirrored to that workspace's active-profile.json (restart re-seeds from the last pick).
export function setSessionProxyProfile(instanceKey, value = {}) {
  const workspace = _byInstance.get(instanceKey)?.workspace;
  return _writeBinding(instanceKey, value, 'user', workspace);
}

// Seed a session's binding ONLY when none exists yet (a returning/reattached session
// must never lose the choice the user already made). Seeds from the workspace-effective
// main + stored roles (via the seed provider) so a fresh session matches legacy behavior.
// `workspace` marks the binding as belonging to that workspace so it can be re-aligned
// when that workspace's active/roles change.
export function seedSessionProxyProfile(instanceKey, workspace) {
  if (!isValidInstanceKey(instanceKey)) return false;
  if (_byInstance.has(instanceKey)) return false;
  return _writeBinding(instanceKey, _seedValue(), 'seed', workspace);
}

export function isSeedOriginBinding(entry) {
  return !!entry && entry.origin === 'seed';
}

// Pin the workspace's session-pick onto the session so it survives reconcile. A binding
// seeded from session-pick.json is stored with origin 'seed', which makes it
// indistinguishable from a workspace-default seed — so the next `_loadProxyProfile` →
// `reseedSeedOriginBindings` (fired e.g. by the boot-time profile.json vault-migration
// rewrite ~1.5s after start) would silently re-align it back to the workspace default
// (active-profile.json), resurrecting the very value the pick was meant to override.
// Re-writing the SAME pick value with origin 'user' exempts it from reconcile (reseed
// only touches 'seed' entries), pinning the user's choice for the life of the session.
// Idempotent: a binding already holding this exact pick as 'user' is left untouched; a
// DIFFERENT explicit 'user' choice (made after the pick was persisted) is never
// clobbered. Returns true when the binding now holds the pick with origin 'user'.
export function pinSessionProxyPick(instanceKey, { main, roles } = {}) {
  if (!isValidInstanceKey(instanceKey)) return false;
  if (typeof main !== 'string' || !main) return false;
  const existing = _byInstance.get(instanceKey);
  if (existing && existing.origin === 'user' && existing.main === main) return true; // already pinned
  if (existing && existing.origin === 'user') return false; // a live explicit choice wins
  // Carry the existing workspace tag forward exactly like a user write does.
  return _writeBinding(instanceKey, { main, roles }, 'user', existing?.workspace);
}

// Re-align seed-origin bindings to the workspace's current { main, roles }. Only entries
// seeded from a workspace are updated; explicit 'user' choices and provenance-less entries
// are left untouched. When `workspace` is given, only bindings belonging to it change.
// `nextSeed.main` is required — a missing/empty main is a no-op (returns 0). Returns the
// number of bindings updated (for tests/diagnostics). Uses Map.set on an existing key so
// FIFO insertion order is preserved. Each updated entry gets its own roles copy so a later
// in-place role edit (pruneSessionProxyProfiles) can never bleed across sibling bindings.
export function reseedSeedOriginBindings(nextSeed, { workspace } = {}) {
  if (!nextSeed || typeof nextSeed.main !== 'string' || !nextSeed.main) return 0;
  const n = _normalizeBinding(nextSeed);
  let updated = 0;
  for (const [key, entry] of _byInstance) {
    if (!isSeedOriginBinding(entry)) continue;
    if (workspace !== undefined && entry.workspace !== workspace) continue;
    const roles = entry.roles || {};
    if (entry.main === n.main
      && roles.subagent === n.roles.subagent
      && roles.teammate === n.roles.teammate) continue;
    _byInstance.set(key, { ...entry, main: n.main, roles: { ...n.roles } });
    updated++;
  }
  return updated;
}

export function clearSessionProxyProfile(instanceKey) {
  return _byInstance.delete(instanceKey);
}

export function clearSessionProxyProfiles() {
  _byInstance.clear();
}

// A deleted profile must not leave a dangling binding behind: drop mappings whose
// main (or a role) points at a profile that no longer exists. 'max' and 'follow'
// are always valid. Resolution also falls back at read time, so this is belt+braces.
export function pruneSessionProxyProfiles(validIds) {
  if (!(validIds instanceof Set)) return;
  const valid = (id) => id === 'max' || id === 'follow' || validIds.has(id);
  for (const [key, entry] of _byInstance) {
    if (!valid(entry.main)) { _byInstance.delete(key); continue; }
    if (!valid(entry.roles.subagent)) entry.roles.subagent = 'follow';
    if (!valid(entry.roles.teammate)) entry.roles.teammate = 'follow';
  }
}

export function listSessionProxyProfiles() {
  return [..._byInstance.entries()].map(([instanceKey, v]) => ({ instanceKey, ...v }));
}

export function __resetSessionProxyProfilesForTests() {
  _byInstance.clear();
  // NOTE: providers (_globalDefaultProvider / _seedProvider) are owned by the registrar
  // (interceptor) and intentionally NOT cleared here — clearing them would silently
  // degrade later seeds to the disk fallback within the same process.
}

// Insert a raw entry verbatim (e.g. one with no `origin`) to lock down the migration
// behavior for pre-provenance in-memory bindings.
export function __putRawEntryForTests(instanceKey, entry) {
  if (!isValidInstanceKey(instanceKey)) return false;
  _byInstance.set(instanceKey, entry);
  return true;
}

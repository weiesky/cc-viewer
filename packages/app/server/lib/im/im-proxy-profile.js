// Per-platform proxy-profile pin for IM SDK workers.
//
// An IM worker binds its interceptor workspace from process.cwd() (= IM_<id>) the moment
// server/proxy.js → server/interceptor.js is imported, and reads <LOG_DIR>/IM_<id>/
// active-profile.json at module top. So the pin must be written BEFORE that import — cli.js
// calls applyImProxyProfile() just before importing proxy.js.
//
// Source of truth: the platform's config (`preferences.json.<platform>.proxyProfileId`). The
// workspace file is a projection of that config, re-asserted on every boot. We deliberately do
// NOT reuse interceptor's _writeWorkspaceActive (private, returns bool, swallows) or
// mergeActivePayload for the clear path: mergeActivePayload coerces a non-string activeId to
// 'max' (an explicit Default pin), which cannot express "clear the override and follow global".
// Omitting the activeId key restores the global fallback (see _readWorkspaceActive, which only
// honors a string activeId). Reads/writes go through the shared json-store kernel (atomic, 0600).
//
// "Unset" vs "explicitly cleared": an empty config pin is ambiguous — it is both the factory
// state and the value after a user clears the selector. A marker file (.proxy-pin-bootstrapped)
// records that first-boot adoption has already run: before the marker, an existing workspace pin
// (set via the worker's own proxy UI) is ADOPTED into the config rather than discarded; after the
// marker, an empty config authoritatively clears the override.
import { join } from 'node:path';
import { existsSync, writeFileSync } from 'node:fs';
import { reportSwallowed } from '../error-report.js';
import { readJsonStrict, writeJsonAtomic } from '../json-store.js';
import { normalizeRoles } from '../interceptor-core.js';
import { loadConfig, saveConfig } from './im-config.js';
import { imDir } from './im-lock.js';
import { LOG_DIR } from '../../../findcc.js';

const BOOTSTRAP_MARK = '.proxy-pin-bootstrapped';

function profileIdsOrNull() {
  // null = profile.json absent/unreadable (unknown, not "empty").
  const file = join(LOG_DIR, 'profile.json');
  const r = readJsonStrict(file);
  if (r.state === 'corrupt') {
    reportSwallowed('im-proxy-profile.read-profile-json', new Error(`profile.json unreadable: ${file}`));
    return null;
  }
  if (r.state !== 'ok') return null;
  return new Set((r.data?.profiles || []).filter((p) => p && typeof p.id === 'string').map((p) => p.id));
}

function markBootstrapped(id) {
  try { writeFileSync(join(imDir(id), BOOTSTRAP_MARK), '', { mode: 0o600 }); }
  catch (err) { reportSwallowed('im-proxy-profile.bootstrap-mark', err); } // best-effort
}

// Persist the platform's pinned proxy profile into the worker's workspace active-profile.json.
// Returns { applied: 'noop'|'pinned'|'cleared'|'adopted', file }. Throws only when the atomic
// write fails; the caller (worker boot) treats that as non-fatal and falls back to the
// existing/global profile.
export function applyImProxyProfile(id, profileId) {
  const file = join(imDir(id), 'active-profile.json');
  const pin = typeof profileId === 'string' ? profileId.trim() : '';

  // Structured read: missing / ok / corrupt. A corrupt file is repaired below with a clean
  // payload — data-loss class, must be reported (throttled).
  const r = readJsonStrict(file);
  if (r.state === 'corrupt') {
    reportSwallowed('im-proxy-profile.read-workspace-active', new Error(`active-profile.json unreadable: ${file}`));
  }
  const existing = r.state === 'ok' ? r.data : null;
  // Merge-preserve roles: the worker's own Web UI may own subagent/teammate assignments.
  const roles = normalizeRoles(existing?.roles);
  const existingPin = (typeof existing?.activeId === 'string' && existing.activeId) ? existing.activeId : '';
  const bootstrapped = existsSync(join(imDir(id), BOOTSTRAP_MARK));

  if (!pin) {
    if (existingPin && r.state === 'ok' && !bootstrapped) {
      // First boot with an empty config but a runtime-set workspace pin: adopt it into the config
      // (so the upgrade never silently discards the user's choice), then config is authoritative.
      try { saveConfig(id, { ...loadConfig(id), proxyProfileId: existingPin }); }
      catch (err) { reportSwallowed('im-proxy-profile.adopt-pin', err); } // non-fatal: keep the runtime pin this boot
      markBootstrapped(id);
      return { applied: 'adopted', file };
    }
    markBootstrapped(id);
    if (!existingPin && r.state !== 'corrupt') return { applied: 'noop', file }; // follow global, nothing to clear
    // Empty config AFTER bootstrap (or a corrupt file) ⇒ authoritatively clear: omit activeId.
    writeJsonAtomic(file, { roles }, { mode: 0o600 });
    return { applied: 'cleared', file };
  }

  // A non-empty config pin is authoritative; it also settles the bootstrap state.
  markBootstrapped(id);
  if (pin !== 'max') {
    const ids = profileIdsOrNull();
    // Unknown id: the interceptor resolves a dangling workspace activeId to Default and the
    // session seed degrades to legacy main (also Default). Keep the pin so it auto-resumes if
    // the profile is re-created; record it for diagnosis. profile.json unreadable → skip.
    if (ids && !ids.has(pin)) {
      reportSwallowed('im-proxy-profile.unknown-profile',
        new Error(`IM ${id} pinned proxy profile "${pin}" not in profile.json — worker will fall back to Default`));
    }
  }
  writeJsonAtomic(file, { activeId: pin, roles }, { mode: 0o600 });
  return { applied: 'pinned', file };
}

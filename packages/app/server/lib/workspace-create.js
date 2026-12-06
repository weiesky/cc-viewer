/**
 * Validation + base-dir resolution for POST /api/workspaces/create (routes/workspace-create.js).
 *
 * Pure L1 helper: NO imports from L2 (pty-manager / workspace-registry / interceptor) so the
 * boundary check stays clean (R5). L2 capabilities are reached only from the route layer.
 *
 * Threat model (P0): `workspacesLaunch` sets `process.env.CCV_PROJECT_DIR = wsPath`, and
 * `registerWorkspace` adds the resolved path to the file-API allowlist roots
 * (lib/file-access-policy.js). Paths inside the project root are EXEMPT from the
 * sensitive-path denylist + sensitive-filename patterns (file-access-policy.js:307-325), so a
 * maliciously-chosen workspace cwd (e.g. "~/.ssh", "~/Library", a symlink to "/") would let
 * `GET /api/file-content` read secrets that the denylist normally blocks. This module is the
 * chokepoint that refuses such names/targets BEFORE they are registered or spawned.
 *
 * Scope note: this hardens the new /api/workspaces/create route, and — via the exported
 * prepareExistingWorkspaceDir() — the pre-existing /api/workspaces/launch and
 * /api/workspaces/add routes too, which accept an arbitrary absolute path and would
 * otherwise leave the same bypass reachable.
 */

import { existsSync, lstatSync, mkdirSync, statSync, realpathSync } from 'node:fs';
import { resolve, join, parse, dirname, sep } from 'node:path';
import { homedir, platform } from 'node:os';
import { SENSITIVE_PATH_PREFIXES } from './file-access-policy.js';
import { LOG_DIR, getClaudeConfigDir } from '../../findcc.js';
import { getBackupRoot } from './config-backup.js';
import { readPrefsRaw, getPrefsFile } from './prefs-store.js';

const isWin = platform() === 'win32';
const norm = (p) => (isWin ? p.toLowerCase() : p);
const withSep = (p) => (p.endsWith(sep) ? p : p + sep);

// Typed error codes the route maps to HTTP statuses. Keeping them symbolic (not localized
// strings) matches the machine-code contract used by /api/remote-prompt and /api/workspaces.
export const ERR = {
  INVALID_NAME: 'invalid_name',
  INVALID_BASE: 'invalid_base',
  NOT_A_DIRECTORY: 'not_a_directory',
  ROOT_REJECTED: 'root_rejected',
  SENSITIVE_REJECTED: 'sensitive_rejected',
  MKDIR_FAILED: 'mkdir_failed',
  WORKSPACE_LIMIT: 'workspace_limit',
  INTERNAL: 'internal',
};

// The preferences.json key that overrides the workspace base from Global Settings
// (routes/preferences.js POST validates + persists it; GET surfaces the effective
// value). Precedence is env (CCV_WORKSPACES_ROOT) > this pref > the default
// ~/cc-viewer-workspaces. Machine-global, so a non-admin client may never set it.
export const WORKSPACES_ROOT_PREF_KEY = 'workspacesRoot';

// Windows reserved device names. STRONGER than server.js's lowercase bare-name regex: here
// we match case-insensitively and strip a trailing extension, so `Con`, `NUL`, and
// `con.txt`/`con.any` are all refused (the device namespace would otherwise break mkdir/spawn
// on win32). Only enforced on Windows — `con` is a perfectly fine folder name elsewhere.
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
function _isWindowsReserved(name) {
  if (!isWin) return false;
  const stem = name.replace(/\.[^.]*$/, ''); // strip a single trailing extension
  return WINDOWS_RESERVED_NAMES.test(stem);
}

// The projectName charset. ASCII-only alnum lead kills unicode lookalikes (U+2024 one-dot
// leader, fullwidth dot, BOM), `~`, separators and control chars outright. Trailing `.`/` `
// are refused because Windows silently strips them (so `a.` and `a ` would both become `a`
// — a collision and a reserved-name dodge). All-dots / `.` / `..` are refused via the
// leading-alnum requirement plus an explicit all-dots guard.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * Validate a raw projectName from the request body.
 * @param {unknown} name
 * @returns {{ok:true, name:string} | {ok:false, code:string}}
 */
export function validateProjectName(name) {
  if (typeof name !== 'string' || !name) return { ok: false, code: ERR.INVALID_NAME };
  if (!NAME_RE.test(name)) return { ok: false, code: ERR.INVALID_NAME };
  if (/^\.+$/.test(name)) return { ok: false, code: ERR.INVALID_NAME }; // all-dots degenerate
  if (name.startsWith('.')) return { ok: false, code: ERR.INVALID_NAME }; // leading dot (.ssh/.aws/…)
  if (name.endsWith('.') || name.endsWith(' ')) return { ok: false, code: ERR.INVALID_NAME }; // win32 normalization
  if (_isWindowsReserved(name)) return { ok: false, code: ERR.INVALID_NAME };
  return { ok: true, name };
}

/**
 * Build the canonicalized raw+realpath variants of a denylist root, mirroring
 * file-access-policy.js's `_logDirSensitiveFiles` raw+real pair. Needed because the
 * SENSITIVE_PATH_PREFIXES are spelled against homedir() and never realpath'd — when HOME is a
 * symlink the spelled prefixes miss lexically. Returns up to two normalized entries
 * (spelled form + realpath form) for one root, or an empty array when the root does not
 * exist. Comparisons use both inside and ancestor direction.
 */
function _rootVariants(root) {
  const out = [];
  try {
    const spelled = resolve(root);
    out.push(norm(spelled));
  } catch { /* unresolvable → skip */ }
  try {
    const real = realpathSync(root);
    const rn = norm(real);
    if (!out.includes(rn)) out.push(rn);
  } catch { /* missing → spelled-only */ }
  return out;
}

// Denylist roots the workspace base AND target must never coincide with / live under /
// contain. Computed lazily so LOG_DIR relocation (setLogDir / --log-dir) is honored, and
// memoized per call to keep the route hot path cheap.
function _forbiddenRoots() {
  const roots = [];
  for (const p of SENSITIVE_PATH_PREFIXES) roots.push(..._rootVariants(p));
  for (const extra of [LOG_DIR, getClaudeConfigDir(), getBackupRoot()]) {
    roots.push(..._rootVariants(extra));
  }
  return roots;
}

/**
 * Is `candidate` (a canonical, normalized path) equal to, inside, or an ancestor of any
 * forbidden root? The ancestor direction matters: a workspace at $HOME/Library would exempt
 * $HOME/Library/Keychains via the project exemption, so containing a sensitive prefix is just
 * as dangerous as being under one. Separator-aware comparison (isInsideRoot semantics).
 */
function _touchesForbidden(candidate) {
  const c = norm(candidate);
  const cSep = withSep(c);
  for (const root of _forbiddenRoots()) {
    // candidate inside-or-equal root
    if (c === root || c.startsWith(withSep(root))) return root;
    // candidate is an ancestor-or-equal of root (contains the sensitive dir)
    if (root === c || root.startsWith(cSep)) return root;
  }
  return null;
}

/**
 * Lazily resolve + canonicalize + validate the workspace base directory. Memoized ONLY after
 * a successful resolution — a failed resolution is NOT cached, so a transient first-use
 * failure (a temporarily-unmounted explicit root, an EACCES/ENOSPC racing the default-base
 * mkdir) recovers on the next request instead of permanently disabling the endpoint until a
 * restart. Non-throwing contract: returns {ok:true, base} or {ok:false, code, error}.
 *
 * Base precedence: `CCV_WORKSPACES_ROOT` env (absolute, ~ NOT expanded — the input is a
 * directory path, and per the design doc we reject ~ to keep it deterministic) > the
 * `workspacesRoot` preference (Global Settings override, same rules as the env) >
 * `~/cc-viewer-workspaces`. The default is created 0700 on first use; an override (env
 * or pref) must already exist (we do not auto-create it, to avoid masking typos).
 * Validation: not a filesystem root; not inside / an ancestor of a sensitive prefix or
 * LOG_DIR / Claude config / backup root; on POSIX it must be user-owned and not
 * group/world-writable.
 */
let _baseMemo = null;
export function resolveWorkspacesBase({ createDefault = true } = {}) {
  if (_baseMemo) return _baseMemo;
  const envRaw = (typeof process.env.CCV_WORKSPACES_ROOT === 'string' && process.env.CCV_WORKSPACES_ROOT.trim())
    ? process.env.CCV_WORKSPACES_ROOT.trim() : null;
  // Precedence: env > Global Settings pref > default. The pref is read from
  // preferences.json (machine-global). When the env var is set it wins outright and the
  // pref is ignored (an explicit env override is the stronger signal and keeps CI/dev
  // deterministic regardless of the saved pref).
  const prefRaw = envRaw == null ? _readWorkspacesRootPref() : null;
  const overrideRaw = envRaw != null ? envRaw : prefRaw;
  const explicit = overrideRaw != null;
  const spelled = explicit ? overrideRaw : join(homedir(), 'cc-viewer-workspaces');

  try {
    if (explicit && (overrideRaw.startsWith('~') || !parse(overrideRaw).root)) {
      // reject ~ and relative override values outright — the base must be an absolute dir
      return { ok: false, code: ERR.INVALID_BASE, error: `${explicitSourceLabel(envRaw)} must be an absolute path` };
    }
    if (!existsSync(spelled)) {
      if (explicit) {
        return { ok: false, code: ERR.INVALID_BASE, error: `${explicitSourceLabel(envRaw)} does not exist` };
      }
      // createDefault=false (the preferences GET display path): report the would-be default
      // WITHOUT mkdir'ing it — reading prefs must not create a directory on disk.
      if (!createDefault) return { ok: true, base: spelled };
      mkdirSync(spelled, { recursive: true, mode: 0o700 }); // create the default base
    }
    const stat = statSync(spelled);
    if (!stat.isDirectory()) {
      return { ok: false, code: ERR.INVALID_BASE, error: 'base is not a directory' };
    }
    const base = realpathSync(spelled);
    const valid = validateWorkspacesBaseCandidate(base);
    if (!valid.ok) return valid;
    _baseMemo = { ok: true, base }; // memoize only a successful resolution (see docblock)
    return _baseMemo;
  } catch (err) {
    return { ok: false, code: ERR.INVALID_BASE, error: err.message };
  }
}

/** Label the override source in error messages so a stored pref reads differently from the env var. */
function explicitSourceLabel(envRaw) {
  return envRaw != null ? 'CCV_WORKSPACES_ROOT' : 'the workspacesRoot preference';
}

/**
 * Read the Global Settings workspace-base override from preferences.json. Returns the
 * trimmed string when it is a non-empty string, else null. Read defensively ({} on a
 * missing/corrupt file) so a damaged prefs file degrades to the default base rather than
 * throwing inside resolveWorkspacesBase.
 */
function _readWorkspacesRootPref() {
  try {
    const v = readPrefsRaw(getPrefsFile())[WORKSPACES_ROOT_PREF_KEY];
    return (typeof v === 'string' && v.trim()) ? v.trim() : null;
  } catch {
    return null;
  }
}

/** Test seam: clear the memoized base so each suite can vary CCV_WORKSPACES_ROOT. */
export function _resetWorkspacesBaseForTests() { _resetWorkspacesBaseMemo(); }

/**
 * Clear the memoized base after the Global Settings override (or CCV_WORKSPACES_ROOT)
 * changed, so the NEXT /api/workspaces/create resolves against the new value. Called by
 * the preferences route after a successful workspacesRoot write; also driven by the test
 * seam above.
 */
export function _resetWorkspacesBaseMemo() { _baseMemo = null; }

/**
 * Validate an ALREADY-realpath'd absolute base directory against the safety rules —
 * the shared tail of resolveWorkspacesBase, split out so the preferences route can run
 * the SAME checks at save time (without memoization or mkdir) before persisting the
 * Global Settings override. Non-throwing: returns {ok:true} or {ok:false, code, error}.
 *
 * Checks: not a filesystem root; not equal to / inside / an ancestor of a sensitive
 * prefix or LOG_DIR / Claude config / backup root; on POSIX it must be user-owned and
 * not group/world-writable.
 */
export function validateWorkspacesBaseCandidate(base) {
  try {
    if (typeof base !== 'string' || !base) return { ok: false, code: ERR.INVALID_BASE, error: 'base must be an absolute path' };
    if (parse(base).root === base) {
      return { ok: false, code: ERR.INVALID_BASE, error: 'base must not be a filesystem root' };
    }
    const hit = _touchesForbidden(base);
    if (hit) {
      return { ok: false, code: ERR.INVALID_BASE, error: `base overlaps a protected path: ${hit}` };
    }
    if (!isWin) {
      const st = statSync(base);
      const euid = typeof process.geteuid === 'function' ? process.geteuid() : null;
      if ((euid != null && st.uid !== euid) || (st.mode & 0o022) !== 0) {
        return { ok: false, code: ERR.INVALID_BASE, error: 'base must be user-owned and not group/world-writable' };
      }
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, code: ERR.INVALID_BASE, error: err.message };
  }
}

/**
 * Validate + canonicalize an ALREADY-EXISTING absolute workspace directory chosen by the
 * caller — the base-independent sibling of prepareWorkspaceTarget, used by the pre-existing
 * /api/workspaces/launch and /api/workspaces/add routes (routes/workspaces.js), which take an
 * arbitrary absolute `path` rather than a name under the managed base. Without this those two
 * routes let an admin caller register "~" / "~/.ssh" / a symlink to "/" and then read secrets
 * through the file-API project exemption (see the module docblock threat model).
 *
 * Checks: absolute → exists → is a real directory → not a symlink → realpath → not a
 * filesystem root → not equal to / inside / an ancestor of a sensitive prefix or LOG_DIR /
 * Claude config / backup root. Unlike prepareWorkspaceTarget there is no base-containment
 * check (the caller supplies the full path) and no mkdir (the dir must already exist).
 *
 * @param {unknown} rawPath - the caller-supplied absolute path (may be non-normalized).
 * @returns {{ok:true, real:string} | {ok:false, code:string, error?:string}}
 */
export function prepareExistingWorkspaceDir(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath || !parse(rawPath).root) {
    return { ok: false, code: ERR.INVALID_NAME, error: 'path must be an absolute path' };
  }
  try {
    let lst;
    try { lst = lstatSync(rawPath); } catch (e) { if (e && e.code === 'ENOENT') lst = null; else throw e; }
    if (lst == null) return { ok: false, code: ERR.NOT_A_DIRECTORY, error: 'path does not exist' };
    // A symlink is refused (it could point at "/" or a sensitive dir); a regular file realpaths
    // fine but is not a workspace.
    if (lst.isSymbolicLink()) return { ok: false, code: ERR.SENSITIVE_REJECTED, error: 'path is a symlink' };
    if (!lst.isDirectory()) return { ok: false, code: ERR.NOT_A_DIRECTORY, error: 'not a directory' };

    const real = realpathSync(rawPath);
    if (parse(real).root === real) return { ok: false, code: ERR.ROOT_REJECTED };
    const hit = _touchesForbidden(real);
    if (hit) return { ok: false, code: ERR.SENSITIVE_REJECTED, error: `path overlaps a protected path: ${hit}` };
    return { ok: true, real };
  } catch (err) {
    return { ok: false, code: ERR.INTERNAL, error: err.message };
  }
}

/**
 * Validate + canonicalize a workspace target under the (already-validated) base. Performs the
 * mkdir (idempotent, single level) and the containment/sensitive checks. Returns the CANONICAL
 * real path — callers must use it (never the raw join(base, name)) for register/spawn/response
 * so every downstream consumer agrees on one spelling.
 *
 * @param {object} opts
 * @param {string} opts.base - canonical base from resolveWorkspacesBase().
 * @param {string} opts.name - already-charset-validated projectName.
 * @returns {{ok:true, real:string, created:boolean} | {ok:false, code:string, error?:string}}
 */
export function prepareWorkspaceTarget({ base, name }) {
  try {
    const target = join(base, name);
    if (dirname(resolve(target)) !== resolve(base)) {
      // defense in depth: name is already separator-free, but a containment breach here
      // would be a validator bug, so fail loudly rather than escape the base.
      return { ok: false, code: ERR.INVALID_NAME };
    }

    let created = false;
    let lst;
    try {
      lst = lstatSync(target);
    } catch (e) {
      if (e && e.code === 'ENOENT') lst = null; else throw e;
    }
    if (lst == null) {
      try {
        mkdirSync(target); // single level, not recursive
        created = true;
      } catch (e) {
        if (e && e.code === 'EEXIST') {
          // lost the race against a concurrent create — re-lstat and fall through
        } else {
          return { ok: false, code: ERR.MKDIR_FAILED, error: e.message };
        }
      }
      lst = lstatSync(target);
    }
    // A symlink target is refused (it could point at "/" or a sensitive dir); a regular file
    // realpaths fine but is not a workspace.
    if (lst.isSymbolicLink()) return { ok: false, code: ERR.SENSITIVE_REJECTED, error: 'target is a symlink' };
    if (!lst.isDirectory()) return { ok: false, code: ERR.NOT_A_DIRECTORY };

    const real = realpathSync(target);
    if (dirname(real) !== base) {
      // realpath escaped the base (symlinked base was retargeted between snapshot and now)
      return { ok: false, code: ERR.SENSITIVE_REJECTED, error: 'target escapes the workspace base' };
    }
    if (parse(real).root === real) {
      return { ok: false, code: ERR.ROOT_REJECTED };
    }
    const hit = _touchesForbidden(real);
    if (hit) {
      return { ok: false, code: ERR.SENSITIVE_REJECTED, error: `target overlaps a protected path: ${hit}` };
    }
    return { ok: true, real, created };
  } catch (err) {
    return { ok: false, code: ERR.MKDIR_FAILED, error: err.message };
  }
}

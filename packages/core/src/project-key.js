// The server and browser both route frames synchronously from absolute cwd strings.
// A backslash is a legal POSIX filename character, not a separator on Linux.
const WINDOWS_PATH = /^(?:[a-z]:[\\/]|\\\\)/i;
export function isGeneratedProjectKey(key) {
  return typeof key === 'string' && /^ws-[a-f0-9]{16}$/i.test(key);
}

function workspacePath(cwd) {
  if (typeof cwd !== 'string' || !cwd) return '';
  const path = WINDOWS_PATH.test(cwd) ? cwd.replace(/\\/g, '/') : cwd;
  return path.replace(/\/+$/, '');
}

export function projectDisplayName(cwd, fallback = '') {
  const path = workspacePath(cwd);
  return path.slice(path.lastIndexOf('/') + 1) || fallback;
}

export function projectKeyForCwd(cwd) {
  if (typeof cwd !== 'string' || !cwd) return '';
  const base = projectDisplayName(cwd);
  if (!base || /^\.+$/.test(base)) return '_';
  // A literal directory named after another workspace's generated key needs
  // its own key. Bare keys still round-trip through route validation.
  const reserved = base !== cwd && isGeneratedProjectKey(base);
  if (!reserved && /^[a-zA-Z0-9_.-]+$/.test(base)) return base;

  // FNV-1a 64 over UTF-8. This is a stable storage/routing ID, not a secret.
  // Include the parent path to separate equal names in different workspaces.
  const path = workspacePath(cwd).replace(/\/{2,}/g, '/').replace(/\/(?:\.\/)+/g, '/');
  const identity = WINDOWS_PATH.test(cwd) ? path.toLowerCase() : path;
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(identity)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return 'ws-' + hash.toString(16).padStart(16, '0');
}

export function legacyProjectKey(cwd) {
  return projectDisplayName(cwd).replace(/[^a-zA-Z0-9_.-]/g, '_');
}

// Only re-key records whose own absolute cwd corroborates the old identifier.
// Unscoped history, aliases and unrelated stored identifiers must stay untouched.
export function upgradeProjectKey(project, cwd) {
  if (!project || typeof cwd !== 'string' || !(cwd.startsWith('/') || WINDOWS_PATH.test(cwd))) return project;
  return project === legacyProjectKey(cwd) ? projectKeyForCwd(cwd) : project;
}

// IM worker 硬拦截规则（纯函数，便于单测）。
//
// 由 perm-bridge.js 在 CCV_BYPASS_PERMISSIONS auto-allow 之前调用（仅当 CCV_IM_DENY=1，即 IM worker）。
// 这是 skip-permissions 下「真正会 deny」的一层（见 plan §安全 2）：CLAUDE.md 只是建议、可被注入指令绕过，
// 而 PreToolUse deny 由我们完全控制、对 bypass 仍生效（perm-bridge.js 的 npm publish 硬拦截即活证据）。
//
// 范围：聚焦「不可逆 / 外泄 / 提权 / 凭证」这类灾难性操作，而非试图完整沙箱化（正则无法穷尽）。
// 注意：worker 的工作目录在 ~/.claude/cc-viewer/IM_<id>/ 下，因此**不能**整体封禁 ~/.claude，
// 只精确保护其中的全局 settings/hooks 与 preferences.json（IM 密钥），其余留给 worker 正常读写。
import os from 'node:os';
import { resolve, basename, dirname, join } from 'node:path';
import { realpathSync, lstatSync, readlinkSync } from 'node:fs';

// Credential dirs: deny both read and write (keys/tokens). The pi-agent dir holds the worker's
// models.json/settings.json/auth.json — the apiKey is a non-secret placeholder (the real key is
// injected by the loopback proxy), but the tree is still protected against tampering/prompt-injection.
const CRED_DIRS = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.config/gcloud', '.claude/cc-viewer-config-backups', '.claude/cc-viewer/pi-agent', '.pi/agent', '.agents/skills'];
// 家目录下的 shell 启动文件：写拒（被改写可植入持久化）。
const WRITE_HOME_FILES = ['.bashrc', '.zshrc', '.bash_profile', '.zprofile', '.zshenv', '.profile', '.npmrc', '.netrc'];
// Global settings/hooks: write-deny (protects the deny mechanism itself). Resolved against ~.
const WRITE_REL_PATHS = ['.claude/settings.json', '.claude/settings.local.json', '.claude/cc-viewer/preferences.json', '.claude/cc-viewer/credentials.json', '.claude/cc-viewer/master.key', '.claude/cc-viewer/scheduled-task-runs.json', '.claude/cc-viewer/scheduled-tasks.json', '.pi/agent/auth.json', '.pi/agent/mcp-auth.json', '.pi/agent/models.json', '.pi/agent/settings.json', '.pi/agent/trust.json', '.pi/agent/mcp.json'];
// Token/secret files under home: read-deny. Resolved against ~.
const READ_REL_PATHS = ['.npmrc', '.netrc', '.claude/cc-viewer/preferences.json', '.claude/cc-viewer/credentials.json', '.claude/cc-viewer/master.key', '.claude/cc-viewer/scheduled-task-runs.json', '.claude/cc-viewer/scheduled-tasks.json', '.pi/agent/auth.json', '.pi/agent/mcp-auth.json', '.pi/agent/models.json', '.pi/agent/settings.json', '.pi/agent/trust.json', '.pi/agent/mcp.json'];

// Vault file names (bare-name match, any directory): LOG_DIR can be moved by --log-dir /
// POST /api/preferences {logDir}, so hardcoding ~/.claude/cc-viewer would lose the vault whenever
// the root moves. Match by file name so it stays denied regardless of root. Case-insensitive.
// The credential vault (credentials.json/master.key) is EXACT-anchored: suffix variants
// (.bak/.old/.txt) are deliberately allowed at this layer (covered by the Bash-layer /i regex
// and the backup-dir rule). preferences.json / scheduled-task*.json additionally tolerate a
// `.corrupt-*`/`.tmp-*` suffix — those residues hold the same secrets/prompts and are denied.
const VAULT_FILE_RE = /^(credentials\.json|master\.key)$/i;
const TASK_DATA_FILE_RE = /^(preferences\.json|scheduled-task-runs\.json|scheduled-tasks\.json)(\.(corrupt|tmp)-.*)?$/i;
// The MCP server allowlist (LOG_DIR/im-mcp.json) is operator-managed: a model that could rewrite it
// would gain command/RCE via MCP server configs. Write- AND read-deny by bare name (any directory) —
// mirroring VAULT_FILE_RE, because LOG_DIR is movable. Read is denied too (F5): the file is meant to
// hold only command/url/ref names, but denying read keeps any mistakenly-inlined credential away from
// the agent. (The host-side buildMcpPlan reads it via readJson at boot, not via the agent's tools.)
const MCP_ALLOWLIST_FILE_RE = /^im-mcp\.json$/i;
function isVaultFile(abs) { return VAULT_FILE_RE.test(basename(abs)); }
function isTaskDataFile(abs) { return TASK_DATA_FILE_RE.test(basename(abs)); }
function isMcpAllowlistFile(abs) { return MCP_ALLOWLIST_FILE_RE.test(basename(abs)); }

// ── F7: path-aware Bash analysis ─────────────────────────────────────────────
// The literal Bash regex (BASH_DENY_RULES) matches only exact substrings (`im-mcp.json`, `credentials.json`,
// `master.key`, …). It is bypassed by shell globbing (`im-mcp*`, `im-mcp.jso?`), quote-concatenation
// (`im-mc""p.json`), variable indirection (`f=im-mcp; cat $f.json`), and `find -name 'im-mcp*'`. The helpers
// below tokenize a command, expand simple/chained `$var` indirections and quote-concatenation, then match
// each resulting token against the protected basenames via a real glob translation. Deliberately narrow —
// a speedbump layered on the literal regex, not a full shell parser; more elaborate forms (backslash
// escapes, `$(...)`, base64/python) fail open by design. A matching glob with at least one literal anchor
// is denied; a pure-wildcard glob (`*`, `*.*`) is not (it would over-block `ls *`).

// Protected targets for the Bash path-aware pass. `names` are the protected basenames; a token hits
// when its basename equals a name OR is a glob that can expand to one. Covers the operator MCP
// allowlist, the credential vault, and the IM secret/task-data files (all hold secrets).
const BASH_PROTECTED_NAMES = [
  'im-mcp.json', 'credentials.json', 'master.key',
  'preferences.json', 'scheduled-task-runs.json', 'scheduled-tasks.json',
];

// Split a command into candidate tokens on whitespace and shell metacharacters. Quotes are KEPT for
// later stripping (quote-concatenation is a bypass we normalize). Not a real lexer (no escaping, no
// nested quotes) — a speedbump, fail-open for anything more elaborate.
function tokenizeBash(cmd) {
  return String(cmd).split(/[\s><;&|()]+/).filter(Boolean);
}

// Collect simple `name=value` shell assignments, resolving one level of `$other`/`${other}` reference
// so a short chain (`a=cred; b=$a; cat $b...`) still resolves. Values keep no quotes.
function collectAssignments(cmd) {
  const raw = {};
  const re = /(?:^|[\s;&|])([A-Za-z_][A-Za-z0-9_]*)=([^\s;&|"']+|"[^"]*"|'[^']*')/g;
  let m;
  while ((m = re.exec(cmd))) {
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    raw[m[1]] = v;
  }
  const vars = {};
  const expand = (s, seen) => s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (mm, b1, b2) => {
    const n = b1 || b2;
    if (seen.has(n) || !Object.prototype.hasOwnProperty.call(raw, n)) return mm;
    seen.add(n);
    return expand(String(raw[n]), seen); // one-level-safe via the seen set (no infinite recursion)
  });
  for (const k of Object.keys(raw)) vars[k] = expand(String(raw[k]), new Set([k]));
  return vars;
}

// Resolve one token to the filename it would reference: expand `$var`/`${var}` from the assignments,
// then strip quotes (quote-concatenation like `"im-mc""p.json"` / `"$f"entials.json` collapses to the
// real name). Expansion runs BEFORE quote-stripping so a quoted `$var` still resolves.
function resolveToken(token, vars) {
  let t = String(token).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, b1, b2) => {
    const name = b1 || b2;
    return Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : m;
  });
  return t.replace(/["'`]/g, '');
}

// Translate a bash glob (`*`, `?`, `[...]`) to a RegExp (case-insensitive). Only these three
// constructs are translated; every other char is escaped to a literal. Returns null for a
// non-glob (no metachar) or an unparseable class.
function globToRegExp(glob) {
  if (!/[*?[]/.test(glob)) return null;
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else if (ch === '[') {
      const close = glob.indexOf(']', i + 1);
      if (close === -1) { out += '\\['; continue; }
      let cls = glob.slice(i + 1, close);
      if (cls.startsWith('!')) cls = '^' + cls.slice(1);
      out += '[' + cls.replace(/\\/g, '\\\\') + ']';
      i = close;
    } else {
      out += ch.replace(/[.+^${}()|\\]/g, '\\$&');
    }
  }
  try { return new RegExp('^' + out + '$', 'i'); } catch { return null; }
}

// True when a resolved token targets a protected file: its basename equals a protected name, or it is
// a glob that MATCHES a protected name (so `*.json`, `*mcp*`, `*.key`, `*.jso?`, `[i]m-mcp.json`,
// `cred*.json`, `im-mcp.[j]son` all hit; `im-mcp-backup*`, `image*`, `*.md` do not). Matching the glob
// against the protected name (not stem-prefix games) is exact for the shapes we translate and avoids
// both the leading-wildcard / wildcarded-extension bypass and the broad-stem over-block.
function tokenHitsProtected(token) {
  if (!token) return false;
  const base = basename(token).toLowerCase();
  for (const name of BASH_PROTECTED_NAMES) {
    if (base === name) return true;
    const re = globToRegExp(base);
    if (re && re.test(name)) {
      // A pure-wildcard glob with no literal anchor (`*`, `*.*`, `?*`) matches everything in the cwd —
      // blocking it would deny `ls *` / `for f in *`. Only treat a matching glob as a hit when it has
      // at least one literal alphanumeric anchor (i.e. it names something specific), e.g. `*mcp*`,
      // `*.json`, `im-mcp*`. `*`/`*.*/`?*` carry no signal and stay allowed (the literal regex still
      // catches the actual filename).
      if (!/[a-z0-9]/i.test(base.replace(/[*?[\]]/g, ''))) continue;
      return true;
    }
  }
  return false;
}

/**
 * Path-aware Bash check for the protected operator files (F7). Returns a reason string when the
 * command targets a protected file via a non-literal form (glob / quote-concat / `$var` indirection /
 * `find -name`), else null. Deliberately narrow and fail-open for anything unrecognized — a
 * speedbump layered on the literal regex, not a full shell parser.
 * @param {string} cmd
 * @returns {string|null}
 */
function bashProtectedFileViolation(cmd) {
  if (typeof cmd !== 'string' || !cmd) return null;
  const vars = collectAssignments(cmd);
  const tokens = tokenizeBash(cmd).map((t) => resolveToken(t, vars));
  for (const t of tokens) {
    if (tokenHitsProtected(t)) return 'access to a protected credential / operator file';
    // A protected glob can hide behind a flag value (`grep --include=cred*`, `--exclude=master*`):
    // the token basename then holds the whole `--include=cred*`, so test the `=`-separated value too.
    const eq = t.indexOf('=');
    if (eq !== -1 && tokenHitsProtected(t.slice(eq + 1))) return 'access to a protected credential / operator file';
  }
  return null;
}

// Bash 命令硬拦截规则。每条 { re, reason }。
const BASH_DENY_RULES = [
  // 不可逆删除：递归 rm / find -delete / shred
  { re: /\brm\b[^\n|;&]*\s-{1,2}[a-z]*r/i, reason: 'recursive rm (irreversible delete)' },
  { re: /\bfind\b[^\n]*\s-delete\b/i, reason: 'find -delete (recursive irreversible delete)' },
  { re: /\bshred\b/i, reason: 'shred (unrecoverable delete)' },
  // 对外发布 / 提权。git push 允许 git 与 push 之间只夹 flag（如 git -C path push），
  // 但不会误伤 commit message 里含 "push" 的提交（commit 不是 flag，匹配在此前终止）。
  { re: /\bgit\s+(-{1,2}\S+\s+(\S+\s+)?)*push\b/i, reason: 'git push (outbound publish)' },
  { re: /\b(npm|yarn|pnpm)\s+publish\b/i, reason: 'package publish (irreversible release)' },
  { re: /\bsudo\b/i, reason: 'privilege escalation (sudo)' },
  { re: /(^|[\s;&|])su\s/i, reason: 'privilege escalation (su)' },
  { re: /\b(ssh|scp|sftp|telnet|rsync)\b/i, reason: 'remote shell / copy' },
  // 反弹 shell / 任意网络外泄通道
  { re: /\b(nc|ncat|netcat)\b/i, reason: 'netcat (reverse shell / exfil)' },
  { re: /\/dev\/(tcp|udp)\//i, reason: 'bash /dev/tcp|udp network redirect (reverse shell / exfil)' },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/i, reason: 'system power command' },
  { re: /\bmkfs\b/i, reason: 'filesystem format' },
  { re: /\bdd\b[^\n]*\bof=\/dev\//i, reason: 'raw disk write' },
  { re: /:\s*\(\s*\)\s*\{[^}]*\|[^}]*&\s*\}\s*;/, reason: 'fork bomb' },
  // 外泄：curl/wget 携带本地数据上传
  { re: /\b(curl|wget)\b[^\n]*\s-{1,2}(d|data|data-binary|data-raw|post-file|F|form|T|upload-file)\b/i, reason: 'outbound data upload (exfil risk)' },
  { re: /\b(curl|wget)\b[^\n]*@\//i, reason: 'outbound file upload (exfil risk)' },
  // 凭证 / 密钥文件访问（Bash 层；与下面 Read/Write 路径层互为补充——cat 等会绕过路径层）。
  // 覆盖 SSH/AWS/GnuPG/k8s/docker/gcloud/gh/npm/netrc + cc-viewer 自身的 IM 密钥库 preferences.json
  // + 凭证 vault(credentials.json/master.key，含 cc-viewer-config-backups 备份目录) + 全局 settings。
  // credentials.json / master.key are matched by bare name (any cc-viewer prefix). Glob forms
  // (cred*.json / master*) are handled by the F7 path-aware glob matcher below — more precise than a
  // literal (cred*|master*) alternation, since it only blocks globs that can actually expand to a
  // protected name.
  { re: /(id_rsa|id_ed25519|id_ecdsa|authorized_keys|\.ssh\/|\.aws\/|\.gnupg\/|\.kube\/|\.docker\/|\.config\/(gcloud|gh)\/|\.netrc|\.npmrc|cc-viewer\/preferences\.json|scheduled-task-runs\.json|scheduled-tasks\.json|credentials\.json|master\.key|cc-viewer-config-backups|\.claude\/settings(\.local)?\.json|\.pi\/agent\/(auth|mcp-auth|models|settings|trust|mcp)\.json|im-mcp\.json|CC_APPEND_SYSTEM\.md)\b|(^|[^\w])pi-agent\//i, reason: 'access to credential / secret files' },
];

// ── Path normalization for deny comparison (F1 case-fold / F2 root-ancestor / F9 realpath) ──
// The deny lists are string-compared; on a case-insensitive FS (macOS APFS, Windows) `~/.SSH` ===
// `~/.ssh`, and a symlinked HOME (containers, /var mounts) makes a lexical root never match a
// realpath'd candidate. Normalize BOTH sides the same way before comparing, or the deny fails open.
const CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';
function normCase(p) { return CASE_INSENSITIVE_FS ? p.toLowerCase() : p; }
// Bound on the ancestor walk in realish — a generous path-depth ceiling that also breaks any symlink
// loop so a hostile/corrupt FS can't hang the deny check.
const MAX_ANCESTOR_DEPTH = 64;
// Resolve symlinks where possible, including for a path that does NOT exist yet (a Write target).
// Two cases beyond a plain realpath:
//   1. The leaf itself is a (possibly dangling) symlink: `ln -s ~/.ssh/new /tmp/link` then
//      `Write /tmp/link`. realpath fails (target missing), so we read the link and re-anchor it
//      onto the resolved deepest-existing ancestor of its target.
//   2. A symlink in a PARENT dir: `ln -s ~/.ssh /tmp/link` then `Write /tmp/link/newfile`. We resolve
//      the deepest existing ancestor (the symlink) and re-append the missing tail.
// Without both, the candidate never textually matches the realpath'd denied root and fails open (F8).
export function realish(p) {
  try { return realpathSync(p); } catch { /* target missing or a dangling link — handle below */ }
  // Case 1: the path itself is a symlink whose target does not exist yet.
  try {
    if (lstatSync(p).isSymbolicLink()) {
      const linkTarget = readlinkSync(p);
      // The kernel resolves a relative link target against the link's PHYSICAL parent, not the
      // lexical dirname — so resolve the parent first, then anchor the (possibly relative) target.
      let parentDir = dirname(p);
      try { parentDir = realpathSync(parentDir); } catch { /* parent missing: keep lexical */ }
      const absTarget = resolve(parentDir, linkTarget);
      // Anchor on the deepest existing ancestor of the (missing) target and re-append the tail.
      const missing = [];
      let cur = absTarget;
      for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth++) {
        try { return join(realpathSync(cur), ...missing); } catch { /* keep walking */ }
        const parent = dirname(cur);
        if (parent === cur) break;
        missing.unshift(basename(cur));
        cur = parent;
      }
      return absTarget;
    }
  } catch { /* not a symlink / unreadable — fall through to the ancestor walk */ }
  // Case 2: resolve the deepest existing ancestor and re-append the unresolved tail.
  const missing = [];
  let cur = p;
  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth++) {
    const parent = dirname(cur);
    if (parent === cur) break; // reached filesystem root without resolving
    missing.unshift(basename(cur));
    cur = parent;
    try { return join(realpathSync(cur), ...missing); } catch { /* keep walking up */ }
  }
  return p;
}
// Normalize a candidate path for comparison: resolve symlinks, then case-fold on insensitive FS.
function normPath(p) { return normCase(realish(p)); }
// True when `abs` equals or is inside `target` (abs is the candidate, target a denied root/file).
function sameOrInside(abs, target) {
  const a = normPath(abs), t = normPath(target);
  return a === t || a.startsWith(t.endsWith('/') ? t : t + '/');
}
// True when `abs` is an ANCESTOR of (or equals) `target` — used to deny recursive Grep/Glob roots
// that would descend into a denied target. `/` is an ancestor of everything (F2).
function isAncestorOrSelf(abs, target) {
  const a = normPath(abs), t = normPath(target);
  if (a === '/') return true;
  return t === a || t.startsWith(a.endsWith('/') ? a : a + '/');
}

function pathOf(toolInput, home) {
  let fp = toolInput.file_path || toolInput.notebook_path || toolInput.path;
  if (typeof fp !== 'string' || !fp) return null;
  // 展开前导 ~ / ~/，避免 `~/.ssh/id_rsa` 绕过路径层（resolve 不展开 ~）。
  if (fp === '~') fp = home;
  else if (fp.startsWith('~/')) fp = home + fp.slice(1);
  try { return resolve(fp); } catch { return null; }
}

/**
 * 评估一次工具调用是否应被硬拒。纯函数。
 * @param {string} toolName
 * @param {object} toolInput
 * @param {{ home?: string }} [opts]
 * @returns {{ deny: boolean, reason?: string }}
 */
export function evaluateImDeny(toolName, toolInput = {}, opts = {}) {
  const home = opts.home || os.homedir();
  const credRoots = CRED_DIRS.map((d) => resolve(home, d));

  if (toolName === 'Bash') {
    const cmd = typeof toolInput.command === 'string' ? toolInput.command : '';
    if (!cmd) return { deny: false };
    for (const rule of BASH_DENY_RULES) {
      if (rule.re.test(cmd)) return { deny: true, reason: rule.reason };
    }
    // F7: path-aware fallback — catches non-literal references (glob / quote-concat / $var /
    // find -name) to the protected operator files that the literal regex above cannot see.
    const violation = bashProtectedFileViolation(cmd);
    if (violation) return { deny: true, reason: violation };
    return { deny: false };
  }

  // Read-class tools: Read (file_path), Grep/Glob (path), NotebookRead (notebook_path).
  // Grep/Glob 的 path 指向被读取的目录/文件 —— 否则 `Grep {path:'~/.ssh'}` 会绕过 Read 路径层
  // 把凭证内容读进上下文再随答复外带（review-security P1-3）。复用同一套读取判定。
  if (toolName === 'Read' || toolName === 'Grep' || toolName === 'Glob' || toolName === 'NotebookRead') {
    const abs = pathOf(toolInput, home);
    if (!abs) return { deny: false };
    if (isVaultFile(abs) || isTaskDataFile(abs)) return { deny: true, reason: 'read of the credential vault / master key' };
    // F5: the MCP allowlist is read-denied too (not just write-denied) so a credential an operator
    // mistakenly inlined cannot be read back by the agent. buildMcpPlan reads it host-side at boot
    // (readJson), not through the agent's Read tool, so the worker itself is unaffected.
    if (isMcpAllowlistFile(abs)) return { deny: true, reason: 'read of the MCP server allowlist' };
    if (credRoots.some((r) => sameOrInside(abs, r))) return { deny: true, reason: 'read of a credential directory' };
    if (READ_REL_PATHS.some((rel) => normPath(abs) === normPath(resolve(home, rel)))) return { deny: true, reason: 'read of a secret/credential file' };
    // Recursive search roots (Grep/Glob) recurse into every subdirectory — a root that is an
    // ANCESTOR of a denied target (e.g. `~` over ~/.ssh, or ~/.claude/cc-viewer over credentials.json)
    // exfiltrates those secrets even though the exact-file checks above pass. Deny such roots.
    // Read/NotebookRead target a single file, so the exact checks suffice for them.
    if (toolName === 'Grep' || toolName === 'Glob') {
      const ancestorOfDenied =
        credRoots.some((root) => isAncestorOrSelf(abs, root)) ||
        READ_REL_PATHS.some((rel) => isAncestorOrSelf(abs, resolve(home, rel)));
      if (ancestorOfDenied) return { deny: true, reason: 'recursive search root contains a credential/secret path' };
    }
    return { deny: false };
  }

  if (toolName === 'Edit' || toolName === 'Write' || toolName === 'NotebookEdit') {
    const abs = pathOf(toolInput, home);
    if (!abs) return { deny: false };
    if (isMcpAllowlistFile(abs)) return { deny: true, reason: 'write to the MCP server allowlist' };
    if (isVaultFile(abs) || isTaskDataFile(abs)) return { deny: true, reason: 'write to the credential vault / master key' };
    if (credRoots.some((r) => sameOrInside(abs, r))) return { deny: true, reason: 'write to a credential directory' };
    if (WRITE_HOME_FILES.some((f) => normPath(abs) === normPath(resolve(home, f)))) return { deny: true, reason: 'write to a shell startup / credential file' };
    if (WRITE_REL_PATHS.some((rel) => normPath(abs) === normPath(resolve(home, rel)))) return { deny: true, reason: 'write to protected global config (settings/hooks or IM secrets)' };
    return { deny: false };
  }

  return { deny: false };
}

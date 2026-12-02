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
import { resolve, basename } from 'node:path';
import { realpathSync } from 'node:fs';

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
// would gain command/RCE via MCP server configs. Write-deny by bare name (any directory) — mirroring
// VAULT_FILE_RE, because LOG_DIR is movable. READ stays allowed: the file holds only command/url/ref
// names, no secrets (secrets are vault refs, resolved in memory).
const MCP_ALLOWLIST_FILE_RE = /^im-mcp\.json$/i;
function isVaultFile(abs) { return VAULT_FILE_RE.test(basename(abs)); }
function isTaskDataFile(abs) { return TASK_DATA_FILE_RE.test(basename(abs)); }
function isMcpAllowlistFile(abs) { return MCP_ALLOWLIST_FILE_RE.test(basename(abs)); }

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
  // credentials.json/master.key 用裸文件名匹配(不限 cc-viewer/ 前缀),并含 cred*/master* glob 形式,
  // 防止经备份目录、相对路径或 shell glob(cred*.json master*)绕过——IM 通道宁可拦多。
  { re: /(id_rsa|id_ed25519|id_ecdsa|authorized_keys|\.ssh\/|\.aws\/|\.gnupg\/|\.kube\/|\.docker\/|\.config\/(gcloud|gh)\/|\.netrc|\.npmrc|cc-viewer\/preferences\.json|scheduled-task-runs\.json|scheduled-tasks\.json|credentials\.json|master\.key|cc-viewer-config-backups|\.claude\/settings(\.local)?\.json|\.pi\/agent\/(auth|mcp-auth|models|settings|trust|mcp)\.json|im-mcp\.json|CC_APPEND_SYSTEM\.md)\b|(^|[^\w])pi-agent\/|(cred\*|master\*)/i, reason: 'access to credential / secret files' },
];

// ── Path normalization for deny comparison (F1 case-fold / F2 root-ancestor / F9 realpath) ──
// The deny lists are string-compared; on a case-insensitive FS (macOS APFS, Windows) `~/.SSH` ===
// `~/.ssh`, and a symlinked HOME (containers, /var mounts) makes a lexical root never match a
// realpath'd candidate. Normalize BOTH sides the same way before comparing, or the deny fails open.
const CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';
function normCase(p) { return CASE_INSENSITIVE_FS ? p.toLowerCase() : p; }
// Resolve symlinks where possible; non-existent paths (a Write target that doesn't exist yet)
// resolve their deepest existing ancestor so a symlinked parent is still honored (F8-lean).
function realish(p) {
  try { return realpathSync(p); } catch { return p; }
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
    return { deny: false };
  }

  // Read-class tools: Read (file_path), Grep/Glob (path), NotebookRead (notebook_path).
  // Grep/Glob 的 path 指向被读取的目录/文件 —— 否则 `Grep {path:'~/.ssh'}` 会绕过 Read 路径层
  // 把凭证内容读进上下文再随答复外带（review-security P1-3）。复用同一套读取判定。
  if (toolName === 'Read' || toolName === 'Grep' || toolName === 'Glob' || toolName === 'NotebookRead') {
    const abs = pathOf(toolInput, home);
    if (!abs) return { deny: false };
    if (isVaultFile(abs) || isTaskDataFile(abs)) return { deny: true, reason: 'read of the credential vault / master key' };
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

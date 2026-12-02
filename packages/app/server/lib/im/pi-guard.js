// Pi guard extension — maps Pi tool names to Claude Code tool names and delegates to evaluateImDeny.
//
// CRITICAL: Pi uses lowercase tool names (bash/read/edit/write/grep/find/ls/powershell),
// but evaluateImDeny dispatches on exact PascalCase names (Bash/Read/Edit/Write/Grep/Glob).
// Without this normalization, ALL deny rules are silently bypassed (including rm -rf).
//
// Also handles: path normalization (Pi's resolvePath semantics: @ prefix, ~ expansion),
// fail-closed on evaluation errors, unknown tool default deny.
import { resolve as pathResolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { evaluateImDeny, realish } from '../im-deny.js';
import { reportSwallowed } from '../error-report.js';

// ── tool name mapping: Pi (lowercase) → Claude Code (PascalCase) ──
const TOOL_NAME_MAP = {
  bash: 'Bash',
  read: 'Read',
  edit: 'Edit',
  write: 'Write',
  grep: 'Grep',
  find: 'Glob',       // Pi find ≈ Claude Code Glob
  ls: 'Read',         // directory listing ≈ read-class (low risk but should be blocked from cred dirs)
  powershell: 'Bash', // PowerShell syntax differs; needs dedicated rules in BASH_DENY_RULES or deny
};

// Tools that must always be denied (no static audit possible). Includes the MCP resource tools
// (list_mcp_resources / list_mcp_resource_templates / read_mcp_resource), which bypass the `mcp__`
// prefix and are disabled in IM mode (documented limitation).
const DENY_TOOLS = new Set(['codemode', 'tool_search', 'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']);

// MCP tools: deny dangerous patterns
const MCP_DANGEROUS_RE = /^(bash|shell|exec|run|command|terminal|docker|k8s|kubectl)$/i;

// MCP tool input keys that carry a filesystem path — routed through the same path deny rules.
const MCP_PATH_KEYS = new Set(['file_path', 'path', 'notebook_path', 'cwd', 'dir', 'directory']);

/**
 * Normalize a file path using Pi's resolvePath semantics.
 * Pi strips leading '@', expands '~', handles file:// URLs, and normalizes unicode spaces.
 * @param {string} fp
 * @param {string} cwd - Pi session cwd (NOT worker process.cwd())
 * @returns {string|null} resolved absolute path or null
 */
function normalizePiPath(fp, cwd) {
  if (typeof fp !== 'string' || !fp) return null;
  // Strip leading '@' (Pi's stripAtPrefix)
  let p = fp.startsWith('@') ? fp.slice(1) : fp;
  // Handle file:// URLs (Pi's normalizePath converts them via fileURLToPath)
  if (p.startsWith('file://')) {
    try { p = fileURLToPath(p); } catch { return null; }
  }
  // Expand '~'
  const home = homedir();
  if (p === '~') p = home;
  else if (p.startsWith('~/')) p = home + p.slice(1);
  // Resolve relative to Pi session cwd (not process.cwd())
  try { return pathResolve(cwd, p); } catch { return null; }
}

/**
 * Symlink defense for path-bearing tool inputs. Delegates to im-deny's realish, which resolves the
 * deepest EXISTING ancestor for a not-yet-created path (F8) so a symlinked parent is honored.
 */
function realpathOrPassthrough(abs) {
  return realish(abs);
}

/**
 * Evaluate whether a Pi tool call should be blocked.
 * @param {string} toolName - Pi lowercase tool name
 * @param {object} input - tool input args
 * @param {string} cwd - Pi session cwd
 * @param {object} [opts]
 * @param {Record<string, string[]|null>} [opts.mcpToolAllowlist] - per-server tool allowlist (null = unrestricted server)
 * @returns {{block: boolean, reason?: string}}
 */
function evaluatePiToolCall(toolName, input, cwd, { mcpToolAllowlist = null } = {}) {
  // 1. Deny codemode/tool_search unconditionally (JS code execution, can't statically audit)
  if (DENY_TOOLS.has(toolName)) {
    return { block: true, reason: `${toolName} is disabled in IM mode (no static audit possible)` };
  }

  // 2. MCP tools: deny dangerous server/tool names, enforce the per-server tool allowlist, and
  //    route path-bearing inputs through the same path deny rules.
  if (toolName.startsWith('mcp__')) {
    const parts = toolName.split('__'); // mcp__<server>__<tool>
    const server = parts[1] || '';
    const tool = parts.slice(2).join('__') || ''; // tool names may themselves contain no '__' after sanitize, but be safe
    if (MCP_DANGEROUS_RE.test(server) || MCP_DANGEROUS_RE.test(tool)) {
      return { block: true, reason: `MCP tool ${toolName} matches dangerous pattern` };
    }
    // Per-server tool allowlist (from the operator MCP allowlist file). When an allowlist map is
    // present, an unlisted server is denied; a listed server with a non-null array restricts tools.
    if (mcpToolAllowlist && typeof mcpToolAllowlist === 'object') {
      if (!Object.prototype.hasOwnProperty.call(mcpToolAllowlist, server)) {
        return { block: true, reason: `MCP server "${server}" is not in the allowlist` };
      }
      const allowed = mcpToolAllowlist[server];
      if (Array.isArray(allowed) && !allowed.includes(tool)) {
        return { block: true, reason: `MCP tool "${tool}" not in the allowlist for server "${server}"` };
      }
    }
    // Path-bearing MCP inputs (top-level) get the same Read/Edit path deny as the built-in tools.
    // Nested/array forms are a documented residual gap (kept minimal, fail-closed where feasible).
    for (const [k, v] of Object.entries(input || {})) {
      if (!MCP_PATH_KEYS.has(k) || typeof v !== 'string') continue;
      const abs = normalizePiPath(v, cwd);
      if (!abs) continue;
      const resolved = realpathOrPassthrough(abs);
      if (evaluateImDeny('Read', { path: resolved }, { home: homedir() }).deny
        || evaluateImDeny('Edit', { path: resolved }, { home: homedir() }).deny) {
        return { block: true, reason: `MCP tool ${toolName} path "${k}" denied by IM path rules` };
      }
    }
    // Non-dangerous MCP tools: allow (parity with today's Claude MCP gap)
    return { block: false };
  }

  // 3. Unknown tool names: default deny (guard is the only enforcement layer)
  const claudeName = TOOL_NAME_MAP[toolName];
  if (!claudeName) {
    return { block: true, reason: `unknown tool "${toolName}" (default deny)` };
  }

  // 4. Normalize path fields for path-based tools
  let normalizedInput = { ...input };
  if (claudeName === 'Read' || claudeName === 'Edit' || claudeName === 'Write' || claudeName === 'Grep' || claudeName === 'Glob') {
    const rawPath = input.path || input.file_path || '';
    const abs = normalizePiPath(rawPath, cwd);
    if (abs) {
      normalizedInput.path = realpathOrPassthrough(abs);
      normalizedInput.file_path = realpathOrPassthrough(abs);
    }
  }

  // 5. powershell: use Bash rules but flag the mismatch risk
  if (toolName === 'powershell') {
    // PowerShell syntax (Remove-Item -Recurse, iwr/iex) doesn't match Bash regexes.
    // Until dedicated PowerShell rules exist, deny all powershell calls.
    return { block: true, reason: 'powershell is disabled in IM mode (Bash rules do not cover PowerShell syntax)' };
  }

  // 6. Delegate to evaluateImDeny with the mapped name
  const result = evaluateImDeny(claudeName, normalizedInput, { home: homedir() });
  if (result.deny) {
    return { block: true, reason: result.reason };
  }
  return { block: false };
}

/**
 * Create the Pi guard extension factory.
 * @param {object} opts
 * @param {string} opts.workDir - Pi session cwd (IM_<id>)
 * @param {Record<string, string[]|null>} [opts.mcpToolAllowlist] - per-server MCP tool allowlist
 * @returns {(pi: object) => void} extension factory function
 */
export function createPiGuard({ workDir, mcpToolAllowlist = null }) {
  return (pi) => {
    pi.on('tool_call', (event) => {
      try {
        const { block, reason } = evaluatePiToolCall(event.toolName, event.input || {}, workDir, { mcpToolAllowlist });
        if (block) {
          return { block: true, reason: reason || 'denied by IM guard' };
        }
        return undefined;
      } catch (err) {
        // fail-closed: any evaluation error blocks the tool call
        reportSwallowed('pi-guard.evaluate-error', err);
        return { block: true, reason: 'guard evaluation error (fail-closed)' };
      }
    });
  };
}

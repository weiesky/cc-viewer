// Pi MCP allowlist for IM workers — loads MCP servers (stdio + streamable HTTP) from an
// OPERATOR-MANAGED allowlist file and exposes them via Pi's createMcpExtension.
//
// Security model (user-approved decision: operator allowlist file, NOT ~/.claude.json):
//   - Source is `LOG_DIR/im-mcp.json` ONLY. We never read the model-writable `IM_<id>/.mcp.json`,
//     and we never use Pi's default loadConfig (which auto-reads `~/.pi/agent/mcp.json`) — the
//     explicit `loadConfig` below is the single source.
//   - createMcpExtension does NOT validate loadConfig's return value, so sanitizeMcpAllowlist() is
//     the SOLE validation gate. (Test coverage of every reject rule is a work in progress.)
//   - Secrets are NEVER plaintext in the file for Authorization-class HTTP headers: they must be
//     `secrets` refs resolved from the credential vault IN MEMORY at load time. Missing/unreadable
//     secrets drop that server (fail-closed). NOTE (residual): stdio `env` values and non-auth-named
//     headers currently accept literals — an operator should still prefer env refs; the file is
//     world-readable-by-design only for command/url/ref names, so do NOT place raw secrets in it.
//   - Pi's resolve-config-value executes any value starting with `!` as a shell command and expands
//     `$VAR`/`${VAR}` — we reject `!`-prefixed values outright and substitute env refs ourselves.
//     (Applies to file-provided env/args/headers. Vault-injected secret values are passed verbatim;
//     a vault value starting with `!` is a known residual gap — operators must not store such values.)
//   - Legacy SSE is unsupported (Pi has only stdio + streamable HTTP); `type:'sse'` is a hard error.
//   - `PI_OFFLINE` does NOT gate MCP transports — these are real outbound connections.
//
// This module is dependency-injected (no SDK import) so tests run without the SDK; the harness
// passes `createMcpExtension` from the `_pi` seam. The allowlist file is write-protected by
// im-deny.js (bare-name write deny) so the model cannot rewrite it into a command RCE.
import { readJsonStrict } from '../json-store.js';
import { reportSwallowed } from '../error-report.js';

export const MCP_ALLOWLIST_FILENAME = 'im-mcp.json';

// Bare executable names allowed for stdio MCP servers (no path separators → no arbitrary binary).
export const ALLOWED_MCP_COMMANDS = Object.freeze(new Set(['npx', 'node', 'uvx', 'python3', 'bunx', 'bun', 'deno']));

const MAX_SERVERS = 16;
const MAX_ARGS = 64;
const MAX_ARG_LEN = 4096;
// Server names must not contain `__` — Pi flattens tools to `mcp__<server>__<tool>`, and the guard
// splits on `__`; a `__` in a server name would let a restricted server's tools be misattributed to
// a same-prefix unrestricted server. Tool names may keep `__` (reconstructed via parts.slice(2)).
const SERVER_NAME_RE = /^(?!.*__)[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TOOL_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
// Header names that carry credentials — these must come from the vault, never a literal value.
const SECRET_HEADER_RE = /^(authorization|proxy-authorization|x-api-key|api-key)$/i;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
// Any residual $-reference after our own substitution (or a leading !) is rejected.
const RESIDUAL_ENV_RE = /\$[A-Za-z_{]/;

/** Substitute `${VAR}` / `$VAR` from the provided env snapshot; reject unresolvable / `!` / residual $. */
function sanitizeValue(val, env) {
  if (typeof val !== 'string') return { ok: false, reason: 'non-string value' };
  if (val.trimStart().startsWith('!')) return { ok: false, reason: "'!'-prefixed value executes a shell command" };
  const out = val.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, braced, bare) => {
    const name = braced || bare;
    return Object.prototype.hasOwnProperty.call(env, name) ? String(env[name]) : m;
  });
  if (RESIDUAL_ENV_RE.test(out)) return { ok: false, reason: 'unresolvable $VAR / ${VAR} reference' };
  return { ok: true, value: out };
}

function sanitizeStringMap(obj, env, what, errors, serverName) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!ENV_KEY_RE.test(k) && what === 'env') { errors.push({ server: serverName, reason: `invalid env key "${k}"` }); return null; }
    const r = sanitizeValue(v, env);
    if (!r.ok) { errors.push({ server: serverName, reason: `${what}.${k}: ${r.reason}` }); return null; }
    out[k] = r.value;
  }
  return out;
}

/**
 * Validate + sanitize the raw allowlist file content. Pure. Returns the entries, per-server errors,
 * and a toolAllowlist map (server name → allowed tool names array, or null = unrestricted).
 * @param {object} raw - parsed JSON content of im-mcp.json
 * @param {{env?: object}} [opts]
 * @returns {{entries: Array<{name, config}>, errors: Array<{server, reason}>, toolAllowlist: Record<string, string[]|null>}}
 */
export function sanitizeMcpAllowlist(raw, { env = process.env } = {}) {
  const entries = [];
  const errors = [];
  const toolAllowlist = {};
  const servers = raw && typeof raw === 'object' && raw.servers && typeof raw.servers === 'object' ? raw.servers : {};
  const names = Object.keys(servers);
  if (names.length > MAX_SERVERS) {
    errors.push({ server: '*', reason: `too many MCP servers (${names.length} > ${MAX_SERVERS})` });
    return { entries, errors, toolAllowlist };
  }
  for (const name of names) {
    const cfg = servers[name];
    const fail = (reason) => { errors.push({ server: name, reason }); };
    if (!SERVER_NAME_RE.test(name)) { fail(`invalid server name "${name}"`); continue; }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) { fail('server config must be an object'); continue; }
    if (cfg.type === 'sse') { fail('sse transport unsupported (use streamable http)'); continue; }

    const isHttp = typeof cfg.url === 'string';
    const isStdio = typeof cfg.command === 'string';
    if (!isHttp && !isStdio) { fail('server needs either command (stdio) or url (http)'); continue; }

    if (isStdio) {
      const command = cfg.command;
      if (/[/\\]/.test(command)) { fail(`command must be a bare name, got "${command}"`); continue; }
      if (!ALLOWED_MCP_COMMANDS.has(command)) { fail(`command "${command}" not in allowlist`); continue; }
      if (cfg.cwd !== undefined) { fail('cwd is not supported (unvalidated escape path)'); continue; }
      let args = cfg.args ?? [];
      if (!Array.isArray(args) || args.length > MAX_ARGS || args.some((a) => typeof a !== 'string' || a.length > MAX_ARG_LEN)) {
        fail(`args must be ≤${MAX_ARGS} strings of ≤${MAX_ARG_LEN} chars`); continue;
      }
      const cleanArgs = [];
      let argsOk = true;
      for (const a of args) {
        const r = sanitizeValue(a, env);
        if (!r.ok) { fail(`args: ${r.reason}`); argsOk = false; break; }
        cleanArgs.push(r.value);
      }
      if (!argsOk) continue;
      const envMap = cfg.env ? sanitizeStringMap(cfg.env, env, 'env', errors, name) : {};
      if (envMap === null) continue;
      entries.push({ name, config: { command, args: cleanArgs, env: envMap, exposure: 'direct' } });
    } else {
      // http / streamable HTTP
      let u;
      try { u = new URL(cfg.url); } catch { fail(`invalid url "${cfg.url}"`); continue; }
      const isLoop = LOOPBACK_HOSTS.has(u.hostname);
      if (u.protocol === 'http:' && !isLoop) { fail(`http url only allowed for loopback hosts, got "${cfg.url}"`); continue; }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') { fail(`unsupported url scheme "${u.protocol}"`); continue; }
      let headers = cfg.headers ? sanitizeStringMap(cfg.headers, env, 'headers', errors, name) : {};
      if (headers === null) continue;
      // Authorization-class headers must come from the vault, never a literal value in the file.
      for (const h of Object.keys(headers)) {
        if (SECRET_HEADER_RE.test(h)) { fail(`header "${h}" must be supplied via the secrets map, not a literal value`); headers = null; break; }
      }
      if (headers === null) continue;
      const config = { url: cfg.url, headers, exposure: 'direct' };
      // secrets map: header name → vault ref (resolved in-memory by buildMcpPlan)
      if (cfg.secrets && typeof cfg.secrets === 'object') {
        config.__secretRefs = {};
        for (const [h, ref] of Object.entries(cfg.secrets)) {
          if (!SECRET_HEADER_RE.test(h)) { fail(`secrets key "${h}" is not an authorization-class header`); config.__secretRefs = null; break; }
          if (typeof ref !== 'string' || !ref) { fail(`secrets.${h} must be a non-empty vault ref`); config.__secretRefs = null; break; }
          config.__secretRefs[h] = ref;
        }
        if (config.__secretRefs === null) continue;
      }
      entries.push({ name, config });
    }

    // Optional per-server tool allowlist (null/absent = unrestricted for this server).
    if (cfg.allowedTools !== undefined) {
      if (!Array.isArray(cfg.allowedTools) || cfg.allowedTools.some((t) => typeof t !== 'string' || !TOOL_NAME_RE.test(t))) {
        errors.push({ server: name, reason: 'allowedTools must be an array of tool names' });
      } else {
        toolAllowlist[name] = cfg.allowedTools;
      }
    } else {
      toolAllowlist[name] = null;
    }
  }
  return { entries, errors, toolAllowlist };
}

/**
 * Build the MCP plan from the allowlist file. Resolves `secrets` refs from the credential vault in
 * memory. Fail-closed: missing/corrupt file or unresolvable secret disables/drops, never leaks.
 * @param {object} opts
 * @param {string} opts.allowlistPath - absolute path to im-mcp.json
 * @param {function} [opts.readJson] - (path) => {state, data}; defaults to readJsonStrict
 * @param {object} [opts.env] - env snapshot for $VAR substitution (defaults to process.env)
 * @param {function} [opts.readSecret] - (kind, ref, fallback) => {value, unreadable}; vault reader
 * @param {function} [opts.onError] - observability (source, errOrInfo) => void
 * @returns {{enabled: boolean, servers: Array, errors: Array, toolAllowlist: Record<string, string[]|null>|null}}
 */
export function buildMcpPlan({ allowlistPath, readJson = readJsonStrict, env = process.env, readSecret, onError } = {}) {
  const disabled = { enabled: false, servers: [], errors: [], toolAllowlist: null };
  if (!allowlistPath) return disabled;
  let r;
  try { r = readJson(allowlistPath); } catch (err) { reportSwallowed('pi-mcp.read', err); return disabled; }
  if (r.state === 'missing') return disabled; // no allowlist → feature off, not an error
  if (r.state !== 'ok') {
    const errors = [{ server: '*', reason: `allowlist file unreadable (state=${r.state})` }];
    try { onError?.('pi-mcp', new Error(errors[0].reason)); } catch { /* noop */ }
    return { enabled: false, servers: [], errors, toolAllowlist: null };
  }
  const { entries, errors, toolAllowlist } = sanitizeMcpAllowlist(r.data, { env });
  const servers = [];
  for (const e of entries) {
    const config = { ...e.config };
    // Resolve vault secret refs into in-memory literal headers (never written back to disk).
    if (config.__secretRefs) {
      const refs = config.__secretRefs;
      delete config.__secretRefs;
      let ok = true;
      for (const [h, ref] of Object.entries(refs)) {
        const res = readSecret ? readSecret('im-secret', ref, null) : { value: null, unreadable: true };
        if (!res || !res.value) { errors.push({ server: e.name, reason: `secret "${ref}" unreadable/missing — server dropped` }); ok = false; break; }
        config.headers = { ...(config.headers || {}), [h]: res.value };
      }
      if (!ok) continue;
    }
    servers.push({ name: e.name, config, source: allowlistPath });
  }
  return { enabled: servers.length > 0, servers, errors, toolAllowlist };
}

/** loadConfig for createMcpExtension: SYNCHRONOUS (Pi calls it without awaiting — a Promise return
 *  makes `loaded.servers.map` throw inside session_start and no MCP server ever connects). Never throws. */
export function buildMcpLoadConfig(plan) {
  return () => ({
    servers: plan.servers,
    autoEnableCodemode: false,
    errors: (plan.errors || []).map((e) => `${e.server}: ${e.reason}`),
  });
}

/**
 * Build the MCP extension factory, or null when the plan is disabled / SDK lacks createMcpExtension.
 * @param {object} opts
 * @param {object} opts._pi - the Pi module (seam)
 * @param {object} opts.plan - from buildMcpPlan
 * @param {number} [opts.startupWaitMs] - first-prompt wait for direct servers (default 3000)
 * @param {string} [opts.logPath] - MCP log file (default: Pi's process-global ~/.pi/agent/mcp.log)
 * @returns {((pi: object) => void) | null}
 */
export function createMcpExtensionFactory({ _pi, plan, startupWaitMs = 3000, logPath } = {}) {
  if (!plan || !plan.enabled || !Array.isArray(plan.servers) || plan.servers.length === 0) return null;
  if (typeof _pi?.createMcpExtension !== 'function') return null;
  return _pi.createMcpExtension({
    loadConfig: buildMcpLoadConfig(plan),
    startupWaitMs,
    logPath,
    updateConfig: () => {},        // never write back to the allowlist from the session
    openUrl: () => {},             // headless: no browser for OAuth sign-in
  });
}

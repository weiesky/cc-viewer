// LLM Request Interceptor
// 拦截并记录所有Claude API请求
// Wire format 协议详见 docs/WIRE_FORMAT.md（mainAgent entry 形态 / 关键字段 / 信号链路）

// 非交互命令（如 claude -v, claude --help）不需要启动 ccv
const _ccvSkipArgs = ['--version', '-v', '--v', '--help', '-h', 'doctor', 'install', 'update', 'upgrade', 'auth', 'setup-token', 'agents', 'plugin', 'plugins', 'mcp'];
const _ccvSkip = _ccvSkipArgs.includes(process.argv[2]);

import './lib/proxy/proxy-env.js';
import { mkdirSync, readFileSync, writeFileSync, existsSync, watchFile, unwatchFile, renameSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, basename, resolve, sep } from 'node:path';
import { LOG_DIR } from '../findcc.js';
import { assembleStreamMessage, createStreamAssembler, isAnthropicApiPath, isMainAgentRequest, isPiImWorkerMainRequest, imWorkerUserId, replaceTopLevelModel, replaceTopLevelSystem, injectOutputConfigEffort, resolveProfileModel, extractAgentSpawnPairs, classifyProxyRole, resolveRoleProfile, resolveSessionMainProfile, resolveSessionRoleProfile, normalizeRoles, mergeActivePayload } from './lib/interceptor-core.js';
import { randomUUID } from 'node:crypto';
import { registerGlobalDefaultProvider, registerSeedProvider, getSessionProxy, reseedSeedOriginBindings, seedSessionProxyProfile, pinSessionProxyPick } from './lib/proxy-session-registry.js';
import { V2Writer } from './lib/v2/v2-writer.js';
import { reportSwallowed } from './lib/error-report.js';
import { latestMainSessionDir, sessionHasMainTurn, sessionHasCompletedMainTurn } from './lib/v2/session-select.js';
import { sanitizePathComponent, normalizeSessionCwd } from './lib/v2/layout.js';
import { parseAgentId, findHeader } from './lib/v2/agent-id.js';
import { parseUserId } from './lib/session-id.js';
import { setRetryConfigPath, loadRetryConfig, DEFAULT_RETRY_CONFIG } from './lib/proxy/proxy-retry.js';
import { writeJsonAtomic, mutateJsonSync } from './lib/json-store.js';
import { readSecretOr, writeSecret, removeSecret } from './lib/credential-access.js';
import { setProjectName } from './lib/project-state.js';
import { consumePendingForResume, writeSnapshot, projectKeyForCwd } from './lib/system-prompt-snapshots.js';
import { BOUND_SCOPE, scopeKeyOf } from './lib/scope-router.js';
import { liveSystemPromptEnabled, getLaunchSystemPromptInfo, getLiveEntry, putLiveEntry, selectEntriesForModel, applyLiveSystem, knownInjectedTexts } from './lib/system-prompt-live.js';
import { MODEL_PROMPT_DIR } from './lib/model-system-prompts.js';



const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Live-streaming 用的端口：由 server.js 在 listen 成功后通过 setLivePort 注入。
// 不用 process.env.CCVIEWER_PORT 是为了避免主进程 env 污染被 child_process.spawn
// 继承到 Bash 工具子进程 / MCP server / Electron tab-worker 等无关进程。
let _livePort = null;
let _liveProtocol = 'http';
export function setLivePort(port, protocol) { _livePort = port ? String(port) : null; _liveProtocol = protocol || 'http'; }

// Pi IM worker log keying (see the stamp in the fetch hook): the in-process Pi harness replaced
// the Claude SDK for IM workers, but Pi sends no metadata.user_id (the Claude Code session key)
// and its base prompt is not a Claude Code prompt — so v2-writer parks every worker turn in the
// never-flushed metadata-less hold and, even if keyed, kind would be 'sub' → the 对话记录 log
// froze at the SDK→Pi switch. One sid per worker process (the resident Pi session is likewise
// one per worker → one v2 session per worker lifetime). Gated on CCV_IM_PLATFORM so Claude Code
// traffic everywhere else is bit-for-bit unaffected.
const IM_WORKER_PLATFORM = process.env.CCV_IM_PLATFORM || '';
const IM_WORKER_SID = IM_WORKER_PLATFORM ? randomUUID() : null;

// Pi IM worker only: the origin of the in-process loopback proxy (e.g. http://127.0.0.1:7053).
// Requests whose target origin matches it are passed straight through at the very top of the
// patched fetch — BEFORE any requestEntry / logging / URL+model+auth rewriting. Without this the
// Pi agent's Headers-instance request to the loopback proxy would be intercepted and rewritten to
// the real upstream (auth NOT replaced because the headers are a Headers instance), so the
// placeholder key would leak upstream with a 401 and the request would never reach the proxy.
let _loopbackProxyBypassOrigin = null;
/**
 * Set the loopback-proxy origin that the patched fetch must pass through untouched (Pi IM worker).
 * The proxy's own outbound hop carries `x-cc-viewer-trace` and is NEVER bypassed (so the real
 * apiKey injection + logging still run on the proxy→upstream hop). Pass null to clear.
 */
export function setLoopbackProxyBypassPort(port) {
  if (port == null) { _loopbackProxyBypassOrigin = null; return; }
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`[ccv] invalid loopback proxy port: ${port}`);
  _loopbackProxyBypassOrigin = `http://127.0.0.1:${n}`;
}

// 流式请求的实时状态（供 server.js SSE 推送）
// Per-workspace (2026-10): state is keyed by producer scope ('' = the bound
// project — the legacy singleton bucket; a foreign project/instance gets its
// own bucket). `streamingState` below is literally the '' bucket's object, so
// every legacy reader/writer (IM bridge, chat-queue, tests) keeps working
// unchanged; scoped callers go through streamingStateFor()/resetStreamingStateFor().
const _SCOPE_STATE_CAP = 16;
const _streamingByScope = new Map(); // scopeKey → {active, requestId, startTime, model, bytesReceived, chunksReceived}
const _turnByScope = new Map();      // scopeKey → {active, sessionId}

function _newStreamingBucket() {
  return { active: false, requestId: null, startTime: null, model: null, bytesReceived: 0, chunksReceived: 0 };
}

/** Producer scope for one intercepted request entry: the bound project's own
 *  claude (self-report header present but matching the bound name) collapses to
 *  ''; a foreign project keeps its name, narrowed by instance when present.
 *  case① (2026-12): a producer whose RAW cwd (`_resumeProjectCwd`, surfaced by
 *  the x-ccv-project-dir header) differs from the bound cwd is a FOREIGN
 *  same-basename workspace (/b/work vs bound /a/work) — do NOT collapse to '',
 *  keep project + instance so its streaming bucket is separable from the bound
 *  workspace's (fixes the cross-lit busy/spinner for two same-named dirs). cwd
 *  is compared with normalizeSessionCwd on both sides; no cwd info → legacy fold. */
export function scopeKeyForEntry(entry) {
  if (!entry || typeof entry !== 'object') return BOUND_SCOPE;
  const p = (typeof entry._resumeProject === 'string' && entry._resumeProject) || '';
  if (!p || p === (_projectName || '')) {
    // case① cross-dir same-basename: producer cwd differs from the bound cwd →
    // foreign workspace; keep project + instance (do NOT fold to '').
    const prodCwd = (typeof entry._resumeProjectCwd === 'string' && entry._resumeProjectCwd) || '';
    const boundCwd = process.env.CCV_PROJECT_DIR || process.cwd();
    if (prodCwd && boundCwd && normalizeSessionCwd(prodCwd) !== normalizeSessionCwd(boundCwd)) {
      return scopeKeyOf(p, (typeof entry._ccvInstance === 'string' && entry._ccvInstance) || null);
    }
    return BOUND_SCOPE; // bound MAIN / no cwd info → legacy '' singleton (unchanged)
  }
  return scopeKeyOf(p, (typeof entry._ccvInstance === 'string' && entry._ccvInstance) || null);
}

/** Get (or create) the streaming bucket for a scope. LRU-capped: an evicted
 *  bucket is only ever an INACTIVE tail — the bound bucket and any active
 *  (in-flight) bucket are never evicted, or a mid-turn eviction would either
 *  resurrect as a spurious rising edge or strand the spinner on. */
export function streamingStateFor(scopeKey) {
  const k = (typeof scopeKey === 'string' && scopeKey) || BOUND_SCOPE;
  let b = _streamingByScope.get(k);
  if (b) {
    // refresh recency
    _streamingByScope.delete(k);
    _streamingByScope.set(k, b);
    return b;
  }
  b = k === BOUND_SCOPE ? streamingState : _newStreamingBucket();
  _streamingByScope.set(k, b);
  _evictScopeMaps(_streamingByScope);
  return b;
}

function _evictScopeMaps(map) {
  while (map.size > _SCOPE_STATE_CAP) {
    let evicted = false;
    for (const [k, v] of map) {
      if (k === BOUND_SCOPE) continue;
      if (v && v.active) continue; // never evict an in-flight bucket
      map.delete(k);
      evicted = true;
      break;
    }
    if (!evicted) break; // everything left is bound or active — stop
  }
}

/** Reset one scope's streaming bucket in place (same object identity kept). */
export function resetStreamingStateFor(scopeKey) {
  const b = streamingStateFor(scopeKey);
  b.active = false;
  b.requestId = null;
  b.startTime = null;
  b.model = null;
  b.bytesReceived = 0;
  b.chunksReceived = 0;
}

/** Iterate active streaming buckets (server streaming-status timer). */
export function activeStreamingScopes() {
  const out = [];
  for (const [k, v] of _streamingByScope) if (v && v.active) out.push(k);
  return out;
}

/** Iterate active turn buckets (server turn-active heartbeat). */
export function activeTurnScopes() {
  const out = [];
  for (const [k, v] of _turnByScope) if (v && v.active) out.push(k);
  return out;
}

/** Test seam: total bucket counts (active + dormant). active*Scopes() only
 *  enumerate ACTIVE buckets, so a probe regression that lazily CREATES a
 *  bucket via turnStateFor/streamingStateFor would stay invisible to them —
 *  the size delta catches it. */
export function __scopeBucketCountsForTests() {
  return { turn: _turnByScope.size, streaming: _streamingByScope.size };
}

/** Get (or create) the turn bucket for a scope. */
export function turnStateFor(scopeKey) {
  const k = (typeof scopeKey === 'string' && scopeKey) || BOUND_SCOPE;
  let b = _turnByScope.get(k);
  if (b) {
    _turnByScope.delete(k);
    _turnByScope.set(k, b);
    return b;
  }
  b = k === BOUND_SCOPE ? turnActive : { active: false };
  _turnByScope.set(k, b);
  _evictScopeMaps(_turnByScope);
  return b;
}

/** Tear down every non-bound scope bucket (stop/start cycles, workspace stop). */
export function clearScopeState() {
  for (const k of [..._streamingByScope.keys()]) if (k !== BOUND_SCOPE) _streamingByScope.delete(k);
  for (const k of [..._turnByScope.keys()]) if (k !== BOUND_SCOPE) _turnByScope.delete(k);
  resetStreamingState();
  turnActive.active = false;
}

/** Tear down ONE scope's buckets (a PTY died / its workspace stopped mid-turn).
 *  Without this a silently-killed workspace leaves its bucket `active:true`
 *  forever — the heartbeat/streaming timer keeps re-broadcasting it and the
 *  client's staleness escape is perpetually reset by those same frames (the
 *  permanent-spinner leak). The bound bucket resets in place (identity kept). */
export function clearScopeStateFor(scopeKey) {
  const k = (typeof scopeKey === 'string' && scopeKey) || BOUND_SCOPE;
  if (k === BOUND_SCOPE) {
    resetStreamingState();
    turnActive.active = false;
    return;
  }
  _streamingByScope.delete(k);
  _turnByScope.delete(k);
}

export const streamingState = { active: false, requestId: null, startTime: null, model: null, bytesReceived: 0, chunksReceived: 0 };
export function resetStreamingState() {
  streamingState.active = false;
  streamingState.requestId = null;
  streamingState.startTime = null;
  streamingState.model = null;
  streamingState.bytesReceived = 0;
  streamingState.chunksReceived = 0;
}
// The bound bucket IS the legacy singleton — register it so scoped iteration
// sees it too (identity must stay this exact object for legacy readers).
_streamingByScope.set(BOUND_SCOPE, streamingState);

// Turn-level active flag (whole user-prompt turn, incl. local tool execution
// between API calls). Lives here — next to streamingState — because the PTY hook
// paths (server.js onTaskEvent / queue-suppress) and the SSE connect replay
// (routes/events.js) share the value, and interceptor.js is already imported by
// both. SDK mode does NOT use this flag — it relays session_state_changed over
// the terminal WS instead (sdk-manager `_announceSessionState`). Transitions are
// broadcast by the caller (server.js `_broadcastTurnActive`); this module is
// state-only on purpose.
export const turnActive = { active: false };
export function setTurnActive(v) { turnActive.active = !!v; }
// The bound turn bucket IS the legacy singleton (same posture as streamingState).
_turnByScope.set(BOUND_SCOPE, turnActive);

/** Producer-scope stamp for a live stream chunk payload: raw (unnormalized)
 *  _resumeProject/_ccvInstance — the ask-perm route normalizes against the
 *  bound project. Absent when the producer self-reported nothing (bound claude
 *  without headers ⇒ the route falls back to bound, today's behavior). */
export function _scopeStampForChunk(entry) {
  if (!entry || typeof entry !== 'object') return {};
  const out = {};
  if (typeof entry._resumeProject === 'string' && entry._resumeProject) out.project = entry._resumeProject;
  if (typeof entry._ccvInstance === 'string' && entry._ccvInstance) out.instance = entry._ccvInstance;
  return out;
}

// 缓存从请求 headers 中提取的 API Key 或 Authorization header
export let _cachedApiKey = null;
export let _cachedAuthHeader = null;
// 缓存从请求 body 中提取的模型名，供翻译接口使用
export let _cachedModel = null;
// 缓存 haiku 模型名（从实际请求中捕获），翻译接口优先使用
export let _cachedHaikuModel = null;

// Proxy profile hot-switch support
// 数据模型：
//   profile.json (全局共享): 仅存 profiles 列表，watchFile 跨 ccv 进程同步 CRUD。
//     active 字段 = main 角色的全局回退默认（setActiveProfileForWorkspace 幂等双写，
//     供 UI 回落/老数据兼容）。
//   <projectDir>/active-profile.json (每 workspace 独占): { activeId, roles }；
//     activeId = main 角色（旧版 ccv 只认这个字段，向后兼容）；
//     roles = { subagent, teammate }，取值 'follow'(默认) | 'max' | profile id。
//     旧文件无 roles 字段 → normalizeRoles 归 follow/follow；旧版 ccv 整文件覆盖会丢
//     roles（可接受；新版下次写只把 roles 键以默认 follow 带回，原分配不恢复）。
//     跨进程并发写是 read-modify-write 无 CAS（同 workspace 双实例同时写不同字段会
//     丢先写方）——概率极低，已知限制。切换 active/roles 只影响当前 workspace。
//     Session-scope user switches (routes/preferences.js) do NOT write this file: they write
//     the sibling slot <projectDir>/session-pick.json (writeSessionPickFor), consumed ONLY by
//     the seed provider. That slot has no watcher and takes no part in reconcile, so a live
//     session's choice can never hot-swap sibling seed sessions of the same workspace; it only
//     shapes the NEXT new session / restart seed. profile.json.active is never touched.
// profile.json 存放在 LOG_DIR 下，受 --log-dir / CCV_LOG_DIR 影响
const PROFILE_PATH = join(LOG_DIR, 'profile.json');
let _activeProfile = null; // { id, name, baseURL?, apiKey?, effort?, ANTHROPIC_MODEL?, ANTHROPIC_DEFAULT_OPUS_MODEL?, ANTHROPIC_DEFAULT_SONNET_MODEL?, ANTHROPIC_DEFAULT_HAIKU_MODEL?, activeModel?(legacy) }
// Per-role state (STORED values, never dormancy-adjusted — dormancy is enforced per request):
let _roleIds = normalizeRoles(undefined); // { subagent, teammate }
let _profilesById = new Map();            // id → profile object from profile.json
// Global default (profile.json.active) mirrored for the session registry's seed
// fallback. Independent of _activeProfile (which is workspace-override-first).
let _globalDefaultId = 'max';

// proxy 属主进程（ccv run / runCliMode / Electron mgmt+tab-worker）同样参与角色分流：
// proxy.js 在 body 缓冲后按角色选上游 + 供重试引擎做模型替换，本 hook 对 trace 请求
// 再跑一次同角色改写（URL 幂等、auth 注入是承重的——proxy 链路不碰 apiKey、model 已替换
// 时 resolveProfileModel 返回 null 即 no-op），两层输入相同所以结果一致，不会双重改写。

// ── 代理重试配置（运行时热切换，对齐 profile 模式）──
// retry-config.json 存全局共享的重试配置（mode/interval/maxRetries/maxConcurrent 等）。
// env（CCV_PROXY_RETRY_*）仍是启动默认/兜底，文件字段覆盖 env（文件优先）。
// watchFile 1.5s 跨 ccv 进程同步；proxy.js 经 namespace import 读 _retryConfigState live binding。
const RETRY_CONFIG_PATH = join(LOG_DIR, 'retry-config.json');
let _retryConfigState = { ...DEFAULT_RETRY_CONFIG }; // 可变，由 _loadRetryConfigState 刷新

// 把配置文件路径注入 proxy-retry.js（其 resolveRetryConfig 在 fileOverride=true 时读此路径）。
// 在模块加载阶段同步注入，确保后续 _loadRetryConfigState() 调用时路径已就绪。
setRetryConfigPath(RETRY_CONFIG_PATH);

/** 重读 retry-config.json + env 合并，刷新 _retryConfigState（live binding 消费方即取到新值）。 */
function _loadRetryConfigState() {
  try {
    _retryConfigState = loadRetryConfig();
  } catch (err) {
    if (process.env.CCV_DEBUG) console.error('[ccv retry-config] _loadRetryConfigState failed:', err && err.message);
  }
}

// 启动时捕获的原始配置（首次 API 请求时记录，不可变）
let _defaultConfig = null; // { origin, authType, model }

function _getActiveProfileFilePath() {
  // _projectName/_logDir 声明在 ~line 218；本函数只会在这些变量初始化后被调用
  // （_loadProxyProfile 的初始调用与 watchFile 挂载都被挪到 _projectName/_logDir 初始化之后；watchFile 回调、HTTP handler 也都在之后）
  if (!_projectName || !_logDir) return null;
  return join(_logDir, 'active-profile.json');
}

function _readWorkspaceActive() {
  const p = _getActiveProfileFilePath();
  const empty = { activeId: null, roles: normalizeRoles(undefined), unreadable: false };
  if (!p) return empty;
  try {
    if (existsSync(p)) {
      const data = JSON.parse(readFileSync(p, 'utf-8'));
      return {
        activeId: typeof data?.activeId === 'string' ? data.activeId : null,
        roles: normalizeRoles(data?.roles),
        unreadable: false,
      };
    }
  } catch (err) {
    // 损坏的工作区文件会把 active/roles 静默回落默认 —— 属"丢数据"级，必须记账（有节流）。
    // 标记 unreadable=true 让重算跳过（避免把 seed 绑定误降级为全局默认后又 flap 回来）。
    reportSwallowed('proxy-profile.workspace-read', err);
    return { ...empty, unreadable: true };
  }
  return empty;
}

function _readWorkspaceActiveId() {
  return _readWorkspaceActive().activeId;
}

// Path-parameterized core: mkdir → read existing (corrupt treated as none) →
// mergeActivePayload → tmp+rename atomic write. Shared by the bound-workspace writer
// (_writeWorkspaceActive) and the explicit-project writer (writeWorkspaceActiveFor).
function _writeWorkspaceActiveFile(p, activeId, roles) {
  try {
    // 合并语义：调用方只改 activeId 时必须保留文件里的 roles（反之亦然）——roles 只存
    // 在这个文件里，整文件覆盖会丢角色分配。原子写走 writeJsonAtomic（随机 tmp 后缀 +
    // renameSyncWithRetry(抗 Windows 占用 EPERM) + chmod 复断言），其他 ccv 进程经
    // watchFile 轮询读此文件，不能读到写一半的撕裂内容。
    let existing = null;
    try { if (existsSync(p)) existing = JSON.parse(readFileSync(p, 'utf-8')); }
    catch (err) {
      // 损坏的文件按"无 existing"覆盖（丢既有分配）——属丢数据级,必须记账,不能静默吞。
      reportSwallowed('proxy-profile.workspace-merge-read', err);
    }
    const payload = mergeActivePayload(existing, { activeId, roles });
    writeJsonAtomic(p, payload, { mode: 0o600 });
    return true;
  } catch (err) {
    console.error('[ccv proxy-profile] workspace write failed:', p, err && err.message);
    reportSwallowed('proxy-profile.workspace-write', err);
    return false;
  }
}

function _writeWorkspaceActive(activeId, roles) {
  const p = _getActiveProfileFilePath();
  if (!p) {
    // 诊断用：能把"为什么 workspace 路径不可用"暴露到启动 ccv 的终端
    console.error('[ccv proxy-profile] skip workspace write: ' +
      `_projectName="${_projectName}" _logDir="${_logDir}" (both required)`);
    return false;
  }
  return _writeWorkspaceActiveFile(p, activeId, roles);
}

// Write the active-profile.json of an ARBITRARY workspace (by project key), independent of
// the currently-bound _projectName/_logDir. ONLY writes the workspace file — NEVER touches
// profile.json.active. Best-effort: returns false on any failure (caller refreshes via
// _loadProxyProfile; the watchFile on the bound workspace also converges if the written
// workspace happens to be the bound one). NOTE: no production caller since the session-scope
// hot-switch moved to writeSessionPickFor — kept as a projectKey-addressed writer (exercised
// by tests) and as the future seam for any deliberate cross-workspace workspace-default write.
// projectKey 校验(白名单 + 落点断言):取代黑名单(仅挡分隔符/`.`/`..`,Windows 下 `'.. '`
// 等尾点/尾空格变体可绕过)。先正列表限定字符集,再用 resolve 断言落点在 LOG_DIR 之内——
// 生产来源本都经 projectKeyForCwd 白名单净化,这是给未来任何新调用方的纵深防御。
const _PROJECT_KEY_RE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
function _isValidProjectKey(projectKey) {
  if (typeof projectKey !== 'string' || !_PROJECT_KEY_RE.test(projectKey)) return false;
  if (projectKey === '.' || projectKey === '..' || projectKey.endsWith('.')) return false;
  // 落点断言:解析后的绝对路径必须仍在 LOG_DIR 之下(防大小写/规范化/尾点绕过)。
  const target = resolve(LOG_DIR, projectKey);
  return target === resolve(LOG_DIR) || target.startsWith(resolve(LOG_DIR) + sep);
}

export function writeWorkspaceActiveFor(projectKey, activeId, roles) {
  if (!_isValidProjectKey(projectKey)) return false;
  return _writeWorkspaceActiveFile(join(LOG_DIR, projectKey, 'active-profile.json'), activeId, roles);
}

// Path of the per-workspace "session pick" slot: the last session-scope proxy choice, kept
// SEPARATE from active-profile.json. active-profile.json is the workspace DEFAULT — it has a
// watcher and _loadProxyProfile re-aligns seed-origin session bindings from it
// (_reconcileSeedBindings), so mirroring a live session's choice there would hot-swap every
// sibling seed session in the same workspace. This slot has NO watcher and NO reconcile: it
// is consumed ONLY by the seed provider (registerSeedProvider below), i.e. it shapes the
// NEXT new session's seed after a restart and never the currently-running sessions. Returns
// '' for an invalid projectKey (empty / traversal / separators).
function _sessionPickPath(projectKey) {
  if (!_isValidProjectKey(projectKey)) return '';
  return join(LOG_DIR, projectKey, 'session-pick.json');
}

// Write the session-pick slot of an ARBITRARY workspace (by project key). Same atomic
// mkdir → per-key merge → tmp+rename write as the workspace file (_writeWorkspaceActiveFile),
// and like writeWorkspaceActiveFor it NEVER touches profile.json.active. Deliberately does
// NOT call _loadProxyProfile and does NOT arm a watcher: the pick is not an "effective value"
// for the running process (GET/UI keep reading the workspace default), only the next seed's
// input. Best-effort: returns false on invalid projectKey or any write failure.
export function writeSessionPickFor(projectKey, activeId, roles) {
  const p = _sessionPickPath(projectKey);
  if (!p) return false;
  // mergeActivePayload always fills roles with follow/follow (interceptor-core). For a
  // main-only pick (roles === undefined) that would persist a default roles object and make
  // the next seed take the pick's follow/follow over the workspace's stored role assignments.
  // Omit the roles key entirely when the caller didn't submit roles — but preserve any roles
  // already stored in the pick file (an earlier roles-inclusive pick shouldn't be wiped by a
  // later main-only switch). Atomically (tmp+rename) like _writeWorkspaceActiveFile.
  if (roles === undefined) {
    try {
      let existing = null;
      try { if (existsSync(p)) existing = JSON.parse(readFileSync(p, 'utf-8')); }
      catch (err) { reportSwallowed('proxy-profile.session-pick-merge-read', err); }
      const payload = {};
      if (activeId !== undefined) payload.activeId = (typeof activeId === 'string' && activeId) ? activeId : 'max';
      else if (typeof existing?.activeId === 'string' && existing.activeId) payload.activeId = existing.activeId;
      if (existing && typeof existing.roles === 'object' && existing.roles && !Array.isArray(existing.roles)) {
        payload.roles = normalizeRoles(existing.roles); // keep the stored pick roles, don't clobber
      }
      writeJsonAtomic(p, payload, { mode: 0o600 });
      return true;
    } catch (err) {
      console.error('[ccv proxy-profile] session pick write failed:', p, err && err.message);
      reportSwallowed('proxy-profile.session-pick-write', err);
      return false;
    }
  }
  return _writeWorkspaceActiveFile(p, activeId, roles);
}

// Read the session-pick slot for seeding a NEW session. Missing file → empty (the seed
// provider falls back to the workspace/global default). Corrupt file → same empty fallback,
// recorded via reportSwallowed (data-loss class like _readWorkspaceActive: the next seed
// silently reverts to the workspace default). `roles` stays null unless the file carries a
// non-array roles object, so the provider can distinguish "pick has role assignments" from
// "no pick" and fall back to the workspace's stored roles.
function _readSessionPick(projectKey) {
  const p = _sessionPickPath(projectKey);
  const empty = { activeId: null, roles: null };
  if (!p) return empty;
  try {
    if (!existsSync(p)) return empty;
    const data = JSON.parse(readFileSync(p, 'utf-8'));
    const activeId = (typeof data?.activeId === 'string' && data.activeId) ? data.activeId : null;
    const roles = (data && typeof data.roles === 'object' && data.roles && !Array.isArray(data.roles))
      ? normalizeRoles(data.roles)
      : null;
    return { activeId, roles };
  } catch (err) {
    reportSwallowed('proxy-profile.session-pick-read', err);
    return empty;
  }
}

// Resolve a profile's effective apiKey for request injection. The key lives in the credential
// vault (kind=profile-apiKey, ref=profile.id); a plaintext apiKey still present in profile.json
// is the one-version read-fallback (pre-migration). FAIL-CLOSED: a profile with a baseURL whose
// key cannot be decrypted (lost master.key / tampered ciphertext) must be excluded from routing —
// otherwise proxy.js would forward the request to the third-party baseURL while the auth rewrite
// is skipped, transmitting the user's default Anthropic credential to that host.
function _resolveProfileApiKey(profile) {
  if (!profile || profile.id === 'max') return { apiKey: '', unusable: false, reason: '' };
  const legacyPlain = typeof profile.apiKey === 'string' ? profile.apiKey : '';
  const { value, unreadable } = readSecretOr('profile-apiKey', profile.id, legacyPlain);
  if (unreadable) return { apiKey: '', unusable: true, reason: 'unreadable' };
  // FAIL-CLOSED: a profile that rewrites the URL to a third-party baseURL but resolves to NO key
  // (no vault entry, no legacy plaintext) must also be excluded from routing. The URL rewrite runs
  // unconditionally while the auth rewrite is guarded by `if (_effProfile.apiKey && ...)` — with an
  // empty key the request would reach the third-party host carrying the user's own Anthropic
  // credential (the exact outcome the unreadable branch above exists to prevent).
  if (typeof profile.baseURL === 'string' && profile.baseURL && !value) {
    return { apiKey: '', unusable: true, reason: 'keyless-baseurl' };
  }
  return { apiKey: value, unusable: false, reason: '' };
}

/**
 * Decrypt-backfill apiKeys onto a raw profile.json list for READERS that consume the file
 * directly (e.g. GET /api/proxy-profiles) rather than the in-memory _profilesById. Profiles
 * whose key is unreadable are returned with an EMPTY apiKey (the caller masks/serves as-is);
 * routing itself is fail-closed via _loadProxyProfile, which DROPS such profiles.
 */
export function hydrateProfilesWithApiKeys(profiles) {
  return (Array.isArray(profiles) ? profiles : []).map((p) => {
    if (!p || typeof p.id !== 'string') return p;
    const { apiKey } = _resolveProfileApiKey(p);
    return { ...p, apiKey };
  });
}

// Throttle the per-profile "key unusable" diagnostic to once per profile id per process —
// _loadProxyProfile re-runs on every 1.5s watchFile tick and would otherwise spam the log.
const _reportedUnusableProfiles = new Set();

function _loadProxyProfile() {
  try {
    const data = JSON.parse(readFileSync(PROFILE_PATH, 'utf-8'));
    const rawProfiles = (Array.isArray(data.profiles) ? data.profiles : []).filter(p => p && typeof p.id === 'string');
    // Decrypt-backfill apiKeys; drop profiles whose key is unreadable (fail-closed).
    const profiles = [];
    for (const p of rawProfiles) {
      const { apiKey, unusable, reason } = _resolveProfileApiKey(p);
      if (unusable) {
        if (!_reportedUnusableProfiles.has(p.id)) {
          _reportedUnusableProfiles.add(p.id);
          const why = reason === 'keyless-baseurl'
            ? 'has a baseURL but no apiKey — refusing to forward your default credential to a third-party host'
            : 'apiKey unreadable (lost master.key or tampered credentials.json)';
          reportSwallowed('proxy-profile.key-unusable', new Error(`profile "${p.id}" dropped: ${why}`));
        }
        continue;
      }
      profiles.push({ ...p, apiKey });
    }
    _profilesById = new Map(profiles.map(p => [p.id, p]));
    _globalDefaultId = (typeof data.active === 'string' && data.active) ? data.active : 'max';
    // active 解析优先级：workspace override > profile.json.active (兼容老数据 / 全局回退) > null
    const ws = _readWorkspaceActive();
    _roleIds = ws.roles;
    const activeId = ws.activeId || data.active;
    const active = profiles.find(p => p.id === activeId);
    _activeProfile = (active && active.id !== 'max') ? active : null;
    // Re-align seed-origin session bindings with the workspace's just-loaded active/roles.
    // Runs on every successful load — setActiveProfileForWorkspace, both watchFile callbacks,
    // and initForWorkspace/resetWorkspace re-arms all converge here, so no separate trigger is
    // needed. Skip on the catch path (a corrupt profile.json is fail-closed) and when the
    // workspace file itself is unreadable — re-seeding to the global default in either case
    // would just downgrade the bindings and flap back once the file recovers.
    if (!ws.unreadable) _reconcileSeedBindings(activeId);
    // Re-assert the workspace's session-pick AFTER reconcile. The pick-seeded binding is
    // 'seed'-origin, so reconcile just re-aligned it to the workspace default above; pinning
    // it (origin 'user') restores the pick and exempts it from every future reconcile.
    _pinSessionPickBinding();
  } catch (err) {
    _activeProfile = null;
    _globalDefaultId = 'max';
    _roleIds = normalizeRoles(undefined);
    _profilesById = new Map();
    if (process.env.CCV_DEBUG_HOTSWITCH) {
      console.error('[ccv hotswitch] _loadProxyProfile failed:', err && err.message);
    }
  }
}

// Re-align seed-origin session bindings with the current workspace's active/roles after a
// successful (re)load. Only bindings auto-seeded from THIS workspace are updated — explicit
// user choices (origin 'user') are never overwritten. Scoped by _projectName so a workspace
// switch never rewrites sessions that belong to a different workspace; skipped entirely when
// no workspace is bound (resetWorkspace / pre-selection). By design (reviewed), only the
// currently-bound workspace reconciles in real time — a seed binding for another live
// workspace converges when that workspace is next activated (initForWorkspace → this path).
function _reconcileSeedBindings(activeId) {
  if (!_projectName) return;
  try {
    reseedSeedOriginBindings(
      { main: (typeof activeId === 'string' && activeId) ? activeId : 'max', roles: _roleIds },
      { workspace: _projectName },
    );
  } catch (err) {
    reportSwallowed('proxy-profile.reseed-session-bindings', err);
  }
}

// Re-assert the workspace's session-pick onto the active session after every profile load.
// A pick-seeded binding is 'seed'-origin, so `_reconcileSeedBindings` (above) re-aligns it to
// the workspace default on every load — e.g. the boot-time profile.json vault-migration
// rewrite fires the watchFile ~1.5s after start and silently resurrects the workspace default
// (kimi2) over the user's pick (kimi). This pins the pick (origin 'user') so reconcile can
// never touch it again. No-op unless the workspace actually has a pick (pick.activeId set);
// when there is no pick the binding stays 'seed' and keeps the self-heal semantics.
// Best-effort and fully non-throwing: any failure just leaves the pre-fix behavior.
// sdk-manager is loaded lazily ONLY when a pick actually exists (never in a pick-less PTY
// process), and async: the re-pin lands after the synchronous reconcile that precedes it, so
// the pick always wins the race instead of being overwritten by it.
let _sdkActivePrimaryKeyPromise = null;
function _resolveActivePrimaryInstanceKey() {
  if (!_sdkActivePrimaryKeyPromise) {
    _sdkActivePrimaryKeyPromise = import('./lib/sdk-manager.js')
      .then((m) => (typeof m.resolveBoundPrimaryInstanceKey === 'function' ? m.resolveBoundPrimaryInstanceKey : null))
      .catch(() => null);
  }
  return _sdkActivePrimaryKeyPromise;
}
function _pinSessionPickBinding() {
  try {
    if (!_projectName) return;
    const pick = _readSessionPick(_projectName);
    if (!pick.activeId) return; // no pick (or roles-only pick) → keep 'seed' self-heal
    Promise.resolve(_resolveActivePrimaryInstanceKey()).then((resolveKey) => {
      try {
        if (typeof resolveKey !== 'function') return;
        const key = resolveKey(process.env.CCV_PROJECT_DIR || process.cwd());
        if (!key) return; // no live primary session yet (its seed on init applies the pick)
        pinSessionProxyPick(key, { main: pick.activeId, roles: pick.roles || undefined });
      } catch (err) {
        reportSwallowed('proxy-profile.session-pick-pin', err);
      }
    });
  } catch (err) {
    reportSwallowed('proxy-profile.session-pick-pin', err);
  }
}

// 为 server.js::POST /api/proxy-profiles 使用，切换当前 workspace 的 active / roles。
// 合并语义：activeId 或 roles 传 undefined = 保留文件现值（只改角色不动 main，反之亦然）。
// activeId 有参时同时写两个位置，彼此互为兜底：
//   (1) <logDir>/active-profile.json    —— 每 workspace 独占，读取优先级最高
//   (2) profile.json.active             —— 全局默认；用作 UI 在 workspace 文件读失败 /
//       不存在时的回落，避免"切换后立刻回切"的幽灵 revert
// roles-only 调用只写 (1)：profile.json 的 mtime bump 不再承担跨进程同步职责
// （active-profile.json 自己有 watchFile，见 _armWorkspaceActiveWatcher）。
// 返回 { workspace: bool, profile: bool } 指示两条路径的落盘结果（roles-only 时 profile 恒 false）。
function setActiveProfileForWorkspace(activeId, roles) {
  const result = { workspace: false, profile: false };

  // (1) workspace override（合并写）
  result.workspace = _writeWorkspaceActive(activeId, roles);

  // (2) profile.json.active —— 仅在调用方显式设置 main active 时幂等更新
  if (activeId !== undefined) {
    const normalizedId = (activeId && typeof activeId === 'string') ? activeId : 'max';
    try {
      // Read-merge-write INSIDE the shared profile.json lock (mutateJsonSync), so this whole-file
      // update mutexes with the startup credential-strip and proxyProfilesPost — an unlocked
      // snapshot could otherwise resurrect a stripped apiKey field or drop a concurrent list edit.
      mutateJsonSync(PROFILE_PATH, (data) => {
        const base = (data && typeof data === 'object' && !Array.isArray(data))
          ? data
          : { profiles: [{ id: 'max', name: 'Default' }] };
        if (base.active !== normalizedId) base.active = normalizedId;
        return base;
      }, { mode: 0o600, strictCorrupt: true, fallback: { profiles: [{ id: 'max', name: 'Default' }] } });
      // strictCorrupt: profile.json corrupt 时抛错(下方 catch 兜住、跳过本次写),绝不用 fallback
      // 的 {max}-only 覆盖掉磁盘上虽损坏但可能仍可人工恢复的全部 profile。
      result.profile = true;
    } catch { /* 双失败场景下 result 全 false，由调用方自行兜底 */ }
  }

  _loadProxyProfile(); // 立刻刷新本进程 _activeProfile / _roleIds
  return result;
}

function getActiveProfileId() {
  // UI 需要知道当前 workspace 的 active（优先 workspace 文件，回退 profile.json.active）
  const ws = _readWorkspaceActiveId();
  if (ws) return ws;
  try {
    const data = JSON.parse(readFileSync(PROFILE_PATH, 'utf-8'));
    return data.active || 'max';
  } catch { return 'max'; }
}

// 当前 workspace 的**存储**角色分配（不做休眠调整；命名刻意带 Stored —— 与返回有效值的
// getActiveProfileId 区分，避免下游误以为拿到的是请求时生效值）。GET /api/proxy-profiles
// 用它回显：休眠（main=Default+官方端点）只是请求侧不生效，存储值必须原样返回，否则 UI
// 回写会把休眠中的分配清掉（违反"保留但休眠"语义）。
function getStoredRoles() {
  return _readWorkspaceActive().roles;
}

// 官方端点判定。直接注入模式：首个 API 请求捕获的 _defaultConfig.origin 即真实默认端点
// （实证优先），未捕获时回退模块加载期从 ANTHROPIC_BASE_URL 提取的 CUSTOM_API_HOST。
// proxy 属主进程（ccv run / CLI / Electron tab）：_defaultConfig 捕获的是**出站** URL——
// 若首请求挂着第三方 profile，origin 被污染且永不刷新，切回 Default 后休眠将永久失效。
// 故属主进程由 proxy.js 注册解析器：返回 main=Default 时实际会走的上游（settings/env 默认链），
// 与 getOriginalBaseUrl(null) 同源。TDZ：CUSTOM_API_HOST 是加载后段才初始化的 const，
// 本函数只能在模块加载完成后被调用（fetch hook / 路由 / 测试均满足）。
let _defaultEndpointResolver = null;
export function setDefaultEndpointResolver(fn) {
  _defaultEndpointResolver = typeof fn === 'function' ? fn : null;
}
export function isOfficialDefaultEndpoint() {
  if (_defaultEndpointResolver) {
    try {
      const u = _defaultEndpointResolver();
      if (u && typeof u === 'string') return /(^|\.)anthropic\.com$/i.test(new URL(u).hostname);
    } catch { }
  }
  if (_defaultConfig && typeof _defaultConfig.origin === 'string' && _defaultConfig.origin) {
    try { return /(^|\.)anthropic\.com$/i.test(new URL(_defaultConfig.origin).hostname); } catch { }
  }
  return !CUSTOM_API_HOST || /(^|\.)anthropic\.com$/i.test(CUSTOM_API_HOST);
}

// Per-session main profile: fold the session binding (instanceKey) on top of the
// process-global _activeProfile. An unbound session returns _activeProfile unchanged.
function _mainProfileForInstance(instanceKey) {
  if (typeof instanceKey !== 'string' || !/^ccv-[0-9a-f]+$/.test(instanceKey)) return _activeProfile;
  return resolveSessionMainProfile(getSessionProxy(instanceKey), _profilesById, _activeProfile);
}

// proxy.js 消费方：当前生效的 main profile（可按 instanceKey 覆盖）。
function getEffectiveMainProfile(instanceKey) {
  return _mainProfileForInstance(instanceKey);
}

// 全局默认（profile.json.active），供「设为全局默认」/ 新会话 seed 的 UI 回显。
function getGlobalDefaultProfileId() {
  return _globalDefaultId;
}

// 请求时的有效角色 profile（含休眠强制）。休眠规则：main=Default（无改写）且端点为官方时，
// 存储的 sub/teammate 分配不生效（Max 订阅保护；main 切走后原样恢复）。按会话 main 判定。
function _effectiveRoleProfile(role, instanceKey) {
  const main = _mainProfileForInstance(instanceKey);
  const p = resolveSessionRoleProfile(role, getSessionProxy(instanceKey), _profilesById, _activeProfile, _roleIds);
  if (role !== 'main' && !main && isOfficialDefaultEndpoint()) return null;
  return p;
}

// proxy.js 消费方：属主进程在 body 缓冲后按角色选上游，与 hook 的改写保持同一解析路径。
function getEffectiveRoleProfile(role, instanceKey) {
  return _effectiveRoleProfile(role, instanceKey);
}

// proxy.js 分类短路用：存在显式角色分配（非 follow）才值得在属主进程解析 body 分类——
// 无分配时任意角色都解析到 main 活跃 profile，分类不影响选路。会话绑定也算"有分配"。
// （只判 roles：会话 main 与全局默认的差异已由 getEffectiveMainProfile 在选路/改写两端
// 直接处理，不需要为此对每个 LLM 请求做 body 分类解析。）
function hasExplicitRoleAssignments(instanceKey) {
  if (_roleIds.subagent !== 'follow' || _roleIds.teammate !== 'follow') return true;
  const sess = typeof instanceKey === 'string' ? getSessionProxy(instanceKey) : undefined;
  if (!sess) return false;
  return sess.roles.subagent !== 'follow' || sess.roles.teammate !== 'follow';
}

// 测试用：当前各角色的有效 profile（main 恒为会话/全局 main）。
function getProxyRoleProfiles(instanceKey) {
  return {
    main: _mainProfileForInstance(instanceKey),
    subagent: _effectiveRoleProfile('subagent', instanceKey),
    teammate: _effectiveRoleProfile('teammate', instanceKey),
  };
}

// active-profile.json 的 watchFile：roles 只存这个文件，而 roles-only 写入不会 bump
// profile.json 的 mtime —— 没有本 watcher，teammate 进程与同项目多窗口永远看不到角色变更。
// watchFile 对不存在的文件也会在创建时触发，与 PROFILE_PATH watcher 行为一致。
// workspace 切换（initForWorkspace/resetWorkspace）时必须 re-arm，否则监听旧路径。
let _workspaceActiveWatcherPath = null;
function _armWorkspaceActiveWatcher() {
  const p = _getActiveProfileFilePath();
  if (p === _workspaceActiveWatcherPath) return;
  if (_workspaceActiveWatcherPath) {
    try { unwatchFile(_workspaceActiveWatcherPath, _loadProxyProfile); } catch { }
  }
  _workspaceActiveWatcherPath = p;
  if (p) {
    try { watchFile(p, { interval: 1500 }, _loadProxyProfile); } catch { }
  }
}

// _loadProxyProfile 的初始调用 + watchFile 挂载挪到 _projectName/_logDir 初始化之后
// （见 "初始化日志文件路径" 段后的 _loadProxyProfile() + watchFile(PROFILE_PATH, …) 挂载），避免 TDZ。

// 纯函数：把 headers 里任意大小写的 authorization / x-api-key 替换为 profile 的 apiKey；
// 两者都不存在时强制植入 x-api-key（第三方代理最常见的鉴权形式）。
// 返回 { headers, matchedAuthKey, matchedXApiKey }，诊断日志据此判断是否真正写入。
function _replaceProxyAuthHeaders(headers, apiKey) {
  const newHeaders = { ...headers };
  let matchedAuthKey = null, matchedXApiKey = null;
  for (const k of Object.keys(newHeaders)) {
    const lk = k.toLowerCase();
    if (lk === 'authorization') matchedAuthKey = k;
    else if (lk === 'x-api-key') matchedXApiKey = k;
  }
  if (matchedAuthKey) newHeaders[matchedAuthKey] = `Bearer ${apiKey}`;
  if (matchedXApiKey) newHeaders[matchedXApiKey] = apiKey;
  if (!matchedAuthKey && !matchedXApiKey) newHeaders['x-api-key'] = apiKey;
  return { headers: newHeaders, matchedAuthKey, matchedXApiKey };
}

export { _activeProfile, _defaultConfig, _loadProxyProfile, PROFILE_PATH, setActiveProfileForWorkspace, getActiveProfileId, getStoredRoles, getProxyRoleProfiles, getEffectiveRoleProfile, getEffectiveMainProfile, getGlobalDefaultProfileId, hasExplicitRoleAssignments, RETRY_CONFIG_PATH, _retryConfigState, _loadRetryConfigState };

// 1.7.0: the v1 single-file write path is retired — logs live in per-session
// v2 dirs owned by V2Writer. Only the project binding (name + dir) remains
// here; there is no log FILE to create, resume, rotate or delta-encode.
function resolveProjectBinding() {
  let cwd;
  try { cwd = process.cwd(); } catch { cwd = homedir(); }
  const projectName = projectKeyForCwd(cwd);
  const dir = join(LOG_DIR, projectName);
  try { mkdirSync(dir, { recursive: true }); } catch { }
  return { dir, projectName };
}

// The single completion-write helper shared by all five completion/error
// paths (streaming happy/assemble-fail, stream-setup catch, non-streaming
// happy, read-error). V2Writer catches + reportSwallowed internally; the outer
// catch is belt-and-braces so a broken guard can never crash the fetch hook —
// but a throw that ESCAPED the writer's own guards is a dropped log entry,
// which must never be silent (CLAUDE.md swallowed-catch rule).
function _writeCompletedEntry(requestEntry, v2Handle) {
  try { _v2Writer.ingestCompletion(v2Handle, requestEntry); }
  catch (err) { reportSwallowed('interceptor.ingest-completion', err); }
}

// Teammate 子进程检测：--parent-session-id（旧模式）或 --agent-name（原生 team 模式）
const _isTeammate = process.argv.includes('--parent-session-id') || process.argv.includes('--agent-name');
// 提取 teammate 元数据（--agent-name worker-1 --team-name fix-ts-errors）
let _teammateName = null;
let _teamName = null;
let _parentSessionId = null;
{
  const args = process.argv;
  const nameIdx = args.indexOf('--agent-name');
  if (nameIdx !== -1 && nameIdx + 1 < args.length) _teammateName = args[nameIdx + 1];
  const teamIdx = args.indexOf('--team-name');
  if (teamIdx !== -1 && teamIdx + 1 < args.length) _teamName = args[teamIdx + 1];
  const parentIdx = args.indexOf('--parent-session-id');
  if (parentIdx !== -1 && parentIdx + 1 < args.length) _parentSessionId = args[parentIdx + 1];
}

// 项目绑定初始化。工作区模式下延迟到选择工作区后再初始化。
let _logDir, _projectName;
if (process.env.CCV_WORKSPACE_MODE === '1') {
  _logDir = '';
  _projectName = '';
} else {
  ({ dir: _logDir, projectName: _projectName } = resolveProjectBinding());
}
setProjectName(_projectName); // mirror into the shared leaf (lib readers must not import this module)
// Deprecated (1.7.0): the v1 log file no longer exists. The always-empty
// export keeps legacy read fallbacks ("no file → empty stream") type-stable
// until the last consumers are deleted with the continuity machinery (P3).
const LOG_FILE = '';

// The v2 writer (docs/refactor/WIRE_FORMAT_V2.md §13) — the ONLY log store
// since 1.7.0. Every method is internally caught + reportSwallowed; project
// resolves through a getter because workspace mode rebinds _projectName at
// runtime. The disk-space guard inside is the single remaining write inhibitor.
const _v2Writer = new V2Writer({
  logDir: LOG_DIR,
  project: () => _projectName,
  ...(_isTeammate && {
    leader: {
      ...(_teammateName && { agentName: _teammateName }),
      ...(_teamName && { teamName: _teamName }),
      ...(_parentSessionId && { parentSessionId: _parentSessionId }),
    },
  }),
});
export { _v2Writer };

/**
 * Retire a CLOSED random-key SDK session's routing (2026-11) so its late traffic (a
 * draining child's heartbeat/completion) can no longer move `_currentSid` /
 * `_currentSidByInstance` into its old dir. Called ONLY from the explicit SDK close path
 * (routes/resume.js, when closeSdkSession reports wasFreshKey===true) — never from a
 * launch or initForWorkspace/resetForLiveRelaunch: a same-cwd sibling stays LIVE and
 * depends on its per-instance pointers surviving a relaunch.
 */
export function retireInstance(instanceKey) {
  try { _v2Writer.retireInstance(instanceKey); } catch (err) { reportSwallowed('interceptor.retire-instance', err); }
}

/**
 * Release a CLOSED instance's per-instance routing state WITHOUT retiring the key
 * (2026-11, same-cwd sibling close). Used by the SDK close path for a DETERMINISTIC cwd
 * key (wasFreshKey=false) — that key is re-created on a normal relaunch, so it must be
 * cleared, never retired. See v2-writer.releaseInstance.
 */
export function releaseInstance(instanceKey) {
  try { _v2Writer.releaseInstance(instanceKey); } catch (err) { reportSwallowed('interceptor.release-instance', err); }
}

// S6b: the live read source — the current v2 session dir once the writer has
// resolved a session; '' before the first request (readers treat a missing
// path as an empty stream, same as v1's not-yet-created file did).
//
// Task B (2026-07-15): the [对话] panel must not cold-load empty. Two cases
// produce an empty current session: (a) before the first request, currentSid is
// null; (b) a session's sid resolved but it has NO main turn yet (`-c` startup
// or a background sub/count_tokens request set _currentSid before the user sent
// anything) — cold-loading THAT renders blank (the refresh bug: fresh load
// shows data, a refresh once the empty current session exists shows nothing,
// filling only after the user sends a request). So we serve the current session
// ONLY when it has a main turn ("activated"); otherwise we fall back to the
// newest MAIN session that does. Selection is idempotent across refreshes.
//
// The live feed still follows the ACTUAL written dir (it never reads this
// function), so once the current session gets its first main turn, its entries
// form a newer session the frontend auto-switches to. Selection rides the same
// bounded cold-load window (DEFAULT_EVENTS_LIMIT) as any session — never
// limit=0 — so it stays memory-safe (S10). All three cold-load consumers
// (/events, /api/requests, workspace reload) route through here.
export function getLiveLogSource({ serveInFlight = true } = {}) {
  const dir = _v2Writer.currentSessionDir();
  // "Activated": a completed main turn, OR — only when the caller's wire can
  // render it — a first main turn currently in flight (req line on disk, no
  // done yet). The in-flight case became renderable once the client batch
  // path stopped blocking known-full in-progress carriers (v3 wire: the req
  // + its conv state are written at request initiation, 2026-09-13
  // refresh-blank fix), so serve OUR OWN current dir instead of falling back
  // to the previous conversation. Legacy-wire callers pass
  // serveInFlight:false: their cold stream carries the placeholder, which the
  // client batch gate still blocks — serving the in-flight dir there blanks
  // the panel where the previous conversation rendered before (worst after
  // an Esc-aborted first turn, whose placeholder is never replaced).
  // sessionHasMainTurn stays the second arm (not a replacement): || short-
  // circuits on true, so its narrow head-only scan (256KB) runs ONLY when
  // the wide completed-turn scan (8MB) already returned false — precisely
  // the in-flight case it exists to catch, at zero extra cost otherwise.
  if (dir && (sessionHasCompletedMainTurn(dir) || (serveInFlight && sessionHasMainTurn(dir)))) return dir; // activated current session
  if (!_projectName) return ''; // no project bound yet (mirrors v2-writer's guard)
  try {
    // excludeDir: the caller's activated gate and the picker now share the
    // same has-a-main-req predicate, so exclusion is not selection logic — it
    // closes the TOCTOU race where a main req line lands between the gate
    // check above and the picker's scan (the current dir would otherwise be
    // re-selected as the newest, nullifying the fallback).
    // skipForeignLive: a parallel ccv window's in-flight session must never be
    // served as THIS window's cold load (multi-window isolation); a crashed
    // window's claim expires with its pid, so its session stays selectable.
    const fallback = latestMainSessionDir(join(LOG_DIR, sanitizePathComponent(_projectName)), { excludeDir: dir, skipForeignLive: true });
    // A current-but-empty session with nothing else on disk: '' (still empty,
    // but the live feed fills it in place — no worse than before the fix).
    return fallback || dir || '';
  } catch (err) {
    reportSwallowed('cold-load.fallback-select', err);
    return dir || '';
  }
}

// SessionStart hook notify (session-start-bridge.js → /api/session-start-notify
// → server.js deps). The only source acted on is 'resume': an in-terminal
// /resume switches the running claude to a PAST conversation while the wire
// session_id may stay the same, so without this signal the writer keeps
// routing the resumed conversation into the OLD session dir (and the panel —
// keyed on `_seqEpoch = v2:<dir identity>` — never switches). The transcript
// basename is the resumed conversation's stable identity; the hook session_id
// is a fresh uuid usable as the new dir identity when nothing was recorded.
// 'startup'/'clear'/'compact' are deliberately ignored (startup needs nothing;
// /clear already has epoch machinery; teammate processes inherit
// CCVIEWER_PORT and fire startup events at this endpoint — the source gate
// drops them).
export function markSessionStart(payload) {
  try {
    const { source, sessionId, transcriptPath, cwd } = payload || {};
    // Same-cwd twin routing (R1): the PTY that spawned this claude stamped its
    // instanceKey into the env, forwarded by session-start-bridge. Validate the
    // shape before letting it steer the resume-switch routing.
    const rawInst = (payload && typeof payload.instanceKey === 'string') ? payload.instanceKey : '';
    const instanceKey = /^ccv-[0-9a-f]+$/.test(rawInst) ? rawInst : null;
    // 'resume' re-binds the writer AND feeds snapshot Bind B; 'fork' feeds only
    // Bind B (a fork mints a fresh wire sid + the fork mark suppresses adoption,
    // so the writer routes it correctly without a switch). Everything else is
    // ignored (startup needs nothing; /clear has epoch machinery; teammate
    // processes inherit CCVIEWER_PORT and fire startup events — dropped here).
    if (source !== 'resume' && source !== 'fork') return;
    if (!transcriptPath || typeof transcriptPath !== 'string') {
      console.warn('[ccv session-start] resume signal without transcript_path — ignored');
      return;
    }
    // Cross-project guard (2026-10-06, relaxed for true-/resume): a foreign project's
    // claude that somehow carries our CCVIEWER_PORT must not re-bind THIS project's
    // writer — BUT a resume in a PARALLEL project this server also manages (a live ccv
    // PTY whose cwd maps to that project) is legitimate and must re-bind keyed by THAT
    // project. Resolve the target project; drop only when neither bound nor a known
    // live ccv project. This is what lets /api/resume-session switch a parallel
    // viewed project and still have its writer follow.
    let resumeProject = null; // null = bound project (default)
    if (cwd && typeof cwd === 'string') {
      const cwdProject = projectKeyForCwd(cwd);
      if (_projectName && cwdProject === _projectName) {
        resumeProject = null; // bound project — default key
      } else {
        // Synchronously resolvable? No — isLiveClaudeProject lives in pty-manager
        // (L2), imported lazily below. Compute the candidate key here and let the
        // async gate decide whether to arm the switch.
        resumeProject = cwdProject || null;
      }
    }
    const transcriptUuid = basename(transcriptPath, '.jsonl');
    if (source === 'resume') {
      const armSwitch = () => {
        _v2Writer.beginResumeSwitch({
          transcriptUuid,
          hookSid: (typeof sessionId === 'string' && sessionId) ? sessionId : null,
          // Keyed by the resumed conversation's project (bound = undefined default)
          // AND by this instance, so a same-cwd twin's /resume switch is consumed
          // only by that twin's own next main request, never a sibling's.
          project: resumeProject || undefined,
          instanceKey,
        });
      };
      if (!resumeProject || (_projectName && resumeProject === _projectName)) {
        armSwitch();
      } else {
        // Parallel project: only arm when it's a live ccv-managed claude PTY.
        import('./pty-manager.js')
          .then((pm) => {
            if (pm && typeof pm.isLiveClaudeProject === 'function' && pm.isLiveClaudeProject(resumeProject)) {
              armSwitch();
            } else {
              console.warn(`[ccv session-start] resume signal from unmanaged project "${resumeProject}" ignored`);
            }
          })
          .catch((err) => reportSwallowed('session-start.resume-project-gate', err));
      }
    }
    // System-prompt snapshot, Bind B (system-prompt-snapshots.js): a process-level
    // -c/-r launch queued a resumeExpected pending at spawn (pty-manager). The
    // consume is identity-exact — source 'resume' matches on resolvedUuid, 'fork'
    // on the fork flag — so a stolen in-terminal /resume hook or an out-of-order
    // racing hook consumes nothing and poisons nothing; a mismatch only warns.
    try {
      const res = consumePendingForResume(cwd, transcriptUuid, source);
      if (res && res.hit) {
        writeSnapshot(cwd, transcriptUuid, { entries: res.hit.entries, model: res.hit.model, boundVia: 'hook' });
      } else if (res && res.mismatch) {
        console.warn(`[CC Viewer] -c/-r target mismatch (resolved ${res.mismatch}, actual ${transcriptUuid}) — system-prompt snapshot not bound`);
      }
    } catch (err) { reportSwallowed('session-start.sys-prompt-bind', err); }
  } catch (err) {
    reportSwallowed('session-start.mark', err);
  }
}

// P2 (-c migration guidance): three detection channels, any one marks this
// launch as "continuing an older conversation" — the migrate prompt then
// re-prompts even a dismissed user, because the conversation's first half
// lives in un-migrated v1 logs and only migration makes it viewable.
//   ① cli.js scans claude argv and sets CCV_CLAUDE_CONTINUE before importing
//     the server (its own -c pass-through);
//   ② the workspace launcher injects -c server-side (WorkspaceList heuristic)
//     and calls markContinuedLaunch();
//   ③ wire-level fallback in V2Writer: a brand-new session whose FIRST main
//     snapshot already contains assistant turns can only be a continuation.
let _continuedLaunchMarked = false;
let _forkLaunchMarked = false;
export function markContinuedLaunch() { _continuedLaunchMarked = true; _syncContinuationMode(); }
export function isContinuedLaunch() {
  return process.env.CCV_CLAUDE_CONTINUE === '1'
    || _continuedLaunchMarked
    || _v2Writer.sawContinuedSession();
}
// `--fork-session` (resume/continue but mint a NEW session id) — the user
// explicitly wants a fresh session, so `-c` folder adoption must NOT fire.
// Detected two ways, mirroring the continuation channels: ① cli.js sets
// CCV_CLAUDE_FORK_SESSION from the claude argv; ② the workspace launcher calls
// markForkSession().
export function markForkSession() { _forkLaunchMarked = true; _syncContinuationMode(); }
export function isForkSession() {
  return process.env.CCV_CLAUDE_FORK_SESSION === '1' || _forkLaunchMarked;
}
// Explicit `-r`/`--resume` — the user targets a session of THEIR choosing (an
// id or the interactive picker), while adoption always targets the LATEST main
// session; if Claude mints a fresh wire sid for the resume, adoption would
// misroute the resumed conversation into whatever session happens to be newest.
// So an explicit resume keeps the pre-adoption behavior (its own folder);
// adoption serves `-c`/`--continue` only. Same two channels as fork: ① cli.js
// sets CCV_CLAUDE_RESUME from the claude argv; ② the workspace launcher calls
// markResumeSession(). The launch still counts as "continued" for the migrate
// prompt (isContinuedLaunch is unchanged).
let _resumeLaunchMarked = false;
export function markResumeSession() { _resumeLaunchMarked = true; _syncContinuationMode(); }
export function isResumeSession() {
  return process.env.CCV_CLAUDE_RESUME === '1' || _resumeLaunchMarked;
}
// Push the launch's continuation/fork/resume intent into the writer so `-c`
// folder adoption can decide before the first request. Uses ONLY the
// pre-request continuation signals (env / workspace marker) — never the
// wire-level sawContinuedSession, which is known too late to avoid minting the
// folder.
function _syncContinuationMode() {
  _v2Writer.setContinuationMode({
    continued: process.env.CCV_CLAUDE_CONTINUE === '1' || _continuedLaunchMarked,
    fork: isForkSession(),
    resume: isResumeSession(),
  });
}
_syncContinuationMode(); // seed from the CLI env at module load (`ccv -c`)

// 现在 _projectName/_logDir 已初始化，可以安全加载 proxy profile（含 workspace override）
// 并挂载 watchFile 同步列表变化。
_loadProxyProfile();
try { watchFile(PROFILE_PATH, { interval: 1500 }, _loadProxyProfile); } catch { }
_armWorkspaceActiveWatcher();
// Let the per-session registry resolve the global default (profile.json.active) from the
// live value instead of re-reading disk on every session seed.
registerGlobalDefaultProvider(() => _globalDefaultId);
// Seed a fresh session with the workspace's last session-scope pick (session-pick.json)
// when present, else the WORKSPACE-EFFECTIVE main (getActiveProfileId: workspace override >
// profile.json.active) and the workspace's stored role assignments — so a seeded session
// matches the legacy behavior (same upstream AND same role routing as an unbound request),
// instead of silently dropping pre-existing role assignments. The pick slot is read HERE
// only: it is not part of _loadProxyProfile/reconcile/GET, so persisting a live session's
// choice can never hot-swap a sibling seed session of the same workspace.
registerSeedProvider(() => {
  const pick = _readSessionPick(_projectName);
  return {
    main: pick.activeId || getActiveProfileId(),
    roles: pick.roles || { ..._roleIds },
  };
});

// Retry config: initial load + watchFile cross-process sync (UI writes
// retry-config.json → hot-reloaded within 1.5s, mirroring PROFILE_PATH above).
_loadRetryConfigState();
try { watchFile(RETRY_CONFIG_PATH, { interval: 1500 }, _loadRetryConfigState); } catch { }

// Kept as an awaited boot barrier for callers; nothing asynchronous remains
// since the v1 resume flow retired (v2 sessions key off wire session_ids).
const _initPromise = Promise.resolve();

export { LOG_FILE, _initPromise, _projectName, _logDir };

// Workspace mode: bind the project at the given path (v2 session dirs are
// created on demand by V2Writer). forceNew (a second claude instance in the
// same cwd) keeps the live twin's session bindings/owner.lock on a same-project
// re-bind — the new process gets a fresh sid and a fresh dir; the twin's must
// not be cleared.
export function initForWorkspace(projectPath, { forceNew = false, preserveLiveTwin = false } = {}) {
  const projectName = projectKeyForCwd(projectPath);
  const dir = join(LOG_DIR, projectName);
  try { mkdirSync(dir, { recursive: true }); } catch {}

  // Capture the project being switched AWAY from BEFORE rebinding: a scoped
  // resetSessions(below) drops only THAT project's cached session bindings, so a
  // concurrently-running BACKGROUND project (a cross-project /resume takeover's
  // old project, still writing via entry._resumeProject) keeps its bindings and
  // continues uninterrupted. Same-project re-init passes the same name (a no-op
  // scoped clear of just that project, matching the old full clear for it).
  const previousProject = _projectName;
  _projectName = projectName;
  setProjectName(projectName);
  _logDir = dir;
  // Fresh workspace context — no carried names apply; future requests must
  // create session dirs under the NEW project.
  _agentSpawnRegistry.clear();
  // forceNew on the SAME project: a live same-cwd twin keeps its session
  // bindings + owner.lock claims (releasing them would expose its dirs to a
  // sibling's cold-load/adoption). Only launch-boundary state that could hijack
  // or misroute the fresh twin is cleared. Any other switch keeps the old
  // scoped reset semantics.
  //
  // SDK +1 (preserveLiveTwin, 2026-11): the same-cwd sibling stays LIVE and the new
  // child always carries x-ccv-instance, so it never enters the process-global
  // `_pendingNoSid` bucket. resetForLiveRelaunch's project-level clear
  // (`_pendingNoSidByInstance`/`_lateHandles`) would instead drain the SURVIVING
  // sibling's in-flight buckets — so the SDK +1 path skips the writer reset entirely.
  if (forceNew && previousProject && previousProject === projectName) {
    if (!preserveLiveTwin) _v2Writer.resetForLiveRelaunch(projectName);
  } else {
    _v2Writer.resetSessions(previousProject || null); // also clears the per-process `-c` adoption latch
  }
  // A `--fork-session` / `-r` launch marks fork/resume intent; neither must
  // leak into a LATER workspace's `-c` (in a long-lived server that would
  // permanently suppress adoption). Clear both marks per launch and re-sync —
  // the workspace launcher re-marks right after if THIS launch is itself a
  // fork/resume. (`_continuedLaunchMarked` stays sticky on purpose: the migrate
  // prompt relies on it, and a stale continued flag is harmless — adoption also
  // requires the wire to actually replay assistant history.)
  _forkLaunchMarked = false;
  _resumeLaunchMarked = false;
  _syncContinuationMode();
  _armWorkspaceActiveWatcher(); // 工作区切换 → 监听新路径的 active-profile.json
  _loadProxyProfile(); // 重读该 workspace 的 active-profile.json

  return { filePath: '', dir, projectName, resumed: false };
}

// 工作区模式：重置日志状态（返回工作区列表时调用）
export function resetWorkspace() {
  _projectName = '';
  setProjectName('');
  _logDir = '';
  // Workspace context gone: drop carried teammate names — the registry is
  // module-global, and without this a rotation in the NEXT workspace would
  // write a sentinel carrying THIS workspace's names (unbounded growth +
  // cross-workspace leakage into the route's teammateNames snapshot).
  _agentSpawnRegistry.clear();
  _v2Writer.resetSessions(); // wire-v2: empty project → ingest no-ops until re-init
  _armWorkspaceActiveWatcher(); // _projectName 已空 → 摘掉旧路径 watcher
  _loadProxyProfile(); // workspace 上下文消失，回落到 profile.json.active
}

// Agent-spawn registry: prompt-prefix(60) → teammate name, accumulated from
// mainAgent responses. v2 identity keying (ConvResolver) is the surviving
// consumer; the v1 rotation-sentinel carry retired with rotation itself. The
// pure extraction/parsing lives in interceptor-core.js (unit-tested there).
const _agentSpawnRegistry = new Map();

function collectAgentSpawns(entry) {
  try {
    if (!entry || !entry.mainAgent) return;
    for (const [prefix, name] of extractAgentSpawnPairs(entry.response?.body)) {
      _agentSpawnRegistry.set(prefix, name);
    }
  } catch { }
}

// 从环境变量 ANTHROPIC_BASE_URL 提取域名用于请求匹配
function getBaseUrlHost() {
  try {
    const baseUrl = process.env.ANTHROPIC_BASE_URL;
    if (baseUrl) {
      return new URL(baseUrl).hostname;
    }
  } catch { }
  return null;
}
const CUSTOM_API_HOST = getBaseUrlHost();

// 保存 viewer 模块引用
let viewerModule = null;

/**
 * Fire-and-forget POST a streaming chunk to cc-viewer server.
 * Non-blocking: returns immediately, errors silently ignored.
 * Only active when _livePort has been set (via setLivePort, by server.js).
 * @param {function(boolean)} [onDone] - optional callback: true=success, false=413 (payload too large)
 */
export function sendStreamChunk(entry, chunkSeq, onDone) {
  const port = _livePort;
  if (!port) return;
  try {
    const payload = JSON.stringify({ ...entry, _chunkSeq: chunkSeq });
    const mod = _liveProtocol === 'https' ? https : http;
    const req = mod.request({
      hostname: '127.0.0.1',
      port: Number(port),
      path: '/api/stream-chunk',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'x-cc-viewer-internal': '1',
      },
      timeout: 500,
      rejectUnauthorized: false,
    }, (res) => {
      // 413 = payload too large → notify caller to stop sending further chunks
      if (onDone) onDone(res.statusCode !== 413);
      res.resume(); // drain
    });
    req.on('error', () => { if (onDone) onDone(true); });  // network error: keep trying
    req.on('timeout', () => { try { req.destroy(); } catch {} if (onDone) onDone(true); });
    req.write(payload);
    req.end();
  } catch { if (onDone) onDone(true); }
}

export function setupInterceptor() {
  // 避免重复拦截
  if (globalThis._ccViewerInterceptorInstalled) {
    return;
  }
  globalThis._ccViewerInterceptorInstalled = true;

  // 启动 viewer 服务。Teammate 子进程跳过，避免端口冲突（leader 已启动 viewer）
  if (!_isTeammate) {
    // Windows 下 import(绝对路径) 会被拒 (ERR_UNSUPPORTED_ESM_URL_SCHEME)；统一走 pathToFileURL。
    const serverPath = join(__dirname, 'server.js');
    import(pathToFileURL(serverPath).href).then(module => {
      viewerModule = module;
    }).catch((err) => {
      console.warn('[cc-viewer] failed to load viewer server module:', err?.message || err);
    });
  }

  // 注册退出处理器
  // NB: 三个 handler 被 setupInterceptor 上面 `_ccViewerInterceptorInstalled` 守卫保护，
  // 同一进程内重复 import 不会重复注册（cleanupViewer 闭包也不会堆积）。
  const cleanupViewer = async () => {
    if (viewerModule && typeof viewerModule.stopViewer === 'function') {
      try {
        await viewerModule.stopViewer();
      } catch (err) {
        // Silently fail
      }
    }
  };

  // The v2 queue drains on every exit path — close() falls back to synchronous
  // drain, so a Ctrl-C cannot strand queued lines. The 2s race is insurance:
  // a hung async appendFile (network FS, etc.) must never hold Ctrl-C hostage;
  // the sync-drain fallback inside close() is blocking and cannot hang on the
  // event loop.
  const _closeQueuesBounded = () => Promise.race([
    _v2Writer.close(),
    new Promise(resolve => { const t = setTimeout(resolve, 2000); if (t.unref) t.unref(); }),
  ]);
  process.on('SIGINT', () => {
    _closeQueuesBounded().then(() => cleanupViewer()).finally(() => process.exit(0));
  });

  process.on('SIGTERM', () => {
    _closeQueuesBounded().then(() => cleanupViewer()).finally(() => process.exit(0));
  });

  process.on('beforeExit', () => {
    _closeQueuesBounded().then(() => cleanupViewer());
  });

  const _originalFetch = globalThis.fetch;

  globalThis.fetch = async function (url, options) {
    // cc-viewer 内部请求（翻译等）直接透传，不拦截
    const internalHeader = options?.headers?.['x-cc-viewer-internal']
      || (options?.headers instanceof Headers && options.headers.get('x-cc-viewer-internal'));
    if (internalHeader) {
      return _originalFetch.apply(this, arguments);
    }

    // Pi IM worker: pass the agent→loopback-proxy hop straight through (before any rewrite/logging).
    // The proxy→upstream hop carries `x-cc-viewer-trace` and must NOT bypass (it is where the real
    // apiKey gets injected). Match on exact origin, never a substring, to avoid catching other
    // localhost services.
    if (_loopbackProxyBypassOrigin) {
      const h = options?.headers;
      const trace = (h instanceof Headers) ? h.get('x-cc-viewer-trace') : h?.['x-cc-viewer-trace'];
      if (trace !== 'true' && trace !== true) {
        const urlStr0 = typeof url === 'string' ? url : (url && typeof url.url === 'string' ? url.url : '');
        if (urlStr0) {
          try {
            if (new URL(urlStr0).origin === _loopbackProxyBypassOrigin) {
              return _originalFetch.apply(this, arguments);
            }
          } catch { /* malformed URL → fall through to normal handling */ }
        }
      }
    }

    const startTime = Date.now();
    let requestEntry = null;

    try {
      const urlStr = typeof url === 'string' ? url : url?.url || String(url);
      // 检查 headers 中是否包含 x-cc-viewer-trace 标记
      const headers = options?.headers || {};
      const isProxyTrace = headers['x-cc-viewer-trace'] === 'true' || headers['x-cc-viewer-trace'] === true;

      // 如果是 proxy 转发的，或者符合 URL 规则
      if (isProxyTrace || urlStr.includes('anthropic') || urlStr.includes('claude') || (CUSTOM_API_HOST && urlStr.includes(CUSTOM_API_HOST)) || isAnthropicApiPath(urlStr)) {
        // 如果是 proxy 转发的，需要清理掉标记 header 避免发给上游
        if (isProxyTrace && options?.headers) {
          delete options.headers['x-cc-viewer-trace'];
        }
        // NOTE: `x-ccv-project-dir` is stripped LATER (right before _originalFetch,
        // after requestEntry has extracted `_resumeProject` from it) — stripping it
        // here would delete it before the conversion copy below could read it.

        const timestamp = new Date().toISOString();
        let body = null;
        if (options?.body) {
          try {
            body = JSON.parse(options.body);
          } catch {
            body = String(options.body).slice(0, 500);
          }
        }

        // Stamp the LOGGED copy only (body is a JSON.parse copy; the outbound request bytes in
        // options.body are untouched — third-party Anthropic-compatible upstreams never see it).
        // Pi IM worker turns carry no metadata.user_id (the v2 session key) and fail the Claude
        // Code classifier, so the 对话记录 log froze at the SDK→Pi switch — stamp both here.
        const _imWorkerMain = !!IM_WORKER_SID && isPiImWorkerMainRequest(body);
        if (_imWorkerMain && !(body.metadata && typeof body.metadata === 'object' && body.metadata.user_id)) {
          body.metadata = { ...(body.metadata && typeof body.metadata === 'object' ? body.metadata : {}),
            user_id: imWorkerUserId(IM_WORKER_PLATFORM, IM_WORKER_SID) };
        }

        // 转换 headers 为普通对象（支持 Request 对象、options.headers、Headers 实例）
        let headers = {};
        const rawHeaders = options?.headers || (url instanceof Request ? url.headers : null);
        if (rawHeaders) {
          if (rawHeaders instanceof Headers) {
            headers = Object.fromEntries(rawHeaders.entries());
          } else if (typeof rawHeaders === 'object') {
            headers = { ...rawHeaders };
          }
        }

        // 缓存 API Key / Authorization 供翻译接口使用（缓存原始值）
        if (headers['x-api-key'] && !_cachedApiKey) {
          _cachedApiKey = headers['x-api-key'];
        }
        if (headers['authorization'] && !_cachedAuthHeader) {
          _cachedAuthHeader = headers['authorization'];
        }

        // 首次 API 请求时捕获原始配置（仅一次，用于 Default profile 展示和自动匹配）
        if (!_defaultConfig) {
          try {
            const _u = new URL(urlStr);
            _defaultConfig = {
              origin: _u.origin,
              authType: headers['authorization'] ? 'OAuth' : headers['x-api-key'] ? 'API Key' : 'Unknown',
              apiKey: headers['x-api-key'] || null,
              model: body?.model || null,
            };
          } catch { }
        }

        // 缓存请求中的模型名（仅 mainAgent 请求，避免 SubAgent 覆盖）
        // 注意：写入移到 requestEntry 构建之后

        // 脱敏敏感 headers，避免写入日志泄漏凭证
        const safeHeaders = { ...headers };
        if (safeHeaders['x-api-key']) {
          const k = safeHeaders['x-api-key'];
          safeHeaders['x-api-key'] = k.length > 12 ? k.slice(0, 8) + '****' + k.slice(-4) : '****';
        }
        if (safeHeaders['authorization']) {
          const v = safeHeaders['authorization'];
          const spaceIdx = v.indexOf(' ');
          if (spaceIdx > 0) {
            const scheme = v.slice(0, spaceIdx);
            const token = v.slice(spaceIdx + 1);
            safeHeaders['authorization'] = scheme + ' ' + (token.length > 12 ? token.slice(0, 8) + '****' + token.slice(-4) : '****');
          } else {
            safeHeaders['authorization'] = '****';
          }
        }
        // ccv-internal self-report headers (x-ccv-project-dir / x-ccv-instance) are routing
        // metadata, not request content — drop them from the logged/forwarded `safeHeaders`
        // copy so they never land in the on-disk journal or reach the frontend wire (they are
        // extracted onto `_resumeProject`/`_ccvInstance` separately). Case-insensitive.
        for (const k of Object.keys(safeHeaders)) {
          const lk = k.toLowerCase();
          if (lk === 'x-ccv-project-dir' || lk === 'x-ccv-instance') delete safeHeaders[k];
        }

        requestEntry = {
          timestamp,
          project: (() => { try { return basename(process.cwd()); } catch { return 'unknown'; } })(),
          // /resume global sessions: a child claude spawned for resume carries
          // `x-ccv-project-dir` = its own cwd, so its traffic is logged under THAT
          // project rather than this ccv process's cwd. Set ONLY the dedicated
          // `_resumeProject` override (the writer prefers it over the bound
          // project); `entry.project` keeps its original process-cwd meaning for
          // every other consumer. projectKeyForCwd takes only the basename and
          // sanitizes it, so the header cannot path-traverse.
          ...(() => {
            const dir = findHeader(headers, 'x-ccv-project-dir');
            const proj = (typeof dir === 'string' && dir) ? projectKeyForCwd(dir) : '';
            if (!proj) return {};
            // Same-name session isolation (2026-10-07): also surface the RAW full cwd
            // (`dir`, the findHeader output — NOT the projectKeyForCwd basename above)
            // as `_resumeProjectCwd`, so the writer can stamp `meta.cwd` on the session
            // dir. The read-side fallback then tightens by full-path cwd, telling two
            // cross-dir same-basename projects apart (basename routing cannot). Using the
            // basename here would never equal the read side's full-path targetCwd.
            return { _resumeProject: proj, _resumeProjectCwd: dir };
          })(),
          // Multi-instance (2026-10-06): the spawned claude also self-reports its PTY
          // instanceKey via `x-ccv-instance` (spawnClaude injects it). Surface it as
          // `_ccvInstance` so the writer can pin the resolved sessionId to THIS exact process
          // — basename routing cannot tell two same-cwd instances apart. Validated to the
          // minted `ccv-<hex>` shape before use (it becomes a Map key downstream).
          ...(() => {
            const inst = findHeader(headers, 'x-ccv-instance');
            const key = (typeof inst === 'string' && /^ccv-[0-9a-f]+$/.test(inst)) ? inst : '';
            return key ? { _ccvInstance: key } : {};
          })(),
          url: urlStr,
          method: options?.method || 'GET',
          headers: safeHeaders,
          body: body,
          response: null,
          duration: 0,
          isStream: body?.stream === true,
          isHeartbeat: /\/api\/eval\/sdk-/.test(urlStr),
          isCountTokens: /\/messages\/count_tokens/.test(urlStr),
          mainAgent: isMainAgentRequest(body) || _imWorkerMain,
          ...(_isTeammate && { teammate: _teammateName, teamName: _teamName })
        };
      }
    } catch { }

    if (requestEntry?.mainAgent) {
      // 仅 mainAgent 请求时缓存模型名，避免 SubAgent 覆盖
      if (requestEntry.body?.model && typeof requestEntry.body.model === 'string') {
        _cachedModel = requestEntry.body.model;
        // 捕获 haiku 模型名供翻译接口使用
        if (/haiku/i.test(requestEntry.body.model)) {
          _cachedHaikuModel = requestEntry.body.model;
        }
      }
    }

    // 生成唯一请求 ID，用于关联在途请求和完成请求
    const requestId = `${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
    let _v2Handle = null;
    if (requestEntry) requestEntry.requestId = requestId;

    // 流式请求状态追踪（仅对 Claude API 流式请求）
    // Per-workspace: the bucket belongs to the request's producer scope ('' =
    // bound). The KEY is captured once here — NOT re-derived at the stream tail:
    // `_projectName` can be rebound mid-flight (workspace launch/stop), and a
    // recomputed key would reset a DIFFERENT bucket while the activation bucket
    // stays `active` forever (the stuck-spinner regression).
    const streamingScopeKey = requestEntry?.isStream ? scopeKeyForEntry(requestEntry) : null;
    const streamingBucket = streamingScopeKey !== null ? streamingStateFor(streamingScopeKey) : null;
    if (streamingBucket) {
      streamingBucket.active = true;
      streamingBucket.requestId = requestId;
      streamingBucket.startTime = Date.now();
      streamingBucket.model = requestEntry.body?.model || '';
      streamingBucket.bytesReceived = 0;
      streamingBucket.chunksReceived = 0;
    }
    const _resetStreamingBucket = () => { if (streamingScopeKey !== null) resetStreamingStateFor(streamingScopeKey); };

    // Proxy profile request rewriting —— 按角色（main/subagent/teammate）解析有效 profile。
    // 经 classifyProxyRole 正向分类（teammate 进程恒 teammate；utility 跟随主角色；
    // subagent 只认 cc_is_subagent=true 阳性标记；同进程 team 成员认 system 团队标记）。
    // 休眠：main=Default 且官方端点时 sub/teammate 分配不生效（存储保留），判定在请求时做
    // （_defaultConfig 首请求才捕获）。
    // 短路：无 main profile 且无任何角色分配时，角色不影响结果（_effProfile 恒 null），
    // 跳过分类的 system 文本提取开销 —— 未配置用户零成本。
    // 但 live system 已启用时必须分类（review 第二轮 P0-1）：短路硬编码 'main' 会让同进程
    // native teammate（含团队标记）/ subagent（含 cc_is_subagent 标记）以 'main' 穿过 live
    // 门被强注入主 persona —— 恰是分类要保护的标记被覆盖。与 proxy.js:142 的分流同构：
    // 仅当「确实无需分类」（无 profile + 无角色分配 + live 未启用）才短路。
    let _fetchUrl = url;
    let _fetchOpts = options;
    // Per-session override: the spawned claude self-reports its instanceKey via
    // x-ccv-instance (validated into requestEntry._ccvInstance upstream). When this
    // request belongs to a bound session, its proxy choice overrides the global one.
    const _ccvInstance = requestEntry?._ccvInstance;
    const _reqMain = _mainProfileForInstance(_ccvInstance);
    const _skipClassify = !_reqMain && _roleIds.subagent === 'follow' && _roleIds.teammate === 'follow'
      && !liveSystemPromptEnabled() && !hasExplicitRoleAssignments(_ccvInstance);
    // 最高优先级硬判据（review 第二轮二次验证 P1-1 残余，与 contentFilter.js:158 同构）：
    // 请求头 x-claude-code-agent-id 是 SDK 命名队友（name@…）/ 匿名子代理（hex）的判别信号，
    // 不依赖 system 文本 —— body 正则（TEAMMATE_SYSTEM_RE / cc_is_subagent）对「SDK 身份行 +
    // 无 billing 标记」的形态失效，会把这类请求误判 'main' 而注入主 persona。named→teammate、
    // anon→subagent，覆盖 body 分类。O(1) header 查键，但在短路口（live 未启用+无配置）
    // 无需角色时不做 —— 保持未配置用户零成本语义。
    let _proxyRole;
    if (_skipClassify) {
      _proxyRole = 'main';
    } else {
      const _agent = parseAgentId(findHeader(requestEntry?.headers, 'x-claude-code-agent-id'));
      _proxyRole = _agent
        ? (_agent.named ? 'teammate' : 'subagent')
        : classifyProxyRole(requestEntry?.body, {
          isTeammate: _isTeammate,
          isCountTokens: !!requestEntry?.isCountTokens,
          isHeartbeat: !!requestEntry?.isHeartbeat,
        });
    }
    const _effProfile = _effectiveRoleProfile(_proxyRole, _ccvInstance);
    // 生效模型解析提到块外：live system 改写（步骤 3.5）需要在无 baseURL 的纯模型
    // profile 下也能拿到目标模型；_targetModel 为 null 时回落到请求自身的 model。
    const _rb0 = requestEntry?.body;
    const _oldModel0 = (_rb0 && typeof _rb0 === 'object' && typeof _rb0.model === 'string') ? _rb0.model : undefined;
    const _targetModel0 = (_effProfile && _oldModel0) ? resolveProfileModel(_oldModel0, _effProfile) : null;
    if (_effProfile && _effProfile.baseURL && requestEntry) {
      try {
        // 1. URL 重写: 用 baseURL 替换 origin，智能处理路径重叠
        //    baseURL="https://proxy.com/v1" + pathname="/v1/messages" → "https://proxy.com/v1/messages"（去重 /v1）
        //    baseURL="https://proxy.com"    + pathname="/v1/messages" → "https://proxy.com/v1/messages"（无重叠）
        if (typeof _fetchUrl === 'string') {
          const _origUrl = new URL(_fetchUrl);
          const _baseUrl = new URL(_effProfile.baseURL);
          const _basePath = _baseUrl.pathname.replace(/\/+$/, '');
          const _origPath = _origUrl.pathname;
          // 如果原始路径以 baseURL 的路径开头（如都有 /v1/），去掉重叠部分
          // 使用 _basePath + '/' 避免 /api 误匹配 /api-v2
          const _finalPath = (!_basePath || _origPath === _basePath || _origPath.startsWith(_basePath + '/')) ? _origPath : _basePath + _origPath;
          _fetchUrl = _baseUrl.origin + _finalPath + _origUrl.search;
        }
        // 2. Auth 替换 —— 兼容 lowercase / TitleCase，且 x-api-key / Authorization 同时替换以覆盖两种鉴权形式
        if (_effProfile.apiKey && _fetchOpts?.headers) {
          const h = _fetchOpts.headers;
          if (typeof h === 'object' && !(h instanceof Headers)) {
            const { headers: newHeaders, matchedAuthKey, matchedXApiKey } =
              _replaceProxyAuthHeaders(h, _effProfile.apiKey);
            _fetchOpts = { ..._fetchOpts, headers: newHeaders };

            // 诊断日志：让 stderr 能看到替换是否真的发生
            // 只输出"是否命中/是否写入"布尔，绝不输出任何 apiKey 明文或片段
            // （日志聚合/审计规则会把尾 N 字符一并标记为敏感泄漏）
            if (process.env.CCV_DEBUG_HOTSWITCH) {
              console.error('[ccv hotswitch]', {
                profile: _effProfile.name,
                role: _proxyRole,
                url: _fetchUrl,
                matchedAuth: matchedAuthKey || '(none)',
                matchedXApiKey: matchedXApiKey || '(none)',
                authSet: !!(matchedAuthKey && newHeaders[matchedAuthKey]),
                xApiKeySet: !!(newHeaders[matchedXApiKey] || newHeaders['x-api-key']),
              });
            }
          }
        }
        // 3. Model 替换 —— 按 body.model 家族名解析目标（opus/sonnet/haiku 各自字段，
        //    fable/mythos/未识别 → ANTHROPIC_MODEL；旧数据回退 activeModel 整体替换）。
        //    避免对整条 wire body（-c 重启后全量 checkpoint 可达数十 MB）二次 JSON.parse +
        //    全量 re-stringify：用 requestEntry.body 读旧值（函数级作用域；行 606 的 body 是
        //    if 块级变量，此处已越界——历史 BUG），对原始字符串做有界定向替换（唯一非歧义匹配
        //    才生效）；定位失败回退旧 parse 路径。注意只读 .model：delta 路径只改 .messages，
        //    不能整体复用 requestEntry.body 重建 wire。
        const _rb = requestEntry.body;
        const _oldModel = (_rb && typeof _rb === 'object' && typeof _rb.model === 'string') ? _rb.model : undefined;
        const _targetModel = _oldModel ? resolveProfileModel(_oldModel, _effProfile) : null;
        if (_targetModel && _fetchOpts?.body) {
          const _replaced = (typeof _fetchOpts.body === 'string')
            ? replaceTopLevelModel(_fetchOpts.body, _oldModel, _targetModel)
            : null;
          if (_replaced !== null) {
            _fetchOpts = { ..._fetchOpts, body: _replaced };
          } else {
            try {
              const _b = JSON.parse(_fetchOpts.body);
              if (_b.model) {
                _b.model = _targetModel;
                _fetchOpts = { ..._fetchOpts, body: JSON.stringify(_b) };
              }
            } catch { }
          }
        }
        // 4. Effort 注入 —— 强制 output_config.effort（对应 CLAUDE_CODE_EFFORT_LEVEL）。
        //    在 model 替换之后执行，操作 _fetchOpts.body 的最新形态；仅当 profile 显式设置了
        //    合法 effort 才注入。排除 count_tokens / heartbeat：这些端点可能拒绝未知字段（400），
        //    且 output_config 对它们无意义。hasOutputConfig 优先用 requestEntry.body（函数级作用域，
        //    行 606 的 body 在此已越界）判定；解析失败退化为截断字符串时，回退到对 wire 串扫描
        //    "output_config"（避免误走前插路径产生重复键 → JSON "后者胜" 把注入的 effort 丢掉）。
        if (_effProfile.effort && typeof _fetchOpts?.body === 'string' &&
            !requestEntry.isCountTokens && !requestEntry.isHeartbeat) {
          const _hasOutputConfig = (_rb && typeof _rb === 'object')
            ? (!!_rb.output_config && typeof _rb.output_config === 'object')
            : _fetchOpts.body.includes('"output_config"');
          const _injected = injectOutputConfigEffort(_fetchOpts.body, _effProfile.effort, _hasOutputConfig);
          if (_injected !== null) _fetchOpts = { ..._fetchOpts, body: _injected };
        }
        // 记录 proxy 信息到日志条目（proxyRole 仅在发生改写时打标，与该条目的 proxy 信息绑定）
        requestEntry.proxyProfile = _effProfile.name;
        requestEntry.proxyUrl = _fetchUrl;
        requestEntry.proxyRole = _proxyRole;
      } catch { }
    }

    // 3.5. Live system 改写 —— system 文本随主模型热切换 + (sessionId, model) 静态化。
    //    独立于上面的 baseURL 块（纯模型 profile 无 baseURL 也要生效）。门：
    //    liveSystemPromptEnabled（启动期 ccv 确实注入且未 suppressed/env 关闭）+
    //    role=main（teammate/subagent 跳过，保护角色分类标记）+ 非 count_tokens/heartbeat
    //    （utility 端点绝不能发明/改写 system，会污染 token 计数）。
    //    门判据用 _proxyRole（classifyProxyRole），不再用 requestEntry.mainAgent
    //    （isMainAgentRequest）：后者要求 system 含 "You are Claude Code" 官方文案，
    //    而 override 主场景（--system-prompt-file 整段替换）的 base 是自定义 persona，
    //    会被该判据误排 → live 特性在 override 主场景整体失效。_proxyRole 对 override
    //    persona 正确返回 'main'。isMainAgentRequest 仍用于日志/v2 分类。
    //    判据收窄说明（review 第二轮）：旧门 isMainAgentRequest 是「system 文案子串 + tools
    //    启发式」两重判据，新门 classifyProxyRole 仅「teammate/subagent 标记正则」一重 ——
    //    对「无标记 teammate / 无 billing 标记 subagent」由「不改写」变为「改写」，判据
    //    由两重降为一重。配套：tools 结构门（与 proxy-retry.js 对齐，挡 title-gen 等
    //    tools=[] 的旁路调用）+ P0-1 短路口分类修复，把主要受害面收回。
    //    继承性风险（残余）：同进程同 persona teammate 若不含 TEAMMATE_SYSTEM_RE 标记仍判
    //    'main'（见 interceptor-core.js classifyProxyRole 注释），依赖该正则分类。
    //    tools 门阈值用「非空」(>=1) 与 proxy 完全一致 —— 不设数量下限：真实语料 1~5 工具
    //    的合法主会话/子代理变体存在（web_search 单工具、Bash+Read+WebFetch+WebSearch 4 工具），
    //    它们靠 cc_is_subagent 标记被 classifyProxyRole 正确排除，不能靠工具数误判。
    //    启动模型条目 seed 自启动期注入字节（零渲染）；切到其它模型时按当前选中模型
    //    同步选择 + 渲染 —— ${...} 变量复用启动期按 launchInfo 发布的变量快照（git/os/env
    //    与启动文本一致），仅 time/model 实时，热切换首请求即生效。
    //    自带 try/catch + reportSwallowed：外层 baseURL 块的裸 catch 覆盖不到这里。
    try {
      const _hookTools = requestEntry?.body?.tools;
      if (requestEntry && _proxyRole === 'main' &&
          !requestEntry.isCountTokens && !requestEntry.isHeartbeat &&
          Array.isArray(_hookTools) && _hookTools.length > 0 &&
          liveSystemPromptEnabled()) {
        const _targetModel = _targetModel0 || _oldModel0;
        const _projectKey = _projectName; // 每请求快照一次：工作区切换中途不串写
        const _sid = parseUserId(requestEntry.body?.metadata?.user_id)?.sessionId ?? null;
        if (_targetModel && _projectKey && _sid) {
          const _li = getLaunchSystemPromptInfo();
          let _liveEntry = getLiveEntry(_projectKey, _sid, _targetModel);
          // 启动模型 seed：
          //  - pinned（resume -c/-r）：无条件 seed 自 pin 字节（不比较模型 id）——resume 的
          //    启动模型就是 pin 的模型，seed 自 pin 字节即「pin 不被强行覆盖」（防模板漂移
          //    重选破坏被恢复上下文的 KV-cache）。
          //  - fresh：仅当本次启动确实注入了内容且模型匹配时 seed（不重新渲染，保住 Bind A）。
          // 启动没注入（强行覆盖要补的场景）则 fallthrough 到下面的同步选择 + 渲染。
          // 模型 id 判据：剥 [1m] 后缀后比较（resolveProfileModel 同款，Claude Code 1M
          // context 标记不应影响匹配）。resolvedModelId 为 null（启动无模型信号）时不 seed
          // —— 无法确认请求模型即启动模型，保守走同步选择（避免把启动字节错配给切换后的
          // 不同家族模型）。该场景下同步选择用启动期变量快照渲染（${git.*} 等与启动一致）。
          const _strip1m = (s) => (typeof s === 'string' ? s.replace(/\[1m\]/gi, '').trim() : '');
          const _modelMatch = _li && (
            _li.pinned === true ||
            (_li.resolvedModelId != null && _strip1m(_targetModel) === _strip1m(_li.resolvedModelId))
          );
          const _seedable = _li && _li.entries.length > 0 && _modelMatch;
          if (!_liveEntry && _seedable) {
            const seeded = { override: null, append: null };
            for (const e of _li.entries) {
              if (e.flag === '--system-prompt-file') seeded.override = e.content;
              else if (e.flag === '--append-system-prompt-file') seeded.append = e.content;
            }
            if (seeded.override || seeded.append) {
              putLiveEntry(_projectKey, _sid, _targetModel, seeded);
              _liveEntry = seeded;
            }
          }
          // 强行覆盖：缓存未就绪（含「启动未注入」与「切换到非启动模型」两种）→ 同步按
          // 当前选中模型选择 + 渲染。渲染已无现场子进程：${...} 变量取自启动期按
          // launchInfo 发布的变量快照（git/os/env 与启动文本一致），仅 time/model 实时 ——
          // 故热切换**首请求即生效**。旧实现的 setImmediate 异步旁路让首请求沿用上一个
          // 模型的人格（人格错配），已拆除。选择本身是小文件同步读（模型条目 + sentinel），
          // 固化后不再重复。
          // pinned 双保险：F2 resume（pinned 且 entries 为空）语义是「绝不改动既有上下文
          // 的 system」——launch-config 已对 F2 关 allowLive，这里再挡一层（防御陈旧 launchInfo）。
          if (!_liveEntry && _li && _li.workspaceDir && !(_li.pinned === true && _li.entries.length === 0)) {
            try {
              const _selected = selectEntriesForModel(_targetModel, {
                workspaceDir: _li.workspaceDir,
                globalModelDir: join(LOG_DIR, MODEL_PROMPT_DIR),
              });
              if (_selected) {
                // putLiveEntry 落盘失败（如超 256KB 上限/磁盘不可写）不影响当次改写：
                // wire 仍用选中文本，只是下次请求重选一遍（与 seed 分支同一取舍）。
                putLiveEntry(_projectKey, _sid, _targetModel, _selected);
                _liveEntry = _selected;
              }
              // 无匹配条目 → _selected 为 null，当次请求不改写（selectEntriesForModel total）
            } catch (err) { reportSwallowed('interceptor.live-system-select', err); }
          }
          if (_liveEntry && requestEntry.body && _fetchOpts?.body) {
            const _known = knownInjectedTexts(_projectKey, _sid);
            const _hadSystem = 'system' in requestEntry.body;
            // 强行覆盖：body 无 system（启动未注入）时用空字符串合成目标形态
            const _newSystem = applyLiveSystem(_hadSystem ? requestEntry.body.system : '', _liveEntry, _known);
            if (_newSystem !== null) {
              const _sysJson = JSON.stringify(_newSystem);
              const _rawBody = typeof _fetchOpts.body === 'string'
                ? _fetchOpts.body
                : (Buffer.isBuffer(_fetchOpts.body) ? _fetchOpts.body.toString('utf-8') : null);
              if (_rawBody !== null) {
                // body 原本无 system → 允许前插（仅 main 非 utility 请求会走到这里）
                let _rewritten = replaceTopLevelSystem(_rawBody, _sysJson, { allowPrepend: !_hadSystem });
                if (_rewritten === null) {
                  try {
                    const _b = JSON.parse(_rawBody);
                    _b.system = _newSystem;
                    _rewritten = JSON.stringify(_b);
                  } catch { _rewritten = null; }
                }
                if (_rewritten !== null) {
                  // 保持 body 类型：进 Buffer 出 Buffer，进 string 出 string
                  _fetchOpts = { ..._fetchOpts, body: Buffer.isBuffer(_fetchOpts.body) ? Buffer.from(_rewritten, 'utf-8') : _rewritten };
                  requestEntry.body = { ...requestEntry.body, system: _newSystem };
                }
              }
            }
          }
        }
      }
    } catch (err) { reportSwallowed('interceptor.live-system', err); }

    if (requestEntry) {
      // v2 req-phase ingest: journal seq is allocated inside, still in the
      // fetch hook's synchronous segment (the proxy rewrite above is fully
      // synchronous) — initiation order can never diverge from arrival order
      // (§3.7 guard). Running AFTER the rewrite lets the journal req line
      // capture proxyProfile/proxyUrl (they are assigned inside the rewrite;
      // ingesting earlier silently dropped them — 1.8 review finding). The
      // entry carries the pristine wire messages (the delta mutation retired
      // with v1 write). Internally caught; the outer catch is belt-and-braces
      // for a broken guard, same as _writeCompletedEntry — an escaping throw
      // is a dropped entry and must be reported, never silent. The journal req
      // line replaces the v1 in-flight placeholder pre-write.
      try { _v2Handle = _v2Writer.ingestRequest(requestEntry, null); }
      catch (err) { reportSwallowed('interceptor.ingest-request', err); }
    }

    // Strip the ccv-internal project self-report header right before forwarding
    // upstream — AFTER requestEntry already read `_resumeProject` from it. Strip
    // case-insensitively (the claude client applies it via ANTHROPIC_CUSTOM_HEADERS,
    // so casing is not under ccv's control). `_fetchOpts` starts as the same object
    // as `options` and is only shallow-copied on rewrite, so scrub BOTH.
    // `x-ccv-instance` (the multi-instance self-report) is stripped the same way —
    // it must never reach Anthropic.
    const CCV_INTERNAL_HEADERS = ['x-ccv-project-dir', 'x-ccv-instance'];
    const scrubHeaderBag = (hdrs) => {
      if (!hdrs) return;
      if (hdrs instanceof Headers) {
        for (const name of CCV_INTERNAL_HEADERS) { if (hdrs.has(name)) hdrs.delete(name); }
      } else if (typeof hdrs === 'object') {
        for (const k of Object.keys(hdrs)) {
          if (CCV_INTERNAL_HEADERS.includes(k.toLowerCase())) delete hdrs[k];
        }
      }
    };
    for (const optsBag of [options, _fetchOpts]) {
      scrubHeaderBag(optsBag && optsBag.headers);
    }
    // Request-object form: `fetch(new Request(...))` carries headers on the Request itself
    // (options may be undefined), so scrub those too or the internal header reaches upstream.
    if (typeof Request !== 'undefined' && _fetchUrl instanceof Request) scrubHeaderBag(_fetchUrl.headers);
    if (typeof Request !== 'undefined' && url instanceof Request && url !== _fetchUrl) scrubHeaderBag(url.headers);

    let response;
    try {
      response = await _originalFetch.call(this, _fetchUrl, _fetchOpts);
    } catch (err) {
      if (streamingBucket) _resetStreamingBucket();
      // The request will never produce a completion — release its v2 in-flight
      // count so the session isn't permanently blocked from shard rotation.
      if (_v2Handle) { try { _v2Writer.releaseHandle(_v2Handle); } catch { /* best-effort */ } _v2Handle = null; }
      throw err;
    }

    if (requestEntry) {
      const duration = Date.now() - startTime;
      requestEntry.duration = duration;

      // 对于流式响应，拦截并捕获内容
      if (requestEntry.isStream) {
        try {
          requestEntry.response = {
            status: response.status,
            statusText: response.statusText,
            headers: Object.fromEntries(response.headers.entries()),
            body: { events: [] }
          };

          const originalBody = response.body;
          const reader = originalBody.getReader();
          const decoder = new TextDecoder();
          // 延迟物化：避免 V8 ConsString 多次 O(n) 拷贝
          let streamedChunks = [];
          let streamedContentLen = 0;

          // 实时流式：仅对 mainAgent 且 server live-port 已注入时启用
          // (gated off for the IM worker: now that its turns are mainAgent:true it would
          //  otherwise POST live chunks to its own /api/stream-chunk with no clients attached)
          let liveStreamEnabled = !!_livePort && requestEntry.mainAgent && !_isTeammate && !IM_WORKER_PLATFORM;
          const liveAssembler = liveStreamEnabled ? createStreamAssembler() : null;
          let livePendingBuffer = '';
          let liveChunkSeq = 0;
          let liveLastFlushMs = 0;
          let liveLastFlushBytes = 0;
          let liveFlushInFlight = false;
          let liveHasPendingSnapshot = false;
          let liveFlushTimer = null;

          // 非阻塞 flush：合并待发快照（latest-wins），单 in-flight。
          // payload 只包含 server 实际消费的 4 字段（timestamp/url/content/model）+ _chunkSeq，
          // 避免克隆完整 requestEntry（含 headers/messages/tools，每次 O(N) 序列化导致 O(N²) 累计）。
          const liveFlush = () => {
            if (!liveStreamEnabled || !liveAssembler || !liveAssembler.hasMessage()) return;
            if (liveFlushInFlight) {
              liveHasPendingSnapshot = true;
              return;
            }
            liveFlushInFlight = true;
            liveHasPendingSnapshot = false;
            const snap = liveAssembler.snapshot();
            const chunkEntry = {
              timestamp: requestEntry.timestamp,
              url: requestEntry.url,
              response: { body: snap },
              body: { model: requestEntry.body?.model },
              // B3 (multi-session view-attach): tag the live overlay stream with the
              // session uuid so an attached client can show only ITS sid's typewriter
              // and drop the other session's. Additive — older clients ignore it.
              sessionId: parseUserId(requestEntry.body?.metadata?.user_id)?.sessionId ?? null,
              // Per-workspace (2026-10): the typewriter's producer scope — without
              // it ask-perm's project filter fell back to the BOUND project (dead
              // filter) and a parallel workspace's stream painted on the bound view.
              ..._scopeStampForChunk(requestEntry),
            };
            sendStreamChunk(chunkEntry, ++liveChunkSeq, (ok) => {
              // 413 → 禁用当次流式，后续全由最终 v2 completion 交付
              if (!ok) liveStreamEnabled = false;
            });
            // 短延迟后清标志，允许下一次发送；若中途有新快照等待，立即再发
            if (liveFlushTimer) clearTimeout(liveFlushTimer);
            liveFlushTimer = setTimeout(() => {
              liveFlushTimer = null;
              liveFlushInFlight = false;
              if (liveHasPendingSnapshot && liveStreamEnabled) liveFlush();
            }, 50);
          };

          // 首次：立即 POST 当前 inProgress 骨架（无 body），保证前端先看到占位条目。
          // 传 onDone 回调熔断：若 skeleton 就触发 413（极少见但可能，例如 requestEntry 本身异常大），
          // 立即禁用当次 live-stream，后续仅走最终 entry 落盘路径。
          if (liveStreamEnabled) {
            sendStreamChunk({
              timestamp: requestEntry.timestamp,
              url: requestEntry.url,
              response: { body: null },
              body: { model: requestEntry.body?.model },
              // B3: same sessionId tag on the skeleton (seq 0) so the overlay filter
              // keys on (timestamp, sessionId) from the very first frame.
              sessionId: parseUserId(requestEntry.body?.metadata?.user_id)?.sessionId ?? null,
              ..._scopeStampForChunk(requestEntry),
            }, 0, (ok) => { if (!ok) liveStreamEnabled = false; });
          }

          const stream = new ReadableStream({
            async start(controller) {
              try {
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) {
                    // flush decoder 残留字节
                    {
                      const tail = decoder.decode();
                      if (tail) { streamedChunks.push(tail); streamedContentLen += tail.length; }
                    }
                    // 流结束，组装完整的消息对象。
                    // 此处一次性 join — 流式累积期间唯一的物化点（错误路径除外）。
                    const fullContent = streamedChunks.join('');
                    try {
                      // HTTP SSE 规范是 \r\n\r\n 分块，POSIX 上常被 normalize 成 \n\n
                      // 但 Windows 直接收到的就是 CRLF，硬切 '\n\n' 在 Win 上整块响应当一个事件解析失败。
                      const events = fullContent.split(/\r?\n\r?\n/)
                        .filter(block => block.trim())
                        .map(block => {
                          // SSE 块可能包含多行: event: xxx\ndata: {...}
                          const lines = block.split(/\r?\n/);
                          const dataLine = lines.find(l => l.startsWith('data:'));
                          if (dataLine) {
                            // 处理 "data:" 或 "data: " 两种格式
                            const jsonStr = dataLine.startsWith('data: ')
                              ? dataLine.substring(6)
                              : dataLine.substring(5);
                            try {
                              return JSON.parse(jsonStr);
                            } catch {
                              return jsonStr;
                            }
                          }
                          return null;
                        })
                        .filter(Boolean);

                      // 组装完整的 message 对象（GLM 使用标准格式，但 data: 后无空格）
                      const assembledMessage = assembleStreamMessage(events);

                      // 直接使用组装后的 message 对象作为 response.body
                      // 如果组装失败（例如非标准 SSE），则使用原始流内容
                      requestEntry.response.body = assembledMessage || fullContent;
                      // Must run before the post-write `response = null` release.
                      collectAgentSpawns(requestEntry);


                      // 移除在途请求标记，保持原始报文（seam 内先做 v2 completion ingest）
                      _writeCompletedEntry(requestEntry, _v2Handle);
                      // Release memory: clear large objects after disk write
                      streamedChunks = [];
                      streamedContentLen = 0;
                      requestEntry.response = null;
                      _resetStreamingBucket();
                    } catch (err) {
                      requestEntry.response.body = fullContent.slice(0, 1000);
                      _writeCompletedEntry(requestEntry, _v2Handle);
                      streamedChunks = [];
                      streamedContentLen = 0;
                      requestEntry.response = null;
                      _resetStreamingBucket();
                    }
                    controller.close();
                    break;
                  }
                  streamingBucket.bytesReceived += value.byteLength;
                  streamingBucket.chunksReceived++;
                  const chunk = decoder.decode(value, { stream: true });
                  streamedChunks.push(chunk);
                  streamedContentLen += chunk.length;
                  controller.enqueue(value);

                  // Live streaming: incrementally parse complete SSE events. Only entered when the frontend live-stream (liveAssembler) is enabled.
                  if (liveAssembler && liveStreamEnabled) {
                    livePendingBuffer += chunk;
                    let sawBlockStop = false;
                    let idx;
                    while ((idx = livePendingBuffer.indexOf('\n\n')) !== -1) {
                      const eventBlock = livePendingBuffer.slice(0, idx);
                      livePendingBuffer = livePendingBuffer.slice(idx + 2);
                      if (!eventBlock.trim()) continue;
                      const lines = eventBlock.split('\n');
                      const dataLine = lines.find(l => l.startsWith('data:'));
                      if (!dataLine) continue;
                      const jsonStr = dataLine.startsWith('data: ')
                        ? dataLine.substring(6)
                        : dataLine.substring(5);
                      try {
                        const ev = JSON.parse(jsonStr);
                        if (liveAssembler && liveStreamEnabled) {
                          liveAssembler.feed(ev);
                          if (ev.type === 'content_block_stop') sawBlockStop = true;
                        }
                      } catch {}
                    }
                    if (liveAssembler && liveStreamEnabled) {
                      const now = Date.now();
                      const overdue = (now - liveLastFlushMs) >= 100;
                      const bigChunk = (streamedContentLen - liveLastFlushBytes) > 16384;
                      if (sawBlockStop || overdue || bigChunk) {
                        liveLastFlushMs = now;
                        liveLastFlushBytes = streamedContentLen;
                        liveFlush();
                      }
                    }
                  }
                }
              } catch (err) {
                _resetStreamingBucket();
                // The stream died before producing a completion — release the
                // v2 in-flight count so shard rotation isn't permanently blocked.
                if (_v2Handle) { try { _v2Writer.releaseHandle(_v2Handle); } catch { /* best-effort */ } _v2Handle = null; }
                controller.error(err);
              }
            }
          });

          // 返回带有代理流的新响应
          return new Response(stream, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers
          });
        } catch (err) {
          requestEntry.response = {
            status: response.status,
            statusText: response.statusText,
            headers: Object.fromEntries(response.headers.entries()),
            body: '[Streaming Response - Capture failed]'
          };
          _writeCompletedEntry(requestEntry, _v2Handle);
          _resetStreamingBucket();
        }
      } else {
        // 对于非流式响应，可以安全读取body
        try {
          const clonedResponse = response.clone();
          const responseText = await clonedResponse.text();
          let responseData = null;

          try {
            responseData = JSON.parse(responseText);
          } catch {
            responseData = responseText.slice(0, 1000);
          }

          requestEntry.response = {
            status: response.status,
            statusText: response.statusText,
            headers: Object.fromEntries(response.headers.entries()),
            body: responseData
          };

          collectAgentSpawns(requestEntry);

          _writeCompletedEntry(requestEntry, _v2Handle);
        } catch (err) {
          _writeCompletedEntry(requestEntry, _v2Handle);
        }
      }
    }

    return response;
  };
}

// 自动执行拦截器设置
// proxy 模式下（ccv CLI 或 ccv run），外层 proxy.js 已显式调用 setupInterceptor()，
// 这里跳过自动执行，避免 Claude 进程中重复拦截 fetch
// Teammate 子进程即使继承了 CCV_PROXY_MODE 也需要启用拦截（它是独立 claude 进程，不走 proxy）
if (!_ccvSkip && (!process.env.CCV_PROXY_MODE || _isTeammate)) setupInterceptor();

// 等待日志文件初始化完成后启动 Web Viewer 服务
// 如果是 ccv --c 通过 proxy 模式启动的，外层已有 server，跳过
// Teammate 子进程也跳过，避免端口冲突（leader 已启动 viewer）
if (!_ccvSkip && !process.env.CCV_PROXY_MODE && !_isTeammate) {
  _initPromise.then(() => import('./server.js')).catch((err) => {
    console.error('[CC-Viewer] Failed to start viewer server:', err);
  });
}

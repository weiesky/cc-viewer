import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createConnection } from 'node:net';
import { randomBytes } from 'node:crypto';
import { readFileSync, existsSync, unwatchFile, statSync, renameSync, unlinkSync, realpathSync } from 'node:fs';
import { join, extname, resolve, sep } from 'node:path';
import { platform, networkInterfaces, tmpdir } from 'node:os';
import { execFile, exec, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { isPathContained } from './lib/file-api.js';
import { sseWrite, isWireV3Enabled } from './lib/wire-compress.js';
import { attachTerminalWsPing } from './lib/terminal-ws-ping.js';
import { setEntry as askStoreSetEntry, deleteEntry as askStoreDeleteEntry, pruneStale as askStorePruneStale, markAnswered as askStoreMarkAnswered, markCancelled as askStoreMarkCancelled, loadAskStore as askStoreLoad } from './lib/ask/ask-store.js';
import { ASK_TIMEOUT_MS, ASK_WAITER_REAP_INTERVAL_MS, ASK_WAITER_LIVENESS_MS } from './lib/ask/ask-constants.js';
import { reapDeadAskWaiters, sweepOrphanedDiskAsks } from './lib/ask/ask-reaper.js';
import { sdkApprovalCloseType } from './lib/sdk-adapter.js';
import { DIST_DIR, NODE_MODULES } from './_paths.js';
import { createDispatcher } from './routes/_dispatch.js';
import { projectMetaRoutes } from './routes/project-meta.js';
import { miscRoutes } from './routes/misc.js';
import { preferencesRoutes } from './routes/preferences.js';
import { projectPrefsRoutes } from './routes/project-prefs.js';
import { sessionPinRoutes } from './routes/session-pin.js';
import { scheduledTasksRoutes } from './routes/scheduled-tasks.js';
import { gitRoutes } from './routes/git.js';
import { pluginsRoutes } from './routes/plugins.js';
import { pluginServicesRoutes } from './routes/plugin-services.js';
import { logsRoutes } from './routes/logs.js';
import { voicePackRoutes } from './routes/voice-pack.js';
import { skillsRoutes } from './routes/skills.js';
import { ultraAgentsRoutes } from './routes/ultra-agents.js';
import { filesContentRoutes } from './routes/files-content.js';
import { workflowJournalRoutes } from './routes/workflow-journal.js';
import { filesFsRoutes } from './routes/files-fs.js';
import { targetFilesFsRoutes } from './routes/target-files-fs.js';
import { searchRoutes } from './routes/search.js';
import { workspacesRoutes } from './routes/workspaces.js';
import { expertRoutes } from './routes/expert.js';
import { eventsRoutes, serveEventStream, paramsFromParsedUrl } from './routes/events.js';
import { v2Routes } from './routes/v2.js';
import { askPermRoutes } from './routes/ask-perm.js';
import { teamRoutes } from './routes/team.js';
import { authRoutes } from './routes/auth.js';
import { dingtalkRoutes } from './routes/dingtalk.js';
import { imRoutes } from './routes/im.js';
import { resumeRoutes } from './routes/resume.js';
import { sdkContextRoutes } from './routes/sdk-context.js';
import { sdkMcpStatusRoutes } from './routes/sdk-mcp-status.js';
import { proxyStatsRoutes } from './routes/proxy-stats.js';
import { agentLoopTimingsRoutes } from './routes/agent-loop-timings.js';
import { remotePromptRoutes } from './routes/remote-prompt.js';
import { externalAssistantStreamRoutes } from './routes/external-assistant-stream.js';
import { resolveSessionRoutes } from './routes/resolve-session.js';
import { workspaceCreateRoutes } from './routes/workspace-create.js';
import { updateRoutes } from './routes/update.js';
import { UpdateJob } from './lib/update-job.js';
import { setProxyStatsListener, setSlowUpstreamListener } from './lib/proxy/proxy-stats.js';
import * as imCore from './lib/im/im-bridge-core.js';
import * as imProcMgr from './lib/im/im-process-manager.js';
import * as chatQueue from './lib/chat-queue.js';
import { createAutoCompaction } from './lib/auto-compaction.js';
import { createCompactInjectGuard } from './lib/compact-inject-guard.js';
import { reportSwallowed } from './lib/error-report.js';
import { takeInheritedAccessToken } from './lib/access-token.js';
import { cancelAutoApproveState } from './lib/auto-approve.js';
import { cancelAskAutoAnswerState, replayAskAutoAnswerFields } from './lib/ask-auto-answer.js';
import { initScheduledTaskScheduler, startScheduledTaskScheduler, stopScheduledTaskScheduler } from './lib/scheduled-task-scheduler.js';
import { executeScheduledTask } from './lib/scheduled-task-executor.js';
import './lib/adapters/dingtalk-adapter.js'; // side-effect: registers the DingTalk adapter
import './lib/adapters/feishu-adapter.js';   // side-effect: registers the Feishu adapter
import './lib/adapters/wecom-adapter.js';    // side-effect: registers the WeCom adapter
import './lib/adapters/discord-adapter.js';  // side-effect: registers the Discord adapter
import { loadConfig } from './lib/im/im-config.js';

// Windows：git.exe / cmd.exe 等 console-subsystem 子进程从无控制台的 worker node.exe 启动时
// 会各弹一个可见控制台窗口（diff/status 轮询路径高频闪现）。在 promisify 包装层统一默认
// windowsHide（POSIX 上为 no-op，调用方传入可覆盖）。deps.execFileAsync 注入下游路由同样受益。
const _execFileAsyncRaw = promisify(execFile);
const execFileAsync = (cmd, args, opts) => _execFileAsyncRaw(cmd, args, { windowsHide: true, ...opts });
const _execAsyncRaw = promisify(exec);
const execAsync = (cmd, opts) => _execAsyncRaw(cmd, { windowsHide: true, ...opts });

// execFile with stdin input support (for git check-ignore --stdin)
function execWithStdin(cmd, args, input, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const settle = (fn, val) => { if (!settled) { settled = true; fn(val); } };
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', (err) => settle(reject, err));
    child.on('close', code => {
      // git check-ignore exits 1 when no files are ignored — treat as success
      settle(resolve, stdout);
    });
    // A child that exits before consuming its stdin (git check-ignore outside a
    // repo, a killed-on-timeout child, a missing binary) closes the read end of
    // the stdin pipe; a subsequent write then throws `write EPIPE`. Without an
    // 'error' listener on child.stdin that EPIPE escapes as an uncaughtException
    // (the recurring server.test.js teardown flake) — swallow it into the
    // promise's settle path instead.
    child.stdin.on('error', () => settle(resolve, stdout));
    if (options?.timeout) {
      setTimeout(() => { try { child.kill(); } catch {} settle(reject, new Error('timeout')); }, options.timeout);
    }
    try {
      child.stdin.write(input);
      child.stdin.end();
    } catch {
      // Synchronous EPIPE/ERR_STREAM_DESTROYED when the child already exited.
      settle(resolve, stdout);
    }
  });
}
import { _initPromise, _projectName, _logDir, _v2Writer, streamingState, resetStreamingState, turnActive, setTurnActive, PROFILE_PATH, RETRY_CONFIG_PATH, _retryConfigState, setLivePort, markSessionStart, streamingStateFor, turnStateFor, activeStreamingScopes, activeTurnScopes, clearScopeState, clearScopeStateFor } from './interceptor.js';
import { V2LiveFeed } from './lib/v2/live-feed.js';
import { filterClientsByViewProject, filterClientsByScope, projectOfSessionDir, resolveActivityFeedKey } from './lib/v2/view-router.js';
import { BOUND_SCOPE, scopeKeyOf, parseScopeKey, normalizeProducerScope } from './lib/scope-router.js';
import { sanitizePathComponent, normalizeSessionCwd } from './lib/v2/layout.js';
import { maybeResumeConvert } from './lib/v2/convert-manager.js';
import { LOG_DIR, setLogDir, getClaudeConfigDir, isBrowserOpenSuppressed } from '../findcc.js';
import { loadRetryConfig } from './lib/proxy/proxy-retry.js';

// 代理重试配置：由 interceptor._retryConfigState 提供（live binding，watchFile 热刷新）。
// mode 默认 off（向后兼容，不重试）。env 是启动默认/兜底，retry-config.json 覆盖 env。
// 启动日志读一次首屏值；运行时 proxy.js 每请求读 interceptor._retryConfigState 取最新。
const _startupRetryConfig = _retryConfigState || loadRetryConfig();
if (_startupRetryConfig.mode !== 'off' && process.env.CCV_DEBUG) {
  console.error(`[CC Viewer] Proxy retry: mode=${_startupRetryConfig.mode}, maxRetries=${_startupRetryConfig.maxRetries}, interval=${_startupRetryConfig.retryIntervalMs}ms`);
}
import { t, getLang, setLang } from './i18n.js';
import { loadAuthConfig, loadAuthState, saveAuthConfig, clearProjectOverride, generatePassword, decideAuth, parseCookies, renderLoginPage, localeFromAcceptLanguage } from './lib/auth.js';
import { checkAndUpdate } from './lib/updater.js';
import { loadPlugins, runWaterfallHook, runParallelHook } from './lib/plugin-loader.js';
import * as pluginRuntime from './lib/plugin-runtime.js';
import { isSameOriginBrowserRequest } from './lib/same-origin.js';
import { CONTEXT_WINDOW_FILE, readModelContextSize } from './lib/context-watcher.js';
import { sendEventToClients } from './lib/log-watcher.js';
import { applyTaskEvent, resetTasks, resetAllTasks, getTaskSnapshot, shouldResetTasks } from './lib/task-state.js';
import { projectKeyForCwd } from './lib/system-prompt-snapshots.js';
import { createImLogWatcher } from './lib/im/im-log-watcher.js';
import { unwatchAllWorkflows } from './lib/workflow-watcher.js';
import { backupConfigs } from './lib/config-backup.js';
import { migrateCredentialsToVault } from './lib/credential-migrate.js';
import { validateBasePath, stripBasePath } from './lib/base-path.js';
import { resolveBaseConfig, externalUrlFromConfig, baseUrlAllowedHost } from './lib/base-url.js';
import { createHardenedCleanup } from './lib/term-signals.js';
import { createBackpressureGate } from './lib/ws-backpressure.js';
import { createFloodCoalescer, envIntAllowZero } from './lib/pty-flood-coalescer.js';
import { createResyncNudgeGate } from './lib/resync-nudge-gate.js';


// 动态获取 getPrefsFile()（LOG_DIR 可能在运行时被 setLogDir 修改）
function getPrefsFile() { return join(LOG_DIR, 'preferences.json'); }

// 启动时一次性读取 ~/.claude/settings.json（不 watch）
let claudeSettings = {};
// SSR theme 注入自检状态：模板缺 data-theme 时仅首次 warn（避免高 QPS 刷屏）
let _ssrThemeAttrWarned = false;
let _indexHtmlCache = null; // { html: string, mtime: number }
try {
  const settingsPath = join(getClaudeConfigDir(), 'settings.json');
  if (existsSync(settingsPath)) {
    claudeSettings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
  }
} catch { }
const isCliMode = process.env.CCV_CLI_MODE === '1';
const isSdkMode = process.env.CCV_SDK_MODE === '1';
const isWorkspaceMode = process.env.CCV_WORKSPACE_MODE === '1';
const _defaultProxyProfiles = { active: 'max', profiles: [{ id: 'max', name: 'Default' }] };
const _maskApiKey = (k) => k && typeof k === 'string' && k.length > 4 ? '****' + k.slice(-4) : k ? '****' : '';
const _maskProfiles = (data) => {
  if (!data?.profiles) return data;
  return { ...data, profiles: data.profiles.map(p => p.apiKey ? { ...p, apiKey: _maskApiKey(p.apiKey) } : p) };
};
const _isMasked = (k) => typeof k === 'string' && /^\*{4}.{0,4}$/.test(k);

// 获取 Claude 进程 PID（CLI 模式下从 pty-manager 获取）
let _getPtyPidFn = null;
function getClaudePid() {
  if (!isCliMode) return process.pid;
  if (_getPtyPidFn) return _getPtyPidFn();
  // lazy load 尚未完成，尝试同步获取（pty-manager 可能已被其他路径加载）
  return null;
}
if (isCliMode) {
  import('./pty-manager.js').then(m => {
    _getPtyPidFn = m.getPtyPid;
  }).catch(err => {
    console.error('[CC Viewer] Failed to load pty-manager for PID tracking:', err.message);
  });
}

// 统一的文件/目录忽略规则（仅隐藏系统和版本控制目录）
const IGNORED_PATTERNS = new Set([
  '.git', '.svn', '.hg', '.DS_Store',
  '.idea', '.vscode'
]);

// 多 git 仓库支持：解析 repo 参数为安全的 cwd 路径。
// Multi-project (2026-10): `baseDir` lets a viewed parallel project override
// the bound root (git READ routes pass resolveViewRoot's result); omitting it
// keeps the bound behavior byte-identical.
function resolveRepoCwd(repoParam, baseDir) {
  const projectDir = baseDir || process.env.CCV_PROJECT_DIR || process.cwd();
  if (!repoParam || repoParam === '.') return projectDir;
  if (repoParam.includes('/') || repoParam.includes('..') || repoParam.includes('\\')) return null;
  const candidate = join(projectDir, repoParam);
  try {
    if (!existsSync(candidate) || !statSync(candidate).isDirectory()) return null;
    if (!existsSync(join(candidate, '.git'))) return null;
    if (!isPathContained(candidate, projectDir)) return null;
  } catch { return null; }
  return candidate;
}

// 工作区模式：保存 Claude 额外参数，供 launch API 使用
let _workspaceClaudeArgs = [];
let _workspaceClaudePath = null;
let _workspaceIsNpmVersion = false;
let _workspaceLaunched = false; // 工作区是否已经启动了会话

// Ask hook bridge state (for PreToolUse AskUserQuestion hook)
// Map supports concurrent ask requests (sub-agents / teammates) so a stale unanswered
// ask never blocks the next one. Keyed by server-generated id.
const pendingAskHooks = new Map(); // Map<id, { questions, res, timer, createdAt }>
// 1000 远超任何合理并发场景；保留 LRU 仅作为防恶意/bug 撑爆内存的兜底，
// 不再用于"正常使用时的容量上限"——用户的 ask 不应该因为 50 个 cap 被强行 evict。
const ASK_HOOK_MAP_MAX = 1000;
// 单一来源的"无超时"实质上限——延伸至 24h 兼顾防 entry 泄漏；
// 任何引用此值的地方（HOOK_TIMEOUT / REPLAY_HOOK_TIMEOUT / 广播 timeoutMs）都从这里取。
// 实际常量定义在 server/lib/ask/ask-constants.js（hook 路径 + SDK 路径同源）。
const ASK_HOOK_TIMEOUT_MS = ASK_TIMEOUT_MS;

// 内存 Map 是权威源；ask-store 是镜像（best-effort）。崩溃时只丢"未落盘窗口"内的最新一次变更。
// 任何 pendingAskHooks.set(...) 后必须调 _persistAskEntry；.delete(...) 后必须调 _persistAskDelete。
function _persistAskEntry(id, entry) {
  if (!entry || !Array.isArray(entry.questions)) return;
  setImmediate(() => {
    askStoreSetEntry(id, { questions: entry.questions, createdAt: entry.createdAt }).catch(() => {});
  });
}
function _persistAskDelete(id) {
  setImmediate(() => {
    askStoreDeleteEntry(id).catch(() => {});
  });
}

// Phase 3: short-poll listener registry. Hangs GET /api/ask-hook/:id/result responses
// until either an answer/cancel arrives or wait ms elapses (then 204).
const shortPollListeners = new Map(); // id -> Set<{ res, tid, finished }>

// Waiter-liveness tracking for short-poll asks (see server/lib/ask/ask-reaper.js).
// Memory-only BY DESIGN: persisting it would bump the ask-store SCHEMA_VERSION;
// the reaper's boot-time orphan sweep covers restarts instead.
const askWaiterLastPoll = new Map(); // id -> ms of last POST create / GET result poll

function _notifyShortPollAnswer(id, answers) {
  const set = shortPollListeners.get(id);
  if (!set) return;
  for (const listener of set) {
    if (listener.finished) continue;
    listener.finished = true;
    clearTimeout(listener.tid);
    try {
      if (!listener.res.headersSent) {
        listener.res.writeHead(200, { 'Content-Type': 'application/json' });
        listener.res.end(JSON.stringify({ answers }));
      }
    } catch {}
  }
  shortPollListeners.delete(id);
}

function _notifyShortPollCancel(id, reason) {
  const set = shortPollListeners.get(id);
  if (!set) return;
  for (const listener of set) {
    if (listener.finished) continue;
    listener.finished = true;
    clearTimeout(listener.tid);
    try {
      if (!listener.res.headersSent) {
        listener.res.writeHead(200, { 'Content-Type': 'application/json' });
        listener.res.end(JSON.stringify({ cancelled: true, reason: reason || '' }));
      }
    } catch {}
  }
  shortPollListeners.delete(id);
}

// Permission hook bridge state (for PreToolUse permission approval)
// Map supports concurrent sub-agent/teammate requests (keyed by request id)
const pendingPermHooks = new Map(); // Map<id, { toolName, input, res, timer, createdAt }>
const PERM_HOOK_MAP_MAX = 50;

// Windows 保留设备名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）模块级常量——multipart 3 处 upload
// handler 都用此校验，避免内联 regex 复制粘贴漂移。
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

// Per-file mutex for /api/git-restore —— 防多 tab 并发 revert 同文件造成 git status + checkout
// 子命令序列被插队导致不可预测的工作树状态。Promise chain 串行化同 key 请求；finally 路径
// 主清理，setTimeout 兜底防 finally 异常吞 entry 累积内存。
const gitRestoreLocks = new Map(); // Map<absLockKey, Promise<void>>

// Notify the parent process (Electron main, when forked under tab-worker) about pending state changes.
// No-op outside Electron (process.send is undefined when run as a standalone Node server).
// Only ask-hook-* / sdk-ask-* are translated. Permission stays inline-only and does not
// drive global modal / flashFrame / Notification (per UX direction). Plan approvals — PTY and
// SDK — are parsed in the renderer and reported via window.tabBridge directly (SDK ExitPlanMode
// reuses the PTY plan card/modal channel), not through this server-side hook.
function _notifyParentPending(msg) {
  if (!process.send || !msg || typeof msg !== 'object' || !msg.type) return;
  let event = null;
  switch (msg.type) {
    case 'ask-hook-pending':
    case 'sdk-ask-pending':
      event = { type: 'pending-add', kind: 'ask', id: msg.id != null ? String(msg.id) : '__ask__', payload: { questions: msg.questions, projectName: _projectName || '' } };
      break;
    case 'ask-hook-timeout':
    case 'sdk-ask-timeout':
    case 'ask-hook-resolved':
    case 'sdk-ask-resolved':
    case 'ask-hook-cancelled':
      // 注：ask-cancel handler 统一发 ask-hook-cancelled（不论 SDK / Hook 路径）。
      event = { type: 'pending-remove', kind: 'ask', id: msg.id != null ? String(msg.id) : '__ask__' };
      break;
    default:
      return;
  }
  try { process.send(event); } catch {}
}

// Live stream chunk sequence tracking (per request key) — prevents out-of-order broadcasts
const _liveStreamLastSeq = new Map(); // Map<`${timestamp}|${url}`, lastSeq>


// Editor session state (for $EDITOR intercept)
const editorSessions = new Map(); // sessionId → { filePath, done, createdAt }
// Periodically clean up abandoned editor sessions (older than 1 hour)
const _editorCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, session] of editorSessions) {
    if (now - (session.createdAt || 0) > 3600000) editorSessions.delete(id);
  }
}, 60000);
_editorCleanupTimer.unref(); // Don't keep process alive for cleanup
let terminalWss = null; // WebSocketServer reference for broadcasting
// Test seam: inject a stubbed client set so broadcastWsMessage's instance-narrowing
// predicate is directly unit-testable (ws-instance-isolation.test.js).
export function setTerminalWssForTests(wss) { terminalWss = wss; }
let streamMux = null;   // /ws/mux dialogue-channel stream mux (SSE stays the fallback)
let _writeToPty = null; // PTY write function reference (set by setupTerminalWebSocket)
let _onPtyData = null;  // PTY data listener registration (set by setupTerminalWebSocket)
export function setWorkspaceClaudeArgs(args) {
  _workspaceClaudeArgs = args;
}
export function setWorkspaceClaudePath(path, isNpm) {
  _workspaceClaudePath = path;
  _workspaceIsNpmVersion = isNpm;
}
let _launchCallback = null;
export function setLaunchCallback(fn) { _launchCallback = fn; }
let _restartHandler = null;
export function setRestartHandler(fn) { _restartHandler = fn; }
export function setWorkspaceLaunched(v) { _workspaceLaunched = v; }
export function initPostLaunch() {
  startLogWatch();
  if (!statsWorker) startStatsWorker();
  startStreamingStatusTimer();
  // wire-v2 S8: a migration the previous process left unfinished resumes here
  // (resident-until-done, user decision; file-level checkpoints make it cheap).
  try { if (_projectName) maybeResumeConvert(LOG_DIR, _projectName); } catch (err) { console.error('[CC Viewer] wire-v2 convert resume failed:', err.message); }
}

// Global POST body size limit (10MB) to prevent OOM from malicious/buggy clients
const MAX_POST_BODY = 10 * 1024 * 1024;

// /events 默认重放窗口：bare 请求（无 since、无 limit、无 cc）时使用，
// 防止长会话把数十 MB 历史一次性灌进浏览器导致 renderer OOM。
// 用户显式 ?limit=0 可恢复全量加载（power-user 逃生口）。
const DEFAULT_EVENTS_LIMIT = 1000;
// Wire v3 flag (V3.S6: DEFAULT ON) — read ONCE at startup; a read/UI-shape
// toggle the server and client must agree on per process, not per request
// (unlike wire-compress's per-connection content negotiation). Broadcast to
// clients via the server_config SSE frame; tests inject deps.wireV3 directly.
// CCV_WIRE_V3=0 (or =off) is the escape hatch back to the legacy full-entry
// wire — kept (not deleted) for one release cycle before the legacy live UI
// path is removed; v1 legacy FILES always use the legacy pipeline regardless.
const WIRE_V3 = isWireV3Enabled(process.env.CCV_WIRE_V3);
// Build stamp broadcast in server_config: a tab that survives a server
// upgrade reconnects with a STALE JS bundle that lacks the new wire's
// listeners (silent empty session). The fresh bundle compares this stamp on
// reconnect and reloads itself on mismatch (review P2-a; heals upgrades from
// this version onward — older bundles predate the guard).
const SERVER_BUILD = (() => {
  try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8')).version || ''; } catch { return ''; }
})();
// SSE 单客户端 backpressure 容忍上限：连续未排空 > 此时长则视为 dead 客户端剔除。
// 调高至 30s：大会话首屏/重连重放时，渲染器（尤其 Windows 浏览器，大 DOM layout 更重）
// 可能短暂忙到来不及排空 socket。过早剔除会触发「断开→EventSource 自动重连→再次重放」
// 风暴，把瞬时卡顿放大成持续卡死。30s 仍能剔除真正死掉的连接。
const SSE_BACKPRESSURE_TIMEOUT_MS = 30000;



const START_PORT = parseInt(process.env.CCV_START_PORT) || 7008;
// 主交互式 ccv 默认收到 7049，把 7050-7099 让给独立 IM worker 进程（worker 经 env 覆盖为 7050-7099）。
// env 可覆盖（向后兼容逃生口）。
const MAX_PORT = parseInt(process.env.CCV_MAX_PORT) || 7049;
// IM worker 绑 127.0.0.1（仅 loopback），避免把 N 个 skip-permissions 端点暴露到局域网（见 plan §安全 1）。
// 主进程默认仍绑 0.0.0.0 以支持手机/局域网访问。
const HOST = process.env.CCV_HOST || '0.0.0.0';

// 局域网访问 token（本地 127.0.0.1 免验证）。
// Self-update handoff: the restart helper passes the previous boot's token via
// CCV_ACCESS_TOKEN so an already-open page (?token= URL, /api/version-info poll,
// ccv_auth cookie) keeps working across the in-app restart. Consumed-and-deleted
// at module evaluation, trusted only in the exact shape this server generates;
// absent/malformed falls back to a fresh random token. Never stored in
// preferences.json — only handed transiently through restart-config.json on an
// in-app self-update — and still rotated on a manual restart.
const ACCESS_TOKEN = takeInheritedAccessToken() || randomBytes(16).toString('hex');
// Internal token used ONLY for bridge → server calls (env-leaked to the spawned
// claude process via pty-manager). Separate from ACCESS_TOKEN so the LAN URL
// token can't double as a bridge auth bypass for same-host CSRF (round-3 P1).
const INTERNAL_TOKEN = randomBytes(16).toString('hex');

// 密码登录配置（与 token 并存的第二种远程访问方式）。持久化为 preferences.json：全局 `auth`
// 键 + 可选 `authByProject[<projectDir>]` 覆盖（密码 base64 轻混淆 + 文件 0600）。
// AUTH_PROJECT = 本 server 服务的项目（CLI 模式取 CCV_PROJECT_DIR）；非 CLI/日志模式为 null
// → 只认全局。鉴权用 effective = 项目覆盖(若存在) else 全局。
// 同时在 --usePassword(CCV_USE_PASSWORD) 时取项目：该 flag 是「项目启动」专用，必须写「本项目」密码。
// 不能只靠 isCliMode —— 它在模块顶层只求值一次，而 server.js 可能经 interceptor 在 cli.js 设置
// CCV_CLI_MODE 之前就被加载(isCliMode=false)，导致 --usePassword 误写全局。
const AUTH_PROJECT = (isCliMode || process.env.CCV_USE_PASSWORD === '1')
  ? (process.env.CCV_PROJECT_DIR || process.cwd())
  : null;
let authConfig = loadAuthConfig(AUTH_PROJECT);
// CLI --usePassword 交接（cli.js 在 import 本模块前写入 env）：写入本项目作用域（无项目则全局）。
// 优先级 显式值(CCV_PASSWORD) > 该作用域已持久化密码 > 随机生成。
if (process.env.CCV_USE_PASSWORD === '1') {
  const explicit = process.env.CCV_PASSWORD;
  let password = authConfig.password;
  if (typeof explicit === 'string' && explicit.length > 0) password = explicit;
  else if (!password) password = generatePassword();
  const scope = AUTH_PROJECT ? 'project' : 'global';
  saveAuthConfig({ enabled: true, password }, { scope, projectDir: AUTH_PROJECT });
  authConfig = loadAuthConfig(AUTH_PROJECT);
}
// 钩子已消费完毕：清掉这两个 env，避免明文密码随 {...process.env} 泄漏进 spawn 出的 Claude 子进程。
// ACCESS_TOKEN 同理：自更新交接用的 CCV_ACCESS_TOKEN 已在上面 takeInheritedAccessToken() 读取即删除，
// 此后运行期进程 env 中不再保留该 token，spawn 出的 Claude 子进程也拿不到。此后无人再读它们（仅上面这段读取）。
delete process.env.CCV_USE_PASSWORD;
delete process.env.CCV_PASSWORD;

let clients = [];
// 内存级缓存：30s 启动检查若发现「有新版」(major_available / deferred_busy / brew_managed / pnpm_managed)，
// 在此存下 {version, source}，供 events 路由向新连接(刷新/新标签页)补推 update_major_available，
// 让版本徽标在本进程存续期内跨刷新持续显示。进程重启即归零(不落盘)。
let pendingMajorUpdate = null;
let server;
let actualPort = 0;
let serverProtocol = 'http';
// Stats Worker 实例
let statsWorker = null;

function startStatsWorker() {
  try {
    const worker = new Worker(new URL('./lib/stats-worker.js', import.meta.url));
    statsWorker = worker;
    worker.on('error', (err) => {
      console.error('[CC Viewer] Stats worker error:', err.message);
      if (statsWorker === worker) statsWorker = null;
    });
    worker.on('exit', (code) => {
      if (code !== 0) {
        console.error('[CC Viewer] Stats worker exited with code', code);
      }
      if (statsWorker === worker) statsWorker = null;
    });
    // 初始化：全量扫描当前项目
    if (_projectName && _logDir) {
      statsWorker.postMessage({ type: 'init', logDir: LOG_DIR, projectName: _projectName });
    }
  } catch (err) {
    console.error('[CC Viewer] Failed to start stats worker:', err.message);
  }
}

// Batch bursts from independent feeds without dropping the identities of
// sessions whose conversation changed without a matching journal update.
const pendingStats = new Map();
function notifyStatsWorker(logFile, projectName = _projectName, delay = 100) {
  if (!projectName) return;
  const key = sanitizePathComponent(projectName);
  const batch = pendingStats.get(key) || { files: new Set() };
  batch.files.add(logFile);
  // A live session should not wait for the longer proxy-only debounce.
  if (batch.timer && batch.delay <= delay) return;
  clearTimeout(batch.timer);
  pendingStats.set(key, batch);
  batch.delay = delay;
  batch.timer = setTimeout(() => {
    pendingStats.delete(key);
    if (!statsWorker) startStatsWorker();
    statsWorker?.postMessage({ type: 'update', logDir: LOG_DIR, projectName: key, logFile, logFiles: [...batch.files] });
  }, delay);
  batch.timer.unref?.();
}

// Capture the binding now: a workspace switch can happen before the flush.
export function notifyProxyStats(logFile) {
  notifyStatsWorker(logFile, _projectName, 2000);
}
// Dependency inversion (review P2): server.js owns the statsWorker, so IT
// registers the notify callback with the proxy-stats lib; proxy.js only emits
// through the lib and never reaches back into this module.
setProxyStatsListener(notifyProxyStats);

// Slow-upstream advisory (review follow-up): proxy.js cannot import sdk-manager
// (a proxy-only process must not load the SDK), so IT emits through proxy-stats
// and server.js — which already legally holds both the SDK accessors and the
// terminal WS — decides whether the slow request maps to a live session worth
// surfacing. The frame carries the request's own cwd/instanceKey and is routed
// through broadcastWsMessage, so only viewers of that workspace/instance see it.
const _pendingSlowUpstreams = new Map(); // requestId → the last user-visible slow frame

function _replaySlowUpstreams(ws) {
  if (!isSdkMode || !ws || ws.readyState !== 1) return;
  const now = Date.now();
  for (const frame of _pendingSlowUpstreams.values()) {
    const project = projectKeyForCwd(frame.cwd);
    // The initial connection may precede client view hydration. In that case
    // replay only the bound workspace, never every background workspace.
    const viewProject = ws._ccvViewProject || _projectName;
    if (viewProject && project !== viewProject) continue;
    if (ws._ccvViewInstance && frame.instanceKey !== ws._ccvViewInstance) continue;
    try {
      ws.send(JSON.stringify({ ...frame, waitingMs: now - frame.startedAt, ts: now }));
    } catch (err) { reportSwallowed('server.slow-upstream-replay', err); }
  }
}

setSlowUpstreamListener(({ type, requestId, cwd, instanceKey, waitingMs, model } = {}) => {
  try {
    if (!isSdkMode || !_sdkListSessions) return;
    // Match the session by the request's real cwd (and instance when present),
    // not the process-wide bound project — concurrent workspaces would otherwise
    // cross-attribute the advisory. No live session → the slow request is not
    // user-visible traffic (IM worker, scheduled task, …) — stay silent.
    const sessions = _sdkListSessions() || [];
    // cwd fallback only when NO instance was reported (review P2-2): an
    // ephemeral/scheduled-task session self-reports a fresh synthetic
    // x-ccv-instance that is never in listSdkSessions; falling back to a
    // same-cwd resident session would then toast for background traffic the
    // user is not waiting on. When an instance IS given but matches nothing,
    // the request is not a resident session's — stay silent.
    const sess = instanceKey
      ? (sessions.find(s => s.instanceKey === instanceKey) || null)
      : (sessions.find(s => cwd && s.cwd === cwd) || null);
    if (type === 'resolved') {
      if (requestId) _pendingSlowUpstreams.delete(requestId);
      // The waited-on request settled — tell the UI to dismiss the toast. A
      // request can settle AFTER its session closed (review P2-2): the session
      // lookup then misses and the dismiss would be silently dropped, leaving a
      // stuck toast. Fall back to the request's own self-reported cwd/instanceKey
      // so the dismiss always reaches the workspace that was told to wait.
      const rcwd = sess ? sess.cwd : cwd;
      const rinst = sess ? (sess.instanceKey || null) : (instanceKey || null);
      broadcastWsMessage({
        type: 'sdk-slow-upstream-resolved', cwd: rcwd, project: projectKeyForCwd(rcwd),
        instanceKey: rinst, requestId: requestId || null, ts: Date.now(),
      });
      return;
    }
    if (!sess) return;
    const frame = {
      type: 'sdk-slow-upstream', cwd: sess.cwd, project: projectKeyForCwd(sess.cwd),
      instanceKey: sess.instanceKey || null, requestId: requestId || null, waitingMs, model: model || null,
      startedAt: Date.now() - Math.max(0, Number(waitingMs) || 0), ts: Date.now(),
    };
    if (frame.requestId) _pendingSlowUpstreams.set(frame.requestId, frame);
    broadcastWsMessage(frame);
  } catch (err) { reportSwallowed('server.slow-upstream-listener', err); }
});

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  // .mjs must be a JS MIME: pdf.js v6 loads its module Worker (pdf.worker.min.mjs /
  // pdf.renderer.min.mjs emitted under /assets/) with `new Worker(url, {type:'module'})`,
  // which the browser's strict MIME check rejects as application/octet-stream.
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  // pdf.js auxiliary assets served from /assets/pdfjs/ (copied verbatim from pdfjs-dist):
  // .wasm decoders (JBIG2/OpenJPEG/ICC) need a wasm MIME for WebAssembly.instantiateStreaming
  // fallbacks; .bcmap (packed CMaps) and .pfb (standard-14 fonts) are fetched as bytes, but a
  // correct MIME keeps them from falling into the octet-stream default.
  '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
};

// S6b: v2 live feed — the live channel when the v2 writer is active. ONE feed
// per project (the bound project plus any project a client is currently
// VIEWING via /events?project=). Feeds are lazy so worker/test paths that never
// watch anything pay nothing. Keyed by the absolute project dir.
const _v2LiveFeeds = new Map(); // projectDir → V2LiveFeed

// Per-project client filter handed to every feed: a feed for project P must
// broadcast only to SSE clients whose VIEWED project is P. Pure predicate lives
// in lib/v2/view-router.js (unit-tested); this closure just binds the live
// bound-project name.
function _filterClientsByViewProject(clientList, project) {
  return filterClientsByViewProject(clientList, project, _projectName || '');
}

function _ensureProjectFeed(projectName) {
  if (!projectName) return null;
  const projectDir = join(LOG_DIR, sanitizePathComponent(projectName));
  let feed = _v2LiveFeeds.get(projectDir);
  if (!feed) {
    feed = new V2LiveFeed({
      clients,
      getClaudePid,
      runParallelHook,
      // The stats worker's v2 units are session dirs (stats-worker.js v9).
      notifyStatsWorker: dir => notifyStatsWorker(dir, projectName),
      wireV3: WIRE_V3,
      project: projectName,
      clientFilter: _filterClientsByViewProject,
    });
    feed.start(projectDir);
    _v2LiveFeeds.set(projectDir, feed);
  } else if (!feed._active) {
    feed.start(projectDir);
  }
  return feed;
}

/** Start the live channel for the bound project (v2 live feed) and route the
 *  writer's per-session activity to the right project's feed. No-op until a
 *  project is bound (workspace mode defers to the launch route). */
function startLogWatch() {
  if (!_projectName) return;
  _ensureProjectFeed(_projectName);
  // The writer holds sessions for EVERY live project (per-project PTYs write
  // through it). Route each activity dir to its owning project's feed by the
  // <LOG_DIR>/<projectSan>/sessions/ prefix, so a viewed background project's
  // live entries reach ITS feed (and its viewing clients) too.
  _v2Writer.setOnActivity((dir) => {
    const feed = _feedForSessionDir(dir);
    if (feed) feed.tick(dir);
  });
  // Shard rotation (2026-11): a rotation hands the ACTIVE session dir (s.paths.dir), not the
  // frozen parts/<N> shard (shard-manager.js / live-feed.js:739). Re-attach that active dir
  // explicitly WITHOUT suppressExisting — the fresh shard's first post-cut entries are new
  // content, not cold-load history, so a suppressExisting re-attach would swallow them.
  _v2Writer.setOnShardRotated((dir) => {
    try {
      const feed = _feedForSessionDir(dir);
      if (feed && typeof feed.reattachAfterShardRotation === 'function') feed.reattachAfterShardRotation(dir);
    } catch { /* nudge only — never disturb the write */ }
  });
  // Feed each resolved (sid, project) into the PTY sid index so chat sends can
  // be routed to the PTY owning that conversation (anchor routing, 2026-10-05).
  // Lazy import keeps pty-manager out of the early module graph (and off the
  // boundary allowlist); a failure must never break logging.
  // Multi-instance (2026-10-06): prefer the instanceKey-exact route when the claude
  // self-reported one (`x-ccv-instance`) — it pins the sid to THIS process, which basename
  // routing cannot do for two same-cwd instances. Fall back to the basename route for
  // legacy / external producers that send no instance header.
  _v2Writer.setOnSessionResolved((sid, project, instanceKey) => {
    import('./pty-manager.js')
      .then((pm) => {
        try {
          const pinned = instanceKey && typeof pm.setPtySessionIdForInstance === 'function'
            ? pm.setPtySessionIdForInstance(instanceKey, sid)
            : false;
          if (!pinned) pm.setPtySessionId(project, sid);
        } catch (err) { reportSwallowed('server.sid-pin', err); }
      })
      .catch((err) => { reportSwallowed('server.sid-pin-import', err); });
    // SDK forceNew (2026-11): this main-turn gate is the exact moment the instance owns its
    // first session dir. Lift the freshLaunch empty-view suppression (PTY parity with
    // setPtySessionIdForInstance clearing the PTY record's mark). SDK sessions are not in
    // pty-manager, so their clear path is separate; a no-op for PTY / non-fresh instances.
    // Gated on isSdkMode: importing sdk-manager eagerly loads the Agent SDK (hard dep), which
    // must NOT happen in a PTY-only install (sdk-session-index.js's stated rule).
    if (isSdkMode && instanceKey) {
      import('./lib/sdk-manager.js')
        .then((sdk) => { try { sdk.clearSdkFreshLaunch?.(instanceKey); } catch (err) { reportSwallowed('server.sdk-fresh-clear', err); } })
        .catch((err) => { reportSwallowed('server.sdk-fresh-clear-import', err); });
    }
  });
}

// The bound project's feed (may not exist yet). Single key builder, shared by
// both _feedForSessionDir fallbacks so the ensure/fallback keys can't drift.
function _boundFeed() {
  return _v2LiveFeeds.get(join(LOG_DIR, sanitizePathComponent(_projectName || ''))) || null;
}

// Resolve the live feed that owns a session dir, from its
// <LOG_DIR>/<projectSan>/sessions/<dir> path. When the prefix isolates a
// known project but that project has NO live feed (no client is viewing it —
// feeds are lazy), return null rather than falling back to the bound feed:
// the activity belongs to a DIFFERENT project, and routing it to the bound
// project's viewers is exactly the cross-project bleed this layer exists to
// prevent (2026-10-05). Only when the prefix does not resolve a project at all
// (a dir outside <LOG_DIR>/<projectSan>/sessions/) do we fall back to the
// bound feed defensively.
function _feedForSessionDir(dir) {
  const { feedKey, allowBoundFallback } = resolveActivityFeedKey(dir, LOG_DIR, sep);
  // A resolved project owns this activity: route to ITS feed, or drop when it
  // has none (lazy feeds — no viewer, no broadcast). Never re-route a foreign
  // project's activity to the bound feed (the cross-project bleed, 2026-10-05).
  if (feedKey) return _v2LiveFeeds.get(join(LOG_DIR, feedKey)) || null;
  // No owning project (dir outside every <LOG_DIR>/<projectSan>/sessions/
  // root): bound feed, defensively — the legacy single-project behavior.
  return allowBoundFallback ? _boundFeed() : null;
}

function stopLogWatch() {
  for (const feed of _v2LiveFeeds.values()) feed.stop();
  _v2LiveFeeds.clear();
  _v2Writer.setOnActivity(null);
}

function getLocalIp() {
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

function getAllLocalIps() {
  const ips = [];
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

// Approval/cancel message id validator — the single source for the ≤256-char +
// [a-zA-Z0-9_-] whitelist shared by ask-cancel / sdk-plan-auto-cancel /
// perm-hook-auto-cancel (keeps the three branches consistent).
function validateApprovalId(raw) {
  if (raw == null) return null;
  const id = String(raw);
  return id.length > 0 && id.length <= 256 && /^[a-zA-Z0-9_-]+$/.test(id) ? id : null;
}

// ─── Route dependency bag ──────────────────────────────────────────
// Single dependency object handed to every per-domain route handler (server/routes/*).
// Built once; route bodies were moved out of handleRequest's if-chain verbatim, with
// their closed-over identifiers rewritten to `deps.xxx`. Reassignable module state is
// exposed via GETTERS (read fresh at request time — never captured at import), while
// never-reassigned Maps/arrays are shared by reference. Helpers/constants that live in
// server.js (not importable elsewhere) are funneled through here too.

// IM 日志目录监听器：仅主 web 服务启用（IM worker 无浏览器 SSE 客户端，广播无意义）。
// 惰性 ensure：「对话记录」弹窗请求 /api/im/:platform/logs 时才开始 watch 该平台目录；
// 写入即广播 im_log_update SSE → 前端零滞后重拉（详见 im-log-watcher.js / AppBase im_log_update 监听）。
const _imLogWatcher = process.env.CCV_IM_PLATFORM ? null : createImLogWatcher({
  getLogDir: () => LOG_DIR,
  onChange: (platform) => {
    if (clients.length > 0 && sendEventToClients) {
      sendEventToClients(clients, 'im_log_update', { platform, ts: Date.now() });
    }
  },
});

// 惰性登记 IM 日志目录监听（主服务）；worker 上 _imLogWatcher 为 null → no-op。
function _ensureImWatch(id) {
  try { _imLogWatcher?.ensure(id); }
  catch (e) { console.warn(`[im-log-watcher] ensure(${id}) failed:`, e?.message || e); }
}

const updateJob = new UpdateJob({ get currentPort() { return actualPort; } });
updateJob.subscribe((state) => {
  sendEventToClients(clients, 'update_progress', state);
});

const deps = {
  // Reassignable runtime state — must stay getters.
  get protocol() { return serverProtocol; },
  get actualPort() { return actualPort; },
  get terminalWss() { return terminalWss; },
  get writeToPty() { return _writeToPty; },
  get onPtyData() { return _onPtyData; },
  get statsWorker() { return statsWorker; },
  get retryConfig() { return _retryConfigState; },
  get workspaceLaunched() { return _workspaceLaunched; },
  setWorkspaceLaunched(v) { _workspaceLaunched = v; },
  // Bound project name (reassignable via interceptor) — getter so routes read
  // the live value at request time (e.g. resume.js scope-key resolution).
  get projectName() { return _projectName || ''; },
  get launchCallback() { return _launchCallback; },
  updateJob,
  restartProcess: (version) => _restartHandler(version),
  get canRestartProcess() { return typeof _restartHandler === 'function'; },
  get isRuntimeStopping() { return _isStopping; },
  get workspaceClaudeArgs() { return _workspaceClaudeArgs; },
  get workspaceClaudePath() { return _workspaceClaudePath; },
  get workspaceIsNpmVersion() { return _workspaceIsNpmVersion; },
  startStreamingStatusTimer,
  get claudeSettings() { return claudeSettings; },
  // const defined later in the file (TDZ) — must be a getter, read at request time.
  get turnEndDebounceMs() { return TURN_END_DEBOUNCE_MS; },
  // Shared collections — stable references (never reassigned; clients truncated in place).
  clients,
  pendingAskHooks,
  pendingPermHooks,
  shortPollListeners,
  askWaiterLastPoll,
  notifyShortPollCancel: _notifyShortPollCancel,
  notifyShortPollAnswer: _notifyShortPollAnswer,
  editorSessions,
  gitRestoreLocks,
  liveStreamLastSeq: _liveStreamLastSeq,
  // Helpers defined in server.js.
  execFileAsync,
  execAsync,
  execWithStdin,
  resolveRepoCwd,
  getPrefsFile,
  getLocalIp,
  startStatsWorker,
  persistAskEntry: _persistAskEntry,
  persistAskDelete: _persistAskDelete,
  notifyParentPending: _notifyParentPending,
  startLogWatch,
  stopLogWatch,
  ensureProjectFeed: _ensureProjectFeed,
  scheduleTurnEndBroadcast: _scheduleTurnEndBroadcast,
  // Full per-scope reap on workspace stop (interceptor buckets + the two
  // server-side scope maps); a PTY killed here fires no Stop POST, so without
  // this the killed scopes leak active buckets and stale session tags.
  resetScopeRuntime: (...args) => resetScopeRuntime(...args),
  // Single-scope reap for /api/live-processes/close (see that route).
  clearScopeRuntimeFor: (...args) => clearScopeRuntimeFor(...args),
  // Raw Stop-hook POST arrival (routes/events.js turnEndNotify): clears the
  // turn-level loading flag immediately — the debounced `turn_end` SSE frame is
  // voice-pack semantics and too slow for the spinner. This is the ONLY clear
  // path when the turn produced no API traffic (hook-only turn), so it must not
  // wait on the debounce timer. Plan A (2026-12): also pass the Stop payload's
  // sessionId so the tag-scan clear can reach the START bucket when START and
  // STOP resolved to different keys (bug② — a same-cwd twin's first turn).
  onTurnActiveClear: (scope = null, sessionId = null) => {
    _performTurnActiveClear(scope, sessionId);
  },
  // SSE connect replay: a page refresh mid-turn restores the spinner without
  // waiting for the next streaming tick (routes/events.js events() connect block).
  getPtyTurnActive: (scopeKey = BOUND_SCOPE) => turnStateFor(scopeKey).active,
  resolveScopeForHookPayload: _resolveScopeForHookPayload,
  getTurnActiveFor: (scopeKey = BOUND_SCOPE) => turnStateFor(scopeKey).active,
  filterClientsByViewProject: _filterClientsByViewProject,
  // SessionStart hook notify → conversation-switch signal (in-terminal
  // /resume). The source gate + V2Writer re-bind live in the interceptor.
  onSessionStartNotify: markSessionStart,
  onCompactionTargetClosed: instanceKey => autoCompaction.cancel({ instanceKey }, 'closed', true),
  onAutoCompactionSessionStart: payload => {
    if (isSdkMode || !payload?.instanceKey || payload.agentId) return;
    if (payload.source === 'compact') chatQueue.onAutoCompactionSessionStart(payload);
    else if (['clear', 'startup', 'resume'].includes(payload.source)) {
      autoCompaction.cancel({ instanceKey: payload.instanceKey }, payload.source, true);
    }
  },
  // Task checklist (task-bridge.js → /api/task-event): apply to the shared
  // in-memory reducer, then debounce-broadcast a full snapshot over SSE.
  // UserPromptSubmit events reset the list inside the reducer, so the same
  // path broadcasts the empty snapshot — no separate reset route/hook.
  onTaskEvent: (payload) => {
    try {
      const sc = _resolveScopeForHookPayload(payload);
      const key = scopeKeyOf(sc.project, sc.instance);
      applyTaskEvent(payload, key);
      _scheduleTaskUpdateBroadcast(key);
      // Turn-level loading: a new main-agent prompt marks the turn active.
      // Subagent/teammate events are excluded inside the predicate (agentId +
      // the load-bearing sessionId gate against the currently tracked turn of
      // THIS scope — a foreign workspace's prompt must not light this one).
      if (isTurnStartTaskEvent(payload, _turnSessionIdByScope.get(key) || null)) {
        _turnSessionIdByScope.set(key, payload.sessionId);
        _setTurnActive(true, payload.sessionId, sc);
      }
    } catch (err) { reportSwallowed('task-state.apply', err); }
  },
  // Session-boundary reset for the task checklist. The gate itself lives in
  // task-state.shouldResetTasks (pure, unit-tested): main-agent startup/clear
  // resets; resume/fork to a different session resets; subagent/teammate
  // events (payload.agentId) must not wipe the shared list. Per-workspace: the
  // bucket is resolved from the same hook-payload scope — a background
  // workspace's SessionStart must never clear the bound project's checklist.
  onTaskSessionBoundary: (payload) => {
    const sc = _resolveScopeForHookPayload(payload);
    const key = scopeKeyOf(sc.project, sc.instance);
    if (!shouldResetTasks(payload, getTaskSnapshot(key).sessionId)) return;
    resetTasks(key);
    // Coalesce with any TaskCreated events that follow in the same SessionStart
    // batch, and honor the _isStopping freeze — a synchronous _emitTaskUpdate
    // here would duplicate the batch frame and write to dying connections.
    _scheduleTaskUpdateBroadcast(key);
  },
  // Per-connection snapshot replay for fresh SSE clients (page refresh /
  // reconnect) — the checklist lives only in memory, not in the cold load.
  getTaskSnapshot,
  ensureImWatch: _ensureImWatch,
  maskProfiles: _maskProfiles,
  maskApiKey: _maskApiKey,
  isMasked: _isMasked,
  // Password-auth config. authConfig = the EFFECTIVE config the gate enforces for this
  // server's project (project override else global). Mutations persist to the chosen
  // scope then recompute the effective in-memory value.
  get authConfig() { return authConfig; },
  get authProject() { return AUTH_PROJECT; },
  // 重新赋值的运行时状态 → 必须 getter，请求时读最新值（详见 let pendingMajorUpdate 注释）
  get pendingMajorUpdate() { return pendingMajorUpdate; },
  getAuthState() { return loadAuthState(AUTH_PROJECT); },
  setAuthConfig(c, scope) {
    saveAuthConfig(c, { scope: scope === 'global' ? 'global' : (AUTH_PROJECT ? 'project' : 'global'), projectDir: AUTH_PROJECT });
    authConfig = loadAuthConfig(AUTH_PROJECT);
    return authConfig;
  },
  clearAuthOverride() {
    clearProjectOverride(AUTH_PROJECT);
    authConfig = loadAuthConfig(AUTH_PROJECT);
    return authConfig;
  },
  // Constants local to server.js.
  // Generic IM bridge admin surface, keyed by platform id.
  // IM adapters now run in detached worker processes (im-process-manager), NOT in this process.
  //  - isWorker: are we an IM worker (CCV_IM_PLATFORM set)? The worker reports its own in-process
  //    adapter status (getBridgeStatus) — that's what the main process's manager probes.
  //  - In the MAIN process, status/lifecycle go through the manager (lock + loopback probe / spawn / kill).
  im: {
    isWorker: !!process.env.CCV_IM_PLATFORM,
    getBridgeStatus: (id) => imCore.getBridgeStatus(id),   // worker-side: real in-process adapter status
    getProcessStatus: (id) => imProcMgr.getImProcessStatus(id), // main-side: detached worker status (async)
    isRunning: (id) => imProcMgr.isImRunning(id),           // main-side: in-memory runtime start state
    startProcess: (id) => imProcMgr.startImProcessOp(id),   // serialized + clears the stop tombstone
    stopProcess: (id) => imProcMgr.stopImProcessOp(id),     // serialized + writes the stop tombstone
    restartProcess: async (id) => imProcMgr.restartImProcess(id),
    testConnection: (id, cfg) => imCore.testConnection(id, cfg),
    injectManual: (id, text, override) => imCore.injectManual(id, text, override), // worker-side: synthesize an inbound in-process
    forwardInject: (id, port, payload) => imProcMgr.forwardImInject(id, port, payload), // main-side: relay to the worker's loopback
  },
  // DingTalk back-compat alias (legacy /api/dingtalk/* routes). Same manager-backed semantics.
  dingtalk: {
    isWorker: !!process.env.CCV_IM_PLATFORM,
    getBridgeStatus: () => imCore.getBridgeStatus('dingtalk'),
    getProcessStatus: () => imProcMgr.getImProcessStatus('dingtalk'),
    isRunning: () => imProcMgr.isImRunning('dingtalk'),
    startProcess: () => imProcMgr.startImProcessOp('dingtalk'),
    stopProcess: () => imProcMgr.stopImProcessOp('dingtalk'),
    restartProcess: async () => imProcMgr.restartImProcess('dingtalk'),
    testConnection: (cfg) => imCore.testConnection('dingtalk', cfg),
  },
  ACCESS_TOKEN,
  INTERNAL_TOKEN,
  MAX_POST_BODY,
  ASK_HOOK_TIMEOUT_MS,
  ASK_HOOK_MAP_MAX,
  PERM_HOOK_MAP_MAX,
  WINDOWS_RESERVED_NAMES,
  DEFAULT_EVENTS_LIMIT,
  SSE_BACKPRESSURE_TIMEOUT_MS,
  wireV3: WIRE_V3,
  serverBuild: SERVER_BUILD,
  IGNORED_PATTERNS,
  isCliMode,
  isSdkMode,
  isWorkspaceMode,
  // Hoisted function declaration — safe to reference at object-literal time. SDK force
  // sends cancel pending approvals without closing their web modals; routes/remote-prompt.js
  // rebroadcasts the closes through this.
  broadcastApprovalCloses: _broadcastApprovalCloses,
  defaultProxyProfiles: _defaultProxyProfiles,
};

// ─── Route registry ────────────────────────────────────────────────
// Domain route modules concatenated IN THE SAME ORDER as the original if-chain
// (order is load-bearing: prefix-vs-exact and method-distinguished duplicates).
// dispatch() runs after the request prelude; an unmatched request returns false and
// falls through to static-file serving / 404.
const _routes = [
  ...authRoutes,
  ...projectMetaRoutes,
  ...miscRoutes,
  ...preferencesRoutes,
  ...projectPrefsRoutes,
  ...sessionPinRoutes,
  ...scheduledTasksRoutes,
  ...gitRoutes,
  ...pluginsRoutes,
  ...pluginServicesRoutes,
  ...logsRoutes,
  ...voicePackRoutes,
  ...skillsRoutes,
  ...ultraAgentsRoutes,
  ...filesContentRoutes,
  ...workflowJournalRoutes,
  ...filesFsRoutes,
  ...targetFilesFsRoutes,
  ...searchRoutes,
  ...workspacesRoutes,
  ...workspaceCreateRoutes,
  ...expertRoutes,
  ...eventsRoutes,
  ...v2Routes,
  ...askPermRoutes,
  ...teamRoutes,
  ...dingtalkRoutes,
  ...imRoutes,
  ...proxyStatsRoutes,
  ...agentLoopTimingsRoutes,
  ...updateRoutes,
  ...resumeRoutes,
  ...sdkContextRoutes,
  ...sdkMcpStatusRoutes,
  ...remotePromptRoutes,
  ...externalAssistantStreamRoutes,
  ...resolveSessionRoutes,
];
const dispatch = createDispatcher(_routes);

// Host header validation: llhttp accepts values like `Host: [`, while `new URL(path, proto://host)`
// throws Invalid URL - handleRequest is async and wired straight into createServer, so a throw becomes
// an unhandled rejection that kills the process (same for the upgrade listener). Validate before parsing.
function isValidHostHeader(host) {
  if (typeof host !== 'string' || host.length === 0) return false;
  try {
    // Fixed base only validates that the host part parses; it is not used for business logic
    new URL(`http://${host}/`);
    return true;
  } catch {
    return false;
  }
}

function safeParseRequestUrl(req) {
  try {
    if (!isValidHostHeader(req.headers.host)) return null;
    return new URL(req.url, `${serverProtocol}://${req.headers.host}`);
  } catch {
    return null;
  }
}

// Shared DNS-rebinding guard (HTTP and WS upgrade share it so port/IPv6 logic cannot drift).
// Returns null to allow; otherwise { host } for the caller to reject.
function checkHostAllowed(hostHeaderValue) {
  const allowedHosts = process.env.CCV_ALLOWED_HOSTS
    ? process.env.CCV_ALLOWED_HOSTS.split(',').map(s => s.trim()).filter(Boolean)
    : ['localhost', '127.0.0.1', '::1', '[::1]', ...getAllLocalIps()];
  // A CCV_BASE_URL with a host is an explicit trust declaration: always merge it into the
  // allowlist (additive semantics — an explicit CCV_ALLOWED_HOSTS list is kept, the base URL
  // host appended), otherwise every request under the cloud-proxy domain (including the WS
  // upgrade) is 403 host-not-allowed. Hostname only (port stripped), matching the hostNoPort
  // comparison below. Merge semantics confirmed with the user (docs/base-url.md §Host allowlist).
  const baseUrlHost = baseUrlAllowedHost();
  if (baseUrlHost && !allowedHosts.includes(baseUrlHost)) allowedHosts.push(baseUrlHost);
  if (allowedHosts.includes('*')) return null;
  const hostHeader = (hostHeaderValue || '').toLowerCase();
  // Port stripping: RFC 3986 requires bracketed IPv6 `[::1]:port`; bare `::1` would lose its last `\d` to port stripping.
  // Treat a value containing `::` without a closing `]` as bare IPv6 and skip port stripping.
  const isBareIPv6 = hostHeader.includes('::') && !hostHeader.includes(']');
  const hostNoPort = isBareIPv6 ? hostHeader : hostHeader.replace(/:\d+$/, '');
  const stripBrackets = hostNoPort.replace(/^\[|\]$/g, '');
  const ok = allowedHosts.some(h => {
    const hl = h.toLowerCase();
    return hl === hostNoPort || hl === stripBrackets || hl === `[${stripBrackets}]`;
  });
  return ok ? null : { host: hostNoPort };
}

async function handleRequest(req, res) {
  // CCV_BASE_URL / CCV_BASE_PATH reverse proxy: strip prefix at TOP so API/WS/static/SPA
  // all work with original unprefixed paths. The stripped path MUST be written back to
  // parsedUrl.pathname — dispatch() (routes/_dispatch.js) and several handlers
  // (files-content/ask-perm/im) read parsedUrl.pathname directly for routing and offset
  // slicing; without the write-back every prefixed /api/* and SSE /events misses and falls
  // to the SPA fallback (PR #108 leftover P0). searchParams are unaffected by the pathname
  // assignment. Effective prefix: CCV_BASE_URL's path first, CCV_BASE_PATH as fallback;
  // re-read per request (tests flip env). Literal '{'/'}' need no preprocessing: new URL
  // percent-encodes them in special-scheme pathnames ('/a{token}/b' → '/a%7Btoken%7D/b'),
  // so stripBasePath matching on the encoded wire form naturally covers both client shapes
  // (literal via curl -g / proxy pass-through, encoded via browser/fetch).
  const bp = resolveBaseConfig().basePath;
  const parsedUrl = safeParseRequestUrl(req);
  if (!parsedUrl) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Bad Request: invalid Host header' }));
    return;
  }
  let url = parsedUrl.pathname;
  url = stripBasePath(url, bp);
  parsedUrl.pathname = url;
  const method = req.method;

  // WebSocket 路径不处理，交给 upgrade 事件
  if (url === '/ws/terminal' || url === '/ws/terminal-scratch') {
    return;
  }

  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  // 局域网访问验证：decideAuth() 统一决策（本地 127.0.0.1/::1 免验、静态资源免验、
  // ?token=/cookie/密码登录三选一）。详见 server/lib/auth.js。
  // 不变式：login-page/unauthorized/forbidden 必须 return；只有 allow 才继续往下进
  // Host allowlist + 路由。
  const remoteIp = req.socket.remoteAddress;
  const isLocal = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';
  // authExemptStatic: no auth (panel bundles load via <script src> and cannot carry a token);
  // hostExemptStatic: also skips the Host allowlist (host app assets only). Plugin panel statics
  // are auth-exempt but keep DNS-rebinding protection - they load same-origin from a validated page.
  const isStaticAsset = url.startsWith('/assets/') || url === '/favicon.ico';
  const isPluginPanelAsset = url.startsWith('/plugin-panels/');
  const authExemptStatic = isStaticAsset || isPluginPanelAsset;
  const wantsHtml = method === 'GET' && ((req.headers.accept || '').includes('text/html') || url === '/');
  // Hoisted so decideAuth and the isAdmin computation share the SAME credential values.
  const urlToken = parsedUrl.searchParams.get('token');
  const cookieToken = parseCookies(req.headers.cookie).ccv_auth;
  const authDecision = decideAuth({
    isStaticAsset: authExemptStatic,
    pathname: url,
    isLocal,
    urlToken,
    cookieToken,
    accessToken: ACCESS_TOKEN,
    enabled: authConfig.enabled,
    password: authConfig.password,
    passwordUnreadable: authConfig.passwordUnreadable,
    wantsHtml,
  });
  // Remote-admin elevation (container/cloud deploy): an authenticated remote caller is
  // treated as admin for management routes (isAdminReq in lib/is-admin.js). isAdmin comes
  // straight from decideAuth (single source of truth — it mirrors the remote-allow branches
  // and can never drift from them). Loopback is always admin. This MUST NOT relax the
  // internal machine bridges (events.js hook notifies, ask-perm.js streamChunk) — those
  // stay strictly loopback + INTERNAL_TOKEN.
  req.ccvIsAdmin = authDecision.isAdmin === true;
  if (authDecision.action === 'login-page') {
    const lang = localeFromAcceptLanguage(req.headers['accept-language']) || getLang();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(renderLoginPage({ lang, basePath: bp }));
    return;
  }
  if (authDecision.action === 'unauthorized') {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
    return;
  }
  if (authDecision.action === 'forbidden') {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Forbidden: invalid token' }));
    return;
  }
  // action === 'allow' → 继续

  // DNS rebinding 防护:即使带了正确 token,Host header 必须落在 allowlist 里。
  // 默认放行 loopback + 本机所有 LAN IPv4(getAllLocalIps()):cc-viewer 核心场景就是手机扫码访问 LAN URL,
  // 要求用户每次手动设 CCV_ALLOWED_HOSTS 不可接受。token 仍是必需(server.js:300-310 ACCESS_TOKEN gate),
  // DNS rebinding 攻击者需精确知道用户 LAN IP 才能利用,门槛降低但不增新攻击面;Vite/Cursor 同行也默认放开 LAN。
  // CCV_ALLOWED_HOSTS 显式设(包括 '*' 关闭防护)时完全沿用用户值,与 1.6.227 行为一致,向后兼容。
  // Host app statics and OPTIONS preflights skip this; plugin panel statics (authExempt, not hostExempt) still run it.
  if (!isStaticAsset && method !== 'OPTIONS') {
    const denied = checkHostAllowed(req.headers.host);
    if (denied) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'host-not-allowed', host: denied.host }));
      return;
    }
  }

  // Plugin hook: intercept HTTP requests (after auth, before routing)
  try {
    const hookResult = await runWaterfallHook('beforeRequest', {
      req, res, url, method, parsedUrl, handled: false,
    });
    if (hookResult.handled) return;
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Plugin error' }));
    }
    return;
  }

  // Per-domain routes (server/routes/*). Unmatched requests fall through to
  // static-file serving and the API/SPA 404 below.
  if (await dispatch(req, res, parsedUrl, isLocal, deps)) return;

  // 静态文件服务
  if (method === 'GET') {
    // basePath 已在 handleRequest 顶部统一剥离，这里不可再剥——否则 /proxy/proxy/x
    // 这类路径会被双重剥离。
    let filePath = url;
    if (filePath === '/') filePath = '/index.html';
    // 去掉 query string
    filePath = filePath.split('?')[0];

    const fullPath = join(DIST_DIR, filePath);

    // index.html 服务端注入主题：根治"老用户首屏闪屏"。
    // 老用户 preferences.json 里 themeColor='dark' 但浏览器 localStorage 还没缓存过 →
    // 静态 index.html 的 <html data-theme="light"> 会导致 Loading 页先渲成白色，
    // 等 React 拿到 prefs 才切回 dark，肉眼可见一次"白闪"。
    // 这里把当前 prefs 里的 themeColor 直接写进 HTML，inline boot script 仍负责
    // 处理 URL ?theme= 优先级与 localStorage 缓存。
    //
    // 主题来源优先级（首屏 → React 接管后）：
    //   1. URL ?theme=  （inline boot script 读取，最高优先）
    //   2. localStorage ccv_themeColor  （inline boot script 读取，跨刷新缓存）
    //   3. preferences.json 的 themeColor  （此处 SSR 注入到 <html data-theme="...">，老用户兜底）
    //   4. dist/index.html 模板里的硬编码 default ("light")
    // React 接管后 AppBase._applyTheme() 会基于 1/2/3 重新统一 state + DOM + localStorage 三向同步。
    const serveIndexHtml = () => {
      try {
        const indexPath = join(DIST_DIR, 'index.html');
        // mtime 缓存：避免每次请求都 readFileSync（Windows Defender 下每次读 5-50ms）
        let st;
        try { st = statSync(indexPath); } catch { return false; }
        if (!_indexHtmlCache || _indexHtmlCache.mtime !== st.mtimeMs) {
          _indexHtmlCache = { html: readFileSync(indexPath, 'utf-8'), mtime: st.mtimeMs };
        }
        let html = _indexHtmlCache.html;
        let themeColor = process.platform === 'win32' ? 'dark' : 'light';
        try {
          if (existsSync(getPrefsFile())) {
            const prefs = JSON.parse(readFileSync(getPrefsFile(), 'utf-8'));
            if (prefs.themeColor === 'dark' || prefs.themeColor === 'light') themeColor = prefs.themeColor;
          }
        } catch {}
        if (!_ssrThemeAttrWarned && !/<html[^>]*data-theme="[^"]*"/.test(html)) {
          _ssrThemeAttrWarned = true;
          console.warn('[serveIndexHtml] dist/index.html 没有 <html data-theme="..."> 属性，SSR theme 注入将不生效。检查 index.html 模板。');
        }
        html = html.replace(/<html([^>]*?)data-theme="[^"]*"/, `<html$1data-theme="${themeColor}"`);
        // 运行时始终注入 <base> 标签（根部署用 '/'，子路径用规范化前缀）：配合 Vite 默认
        // base=''（相对路径产物），让浏览器把所有相对 URL（含任意深度 SPA-fallback 文档里的
        // ./assets）解析到正确根/前缀下，避免深链直访（如 /a/b）时相对当前路径解析 → 白屏。
        // window.__CCV_BASE_PATH__ 仅子路径时注入：运行时 API/WS 的 base 语义保持"未设=无前缀"不变。
        const injectBase = bp;
        const baseHref = injectBase || '/';
        const escapedBase = baseHref.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        let injectHtml = `<base href="${escapedBase}">`;
        if (injectBase) {
          // JS 双引号字符串转义：\ → \\、" → \"、</ → <\/（防 </script> 提前闭合）
          const jsSafeBase = injectBase.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/<\//g, '<\\/');
          injectHtml += `<script>window.__CCV_BASE_PATH__="${jsSafeBase}"</script>`;
        }
        html = html.replace(/<head[^>]*>/i, m => m + injectHtml);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(html);
        return true;
      } catch { return false; }
    };

    if (filePath === '/index.html') {
      if (serveIndexHtml()) return;
      // serveIndexHtml 失败时 fall through 到下面的常规静态路径
    }

    try {
      if (existsSync(fullPath) && statSync(fullPath).isFile()) {
        const content = readFileSync(fullPath);
        const ext = extname(filePath);
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        // 缓存策略：/assets/ 下文件名带 content-hash，永远不变 → 长缓存 + immutable；
        // 其它（主要 index.html）每次必须回源校验，否则用户升级 server 后浏览器还在用陈旧 index.html，
        // 引用旧 hash chunk 找不到 → SPA fallback 给 text/html → 浏览器 strict MIME 拒绝。
        const cacheControl = filePath.startsWith('/assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache';
        res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': cacheControl });
        res.end(content);
        return;
      }
    } catch (err) {
      // fall through
    }

    // /assets/ 下文件找不到 = 陈旧 chunk hash（部署后旧标签页请求被替换的文件名）。
    // 直接 404，不走 SPA fallback —— 否则浏览器拿到 text/html 当 ESM 加载会报 strict MIME 错，
    // 错误堆栈反而误导排查方向。客户端的 lazy().catch() 拿到这个 404 会自动 reload。
    if (filePath.startsWith('/assets/')) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Asset not found (likely a stale chunk after upgrade — please refresh)');
      return;
    }

    // SPA fallback: 非 API/非静态文件请求返回 index.html（路由由前端处理）
    if (serveIndexHtml()) return;
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  // 非 GET 请求的 API 404
  if (url.startsWith('/api/')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
}

export async function startViewer() {
  // 启动新一轮 → 若上一次 stop 仍在飞行，先 await 它再重置，避免与并发 _doStop 共享状态。
  if (_stoppingPromise) {
    try { await _stoppingPromise; } catch { /* stop 内部已 try/catch，最坏继续 */ }
  }
  // Start de-duplication: two concurrent startViewer calls in one process would create two servers and two plugin runtimes
  if (_startingPromise) {
    return _startingPromise;
  }
  _startingPromise = _doStart();
  try {
    return await _startingPromise;
  } finally {
    _startingPromise = null;
  }
}

// ─── Scheduled tasks (scheduler wiring) ─────────────────────────────────────
// The scheduler is L1 pure logic; every SDK/PTY capability is injected here (server.js
// is the only place that knows isSdkMode / LOG_DIR / the SSE client set). Paths are
// compared case-insensitively on win32 (workspace-registry's pathEq semantics).
function _schedSamePath(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

// Process-level capability filter (P0-1): a process only claims a task it can run.
// inject needs a LIVE session for the task's cwd in THIS process; spawn needs SDK mode.
function _schedCanExecute(task) {
  try {
    // A workspace-management process (bound no project / no launched workspace) must never
    // claim tasks — they belong to a tab's bound workspace (integration P0-1).
    if (isWorkspaceMode && !_workspaceLaunched) return false;
    // spawn capability is settled at execute time (the SDK accessors lazy-load on first
    // execute); the tick-level filter only needs the mode gate so a PTY-mode process
    // never claims a spawn task it can't run.
    if (task.mode === 'spawn') return isSdkMode;
    if (isSdkMode) {
      // SDK sessions register eagerly at init; if the accessor isn't loaded yet, be
      // permissive (execute will re-check and report no_live_session honestly).
      return _sdkListSessions ? _sdkListSessions().some(s => _schedSamePath(s.cwd, task.cwd)) : true;
    }
    return _ptyListLive ? _ptyListLive().some(p => p.ptyKind === 'claude' && _schedSamePath(p.cwd, task.cwd)) : true;
  } catch { return false; }
}

function _schedIsReady() {
  try {
    if (isSdkMode) return _sdkListSessions ? _sdkListSessions().length > 0 : true;
    return _ptyListLive ? _ptyListLive().some(p => p.ptyKind === 'claude') : true;
  } catch { return false; }
}

async function _schedExecute(task, claim) {
  // Assemble the io accessors lazily (dynamic import keeps the L2 managers out of the
  // L1 executor's module graph; server.js is L4 and may import them).
  if (!_sdkListSessions && isSdkMode) {
    try {
      const sdk = await import('./lib/sdk-manager.js');
      _sdkListSessions = sdk.listSdkSessions;
      _sdkGetQueueSnapshotFn = sdk.getQueueSnapshot;
      _sdkSendUserMessageFn = sdk.sendUserMessage;
      _sdkIsAvailable = sdk.isSdkAvailable;
      _sdkSpawnEphemeral = sdk.spawnEphemeralSession;
    } catch (err) { reportSwallowed('server.sched-sdk-import', err); }
  }
  if (!_ptyListLive && !isSdkMode) {
    try {
      const pm = await import('./pty-manager.js');
      _ptyListLive = pm.listLivePtys;
      _ptyGetKindFor = pm.getPtyKindFor;
    } catch (err) { reportSwallowed('server.sched-pty-import', err); }
  }
  const io = {
    isSdkMode,
    sdk: {
      isSdkAvailable: () => (_sdkIsAvailable ? _sdkIsAvailable() : false),
      listSdkSessions: () => (_sdkListSessions ? _sdkListSessions() : []),
      getQueueSnapshot: (anchor) => (_sdkGetQueueSnapshotFn ? _sdkGetQueueSnapshotFn(anchor) : []),
      sendUserMessage: (text, anchor) => (_sdkSendUserMessageFn ? _sdkSendUserMessageFn(text, anchor) : Promise.resolve()),
      spawnEphemeralSession: (prompt, opts) => (_sdkSpawnEphemeral ? _sdkSpawnEphemeral(prompt, opts) : Promise.resolve({ ok: false, reason: 'sdk_unavailable' })),
    },
    pty: {
      listLivePtys: () => (_ptyListLive ? _ptyListLive() : []),
      getPtyKindFor: (anchor) => (_ptyGetKindFor ? _ptyGetKindFor(anchor) : null),
    },
    chatQueue,
    samePath: _schedSamePath,
  };
  return executeScheduledTask(task, claim, io);
}

// Lazily-resolved capability accessors (populated on first use / after SDK init).
let _sdkListSessions = null;
let _sdkGetQueueSnapshotFn = null;
let _sdkSendUserMessageFn = null;
let _sdkIsAvailable = null;
let _sdkSpawnEphemeral = null;
let _ptyListLive = null;
let _ptyGetKindFor = null;

async function _initScheduledTasks() {
  try {
    // Preload the capability accessors BEFORE the first tick, so canExecute's very first
    // evaluation is real (not the permissive fail-open default). Without this an Electron
    // management process / tab worker would claim every due task on its first tick only
    // to fail them (review: integration P0-1).
    if (isSdkMode) {
      try {
        const sdk = await import('./lib/sdk-manager.js');
        _sdkListSessions = sdk.listSdkSessions;
        _sdkGetQueueSnapshotFn = sdk.getQueueSnapshot;
        _sdkSendUserMessageFn = sdk.sendUserMessage;
        _sdkIsAvailable = sdk.isSdkAvailable;
        _sdkSpawnEphemeral = sdk.spawnEphemeralSession;
      } catch (err) { reportSwallowed('server.sched-sdk-preload', err); }
    } else {
      try {
        const pm = await import('./pty-manager.js');
        _ptyListLive = pm.listLivePtys;
        _ptyGetKindFor = pm.getPtyKindFor;
      } catch (err) { reportSwallowed('server.sched-pty-preload', err); }
    }
    initScheduledTaskScheduler({
      getRoot: () => LOG_DIR,
      getMode: () => ({ sdk: isSdkMode }),
      getSpawnConfig: () => ({ available: isSdkMode && !!(_sdkIsAvailable && _sdkIsAvailable()) }),
      canExecute: _schedCanExecute,
      isReady: _schedIsReady,
      execute: _schedExecute,
      broadcast: (project, payload) => {
        try {
          sendEventToClients(_filterClientsByViewProject(clients, project), 'scheduled_tasks', payload);
        } catch (err) { reportSwallowed('server.sched-broadcast', err); }
      },
      report: reportSwallowed,
    });
    startScheduledTaskScheduler();
  } catch (err) { reportSwallowed('server.sched-init', err); }
}

let _startingPromise = null;

async function _doStart() {
  _isStopping = false;
  _stoppingPromise = null;
  // If the plugin runtime is still active (duplicate start), stop the previous generation before reloading
  try { await pluginRuntime.onServerStopping(); } catch (err) { reportSwallowed('server.plugin-restop', err); }
  // 加载插件（需要在创建服务器之前，以便通过 hook 获取 HTTPS 证书）
  await loadPlugins();
  // Per-workspace: warm the pty-manager namespace for the synchronous hook
  // scope resolver (fire-and-forget; the import completes long before the
  // first hook POST in practice, and the resolver degrades to cwd/bound hints).
  _warmScopeResolver().catch(() => {});

  // 启动期配置备份:preferences/profile/workspaces → LOG_DIR 外的 cc-viewer-config-backups/
  // (滚动留 10 份)。2026-06-06 事故:配置随 LOG_DIR 整树丢失后无处可恢复。fire-and-forget。
  setImmediate(() => { try { backupConfigs(); } catch { /* ignore */ } });

  // 启动期一次性凭证迁移:preferences/profile 里的明文/base64 密钥 → credentials.json(AES-256-GCM)。
  // 必须在 backupConfigs 之后挂(先留一份迁移前备份),幂等(逐字段写 vault→读回比对→剔旧字段),
  // 失败字段保留原值不丢,下次启动重试。fire-and-forget,不阻塞启动。
  setImmediate(() => { try { migrateCredentialsToVault(); } catch { /* ignore */ } });

  // 启动时清理磁盘上 ASK_HOOK_TIMEOUT_MS 之前的 ask 条目（兜底防泄漏）。
  // 内存 Map 不 hydrate：旧 res 已死、新 ask-bridge 重连同 toolUseId 会自动复用槽位
  // （server.js 已有"旧 res 已断 → 复用"分支），无需在这里主动重建内存态。
  // 留下来的 disk 镜像供 /api/pending-asks 端点查询，让浏览器重连后仍能看见 pending 列表。
  setImmediate(() => { askStorePruneStale(ASK_HOOK_TIMEOUT_MS).catch(() => {}); });
  // 长跑进程兜底：短轮询路径下 markAnswered 标的终态 entry 若 ask-bridge 已死（GET 不再来 consume），
  // 仅靠启动 prune 永远清不掉。1h 周期触发一次，.unref() 不阻塞进程退出。
  const _pruneAskStoreInterval = setInterval(() => {
    askStorePruneStale(ASK_HOOK_TIMEOUT_MS).catch(() => {});
  }, 60 * 60 * 1000);
  _pruneAskStoreInterval.unref();

  // Waiter-liveness reaper: resolves short-poll asks whose hook process (ask-bridge)
  // died without notifying us (e.g. AskUserQuestion declined at the CLI → SIGTERM).
  // Keys on waiter liveness, never on wall-clock ask age — the "GUI effectively
  // no-timeout" contract is untouched. See server/lib/ask/ask-reaper.js.
  const _reaperDeps = {
    pendingAskHooks,
    shortPollListeners,
    askWaiterLastPoll,
    markCancelled: askStoreMarkCancelled,
    loadAskStore: askStoreLoad,
    notifyShortPollCancel: _notifyShortPollCancel,
    // terminalWss is assigned later in startServer — resolve at call time via closure.
    broadcastCancelled: (id, reason) => {
      if (!terminalWss) return;
      const cmsg = JSON.stringify({ type: 'ask-hook-cancelled', id, reason });
      terminalWss.clients.forEach((c) => {
        if (c.readyState === 1) try { c.send(cmsg); } catch {}
      });
    },
    notifyParentPending: _notifyParentPending,
  };
  const _reaperState = { lastSweepAt: Date.now() };
  _askReaperTimer = setInterval(() => {
    reapDeadAskWaiters(_reaperDeps, _reaperState).catch(() => {});
  }, ASK_WAITER_REAP_INTERVAL_MS);
  _askReaperTimer.unref();
  // One-shot boot sweep for disk-only orphans left by a previous server process.
  // Delayed one liveness window so a bridge that survived our restart can re-poll
  // and prove ownership first; skipped when another cc-viewer instance is running.
  // Also skipped entirely under custom CCV_START_PORT/CCV_MAX_PORT: the lsof scan
  // covers only OUR range, so an instance on a different custom range would be
  // invisible and its live asks could be falsely swept. The memory-owned reaper
  // and the ApprovalModal fallback UI still cover orphans in that setup.
  const _customPortRange = !!(process.env.CCV_START_PORT || process.env.CCV_MAX_PORT);
  const _bootTime = Date.now();
  if (!_customPortRange) {
    _askOrphanSweepTimer = setTimeout(() => {
      sweepOrphanedDiskAsks({
        ..._reaperDeps,
        bootTime: _bootTime,
        ownPid: process.pid,
        portRange: [START_PORT, MAX_PORT],
        // Async on purpose: a wedged lsof would otherwise block the event loop
        // (and every in-flight request) for up to the full timeout.
        lsofImpl: async (cmd) => (await execAsync(cmd, { timeout: 2000, encoding: 'utf-8' })).stdout,
      }).catch(() => {});
    }, ASK_WAITER_LIVENESS_MS);
    _askOrphanSweepTimer.unref();
  }

  // 通过插件 hook 获取 HTTPS 证书选项
  let httpsOptions = null;
  try {
    const httpsResult = await runWaterfallHook('httpsOptions', {});
    httpsOptions = (httpsResult.pfx || httpsResult.cert) ? httpsResult : null;
  } catch (err) {
    console.error('[CC Viewer] httpsOptions hook error:', err.message);
  }

  const useHttps = !!httpsOptions;
  const protocol = useHttps ? 'https' : 'http';
  serverProtocol = protocol;
  if (useHttps) console.error('[CC Viewer] HTTPS mode enabled via plugin hook');

  return new Promise((resolve, reject) => {
    function tryListen(port) {
      if (port > MAX_PORT) {
        console.error(t('server.portsBusy', { start: START_PORT, end: MAX_PORT }));
        resolve(null);
        return;
      }

      // 先检测 127.0.0.1:port 是否已被占用（避免 0.0.0.0 和 127.0.0.1 绑定不冲突的问题）
      const probe = createConnection({ host: '127.0.0.1', port });
      probe.on('connect', () => {
        probe.destroy();
        tryListen(port + 1); // 端口已被占用，尝试下一个
      });
      probe.on('error', () => {
        probe.destroy();
        // 端口空闲，绑定
        let currentServer;
        if (useHttps) {
          try {
            currentServer = createHttpsServer(httpsOptions, handleRequest);
          } catch (err) {
            console.error('[CC Viewer] HTTPS server creation failed, falling back to HTTP:', err.message);
            currentServer = createServer(handleRequest);
            serverProtocol = 'http';
          }
        } else {
          currentServer = createServer(handleRequest);
        }

        currentServer.listen(port, HOST, () => {
          server = currentServer;
          actualPort = port;
          // 整段异步启动逻辑包进 fire-and-forget try-catch(PR#128)：端口已绑定、cli.js 的
          // 端口轮询即将放行并继续 spawnClaude——此后任何 await 拒绝(setupTerminalWebSocket /
          // runParallelHook / startBridge)都不能变成 unhandled rejection 打死进程；
          // resolve(server) 必达。
          (async () => {
          try {
          // 把服务端 i18n 的 currentLang 同步成用户在 UI 配置的语言（preferences.lang）。
          // 否则服务端 t() 恒为默认 'zh'——DingTalk 桥接的系统提示、登录页回落语言都不跟随配置。
          // setLang 自带 locale 校验，非法/缺失值回落 en，读 prefs 失败也安全跳过。
          try {
            if (existsSync(getPrefsFile())) {
              const _prefs = JSON.parse(readFileSync(getPrefsFile(), 'utf-8'));
              if (_prefs.lang) setLang(_prefs.lang);
            }
          } catch { /* 读 prefs 失败就保持默认语言 */ }
          // CCV_BASE_URL / CCV_BASE_PATH config validation: an invalid CCV_BASE_URL falls
          // back to the legacy var with a warning; when both are set CCV_BASE_URL wins with
          // a notice; the legacy CCV_BASE_PATH missing-leading-'/' warning is kept (only when
          // not overridden by CCV_BASE_URL). Placed AFTER setLang so the warning language
          // follows the user's configured locale.
          const _baseCfg = resolveBaseConfig();
          {
            if (_baseCfg.source !== 'baseUrl') {
              const _bpCheck = validateBasePath(process.env.CCV_BASE_PATH);
              if (_bpCheck.warning) console.warn(t(_bpCheck.warning, { value: process.env.CCV_BASE_PATH }));
            }
            if (_baseCfg.warning) console.warn(t(_baseCfg.warning, { value: _baseCfg.warningValue }));
          }
          // interceptor.js runs in this same process (via proxy.js → setupInterceptor).
          // Inject live-port via module-level setter instead of process.env to avoid
          // polluting env of child_process.spawn descendants (Bash tools / MCP / Electron tabs).
          setLivePort(port, serverProtocol);
          // 自动打开/serverStarted hook 用的 URL 也要带反代前缀（与启动打印一致）
          const url = `${serverProtocol}://127.0.0.1:${port}${_baseCfg.basePath}`;
          // CCV_BASE_URL with a host: the public URL shown to the outside (QR/share/External
          // line). At startup there is no request context, so the scheme is the explicit
          // value or https by default (X-Forwarded-Proto is only available per request, in
          // /api/local-url). Must carry ?token= — under the default token auth a remote link
          // without it is a 403 dead link.
          const externalUrl = externalUrlFromConfig(_baseCfg, { token: ACCESS_TOKEN });
          const openUrl = externalUrl || url;
          if (!isCliMode) {
            console.error(t('server.started'));
            console.error(t('server.startedLocal', { protocol: serverProtocol, port, basePath: _baseCfg.basePath }));
            const _ips = getAllLocalIps();
            for (const _ip of _ips) {
              console.error(t('server.startedNetwork', { protocol: serverProtocol, ip: _ip, port, basePath: _baseCfg.basePath, token: ACCESS_TOKEN }));
            }
            if (externalUrl) console.error(t('server.startedExternal', { url: externalUrl }));
            if (authConfig.enabled) {
              if (authConfig.password === '') console.error(t('server.passwordEmptyWarn'));
              else console.error(t('server.passwordActive', { password: authConfig.password }));
            }
          }
          // v2.0.69 之前的版本会清空控制台，自动打开浏览器确保用户能看到界面
          // L7 sandbox: suppressed under tests / CCV_NO_OPEN=1 (see findcc.js).
          try {
            const ccPkgPath = join(NODE_MODULES, '@anthropic-ai', 'claude-code', 'package.json');
            const ccVer = JSON.parse(readFileSync(ccPkgPath, 'utf-8')).version;
            const [maj, min, pat] = ccVer.split('.').map(Number);
            if ((maj < 2 || (maj === 2 && min === 0 && pat < 69)) && !isBrowserOpenSuppressed()) {
              // spawn with an argv array bypasses the shell: the '?token='/'{token}' in the
              // URL is never shell-expanded or word-split; on Windows `start` is a cmd.exe
              // builtin whose second arg '""' is the title placeholder (otherwise the URL is
              // treated as the title).
              let child;
              if (platform() === 'win32') {
                child = spawn('cmd.exe', ['/c', 'start', '""', openUrl], { stdio: 'ignore', detached: true, windowsHide: true });
              } else {
                child = spawn(platform() === 'darwin' ? 'open' : 'xdg-open', [openUrl], { stdio: 'ignore', detached: true, windowsHide: true });
              }
              // headless/容器环境可能无 xdg-open/open/start → spawn 异步 error 事件需兜底
              child.on('error', () => {});
              child.unref();
            }
          } catch { }
          // 工作区模式下延迟到选择工作区后再启动监听
          if (!isWorkspaceMode) {
            readModelContextSize(); // Cache model→size mapping at startup
            startLogWatch();
            startStatsWorker();
            startStreamingStatusTimer();
            // wire-v2 S8: resume an unfinished migration (see initPostLaunch)
            try { if (_projectName) maybeResumeConvert(LOG_DIR, _projectName); } catch (err) { console.error('[CC Viewer] wire-v2 convert resume failed:', err.message); }
          }
          // CLI 模式下启动 WebSocket 服务 (必须 await，否则插件 hook 拿不到 upgrade listeners)
          if (isCliMode) {
            await setupTerminalWebSocket(currentServer);
          }
          // Scheduled tasks: only a CLI-mode process that is NOT an IM worker runs the
          // scheduler (an IM worker shares LOG_DIR but has no resident session to inject
          // into — review P0-1). A workspace-management/static viewer process never does.
          if (isCliMode && !process.env.CCV_IM_PLATFORM) {
            await _initScheduledTasks();
          }
          // Install the unified upgrade router (all modes): plugin service WS prefixes + registered terminal/mux.
          // Install after createServer and before the first request to close the upgrade gap.
          installUpgradeRouter(currentServer);
          // Service plugin lifecycle: spawn -> probe -> mount -> activate (3s grace; slow plugins continue in background)
          try {
            await pluginRuntime.onServerStarted({
              logDir: LOG_DIR,
              port, host: HOST,
              basePath: _baseCfg.basePath,
              protocol: serverProtocol,
              token: ACCESS_TOKEN,
              internalToken: INTERNAL_TOKEN,
              httpServer: currentServer,
              pty: null,
              interactions: null,
              isStopping: () => _isStopping,
            });
          } catch (err) {
            reportSwallowed('server.plugin-start', err);
          }
          // 通知插件服务器已启动
          let ptyApi = null;
          if (isCliMode) {
            const pm = await import('./pty-manager.js');
            ptyApi = {
              writeToPty: pm.writeToPty,
              writeToPtySequential: pm.writeToPtySequential,
              getPtyState: pm.getPtyState,
              getOutputBuffer: pm.getOutputBuffer,
              onPtyData: pm.onPtyData,
            };
          }
          const interactions = _buildPluginInteractions();
          // Feed pty/interactions to activated service plugins (activate runs before ptyApi exists, so null first)
          try { pluginRuntime._enrichContext({ pty: ptyApi, interactions }); } catch (err) { reportSwallowed('server.plugin-enrich', err); }
          await runParallelHook('serverStarted', {
            port, host: HOST, url, ip: getLocalIp(),
            token: ACCESS_TOKEN, protocol: serverProtocol,
            httpServer: currentServer, pty: ptyApi,
            interactions,
          });
          // IM adapters no longer run in the main ccv. Each STARTED IM runs as an independent,
          // detached worker process (im-process-manager). The IM worker boots its own bridge in
          // cli.js (Pi harness) after session init — starting it here would race inbound messages.
          // MAIN ccv (no CCV_IM_PLATFORM): connect NOTHING in-process. The start state is in-memory
          // (not persisted), so on boot we ADOPT already-alive detached workers into the runtime
          // state for truthful status — we never auto-spawn (a stopped IM stays stopped).
          if (isCliMode && !process.env.CCV_IM_PLATFORM) {
            // 主 ccv：先 stopAll（无在进程实例时为 no-op，防御升级残留）再认养存活 worker，
            // 杜绝"旧在进程连接 + 新 detached worker"同时连同一机器人导致丢/重消息。
            try { await imCore.stopAll(); } catch { /* no in-process instances */ }
            imProcMgr.reconcileImProcesses().catch((e) => console.error('[CC Viewer] IM reconcile failed:', e?.message || e));
            // Resident supervisor: restart workers that die / hang / exhaust bridge self-heal.
            // Idempotent; unref'd timer so it never holds the event loop open.
            imProcMgr.startImSupervisor();
          }
          // L2: 裸续接检测(transcript 在写但请求未经 ccv → 提示注入丢失)。仅 CLI 模式
          // (面板场景);检测失败只退化为不提示,绝不影响启动。
          if (isCliMode) {
            try {
              const { startResumeWatchdog } = await import('./lib/resume-watchdog.js');
              startResumeWatchdog({
                cwd: process.env.CCV_PROJECT_DIR || process.cwd(),
                onHit: (hit) => {
                  try { sendEventToClients(clients, 'resume_bypassed', { uuid: hit.uuid, ts: Date.now() }); }
                  catch (e) { reportSwallowed('resume-watchdog.notify', e); }
                },
              });
            } catch (e) { reportSwallowed('resume-watchdog.start', e); }
          }
          resolve(server);
          } catch (err) {
            console.error('[CC Viewer] server start callback error:', err?.message || err);
            try { resolve(server); } catch { /* already settled */ }
          }
          })();
        });

        currentServer.on('error', (err) => {
          if (err.code === 'EADDRINUSE') {
            tryListen(port + 1);
          } else {
            reject(err);
          }
        });
      });
    }

    tryListen(START_PORT);
  });
}

// Plugin interactions object (shared definition for the serverStarted hook and service activate ctx;
// drift would hand service plugins a capability subset).
function _buildPluginInteractions() {
  return {
    getPendingPerms: () => [...pendingPermHooks.entries()].map(([id, e]) => ({ id, toolName: e.toolName, input: e.input, createdAt: e.createdAt })),
    resolvePerm: (id, decision, allowSession) => {
      const entry = pendingPermHooks.get(id);
      if (!entry) return false;
      clearTimeout(entry.timer);
      if (entry.auto?.timer) clearTimeout(entry.auto.timer);
      pendingPermHooks.delete(id);
      try {
        if (!entry.res.headersSent) {
          entry.res.writeHead(200, { 'Content-Type': 'application/json' });
          entry.res.end(JSON.stringify({ decision }));
        }
      } catch {}
      if (terminalWss) {
        const rmsg = JSON.stringify({ type: 'perm-hook-resolved', id });
        terminalWss.clients.forEach((c) => { if (c.readyState === 1) try { c.send(rmsg); } catch {} });
      }
      return true;
    },
    getPendingAsks: () => [...pendingAskHooks.entries()].map(([id, e]) => ({ id, questions: e.questions, createdAt: e.createdAt })),
    resolveAsk: (id, answers) => {
      const entry = pendingAskHooks.get(id);
      if (!entry) return false;
      const { res: hookRes, timer } = entry;
      clearTimeout(timer);
      if (entry.auto?.timer) clearTimeout(entry.auto.timer); // hosting timer must not fire post-resolve
      pendingAskHooks.delete(id);
      _persistAskDelete(id);
      try {
        if (!hookRes.headersSent) {
          hookRes.writeHead(200, { 'Content-Type': 'application/json' });
          hookRes.end(JSON.stringify({ answers }));
        }
      } catch {}
      if (terminalWss) {
        const rmsg = JSON.stringify({ type: 'ask-hook-resolved', id });
        terminalWss.clients.forEach((c) => { if (c.readyState === 1) try { c.send(rmsg); } catch {} });
      }
      _notifyParentPending({ type: 'ask-hook-resolved', id });
      return true;
    },
    resolveSdkApproval: (...args) => _sdkResolveApproval?.(...args),
  };
}

// Unified upgrade router: plugin service WS prefixes + registered terminal/mux handlers. Installed
// once per httpServer (_upgradeRouterInstalled), early in the listen callback, eliminating the
// "upgrade requests before setup" gap. The sync section is one try/catch; async handlers guard
// themselves (plugin-proxy never rejects). Auth and Host checks run before route matching;
// a miss always destroys the socket (same as before).
// The route table is per-httpServer state (httpServer._ccvUpgradeRoutes): after stop->start the new
// server gets an empty table and re-registers; handler closures always reference the current wss/streamMux
// (a module-level table kept the closed first-generation wss - 2026-10-22 review found /ws/terminal 503 after stop->start).
function installUpgradeRouter(httpServer) {
  if (!httpServer || httpServer._ccvUpgradeRouterInstalled) return;
  httpServer._ccvUpgradeRouterInstalled = true;
  // Initialize only when no table exists yet - setupTerminalWebSocket may have registered first
  // (setup runs before installUpgradeRouter in the listen callback); unconditional assignment clears
  // registered routes (2026-10-22: all terminal/mux routes were destroyed).
  if (!httpServer._ccvUpgradeRoutes) httpServer._ccvUpgradeRoutes = [];
  httpServer.on('upgrade', (req, socket, head) => {
    try {
      // Upgrades bypass handleRequest, so basePath is stripped independently (same helper as
      // HTTP). Literal braces need no pre-handling: new URL already encodes them in the
      // pathname, and stripBasePath matches the wire form.
      const bp = resolveBaseConfig().basePath;
      const wsUrl = safeParseRequestUrl(req);
      if (!wsUrl) { socket.destroy(); return; }
      const pathname = stripBasePath(wsUrl.pathname, bp);
      // Same auth as HTTP (WS upgrades previously ignored tokens entirely - a remote-terminal hole).
      // Compute isLocal explicitly here (same three-way check as handleRequest); WS is never an HTML request.
      const wsRemoteIp = req.socket.remoteAddress;
      const wsIsLocal = wsRemoteIp === '127.0.0.1' || wsRemoteIp === '::1' || wsRemoteIp === '::ffff:127.0.0.1';
      const wsAuth = decideAuth({
        isStaticAsset: false,
        pathname,
        isLocal: wsIsLocal,
        urlToken: wsUrl.searchParams.get('token'),
        cookieToken: parseCookies(req.headers.cookie).ccv_auth,
        accessToken: ACCESS_TOKEN,
        enabled: authConfig.enabled,
        password: authConfig.password,
        passwordUnreadable: authConfig.passwordUnreadable,
        wantsHtml: false,
      });
      if (wsAuth.action !== 'allow') {
        socket.destroy();
        return;
      }
      // Upgrades previously skipped the Host check (HTTP had it); now share the same allowlist.
      // Leave one diagnostic line on rejection - a silent destroy is nearly undebuggable behind proxies that rewrite only HTTP Host.
      const hostDenied = checkHostAllowed(req.headers.host);
      if (hostDenied) {
        reportSwallowed('server.upgrade-host', new Error(`ws upgrade rejected by host allowlist: ${hostDenied.host}`));
        socket.destroy();
        return;
      }
      // Same-origin guard: loopback sockets do not prove the browser page behind them is
      // ours. A cross-site page riding the user's token cookie must not open terminal/mux
      // or plugin-service WebSockets. CLI/native clients send no Origin and stay allowed.
      if (!isSameOriginBrowserRequest(req, wsUrl)) {
        reportSwallowed('server.upgrade-origin', new Error(`ws upgrade rejected by origin check: ${req.headers.origin || '<none>'}`));
        socket.destroy();
        return;
      }
      wsUrl.pathname = pathname;
      // 1) Service plugin prefixes (mount-table match; a miss falls through)
      if (pluginRuntime.tryProxyUpgrade(req, socket, head, wsUrl)) return;
      // 2) Registered built-in WS routes (terminal/scratch/mux; only present after setup in CLI mode)
      for (const route of httpServer._ccvUpgradeRoutes) {
        if (route.match(pathname)) {
          route.handle(req, socket, head, wsUrl);
          return;
        }
      }
      socket.destroy();
    } catch (err) {
      reportSwallowed('server.upgrade-router', err);
      try { socket.destroy(); } catch { /* noop */ }
    }
  });
}

function registerUpgradeRoute(httpServer, name, match, handle) {
  const routes = httpServer._ccvUpgradeRoutes || (httpServer._ccvUpgradeRoutes = []);
  const existing = routes.findIndex(r => r.name === name);
  // Same-name override: after stop->start the handler closure must point at the new wss/streamMux
  if (existing >= 0) routes[existing] = { name, match, handle };
  else routes.push({ name, match, handle });
}

async function setupTerminalWebSocket(httpServer) {
  try {
    const { WebSocketServer } = await import('ws');
    const { writeToPty, writeToPtySequential, writeToPtyFor, writeToPtySequentialFor, resizePty, onPtyData, onPtyExit, onPtyInput, getPtyState, getPtyKind, getPtyKindFor, getOutputBuffer, getCurrentWorkspace, spawnShell, findSafeSliceStart, attachPtyFor, listLivePtys } = await import('./pty-manager.js');
    const {
      spawnScratch,
      writeScratch,
      resizeScratch,
      killScratch,
      onScratchData,
      onScratchExit,
      getScratchState,
      getScratchOutputBuffer,
      getScratchShellBasename,
      getScratchPtyCount,
      getScratchPtyCountForCwd,
      hasScratchPty,
    } = await import('./scratch-pty-manager.js');
    const { loadWorkspaces } = await import('./workspace-registry.js');
    const { resolveViewRoot } = await import('./lib/view-root.js');
    const SCRATCH_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
    // Per-workspace cap = 2x the client's tab cap (8), same semantics as the old global
    // 16 for single-workspace use. Hidden workspaces keep their PTYs alive by design
    // (per-workspace tab groups restore on switch-back), so the global bound must be
    // larger yet finite — each entry is a real shell process.
    const MAX_SCRATCH_PTYS_PER_CWD = 16;
    const MAX_SCRATCH_PTYS_TOTAL = 64;
    _writeToPty = writeToPty;
    _onPtyData = onPtyData;
    // Resolve an anchor's ABSOLUTE cwd (restart-stable) so restored prompts can be matched to
    // the right workspace even when two projects share a basename (`/a/work` vs `/b/work`).
    // Used by the case① target probes and the prompt-restore matcher (cwdForAnchor).
    function _anchorCwd(anchor) {
      if (!anchor || typeof anchor !== 'object') return undefined;
      if (typeof anchor.cwd === 'string' && anchor.cwd) return anchor.cwd;
      if (anchor.instanceKey) {
        const rec = listLivePtys().find((p) => p.instanceKey === anchor.instanceKey);
        if (rec && rec.cwd) return rec.cwd;
      }
      if (anchor.project) {
        const rec = listLivePtys().find((p) => p.ptyKind === 'claude' && projectKeyForCwd(p.cwd) === anchor.project);
        if (rec && rec.cwd) return rec.cwd;
      }
      return undefined;
    }
    // Exact-only variant: returns a cwd ONLY when it is unambiguous (an explicit
    // anchor.cwd, or a live record resolved via instanceKey) — never the
    // project-name fallback, which picks the FIRST live same-basename record and
    // can hit a foreign workspace. Use this for a MUTATING consumer (queue-suppress
    // clear); the read-only probes use the lenient _anchorCwd above (review P2).
    function _anchorCwdExact(anchor) {
      if (!anchor || typeof anchor !== 'object') return undefined;
      if (typeof anchor.cwd === 'string' && anchor.cwd) return anchor.cwd;
      if (anchor.instanceKey) {
        const rec = listLivePtys().find((p) => p.instanceKey === anchor.instanceKey);
        if (rec && rec.cwd) return rec.cwd;
      }
      return undefined;
    }
    // Chat-composer busy queue (terminal-hidden PTY mode): holds Enter-while-busy messages
    // and injects them via the same write path the IM bridge uses. SDK mode has no PTY —
    // sdk-manager owns its own queue there, so init is skipped entirely.
    if (!isSdkMode) {
      chatQueue.initChatQueue({
        // A user can type while a busy retry is still outside the PTY queue.
        onPtyInput: listener => onPtyInput(instanceKey => {
          if (!instanceKey) return;
          autoCompaction.cancel({ instanceKey }, 'user-input');
          listener(instanceKey);
        }),
        isAutoTargetLive: anchor => {
          const target = listLivePtys().find(pty => pty.instanceKey === anchor.instanceKey);
          if (!target || target.ptyKind !== 'claude' || target.sessionId !== anchor.sessionId ||
              normalizeSessionCwd(target.cwd) !== normalizeSessionCwd(anchor.cwd) ||
              projectKeyForCwd(target.cwd) !== anchor.project) return false;
          const sc = _autoPtyScope(anchor);
          const key = scopeKeyOf(sc.project, sc.instance);
          const tag = _turnSessionIdByScope.get(key);
          // The bound bucket can be shared by twins. Never interrupt a sibling.
          return !turnStateFor(key).active || !tag || tag === anchor.sessionId;
        },
        clearTurnActiveFor: anchor => {
          const sc = _autoPtyScope(anchor);
          const tag = _turnSessionIdByScope.get(scopeKeyOf(sc.project, sc.instance));
          if (!tag || tag === anchor.sessionId) _setTurnActive(false, null, sc, 'interrupted');
          _clearTurnActiveForSession(anchor.sessionId, 'interrupted');
        },
        writeToPty,
        writeToPtyFor,
        writeToPtySequential,
        writeToPtySequentialFor,
        getPtyKind,
        isStreaming: () => streamingState.active,
        // Target-scoped busy probes for injectCommand (context compaction): scope the idle check
        // to the ANCHOR's workspace, not the globally-bound one. The scope key MUST be normalized
        // with normalizeProducerScope first — producers fold the BOUND project to the '' bucket
        // (scopeKeyForEntry / _resolveScopeForHookPayload), so a raw `scopeKeyOf(boundName, …)`
        // would read a never-written bucket and report a streaming bound TUI as idle (review P0).
        // NOTE: routes/resume.js's `_scopeBusy` duplicates this probe for the live-processes
        // busy flag, but deliberately EXTENDS it: it is read-only (these two call the lazy
        // bucket-CREATING getters — fine for a mutation-allowed idle check) and additionally
        // reads the PROJECT-LEVEL bucket for an instance-keyed anchor (a hook with no usable
        // instanceKey — e.g. two same-cwd twins without a validated hook key — collapses
        // there). Plan C (2026-12) closed that blind spot for hooks that carry a validated
        // instanceKey — the twin's START now lands `proj\0inst`, which THESE probes hit
        // directly. The residual gap is only for hooks WITHOUT a validated instanceKey
        // (project-level producer bucket, still missed here). Keep the divergence in
        // mind when touching either copy.
        isStreamingFor: (anchor) => {
          if (!anchor || typeof anchor !== 'object') return streamingState.active;
          const p = anchor.project || (anchor.cwd ? projectKeyForCwd(anchor.cwd) : null) || null;
          const inst = (typeof anchor.instanceKey === 'string' && anchor.instanceKey) || null;
          // case①: resolve the anchor cwd (anchors without one get it via _anchorCwd)
          // so a FOREIGN same-basename anchor keeps its instance instead of folding
          // to '' — else the probe would read the BOUND bucket and miss the foreign
          // workspace's own `work\0inst` bucket (review P1-2).
          const boundCwd = process.env.CCV_PROJECT_DIR || process.cwd();
          const sc = normalizeProducerScope({ project: p, instance: inst, cwd: _anchorCwd(anchor) || null }, _projectName || '', boundCwd);
          const direct = scopeKeyOf(sc.project, sc.instance);
          if (streamingStateFor(direct).active === true) return true;
          // Anchor without an instance key (a project-only view of parallel workspaces): the producer
          // writes buckets keyed `project\0instance`, so a project-level direct lookup misses — also scan
          // every active instance bucket under this project.
          if (!sc.instance && sc.project) {
            const prefix = `${sc.project}\0`;
            for (const k of activeStreamingScopes()) { if (k.startsWith(prefix)) return true; }
          }
          return false;
        },
        isTurnActiveFor: (anchor) => {
          if (!anchor || typeof anchor !== 'object') return turnActive.active === true;
          const p = anchor.project || (anchor.cwd ? projectKeyForCwd(anchor.cwd) : null) || null;
          const inst = (typeof anchor.instanceKey === 'string' && anchor.instanceKey) || null;
          const boundCwd = process.env.CCV_PROJECT_DIR || process.cwd();
          const sc = normalizeProducerScope({ project: p, instance: inst, cwd: _anchorCwd(anchor) || null }, _projectName || '', boundCwd);
          const direct = scopeKeyOf(sc.project, sc.instance);
          if (turnStateFor(direct).active === true) return true;
          if (!sc.instance && sc.project) {
            const prefix = `${sc.project}\0`;
            for (const k of activeTurnScopes()) { if (k.startsWith(prefix)) return true; }
          }
          return false;
        },
        getPtyKindFor: (anchor) => getPtyKindFor(anchor),
        hasPendingApproval: () => pendingAskHooks.size > 0 || pendingPermHooks.size > 0,
        hasExternalInjection: () => imCore.anyActiveInjection(),
        hasLivePtyFor: (anchor) => {
          if (!anchor || typeof anchor !== 'object') return undefined;
          if (anchor.instanceKey) return getPtyKindFor({ instanceKey: anchor.instanceKey }) === 'claude';
          if (anchor.project) return listLivePtys().some((pty) => pty.ptyKind === 'claude' && projectKeyForCwd(pty.cwd) === anchor.project);
          return undefined;
        },
        // Resolve an anchor's ABSOLUTE cwd (see _anchorCwd above) so restored
        // prompts match the right workspace.
        cwdForAnchor: (anchor) => _anchorCwd(anchor),
        broadcastWs: (msg, item) => {
          if (msg.type !== 'queue-state') {
            const scope = item?.anchor || msg.scope;
            const { scope: _privateScope, ...publicMsg } = msg;
            broadcastWsMessage(scope ? { ...publicMsg, project: scope.project, instanceKey: scope.instanceKey } : publicMsg);
            return;
          }
          if (!terminalWss) return;
          terminalWss.clients.forEach((client) => {
            if (client.readyState !== 1) return;
            const view = client._ccvViewInstance
              ? { instanceKey: client._ccvViewInstance, project: client._ccvViewProject || undefined }
              : { project: client._ccvViewProject || _projectName || '' };
            const items = chatQueue.getSnapshot(view.project || view.instanceKey ? view : null);
            const project = view.project || _projectName || undefined;
            const instanceKey = view.instanceKey;
            const { scope: _privateScope, ...publicMsg } = msg;
            const payload = { ...publicMsg, items, ...(project ? { project } : {}), ...(instanceKey ? { instanceKey } : {}) };
            try { client.send(JSON.stringify(payload)); } catch (err) { reportSwallowed('chat-queue.client-send', err); }
          });
        },
      });
      // Restore any restart-surviving parked queue from disk. Runs before terminalWss exists,
      // so it does NOT broadcast — the per-client reconnect replay (replayQueueSnapshot) reads
      // getSnapshot(), which now merges the parked items with `restored: true`. Skipped for an IM
      // worker (CCV_IM_PLATFORM): it shares LOG_DIR but owns no PTY composer queue, and must not
      // claim another CLI instance's parked prompts.
      if (!process.env.CCV_IM_PLATFORM) {
        try { chatQueue.hydrateRestoredQueue(); } catch (err) { reportSwallowed('server.queue-hydrate', err); }
      }
    }
    const wss = new WebSocketServer({ noServer: true });
    terminalWss = wss;
    const wssScratch = new WebSocketServer({ noServer: true });

    // /ws/mux dialogue-channel stream mux (WS-mux migration phase B). Each logical stream is
    // served by routes/events.js's serveEventStream — the SAME implementation behind the SSE
    // /events route, so a mux stream produces the identical frame sequence (SSE stays the
    // fallback transport). serveStream takes the sink + the open frame's raw query string,
    // re-parsed through the SAME paramsFromParsedUrl so the two transports never drift.
    const { createStreamMuxServer } = await import('./lib/ws-mux.js');
    streamMux = createStreamMuxServer({
      WebSocketServer,
      serveStream: (sink, qs) => serveEventStream(sink, paramsFromParsedUrl(new URL(`http://x/?${qs || ''}`)), deps),
      reportSwallowed,
    });

    // 多客户端共享 PTY 的尺寸冲突解决：
    // 移动端优先——只要有移动端在线，PTY 始终使用移动端尺寸，
    // PC 端的 resize 仅存储不生效，避免宽屏尺寸导致移动端乱码。
    // PC 端显示窄输出但完全可读，移动端永远不会乱码。
    let activeWs = null;              // 当前活跃的 WebSocket 连接
    const clientSizes = new Map();    // ws → { cols, rows }
    const mobileClients = new Set();  // 移动端连接集合

    // 找到一个在线的移动端并返回其尺寸
    const getMobileSize = () => {
      for (const mws of mobileClients) {
        if (mws.readyState === 1) {
          const size = clientSizes.get(mws);
          if (size) return size;
        }
      }
      return null;
    };

    // Terminal/mux upgrade handlers register into the unified table (installUpgradeRouter runs in all
    // modes; in modes without setup these routes do not exist and a miss destroys - same as before).
    registerUpgradeRoute(httpServer, 'terminal', (p) => p === '/ws/terminal', (req, socket, head, wsUrl) => {
      // Multi-PTY view attach (2026-10): `?project=<name>` pins the freshly
      // connected client to the project it is VIEWING, so the initial
      // state/buffer frames below come from that project's record — not from
      // whatever project happened to spawn last. Unknown/absent project is a
      // silent no-op (single-project behavior unchanged).
      const viewProject = wsUrl.searchParams.get('project');
      // Multi-instance: `&instance=<key>` pins the attach to THAT exact process when a
      // same-cwd project runs two concurrent instances (basename alone is ambiguous).
      const viewInstance = wsUrl.searchParams.get('instance');
      if (viewProject || viewInstance) {
        try { attachPtyFor({ project: viewProject || undefined, instanceKey: viewInstance || undefined }); } catch { }
      }
      // SDK multi-session (2026-10-12): remember this connection's viewed project so
      // broadcastWsMessage can route cwd-tagged SDK frames only to the client(s) watching
      // that workspace. No ?project= → bound view → receives every project (old behavior).
      // Set it directly in THIS upgrade's callback (fires once per connection, so reconnects
      // get re-stamped) — NOT via a one-shot wss.once('connection') listener, which would
      // only ever stamp the FIRST connection and leave every later/reconnected client
      // unstamped (receiving all workspaces' frames).
      wss.handleUpgrade(req, socket, head, (ws) => {
        try { ws._ccvViewProject = viewProject || null; } catch {}
        // Twin-window coherence applies at the initial upgrade too, not just on re-attach:
        // connect precedes the first attach, so without it the null stamp (and the cross-twin
        // frame delivery) persists for the whole pre-poll window.
        try { ws._ccvViewInstance = _cohereAttachInstance(viewProject || null, viewInstance); } catch {}
        wss.emit('connection', ws, req);
      });
    });
    registerUpgradeRoute(httpServer, 'terminal-scratch', (p) => p === '/ws/terminal-scratch', (req, socket, head, wsUrl) => {
      // Validate id: missing/illegal -> destroy (prevents empty/long/special Map keys)
      const scratchId = wsUrl.searchParams.get('id');
      if (!scratchId || !SCRATCH_ID_RE.test(scratchId)) {
        socket.destroy();
        return;
      }
      // Single upgrade hand-off used by the accept and both reject branches below.
      const handOffScratch = () => {
        req.ccvScratchId = scratchId;
        wssScratch.handleUpgrade(req, socket, head, (ws) => {
          wssScratch.emit('connection', ws, req);
        });
      };
      // Multi-project (2026-10-12): ?project=/?instance= pin the scratch shell's cwd to
      // the VIEWED workspace — same resolution as every project-scoped READ route
      // (resolveViewRoot is sync: fs + sync registry read). No params → bound root.
      // Accepted: with no instance and a same-basename twin live, the name path can
      // resolve to the twin's dir (the single-live-PTY rule designed for READ routes);
      // an unresolvable/ambiguous name takes the fatal-toast path below instead, so a
      // wrong-cwd spawn is bounded to that deliberate arbitration, never silent.
      const vr = resolveViewRoot({
        projectParam: wsUrl.searchParams.get('project'),
        instanceParam: wsUrl.searchParams.get('instance'),
        boundCwd: process.env.CCV_PROJECT_DIR || process.cwd(),
        loadWorkspaces,
        listLivePtys,
      });
      if (!vr.ok) {
        // Unresolvable/deleted/ambiguous workspace: do NOT bare-destroy — the client
        // would retry every 2s forever. Complete the upgrade, report once with a fatal
        // toast (client stops reconnecting), then close. Nothing spawns on this path.
        req.ccvScratchReject = vr.error || 'workspace unavailable';
        handOffScratch();
        return;
      }
      // Normalize once: the bound branch of resolveViewRoot returns the root un-normalized,
      // named branches realpathSync — without this the same dir can key two buckets.
      let scratchCwd = vr.root;
      try { scratchCwd = realpathSync(vr.root); } catch { }
      // Hard caps (per-workspace + global) on the ptys Map size (running and
      // exited-not-yet-reaped entries included); an existing id+cwd reconnect is exempt
      // so it can't be locked out by its own still-alive entry. Rejection goes through
      // the same fatal-toast hand-off as a resolve failure (never a bare destroy) so the
      // client stops reconnecting instead of retrying every 2s against a full bucket.
      if (!hasScratchPty(scratchId, { cwd: scratchCwd })
        && (getScratchPtyCount() >= MAX_SCRATCH_PTYS_TOTAL
          || getScratchPtyCountForCwd(scratchCwd) >= MAX_SCRATCH_PTYS_PER_CWD)) {
        req.ccvScratchReject = 'scratch terminal limit reached';
        handOffScratch();
        return;
      }
      req.ccvScratchCwd = scratchCwd;
      handOffScratch();
    });
    registerUpgradeRoute(httpServer, 'mux', (p) => p === '/ws/mux', (req, socket, head) => {
      // Dialogue-channel stream mux. Auth already enforced by decideAuth above (token from
      // ?token= / ccv_auth cookie — tokenInterceptor/appendToken put it on the ws:// URL
      // exactly like /ws/terminal). No socket-level ?project= stamp: each logical stream
      // carries its own scope in its `open` frame (one mux socket serves many workspaces).
      streamMux.handleUpgrade(req, socket, head);
    });

    // 反压状态转换日志（observability：线上排"页面卡"时可直接判断是否触发过反压、几次、积压量）。
    // behind/resume 在持续洪泛下以亚秒级周期振荡，5s 节流防刷屏；timeout 是终态必记。
    // resyncTotal/nudgeSkipped 判别 resync 循环：resync 涨 + skipped 同涨 = nudge 冷却在救；
    // resync 涨 + skipped≈0 = resume 间隔超过冷却期的慢振荡，需更激进策略（如洪泛期禁 nudge）。
    const makeBpLogger = (label, ws) => {
      let behindCount = 0;
      let resyncCount = 0;
      let nudgeSkipped = 0;
      let lastLogAt = 0;
      return (event, buffered) => {
        if (event === 'behind') behindCount++;
        if (event === 'resume') resyncCount++;
        if (event === 'nudge-skip') { nudgeSkipped++; return; }   // 只计数，随下一条节流日志带出
        const now = Date.now();
        if (event !== 'timeout' && now - lastLogAt < 5000) return;
        lastLogAt = now;
        console.warn(`[${label}] ws backpressure ${event}: client=${ws._socket?.remoteAddress || '?'} bufferedAmount=${buffered} behindTotal=${behindCount} resyncTotal=${resyncCount} nudgeSkipped=${nudgeSkipped}`);
      };
    };

    // resync nudge 冷却（CCV_RESYNC_NUDGE_COOLDOWN_MS，0 = 不冷却；详见 lib/resync-nudge-gate.js）
    const RESYNC_NUDGE_COOLDOWN_MS = envIntAllowZero('CCV_RESYNC_NUDGE_COOLDOWN_MS', 3000);
    // 客户端 resync-request 的服务端冷却兜底（客户端 write-queue trim 后自带节流，这里防风暴；
    // 复用 nudge 门实现，0 = 不冷却）
    const RESYNC_REQ_COOLDOWN_MS = envIntAllowZero('CCV_RESYNC_REQ_COOLDOWN_MS', 1000);

    // 洪泛限流器状态日志（与 makeBpLogger 同款 5s 节流，独立实例不共享计数）。
    // Windows 实机排"切主题/大流量卡死"时据此确认 ConPTY 洪泛是否触发、几次、量级。
    // 'rate' 事件 = 直通态 ws 消息率告警（msgsPerSec，计数在 send 闭包），判别消息数风暴。
    const makeFloodLogger = (label, ws) => {
      let floodCount = 0;
      let lastLogAt = 0;
      return (event, bytes) => {
        if (event === 'start') floodCount++;
        // 该日志为 Windows 实机排洪泛卡死的观测点，macOS 下纯噪声，静默（限流逻辑本身不受影响）。
        if (process.platform === 'darwin') return;
        const now = Date.now();
        if (now - lastLogAt < 5000) return;
        lastLogAt = now;
        const metric = event === 'rate' ? 'msgsPerSec' : 'winBytes';
        console.warn(`[${label}] pty flood ${event}: client=${ws._socket?.remoteAddress || '?'} ${metric}=${bytes} floodTotal=${floodCount}`);
      };
    };

    // 直通态消息率计数器工厂：1s 整数桶，桶滚动时超过阈值经 floodLog('rate') 告警（5s 节流兜底）。
    const makeMsgRateCounter = (floodLog, warnAbove = 60) => {
      let count = 0;
      let winStart = 0;
      return () => {
        const now = Date.now();
        if (now - winStart >= 1000) {
          if (count > warnAbove) floodLog('rate', count);
          count = 0;
          winStart = now;
        }
        count++;
      };
    };

    // scratch 终端 WS：极简版，仅承载 input/resize/data/exit + 显式 kill；不掺杂 hook/SDK/preset
    wssScratch.on('connection', async (ws, req) => {
      const id = req.ccvScratchId;
      // Resolve-failure branch from the upgrade handler: report once, close, spawn nothing.
      // The client treats fatal toasts as stop-reconnecting (no 2s retry loop against a
      // deleted/ambiguous workspace).
      if (req.ccvScratchReject) {
        try { ws.send(JSON.stringify({ type: 'toast', message: req.ccvScratchReject, fatal: true })); } catch {}
        try { ws.close(); } catch {}
        return;
      }
      // cwd resolved once at upgrade time; every manager call for this connection uses it
      // so no call site can drift to a different (id-only/STARTUP_CWD) bucket.
      const opts = req.ccvScratchCwd ? { cwd: req.ccvScratchCwd } : undefined;
      // 懒启动 scratch shell（首次连接才 spawn）
      try {
        if (!getScratchState(id, opts).running) {
          await spawnScratch(id, opts);
        }
      } catch (err) {
        try { ws.send(JSON.stringify({ type: 'toast', message: `scratch spawn failed: ${err.message}` })); } catch {}
      }

      const state = getScratchState(id, opts);
      try { ws.send(JSON.stringify({ type: 'state', running: state.running, exitCode: state.exitCode, cwd: state.cwd, shellBasename: getScratchShellBasename() })); } catch {}

      const buffer = getScratchOutputBuffer(id, opts);
      if (buffer) {
        try { ws.send(JSON.stringify({ type: 'data', data: buffer })); } catch {}
      }

      // 反压闸门：写缓冲堆积时停发 data，恢复后用 outputBuffer 快照 resync 追赶
      // （防 Windows ConPTY 洪泛把慢客户端 / server 内存拖垮，详见 lib/ws-backpressure.js）。
      // 快照自身有界：scratch outputBuffer 50KB 滚动截断（scratch-pty-manager.js MAX_BUFFER），
      // behind 期间继续灌也不会撑爆 resync 响应。
      const _bpLog = makeBpLogger('scratch-ws', ws);
      // floodGate 在 bpGate 之后构造（send 闭包依赖 bpGate），onBehind/onResume 经 let 前向引用 reset：
      // resync 快照是唯一真相源，coalescer 残留 pending 不清会把早于快照的旧字节回灌导致画面回退。
      let floodGate = null;
      // 权威快照对齐：bpGate.onResume / floodGate.onTruncate / 客户端 resync-request 三路共用。
      // 调用前须 floodGate.reset()（快照已含 pending 字节，残留会在快照后回灌重复）。
      const sendScratchResync = () => {
        if (ws.readyState !== 1) return;
        try { ws.send(JSON.stringify({ type: 'data-resync', data: getScratchOutputBuffer(id, opts) })); } catch {}
      };
      const resyncReqGate = createResyncNudgeGate({ cooldownMs: RESYNC_REQ_COOLDOWN_MS });
      const bpGate = createBackpressureGate({
        getBufferedAmount: () => ws.bufferedAmount,
        onBehind: (buffered) => {
          _bpLog('behind', buffered);
          floodGate?.reset();
        },
        onResume: (buffered) => {
          _bpLog('resume', buffered);
          floodGate?.reset();
          sendScratchResync();
        },
        onTimeout: (buffered) => {
          _bpLog('timeout', buffered);
          try { ws.terminate(); } catch {}
        },
      });

      // 洪泛限流器：字节率超阈值时按窗口合并 + last-wins 截断（ConPTY 全屏重绘洪泛防卡死，
      // 与 bpGate 互补——bpGate 管慢网络写缓冲，floodGate 管快 LAN 字节率，详见 lib/pty-flood-coalescer.js）
      const _floodLog = makeFloodLogger('scratch-ws', ws);
      const _countMsg = makeMsgRateCounter(_floodLog);
      floodGate = createFloodCoalescer({
        send: (data) => {
          if (ws.readyState === 1 && bpGate.offer()) {
            // send 抛错 = 该条数据永久丢失（流中间挖洞且无路径补发）→ 立即快照对齐兜底
            try { ws.send(JSON.stringify({ type: 'data', data })); } catch { sendScratchResync(); return; }
            _countMsg();
          }
        },
        findSafeSliceStart,
        onFloodStart: (bytes) => _floodLog('start', bytes),
        onFloodEnd: () => _floodLog('end', 0),
        // 洪泛期丢过中段：增量输出流不会自愈，回落直通后用权威快照对齐一次
        onTruncate: (dropped) => {
          _floodLog('truncate', dropped);
          floodGate.reset();
          sendScratchResync();
        },
      });

      const removeDataListener = onScratchData(id, (data) => {
        floodGate.offer(data);
      }, opts);

      const removeExitListener = onScratchExit(id, (exitCode) => {
        if (ws.readyState === 1) {
          try { ws.send(JSON.stringify({ type: 'exit', exitCode })); } catch {}
        }
      }, opts);

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'input') {
            const s = getScratchState(id, opts);
            if (!s.running) {
              try { await spawnScratch(id, opts); } catch {}
            }
            writeScratch(id, msg.data, opts);
          } else if (msg.type === 'resize') {
            resizeScratch(id, msg.cols, msg.rows, opts);
          } else if (msg.type === 'resync-request') {
            // 客户端 write-queue 积压丢弃后请求快照对齐（utils/terminalWriteQueue.js onTrim）
            if (resyncReqGate.shouldNudge()) {
              floodGate.reset();
              sendScratchResync();
            }
          } else if (msg.type === 'kill') {
            // 用户主动关闭 tab：杀 pty（killScratch 内部 ptys.delete 后配额自动释放）；前端会随后 close ws
            killScratch(id, opts);
          }
        } catch {}
      });

      ws.on('close', () => {
        bpGate.dispose();
        floodGate.dispose();
        removeDataListener();
        removeExitListener();
        // The pty itself is deliberately NOT killed (kept for refresh-reconnect and for
        // per-workspace tab-group restore on switch-back); teardown happens via the kill
        // message or /api/workspaces/stop. Cap accounting is driven by the ptys Map size,
        // so no connection set is maintained here.
      });
    });

    wss.on('connection', (ws) => {
      // Per-connection app-level ping (extracted for tests — see attachTerminalWsPing):
      // send-only on purpose; a dead connection is skipped (readyState gate) and the
      // client-side watchdog owns close+reconnect, keeping the historical broadcast
      // semantics (skip non-OPEN, heal on reconnect) unchanged.
      attachTerminalWsPing(ws);

      // 发送当前 PTY 状态
      const state = getPtyState();
      ws.send(JSON.stringify({ type: 'state', ...state }));

      // 发送历史输出缓冲(合并 ws 后 ChatView/TerminalPanel 共享一条;TerminalPanel 需要 buffer 来恢复 xterm,
      // ChatView 自己 _onTerminalWsMessage 不处理 'data',浪费的 send 体积只在初次连接一次)。
      const buffer = getOutputBuffer();
      if (buffer) {
        ws.send(JSON.stringify({ type: 'data', data: buffer }));
      }

      // Replay pending ask-hook 请求：浏览器关 tab 再开（或 ws 重连）时，
      // 让新 ws 立即收到当前 server-side 仍 long-poll 的 ask 列表 + startedAt + 剩余 timeoutMs，
      // 否则前端 askMetaMap 空 → 倒计时不渲染 + lastPendingAskId 派生错。
      // 与上方 HOOK_TIMEOUT 同源（实质无超时）。
      const REPLAY_HOOK_TIMEOUT = ASK_HOOK_TIMEOUT_MS;
      const now = Date.now();
      for (const [id, entry] of pendingAskHooks) {
        const elapsed = now - (entry.createdAt || now);
        const remaining = Math.max(0, REPLAY_HOOK_TIMEOUT - elapsed);
        if (remaining <= 0) continue;
        try {
          ws.send(JSON.stringify({
            type: 'ask-hook-pending',
            id,
            questions: entry.questions,
            startedAt: now,        // 让前端按"还剩 remaining"起算（不是原 createdAt）
            timeoutMs: remaining,  // 剩余可用时间
            // Hosting fields: keep the original absolute autoAnswerAt (do not rebase)
            // so a reconnected client's countdown stays on the server deadline, and a
            // cancelled hosting never re-arms.
            ...replayAskAutoAnswerFields(entry.auto, entry.autoCancelled),
          }));
        } catch {}
      }

      // Replay pending perm-hook 请求(PTY 与 SDK 模式同理):perm 广播原本是一次性的,
      // ws 断连期间打开的审批弹窗在重连后会孤儿化(server 端 long-poll/wait 仍在等,
      // 直到超时 silent deny)。连接时重发,前端 perm 分支按 id 去重,天然幂等。
      for (const [id, entry] of pendingPermHooks) {
        try {
          ws.send(JSON.stringify({
            type: 'perm-hook-pending', id, toolName: entry.toolName, input: entry.input,
            autoApproveAt: entry.autoCancelled ? null : (entry.auto?.autoApproveAt ?? null),
            // 0 = server says OFF (fork-off / npm publish floor — the floor applies at
            // every tier except full auto-approve -2): never let a reconnecting client
            // fall back to its local pref and re-arm a countdown the server disabled.
            autoApproveSeconds: entry.auto?.seconds ?? 0,
            autoCancelled: entry.autoCancelled === true,
          }));
        } catch {}
      }

      // SDK multi-session (2026-10-12): replay frames are per-session too. A reconnected
      // client must only restore the workspace it is VIEWING — otherwise a background
      // workspace's approval/spinner/queue would pop into the foreground. Filter each
      // snapshot by this connection's `_ccvViewProject` (bound view / no ?project= → all).
      const _viewProj = ws._ccvViewProject || null;
      const replayQueueSnapshot = () => {
        const anchor = ws._ccvViewInstance
          ? { instanceKey: ws._ccvViewInstance, project: ws._ccvViewProject || undefined }
          : (ws._ccvViewProject ? { project: ws._ccvViewProject } : (isSdkMode ? null : { project: _projectName || undefined }));
        const items = (isSdkMode && _sdkGetQueueSnapshot)
          ? _sdkGetQueueSnapshot(anchor)
          : chatQueue.getSnapshot(anchor);
        if (!Array.isArray(items)) return;
        const frame = { type: 'queue-state', items };
        if (ws._ccvViewProject || (!isSdkMode && _projectName)) frame.project = ws._ccvViewProject || _projectName;
        if (ws._ccvViewInstance) frame.instanceKey = ws._ccvViewInstance;
        if (_sdkFrameForView(frame)) {
          try { ws.send(JSON.stringify(frame)); } catch (err) { reportSwallowed('queue.replay-send', err); }
        }
      };
      const _sdkFrameForView = (frame) => {
        if (!frame || typeof frame !== 'object') return true;      // no cwd → view-agnostic, replay
        const viewProject = ws._ccvViewProject || null;
        if (!viewProject) return true;                             // bound view → all workspaces
        // The view stamp is a SANITIZED project key (projectKeyForCwd), so compare against the
        // frame's cwd sanitized the same way — a raw basename would silently drop legit frames
        // for space/CJK workspace names.
        const fproj = (typeof frame.cwd === 'string' && frame.cwd) ? (projectKeyForCwd(frame.cwd) || null) : null;
        return !fproj || fproj === viewProject;                    // no-cwd frame → replay; else must match
      };
      const replaySdkPendingApprovals = () => {
        if (!_sdkGetPendingApprovals) return;
        for (const p of _sdkGetPendingApprovals() || []) {
          if (!p || !p.replay || !p.id) continue;
          const payload = { ...p.replay };
          if (!_sdkFrameForView(payload)) continue;
          // The generic replay filter is project-scoped. When an exact instance
          // is selected, require ownership metadata too instead of guessing from cwd.
          if (ws._ccvViewInstance && payload.instanceKey !== ws._ccvViewInstance) continue;
          if (p.kind === 'ask') {
            payload.startedAt = Date.now();
            payload.timeoutMs = p.remainingMs;
            // Hosting fields (autoAnswerAt / autoAnswerSeconds / autoCancelled) come
            // from the sdk-manager snapshot (_getPendingApprovals) — stamp them so a
            // reconnected client restores the server deadline countdown and a
            // cancelled hosting never re-arms.
            payload.autoAnswerAt = p.autoAnswerAt ?? null;
            payload.autoAnswerSeconds = p.autoAnswerSeconds ?? null;
            payload.autoCancelled = p.autoCancelled === true;
          } else {
            // plan/perm: carry the server-side auto-approve deadline so a reconnected
            // client renders the REMAINING time (and a cancelled one never re-arms)
            // instead of restarting a full-length countdown.
            payload.autoApproveAt = p.autoApproveAt ?? null;
            payload.autoCancelled = p.autoCancelled === true;
            if (p.autoApproveSeconds != null) payload.autoApproveSeconds = p.autoApproveSeconds;
          }
          try { ws.send(JSON.stringify(payload)); } catch (err) { reportSwallowed('sdk.approval-replay', err); }
        }
      };

      // Replay SDK 模式 pendings(sdk-manager canUseTool 的 ask/plan/perm):
      // 与上面 perm-hook 同理,但快照来自 sdk-manager(_pendingApprovals)。
      // ask 类带 startedAt/timeoutMs —— 与 ask-hook replay 同款剩余时间重算。
      if (isSdkMode) replaySdkPendingApprovals();

      _replaySlowUpstreams(ws);

      // Replay sdk-init snapshot so a refreshed/reconnected page restores slash-command
      // surface and model info without waiting for the next session.
      if (isSdkMode && _sdkGetInitSnapshot) {
        const initSnap = _sdkGetInitSnapshot();
        if (initSnap && _sdkFrameForView(initSnap)) {
          try { ws.send(JSON.stringify(initSnap)); } catch {}
        }
      }

      // Replay the sdk-skills surface (supportedCommands) so a refreshed page repopulates
      // the `/` skill menu without a fresh init. Anchor by view instance (exact) when stamped,
      // else by view project; an ambiguous same-name project resolves to null → no frame, and
      // the client stays on its /api/skills fallback.
      if (isSdkMode && _sdkGetSkillsSnapshot) {
        const anchor = ws._ccvViewInstance
          ? { instanceKey: ws._ccvViewInstance }
          : (_viewProj ? { project: _viewProj } : null);
        const skillsSnap = anchor ? _sdkGetSkillsSnapshot(anchor) : _sdkGetSkillsSnapshot();
        if (skillsSnap && _sdkFrameForView(skillsSnap)) {
          try { ws.send(JSON.stringify(skillsSnap)); } catch {}
        }
      }

      // Replay the last sdk-session-state frame so a page refreshed mid-turn restores
      // the spinner immediately (sdk-init snapshot parity; null → no frame, client
      // stays at its idle default).
      if (isSdkMode && _sdkGetSessionStateSnapshot) {
        const stateSnap = _sdkGetSessionStateSnapshot();
        if (stateSnap && _sdkFrameForView(stateSnap)) {
          try { ws.send(JSON.stringify(stateSnap)); } catch {}
        }
      }

      // Replay the last sdk-context-usage snapshot so a reconnected panel restores the
      // latest numbers. Anchor by view instance (exact) else view project — same precedence
      // as sdk-skills — and reject a missing/foreign instance when the viewer is pinned to
      // one (context-only filter; other replay frames keep project-level semantics).
      // Null snapshot → no frame, the panel falls back to its HTTP pull.
      if (isSdkMode && _sdkGetContextUsageSnapshot) {
        const cuSnap = sdkContextReplayFrame(_sdkGetContextUsageSnapshot, _viewProj, ws._ccvViewInstance);
        if (cuSnap) {
          try { ws.send(JSON.stringify(cuSnap)); } catch {}
        }
      }

      // Replay the last sdk-mcp-status snapshot (sdk-context-usage parity). A null snapshot
      // sends no frame; the panel then falls back to its HTTP pull.
      if (isSdkMode && _sdkGetMcpStatusSnapshot) {
        const mcpSnap = _sdkGetMcpStatusSnapshot();
        if (mcpSnap && _sdkFrameForView(mcpSnap)) {
          try { ws.send(JSON.stringify(mcpSnap)); } catch {}
        }
      }

      // Replay the authoritative sdk-task table so a refreshed/reconnected client can
      // reconcile its delta-only tracker (the active-agents strip) — a task frame lost in
      // a WS gap is no longer unrecoverable, and a session switch drops the table so the
      // prior session's agents never linger. Unlike the snapshots above, an EMPTY
      // `tasks: []` is authoritative (reconciles the client to "no tasks") and must be
      // sent. Anchor by view instance (exact) else view project — sdk-skills parity. When
      // the anchor resolves to no session at all, synthesize that empty frame for a bound
      // view so the reconcile is not silently lost; an unbound view sends nothing.
      if (isSdkMode && _sdkGetSdkTaskSnapshot) {
        const anchor = ws._ccvViewInstance
          ? { instanceKey: ws._ccvViewInstance }
          : (_viewProj ? { project: _viewProj } : null);
        const taskSnap = anchor ? _sdkGetSdkTaskSnapshot(anchor) : _sdkGetSdkTaskSnapshot();
        const taskFrame = taskSnap || ((ws._ccvViewInstance || ws._ccvViewProject) ? {
          type: 'sdk-task-snapshot',
          ...(ws._ccvViewProject ? { project: ws._ccvViewProject } : {}),
          ...(ws._ccvViewInstance ? { instanceKey: ws._ccvViewInstance } : {}),
          sessionId: null,
          tasks: [],
        } : null);
        if (taskFrame && _sdkFrameForView(taskFrame)) {
          try { ws.send(JSON.stringify(taskFrame)); } catch {}
        }
      }

      // Replay the chat-composer busy queue so a refreshed/reconnected page restores the
      // floating queued-message bubbles (server is the source of truth in both modes).
      replayQueueSnapshot();

      // 兜底重绘标记：claude TUI 在 alternate-screen 下只在收到 SIGWINCH 时重绘整屏。
      // 若前端首次 resize 与 PTY 当前尺寸恰好相等，pty.resize noop 不发 SIGWINCH → 前端空白。
      // 该 ws 收到第一条 resize 时（见 ws.on('message')），抖动 (rows+1) → (rows) 触发 SIGWINCH。
      // 注：仅 PTY 已运行时才需要兜底；shell 不在 alternate-screen 不需要。
      let _needRedrawBootstrap = state.running === true;
      // 加载期免疫补救：claude -c 大会话有数秒加载期，首发 SIGWINCH 若打在 TUI 渲染器
      // 挂载前会被忽略且兜底是一次性的 → 画面空白持续到用户敲键盘。数据感知延迟重试：
      // 连接以来 PTY 零输出（= 画面必然空白）才补发，有数据流过即作罢；ws close 清理。
      let _ptyDataSeen = false;
      const _redrawRetryTimers = [];
      const _nudgeRedraw = () => {
        try {
          if (process.platform !== 'win32') {
            const pid = getClaudePid();
            if (pid && pid !== process.pid) process.kill(pid, 'SIGWINCH');
          }
        } catch {}
      };
      const _armRedrawRetries = () => {
        for (const delay of [2000, 6000]) {
          const t = setTimeout(() => { if (!_ptyDataSeen) _nudgeRedraw(); }, delay);
          t.unref?.();
          _redrawRetryTimers.push(t);
        }
      };

      // 反压闸门：写缓冲堆积时停发 data，恢复后用 outputBuffer 快照 resync 追赶；
      // resync 后强制 claude TUI 全屏重绘，避免洪泛结束于 TUI 静止态时画面停在快照
      // （防 Windows ConPTY 洪泛拖垮慢客户端 / server 内存，详见 lib/ws-backpressure.js）。
      // 快照自身有界：outputBuffer 200KB 滚动截断（pty-manager.js MAX_BUFFER + findSafeSliceStart
      // ANSI 安全起点），behind 期间 PTY 继续灌也不会撑爆 resync 响应。
      const _bpLog = makeBpLogger('terminal-ws', ws);
      // floodGate 前向引用（构造顺序同 scratch 路径）：onBehind/onResume 必清 coalescer
      // pending——resync 快照是唯一真相源，旧 pending 回灌会导致画面回退。
      let floodGate = null;
      // nudge 冷却门：快照每次 resume 无条件发（修复 behind 期间跳发的数据），但重绘 nudge
      // 走冷却——nudge 让 ConPTY 再吐全屏重绘 = 新洪泛燃料，紧 behind→resume 循环里反复
      // nudge 会自我维持（客户端每轮 reset+重放快照 = 永久冻结表象）。详见 lib/resync-nudge-gate.js。
      const nudgeGate = createResyncNudgeGate({ cooldownMs: RESYNC_NUDGE_COOLDOWN_MS });
      const resyncReqGate = createResyncNudgeGate({ cooldownMs: RESYNC_REQ_COOLDOWN_MS });
      // 权威快照对齐：data-resync 快照无条件发，全屏重绘 nudge 走 nudgeGate 冷却。
      // bpGate.onResume / floodGate.onTruncate / 客户端 resync-request 三路共用；
      // 调用前须 floodGate.reset()（快照已含 pending/微合并缓冲字节，残留会在快照后回灌重复）。
      const sendResync = (buffered = 0) => {
        if (ws.readyState !== 1) return;
        try { ws.send(JSON.stringify({ type: 'data-resync', data: getOutputBuffer() })); } catch {}
        if (!nudgeGate.shouldNudge()) { _bpLog('nudge-skip', buffered); return; }
        try {
          if (process.platform !== 'win32') {
            // POSIX：与下方 _needRedrawBootstrap 同款 SIGWINCH 兜底
            const pid = getClaudePid();
            if (pid && pid !== process.pid) process.kill(pid, 'SIGWINCH');
          } else {
            // Windows 无 SIGWINCH：resize 抖动经 ConPTY 通知重绘（恢复路径偶发，闪烁可接受）。
            // 尺寸仲裁与 resize 消息处理一致：移动端优先，否则活跃客户端（activeWs 为 null 时
            // 本 ws 视为所有者）——恢复的 ws 可能是非权威的慢后台 tab，用它自己的尺寸抖动会把
            // 共享 PTY 永久改成它的尺寸、挤掉活跃/移动端画面；无权威尺寸则跳过抖动。
            const mSize = getMobileSize();
            const size = mSize
              || ((activeWs === ws || activeWs === null) ? clientSizes.get(ws) : clientSizes.get(activeWs));
            if (size) {
              resizePty(size.cols, size.rows + 1);
              resizePty(size.cols, size.rows);
            }
          }
        } catch {}
      };
      const bpGate = createBackpressureGate({
        getBufferedAmount: () => ws.bufferedAmount,
        onBehind: (buffered) => {
          _bpLog('behind', buffered);
          floodGate?.reset();
        },
        onResume: (buffered) => {
          _bpLog('resume', buffered);
          floodGate?.reset();
          sendResync(buffered);
        },
        onTimeout: (buffered) => {
          _bpLog('timeout', buffered);
          try { ws.terminate(); } catch {}
        },
      });

      // 洪泛限流器：字节率超阈值时按窗口合并 + last-wins 截断（ConPTY 全屏重绘洪泛防卡死，
      // 与 bpGate 互补——bpGate 管慢网络写缓冲，floodGate 管快 LAN 字节率，详见 lib/pty-flood-coalescer.js）
      const _floodLog = makeFloodLogger('terminal-ws', ws);
      const _countMsg = makeMsgRateCounter(_floodLog);
      floodGate = createFloodCoalescer({
        send: (data) => {
          if (ws.readyState === 1 && bpGate.offer()) {
            // send 抛错 = 该条数据永久丢失（流中间挖洞且无路径补发）→ 立即快照对齐兜底
            try { ws.send(JSON.stringify({ type: 'data', data })); } catch { sendResync(); return; }
            _countMsg();
          }
        },
        findSafeSliceStart,
        onFloodStart: (bytes) => _floodLog('start', bytes),
        onFloodEnd: () => _floodLog('end', 0),
        // 洪泛期丢过中段：安全切片只保证残片不上屏，被截掉的内容对增量 TUI 流
        // （macOS/Linux forkpty）不会自愈——回落直通后用权威快照对齐一次
        onTruncate: (dropped) => {
          _floodLog('truncate', dropped);
          floodGate.reset();
          sendResync();
        },
      });

      // PTY 输出 → WebSocket(合并 ws 后客户端自行按 msg.type 分发,server 端不再 role 过滤)
      const removeDataListener = onPtyData((data) => {
        _ptyDataSeen = true;
        floodGate.offer(data);
      });

      // PTY 退出 → WebSocket
      const removeExitListener = onPtyExit((exitCode) => {
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'exit', exitCode }));
        }
      });

      // WebSocket → PTY
      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          // SDK 模式没有 PTY：PTY 专属消息(input/sequential input/resync/resize)一律 no-op,
          // 否则 'input' 会在无会话时触发 spawnShell() 拉出一个用户看不见的裸 shell。
          // sdk-*/ask-*/perm-*/image-* 等控制消息不受影响。scratch WS 是独立 handler,不受此闸门影响。
          // attach 例外:SDK 模式虽无 PTY 可挂,但 attach 携带的是视图身份变更(chip 切换),
          // 必须刷新该连接的 cwd-路由 stamp,否则广播过滤(_ccvViewProject)停留在旧视图,
          // 新视图的 sdk-session-state/审批/队列帧会被静默丢弃。
          if (msg.type === 'attach') {
            try { ws._ccvViewProject = (typeof msg.project === 'string' && msg.project) || null; } catch {}
            try { ws._ccvViewInstance = _cohereAttachInstance(ws._ccvViewProject, msg.instanceKey); } catch {}
            if (isSdkMode) {
              // Re-attach switched the viewed workspace — re-send that view's sdk-skills
              // surface so the `/` menu isn't stuck on the /api/skills fallback until the next
              // session init. Anchor by the JUST-stamped view instance (exact) else project;
              // ambiguous same-name project yields no frame and the client keeps its fallback.
              // (Must live here, before the return: the PTY attach branch below is unreachable
              // in SDK mode, and _sdkGetSkillsSnapshot is only registered under runSdkMode.)
              if (_sdkGetSkillsSnapshot) {
                const anchor = ws._ccvViewInstance
                  ? { instanceKey: ws._ccvViewInstance }
                  : (ws._ccvViewProject ? { project: ws._ccvViewProject } : null);
                const skillsSnap = anchor ? _sdkGetSkillsSnapshot(anchor) : _sdkGetSkillsSnapshot();
                if (skillsSnap) {
                  // Filter against the freshly-stamped view (NOT the connection-time _viewProj).
                  const fp = (typeof skillsSnap.cwd === 'string' && skillsSnap.cwd) ? (projectKeyForCwd(skillsSnap.cwd) || null) : null;
                  if (!fp || !ws._ccvViewProject || fp === ws._ccvViewProject) {
                    try { ws.send(JSON.stringify(skillsSnap)); } catch { }
                  }
                }
              }
              // View changes use attach rather than a new connection: restore that view's
              // pending approvals too, so a plan/ask/perm cleared on switch-away can be
              // answered after switching back instead of waiting for the server timeout.
              // (Was plan-only; ask/perm were orphaned into a timeout deny on re-attach.
              // The replay helpers already filter by the just-stamped view project+instance,
              // and the frontend dedupes by id, so a full replay never double-opens a modal.)
              replaySdkPendingApprovals();
              // Restore requests that were still waiting when this view disconnected.
              _replaySlowUpstreams(ws);
              // Re-announce the just-viewed workspace's turn state so the spinner / Stop
              // button reflects it immediately (otherwise a long-running turn shows idle
              // until the next state change or heartbeat).
              if (_sdkGetSessionStateSnapshot) {
                const stateAnchor = ws._ccvViewInstance
                  ? { instanceKey: ws._ccvViewInstance }
                  : (ws._ccvViewProject ? { project: ws._ccvViewProject } : null);
                const stateSnap = stateAnchor ? _sdkGetSessionStateSnapshot(stateAnchor) : _sdkGetSessionStateSnapshot();
                if (stateSnap && (!ws._ccvViewInstance || stateSnap.instanceKey === ws._ccvViewInstance)) {
                  try { ws.send(JSON.stringify(stateSnap)); } catch (err) { reportSwallowed('sdk.session-state-replay', err); }
                }
              }
              // Replay the authoritative sdk-task table for the JUST-viewed workspace
              // (skills parity) so switching back to a workspace whose agent is mid-run
              // restores the active-agents strip immediately, and an empty table clears
              // a previously viewed workspace's agents. Anchor AND filter against the
              // freshly-stamped view — _sdkFrameForView closes over the connection-time
              // _viewProj, which is the departing view on a cross-workspace attach.
              if (_sdkGetSdkTaskSnapshot) {
                const taskAnchor = ws._ccvViewInstance
                  ? { instanceKey: ws._ccvViewInstance }
                  : (ws._ccvViewProject ? { project: ws._ccvViewProject } : null);
                const taskSnap = taskAnchor ? _sdkGetSdkTaskSnapshot(taskAnchor) : _sdkGetSdkTaskSnapshot();
                if (taskSnap) {
                  const fp = (typeof taskSnap.cwd === 'string' && taskSnap.cwd) ? (projectKeyForCwd(taskSnap.cwd) || null) : null;
                  if (!fp || !ws._ccvViewProject || fp === ws._ccvViewProject) {
                    try { ws.send(JSON.stringify(taskSnap)); } catch { }
                  }
                }
              }
              replayQueueSnapshot();
              return;
            }
          } else if (isSdkMode && (msg.type === 'input' || msg.type === 'input-sequential'
              || msg.type === 'resync-request' || msg.type === 'resize')) {
            return;
          }
          if (msg.type === 'input') {
            // PTY 已退出时，自动 spawn 交互式 shell
            const state = getPtyState();
            if (!state.running) {
              try {
                await spawnShell();
              } catch {}
            }
            // 发送 input 的客户端成为活跃客户端
            if (activeWs !== ws) {
              activeWs = ws;
              // 切换活跃客户端时，如果有移动端在线则保持移动端尺寸，
              // 否则切换到新活跃客户端的尺寸
              const mSize = getMobileSize();
              if (mSize) {
                resizePty(mSize.cols, mSize.rows);
              } else {
                const size = clientSizes.get(ws);
                if (size) {
                  resizePty(size.cols, size.rows);
                }
              }
            }
            // 拦截连续 Ctrl+C：2秒内连按2次则阻止并提醒，避免误退出 CLI
            // Anchor routing (2026-10-05): a send carries the viewed project's
            // {project, sessionId} so the input lands on that conversation's PTY,
            // not whichever record the global activePtyKey last pointed to. Falls
            // back to the legacy active-targeted write when no anchor is present.
            const _anchor = { project: typeof msg.project === 'string' ? msg.project : undefined, sessionId: typeof msg.sessionId === 'string' ? msg.sessionId : undefined, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined };
            const _write = (data) => (_anchor.project || _anchor.sessionId || _anchor.instanceKey) ? writeToPtyFor(data, _anchor) : writeToPty(data);
            if (msg.data === '\x03') {
              const now = Date.now();
              if (!ws._ctrlCLastTime) ws._ctrlCLastTime = 0;
              if (now - ws._ctrlCLastTime < 2000) {
                ws._ctrlCLastTime = 0;
                try { ws.send(JSON.stringify({ type: 'toast', message: t('ui.terminal.ctrlCBlocked') })); } catch {}
                // 不发送第二次 Ctrl+C 到 PTY
              } else {
                ws._ctrlCLastTime = now;
                _write(msg.data);
              }
            } else {
              _write(msg.data);
            }
          } else if (msg.type === 'input-sequential') {
            // Programmatic sequential input: send chunks one by one, waiting for PTY ACK
            const state = getPtyState();
            if (!state.running) {
              try { await spawnShell(); } catch {}
            }
            const chunks = msg.chunks;
            // 把 client 提供的 seq 透传回去 — 合并 ws 后多个发送方共享一条 ws,
            // 只能靠 client 端按 seq 匹配自己发的请求(client 没传时也兼容,旧客户端不带 seq)。
            const seq = msg.seq;
            // 元素必须全是字符串：非字符串 chunk 的 pty.write 在 setTimeout 上下文抛
            // ERR_INVALID_ARG_TYPE（脱离本 handler 的 try/catch）→ 进程崩溃。入口先拒绝。
            // 统一回 done（含拒绝路径 ok:false）：带 seq 的客户端在等这条，静默丢弃会让它
            // 挂到自身超时。复用同一发送逻辑，无效输入立即回 ok:false。
            const replyDone = (ok) => {
              try {
                const reply = { type: 'input-sequential-done', ok };
                if (seq !== undefined) reply.seq = seq;
                ws.send(JSON.stringify(reply));
              } catch (e) {
                console.warn('[server] input-sequential-done send failed:', e?.message || e);
              }
            };
            if (Array.isArray(chunks) && chunks.length > 0 && chunks.every(c => typeof c === 'string')) {
              const _seqAnchor = { project: typeof msg.project === 'string' ? msg.project : undefined, sessionId: typeof msg.sessionId === 'string' ? msg.sessionId : undefined, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined };
              if (_seqAnchor.project || _seqAnchor.sessionId || _seqAnchor.instanceKey) {
                writeToPtySequentialFor(chunks, replyDone, { settleMs: msg.settleMs || 150 }, _seqAnchor);
              } else {
                writeToPtySequential(chunks, replyDone, { settleMs: msg.settleMs || 150 });
              }
            } else {
              replyDone(false);
            }
          } else if (msg.type === 'resync-request') {
            // 客户端 write-queue 积压丢弃后请求快照对齐（utils/terminalWriteQueue.js onTrim）
            if (resyncReqGate.shouldNudge()) {
              floodGate.reset();
              sendResync();
            }
          } else if (msg.type === 'attach') {
            // Multi-PTY view attach (2026-10): the client switched the main view to
            // another parallel project (chip click / launch / cold-load landing) —
            // re-anchor the shared PTY stream to THAT project's record, then replay
            // its outputBuffer so the terminal paints the right screen immediately.
            // attachPtyFor is idempotent and never spawns/kills; an unknown project
            // degrades to attach-failed with the current view left untouched.
            //
            // KNOWN LIMITATION (documented, pre-existing): the attachment is a single
            // server-wide pointer, not per-connection. Two tabs viewing DIFFERENT
            // projects share it — the last attach wins and the other tab's terminal
            // follows the new project too (its chat view is unaffected: SSE per-project
            // filtering is per-connection). Same-project tabs attach identically →
            // no-op. A per-connection PTY mux is out of scope for this fix.
            const target = typeof msg.project === 'string' ? msg.project : '';
            // Multi-instance: an explicit instanceKey pins the attach to THAT exact process
            // (a same-cwd project's basename alone is ambiguous across two live instances).
            const targetInstance = typeof msg.instanceKey === 'string' ? msg.instanceKey : '';
            let res = null;
            try { res = (target || targetInstance) ? attachPtyFor({ project: target || undefined, instanceKey: targetInstance || undefined }) : null; } catch { res = null; }
            if (res && res.ok) {
              ws._ccvViewProject = target || null;
              ws._ccvViewInstance = _cohereAttachInstance(ws._ccvViewProject, targetInstance);
              replayQueueSnapshot();
              try { ws.send(JSON.stringify({ type: 'attached', project: target, running: res.running, ptyKind: res.ptyKind, exitCode: res.exitCode })); } catch { }
              const snap = getOutputBuffer();
              if (snap) {
                try { ws.send(JSON.stringify({ type: 'data', data: snap })); } catch { }
              }
            } else {
              // The queue belongs to the view, not to a live PTY. A history view or
              // a dead instance still needs its own queue snapshot after re-stamping.
              ws._ccvViewProject = target || null;
              ws._ccvViewInstance = _cohereAttachInstance(ws._ccvViewProject, targetInstance);
              replayQueueSnapshot();
              // Multi-instance: surface an ambiguous project-name attach (with the live
              // candidates) so the client re-issues with an instanceKey instead of silently
              // pinning an arbitrary same-cwd process.
              const reason = (res && res.reason) || 'not-found';
              try { ws.send(JSON.stringify({ type: 'attach-failed', project: target, reason, ...(res && res.candidates ? { candidates: res.candidates } : {}) })); } catch { }
            }
          } else if (msg.type === 'ask-hook-answer') {
            // Client answered AskUserQuestion via hook bridge.
            // New protocol: msg.id required to address one of multiple pending asks.
            // 老协议 fallback（取最老）已废弃 — 多 pending 时会"答错对象"造成串答；
            // 缺 id 直接 WARN 并丢弃，让前端在 console 里看到为什么答案没生效。
            let askAnswered = false;
            let alreadyAnswered = false; // first-write-wins 抢答失败信号
            let askId = msg.id;
            let askEntry = null;
            if (askId) {
              askEntry = pendingAskHooks.get(askId);
            } else {
              console.warn('[server] ask-hook-answer missing id — legacy fallback removed to prevent cross-question mis-routing; ignoring');
            }
            if (askEntry) {
              const { res: hookRes, timer } = askEntry;
              clearTimeout(timer);
              // Client answer wins: destroy the hosting timer so it cannot fire a
              // second, stale auto-answer after the manual one (perm parity :2856).
              if (askEntry.auto?.timer) clearTimeout(askEntry.auto.timer);
              pendingAskHooks.delete(askId);
              // Phase 3: short-poll 模式不立即删 disk —— 落 answered 让 GET listener / disk consume 拿
              if (askEntry.shortPoll) {
                let wrote = false;
                try { wrote = await askStoreMarkAnswered(askId, msg.answers); } catch {}
                if (wrote) {
                  _notifyShortPollAnswer(askId, msg.answers);
                  askAnswered = true;
                } else {
                  // race 边角：进入 handler 时内存 entry 还在，但 disk 已被另一进程 / 之前的 cancel 写过终态。
                  // 不广播 answer，让发起方知道被抢答；hookRes 也按 cancelled 返回让 ask-bridge 走 deny 路径。
                  alreadyAnswered = true;
                  try {
                    if (!hookRes.headersSent) {
                      hookRes.writeHead(200, { 'Content-Type': 'application/json' });
                      hookRes.end(JSON.stringify({ cancelled: true, reason: 'Already answered by another client' }));
                    }
                  } catch {}
                }
              } else {
                _persistAskDelete(askId);
                askAnswered = true;
              }
              if (askAnswered) {
                try {
                  if (!hookRes.headersSent) {
                    hookRes.writeHead(200, { 'Content-Type': 'application/json' });
                    hookRes.end(JSON.stringify({ answers: msg.answers }));
                  }
                } catch {}
              }
            } else if (askId) {
              // server 重启 / 内存 entry 已被清，但 ask-bridge 可能仍在短轮询 disk —— 落 answered。
              // first-write-wins：如果 disk 已被其他 client 抢答（markAnswered 返 false），
              // 不唤醒 listener（让 listener 等到 GET hit disk 拿到真实抢答者答案）—— 自然 idempotent。
              // 给当前 ws 发 ack-already-answered 让前端关 modal、不误覆盖灰态。
              let wrote = false;
              try { wrote = await askStoreMarkAnswered(askId, msg.answers); } catch {}
              if (wrote) {
                _notifyShortPollAnswer(askId, msg.answers);
                askAnswered = true;
              } else {
                alreadyAnswered = true;
              }
            }
            // first-write-wins 抢答失败 → 仅 ack 发起方让其关 modal；不广播给其他 client 防覆盖真实 answer。
            if (alreadyAnswered && askId && ws && ws.readyState === 1) {
              try {
                ws.send(JSON.stringify({
                  type: 'ask-hook-already-answered',
                  id: askId,
                  reason: 'Another client answered first (first-write-wins)',
                }));
              } catch {}
            }
            // Broadcast resolved to other clients so they clear their ask panel
            if (askAnswered && terminalWss) {
              const rmsg = JSON.stringify({ type: 'ask-hook-resolved', id: askId });
              terminalWss.clients.forEach((c) => {
                if (c !== ws && c.readyState === 1) try { c.send(rmsg); } catch {}
              });
            }
            if (askAnswered) _notifyParentPending({ type: 'ask-hook-resolved', id: askId });
            // entry 不在（LRU evicted / 已答 / 跨 client race / 60min 超时）— 给发起方 ack
            // ask-hook-cancelled 让前端关 modal + _pendingFlushQueue 兜底处理（如有 user
            // message 等 ack 待 flush）。行为对齐 ask-cancel handler handled=false 分支语义。
            // 不广播给其他 client（与 ack-cancel handled=false 一致），防误覆盖真实 answer。
            if (!askAnswered && askId) {
              try {
                if (ws && ws.readyState === 1) {
                  ws.send(JSON.stringify({
                    type: 'ask-hook-cancelled',
                    id: askId,
                    reason: 'Ask entry no longer exists (timeout / evicted / already resolved)',
                  }));
                }
              } catch {}
            }
          } else if (msg.type === 'perm-hook-answer') {
            // Permission approval — SDK mode (canUseTool) or PTY mode (hook bridge)
            let permAnswered = false;
            if (isSdkMode && _sdkResolveApproval && msg.id) {
              permAnswered = _sdkResolveApproval(msg.id, msg.allowSession ? { decision: msg.decision || 'allow', allowSession: true } : (msg.decision || 'deny'));
            }
            const hookEntry = !permAnswered && msg.id ? pendingPermHooks.get(msg.id) : undefined;
            if (hookEntry) {
              const { res: hookRes, timer } = hookEntry;
              clearTimeout(timer);
              if (hookEntry.auto?.timer) clearTimeout(hookEntry.auto.timer);
              pendingPermHooks.delete(msg.id);
              permAnswered = true;
              try {
                if (!hookRes.headersSent) {
                  hookRes.writeHead(200, { 'Content-Type': 'application/json' });
                  hookRes.end(JSON.stringify({ decision: msg.decision || 'deny' }));
                }
              } catch {}
            }
            // Broadcast resolved only when an answer was actually processed
            if (permAnswered && terminalWss) {
              const rmsg = JSON.stringify({ type: 'perm-hook-resolved', id: msg.id });
              terminalWss.clients.forEach((c) => {
                if (c !== ws && c.readyState === 1) try { c.send(rmsg); } catch {}
              });
            }
          } else if (msg.type === 'sdk-ask-answer') {
            // AskUserQuestion answer in SDK mode — resolve canUseTool Promise
            if (_sdkResolveApproval && msg.id) {
              _sdkResolveApproval(msg.id, msg.answers);
            }
            // Broadcast resolved to other clients
            if (msg.id && terminalWss) {
              const rmsg = JSON.stringify({ type: 'sdk-ask-resolved', id: msg.id });
              terminalWss.clients.forEach((c) => {
                if (c !== ws && c.readyState === 1) try { c.send(rmsg); } catch {}
              });
            }
            if (msg.id) _notifyParentPending({ type: 'sdk-ask-resolved', id: msg.id });
          } else if (msg.type === 'ask-cancel') {
            // 用户主动取消 AskUserQuestion（或 ChatInputBar 提交新 prompt 时打断 pending ask）。
            // 双模式分流：先查 SDK _pendingApprovals → 再查 Hook pendingAskHooks → 都没有也广播 ack
            // (LRU evicted / plugin-already-resolved / WS 重发等场景兜底，让所有 client modal 同步关掉)。
            // cancelId/Reason 校验：与 toolUseId 同套白名单（≤256 字符 + [a-zA-Z0-9_-]）+ reason ≤500
            // 防恶意/buggy client 塞超长 key 撑大 _pendingApprovals 或塞 1MB reason 打爆 broadcast。
            const rawId = msg.id != null ? String(msg.id) : null;
            const cancelId = validateApprovalId(msg.id);
            if (rawId && !cancelId) {
              console.warn('[server] ask-cancel rejected: invalid id format');
              return;
            }
            const cancelReason = (typeof msg.reason === 'string' ? msg.reason : 'User aborted').slice(0, 500);
            let handled = false;
            // SDK 路径：调 cancelApproval 让 _waitForApproval resolve cancel sentinel
            // (sdk-manager.js canUseTool 检测 sentinel 后返回 { behavior: 'deny', message: cancelReason }
            //  → SDK 包内置 ensureToolResultPairing 兜住 transcript)
            if (cancelId && _sdkCancelApproval) {
              try { handled = _sdkCancelApproval(cancelId, cancelReason) === true; } catch {}
            }
            // Hook 路径：给对应 res 回 200 + { cancelled: true, reason }
            // ask-bridge.js 检测 cancelled 字段后输出 { hookSpecificOutput: { permissionDecision: 'deny', ... } }
            if (!handled && cancelId) {
              const askEntry = pendingAskHooks.get(cancelId);
              if (askEntry) {
                const { res: hookRes, timer } = askEntry;
                if (timer) clearTimeout(timer);
                if (askEntry.auto?.timer) clearTimeout(askEntry.auto.timer);
                pendingAskHooks.delete(cancelId);
                // Phase 3: short-poll 同样要让 disk + listener 知道，否则 ask-bridge 永远收不到 cancelled
                if (askEntry.shortPoll) {
                  try { await askStoreMarkCancelled(cancelId, cancelReason); } catch {}
                  _notifyShortPollCancel(cancelId, cancelReason);
                } else {
                  _persistAskDelete(cancelId);
                }
                handled = true;
                try {
                  if (hookRes && !hookRes.headersSent) {
                    hookRes.writeHead(200, { 'Content-Type': 'application/json' });
                    hookRes.end(JSON.stringify({ cancelled: true, reason: cancelReason }));
                  }
                } catch {}
              } else {
                // 内存无 entry，但 disk 可能有 pending（server 重启后 ask-bridge 重 POST 之前，
                // 浏览器从 /api/pending-asks 看到 disk-only ask 并 Cancel 它）。
                // first-wins：disk 已是终态（如另一 client 抢先 answer）时 markCancelled 返 false，
                // 不能唤醒 listener 用 cancel 覆盖真实 answer —— 让 listener 下次 GET consumeIfFinal
                // 拿到真实 disk 终态自然投递。
                const wrote = await askStoreMarkCancelled(cancelId, cancelReason);
                if (wrote) {
                  _notifyShortPollCancel(cancelId, cancelReason);
                  handled = true;
                } else if (ws && ws.readyState === 1) {
                  // 抢答失败 ack：只给发起方关 modal，不广播防覆盖其他 client 真实 answer。
                  try {
                    ws.send(JSON.stringify({
                      type: 'ask-hook-already-answered',
                      id: cancelId,
                      reason: 'Already resolved by another client',
                    }));
                  } catch {}
                }
              }
            }
            // ack 广播分两档：
            //   - handled=true（真的取消了 SDK 或 Hook entry）→ 广播给所有 client + 通知 parent
            //   - handled=false（LRU evicted / plugin 已答 / 重发等）→ 只 ack 给发起方，不广播
            //     原因：那些场景下其他 client 看到的是 answered 而非 cancelled，广播会让前端
            //     localAskAnswers 误覆盖真实 answer 涂成灰态。发起方自身已经乐观写过，此时
            //     server 的 ack 实际只起"sync 错过的 ack"作用。
            if (cancelId) {
              const cmsg = JSON.stringify({ type: 'ask-hook-cancelled', id: cancelId, reason: cancelReason });
              if (handled && terminalWss) {
                terminalWss.clients.forEach((c) => {
                  if (c.readyState === 1) try { c.send(cmsg); } catch {}
                });
                _notifyParentPending({ type: 'ask-hook-cancelled', id: cancelId });
              } else if (!handled && ws && ws.readyState === 1) {
                // 仅 ack 给发起方，让其前端 _waitingCancelAck flush user message
                try { ws.send(cmsg); } catch {}
              }
            }
          } else if (msg.type === 'sdk-plan-auto-cancel') {
            // Cancellation stops the automatic timers on every viewer AND the
            // server-side fallback timer. It is not an approval/denial: the plan
            // remains pending for manual review; the cancelled state is replayed
            // to fresh clients so they never re-arm the countdown.
            const rawPlanCancelId = msg.id != null ? String(msg.id) : null;
            const planCancelId = validateApprovalId(msg.id);
            if (rawPlanCancelId && !planCancelId) {
              console.warn('[server] sdk-plan-auto-cancel rejected: invalid id format');
              return;
            }
            let handled = false;
            if (planCancelId && _sdkAutoCancelApproval) {
              try { handled = _sdkAutoCancelApproval(planCancelId, 'plan') === true; } catch (err) { reportSwallowed('server.plan-auto-cancel', err); }
            }
            // Legacy relay fallback: no SDK pending matched (PTY-mode senders or a
            // stale id) — keep the old behavior so other clients still stop counting.
            if (!handled && planCancelId) broadcastWsMessage({
              type: 'sdk-plan-auto-cancel', id: planCancelId,
              cwd: msg.cwd || null, project: msg.project || null,
              instanceKey: msg.instanceKey || null,
            });
          } else if (msg.type === 'perm-hook-auto-cancel') {
            // Symmetric to sdk-plan-auto-cancel for permission approvals: destroys the
            // server-side fallback timer (SDK pending or PTY-hook long-poll), keeps the
            // approval pending for a manual decision, and notifies all clients.
            const rawPermCancelId = msg.id != null ? String(msg.id) : null;
            const permCancelId = validateApprovalId(msg.id);
            if (rawPermCancelId && !permCancelId) {
              console.warn('[server] perm-hook-auto-cancel rejected: invalid id format');
              return;
            }
            let permCancelHandled = false;
            if (permCancelId && _sdkAutoCancelApproval) {
              try { permCancelHandled = _sdkAutoCancelApproval(permCancelId, 'perm') === true; } catch (err) { reportSwallowed('server.perm-auto-cancel', err); }
            }
            if (!permCancelHandled && permCancelId) {
              const hookEntry = pendingPermHooks.get(permCancelId);
              if (hookEntry) {
                cancelAutoApproveState(hookEntry);
                permCancelHandled = true;
                if (terminalWss) {
                  const cmsg = JSON.stringify({ type: 'perm-hook-auto-cancel', id: permCancelId });
                  terminalWss.clients.forEach((c) => {
                    if (c.readyState === 1) try { c.send(cmsg); } catch {}
                  });
                }
              }
            }
          } else if (msg.type === 'ask-auto-cancel') {
            // Client cancelled the AskUserQuestion hosting ("取消托管") for ONE ask:
            // destroys the server-side hosting timer (SDK pending or PTY-hook entry),
            // the ask REMAINS pending for a manual answer, and the cancelled state is
            // replayed to fresh clients so they never re-arm the countdown. The global
            // setting is untouched — later asks are still hosted. Never a
            // pending-remove: the ask itself stays open.
            const rawAskAutoCancelId = msg.id != null ? String(msg.id) : null;
            const askAutoCancelId = validateApprovalId(msg.id);
            if (rawAskAutoCancelId && !askAutoCancelId) {
              console.warn('[server] ask-auto-cancel rejected: invalid id format');
              return;
            }
            let askAutoCancelHandled = false;
            let sdkBroadcast = false;
            if (askAutoCancelId && _sdkAutoCancelApproval) {
              try { askAutoCancelHandled = _sdkAutoCancelApproval(askAutoCancelId, 'ask') === true; } catch (err) { reportSwallowed('server.ask-auto-cancel', err); }
              sdkBroadcast = askAutoCancelHandled; // SDK's _autoCancelApproval already broadcast
            }
            if (!askAutoCancelHandled && askAutoCancelId) {
              const hookEntry = pendingAskHooks.get(askAutoCancelId);
              if (hookEntry) {
                askAutoCancelHandled = cancelAskAutoAnswerState(hookEntry);
              }
            }
            // Broadcast a valid id unless the SDK branch already emitted the same frame.
            // The PTY/unknown path always relays: sibling tabs may still be counting down
            // even if this server's entry is already gone (restart / answered elsewhere).
            if (askAutoCancelId && !sdkBroadcast && terminalWss) {
              const cmsg = JSON.stringify({ type: 'ask-auto-cancel', id: askAutoCancelId });
              terminalWss.clients.forEach((c) => {
                if (c.readyState === 1) try { c.send(cmsg); } catch {}
              });
            }
          } else if (msg.type === 'sdk-plan-answer') {
            // Plan approval in SDK mode
            let planAnswered = false;
            if (_sdkResolveApproval && msg.id) {
              planAnswered = _sdkResolveApproval(msg.id, { approve: msg.approve !== false, feedback: msg.feedback || '' }) === true;
            }
            // Broadcast resolved to other clients only when an answer was actually
            // processed — a stale/unknown id must not close other viewers' plan modal.
            if (planAnswered && terminalWss) {
              const rmsg = JSON.stringify({ type: 'sdk-plan-resolved', id: msg.id });
              terminalWss.clients.forEach((c) => {
                if (c !== ws && c.readyState === 1) try { c.send(rmsg); } catch {}
              });
            }
          } else if (msg.type === 'sdk-user-message') {
            // User message in SDK mode — relay to sdk-manager, addressed to the viewed
            // workspace's session (multi-session). msg.project is the workspace basename.
            if (_sdkSendUserMessage && msg.text) {
              const anchor = ((typeof msg.project === 'string' && msg.project) || (typeof msg.instanceKey === 'string' && msg.instanceKey)) ? { project: msg.project, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined } : undefined;
              _sdkSendUserMessage(msg.text, anchor).catch(err => {
                reportSwallowed('server.sdk-send', err);
                // Directed back to the initiator ONLY (a global broadcast would show every
                // viewer a send failure for a message only one of them typed).
                try { ws.send(JSON.stringify({ type: 'sdk-send-failed', reason: err?.code === 'not-delivered' ? 'not-delivered' : 'error', detail: String(err?.message || err), ts: Date.now() })); }
                catch (e2) { reportSwallowed('server.sdk-send-failed-send', e2); }
              });
            }
          } else if (msg.type === 'compact-inject') {
            // Context compaction: after the user agrees via the frontend confirm bar, request injection of `/compact <script>`.
            // Trigger decisions live in the frontend; the server does authoritative idle validation + anchor routing + multi-tab dedup.
            // The compact-inject-done ack goes only to the initiating ws (directed); on success broadcast
            // context-compaction-injected so other tabs close the bar + enter cooldown.
            const reply = (payload) => {
              try { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'compact-inject-done', reqId: payload.reqId, ...payload })); }
              catch (e) { reportSwallowed('server.compact-inject.reply', e); }
            };
            const reqId = (typeof msg.reqId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(msg.reqId)) ? msg.reqId : null;
            const text = typeof msg.text === 'string' ? msg.text.trim() : '';
            const project = (typeof msg.project === 'string' && msg.project) ? msg.project : null;
            const instanceKey = (typeof msg.instanceKey === 'string' && msg.instanceKey) ? msg.instanceKey : null;
            const anchor = (project || instanceKey) ? { project: project || undefined, instanceKey: instanceKey || undefined } : null;
            // Legacy force injection: the only path allowed to inject mid-stream (interrupts the current session). Other sources never inject mid-stream.
            const isForce = msg.force === true;
            if (!reqId || !/^\/compact(\s|$)/.test(text) || text.length > 20000) { reply({ reqId, ok: false, reason: 'bad-text' }); return; }
            if (!anchor) { reply({ reqId, ok: false, reason: 'no-anchor' }); return; }

            // Resolve the target's real identity (broadcast/dedup keys use the resolved value; never echo the raw project — a raw basename
            // for projects containing spaces/CJK would be silently dropped).
            let resolvedProject = project;
            let resolvedInstance = instanceKey;

            if (isSdkMode) {
              const gate = _sdkGetTurnGate ? _sdkGetTurnGate(anchor) : null;
              if (!gate) { reply({ reqId, ok: false, reason: 'session-inactive' }); return; }
              resolvedInstance = gate.instanceKey || instanceKey;
              // Atomic gate: idle + no turn in flight + no pending approval + empty queue; otherwise reply busy so the frontend retries next turn.
              // Legacy force injection skips the idle gate (it exists precisely to interrupt a busy current turn).
              if (!isForce && !gate.idle) { reply({ reqId, ok: false, reason: 'busy' }); return; }
            } else {
              // PTY mode: target liveness precheck (a dead target is rejected immediately, no polling). Use the module-level
              // _ptyGetKindFor/_ptyListLive (pty-manager is wired at init); the WS handler scope
              // has no local destructuring from await import.
              const live = (() => {
                try {
                  if (instanceKey) return _ptyGetKindFor ? _ptyGetKindFor({ instanceKey }) === 'claude' : undefined;
                  if (project) return _ptyListLive ? _ptyListLive().some((pty) => pty.ptyKind === 'claude' && projectKeyForCwd(pty.cwd) === project) : undefined;
                } catch (e) { reportSwallowed('server.compact-inject.liveness', e); }
                return undefined;
              })();
              if (live === false) { reply({ reqId, ok: false, reason: 'target-gone' }); return; }
            }

            // Dedup key: the resolved target identity (project + instanceKey). When project is missing, degrade to the instance key
            // (scopeKeyOf(null, inst) collapses to the BOUND_SCOPE ''); never treat an empty-key badScope as a
            // fake duplicate success (that would make the frontend markInjected + cooldown while nothing was injected).
            const scopeKey = resolvedProject
              ? scopeKeyOf(resolvedProject, resolvedInstance)
              : (resolvedInstance ? `inst:${resolvedInstance}` : null);
            if (!scopeKey) { reply({ reqId, ok: false, reason: 'no-anchor' }); return; }
            const g = compactInjectGuard.tryBegin(scopeKey);
            // In-flight ≠ succeeded: the lock holder may still be polling for idle; if it eventually fails, treating it as duplicate would let
            // this end fake success (nothing injected). In-flight replies busy (retryable); only the success window replies duplicate (review P2-3).
            if (!g.allowed) {
              if (g.inFlight) { reply({ reqId, ok: false, reason: 'busy' }); return; }
              reply({ reqId, ok: true, duplicate: true }); return;
            }

            const finishOk = () => {
              compactInjectGuard.commit(scopeKey);
              reply({ reqId, ok: true });
              // Broadcast so other tabs in the same scope close the bar + enter cooldown (converged by resolved identity).
              try { broadcastWsMessage({ type: 'context-compaction-injected', project: resolvedProject || undefined, instanceKey: resolvedInstance || undefined, ts: Date.now() }); }
              catch (e) { reportSwallowed('server.compact-inject.broadcast', e); }
            };
            const finishFail = (reason) => {
              // busy / failure both release immediately, not occupying the window, allowing genuine retries.
              compactInjectGuard.release(scopeKey);
              reply({ reqId, ok: false, reason });
            };

            if (isSdkMode) {
              // Legacy force injection: enqueue + immediate send-now (once the current turn is interrupted, drain pushes out /compact).
              if (isForce) {
                if (!_sdkForceSendUserMessage) { finishFail('no-deps'); return; }
                try {
                  const result = _sdkForceSendUserMessage(text, { project: resolvedProject || undefined, instanceKey: resolvedInstance || undefined });
                  // force interrupt calls _cancelAllApprovals: broadcast close signals for the cancelled approval popups,
                  // otherwise the popups hang forever (a deleted pending cannot recover via reconnect replay).
                  const cancelled = (result && Array.isArray(result.cancelled)) ? result.cancelled : [];
                  try { _broadcastApprovalCloses(cancelled, 'Force compaction'); } catch (e) { reportSwallowed('server.compact-inject.approval-close', e); }
                  finishOk();
                } catch (err) {
                  reportSwallowed('server.compact-inject.sdk-force', err);
                  if (err && err.code === 'not-delivered') { compactInjectGuard.rollback(scopeKey); finishFail('not-delivered'); }
                  else if (err && err.code === 'busy') { finishFail('busy'); } // dispatch slot occupied: retryable, no fake success
                  else finishFail('error');
                }
                return;
              }
              if (!_sdkSendUserMessage) { finishFail('no-deps'); return; }
              // Ack on ACCEPTANCE — sendUserMessage's promise resolves only when the turn SETTLES
              // (cli.js:987: never await it), so the ack must fire synchronously, not behind it.
              // But an early ROUTING failure surfaces as an immediate rejection (`not-delivered`
              // on a teardown-raced/closed query, thrown at the first await inside the async fn) —
              // map that to a directed failure ack so the client doesn't fake-success + cooldown
              // for a `/compact` that never landed. The guard's success window is likewise rolled
              // back via release() so a real retry isn't deduped for 60s.
              let p;
              try {
                p = _sdkSendUserMessage(text, { project: resolvedProject || undefined, instanceKey: resolvedInstance || undefined });
              } catch (err) {
                reportSwallowed('server.compact-inject.sdk', err);
                finishFail('error');
                return;
              }
              if (p && typeof p.catch === 'function') {
                p.catch((err) => {
                  reportSwallowed('server.compact-inject.sdk', err);
                  if (err && err.code === 'not-delivered') {
                    // Early routing failure: revoke the optimistic ack from just now (close the bar with a failure hint + roll back the dedup window).
                    compactInjectGuard.rollback(scopeKey);
                    reply({ reqId, ok: false, reason: 'not-delivered' });
                  }
                });
              }
              finishOk();
            } else {
              // Legacy force injection (PTY): enqueue + sendNow — write focus-in+ESC to interrupt the current generation,
              // poll for idle, then bracketed-paste /compact. Never a blind write (on failure requeue; frontend ack failure is retryable).
              if (isForce) {
                try {
                  const ptyAnchor = { project: resolvedProject || undefined, instanceKey: resolvedInstance || undefined };
                  const item = chatQueue.enqueue(text, ptyAnchor);
                  if (!item) { finishFail('error'); return; }
                  const started = chatQueue.sendNow(item.id, ptyAnchor);
                  if (started) { finishOk(); return; }
                  // sendNow did not start (slot occupied/external injection): remove the just-enqueued /compact from the queue — otherwise it would be
                  // auto-injected as an ordinary message during a later rescue/drain, chaining duplicate compactions with the frontend's busy retry (ghost item).
                  try { chatQueue.remove(item.id, ptyAnchor); } catch (e) { reportSwallowed('server.compact-inject.pty-force.remove', e); }
                  finishFail('busy'); // retryable, the frontend forces again next turn
                } catch (err) { reportSwallowed('server.compact-inject.pty-force', err); finishFail('error'); }
                return;
              }
              chatQueue.injectCommand(text, { project: resolvedProject || undefined, instanceKey: resolvedInstance || undefined })
                .then((r) => { if (r && r.ok) finishOk(); else finishFail((r && r.reason) || 'error'); })
                .catch((err) => { reportSwallowed('server.compact-inject.pty', err); finishFail('error'); });
            }
            return;
          } else if (msg.type === 'sdk-interrupt') {
            // Stop button in SDK mode — interrupt current turn, keep session alive.
            // Streaming-state reconciliation comes from the wire path (proxy →
            // fetch hook → streamingState → SSE), same as PTY mode; sdk-manager
            // no longer emits its own streaming_status.
            if (isSdkMode && _sdkInterruptTurn) {
              const anchor = ((typeof msg.project === 'string' && msg.project) || (typeof msg.instanceKey === 'string' && msg.instanceKey)) ? { project: msg.project, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined } : undefined;
              const instanceKey = _sdkGetTurnGate?.(anchor)?.instanceKey;
              if (instanceKey) autoCompaction.cancel({ instanceKey }, 'stop');
              const cancelled = _sdkInterruptTurn(anchor) || [];
              _broadcastApprovalCloses(cancelled, 'Turn interrupted');
            } else {
              // sdk-interrupt 收到却没生效：客户端按 props.sdkMode 发了中断，但本端不是 SDK 模式或
              // _sdkInterruptTurn 未由 cli.js 接线（client/server sdkMode 配置漂移）。此时客户端会乐观
              // 切非运行态并等 4s 兜底才翻回，输出仍在流 —— 打日志让这类错配可观测。
              console.warn('[SDK] sdk-interrupt ignored: isSdkMode=%s, handler=%s', isSdkMode, !!_sdkInterruptTurn);
            }
          } else if (msg.type === 'sdk-retry-turn') {
            // Manual [retry] of the last failed (retryable) turn: pushes a synthetic
            // continue instruction instead of resending the user's original message.
            // Refusals go back ONLY to the initiating ws (a global broadcast would show
            // every viewer a reject for an action only one of them took).
            if (isSdkMode && _sdkRetryTurn) {
              const anchor = ((typeof msg.project === 'string' && msg.project) || (typeof msg.instanceKey === 'string' && msg.instanceKey)) ? { project: msg.project, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined } : undefined;
              _sdkRetryTurn(typeof msg.turnId === 'string' ? msg.turnId : null, anchor).then((r) => {
                if (!r || r.ok) return;
                // Echo the view stamps so a user who switched views before the reply
                // lands doesn't see the rejection (and its sdkRetry clear) in the new view.
                try { ws.send(JSON.stringify({ type: 'sdk-retry-state', phase: 'rejected', reason: r.reason || 'unavailable', turnId: msg.turnId || null, project: msg.project, instanceKey: msg.instanceKey, ts: Date.now() })); }
                catch (err) { reportSwallowed('server.sdk-retry-reject', err); }
              }).catch((err) => {
                reportSwallowed('server.sdk-retry-turn', err);
                try { ws.send(JSON.stringify({ type: 'sdk-retry-state', phase: 'rejected', reason: 'unavailable', turnId: msg.turnId || null, project: msg.project, instanceKey: msg.instanceKey, ts: Date.now() })); }
                catch (e2) { reportSwallowed('server.sdk-retry-reject', e2); }
              });
            }
          } else if (msg.type === 'queue-message') {
            // Chat-composer busy-queue enqueue (terminal-hidden PTY mode). These queue-* types
            // are deliberately NOT in the SDK no-op gate above: each branch routes by mode.
            // SDK fallback: the frontend normally still sends sdk-user-message, which
            // self-queues server-side when busy — relay keeps the contract mode-agnostic.
            if (typeof msg.text === 'string' && msg.text) {
              if (isSdkMode) {
                if (_sdkSendUserMessage) {
                  const anchor = ((typeof msg.project === 'string' && msg.project) || (typeof msg.instanceKey === 'string' && msg.instanceKey)) ? { project: msg.project, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined } : undefined;
                  _sdkSendUserMessage(msg.text, anchor).catch(err => {
                    reportSwallowed('server.sdk-queue-relay', err);
                    try { ws.send(JSON.stringify({ type: 'sdk-send-failed', reason: err?.code === 'not-delivered' ? 'not-delivered' : 'error', detail: String(err?.message || err), ts: Date.now() })); }
                    catch (e2) { reportSwallowed('server.sdk-send-failed-send', e2); }
                  });
                }
              } else {
                const _qAnchor = { project: (typeof msg.project === 'string' && msg.project) || _projectName || undefined, sessionId: typeof msg.sessionId === 'string' ? msg.sessionId : undefined, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined };
                const _anchorArg = (_qAnchor.project || _qAnchor.sessionId || _qAnchor.instanceKey) ? _qAnchor : undefined;
                try { chatQueue.enqueue(msg.text, _anchorArg); } catch (err) { reportSwallowed('server.queue-message', err); }
              }
            }
          } else if (msg.type === 'queue-send-now') {
            // Bubble "send now": interrupt the running turn and inject this message first.
            const qid = (typeof msg.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(msg.id)) ? msg.id : null;
            if (qid) {
              if (isSdkMode) {
                if (_sdkSendQueuedNow) {
                  // Multi-session: address the bubble's own workspace (the viewed project), not
                  // the global active session — bubbles are cwd-scoped, the action must match.
                  const qAnchor = ((typeof msg.project === 'string' && msg.project) || (typeof msg.instanceKey === 'string' && msg.instanceKey)) ? { project: msg.project, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined } : undefined;
                  try { _broadcastApprovalCloses(_sdkSendQueuedNow(qid, qAnchor) || [], 'Queued message sent now'); }
                  catch (err) { reportSwallowed('server.queue-send-now', err); }
                }
              } else {
                const qAnchor = { project: typeof msg.project === 'string' ? msg.project : undefined, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined };
                // A restart-survivor bubble is re-anchored to THIS view's live scope so it lands
                // in the conversation the user is looking at (its stored instanceKey is dead).
                try {
                  if (chatQueue.isRestored(qid)) chatQueue.sendRestoredNow(qid, qAnchor);
                  else chatQueue.sendNow(qid, qAnchor);
                } catch (err) { reportSwallowed('server.queue-send-now', err); }
              }
            }
          } else if (msg.type === 'queue-remove') {
            const qid = (typeof msg.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(msg.id)) ? msg.id : null;
            if (qid) {
              if (isSdkMode) {
                if (_sdkRemoveQueued) { const qAnchor = ((typeof msg.project === 'string' && msg.project) || (typeof msg.instanceKey === 'string' && msg.instanceKey)) ? { project: msg.project, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined } : undefined; try { _sdkRemoveQueued(qid, qAnchor); } catch (err) { reportSwallowed('server.queue-remove', err); } }
              } else {
                const qAnchor = { project: typeof msg.project === 'string' ? msg.project : undefined, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined };
                try { chatQueue.remove(qid, qAnchor); } catch (err) { reportSwallowed('server.queue-remove', err); }
              }
            }
          } else if (msg.type === 'queue-edit') {
            // Bubble "re-edit": update the queued text in place (FIFO position + id preserved).
            // The queue-state broadcast converges every client; a directed reject ack lets the
            // initiating client surface why its edit did not apply (dispatching / over-cap /
            // cross-scope) instead of silently reverting.
            const qid = (typeof msg.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(msg.id)) ? msg.id : null;
            const qtext = typeof msg.text === 'string' ? msg.text : null;
            if (qid && qtext != null) {
              let ok = false;
              if (isSdkMode) {
                if (_sdkUpdateQueued) { const qAnchor = ((typeof msg.project === 'string' && msg.project) || (typeof msg.instanceKey === 'string' && msg.instanceKey)) ? { project: msg.project, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined } : undefined; try { ok = _sdkUpdateQueued(qid, qtext, qAnchor); } catch (err) { reportSwallowed('server.queue-edit', err); } }
              } else {
                const qAnchor = { project: typeof msg.project === 'string' ? msg.project : undefined, instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined };
                try { ok = chatQueue.update(qid, qtext, qAnchor); } catch (err) { reportSwallowed('server.queue-edit', err); }
              }
              if (!ok) {
                try { ws.send(JSON.stringify({ type: 'queue-edit-rejected', id: qid, ts: Date.now() })); }
                catch (err) { reportSwallowed('server.queue-edit-reject-send', err); }
              }
            }
          } else if (msg.type === 'queue-clear') {
            // Session/workspace switch: drop the parked queue WITHOUT interrupting a running
            // turn. (Stop semantics live elsewhere: PTY queue-suppress, SDK sdk-interrupt.)
            const qAnchor = {
              project: typeof msg.project === 'string' ? msg.project : undefined,
              instanceKey: typeof msg.instanceKey === 'string' ? msg.instanceKey : undefined,
              sessionId: typeof msg.sessionId === 'string' ? msg.sessionId : undefined,
            };
            // Also revoke a pending setImmediate / busy retry before it owns a queue slot.
            try {
              if (isSdkMode) {
                const anchor = qAnchor.project || qAnchor.instanceKey ? qAnchor : undefined;
                const instanceKey = _sdkGetTurnGate?.(anchor)?.instanceKey;
                if (instanceKey) autoCompaction.cancel({ instanceKey }, 'clear');
                _sdkClearQueued?.(anchor);
              } else {
                autoCompaction.cancel(qAnchor, 'clear');
                chatQueue.clear(qAnchor.project || qAnchor.sessionId || qAnchor.instanceKey ? qAnchor : undefined);
              }
            } catch (err) { reportSwallowed('server.queue-clear', err); }
          } else if (msg.type === 'queue-suppress') {
            // PTY Stop pressed: park the queue — the coming turn-end must not auto-drain it.
            // (SDK mode handles this inside sdk-manager.interruptTurn; no PTY queue exists.)
            if (!isSdkMode) {
              try { chatQueue.suppressNextDrain(); } catch (err) { reportSwallowed('server.queue-suppress', err); }
              // The Stop hook does NOT fire on user interrupt (documented Claude Code
              // behavior), so the web Stop button must clear the turn-level loading
              // flag itself or the spinner would outlive the interrupted turn.
              // Per-workspace: the message carries the view's project/instance so
              // the clear lands on exactly that scope (absent ⇒ bound).
              const qScope = normalizeProducerScope(
                {
                  project: (typeof msg.project === 'string' && msg.project) || null,
                  instance: (typeof msg.instanceKey === 'string' && msg.instanceKey) || null,
                  // case① (2026-12): resolve the view's cwd so a FOREIGN same-basename
                  // Stop clears the foreign `work\0inst` bucket, not the bound '' bucket
                  // (a 2-arg normalize would fold it to '' and kill the bound turn).
                  // review P2 (2026-12): _anchorCwd's project-name fallback picks the
                  // FIRST live same-basename record — ambiguous when two same-basename
                  // workspaces are live, and a clear is a MUTATION (it can land on the
                  // other workspace's bucket). Only trust the hint when it is exact
                  // (anchor.cwd, or a resolved live record via instanceKey); otherwise
                  // pass null and keep the legacy name-fold.
                  cwd: _anchorCwdExact({ project: msg.project || null, instanceKey: msg.instanceKey || null }) || null,
                },
                _projectName || '',
                process.env.CCV_PROJECT_DIR || process.cwd(),
              );
              // Web Stop = user interrupt: the loop ends NOW (no Stop hook fires on
              // interrupt), so emit the immediate agent_loop_end alongside the clear.
              _setTurnActive(false, null, qScope, 'interrupted');
              const target = msg.instanceKey ? { instanceKey: msg.instanceKey }
                : msg.sessionId ? { sessionId: msg.sessionId } : { project: msg.project || _projectName };
              if (target.instanceKey || target.sessionId || target.project) autoCompaction.cancel(target, 'stop');
              // Plan C follow-through (2026-12): the interrupt's view scope can be
              // PROJECT-LEVEL while Plan C made the twin's START instance-keyed —
              // qScope above then misses the lit bucket, which would stay active until
              // the next completed turn's Stop (a stuck spinner). The Stop hook does
              // NOT fire here, so the client now carries the active turn's sessionId
              // (from the last turn_active frame) on the queue-suppress frame; run
              // the same tag scan so the instance-keyed START bucket is cleared too —
              // with the 'interrupted' source so the cleared scope emits its
              // agent_loop_end (matching the qScope clear above).
              if (typeof msg.sessionId === 'string' && msg.sessionId) _clearTurnActiveForSession(msg.sessionId, 'interrupted');
            }
          } else if (msg.type === 'image-remove-notify' || msg.type === 'image-upload-notify') {
            // Security: only allow paths within upload directories, reject traversal
            const p = msg.path;
            // Windows 走 tmpdir()/cc-viewer-uploads/，POSIX 仍是 /tmp/cc-viewer-uploads/（macOS realpath 解为 /private/tmp 两种前缀都放行）。
            const winUploadPrefix = join(tmpdir(), 'cc-viewer-uploads') + sep;
            if (terminalWss && p && !p.includes('..') && (
              p.startsWith('/tmp/cc-viewer-uploads/') || p.startsWith('/private/tmp/cc-viewer-uploads/') || p.startsWith(winUploadPrefix) || (p.includes('/cc-viewer/') && p.includes('/images/'))
            )) {
              const rmsg = msg.type === 'image-upload-notify'
                ? JSON.stringify({ type: 'image-upload-notify', path: p, source: msg.source || 'unknown' })
                : JSON.stringify({ type: 'image-remove-notify', path: p });
              terminalWss.clients.forEach((c) => {
                if (c !== ws && c.readyState === 1) try { c.send(rmsg); } catch {}
              });
            }
          } else if (msg.type === 'resize') {
            // 存储该客户端的尺寸
            clientSizes.set(ws, { cols: msg.cols, rows: msg.rows });
            if (msg.mobile) mobileClients.add(ws);
            // 移动端 resize 始终生效；PC 端仅在无移动端时生效
            if (msg.mobile) {
              resizePty(msg.cols, msg.rows);
            } else if (mobileClients.size === 0 && (activeWs === ws || activeWs === null)) {
              activeWs = ws;
              resizePty(msg.cols, msg.rows);
            }
            // 兜底：本 ws 首次 resize 时直接给 PTY 发 SIGWINCH，让 claude 重绘整屏。
            // 之前用 (cols, rows+1)→(cols, rows) 抖动触发是因为 pty.resize 对相同尺寸 noop；
            // 单次 process.kill(pid, 'SIGWINCH') 等价但更干净——claude 用现有 size 重绘，不需要
            // 让 PTY 短暂处于错误尺寸再回滚（避免 50-100ms 闪烁）
            if (_needRedrawBootstrap) {
              _needRedrawBootstrap = false;
              // Windows 无 SIGWINCH；ConPTY 在前面的 resizePty 调用里已经处理过 resize 通知，
              // _nudgeRedraw 仅是 POSIX 上的"等尺寸 noop 不发信号"兜底（内部跳过 win32）。
              _nudgeRedraw();
              // claude -c 加载期免疫 SIGWINCH → 零输出时延迟补发（见上方声明处注释）
              _armRedrawRetries();
            }
          }
        } catch (err) { reportSwallowed('server.ws-dispatch', err); }
      });

      ws.on('close', () => {
        for (const t of _redrawRetryTimers) clearTimeout(t);
        bpGate.dispose();
        floodGate.dispose();
        removeDataListener();
        removeExitListener();
        clientSizes.delete(ws);
        mobileClients.delete(ws);
        if (activeWs === ws) {
          // 活跃客户端断开，将控制权交给剩余的某个客户端
          activeWs = null;
          // 优先使用移动端尺寸，无移动端则用剩余客户端尺寸
          const mSize = getMobileSize();
          if (mSize) {
            resizePty(mSize.cols, mSize.rows);
          } else {
            for (const [remainWs, size] of clientSizes) {
              if (remainWs.readyState === 1) {
                activeWs = remainWs;
                resizePty(size.cols, size.rows);
                break;
              }
            }
          }
        }
      });
    });
  } catch (err) {
    console.error('[CC Viewer] Failed to setup terminal WebSocket:', err.message);
  }
}

export function getPort() {
  return actualPort;
}

export function getProtocol() {
  return serverProtocol;
}

export { getAllLocalIps };

export function getAccessToken() {
  return ACCESS_TOKEN;
}

export function getInternalToken() {
  return INTERNAL_TOKEN;
}

// Effective password-auth config for this server's project (enabled + plaintext password).
// Used by cli.js to print the active password at CLI-mode startup (the non-CLI startup log
// can't run in CLI mode). Plaintext is fine: this stays in-process (admin terminal).
export function getAuthConfig() {
  return authConfig;
}

// In-process broadcast helper for the `turn_end` SSE event. Two callers:
//   1. /api/turn-end-notify POST handler (PTY/CLI mode via Stop hook bridge)
//   2. cli.js runSdkMode → sdkManager.initSdkSession({ onTurnEnd }) (SDK mode —
//      ensureHooks() isn't called so Stop hook isn't installed; emit the event
//      directly when SDK's 'result' message fires).
// Same SSE payload shape regardless of source so the frontend listener doesn't
// care which path produced it.
//
// SUNSET-MARKER: ccv-turn-end-debounce
// PATCH (2026-05-17): trailing debounce + cancel-on-new-request。
// Claude Code 官方 `Stop` 钩子是 query() 级而非 user-prompt 级（once per turn；
// 任何 user-role 注入都会让 query() 多走几轮 → Stop 多触发 → 响铃多次）。本层
// 是「用户视角任务边界」的近似——**这是补丁，不是终态**。等 Anthropic 出更准确
// 的 hook（如 Stop 输入带 `is_final_turn:true`、SDK `result` 带 `subtype:'final'`、
// 或 `onUserTurnEnd` 回调）就拆掉。拆除时一并 grep 上面 SUNSET-MARKER 标签
// 定位所有相关代码（server / voicePackPlayer / test / history.md）。
// 相邻信号说明(2026-10-12):本防抖 `turn_end` 只服务语音包/IM/队列;对话 spinner 的
// 回合级信号是 `turn_active`(PTY,见下方 Turn-level active state 段)与 SDK 的
// `sdk-session-state`(WS)。三者语义不同,勿混用。
//
// **用户原始语义**：「等 10 秒钟。如果这 10 秒钟内没有新的请求发起，那么就认为
// 任务真的已经完成了，开始执行播放」—— 隐含：10s 内**有**新请求 → 不算完成 →
// **不**播放（取消）。
//
// 「新请求」定义：(a) 同 sessionId 又一次 POST → 同桶重排 timer
//                  (b) streamingState 从 inactive 转 active → **cancel 所有 pending**
//                      （Claude 又开始新一轮 query()，前一个不算「真任务结束」）
//
// ASSUMPTION: one streaming session per server process（Electron tab-worker
// 一进程一 server / CLI 单 PTY 天然成立）。未来若一个 server 进程支持 multi-PTY，
// 请把 `_lastCliActive`/`_lastSdkActive` 改成 per-sessionId Map，并把 cancel 改成
// 「只清匹配 key」。
//
// HISTORY: 早期版本在 `_scheduleTurnEndBroadcast` 入口对 `streamingState.active`
// 做一次同步 race-guard（active=true 直接丢弃 POST，无补播）。该 guard 与 Stop hook
// 真实时序冲突：Claude Code 在 query() 结束后还会有 housekeeping/telemetry 子请求
// 让 active 短暂 true，POST 落在该窗口里就会被静默吞。已移除，统一由 rising-edge
// cancel 兜底——POST 总是入桶排 timer，真有新一轮 query() 才在 rising-edge 时 cancel。
const _pendingTurnEndTimers = new Map(); // key: sessionId(string) | null → { timer, sessionId, ts }
// CCV_TURN_END_DEBOUNCE_MS 调整 trailing debounce 窗口。clamp 到 [100, 60_000] 防 footgun
// （0 会立刻 fire 等于禁用 debounce；2^31 内 Node setTimeout 有 clamp 行为）；
// 空串 / 非数 / 范围外都回 default + warn 一次。
const TURN_END_DEBOUNCE_MS = (() => {
  const raw = process.env.CCV_TURN_END_DEBOUNCE_MS;
  // IM worker 需要快速 turn_end 以驱动队列——默认 200ms（够 coalesce 重复 POST，不拖延回复）。
  const imDefault = process.env.CCV_IM_PLATFORM ? 200 : 10_000;
  if (raw === undefined || raw === '' || /^\s*$/.test(raw)) return imDefault;
  const n = Number(raw);
  if (!Number.isFinite(n)) { console.warn(`[turn-end] CCV_TURN_END_DEBOUNCE_MS=${raw} not finite, using ${imDefault}`); return imDefault; }
  if (n < 100 || n > 60_000) { console.warn(`[turn-end] CCV_TURN_END_DEBOUNCE_MS=${n} out of [100,60000], using ${imDefault}`); return imDefault; }
  return n;
})();
let _isStopping = false;
let _lastSdkActive = false;
// Per-scope CLI streaming edge state ('' = bound — the legacy single flag).
const _lastCliActiveByScope = new Map();
let _onTurnEndBroadcastForTests = null;
let _onAgentLoopBroadcastForTests = null;

function _normalizeKey(sessionId) {
  return (typeof sessionId === 'string' && sessionId) ? sessionId : null;
}

// ── Per-workspace scope resolution (2026-10) ────────────────────────────────
// ONE resolver for every hook-origin frame (turn_end / task_update / turn
// boundary): the same precedence everywhere so a workspace's frames can never
// split across two scope buckets. Order:
//   1. sessionId → the live PTY record that owns it (exact project+instance);
//   2. payload.cwd → projectKeyForCwd, upgraded to an instance by the hook's
//      validated self-reported instanceKey (Plan C) or resolveInstanceForCwd;
//   3. the bound project ('' sentinel).
// A dead record / a foreign sessionId yields null from the resolver and falls
// through to the cwd/bound hints, never to a corpse scope.
function _resolveScopeForHookPayload(payload) {
  const p = payload || {};
  const boundCwd = process.env.CCV_PROJECT_DIR || process.cwd();
  try {
    const sid = _normalizeKey(p.sessionId);
    if (sid) {
      // Lazy import kept out of the module graph (pty-manager pulls node-pty).
      const pm = _ptyManagerForScope || null;
      const rec = pm && typeof pm.resolvePtyForSession === 'function' ? pm.resolvePtyForSession(sid) : null;
      if (rec && rec.project) {
        // case① (2026-12): the session-owning record's cwd differs from the bound
        // cwd → foreign same-basename workspace; keep its instance (do NOT fold to '').
        return normalizeProducerScope({ project: rec.project, instance: rec.instanceKey || null, cwd: rec.cwd || null }, _projectName || '', boundCwd);
      }
    }
  } catch (err) { reportSwallowed('scope.resolve-sid', err); }
  const cwd = (typeof p.cwd === 'string' && p.cwd) || '';
  if (cwd) {
    try {
      const proj = projectKeyForCwd(cwd);
      if (proj) {
        // Upgrade to the exact instance when ONE live record owns this cwd —
        // resolveInstanceForCwd returns null for two same-cwd twins (the blind
        // spot Plan C fills below). A project-level frame (instance=null) reaches
        // EVERY viewer of the project, over-delivering a twin's hook to its sibling.
        const pm = _ptyManagerForScope || null;
        const inst = pm && typeof pm.resolveInstanceForCwd === 'function' ? pm.resolveInstanceForCwd(cwd) : null;
        // Plan C (2026-12): the hook's self-reported instanceKey (PTY env injection,
        // the same per-server key the resolver/sidToKey produce) takes priority over
        // resolveInstanceForCwd — the latter returns null when two same-cwd twins are
        // live, which is exactly the blind spot that splits a first turn's START/STOP
        // across two buckets (bug②). The key is validated against a live record (shape
        // is not enough — the env is inherited and could be forged/stale); a key with no
        // live record, or whose cwd does not match the payload's, falls back to `inst`.
        const hookInst = _validatedHookInstance(p.instanceKey, cwd, pm);
        const effectiveInst = hookInst || inst;
        if (!effectiveInst && pm && typeof pm.resolvePtyForSession === 'function') {
          // Diagnostic only: a project-level frame for a cwd that HAS live
          // instances is the over-delivery window — observable on real hardware.
          // Gated on effectiveInst (not inst) so a Plan-C-resolved twin scope does
          // not falsely report "scope stays project-level".
          try {
            const liveCount = (pm.listLivePtys?.() || []).filter((r) => r && r.cwd && projectKeyForCwd(r.cwd) === proj).length;
            if (liveCount > 1) reportSwallowed('scope.cwd-ambiguous', new Error(`cwd has ${liveCount} live instances, scope stays project-level`), { cwd: proj });
          } catch { /* best-effort */ }
        }
        // case①: the hook's cwd differs from the bound cwd → foreign same-basename
        // workspace; keep its instance (do NOT fold to '').
        return normalizeProducerScope({ project: proj, instance: effectiveInst, cwd }, _projectName || '', boundCwd);
      }
    } catch (err) { reportSwallowed('scope.resolve-cwd', err); }
  }
  return { project: '', instance: null };
}

// Plan C helper: validate a hook-reported instanceKey against a LIVE PTY record
// before letting it steer scope routing. The env var is process-inherited, so a
// shape check alone is insufficient — a stale key (the record died) or an
// inherited/forged key (a nested/teammate claude in a different cwd carrying the
// parent's env) must not fabricate a bucket. Returns the instanceKey only when a
// live record with that key exists AND its cwd matches the hook payload's cwd;
// otherwise null (the resolver falls back to resolveInstanceForCwd / project-level).
function _validatedHookInstance(raw, cwd, pm) {
  if (typeof raw !== 'string' || !/^ccv-[0-9a-f]+$/.test(raw)) return null;
  if (!pm || typeof pm.listLivePtys !== 'function') return null;
  try {
    // Normalize both sides (house convention from resolveInstanceForCwd): a
    // trailing slash or `.`/`..` segment from the hook's stdin must not split
    // the match and silently degrade a valid twin to project-level. The compare
    // is lexical (path.resolve only) — a symlinked/aliased spelling (e.g. macOS
    // /tmp vs /private/tmp) is NOT canonicalized and can still miss (see the
    // resume.js KNOWN LIMITATION).
    const want = normalizeSessionCwd(cwd);
    for (const rec of pm.listLivePtys() || []) {
      if (!rec || rec.instanceKey !== raw) continue;
      const recCwd = (typeof rec.cwd === 'string' && rec.cwd) || '';
      // cwd match is the honest ownership proof — a key inherited by a nested
      // claude in another cwd must not steer this payload to the parent's scope.
      if (recCwd && normalizeSessionCwd(recCwd) === want) return raw;
      // project-name match alone is too weak for same-basename cross-dir twins.
      return null;
    }
  } catch (err) { reportSwallowed('scope.hook-instance', err); }
  return null;
}

// Cached pty-manager namespace (first successful lazy import). Scope resolution
// is synchronous (hook POST handlers are not async); the import completes at
// startup via _warmScopeResolver, so production never sees the null window.
let _ptyManagerForScope = null;
async function _warmScopeResolver() {
  try { _ptyManagerForScope = await import('./pty-manager.js'); }
  catch (err) { reportSwallowed('scope.resolver-warm', err); }
}

function _emitTurnEnd(sessionId, ts, transcriptPath = null, scope = null) {
  const sid = _normalizeKey(sessionId);
  const t = ts || Date.now();
  const sc = scope || { project: '', instance: null };
  // PTY loop end rides the debounced boundary (the Stop hook is query()-level, so an
  // immediate frame would ring mid-loop on user-role injections). SDK mode already
  // emitted its authoritative per-result end — emitting here too would double-fire.
  // Emitted BEFORE turn_end so the client can suppress the legacy voice when the new
  // agentLoopEnd cue actually played (same boundary ts on both frames).
  if (!isSdkMode) {
    _emitAgentLoopBoundary('end', { sessionId: sid, ts: t, scope: sc, mode: 'pty', reason: 'stop-hook', transcriptPath });
  }
  try {
    if (clients.length > 0 && sendEventToClients) {
      const target = sc.project
        ? filterClientsByScope(clients, sc.project, sc.instance, _projectName || '')
        : _filterClientsByViewProject(clients, _projectName || '');
      sendEventToClients(target, 'turn_end', { sessionId: sid, ts: t, project: sc.project || (_projectName || ''), instance: sc.instance || null });
    }
    // Forward the (clean) assistant reply for this turn to whichever IM bridge owns the in-flight
    // turn, if any. Fire-and-forget: a bridge failure must never affect SSE broadcast.
    try { imCore.notifyTurnEnd(sid, t); } catch { /* best-effort */ }
    // chat-queue drain trigger #2: post-debounce idempotent retry of the trigger at
    // _scheduleTurnEndBroadcast entry. chatQueue no-ops internally when uninitialized
    // (SDK mode / tests that never ran startViewer).
    try { chatQueue.onTurnEnd(sid, t); } catch { /* best-effort */ }
    // Compaction dedup window: after a turn ends, the dedup window of the last successful injection can be released (allowing the next confirmation).
    // This covers PTY; the SDK side is cleared separately by the sdk-compact broadcast. The production-side scope is already normalized (instances folded),
    // while the injecting guard's key carries the instance stamp, so clear all instance keys by project (clearProject) rather than a single clearSuccess (review P2-2).
    try {
      const proj = sc.project || (_projectName || '');
      // minAgeMs=success window: a window younger than 60s since the last successful injection is kept — it belongs to the interrupted round's result;
      // clearing immediately would let multiple tabs chain forced compactions through the gap while compaction is still running (review P1-3). Old windows (≥60s) release normally.
      if (proj) compactInjectGuard.clearProject(proj, { minAgeMs: 60000 });
    } catch (e) { reportSwallowed('server.compact-inject.guard-clear', e); }
    if (typeof _onTurnEndBroadcastForTests === 'function') {
      try { _onTurnEndBroadcastForTests({ sessionId: sid, ts: t }); }
      catch (e) { if (process.env.NODE_ENV === 'test') throw e; /* prod 不让测试桩污染 */ }
    }
  } catch (err) {
    console.warn(`[turn-end] broadcast failed sid=${sid}:`, err && err.message);
  }
}

// ── Agent-loop boundary frames (agent_loop_start / agent_loop_end) ─────────────
// Authoritative per-turn loop lifecycle, uniform across modes:
//   SDK: emitted by sdk-manager at push-accept (start) and the turn's real result /
//        settlement (end) — immediate, per-turn correlated (turnId + turnStartedAt),
//        bypassing the turn_end debounce entirely (task-notification pseudo results
//        are filtered upstream and never reach here).
//   PTY: start on the UserPromptSubmit rising edge in _setTurnActive; end from
//        _emitTurnEnd (post-debounce, 'stop-hook') or the web Stop clear
//        ('interrupted'). PTY's end stays debounced on purpose — see the
//        SUNSET-MARKER block above.
// Every emission also fires the matching plugin parallel hook (onAgentLoopStart /
// onAgentLoopEnd) so plugins observe the same lifecycle as SSE clients.
function _emitAgentLoopBoundary(phase, { sessionId = null, ts = Date.now(), scope = null, mode, turnId = null, turnStartedAt = null, reason = null, transcriptPath = null } = {}) {
  if (_isStopping) return;
  const sc = scope || { project: '', instance: null };
  const payload = {
    sessionId: _normalizeKey(sessionId), ts,
    project: sc.project || (_projectName || ''), instance: sc.instance || null,
    mode,
    turnId: turnId || null, turnStartedAt: turnStartedAt || null,
    ...(reason ? { reason } : {}),
    ...(transcriptPath ? { transcriptPath } : {}),
  };
  if (clients.length > 0 && sendEventToClients) {
    try {
      const target = sc.project
        ? filterClientsByScope(clients, sc.project, sc.instance, _projectName || '')
        : _filterClientsByViewProject(clients, _projectName || '');
      sendEventToClients(target, phase === 'start' ? 'agent_loop_start' : 'agent_loop_end', payload);
    } catch (err) { reportSwallowed('agent-loop.broadcast', err); }
  }
  // Fire-and-forget: a plugin failure must never affect the SSE/turn pipeline.
  runParallelHook(phase === 'start' ? 'onAgentLoopStart' : 'onAgentLoopEnd', payload).catch(() => {});
  if (typeof _onAgentLoopBroadcastForTests === 'function') {
    try { _onAgentLoopBroadcastForTests({ phase, payload }); }
    catch (e) { if (process.env.NODE_ENV === 'test') throw e; /* never let a test stub pollute prod */ }
  }
}

// SDK-mode entries (cli.js wires sdk-manager's per-turn callbacks here). The cwd
// routes the frame to that workspace's scope, mirroring broadcastTurnEnd; instanceKey
// narrows same-basename twins.
export function broadcastAgentLoopStart(p = {}) {
  const scope = p.cwd
    ? normalizeProducerScope({ project: projectKeyForCwd(p.cwd) || '', instance: p.instanceKey || null }, _projectName || '')
    : null;
  _emitAgentLoopBoundary('start', { ...p, scope, mode: 'sdk' });
}
export function broadcastAgentLoopEnd(p = {}) {
  const scope = p.cwd
    ? normalizeProducerScope({ project: projectKeyForCwd(p.cwd) || '', instance: p.instanceKey || null }, _projectName || '')
    : null;
  _emitAgentLoopBoundary('end', { ...p, scope, mode: 'sdk' });
}

function _scheduleTurnEndBroadcast(sessionId, ts, transcriptPath = null, scope = null) {
  if (_isStopping) return;
  const sid = _normalizeKey(sessionId);
  const t = ts || Date.now();
  // Resolve the scope ONCE at POST time: the debounced emit must not re-derive
  // it from live state that a later switch may have changed.
  const sc = scope || { project: '', instance: null };
  // chat-queue drain trigger #1: the Stop-hook POST arrival IS the authoritative
  // "query() ended" signal — don't wait out the SSE debounce window (default 10s),
  // or freshly-parked bubbles would sit visibly inert after every turn. The queue's
  // internal idle poll absorbs the housekeeping/telemetry streaming tail.
  try { chatQueue.onTurnEnd(sid, t); } catch { /* best-effort */ }
  // 注意：这里不再对 streamingState.active 做同步 race-guard。理由见上方 HISTORY 段。
  // POST 一律入桶排 timer；真正「新一轮 query()」走 _observeStreamingTick 的 rising-edge
  // cancel 兜底，不会让无效尾音播出来。
  const existing = _pendingTurnEndTimers.get(sid);
  if (existing) clearTimeout(existing.timer);
  const timer = setTimeout(() => {
    _pendingTurnEndTimers.delete(sid);
    _emitTurnEnd(sid, t, transcriptPath, sc);
  }, TURN_END_DEBOUNCE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  _pendingTurnEndTimers.set(sid, { timer, ts: t, scopeKey: scopeKeyOf(sc.project, sc.instance) });
}

// Task-checklist broadcast (task-bridge.js → /api/task-event → deps.onTaskEvent).
// Full-snapshot semantics (never deltas): the payload is the whole current
// checklist, so bursts and lost frames self-heal on the next event. 120 ms
// trailing debounce coalesces multi-task flips (e.g. a batch TaskCreate turn)
// into one SSE frame.
const TASK_UPDATE_DEBOUNCE_MS = 120;
// Per-workspace: one debounce timer PER SCOPE — a single shared timer let a
// later scope's schedule clearTimeout an earlier scope's pending frame and
// drop it whole (a scope with a single TaskCreated then going quiet would
// never show it). Mirrored after _pendingTurnEndTimers.
const _taskBroadcastTimers = new Map(); // scopeKey → timer

function _emitTaskUpdate(scopeKey = BOUND_SCOPE) {
  if (_isStopping) return; // frozen state machine after stop: no late frames
  if (clients.length === 0 || !sendEventToClients) return;
  // Parity with _emitTurnEnd: a broadcast failure must never surface as an
  // uncaught exception from the debounce timer.
  try {
    const snap = getTaskSnapshot(scopeKey);
    const sc = parseScopeKey(scopeKey);
    const target = sc.project
      ? filterClientsByScope(clients, sc.project, sc.instance, _projectName || '')
      : _filterClientsByViewProject(clients, _projectName || '');
    sendEventToClients(target, 'task_update', { sessionId: snap.sessionId, tasks: snap.tasks, ts: Date.now(), project: sc.project || (_projectName || ''), instance: sc.instance || null });
  } catch (err) {
    console.warn('[task-update] broadcast failed:', err && err.message);
  }
}

function _scheduleTaskUpdateBroadcast(scopeKey = BOUND_SCOPE) {
  if (_isStopping) return;
  const key = scopeKey || BOUND_SCOPE;
  const existing = _taskBroadcastTimers.get(key);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    _taskBroadcastTimers.delete(key);
    _emitTaskUpdate(key);
  }, TASK_UPDATE_DEBOUNCE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  _taskBroadcastTimers.set(key, timer);
}

// 直接丢弃所有 pending —— 用于两条路径：(1) `_doStop` shutdown，(2) rising-edge 新请求
// 进入（按用户原始语义不算「真任务结束」，不播放）。
function _cancelAllPendingTurnEndBroadcasts() {
  if (_pendingTurnEndTimers.size === 0) return;
  for (const { timer } of _pendingTurnEndTimers.values()) clearTimeout(timer);
  _pendingTurnEndTimers.clear();
}

// Cancel the pending turn_end broadcasts of ONE scope (rising-edge new request
// in that scope — by the user's original semantics "a new request within 10s ⇒
// not really finished ⇒ don't play"). Other scopes' pending timers are
// untouched (a foreign workspace's turn must never cancel this one's).
function _cancelPendingTurnEndForScope(scopeKey) {
  if (_pendingTurnEndTimers.size === 0) return;
  for (const [sid, entry] of _pendingTurnEndTimers) {
    if ((entry.scopeKey || BOUND_SCOPE) !== scopeKey) continue;
    clearTimeout(entry.timer);
    _pendingTurnEndTimers.delete(sid);
  }
}

function _onStreamingActivated(scopeKey = BOUND_SCOPE) {
  _cancelPendingTurnEndForScope(scopeKey);
  // A new turn also lifts the chat-queue Stop-park: parked bubbles resume auto-draining
  // at the next turn end.
  try { chatQueue.onStreamingActivated(); } catch { /* best-effort */ }
}

// ── Turn-level active state ────────────────────────────────────────────────
// `streamingState.active` flips per API call, so the spinner dies during local
// tool execution between calls (see turn-end-bridge.js header). The turn-level
// truth lives in interceptor.js (`turnActive` + setTurnActive, shared by PTY
// hook paths here and the SDK push path in cli.js) so it survives server.js
// stop/start cycles the same way streamingState does.
// PTY: set by the UserPromptSubmit hook (task-bridge → /api/task-event),
// cleared by the raw Stop-hook POST arrival (pre-debounce, pre-SSE) or an
// explicit user interrupt. No streaming rising-edge fallback by design:
// housekeeping/telemetry requests after query() end would re-light it for the
// whole staleness window (see HISTORY note at _scheduleTurnEndBroadcast).
// Per-workspace (2026-10): the flag is bucketed per producer scope ('' = the
// bound project — the legacy singleton). Broadcasts/replay reach exactly that
// scope's viewers, so a parallel workspace's prompt lights ITS OWN spinner
// (previously bound-only — a chip-switched parallel view saw none).
//
// Heartbeat: while any scope's flag is up, re-broadcast `turn_active` per scope
// every TURN_ACTIVE_HEARTBEAT_MS (each scope with its own session tag). Local
// tool execution (Bash > 30s builds/tests) produces NO turn-level frames and NO
// API traffic — without a heartbeat the client's staleness escape cannot
// distinguish "silent tool" from "lost Stop POST" and would kill the spinner
// mid-turn. The heartbeat rides the same view-project filter; when a scope's
// flag drops (Stop POST / interrupt) it leaves the iteration, and the client
// backstop still catches a process-death/stuck-server within one window.

// Pure predicate (unit-tested): does this /api/task-event payload mark a new
// main-agent user prompt? Mirrors task-state.js's shouldResetTasksOnPrompt gate:
// agentId excludes teammate/subagent when present, but agentId is NOT reliably
// present on UserPromptSubmit (task-bridge header), so the sessionId check is the
// load-bearing one — a prompt from a DIFFERENT session than the one we track must
// not light the main view. currentSessionId follows the same convention as
// task-state: null window (nothing tracked yet) passes, matching the checklist.
export function isTurnStartTaskEvent(payload, currentSessionId) {
  if (!payload || payload.hookEventName !== 'UserPromptSubmit') return false;
  if (payload.agentId) return false;
  if (!payload.sessionId) return false;
  if (currentSessionId && payload.sessionId !== currentSessionId) return false;
  return true;
}

const TURN_ACTIVE_HEARTBEAT_MS = 10 * 1000;
let _turnActiveHeartbeat = null;
// Per-scope session tags of the turns that lit each flag — the load-bearing
// gate for UserPromptSubmit (agentId is unreliable on this hook; see
// task-state.js). Keyed by scope ('' = bound). A Stop POST clears the flag but
// keeps the tag: the NEXT prompt of the same session re-tags, and a stale tag
// must not reject it (the tag only rejects prompts from a DIFFERENT live
// session of the SAME scope).
const _turnSessionIdByScope = new Map();

function _armTurnActiveHeartbeat() {
  if (_turnActiveHeartbeat) return; // already armed
  _turnActiveHeartbeat = setInterval(() => {
    const scopes = activeTurnScopes();
    if (_isStopping || scopes.length === 0) { _clearTurnActiveHeartbeat(); return; }
    // Broadcast each scope's own tag — a foreign session's sid must never ride
    // this scope's heartbeat (the connect replay validates against it).
    for (const key of scopes) {
      _broadcastTurnActive(true, _turnSessionIdByScope.get(key) || null, parseScopeKey(key));
    }
  }, TURN_ACTIVE_HEARTBEAT_MS);
  if (typeof _turnActiveHeartbeat.unref === 'function') _turnActiveHeartbeat.unref();
}

function _clearTurnActiveHeartbeat() {
  if (_turnActiveHeartbeat) { clearInterval(_turnActiveHeartbeat); _turnActiveHeartbeat = null; }
}

function _broadcastTurnActive(active, sessionId, scope = null) {
  if (_isStopping) return;
  if (!sendEventToClients || clients.length === 0) return;
  const sc = scope || { project: '', instance: null };
  try {
    sendEventToClients(
      sc.project
        ? filterClientsByScope(clients, sc.project, sc.instance, _projectName || '')
        : _filterClientsByViewProject(clients, _projectName || ''),
      'turn_active',
      { active, sessionId: sessionId || null, ts: Date.now(), project: sc.project || (_projectName || ''), instance: sc.instance || null },
    );
  } catch (err) { reportSwallowed('turn-active.broadcast', err); }
}

// State-change guard: only broadcast on real transitions (SDK paths share the
// turn-end entry points and would otherwise emit duplicate frames). The heartbeat
// is armed/disarmed here so it tracks the flag exactly. Scope defaults to bound
// ('') — the legacy single-workspace behavior is byte-identical.
// `source` distinguishes clear paths: only 'interrupted' (web Stop / queue-suppress)
// emits an immediate agent_loop_end — the ordinary Stop-hook clear defers to the
// debounced end in _emitTurnEnd so user-role injection loops don't ring mid-loop.
function _setTurnActive(active, sessionId, scope = null, source = 'hook') {
  const sc = scope || { project: '', instance: null };
  const key = scopeKeyOf(sc.project, sc.instance);
  const bucket = turnStateFor(key);
  const next = !!active;
  if (next === bucket.active) return;
  bucket.active = next;
  if (key === BOUND_SCOPE) setTurnActive(next);
  if (next) _turnSessionIdByScope.set(key, sessionId || null);
  if (activeTurnScopes().length > 0) _armTurnActiveHeartbeat(); else _clearTurnActiveHeartbeat();
  _broadcastTurnActive(next, sessionId, sc);
  if (next) {
    _emitAgentLoopBoundary('start', { sessionId, ts: Date.now(), scope: sc, mode: 'pty' });
  } else if (source === 'interrupted') {
    _emitAgentLoopBoundary('end', { sessionId, ts: Date.now(), scope: sc, mode: 'pty', reason: 'interrupted' });
  }
}

// Plan A (2026-12): clear every turn bucket whose START tag is this sessionId.
// `_turnSessionIdByScope` (scopeKey → sid) is written at `_setTurnActive(true)`;
// the Stop hook and the UserPromptSubmit hook forward the SAME `session_id`, so a
// STOP can find and clear the bucket(s) a turn lit — including a MISALIGNED bucket
// (bug②: START wrote the project-level key for a same-cwd twin's first turn while
// the resolver's Stop scope resolves to `project\0instance`, which then early-
// returns without clearing). Self-heals buckets stuck by the mismatch. Only clears
// turn buckets; each scope's broadcast routes by parseScopeKey, same as heartbeat.
function _clearTurnActiveForSession(sessionId, source = 'hook') {
  const sid = (typeof sessionId === 'string' && sessionId) ? sessionId : null;
  if (!sid) return;
  for (const [key, tag] of [..._turnSessionIdByScope]) {
    if (tag === sid) _setTurnActive(false, null, parseScopeKey(key), source);
  }
}

// The Stop-hook clear, ONE shared body: resolver-scope fallback first (the
// pre-Plan-A behavior), then the Plan A tag scan. The production dep and the
// __testing seam both call this so they can never drift apart.
function _performTurnActiveClear(scope = null, sessionId = null) {
  _setTurnActive(false, null, scope); // resolver-scope clear (fallback, unchanged)
  _clearTurnActiveForSession(sessionId);
}

// 统一的 streaming-state 观察入口。production polling 和 SDK push 都调它，测试也走它，
// 不再为「测试桩」单独维护 mirror state（杜绝逻辑漂移）。返回是否检测到 rising edge。
// `_isStopping` 时直接返回 false：shutdown 中迟到的 tick 不应再去 flush。
// Per-workspace: scopeKey defaults to bound (''); the rising-edge cancel only
// clears THAT scope's pending turn_end timers. The 'sdk' mode lane has no
// production caller (tests only) and stays a single bound-scope flag.
function _observeStreamingTick(activeNow, mode /* 'cli' | 'sdk' */, scopeKey = BOUND_SCOPE) {
  if (_isStopping) return false;
  const isActive = !!activeNow;
  const wasActive = mode === 'sdk' ? _lastSdkActive : (_lastCliActiveByScope.get(scopeKey) || false);
  if (mode === 'sdk') _lastSdkActive = isActive; else _lastCliActiveByScope.set(scopeKey, isActive);
  if (isActive && !wasActive) {
    _onStreamingActivated(scopeKey);
    return true;
  }
  return false;
}

/**
 * Test-only hooks. **External code MUST NOT import this.** 见 SUNSET-MARKER 注释。
 * 运行时通过 `NODE_ENV === 'test'` 守卫：非 test 环境下所有方法都是 frozen no-op，
 * 不让生产 import 误用扰乱 turnEnd 行为。
 * @private
 */
export const __testing = (process.env.NODE_ENV === 'test') ? {
  reset() {
    _cancelAllPendingTurnEndBroadcasts();
    _isStopping = false;
    _lastSdkActive = false;
    _lastCliActiveByScope.clear();
    _stoppingPromise = null;
    _onTurnEndBroadcastForTests = null;
    _onAgentLoopBroadcastForTests = null;
    setTurnActive(false);
    _clearTurnActiveHeartbeat();
    _turnSessionIdByScope.clear();
    clearScopeState();
  },
  onBroadcast(fn) { _onTurnEndBroadcastForTests = fn; },
  onAgentLoopBroadcast(fn) { _onAgentLoopBroadcastForTests = fn; },
  getPendingKeys() { return [..._pendingTurnEndTimers.keys()]; },
  setIsStopping(v) { _isStopping = !!v; },
  observeStreamingTick(activeNow, mode = 'cli', scopeKey = BOUND_SCOPE) { return _observeStreamingTick(activeNow, mode, scopeKey); },
  scheduleTurnEnd(sessionId, ts, scope = null) { _scheduleTurnEndBroadcast(sessionId, ts, null, scope); },
  getDebounceMs() { return TURN_END_DEBOUNCE_MS; },
  getPtyTurnActive(scopeKey = BOUND_SCOPE) { return turnStateFor(scopeKey).active; },
  setPtyTurnActive(v, sessionId = null, scope = null, source = 'hook') { _setTurnActive(v, sessionId, scope, source); },
  // Routes the payload through the SAME predicate the deps.onTaskEvent closure
  // uses, so tests exercise the production gate rather than a mirror of it.
  notifyTaskEvent(payload) {
    const sc = _resolveScopeForHookPayload(payload);
    const key = scopeKeyOf(sc.project, sc.instance);
    if (isTurnStartTaskEvent(payload, _turnSessionIdByScope.get(key) || null)) {
      _turnSessionIdByScope.set(key, payload?.sessionId || null);
      _setTurnActive(true, payload?.sessionId, sc);
    }
  },
  // Clear drops the flag but KEEPS the session tag: the next prompt of the SAME
  // session re-lights fast (tag match), while a foreign session's prompt stays
  // rejected. The tag resets only on test reset / server stop.
  clearPtyTurnActive(scope = null) { _setTurnActive(false, null, scope); },
  getTurnSessionId(scopeKey = BOUND_SCOPE) { return _turnSessionIdByScope.get(scopeKey) || null; },
  resolveScopeForHookPayload(payload) { return _resolveScopeForHookPayload(payload); },
  // Plan A seam: drive the tag-scan clear directly so tests can assert the
  // misaligned-bucket cleanup without standing up the full hook chain.
  clearTurnActiveForSession(sessionId) { _clearTurnActiveForSession(sessionId); },
  // Mirror of the production dep (server.js onTurnActiveClear) so tests exercise
  // the same two-step clear the Stop route performs — a thin wrapper over the
  // shared _performTurnActiveClear body, never a divergent copy.
  onTurnActiveClearForTests(scope = null, sessionId = null) {
    _performTurnActiveClear(scope, sessionId);
  },
  // Plan C seam: warm the pty-manager scope namespace so resolver tests can
  // exercise _validatedHookInstance against fake live records.
  async warmScopeResolverForTests() { await _warmScopeResolver(); },
} : Object.freeze({
  reset() {},
  onBroadcast() {},
  onAgentLoopBroadcast() {},
  getPendingKeys() { return []; },
  setIsStopping() {},
  observeStreamingTick() { return false; },
  scheduleTurnEnd() {},
  getDebounceMs() { return TURN_END_DEBOUNCE_MS; },
  getPtyTurnActive() { return false; },
  setPtyTurnActive() {},
  notifyTaskEvent() {},
  clearPtyTurnActive() {},
});

/**
 * Schedule a debounced turn_end SSE broadcast. **Returns immediately**; actual SSE write
 * happens up to TURN_END_DEBOUNCE_MS later (default 10s; clamped [100,60000]).
 * 详细语义见上方 SUNSET-MARKER 注释块（ccv-turn-end-debounce）。
 * Per-workspace: `cwd` (SDK 'result' path) routes the frame to that workspace's
 * scope; absent ⇒ the bound project (legacy). (A pre-resolved scope can instead
 * be passed straight to `_scheduleTurnEndBroadcast` by the hook routes.)
 */
export function broadcastTurnEnd(sessionId = null, ts = Date.now(), transcriptPath = null, cwd = null) {
  const scope = cwd
    ? normalizeProducerScope({ project: projectKeyForCwd(cwd) || '', instance: null }, _projectName || '')
    : null;
  _scheduleTurnEndBroadcast(sessionId, ts, transcriptPath, scope);
}

// 流式状态 SSE 推送定时器：检测 streamingState 变化并广播给所有客户端。
// rising-edge → turn_end cancel（丢弃 pending，不 flush）由 _observeStreamingTick 统一处理。
let _streamingStatusTimer = null;
// Waiter-liveness reaper timers (armed in startServer, cleared in the stop path).
let _askReaperTimer = null;
let _askOrphanSweepTimer = null;
// 启动后 30s 的更新检查 timer 句柄。必须可清理:
//  - .unref() 防止它把事件循环 keep-alive 30s(测试进程靠 --test-force-exit 兜底是时序侥幸);
//  - _doStop 里 clearTimeout 防止 stop/start 循环(Electron tab / 测试)泄漏多个 pending 检查。
let _updateCheckTimer = null;
// Exported for tests: workspace-mode startViewer defers this timer to initPostLaunch, but
// lifecycle tests need to drive the streaming_status poll directly (setSdkStreamingState
// was retired in the wire architecture; the timer reads interceptor's streamingState).
// One 500ms tick over ONE scope's streaming bucket: rising-edge cancel + the
// changed-or-active broadcast, routed to exactly that scope's viewers.
function _streamingTickOnce(scopeKey) {
  const st = streamingStateFor(scopeKey);
  const isActive = st.active;
  const wasActive = _lastCliActiveByScope.get(scopeKey) || false;
  // 统一走 _observeStreamingTick：内部负责 rising-edge cancel（丢弃该 scope 的
  // pending turn_end，不 flush）+ 更新该 scope 的 edge 记录。
  _observeStreamingTick(isActive, 'cli', scopeKey);
  const changed = wasActive !== isActive;
  if (changed || isActive) {
    const data = isActive
      ? { ...st, elapsed: Date.now() - st.startTime }
      : { active: false };
    // Per-workspace: each scope's spinner reaches only its own viewers. The
    // bound scope ('') rides the legacy project filter — byte-identical to the
    // old bound-only broadcast when no parallel workspace exists.
    if (clients.length > 0 && sendEventToClients) {
      const sc = parseScopeKey(scopeKey);
      const target = sc.project
        ? filterClientsByScope(clients, sc.project, sc.instance, _projectName || '')
        : _filterClientsByViewProject(clients, _projectName || '');
      sendEventToClients(target, 'streaming_status', { ...data, project: sc.project || (_projectName || ''), instance: sc.instance || null });
    }
  }
}

export function startStreamingStatusTimer() {
  if (_streamingStatusTimer) return;
  _streamingStatusTimer = setInterval(() => {
    // Bound scope first (the common single-workspace case is exactly one
    // iteration), then any parallel-workspace scopes with their own buckets.
    _streamingTickOnce(BOUND_SCOPE);
    // Tick active scopes AND every scope we have a last-active edge record for.
    // activeStreamingScopes() alone only yields active:true buckets — a scope
    // that just fell inactive would never be ticked again, so its falling edge
    // is never observed (_lastCliActiveByScope stays true) and the rising-edge
    // pending-turn_end cancel never fires for it from the second round on.
    const keys = new Set(activeStreamingScopes());
    for (const key of _lastCliActiveByScope.keys()) keys.add(key);
    for (const key of keys) {
      if (key !== BOUND_SCOPE) _streamingTickOnce(key);
    }
  }, 500);
  _streamingStatusTimer.unref();
}

let _stoppingPromise = null;
export function stopViewer() {
  if (_stoppingPromise) return _stoppingPromise;
  _stoppingPromise = _doStop();
  return _stoppingPromise;
}

// Reset every per-scope runtime structure: interceptor scope buckets plus the
// two server-side maps that must not outlive the workspaces they describe —
// _turnSessionIdByScope (a stale tag rejects the fresh session's first
// UserPromptSubmit) and _lastCliActiveByScope (a stale edge breaks the
// rising-edge cancel). Shared by _doStop and workspacesStop so both stop
// paths reap the same set.
export function resetScopeRuntime() {
  autoCompaction.stop();
  _lastSdkActive = false;
  _lastCliActiveByScope.clear();
  _turnSessionIdByScope.clear();
  try { clearScopeState(); } catch { /* best-effort */ }
}

// Reap ONE scope's runtime state (a single workspace's PTY was killed via
// /api/live-processes/close — no Stop POST fires). Without this the killed
// scope's bucket stays `active:true` forever: the heartbeat/streaming timer
// keeps re-broadcasting it and the client's 30s staleness escape is
// perpetually reset by those same frames (the permanent-spinner leak).
export function clearScopeRuntimeFor(scopeKey) {
  const key = (typeof scopeKey === 'string' && scopeKey) || BOUND_SCOPE;
  try { clearScopeStateFor(key); } catch { /* best-effort */ }
  _turnSessionIdByScope.delete(key);
  _lastCliActiveByScope.delete(key);
}

async function _doStop() {
  // _isStopping 设 true 后：①新 schedule 全部入口短路（_scheduleTurnEndBroadcast 入口检查）
  // ②迟到的 streaming tick 也短路（_observeStreamingTick 入口检查）
  // → 后续 await 期间 turn-end 状态机彻底冻结，无并发改 Map 的可能。
  _isStopping = true;
  _cancelAllPendingTurnEndBroadcasts();
  // Drop chat-queue timers (rescue / idle poll) so a stop/start cycle never injects a stale
  // queued message into a fresh PTY session.
  autoCompaction.stop();
  try { chatQueue.stop(); } catch { /* best-effort */ }
  try { stopScheduledTaskScheduler(); } catch { /* best-effort */ }
  _clearTurnActiveHeartbeat();
  // Per-workspace: tear down every scope bucket plus the per-scope session tags
  // and streaming-edge records, so a restarted server never replays a stale
  // spinner / rejects a fresh session's first prompt for a workspace that no
  // longer exists.
  resetScopeRuntime();
  // Tear down all IM bridge connections so a stop/start cycle (Electron tab switch, tests) never
  // leaks a second WS to the same app. Idempotent + swallows errors.
  // IM teardown + serverStopping hook 共用一个 3s 总预算（保持串行语义）：
  // Windows 上 IM bridge WS teardown 挂住会卡死整条退出链（原本裸 await 是
  // "Ctrl+C 完全无反应"的 B 类成因）；两段若各自 3s race 串行最坏 6s，会越过
  // cleanup watchdog(5s) 截断其后的 temp jsonl rename（用户数据）——合并为单预算
  // 保证 teardown ≤3s，watchdog 前始终留出 rename 余量。超时后控制流顺序继续。
  try {
    let _teardownTimer = null;
    await Promise.race([
      (async () => {
        imProcMgr.stopImSupervisor();
        // Stop managed IM workers with the main process: a detached worker would otherwise
        // keep running without any supervisor (and with the stop tombstones written, no other
        // process's supervisor will resurrect them).
        try { await imProcMgr.stopAllImProcesses(); } catch { }
        try { await imCore.stopAll(); } catch { }
        // Service plugin teardown shares the 3s budget with IM/hooks: SIGTERM every child synchronously,
        // then deactivate + destroy connections in parallel, SIGKILL after the deadline (see plugin-runtime P0-5).
        try { await pluginRuntime.onServerStopping(); } catch (err) { reportSwallowed('server.plugin-stop', err); }
        await runParallelHook('serverStopping');
      })(),
      new Promise(r => { _teardownTimer = setTimeout(r, 3000); _teardownTimer.unref?.(); }),
    ]);
    clearTimeout(_teardownTimer);
  } catch { }
  stopLogWatch();
  unwatchAllWorkflows();
  unwatchFile(CONTEXT_WINDOW_FILE);
  clients.forEach(client => client.end());
  // Truncate in place (not `clients = []`) so the array reference stays stable across
  // stop/start cycles — deps.clients holds this same reference.
  clients.length = 0;
  // Tear down the /ws/mux dialogue mux: server.close()/closeAllConnections() do NOT reach
  // upgraded WebSocket sockets, so the mux must terminate its own sockets (and its per-socket
  // ping timers / streams) or an Electron stop/start cycle would leak them.
  if (streamMux) {
    try { streamMux.close(); } catch { /* best-effort */ }
    streamMux = null;
  }
  if (server) {
    // 销毁所有活跃连接，防止 keep-alive 阻止进程退出
    server.closeAllConnections();
    server.close();
  }
  // Tear down terminal WSS so stop/start cycles never leak a second listener on the same HTTP server.
  if (terminalWss) {
    // A noServer WebSocketServer's close() does NOT terminate existing upgraded
    // connections — it only stops accepting new ones. Left alive, a zombie
    // connection keeps receiving the 25s ping, so the client watchdog never
    // judges it half-open and never reconnects to the fresh server (the exact
    // freeze this keepalive was added to fix). Terminate first (mirror
    // streamMux.close()), which fires each socket's close event and clears its
    // ping interval.
    for (const c of terminalWss.clients) {
      try { c.terminate(); } catch { /* already gone */ }
    }
    terminalWss.close();
    terminalWss = null;
  }
  for (const batch of pendingStats.values()) clearTimeout(batch.timer);
  pendingStats.clear();
  if (statsWorker) {
    statsWorker.terminate();
    statsWorker = null;
  }
  if (_streamingStatusTimer) {
    clearInterval(_streamingStatusTimer);
    _streamingStatusTimer = null;
  }
  if (_askReaperTimer) {
    clearInterval(_askReaperTimer);
    _askReaperTimer = null;
  }
  if (_askOrphanSweepTimer) {
    clearTimeout(_askOrphanSweepTimer);
    _askOrphanSweepTimer = null;
  }
  if (_updateCheckTimer) {
    clearTimeout(_updateCheckTimer);
    _updateCheckTimer = null;
  }
  // Task-checklist teardown: symmetric with _cancelAllPendingTurnEndBroadcasts.
  // The debounce timer is unref'd and post-stop emits are no-ops (clients is
  // empty), but the module-level checklist itself must not leak into the next
  // stop/start cycle — a client connecting before the new session's startup
  // boundary would otherwise get the PREVIOUS session's snapshot.
  for (const t of _taskBroadcastTimers.values()) clearTimeout(t);
  _taskBroadcastTimers.clear();
  resetAllTasks();
  resetStreamingState();
  // Turn-level flag dies with the server, cleared AFTER connections close (same slot
  // as resetStreamingState): a task-event arriving during the 3s IM-teardown window
  // must not re-light the flag for the fresh process's first SSE replay.
  setTurnActive(false);
  _clearTurnActiveHeartbeat();
  // 清 interceptor 的 live-port，避免 stop/start 循环（Electron tab 切换 / 测试）间隙内
  // 早期请求向已关闭的端口 POST 丢包。新 startViewer 的 listen 回调会再次 setLivePort
  setLivePort(null);
  try { unwatchFile(PROFILE_PATH); } catch {} // 清理 interceptor 的 StatWatcher
  try { unwatchFile(RETRY_CONFIG_PATH); } catch {} // 清理 retry-config 的 StatWatcher
}

// ─── SDK Mode Exports ──────────────────────────────────────────
// NOTE: SDK-mode display/streaming data flows through the same wire path as PTY
// mode (loopback proxy → fetch hook → V2Writer → SSE / streamingState) — there
// are intentionally no pushSdkEntry/setSdkStreamingState shortcuts anymore.

/** Broadcast a message to all terminal WS clients (for SDK canUseTool). */
// Approval TERMINAL frames: id-addressed "this pending is over" events. Every client handler
// clears ONLY the pending whose id matches (an unmatched id is a no-op), so cross-workspace
// delivery adds no state. Routing these through view-narrowing turns a display-scoping
// optimization into a correctness dependency: a connection stamp that diverges from the frame's
// cwd/instanceKey at fire time silently drops the ONLY close signal — the server-side pending
// entry is already deleted, so no reconnect replay can recover it and the modal hangs forever.
// Precedents that already deliver these globally: PTY hook frames (routes/ask-perm.js),
// _broadcastApprovalCloses, and the client-answer relays (server.js:2888+, 2931+, 3123+).
// `ask-hook-cancelled` is deliberately EXCLUDED (it flushes a user message parked behind the
// ask). *-auto-cancel and pending/state frames stay narrowed.
const ID_ADDRESSED_APPROVAL_CLEARS = new Set([
  'sdk-plan-resolved', 'sdk-ask-resolved', 'perm-hook-resolved',
  'sdk-ask-timeout', 'perm-hook-timeout',
  'ask-hook-resolved', 'ask-hook-timeout', // future-proof: currently direct-sent
]);
function isIdAddressedApprovalClear(msg) {
  return !!msg && typeof msg === 'object'
    && typeof msg.type === 'string'
    && ID_ADDRESSED_APPROVAL_CLEARS.has(msg.type)
    && msg.id != null; // raw check: a no-id legacy perm-hook-timeout clears ALL — must stay scoped
}

export function broadcastWsMessage(msg) {  if (terminalWss) {
    // A real SDK compaction happened (compact_boundary) → release that scope's injection dedup window (allowing the next confirmation).
    // Clear it on the way before broadcasting; frame dispatch is unaffected; sdk-compact carries its own cwd + instanceKey.
    if (msg && typeof msg === 'object' && msg.type === 'sdk-compact') {
      try {
        const cp = msg.cwd ? projectKeyForCwd(msg.cwd) : null;
        const gk = scopeKeyOf(cp || (_projectName || ''), msg.instanceKey || null);
        if (gk) compactInjectGuard.clearSuccess(gk);
      } catch (e) { reportSwallowed('server.compact-inject.guard-clear-sdk', e); }
    }
    // SDK multi-session (2026-10-12): a cwd-tagged frame belongs to one workspace's session.
    // Route it only to clients viewing that workspace (or the bound view with no ?project=),
    // so a background workspace's approval/queue/spinner never bleeds into the foreground.
    // Untagged frames keep the historical broadcast-to-all behavior.
    const frameCwd = (msg && typeof msg === 'object' && typeof msg.cwd === 'string' && msg.cwd) ? msg.cwd : null;
    // The client stamp is the SANITIZED project key (projectKeyForCwd), so the raw
    // basename would misroute any cwd with chars outside [a-zA-Z0-9._-] (spaces, CJK)
    // — every frame for such a workspace would be silently dropped for its viewer.
    let frameProj = null;
    if (frameCwd) frameProj = projectKeyForCwd(frameCwd) || null;
    // Anchors (e.g. the sdk-manager route-failure fallback) carry a project key but no
    // cwd — honor it so those frames don't broadcast to every viewer.
    if (!frameProj && msg && typeof msg === 'object' && typeof msg.project === 'string' && msg.project) frameProj = msg.project;
    // Same-name twin isolation (review P2): a frame tagged with an instance key narrows
    // delivery to clients viewing THAT instance — otherwise two same-basename workspaces
    // (same frameProj) would cross-deliver (e.g. a close teardown's idle/queue-state wipe
    // killing the surviving twin viewer's spinner and queue bubbles). Untagged/cwd-only
    // frames keep the historical project-level behavior.
    const frameInstance = (msg && typeof msg === 'object' && typeof msg.instanceKey === 'string' && msg.instanceKey) ? msg.instanceKey : null;
    // Id-addressed approval terminal frames bypass the narrowing (see the block above).
    const clearAcrossViews = isIdAddressedApprovalClear(msg);
    const str = typeof msg === 'string' ? msg : JSON.stringify(msg);
    terminalWss.clients.forEach((c) => {
      if (c.readyState !== 1) return;
      if (!clearAcrossViews && frameProj && c._ccvViewProject && c._ccvViewProject !== frameProj) return; // other workspace's frame
      if (!clearAcrossViews && frameInstance && c._ccvViewInstance && c._ccvViewInstance !== frameInstance) return; // other instance of the same project
      try { c.send(str); } catch {}
    });
  }
  // 仅对 ask 类型转译给主进程；perm-hook-* 维持 inline-only（红线）。sdk-plan-* 不经此 server
  // 侧钩子——SDK plan 在渲染端复用 PTY plan 卡片/modal 通道，由 window.tabBridge 上报。
  // 显式调用 _notifyParentPending 的分支（ask-hook-resolved 等）走 ws.send 不进这里，无重复触发。
  if (msg && typeof msg === 'object' && typeof msg.type === 'string'
      && (msg.type === 'sdk-ask-pending' || msg.type === 'sdk-ask-resolved' || msg.type === 'sdk-ask-timeout'
          || msg.type === 'ask-hook-pending' || msg.type === 'ask-hook-resolved' || msg.type === 'ask-hook-timeout'
          || msg.type === 'ask-hook-cancelled')) {
    _notifyParentPending(msg);
  }
}

/**
 * Context-usage reconnect replay. CONTEXT-ONLY: unlike the generic `_sdkFrameForView`
 * (project-scoped, shared by init/session-state/queue/MCP/approval replay), a viewer
 * pinned to an exact instance also requires the replayed frame to carry THAT instanceKey
 * — otherwise a same-basename twin's snapshot could repaint the wrong panel. Anchor
 * precedence matches sdk-skills: exact viewed instance, else viewed project, else no
 * anchor (active session). Unknown/ambiguous anchors resolve to a null snapshot → no
 * frame; never fall back to the active session. The project check reuses
 * projectKeyForCwd so sanitized names (spaces/CJK) still match.
 */
export function sdkContextReplayFrame(getSnapshot, viewProject, viewInstance) {
  if (typeof getSnapshot !== 'function') return null;
  const anchor = viewInstance
    ? { instanceKey: viewInstance }
    : (viewProject ? { project: viewProject } : null);
  const frame = anchor ? getSnapshot(anchor) : getSnapshot();
  if (!frame || typeof frame !== 'object') return null;
  if (viewInstance) {
    const frameInstance = (typeof frame.instanceKey === 'string' && frame.instanceKey) ? frame.instanceKey : null;
    if (frameInstance !== viewInstance) return null; // missing or foreign instance
  }
  if (viewProject) {
    const frameProject = (typeof frame.cwd === 'string' && frame.cwd)
      ? (projectKeyForCwd(frame.cwd) || null)
      : null;
    if (frameProject && frameProject !== viewProject) return null;
  }
  return frame;
}

/**
 * Close open approval modals on every client after a server-side drain of canUseTool
 * approvals (sdk-interrupt Stop, or queue-send-now interrupting a turn mid-approval).
 * Reuses each kind's existing resolve/cancel broadcast type.
 */
function _broadcastApprovalCloses(cancelled, reason) {
  if (!Array.isArray(cancelled) || cancelled.length === 0 || !terminalWss) return;
  for (const { id, kind } of cancelled) {
    if (!id) continue;
    const type = sdkApprovalCloseType(kind);
    const m = JSON.stringify({ type, id, reason });
    terminalWss.clients.forEach((c) => {
      if (c.readyState === 1) { try { c.send(m); } catch {} }
    });
  }
}

/** Reference to sdk-manager's resolveApproval (set by cli.js after import). */
let _sdkResolveApproval = null;
export function setSdkResolveApproval(fn) { _sdkResolveApproval = fn; }
let _sdkAutoCancelApproval = null;
export function setSdkAutoCancelApproval(fn) { _sdkAutoCancelApproval = fn; }

/** Reference to sdk-manager's cancelApproval (set by cli.js after import). */
// 与 _sdkResolveApproval 平行——但语义不同：cancelApproval 让 _waitForApproval resolve
// 一个 cancel sentinel，让 canUseTool 走 deny 分支（而非 allow）。
let _sdkCancelApproval = null;
export function setSdkCancelApproval(fn) { _sdkCancelApproval = fn; }

/** Reference to sdk-manager's sendUserMessage (set by cli.js after import). */
let _sdkSendUserMessage = null;
export function setSdkSendUserMessage(fn) { _sdkSendUserMessage = fn; }

/** Reference to sdk-manager's forceSendUserMessage (set by cli.js after import) — Legacy force injection. */
let _sdkForceSendUserMessage = null;
export function setSdkForceSendUserMessage(fn) { _sdkForceSendUserMessage = fn; }

/** Reference to sdk-manager's interruptTurn (set by cli.js after import). */
let _sdkInterruptTurn = null;
export function setSdkInterruptTurn(fn) { _sdkInterruptTurn = fn; }

/** Reference to sdk-manager's retryInterruptedTurn (set by cli.js after import). */
let _sdkRetryTurn = null;
export function setSdkRetryTurn(fn) { _sdkRetryTurn = fn; }

/** Reference to sdk-manager's getPendingApprovals (set by cli.js after import). */
let _sdkGetPendingApprovals = null;
export function setSdkGetPendingApprovals(fn) { _sdkGetPendingApprovals = fn; }

/** Reference to sdk-manager's getSdkInitSnapshot (set by cli.js after import). */
let _sdkGetInitSnapshot = null;
export function setSdkGetInitSnapshot(fn) { _sdkGetInitSnapshot = fn; }
let _sdkGetSkillsSnapshot = null;
export function setSdkGetSkillsSnapshot(fn) { _sdkGetSkillsSnapshot = fn; }

/** Reference to sdk-manager's getContextUsageSnapshot (set by cli.js after import). */
let _sdkGetContextUsageSnapshot = null;
export function setSdkGetContextUsageSnapshot(fn) { _sdkGetContextUsageSnapshot = fn; }

/** Reference to sdk-manager's getMcpStatusSnapshot (set by cli.js after import). */
let _sdkGetMcpStatusSnapshot = null;
export function setSdkGetMcpStatusSnapshot(fn) { _sdkGetMcpStatusSnapshot = fn; }

/** Reference to sdk-manager's getSessionStateSnapshot (set by cli.js after import). */
let _sdkGetSessionStateSnapshot = null;
export function setSdkGetSessionStateSnapshot(fn) { _sdkGetSessionStateSnapshot = fn; }

/** sdk-manager's getTurnGate (atomic can-start-turn gate) for context-compaction inject. */
let _sdkGetTurnGate = null;
export function setSdkGetTurnGate(fn) { _sdkGetTurnGate = fn; }

/** Per-scope dedupe for context-compaction injects (one confirm → one `/compact`). */
const compactInjectGuard = createCompactInjectGuard();
let _sdkStartAutoCompaction = null;
export function setSdkStartAutoCompaction(fn) { _sdkStartAutoCompaction = fn; }

function _autoPtyScope({ project, cwd, instanceKey }) {
  return normalizeProducerScope({ project, cwd, instance: instanceKey }, _projectName || '', process.env.CCV_PROJECT_DIR || process.cwd());
}

const autoCompaction = createAutoCompaction({
  guard: compactInjectGuard,
  isCurrent: anchor => _v2Writer.currentSidForInstance(anchor.instanceKey) === anchor.sessionId,
  start(anchor, options) {
    if (!isSdkMode) return chatQueue.startAutoCompaction(anchor, options);
    if (!_sdkStartAutoCompaction) return { ok: false, reason: 'sdk-unavailable' };
    const result = _sdkStartAutoCompaction(anchor, options);
    if (result.cancelled?.length) _broadcastApprovalCloses(result.cancelled, 'Turn interrupted');
    return result;
  },
  onInjected({ project, instanceKey }) {
    broadcastWsMessage({ type: 'context-compaction-injected', project, instanceKey, ts: Date.now() });
  },
  onFailure({ instanceKey }, reason, flowId) {
    console.warn('[auto-compaction] %s #%d: %s', instanceKey, flowId, reason);
  },
});

if (!process.env.CCV_IM_PLATFORM) {
  _v2Writer.setOnMainUsage(event => {
    if (isSdkMode) {
      event.turnId = _sdkGetTurnGate?.(event)?.turnId;
      const snap = _sdkGetContextUsageSnapshot?.(event);
      if (snap?.instanceKey === event.instanceKey && snap.sessionId === event.sessionId &&
          snap.cwd === event.cwd && snap.usage?.model === event.model) {
        const size = snap.usage.maxTokens || snap.usage.rawMaxTokens;
        if (Number.isSafeInteger(size) && size > 0) event.sdkWindow = size;
      }
    }
    autoCompaction.observe(event);
  });
}

/** Reference to sdk-manager's getSdkTaskSnapshot (set by cli.js after import). */
let _sdkGetSdkTaskSnapshot = null;
export function setSdkGetSdkTaskSnapshot(fn) { _sdkGetSdkTaskSnapshot = fn; }

/** Reference to sdk-manager's resolveBoundPrimaryInstanceKey (set by cli.js after import). */
let _sdkResolveBoundPrimaryInstanceKey = null;
export function setSdkResolveBoundPrimaryInstanceKey(fn) { _sdkResolveBoundPrimaryInstanceKey = fn; }

/**
 * Cohere a WS attach's `_ccvViewInstance` stamp for the same-cwd twin window (2026-11).
 * A bound-project client whose `boundInstance` hasn't hydrated yet attaches with NO
 * instanceKey, so the stamp would be null and broadcastWsMessage's instance narrowing
 * ("exclude only the differently-stamped") would deliver EVERY same-cwd twin's frames to
 * it. The bound identity is a deterministic function of the cwd, so resolve it HERE at
 * attach time instead of waiting for the client's first /api/live-processes poll.
 * Only ever NARROWS (null → the bound primary): an explicit instanceKey is returned
 * untouched, a non-bound project is left alone (parallel views keep their own anchor), and
 * a single-instance cwd resolves to its only session (narrowing to it is behaviorally
 * identical to project-level for that cwd — no twin frames exist to drop). PTY mode is
 * untouched (isSdkMode gate). Resolution failure / no live session → null (unchanged).
 */
function _cohereAttachInstance(viewProject, sentInstanceKey) {
  const sent = (typeof sentInstanceKey === 'string' && sentInstanceKey) ? sentInstanceKey : null;
  if (sent) return sent;
  if (!isSdkMode || typeof _sdkResolveBoundPrimaryInstanceKey !== 'function') return null;
  if (!viewProject || viewProject !== (_projectName || '')) return null;
  try {
    const boundCwd = process.env.CCV_PROJECT_DIR || process.cwd();
    return _sdkResolveBoundPrimaryInstanceKey(boundCwd) || null;
  } catch (err) {
    reportSwallowed('server.attach-cohere-instance', err);
    return null;
  }
}
// Test seam: exercise _cohereAttachInstance's resolution logic without a live socket.
export { _cohereAttachInstance };

/** Reference to sdk-manager's sendQueuedNow (set by cli.js after import). */
let _sdkSendQueuedNow = null;
export function setSdkSendQueuedNow(fn) { _sdkSendQueuedNow = fn; }

/** Reference to sdk-manager's removeQueued (set by cli.js after import). */
let _sdkRemoveQueued = null;
export function setSdkRemoveQueued(fn) { _sdkRemoveQueued = fn; }

/** Reference to sdk-manager's updateQueued (set by cli.js after import). */
let _sdkUpdateQueued = null;
export function setSdkUpdateQueued(fn) { _sdkUpdateQueued = fn; }

/** Reference to sdk-manager's clearQueued (set by cli.js after import). */
let _sdkClearQueued = null;
export function setSdkClearQueued(fn) { _sdkClearQueued = fn; }

/** Reference to sdk-manager's getQueueSnapshot (set by cli.js after import). */
let _sdkGetQueueSnapshot = null;
export function setSdkGetQueueSnapshot(fn) { _sdkGetQueueSnapshot = fn; }

// Auto-start the viewer after log file init completes
// 工作区模式下由 cli.js 直接 import server.js 触发启动，跳过 _initPromise 自动启动
if (!isWorkspaceMode) {
  _initPromise.then(() => {
    startViewer().then((srv) => {
      if (!srv) return;
      // 延迟 30 秒异步检查更新。
      // 为什么是 30s 而非 3s：空闲/忙判断的核心是 `clients.length`(SSE 已连) + PTY + SDK。
      // 3s 时大多数 client 还没连上 → busy 恒 false → 升级照打断用户。30s 给"活跃会话"留出进入窗口。
      // Check only; an install is always initiated and confirmed by the user.
      // 句柄必须保存:_doStop 要 clearTimeout(stop/start 循环防泄漏);.unref() 防 keep-alive。
      // 测试侧三重防护:此处 unref + updater.js 的 L5 铁闸 + npm test 脚本 DISABLE_NONESSENTIAL_TRAFFIC。
      _updateCheckTimer = setTimeout(async () => {
        let ptyRunning = false;
        try {
          const { getPtyState } = await import('./pty-manager.js');
          ptyRunning = getPtyState().running === true;
        } catch { /* 未加载 pty-manager 或 import 失败 → 当作不 running */ }
        const busy = clients.length > 0 || ptyRunning || _sdkResolveApproval !== null;
        try {
          const result = await checkAndUpdate({ busy, portRange: [START_PORT, MAX_PORT] });
          // major_available / deferred_busy / brew_managed / pnpm_managed 都是"有新版但这次不升级"——
          // 共用 update_major_available 事件渲染 banner（前端不区分子类，命令在 i18n 文案里给）。
          // brew_managed / pnpm_managed 走这里至关重要：否则 Electron / GUI 用户看不到升级提示，
          // 仅 stderr 一行 console.error 在桌面模式下不可见。
          if (result.remoteVersion && result.status !== 'latest' && result.status !== 'disabled' && result.status !== 'error') {
            // 先缓存：之后新连接的 SSE 客户端会在 events 路由里补推此事件
            pendingMajorUpdate = { version: result.remoteVersion, source: result.status };
            const payload = JSON.stringify(pendingMajorUpdate);
            clients.forEach(client => {
              try { sseWrite(client, `event: update_major_available\ndata: ${payload}\n\n`); } catch { }
            });
          }
        } catch (err) { reportSwallowed('server.update-check', err); }
      }, 30_000);
      _updateCheckTimer.unref();
    }).catch(err => {
      console.error('Failed to start CC Viewer:', err);
    });
  });
}

// 进程退出钩子（v1 时代负责临时文件转正；v2 无暂存文件，保留空挂点防
// 未来清理动作无处可挂）
function handleExit() {}
// 防御性单次注册：ESM cache 已保证模块顶层只执行一次，但若未来重构把这段
// 移入函数（cleanupViewer 等）或用 dev hot-reload，缺守卫会导致 handler 堆积
// → 进程退出时多次调用 stopViewer。globalThis flag 兼容所有 import 路径。
if (!globalThis._ccvServerSignalsRegistered) {
  globalThis._ccvServerSignalsRegistered = true;
  process.on('exit', handleExit);
  // hardened：watchdog 5s 强退 + 重复触发立退（防 Windows 上 stopViewer 内部
  // await 挂住导致 .finally(exit) 永不执行 = Ctrl+C 完全无反应）。
  // Also reap scratch/resume children at this PROCESS-level exit point —
  // without it they orphan on SIGINT/SIGTERM (node-pty children are session
  // leaders, not cascade-killed by the OS). killAllScratch is idempotent.
  // _doStop (the session-level stop/start cycle point) deliberately does NOT
  // kill scratch PTYs: Electron tab switches go through it and must not reap a
  // resume child owned by another tab.
  const _hardenedStop = createHardenedCleanup({
    doCleanup: () => Promise.all([
      stopViewer(),
      import('./scratch-pty-manager.js')
        .then(({ killAllScratch }) => killAllScratch())
        .catch((e) => reportSwallowed('server.stop.scratch', e)),
      // Also reap every kept-alive main PTY (cross-project /resume leaves old
      // projects' main PTYs running); idempotent, equals killPty() when single.
      import('./pty-manager.js')
        .then(({ killAllMain }) => killAllMain())
        .catch((e) => reportSwallowed('server.stop.mainpty', e)),
    ]),
  });
  process.on('SIGINT', _hardenedStop);
  process.on('SIGTERM', _hardenedStop);
}

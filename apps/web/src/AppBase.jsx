import React from 'react';
import { ConfigProvider, theme, Modal, Button, message } from 'antd';
import { uploadFileAndGetPath } from './components/terminal/TerminalPanel';
import { DeleteOutlined, ReloadOutlined } from '@ant-design/icons';
import { isMobile, isPad, hasNativeZoom } from './env';
import { isOverModalPortal } from './utils/dragGuards';
import WorkspaceList from './components/dashboard/WorkspaceList';
import NewProjectModal from './components/dashboard/NewProjectModal';
import OpenFolderIcon from './components/common/OpenFolderIcon';
import LogTable from './components/viewers/LogTable';
import { t, getLang, setLang } from './i18n';
import { askAutoAnswerPrefValue, AUTO_APPROVE_FULL } from './utils/autoApproveOptions';
import { SettingsContext } from './contexts/SettingsContext';
import { formatTokenCount, filterRelevantRequests, isRelevantRequest, visibleRequests, appendCacheLossMap, extractCachedContent } from './utils/helpers';
import { snapToPreset, stepPreset } from './utils/displayScaleHelper';
import { isMainAgent, isSessionBoundary } from '@ccv/core/contentFilter';
import { apiUrl, getBasePath } from './utils/apiUrl';
import { publish as publishWorkflowUpdate } from './utils/workflowStore';
import { publishScheduledTaskEvent } from './utils/scheduledTaskEvents';
import { reasonLabel } from './utils/scheduleDescription';
import { publish as publishTaskUpdate, clearTasks as clearTaskStore } from './utils/taskStore';
import { clear as clearSdkTaskTracker, resetForView as resetSdkTaskTrackerForView, hasSdkState as sdkTaskTrackerHasState } from './utils/sdkTaskTracker';
import { reportSwallowed } from './utils/errorReport';
import { shouldWipeApprovalDismissal } from './utils/approvalDismissal';
import { attachMainPty, closeProjectPty, resumeSession } from './utils/resumeSessions';
import { readViewedWorkspace, writeViewedWorkspace, clearViewedWorkspace, resolveRestoredViewScope, resolveCwdForView } from './utils/viewedWorkspaceStorage';
import { readDeepLinkToken, classifyDeepLinkToken, writeDeepLinkToken, clearDeepLinkToken, registerTmpDeepLink, resolveTmpDeepLink, lookupTmpDeepLink, mintTmpDeepLinkId } from './utils/deepLink';
import { createViewStateCache } from './utils/viewStateCache';
import { reboundAffectsView } from './utils/reboundScope';
import { playEvent as playVoiceEvent, unlockAudio, setTurnEndCooldownMs } from './utils/voicePackPlayer';
import { getDefaultBindingsForLocale as vpDefaultBindingsForLocale } from '@ccv/core/voice-pack-events';
import { mergeVoicePackInto } from '@ccv/core/approval-modal-prefs';
import { saveEntries, loadEntries, clearEntries, getCacheMeta } from './utils/entryCache';
import { assignMessageTimestamps, applyInPlaceLastMsgReplace, getSessionStableId, resolveDisplaySessions, getLatestSessionByActivity, resolveHydratedPin, runPinHydration, applyBatchEntryTimestamps, resolveTakeoverStableId, shouldFollowLatest, shouldReleaseTakeoverOnBoundary, getSeqEpochUuid, resolveDeepLinkViewTarget } from './utils/sessionManager';
import { mergeMainAgentSessions as _mergeMainAgentSessions, isMergeBlockedEntry, shouldDegradeBrokenMerge } from './utils/sessionMerge';
import { reconstructEntries, createIncrementalReconstructor } from '@ccv/core/delta-reconstructor';
import { normalizeV2Entries, createV2IncrementalReconstructor, isV2TranscriptDisplayLine, isMetadataRow } from '@ccv/core/v2-transcript-normalizer';
import { createEntrySlimmer, createIncrementalSlimmer, internEntryBigFields } from './utils/entry-slim.js';
import { yieldToMain, runChunkedPass, INGEST_BATCH_SIZE } from './utils/ingestPipeline.js';
import { rowToListItem } from './utils/v3Rows.js';
import { createV3Assembler } from './utils/v3Assembler.js';
import { createChannelState, appendJournal, cacheKeyForScope, clearChannelTimers } from './utils/viewChannelState';
import { createChannelManager, scopeKeyFor, scopeOfKey, BOUND_CHANNEL_KEY } from './utils/sseChannels';
import { createMuxTransport } from './utils/wsMuxTransport';
import { projectKeyFromCwd, projectDisplayName } from './utils/projectKeyFromCwd';
import { reinitializeMermaid } from './hooks/useMermaidRender';
import './components/plugins/panelRuntime'; // side-effect: installs window.CCV before any panel bundle runs
import styles from './App.module.css';

export { styles };

export const MAX_SESSIONS = (isMobile && !isPad) ? 30 : 100;
// /clear 后乐观水位：把上下文血条压到这个百分比，下一次 context_window SSE 推送会自动覆盖回真实值
export const OPTIMISTIC_CLEAR_PERCENT = 5;
// 日志管理弹窗 v2 视图的服务端分页大小（条/页）
const LOG_PAGE_SIZE = 50;

// Staleness bound for the turn-level loading flag: a hook-only turn whose Stop
// POST was lost (or PTY hooks deleted post-boot) would otherwise pin the spinner
// forever. Zero streaming activity for this long ⇒ the clear signal was lost;
// fall back to the legacy debounced behavior (never worse than pre-turnActive).
const TURN_ACTIVE_STALE_MS = 30 * 1000;
// Double-ring suppression window: the authoritative agent_loop_end and the legacy
// debounced turn_end for the SAME boundary share one `ts` (PTY: identical; SDK: the
// loop end is stamped a few ms after the result that scheduled the debounced frame),
// so a small window — not an exact match — absorbs the inter-frame gap.
const AGENT_LOOP_END_SUPPRESS_MS = 1500;

// SSE channel watchdog: no frame of ANY kind for this long ⇒ reconnect. Also
// the freshness bound of the warm-switch gate (a channel whose last frame is
// older than this is treated as stale and resumed with ?since).
const CHANNEL_HEARTBEAT_MS = 45000;
// View-switch overlay backstop: a lost load_end must not pin the overlay up.
const RESUME_SWITCH_BACKSTOP_MS = 30000;

// Named SSE frames → the AppBase handler each dispatches to. Every handler is
// channel-aware: `(channel, event) => void`. Registration wraps each with the
// per-channel stale() guard + heartbeat touch (see _bindChannelEvents).
const CHANNEL_FRAME_HANDLERS = {
  'stream-progress': '_onStreamProgress',
  'migrate_prompt': '_onMigratePrompt',
  'update_major_available': '_onUpdateMajorAvailable',
  'update_progress': '_onUpdateProgress',
  'resume_bypassed': '_onResumeBypassed',
  'load_start': '_onLoadStart',
  'load_chunk': '_onLoadChunk',
  'sid-not-found': '_onSidNotFound',
  'load_end': '_onLoadEnd',
  'full_reload': '_onFullReload',
  'workspace_started': '_onWorkspaceStarted',
  'workspace_stopped': '_onWorkspaceStopped',
  'context_window': '_onContextWindow',
  'kv_cache_content': '_onKvCacheContent',
  'workflow_update': '_onWorkflowUpdate',
  'task_update': '_onTaskUpdate',
  'proxy_profile': '_onProxyProfile',
  'retry_config': '_onRetryConfig',
  'ping': '_onPing',
  'server_config': '_onServerConfig',
  'v2_requests': '_onV2Requests',
  'v2_requests_delta': '_onV2RequestsDelta',
  'v3_conv': '_onV3Conv',
  'v3_resp': '_onV3Resp',
  'session_pin': '_onSessionPin',
  'scheduled_tasks': '_onScheduledTasks',
  'turn_active': '_onTurnActive',
  'turn_end': '_onTurnEnd',
  'agent_loop_start': '_onAgentLoopStart',
  'agent_loop_end': '_onAgentLoopEnd',
  'im_log_update': '_onImLogUpdate',
  'streaming_status': '_onStreamingStatus',
};

// AntD 主题配置：模块顶层冻结常量。
// 旧实现是 getter 每次 render 返回新字面量，导致 antd cssinjs useTheme cache 永远 miss、
// flattenToken 反复跑。顶层常量保证主题不变时引用稳定。
const LIGHT_THEME_CONFIG = Object.freeze({
  algorithm: theme.defaultAlgorithm,
  token: Object.freeze({
    colorPrimary: '#0969DA',
    colorBgContainer: '#FFFFFF',
    colorBgLayout: '#FAFAFA',
    colorBgElevated: '#FFFFFF',
    colorBorder: '#E0E0E0',
    controlOutline: 'transparent',
    controlOutlineWidth: 0,
  }),
});

const DARK_THEME_CONFIG = Object.freeze({
  algorithm: theme.darkAlgorithm,
  token: Object.freeze({
    colorPrimary: '#1668dc',
    colorBgContainer: '#111',
    colorBgLayout: '#0a0a0a',
    colorBgElevated: '#1e1e1e',
    colorBorder: '#2a2a2a',
    controlOutline: 'transparent',
    controlOutlineWidth: 0,
  }),
  components: Object.freeze({
    Dropdown: Object.freeze({
      // The dark-algorithm default paints selected menu items with colorPrimary
      // text (#1668dc) on a dark-blue controlItemBgActive, which is low-contrast
      // on the elevated dropdown bg. White text keeps the selection legible.
      // (The rule lives in the Dropdown component's own style, keyed off
      // colorPrimary — overriding Menu.itemSelectedColor does not reach it.)
      colorPrimary: '#fff',
    }),
  }),
});

/**
 * 共享基类：包含 PC 和 Mobile 通用的状态管理、SSE 通信、数据处理、偏好设置等逻辑。
 * 子类 App (PC) 和 Mobile 各自实现 render() 方法。
 *
 * settings 数据(claude-settings + preferences)集中由 SettingsContext 提供;
 * setLang / setClaudeConfigDir 这两个全局副作用已搬到 SettingsProvider 的 fetch 回调。
 * AppBase 仍保留本地 state 副本用于即时 UI 反馈,POST 写入走 this.context.updatePreferences。
 */
class AppBase extends React.Component {
  static contextType = SettingsContext;

  constructor(props) {
    super(props);
    // Monotonic sequence guarding _loadProxyProfiles against out-of-order responses, plus the
    // last instanceKey a load was issued for — lets the 5s live-projects poll skip re-fetching
    // when the resolved view key hasn't changed (the boot fetch is parameterless/global, so the
    // first bound-view refine on null→key must still fire).
    this._proxyLoadSeq = 0;
    this._lastProxyViewKey = undefined;
    // 从 localStorage 恢复缓存倒计时
    const savedExpireAt = parseInt(localStorage.getItem('ccv_cacheExpireAt'), 10) || null;
    const savedCacheType = localStorage.getItem('ccv_cacheType') || null;
    // 只恢复尚未过期的缓存
    const now = Date.now();
    const cacheExpireAt = savedExpireAt && savedExpireAt > now ? savedExpireAt : null;
    const cacheType = cacheExpireAt ? savedCacheType : null;
    this.state = {
      requests: [],
      // Agent-Loop full-history load: while the analysis modal is open, the cold
      // load uses limit=0 (all entries) instead of the windowed limit. Transient;
      // reset to windowed limit when the modal closes.
      agentLoopFullLoad: false,
      // Wire v3 (flagged): request-list metadata rows — the list's data source
      // when the server announces wireV3 via server_config. Row identity for
      // live upserts is (sessionId, seq); timestamp|url stays the cross-channel
      // locate/dedup identity shared with `requests`.
      v2Rows: [],
      v2RowsMeta: { totalCount: 0, hasMore: false, oldestTs: '' },
      selectedIndex: null,
      viewMode: 'raw',
      cacheExpireAt,
      cacheType,
      mainAgentSessions: [], // [{ messages, response }]
      // 「仅展示当前会话」锁定的会话稳定 id（= 会话起点 ts）；null = 未锁定。
      // 服务端持久化（按项目），同进程多端经 SSE 实时一致。
      // 命名提示：本字段就是服务端 /api/session-pin 里的 `pinnedSessionId`（同一个值，Ts/Id 同物）。
      pinnedStableId: null,
      // /resume view-attach: which sid's stream the main chat view is currently
      // rendering (lowercased uuid), or null = follow-latest. While set, the SSE
      // is scoped to /events?sid=<uuid> and follow-latest is suspended; released
      // by a genuine new-primary boundary, a project switch, or the detach chip.
      attachedSid: null,
      // Parallel-project view: which project's session the main view is showing
      // (a project name), or null = the bound project. Set by a parallel-project
      // chip click; scopes the SSE to /events?project=<name> (cold-loads that
      // project's current session + routes its live feed) without touching any
      // process. Cleared on a workspace switch.
      viewedProject: null,
      // Multi-instance (2026-10-06): the instanceKey of the viewed process when a same-cwd
      // project runs two concurrent instances. Paired with viewedProject: it scopes the SSE
      // to /events?project=<name>&instance=<key> (each instance cold-loads + live-feeds its
      // OWN session) and pins terminal sends/attach to this exact process. null = the
      // instance-agnostic default (single-instance / bound view).
      viewedInstance: null,
      // Bump on every successful project-tab close to force an immediate
      // /api/live-processes re-fetch in the Header (the 5s poll is the
      // backstop only) so a closed tab disappears immediately.
      liveProcessRefreshToken: 0,
      // View switch in flight: { uuid } while a ?sid / ?project cold load is
      // running. Drives the chat/terminal switch overlay. Cleared on load_end
      // (30s timeout backstop guards against a lost SSE event).
      resumeSwitch: null,
      // New-parallel-project picker modal (header [+] button).
      newProjectOpen: false,
      importModalVisible: false,
      migratePromptVisible: false, // 1.7.0 P2: startup v1→v2 migration prompt
      migratePromptData: null,     // {files, totalBytes, otherProjects, continued}
      unmigratedV1Count: 0,        // v1-view hint row + migrate-button gating
      unmigratedV1Bytes: 0,
      v1FileCount: 0,      // v1 files ON DISK — gates the v1-view entry link
      logView: 'v2',       // logs-modal view: 'v2' (default) | 'v1' (legacy files)
      localLogs: [],       // v2 view: current page rows [{file, kind, timestamp, size, turns, preview}]
      localLogsTotal: 0,   // v2 view: total sessions in current project (drives the pager)
      localLogsPage: 1,    // v2 view: current page (server-side paginated)
      localLogsV1: {},     // v1 view data ({ projectName: [{file, timestamp, size}] })
      localLogsLoading: false,
      allLogProjects: [],  // LOG_DIR 下所有项目名（弹窗项目切换下拉的选项）
      logViewProject: '',  // 弹窗内「正在查看的项目」；'' = 跟随 currentProject（活动项目）
      refreshingStats: false,
      wireV2Convert: null, // wire-v2 S8 迁移任务状态快照（GET /api/wire-v2-convert），弹窗打开期间轮询
      showAll: false,
      lang: getLang(),
      userProfile: null,    // { name, avatar }
      projectName: '',
      projectDisplayName: '',
      // claude 自己存的项目偏好 model（~/.claude.json projects[cwd].lastModelUsage 推断），
      // 用作 AppHeader 血条 calibration 'auto' 启动期的回落 hint（避 haiku init ping 误判 200K）。
      // 初值 null = 还没拿到；/api/claude-settings 与 workspace_started SSE 都会塞值。
      claudeProjectModel: null,
      // SDK-mode session launch model (from the sdk-init WS message, lifted up from ChatView
      // via onSdkModel). Rendered as the input-bar proxy chip's hot-switch fallback — only
      // when the proxy chip renders nothing. null = unknown / not SDK mode.
      sdkModel: null,
      resumeRememberChoice: false,
      autoApproveSeconds: -1, // 自动审批倒计时秒数；默认免审批（0=关闭 / N=N 秒后自动批准 / -1=免审批 / -2=完全免审批）
      logDir: '',
      // Global Settings "Workspace launch directory" (machine-global override persisted to
      // preferences.json). workspacesRoot = the configured override ('' when unset);
      // workspacesRootEffective = the currently-effective base (env > pref > default) shown
      // as the input's placeholder/hint. Both are admin-gated by the server.
      workspacesRoot: '',
      workspacesRootEffective: '',
      themeColor: /Windows/i.test(navigator.userAgent) ? 'dark' : 'light',
      displayScale: 100, // 整体显示缩放百分比(100=原始大小),仅 Electron 桌面经 webFrame.setZoomFactor 原生缩放;浏览器交由原生快捷键

      claudeMissing: false,
      updateModalVisible: false,
      fileLoading: false,
      fileLoadingCount: 0,
      fileLoadingBytes: null,
      isDragging: false,
      // 桌面分区拖拽反馈:当前外部文件拖拽悬停的响应区(目前仅 'chat' = 对话+终端合并区)。
      // App.jsx 把它写成 Layout 的 data-external-drag-zone 属性,各 zone 的遮罩纯 CSS 点亮;
      // Mobile 不设置该属性,沿用 isDragging 的全屏 overlay。
      dragZone: null,
      selectedLogs: new Set(),   // Set<file>
      cliMode: false,
      sdkMode: false,
      sdkContextClearVersion: 0,
      boundInstance: null,
      workspaceMode: false,
      serverCachedContent: null,
      updateInfo: null,
      pendingUploadPaths: [],
      uploadingDrop: [], // [{id,name}] — 拖拽上传在途占位(spinner-only),供 ChatView 调谐 uploadingItems 实现「上传未完成时按发送→缓发不漏图」
      contextWindow: null,
      contextBarOptimistic: false, // /clear 后的乐观水位重置，下一次 context_window SSE 自动清除
      contextBarLocked: false, // /clear 触发后强制血条 0K (0%)，到用户发出非 /clear 消息时解锁
      isStreaming: false,
      // Turn-level loading truth (whole user-prompt turn, incl. local tool execution
      // between API calls). Sources: PTY = `turn_active` SSE (UserPromptSubmit hook /
      // raw Stop POST / queue-suppress); SDK = `sdk-session-state` WS (lifted from
      // ChatView via onSdkSessionState). `isStreaming` still tracks per-API-call
      // streaming; its falling edge is GATED by this flag so the spinner survives
      // tool gaps. See the streaming_status handler below.
      turnActive: false,
      streamingLatest: null, // { timestamp, url, content, model } — Live typewriter overlay for latest assistant message
      proxyProfiles: [],
      activeProxyId: 'max',
      defaultConfig: null,
      // 按角色分源：子 Agent/Teammate 的存储分配（'follow'|'max'|profile id）+ 官方端点标志
      // （main=Default 且官方端点时分配区隐藏、存储分配休眠）。两者均由 GET /api/proxy-profiles 下发。
      proxyRoles: { subagent: 'follow', teammate: 'follow' },
      proxyOfficialDefault: true,
      // 代理重试配置（GET /api/retry-config 注入；SSE 'retry_config' 刷新）
      retryConfig: null,
      retryDefaults: null,
      // ─── Approval modal global state ───
      // approvalGlobal: { ptyPlan?, ask? } currently active in the (single) ChatView mounted in this app instance.
      // Each entry carries { id, ..., handlers } as bubbled by ChatView.componentDidUpdate.
      // Permission stays inline-only — it does NOT pop the global modal. SDK ExitPlanMode reuses
      // the 'ptyPlan' kind (ChatView bubbles it via onPendingPtyPlan), so SDK plans pop the modal too.
      approvalGlobal: { ptyPlan: null, ask: null },
      // approvalDismissedIds: pending ids the user has chosen to minimize. Reopens via bell / chip.
      approvalDismissedIds: new Set(),
      // approvalOtherTabs: aggregated state from other Electron tabs, pushed by main via tabBridge.onApprovalBroadcast.
      approvalOtherTabs: [],
      // approvalOwnPending: 当前 tab 在 main 进程聚合的 pending 计数（来自 approval-broadcast.ownPending）。
      // 仅信息性使用（bell badge 显示「服务端记得有 N 条 pending」），不试图重写 approvalGlobal——
      // approvalGlobal 含 questions / handlers 闭包无法跨 IPC 序列化，权威源是 ChatView 的 pendingAsk / pendingPtyPlan。
      approvalOwnPending: { ask: 0, ptyPlan: 0 },
      // ownTabId: numeric tab id pushed by main once on view init (electron only). null in pure web mode.
      ownTabId: null,
      // approvalPrefs: user toggles persisted to /api/preferences.
      // soundEnabled = 合并后的"审批提示音"主开关（默认 ON），voicePack.enabled 始终 == soundEnabled。
      // hydrate 时如检测到老版本独立两字段不一致，会强制对齐并一次性写回 server。
      // events.turnEnd 仍默认 null（disabled，避免每轮都响）。
      // Locale-aware initial seed: zh / zh-TW 新用户首次拿 sanguo，其它走 default (butler)。
      // getLang() 在 i18n.js 模块加载时已调过 setLang(detectLanguage())（i18n.js:9465），
      // AppBase constructor 进入这里时 currentLang 已就绪 — 单测见 voice-pack-events.test.js。
      // 注意：这是 React state 初始 seed，不是 dynamic 重计算。运行时切语言不会重 seed
      // binding（避免静默改变用户持久化选择 — "no silent migration" P0 规则）。
      approvalPrefs: {
        modalEnabled: true,
        soundEnabled: true,
        notifyOnlyWhenHidden: true,
        planAutoApproveSeconds: 60, // 「Plan 自动审批」倒计时秒数（0=关 / N=N 秒后自动批准 / -1=立即；与权限档不同：Plan 无 -2 完全免审批档）；CLI(PTY) 与 SDK 路径
        askAutoAnswerMinutes: 5, // 「问答题托管」分钟数（null=不托管 / 0=立即 / N=N 分钟后服务端自动回答）
        voicePack: {
          enabled: true,
          volume: 0.3,
          events: { ...vpDefaultBindingsForLocale(getLang()) },
        },
      },
    };
    // Per-project view-state cache (multi-project tab switch, 2026-10): keeps a
    // bounded snapshot of each departing project's conversation view so switching
    // BACK restores instantly + resumes with `?project=<p>&since=<lastTs>` (the
    // "slow switch" fix), instead of a full cold reload every time.
    this._viewCache = createViewStateCache();
    // pin 竞态守卫（_maintainPinState/_hydratePin/session_pin SSE 用）：
    //  _isHydratingPin   — 服务端 pin 的 GET 在途；期间禁 lazy-lock + 禁 persist，防抢在真值返回前误锁/回写。
    //  _applyingRemotePin — 正在采纳服务端值（hydrate/SSE）；期间禁 persist，防把服务端值当本地改动回 POST（防回环）。
    //  _hydratePinSeq    — monotonic token per hydrate round; a GET that resolves after a
    //                      newer hydrate started (project switch, another reconnect) is discarded.
    this._isHydratingPin = false;
    this._applyingRemotePin = false;
    this._hydratePinSeq = 0;
    this._resumeSwitchTimer = null;
    // tmp deep-link alias binding: mintTmpDeepLinkId's per-view alias is keyed to the
    // session stableId it was minted for, so a tmp minted for one session is never
    // resolved/re-targeted at another session's uuid (see _syncDeepLinkForView).
    this._tmpDeepLinkStableId = null;
    // View-attach (attachedSid state, ?sid re-scope, sid filters) is always on;
    // with no attach in effect (attachedSid null) it reduces to the pre-attach
    // behavior exactly.
    this._autoSelectTimer = null;
    this.mainContainerRef = React.createRef();
    this._layoutRef = React.createRef();
    // P0 perf: O(1) request dedup index (rendered view; rebuilt on every switch)
    this._requestIndexMap = new Map();
    // P0 perf: rAF batching for SSE messages (rendered view)
    this._pendingEntries = [];
    this._flushRafId = null;
    // 增量维护的 KV-Cache 缓存内容（稳定引用，不受 inProgress 闪烁影响）
    this._lastKvCacheContent = null;
    this._sseSlimmer = null; this._sseReconstructor = null;
    // V2 transcript (Claude Code 2.x JSONL) live normalizer: lazy init + the
    // cold-loaded synthetic entry used to seed its baseline on first live row.
    this._v2SseReconstructor = null;
    this._v2ColdSeed = null;
    // 冷启动分帧摄取管线（_runColdIngestCore）并发控制：
    // - _ingestRunning 在途时 live 条目入 _liveGateBuffer（见 handleEventMessage），
    //   提交后统一泄洪，防止 live 条目与未提交基线交错污染 sessionMerge
    // - _ingestToken 自增令牌：任何 baseline 重置路径（重连/full_reload/workspace 切换/
    //   新管线启动）bump 即废弃在途管线，废弃管线不 setState
    this._ingestRunning = false;
    this._ingestToken = 0;
    this._liveGateBuffer = [];
    this._ingestProgressCount = 0;
    // V3 live-assembly window state. `_v3PendingLive.push` (v3_conv/v3_resp/
    // v2_requests_delta listeners) and the `_ingestLiveEntry` gate read these
    // directly — initialize so the first cold v3 load can never hit a
    // TypeError on a queued frame. Single-instance: only the rendered channel
    // ever cold-loads (tap channels drop load frames).
    this._v3Assembling = false;
    this._v3AssemblingChannel = null;
    this._v3PendingLive = [];
    this._v3ColdRows = null;
    // Per-workspace SSE channels (2026-10): one persistent EventSource per view
    // scope. The RENDERED channel's vm.react is the authoritative copy of this
    // view's state slice; background ("tap") channels keep their own vm and a
    // live-entry journal, so switching back is a warm state swap — no teardown,
    // no cold load, and no cross-scope state on one connection.
    // WS-mux transport: prefers ONE shared /ws/mux socket (a logical stream per scope) and
    // transparently falls back to a native EventSource on the SAME url when the mux cannot
    // serve (capability) or a single stream fails (per-stream). SSE is the always-on fallback.
    // onRuntimeFallback: the transport exhausted its transient-reconnect budget → the facade
    // is handed back CLOSED. Rebuild that channel immediately (fresh-cursor reconnect) instead
    // of waiting the 45s heartbeat — otherwise the view sits frozen for up to 45s where a
    // native EventSource would have self-healed in seconds.
    this._streamTransport = createMuxTransport({
      openEventSource: (url) => new EventSource(apiUrl(url)),
      reportSwallowed,
      onRuntimeFallback: (facade) => {
        try {
          for (const ch of this._channels._channels.values()) {
            if (ch.es === facade && !ch.closed) { this._onChannelHeartbeatTimeout(ch); break; }
          }
        } catch (err) { reportSwallowed('ws.mux.handback', err); }
      },
    });
    this._channels = createChannelManager({
      openEventSource: (url) => this._streamTransport.open(url),
      // rendered + bound + the most-recent parallel view (HTTP/1.1 ~6/origin).
      maxChannels: 3,
      heartbeatMs: CHANNEL_HEARTBEAT_MS,
      reconnectBudget: 10,
      // Legacy reconnect pacing (matches the pre-channel _reconnectSSE backoff).
      backoff: (n) => Math.min(2000 * Math.pow(2, n - 1), 32000),
      onEvict: (ch) => this._onChannelEvict(ch),
      // Budget spent: the manager keeps probing every slowRetryMs — tell the
      // user once per exhaustion cycle (reset when a socket reopens).
      onReconnectExhausted: () => { try { message.warning(t('ui.sseReconnectExhausted')); } catch {} },
      handlers: {
        onCreate: () => createChannelState(),
        onFrame: (channel, name, event) => this._onChannelFrame(channel, name, event),
        onBind: (channel, es, stale) => this._bindChannelEvents(channel, es, stale),
        onOpen: (channel) => this._onChannelOpen(channel),
        onError: () => console.error('SSE连接错误'),
        onHeartbeatTimeout: (channel) => this._onChannelHeartbeatTimeout(channel),
      },
    });
    // ?logfile= read-only mode runs with NO channel; the local vm backs the
    // rendered view there so every vm-scoped reader stays on one code path.
    this._localVm = createChannelState();
  }

  /** 批量剪枝 entries：清空旧 MainAgent 的 body.messages，保留最后一条完整。
   *  v3: intern body.tools / body.system 让所有 entry 共享 pool 引用 */
  // Centralised document.title writer. Empty / missing projectName falls back to
  // the literal app name to keep the browser tab from showing a stale name
  // across reloads.
  _applyDocTitle = (projectName) => {
    try {
      if (typeof document === 'undefined') return;
      document.title = projectName || 'CC Viewer';
    } catch { /* ignore — title is cosmetic, never block */ }
  };

  _batchSlim(entries) {
    for (let i = 0; i < entries.length; i++) entries[i] = internEntryBigFields(entries[i]);
    const slimmer = createEntrySlimmer(isMainAgent);
    for (let i = 0; i < entries.length; i++) slimmer.process(entries[i], entries, i);
    slimmer.finalize(entries);
  }

  /** Rebuild the O(1) request dedup index from a full entries array. */
  _rebuildRequestIndex(entries) {
    this._requestIndexMap.clear();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      this._requestIndexMap.set(`${e.timestamp}|${e.url}`, i);
    }
    // Reset incremental cache loss state — next render will do a full pass
    const vm = this._renderedVm();
    vm.cacheLossProcessedCount = 0;
    vm.cacheLossLastMainAgent = null;
    vm.cacheLossMap = new Map();
    this._lastKvCacheContent = null;
    this._sseSlimmer = null; this._sseReconstructor = null;
    this._v2SseReconstructor = null;
    this._v2ColdSeed = null;
  }

  // 给子组件(ChatView / TerminalPanel)一次性注入 SettingsContext 的所有字段。
  // 不能直接给它们绑 contextType — 它们已绑 TerminalWsContext,class 一次只能一个。
  _settingsProps() {
    const ctx = this.context || {};
    return {
      claudeSettings: ctx.claudeSettings,
      preferences: ctx.preferences,
      onUpdatePreferences: ctx.updatePreferences,
      onUpdateClaudeSettings: ctx.updateClaudeSettings,
      // 把 lang 塞进 settings spread,让 App / Mobile 入口都自动拿到,
      // 避免 ChatMessage 切语言时只在桌面端刷新而漏移动端。
      lang: this.state.lang,
    };
  }

  // 这 5 个偏好的唯一真相源是 SettingsContext(preferences/claudeSettings);
  // App/Mobile render 时直接派生往下传 prop,不再镜像进本地 state。
  // context 未就绪(fetch 前)时用与原初始 state 一致的默认值兜底。
  _prefValues() {
    const prefs = (this.context && this.context.preferences) || {};
    const cs = (this.context && this.context.claudeSettings) || {};
    return {
      collapseToolResults: prefs.collapseToolResults ?? true,
      expandThinking: !!prefs.expandThinking,
      expandDiff: !!prefs.expandDiff,
      showFullToolContent: !!prefs.showFullToolContent,
      minimalChat: prefs.minimalChat ?? true,
      showThinkingSummaries: !!cs.showThinkingSummaries,
    };
  }

  // 把 /api/preferences 回包水合进散落在 this.state 的偏好字段（autoApproveSeconds / approvalPrefs /
  // themeColor / displayScale / resumeAutoChoice 等，区别于 _prefValues() 直接读 context 的那几个）。
  // 初次加载与 refreshAllPrefs（toggle「项目独立配置」后）共用，避免抽屉里这半数控件读到旧的全局值。
  _hydratePrefsFromData = (data) => {
    if (!data) return;
    if (data.lang) this.setState({ lang: data.lang });
    // collapseToolResults / expandThinking / expandDiff / showFullToolContent
    // 不再镜像进 state —— render 经 _prefValues() 直接读 context.preferences。
    if (typeof data.autoApproveSeconds === 'number') {
      this.setState({ autoApproveSeconds: data.autoApproveSeconds });
    }
    // Approval modal preferences (defaults already in initial state — only override when persisted).
    if (data.approvalModal && typeof data.approvalModal === 'object') {
      // setState updater 不做 side effect，先在外层算 next + mismatch，再 setState + POST + IPC。
      const prevPrefs = this.state.approvalPrefs;
      const mergedVP = mergeVoicePackInto(prevPrefs.voicePack, data.approvalModal.voicePack);
      const next = {
        modalEnabled: data.approvalModal.modalEnabled !== undefined ? !!data.approvalModal.modalEnabled : prevPrefs.modalEnabled,
        soundEnabled: data.approvalModal.soundEnabled !== undefined ? !!data.approvalModal.soundEnabled : prevPrefs.soundEnabled,
        notifyOnlyWhenHidden: data.approvalModal.notifyOnlyWhenHidden !== undefined ? !!data.approvalModal.notifyOnlyWhenHidden : prevPrefs.notifyOnlyWhenHidden,
        planAutoApproveSeconds: typeof data.approvalModal.planAutoApproveSeconds === 'number' ? data.approvalModal.planAutoApproveSeconds : prevPrefs.planAutoApproveSeconds,
        // null-aware: 持久化的 null（不托管）是合法值,不能用 typeof number 判断——
        // 那会把 null 当"未持久化"而保留内存里的陈旧非 null 值。
        askAutoAnswerMinutes: data.approvalModal.askAutoAnswerMinutes !== undefined ? data.approvalModal.askAutoAnswerMinutes : prevPrefs.askAutoAnswerMinutes,
        voicePack: mergedVP,
      };
      // 合并开关迁移：server 端 soundEnabled !== voicePack.enabled 时以 soundEnabled 为准强制对齐（幂等回写）。
      const mismatch = !!next.voicePack.enabled !== !!next.soundEnabled;
      if (mismatch) {
        next.voicePack = { ...next.voicePack, enabled: next.soundEnabled };
      }
      this.setState({ approvalPrefs: next });
      // updatePreferences 顶层浅 merge：必须传完整 next（含 voicePack 子树），否则 events/volume 被砍。
      if (mismatch) {
        this.context?.updatePreferences?.({ approvalModal: next });
      }
      // 同步给 electron main 进程（voicePack 不发——播放在 renderer）。
      try {
        const { voicePack: _omit, ...forIpc } = next;
        window.tabBridge?.setApprovalPref?.(forIpc);
      } catch (e) { console.warn('[approvalPref IPC] hydrate sync failed:', e); }
    }
    // hydrate：prefs 没存过 themeColor 时回退当前 state（首次安装 'light'）。不写回 prefs，但同步 localStorage。
    const effective = (data.themeColor === 'light' || data.themeColor === 'dark')
      ? data.themeColor
      : this.state.themeColor;
    this._applyTheme(effective);
    // 整体显示大小：prefs 为准（跨设备），没存过回退当前 state(默认 100)。
    this._applyDisplayScale(data.displayScale ?? this.state.displayScale);
    // filterIrrelevant 默认 true，showAll = !filterIrrelevant
    const filterIrrelevant = data.filterIrrelevant !== undefined ? !!data.filterIrrelevant : true;
    this.setState({ showAll: !filterIrrelevant });
    if (data.logDir) {
      this.setState({ logDir: data.logDir });
    }
    // Workspace launch directory override + effective (admin-gated server-side; both absent
    // for non-admin callers). Seed both so the Global Settings row shows the configured value.
    if (data.workspacesRoot != null || data.workspacesRootEffective != null) {
      this.setState({
        workspacesRoot: typeof data.workspacesRoot === 'string' ? data.workspacesRoot : '',
        workspacesRootEffective: typeof data.workspacesRootEffective === 'string' ? data.workspacesRootEffective : '',
      });
    }
    // URL 参数覆盖主题（白名单校验防 XSS）。一次性覆盖，不写回 prefs，但同步 localStorage。
    const urlTheme = new URLSearchParams(window.location.search).get('theme');
    if (urlTheme === 'light' || urlTheme === 'dark') {
      this._applyTheme(urlTheme);
    }
  };

  // 重新拉取偏好并重跑本地 state 水合（toggle 项目独立配置后、admin 改完他人 fork 后调用）。
  refreshAllPrefs = () => {
    const p = this.context?.refreshPreferences?.();
    if (!p || typeof p.then !== 'function') return Promise.resolve(null);
    return p.then(d => { if (d) this._hydratePrefsFromData(d); return d; });
  };

  // 切换「启动项目独立配置」：开启 = 把当前全局偏好 fork 到本项目；关闭 = 删除该 fork。
  // 服务端按当前项目 key 处理；成功后整刷一遍偏好（GET 会据 fork 解析出有效值）。
  handleToggleProjectScoped = (enabled) => {
    return fetch(apiUrl('/api/project-prefs/toggle'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !!enabled }),
    }).then(r => (r.ok ? r.json() : null))
      .then((resp) => {
        // 服务端确认后立刻乐观翻 _projectScoped，关掉"确认→refresh 到位"窗口内偏好写误投全局的风险；
        // 随后 refreshAllPrefs 再按 fork 解析出的有效值整体校准。toggle 失败(resp 为 null)则只刷新校准。
        if (resp) this.context?.mergeLocalPreferences?.({ _projectScoped: !!enabled });
        return this.refreshAllPrefs();
      })
      .catch(() => this.refreshAllPrefs());
  };

  // ─── 「仅展示当前会话」会话锁定（pin） ──────────────────────────
  // 生效的「仅展示当前会话」值：本地日志模式强制关闭（须看全量历史），否则取 _prefValues()
  // （含 Windows 未设时默认开启），与 App.jsx render 传给 ChatView 的口径一致。
  // 1.7.0: 「仅展示当前会话」是唯一模式（v2 无跨文件日志连续性）；本地日志查看
  // （一个 v2 会话可含多个 /clear epoch 展示会话）仍展示全部。
  _effectiveOnlyCurrentSession() {
    return !this._isLocalLog;
  }

  // Single definition of "the current session's stable id" — used by follow-latest
  // (_maintainPinState), hydrate adoption (_hydratePin), and the session_pin SSE
  // listener. Keep all three on this helper so the derivation can never drift
  // between the paths again (that divergence class is the bug this fixes).
  _derivedLatestId() {
    return getSessionStableId(getLatestSessionByActivity(this.state.mainAgentSessions));
  }

  // 一次性清理旧版浏览器本地 pin（ccv_pinnedSession_<项目>）。pin 已改服务端存储，这些键不再使用，
  // 历史上每访问一个项目就攒一个、永不回收。mount 时调用一次即可。
  _cleanupLegacyPinKeys() {
    try {
      const stale = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('ccv_pinnedSession_')) stale.push(k);
      }
      for (const k of stale) localStorage.removeItem(k);
    } catch {}
  }

  // pin 持久化 → 服务端（POST /api/session-pin），由 server 按项目落盘并 SSE 广播本进程，
  // 多端实时一致。本地日志模式无 server，短路不发。
  _persistPin() {
    if (this._isLocalLog) return;
    const val = this.state.pinnedStableId;
    try {
      fetch(apiUrl('/api/session-pin'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinnedSessionId: val == null ? null : String(val) }),
      }).catch(() => {});
    } catch {}
  }

  // /resume selection (2026-10-06, star-menu migration): TRUE resume aligned with
  // Claude Code's /resume. A pick opens a centered Modal.confirm; on OK the server
  // injects `/resume <uuid>` into the target project's live claude PTY (the process
  // switches INTO that session in place), then the view attaches to it so the display
  // follows the now-live resumed conversation. Desktop (star menu) and Mobile (Modal)
  // share this single handler, so both get the confirm + true switch.
  handleResumeSession = (row) => {
    if (!row || !row.sessionUuid) return;
    const uuid = String(row.sessionUuid).toLowerCase();
    // Already the live current session → nothing to switch (the list no-ops it too).
    if (this.state.attachedSid === uuid) return;
    const name = (typeof row.aiTitle === 'string' && row.aiTitle)
      || (Array.isArray(row.preview) && row.preview.length && row.preview[0])
      || uuid;
    Modal.confirm({
      title: t('ui.resume.confirmTitle'),
      content: t('ui.resume.confirmContent', { name }),
      okText: t('ui.resume.confirmOk'),
      cancelText: t('ui.cancel'),
      centered: true,
      onOk: () => this._doResumeSwitch(uuid),
    });
  };

  // Confirm-approved true switch: inject /resume into the target PTY, then attach the view.
  _doResumeSwitch = async (uuid) => {
    const project = this.state.viewedProject || this.state.projectName;
    // Same-name fix (2026-10-07): the BOUND same-name view (viewedProject/viewedInstance null)
    // must fall back to the bound instance, else the server's resume route 409s "ambiguous"
    // on two same-name live PTYs. Mirrors App.jsx viewInstanceForChat's rule.
    const viewedName = this.state.viewedProject || this.state.projectName;
    const instanceKey = this.state.viewedInstance
      || (viewedName === this.state.projectName ? (this._boundInstance || null) : null);
    let r;
    try {
      r = await resumeSession(uuid, { project, instanceKey });
    } catch (err) {
      reportSwallowed('resume.switch', err);
      r = { ok: false, reason: 'network' };
    }
    if (this._unmounted) return;
    if (!r || !r.ok) {
      try {
        const reason = r && r.reason;
        // R7a: a different live same-cwd instance owns this conversation.
        message.error(t(
          reason === 'busy' ? 'ui.resume.busy'
            : reason === 'session-owned' ? 'ui.resume.sessionOwned'
            : 'ui.resume.failed'
        ));
      } catch {}
      return;
    }
    // Carry the target scope into the view attach so a resume into a PARALLEL viewed
    // project keeps the view on that project (its session lives under its own dir) —
    // clearing viewedProject here would collapse the view back to the bound project and
    // the resumed conversation would never render (review P1-a).
    this._applyViewAttach(uuid, { project, instance: instanceKey });
  };

  // The view-attach half of a resume (extracted from the old view-only path): overlay +
  // 30s backstop + attachedSid + baseline reset + SSE re-scope to ?sid=. For a bound-project
  // resume scope is null (project defaults to bound); for a parallel-project resume the scope
  // keeps the viewed project/instance so the cold-load resolves the sid under THAT project's dir.
  _applyViewAttach = (uuid, scope = null, { viewOnly = false, deferActivate = false } = {}) => {
    const scopeProject = scope && scope.project ? scope.project : null;
    const scopeInstance = scope && scope.instance ? scope.instance : null;
    // viewOnly (deep-link): read a session without taking over the live view — no
    // workspace persist, no input steering. `_viewOnlySid` marks that mode (used by
    // handleLiveProjectsChange: a read-only historical view needs no live PTY). The
    // anchor still FOLLOWS the newest session (boundary release stays active). A
    // normal (resume) attach CLEARS the flag so it never survives into a real attach.
    this._viewOnlySid = viewOnly ? uuid : null;
    // Drop the SDK launch model: a resume-switch changes session identity, and the
    // header chip would otherwise show the OLD session's model until the resumed session's
    // first turn re-broadcasts sdk-init. (workspace_started already clears it for full
    // workspace switches; this covers the same-workspace resume-switch gap.)
    // The switch overlay + 30s backstop + the turn-state reset are armed by
    // _activateScope's cold path (a warm re-attach skips them: the view is
    // already whole).
    this.setState({ sdkModel: null });
    if (scopeProject && scopeProject !== this.state.projectName) {
      // Parallel-project resume: keep the viewed project/instance so the view stays on it.
      const sameView = scopeProject === this.state.viewedProject && scopeInstance === this.state.viewedInstance;
      const cwd = resolveCwdForView(scopeProject, scopeInstance, this._lastProjectTabs || [])
        || (sameView ? this.state.viewedCwd : null);
      this.setState({
        attachedSid: uuid, viewedProject: scopeProject, viewedInstance: scopeInstance,
        viewedCwd: cwd, viewedDisplayName: projectDisplayName(cwd, scopeProject),
      });
      if (!viewOnly) {
        // Persist the viewed workspace (project-level only — the sid attach is
        // intentionally NOT replayed after a refresh; the restore lands on the
        // workspace's latest session, follow-latest). A viewOnly deep link is
        // one-shot: it must NOT persist (a refresh returns to the bound view).
        writeViewedWorkspace({
          project: scopeProject,
          instanceKey: scopeInstance,
          cwd,
          ts: Date.now(),
        });
      }
    } else {
      // Bound-project resume: attach wins over any parallel-project view.
      this.setState({ attachedSid: uuid, viewedProject: null, viewedInstance: null });
      // View is back on the bound project — drop the persisted workspace.
      if (!viewOnly) clearViewedWorkspace();
    }
    // Pass the attached-session scope explicitly — setState hasn't flushed (React 18 batching),
    // so reading this.state here would see the pre-attach view. deferActivate (deep-link boot):
    // route through the idle-deferred _scheduleInitSSE (Windows cold-start mitigation) instead
    // of opening the socket inline; the scope is passed explicitly so the deferred activation
    // never reads stale state.
    if (deferActivate) this._scheduleInitSSE({ sid: uuid, project: scopeProject, instance: scopeInstance });
    else this._activateScope({ sid: uuid, project: scopeProject, instance: scopeInstance }, { reason: viewOnly ? 'boot' : 'attach', overlayUuid: uuid });
    // Per-session proxy: reload the attached session's proxy view. Use the explicit
    // scope, NOT _proxyInstanceKey() (setState above hasn't flushed). viewOnly: a
    // read-only look must not steer the proxy — reload the SAME instance (no-op).
    if (viewOnly) this._loadProxyProfiles(scopeInstance);
    else this._loadProxyProfiles(scopeProject && scopeProject !== this.state.projectName ? scopeInstance : (this._boundInstanceKey || this._boundInstance || null));
    // Deep-link: an attached view is anchored at that exact session. Route through the shared
    // writer (gets the local-log exemption, sid lower-casing, try/reportSwallowed, and clears
    // any pending tmp alias — the attached uuid supersedes every tmp placeholder).
    this._syncDeepLinkForView({ sessions: [], sid: uuid });
    // Overlay clears on the cold load's load_end (_onLoadEnd).
  };

  // Unified "is the view pinned to a non-latest session" predicate. True while a
  // durable attach (attachedSid) is in effect. The follow-latest exemption sites
  // read this single source.
  _viewAttached() {
    return !!this.state.attachedSid;
  }

  // Full baseline reset for a view switch (attach / detach / boundary-detach),
  // mirroring what workspace_started does. Shared by every view-switch path so
  // they can't drift apart. Covers: in-flight ingest pipeline, the incoming
  // channel's v3 assembler state, the O(1) request dedup index (else live flush
  // mis-dedups into array holes), the current-session pointer, and the live
  // typewriter overlay (else a mid-stream primary turn bleeds over the attached
  // view). `?sid` cold load then rebuilds from a clean baseline.
  // `channel` = the channel being switched TO (its transient state is reset;
  // the departing channel's vm keeps its own turn state for a possible return).
  _resetForViewSwitch(channel = null) {
    this._abortColdIngest();
    const ch = channel || this._channels.getRendered();
    this._v3ResetClientState(ch);
    this._rebuildRequestIndex([]);
    if (ch) ch.vm.currentStableId = null;
    // Drop buffered-but-unflushed live entries of the departing view, mirroring
    // handleDetachView / _teardownTransientLiveState: an entry pushed into
    // _pendingEntries BEFORE the switch would otherwise flush into the NEW
    // view's prev.requests on the next frame (the streaming-switch bleed).
    this._pendingEntries = [];
    if (this._flushRafId) { cancelAnimationFrame(this._flushRafId); this._flushRafId = null; }
    // The incoming channel's turn-level scratch is cleared so the departing
    // view's state can never leak into it (its own turn frames are keyed to a
    // different session/project and the clearing frame for the old turn may
    // never arrive here — view-filtered).
    if (ch) {
      const vm = ch.vm;
      vm.pendingStreamingLatest = null;
      if (vm.turnStaleTimer) { clearTimeout(vm.turnStaleTimer); vm.turnStaleTimer = null; }
      vm.turnActiveSince = null;
      vm.turnSignalTs = null;
      vm.turnSessionId = null; // a stale sid must never survive a view switch
      vm.react.streamingLatest = null;
      vm.react.isStreaming = false;
      vm.react.turnActive = false;
      vm.react.turnSessionId = null;
    } else {
      this._localVm.turnSessionId = null;
      this._localVm.react.streamingLatest = null;
      this._localVm.react.isStreaming = false;
      this._localVm.react.turnActive = false;
      this._localVm.react.turnSessionId = null;
    }
    this.setState({ streamingLatest: null, isStreaming: false, turnActive: false, turnSessionId: null });
  }

  // Detach the view back to follow-latest (the "return to current session" chip,
  // and the non-UI detach paths). Clears BOTH attachedSid and viewedProject —
  // leaving either set would hold the view scoped away from the bound project's
  // current session (stuck attach / stuck parallel view). Supersedes any
  // in-flight pin hydrate so a stale GET can't re-adopt the detached scope,
  // resets the baseline, then re-scopes SSE and re-pins to activity-latest.
  //
  // Full-strength reset (2026-10, symmetric with handleActivateChip): the bound
  // project's tab routes HERE (not through handleActivateChip), so without
  // clearing the conversation state the DEPARTING parallel project's committed
  // entries would keep rendering under the bound tab until the bound cold load
  // commits — and FOREVER when the bound cold load is empty (the empty-commit
  // branch used to clear only fileLoading). Clears entries + sets the switch
  // overlay + drops any un-flushed live entries buffered pre-detach.
  handleDetachView = () => {
    if (!this.state.attachedSid && !this.state.viewedProject) return; // nothing to detach
    // Drop buffered-but-unflushed live entries of the departing view (they
    // would flush into the bound view after the reset).
    this._pendingEntries = [];
    if (this._flushRafId) { cancelAnimationFrame(this._flushRafId); this._flushRafId = null; }
    this._viewOnlySid = null; // leaving the anchored historical view
    this._tmpDeepLinkId = null;
    this._tmpDeepLinkStableId = null;
    clearDeepLinkToken(); // detached back to the bound follow-latest view — drop the anchor
    this.setState({
      attachedSid: null,
      viewedProject: null,
      viewedInstance: null,
      pinnedStableId: null,
      requests: [],
      mainAgentSessions: [],
      v2Rows: [],
      v2RowsMeta: { totalCount: 0, hasMore: false, oldestTs: '' },
      selectedIndex: null,
    });
    // View returned to the bound project — drop the persisted workspace so a
    // refresh lands on the bound view, not a stale parallel one.
    clearViewedWorkspace();
    this._hydratePinSeq++;
    // Pure-client viewing (2026-10-07): bump the live-processes refresh token so the
    // header re-polls immediately on detach (parity with handleCloseProject) — closes the
    // residual poll gap if the bound PTY/instanceKey changed while a parallel view was up.
    this.setState((prev) => ({ liveProcessRefreshToken: (prev.liveProcessRefreshToken || 0) + 1 }));
    // Pass the bound (empty) scope explicitly — setState hasn't flushed, so reading
    // this.state would still see the departing parallel project/instance. A warm
    // bound channel repaints instantly (the pre-cleared state above is overwritten
    // by its slice); only a cold one shows the switch overlay.
    this._activateScope({ sid: null, project: null, instance: null }, {
      reason: 'detach',
      overlayUuid: this.state.projectName || 'bound',
    });
    this._maintainPinState(null);
    // Per-session proxy: back on the bound view, reload THAT instance's proxy view. Pass the
    // bound instance explicitly — setState above hasn't flushed, so _proxyInstanceKey() would
    // still read the departing parallel instance.
    this._loadProxyProfiles(this._boundInstanceKey || this._boundInstance || null);
  };

  // Multi-project tab bar (2026-10): the header reports its latest
  // /api/live-processes tab list here for dead-view recovery: when the VIEWED
  // parallel project's PTY died (natural exit / closed from another browser
  // tab), its tab vanishes — detach back to the bound project instead of
  // letting the SSE view sit on a corpse (quiet feed, stuck overlay). Skips
  // while a view switch is already in flight (resumeSwitch) so a
  // cold-load-in-progress list can't yank the rug out. (The close path does
  // NOT read this list — the header supplies the survivor via fallbackProject.)
  handleLiveProjectsChange = (tabs, boundInstance = null, currentInstanceKey = null) => {
    this._lastProjectTabs = Array.isArray(tabs) ? tabs : [];
    // Same-name file-tree fix (2026-10-07): the bound project's instance identity, reported by
    // the Header (resolveBoundInstance — only set when the bound name is duplicated AND
    // resolvable). Used to disambiguate view-scoped readers (file tree) on the BOUND view.
    this._boundInstance = boundInstance || null;
    // Per-session proxy: the bound session's instanceKey, resolved unconditionally by the server
    // (single-session bound views included), so _proxyInstanceKey can address it.
    this._boundInstanceKey = (typeof currentInstanceKey === 'string' && currentInstanceKey) ? currentInstanceKey : null;
    if (this.state.boundInstance !== this._boundInstance) this.setState({ boundInstance: this._boundInstance });
    // Refine the proxy view once the bound session is addressable: the boot-time fetch is
    // parameterless (global), so on the bound view re-resolve against this instance — PTY has
    // no key and degrades to the workspace effective value. Guarded by _proxyLoadSeq and only
    // when the bound view is shown (no parallel/attach view overriding it).
    if (!this.state.viewedProject && !this.state.attachedSid) this._loadProxyProfiles(this._proxyInstanceKey());
    const vp = this.state.viewedProject;
    if (!vp || this.state.resumeSwitch) return;
    // viewOnly (deep-link): a read-only historical view needs no live PTY — do
    // NOT auto-detach it when the project has no live process.
    if (this._viewOnlySid) return;
    const vi = this.state.viewedInstance || null;
    // Multi-instance: match the viewed tab by instanceKey when we hold one — a same-cwd twin
    // staying alive must NOT count as "the viewed project still live" (it would keep a dead
    // instance's view mounted), and conversely the twin dying must not detach THIS view.
    const stillLive = this._lastProjectTabs.some((t) => {
      if (!t || t.project !== vp) return false;
      if (!vi) return true; // instance-agnostic view: any live instance of the project counts
      return (t.instanceKey || null) === vi;
    });
    if (!stillLive) this.handleDetachView();
  };

  // Tab × click (2026-10): kill a project's main PTY via POST
  // /api/live-processes/close, then repair the view ONLY when the closed
  // project was the VIEWED parallel one — switch to the header-supplied
  // `fallbackProject` (bound if still live, else first remaining tab), or
  // detach to bound when nothing survives. Closing a project we are NOT
  // viewing needs no client action — the next 5s poll drops its tab. Closing
  // the BOUND project: the server now re-binds to a surviving live project and
  // broadcasts workspace_started(rebound:true, reboundFrom) (routes/resume.js),
  // so every client IN THAT PROJECT'S VIEW DOMAIN — this tab included — lands
  // on the survivor through the existing workspace_started handler (which gates
  // its reset/reconnect on reboundAffectsView; a dir-only rebind keeps the name
  // and sends no broadcast at all); no local activate here (a second switch
  // would race the broadcast and leave a pseudo-bound
  // `viewedProject === projectName` residue). When NO project survives there is
  // no rebind and no broadcast — the view just stays on the dead bound
  // project's last state.
  handleCloseProject = (project, fallbackProject, instanceKey) => {
    if ((!project || typeof project !== 'string') && !instanceKey) return;
    // Multi-instance: a × on a same-cwd twin must carry its instanceKey, or the server would
    // kill an arbitrary instance of the shared basename (the close resolves by instance first).
    closeProjectPty(project, { instanceKey: instanceKey || null }).then((r) => {
      if (this._unmounted) return;
      if (!r || !r.ok) {
        try {
          message.error(t((r && r.reason === 'forbidden') ? 'ui.projectTabs.closeForbidden' : 'ui.projectTabs.closeFailed'));
        } catch {}
        return;
      }
      // Every successful close shrinks the live-processes list — tell the
      // Header to re-fetch now instead of waiting up to 5s for the poll; the
      // remaining tabs keep the same workspace layout.
      this.setState((prev) => ({ liveProcessRefreshToken: (prev.liveProcessRefreshToken || 0) + 1 }));
      // Multi-instance: closing an instance only moves the view when it is THE one being
      // viewed (same project AND same instance). A same-cwd twin's close, or closing the BOUND
      // project, leaves the current view alone (the poll drops the closed tab). Read state at
      // callback time — the view may have changed while the POST was in flight.
      const closedIsViewed = this.state.viewedProject === project
        && (instanceKey ? (this.state.viewedInstance || null) === instanceKey : true);
      if (!closedIsViewed) return;
      // Single source of truth for the survivor pick: the header's fallbackFor
      // (the only caller always passes it). No local recompute — the tab list
      // is the header's state, duplicating the rule here would drift.
      if (fallbackProject) {
        // Same full switch path as a tab click (attach + overlay + SSE re-scope).
        this.handleActivateChip(typeof fallbackProject === 'object' ? fallbackProject : { project: fallbackProject });
      } else {
        // Closed the viewed parallel project and nothing else is live → bound.
        this.handleDetachView();
      }
    }).catch((err) => {
      reportSwallowed('live.close', err);
      if (!this._unmounted) { try { message.error(t('ui.projectTabs.closeFailed')); } catch {} }
    });
  };

  // Parallel-project chip click (2026-10): switch the main view to another live
  // project WITHOUT spawning or killing anything. The target project's main PTY
  // keeps running untouched; only the VIEW changes. This is a local re-scope:
  // stamp `viewedProject` and reconnect the SSE with ?project=<target>, and the
  // server cold-loads that project's current session + routes its live feed to
  // this client (the server's per-project view layer; the bound project and every
  // project's process stay exactly as they were).
  handleActivateChip = (chip, opts = {}) => {
    if (!chip || !chip.project) return;
    this._viewOnlySid = null; // an explicit view switch leaves any deep-link read-only mode
    const chipInstance = (typeof chip.instanceKey === 'string' && chip.instanceKey) || null;
    // Already viewing this exact instance (same project AND same instance).
    if (chip.project === this.state.viewedProject && chipInstance === (this.state.viewedInstance || null)) return;
    // Clear any pending tmp alias only for a REAL switch (after the no-op early-return) — a
    // same-chip re-click must not orphan it; _viewOnlySid stays above (read-only exit).
    this._tmpDeepLinkId = null;
    this._tmpDeepLinkStableId = null;
    // Snapshot the DEPARTING project's view state before the switch (the
    // instant-switch-back cache): key = the project currently being viewed
    // (a parallel project's own name) or the bound project. Only snapshot a
    // settled view — a cold load in flight (resumeSwitch) has no committed
    // baseline worth caching.
    if (!this.state.resumeSwitch) this._snapshotCurrentView();
    // forceNew pin (file explorer "New Workspace (Session)" on the current root): the
    // target instance is a BRAND-NEW conversation, so its view starts empty. The snapshot
    // above already captured the departing view under its own key; blank ONLY the visible
    // slice (plain setState — NOT _commitChannel, which would overwrite the departing
    // channel's committed vm.react and corrupt a warm switch-back) so the old conversation
    // cannot linger until the new instance's empty cold load lands (load_start{empty:true}
    // repeats this idempotently). Placed after the snapshot (React 18 batches, so the
    // snapshot read the pre-blank state) and before _activateScope. thinkingRequests is
    // cleared here because the empty load_start branch does not (load_end's empty path
    // does, later). contextWindow/serverCachedContent keep the header's context bar from
    // resurrecting the departed conversation's usage on an empty instance.
    if (opts && opts.blankView) {
      this.setState({
        requests: [], thinkingRequests: [], mainAgentSessions: [], v2Rows: [],
        v2RowsMeta: { totalCount: 0, hasMore: false, oldestTs: '' }, selectedIndex: null,
        pinnedStableId: null, contextWindow: null, serverCachedContent: null,
        contextBarLocked: false, contextBarOptimistic: false,
        // A departing mid-stream conversation must not leave its typewriter bubble / spinner
        // on the new empty view until the cold load's load_end commits.
        streamingLatest: null, isStreaming: false, turnActive: false, turnSessionId: null,
      });
    }
    // Multi-PTY: re-anchor the shared terminal stream to the chip's project BEFORE
    // the cold load lands — without this the terminal keeps showing/feeding the
    // previously spawned project (the "new project terminal never starts" bug).
    // Fire-and-forget + idempotent; the TerminalWsProvider prop change covers the
    // WS-side attach, this POST covers the server-side anchor for non-WS readers.
    // Multi-instance: carry the instanceKey so the server attaches THIS exact process.
    attachMainPty(chip.project, { instanceKey: chipInstance });
    const cwd = resolveCwdForView(chip.project, chipInstance, this._lastProjectTabs || [])
      || (typeof chip.cwd === 'string' && chip.cwd ? chip.cwd : null);
    this.setState({
      viewedProject: chip.project, viewedInstance: chipInstance, attachedSid: null, pinnedStableId: null,
      viewedCwd: cwd, viewedDisplayName: projectDisplayName(cwd, chip.project),
    });
    // Per-session proxy: reload the proxy view for the now-active session (its own binding
    // or the global default it was seeded with), so the chip/Modal reflect THIS session.
    this._loadProxyProfiles(chipInstance);
    // Persist the viewed workspace so a refresh restores it. cwd comes from the
    // header-reported tab list (the chip payload may not carry it) and is the
    // restart-stable anchor for re-resolving a dead instanceKey.
    writeViewedWorkspace({
      project: chip.project,
      instanceKey: chipInstance,
      cwd,
      ts: Date.now(),
    });
    // Warm switch: the chip's channel repaints instantly (no overlay, no new
    // EventSource). Cold switch: overlay + 30s backstop until load_end, keyed by
    // project+instance so a same-cwd twin switch is not mistaken for a no-op.
    // Pass the NEW scope explicitly: setState hasn't flushed (React 18 batching),
    // so reading this.state would target the PREVIOUS view.
    this._activateScope({ sid: null, project: chip.project, instance: chipInstance }, {
      reason: 'activate',
      overlayUuid: chipInstance ? `${chip.project}${chipInstance}` : chip.project,
    });
  };

  // Header [+] button: open / close the new-parallel-project picker modal.
  handleNewProject = () => { this.setState({ newProjectOpen: true }); };
  handleCloseNewProject = () => { this.setState({ newProjectOpen: false }); };

  _clearResumeSwitch() {
    if (this._resumeSwitchTimer) { clearTimeout(this._resumeSwitchTimer); this._resumeSwitchTimer = null; }
    if (!this._unmounted) this.setState({ resumeSwitch: null });
  }

  // Snapshot the CURRENT view into the per-project cache (called before a view
  // switch). Key: the viewed parallel project, else the bound project. Captures
  // everything needed to re-render the conversation instantly on return; the
  // resume cursor (lastTs) is derived inside the cache. No-op when there is no
  // project context or nothing to cache.
  _snapshotCurrentView() {
    // Multi-instance: the cache key must carry the viewed instance alongside the project, or
    // two same-cwd instances (one basename) would snapshot/restore EACH OTHER's transcript.
    // NUL-separated so a project name containing the `ccv-` substring can never collide with a
    // project+instance composite key (instanceKey is always `ccv-<hex>`).
    const proj = this.state.viewedProject || this.state.projectName;
    if (!proj) return;
    const key = this.state.viewedInstance ? `${proj}\x00${this.state.viewedInstance}` : proj;
    if (!this.state.requests.length && !this.state.v2Rows.length) return;
    this._viewCache.snapshot(key, {
      requests: this.state.requests,
      thinkingRequests: this.state.thinkingRequests,
      v2Rows: this.state.v2Rows,
      v2RowsMeta: this.state.v2RowsMeta,
      mainAgentSessions: this.state.mainAgentSessions,
      pinnedStableId: this.state.pinnedStableId,
      selectedIndex: this.state.selectedIndex,
    });
  }

  // 从服务端读回 pin（刷新/切项目/重连后恢复）。异步：hydrate 在途时置 _isHydratingPin，
  // 抑制 _maintainPinState 的 lazy-lock / persist，避免抢在 GET 返回前误锁并 POST 覆盖服务端真值。
  // 采纳服务端值时置 _applyingRemotePin，避免被 persist 分支当成本地改动回写。
  //
  // Orchestration lives in runPinHydration (sessionManager.js) so the race-sensitive
  // ordering is unit-tested: a stale server pin loses to the locally derived latest
  // when the toggle is on (resolveHydratedPin); a superseded GET (newer hydrate
  // started meanwhile) is discarded without touching the gate; and after settling,
  // the gate is cleared BEFORE _maintainPinState(null) re-runs follow-latest — so a
  // reconnect on an idle stream self-heals instead of sticking to a stale pin.
  _hydratePin() {
    if (this._isLocalLog) return;
    // Pin state is BOUND-scoped (the server's /api/session-pin reads the bound
    // project). Hydrating while an explicit view (parallel project / instance /
    // attached session) is rendered would compare the bound pin against the
    // FOREIGN view's sessions and can persist a foreign session id into the new
    // bound project's pin file (cross-project pin write).
    const rendered = this._channels.getRendered();
    const scope = (rendered && rendered.scope) || {};
    if (scope.sid || scope.project || scope.instance) return;
    if (this.state.attachedSid || this.state.viewedProject) return;
    const seq = ++this._hydratePinSeq;
    this._isHydratingPin = true;
    runPinHydration({
      fetchPin: () => fetch(apiUrl('/api/session-pin'))
        .then(res => res.ok ? res.json() : null)
        .then(data => data && data.pinnedSessionId),
      // Unmount counts as supersession: a GET resolving after teardown must not
      // setState (adopt/self-heal) or clear a gate nobody owns anymore.
      isCurrent: () => seq === this._hydratePinSeq && !this._unmounted,
      getDerived: () => this._derivedLatestId(),
      effOnly: () => this._effectiveOnlyCurrentSession(),
      getLocalPin: () => this.state.pinnedStableId,
      adopt: (val) => {
        // /resume view-attach: a resolving hydrate must not overwrite the
        // attached session's pin (P0-2 entry point 3/3). selfHeal is separately
        // neutered because _maintainPinState's follow-latest is already exempted.
        if (this._viewAttached()) return;
        this._applyingRemotePin = true;
        this._commitChannel(this._channels.getRendered(), { pinnedStableId: val }, () => { this._applyingRemotePin = false; });
      },
      persistLocal: () => this._persistPin(),
      clearGate: () => { this._isHydratingPin = false; },
      selfHeal: () => this._maintainPinState(null),
    });
  }

  // App / Mobile 子类的 componentDidUpdate 都 `super.componentDidUpdate(...)`，故 pin 维护集中在此。
  _visibleProjectName(state = this.state) {
    return state.viewedProject ? (state.viewedDisplayName || state.viewedProject) : (state.projectDisplayName || state.projectName);
  }

  componentDidUpdate(prevProps, prevState) {
    const title = this._visibleProjectName();
    if (!prevState || title !== this._visibleProjectName(prevState)) this._applyDocTitle(title);
    // Attach reconciler: while durably attached, re-derive the displayed segment
    // from the attached UUID on every sessions change. The attached session's own
    // /clear mints a new segment (v2:<uuid>:<seg+1>) whose stable id differs from the
    // pinned pre-clear one — resolveTakeoverStableId returns the LAST uuid-matching
    // segment, so the view follows the churn.
    if (this.state.attachedSid && prevState && prevState.mainAgentSessions !== this.state.mainAgentSessions) {
      const stableId = resolveTakeoverStableId(this.state.mainAgentSessions, this.state.attachedSid);
      if (stableId && stableId !== this.state.pinnedStableId) {
        this._commitChannel(this._channels.getRendered(), { pinnedStableId: stableId });
      }
    }
    this._maintainPinState(prevState);
    this._maintainDeepLinkHash(prevState);
    this._maintainProxyView();
  }

  // Reactive proxy-view reload: whenever the EFFECTIVE view key changes — the resolved instance
  // key (SDK per-session vs PTY null) or the bound project — re-fetch the proxy view once. This
  // is the single converged side effect for view migrations (workspace switch, instance refine,
  // attach/detach); explicit reloads after a write / rebound / SSE stay force-issued at their
  // call sites. Dedup inside _loadProxyProfiles (same resolved key skipped) makes this cheap.
  _maintainProxyView() {
    const key = this._proxyInstanceKey();
    if (key === this._lastProxyViewKey) return;
    this._loadProxyProfiles(key);
  }

  // 维护 pin：过滤开启时始终把 pin 跟随到「当前会话」（= 最新会话的稳定 id）；切项目重 hydrate；
  // pin 变化持久化。「当前会话」以日志最新条目所属会话为准，不依赖界面 /clear 交互 —— 从新终端
  // (如 Ghostty)启动的会话，重载/实时都能自动切过去（配合 _flushPendingEntries 的实时推进）。
  _maintainPinState(prevState) {
    const effOnly = this._effectiveOnlyCurrentSession();
    // /resume view-attach: while the view is pinned to a non-latest session
    // (takeover lock OR durable attachedSid), follow-latest must NOT snap the pin
    // back to the activity-latest session (P0-2 entry point 1/3). OFF ⇒
    // attachedSid null ⇒ reduces to the takeover-only exemption (byte-identical).
    const takeoverLocked = this._viewAttached();

    // _isHydratingPin：服务端 pin 的 GET 在途时，不要抢先推进（否则会在真值返回前误锁到最新）。
    if (shouldFollowLatest({ effOnly, isHydratingPin: this._isHydratingPin, takeoverLocked })) {
      // "Current session" = newest ACTIVITY among hot sessions, NOT the last list
      // element: mainAgentSessions is insertion-ordered, and with interleaved
      // multi-terminal sessions or a truncated reconnect replay the tail is often
      // an old session — following it anchored (and persisted) the wrong pin.
      const latestId = this._derivedLatestId() || this._renderedVm().currentStableId || null;
      // 始终跟随最新会话（不再只在「开关刚打开 / pin 为空」时锁一次）：这样即便持久化的 pin
      // 指向旧会话（cc-viewer 关闭期间新终端已启动，重开后 batch 重载出新会话），也会自动切到
      // 最新会话。因为没有「手动锁定任意旧会话」的 UI，「当前会话」恒等于最新会话，此推进安全。
      // 不变式：切项目那一拍这里的乐观锁不会被持久化——下面同一趟的 _hydratePin() 会同步置
      // _isHydratingPin=true，把下一拍 persist 分支挡掉（由 hydrate 的服务端真值收口），故无需在此回写。
      if (latestId && this.state.pinnedStableId !== latestId) {
        this._commitChannel(this._channels.getRendered(), { pinnedStableId: latestId });
      }
    }

    if (prevState && prevState.projectName !== this.state.projectName) {
      // 切项目：从服务端重新 hydrate（旧 pin 已在切换 setState 里清空）。
      this._hydratePin();
    } else if (prevState && prevState.pinnedStableId !== this.state.pinnedStableId && this.state.projectName
               && !this._applyingRemotePin && !this._isHydratingPin
               && !this._viewAttached() && !this.state.viewedProject) {
      // pin 本地变化且 projectName 稳定 → 持久化到服务端。
      // _applyingRemotePin：来自 hydrate/SSE 的服务端值不回写（防回环）；_isHydratingPin：hydrate 在途不写。
      // _viewAttached()/viewedProject：附着历史会话或并行视图时的 pin 是临时视图状态，
      // 属于「别的项目/别的会话」,绝不能写进 bound 项目的 pin 文件(否则跨项目串写)。
      this._persistPin();
    }
  }

  /**
   * Anchor `location.hash` at the session the rendered view resolves to — synchronous,
   * idempotent, best-effort, never navigates; the hash WRITES never throw. `sessions` = the
   * view's mainAgentSessions slice (null/undefined = unknown → no-op, never clears on unknown);
   * `[]` = a committed view with no session → clears the anchor ONLY when there is no attached
   * sid (an attach anchor survives an empty commit). `sid` = attached identity (wins). `guard` =
   * optional ownership re-check evaluated at the write instant (async producers pass the
   * _commitColdIngest token+rendered ownership predicate). Skipped in local-log mode. Decoupled
   * from the pin: writes happen on view determination, not on pin advance.
   */
  _syncDeepLinkForView({ sessions = null, sid = null, guard = null } = {}) {
    if (typeof guard === 'function' && !guard()) return;
    if (this._isLocalLog) return;
    if (!Array.isArray(sessions)) return; // unknown → no-op (never clear on unknown)
    try {
      const target = resolveDeepLinkViewTarget(sessions, { sid });
      switch (target.kind) {
        case 'attached':
        case 'latest': {
          // Resolve the tmp alias ONLY if it was minted for THIS session (same stableId).
          // A tmp minted for another session must not be re-targeted at this uuid (the old
          // unconditional resolveDeepLink call mis-bound it); it just expires unused.
          if (this._tmpDeepLinkId && target.kind === 'latest' && target.stableId
              && target.stableId === this._tmpDeepLinkStableId) {
            resolveTmpDeepLink(this._tmpDeepLinkId, target.uuid);
          }
          // A real uuid anchor supersedes every tmp placeholder — clear both unconditionally
          // (covers the _tmpDeepLinkStableId-only leftover the tmp-id-gated clear would miss).
          this._tmpDeepLinkId = null;
          this._tmpDeepLinkStableId = null;
          writeDeepLinkToken(target.uuid);
          return;
        }
        case 'none': {
          this._tmpDeepLinkId = null;
          this._tmpDeepLinkStableId = null;
          clearDeepLinkToken();
          return;
        }
        case 'latest-tmp': {
          // Latest session has no wire uuid — one per-session alias, keyed by stableId.
          if (!this._tmpDeepLinkId || this._tmpDeepLinkStableId !== target.stableId) {
            this._tmpDeepLinkId = mintTmpDeepLinkId();
            this._tmpDeepLinkStableId = target.stableId;
            registerTmpDeepLink(this._tmpDeepLinkId);
          }
          writeDeepLinkToken(this._tmpDeepLinkId);
          return;
        }
        default:
          return; // unknown future kind → no-op (never mis-anchor as a tmp alias)
      }
    } catch (err) {
      reportSwallowed('deepLink.hash', err); // the write must never break the view
    }
  }

  /**
   * Shared pre-write for the channel-scoped points (warm / warm-stale / cold cache-hit /
   * cold-commit). sid comes from the TARGET channel's scope, NOT this.state.attachedSid — under
   * React 18 batching the switch's setState has not flushed at these synchronous points, so
   * state.attachedSid would hold the PREVIOUS (departing) attach identity and mis-anchor the URL.
   * @param {object} ch - the channel being anchored
   * @param {Array} sessions - the channel's committed mainAgentSessions slice
   * @param {Function|null} [guard] - optional ownership re-check (cold-commit only)
   * @param {string|null} [sidOverride] - explicit activation scope sid (cold cache-hit passes
   *   norm.sid, in case the reused channel's scope.sid diverges from this activation's scope)
   */
  _anchorDeepLinkForChannel(ch, sessions, guard = null, sidOverride = undefined) {
    const sid = sidOverride !== undefined ? sidOverride : ((ch && ch.scope && ch.scope.sid) || null);
    this._syncDeepLinkForView({ sessions, sid, guard });
  }

  /**
   * Deep-link fallback, runs post-commit (flushed state) in componentDidUpdate. Covers the
   * view-target changes the four pre-write points don't: boot, live new-session boundary,
   * detach / boundary release, workspace resets, pin-hydrate adoption. Only depends on the
   * RENDERED view's target session (never on pin advance). Skips while a cold switch is in
   * flight (the sessions slice is still the departing view's, and the rendered channel is
   * not yet committed) — the guarded _commitColdIngest write lands the correct token then.
   */
  _maintainDeepLinkHash(prevState) {
    if (!prevState) return;
    const sessionsChanged = prevState.mainAgentSessions !== this.state.mainAgentSessions;
    const attachChanged = prevState.attachedSid !== this.state.attachedSid;
    const pinChanged = prevState.pinnedStableId !== this.state.pinnedStableId;
    if (!sessionsChanged && !attachChanged && !pinChanged) return;
    // Cold switch in flight: never anchor the URL at the departing view's session, and never
    // anchor before the target channel has committed its content (deferred-attach keeps
    // attachedSid set for up to 5s before activation; load_end clears resumeSwitch before the
    // async ingest commit). The guarded commit writes are the source of truth until then.
    // The length>0 carve-out: a blankView switch empties the slice ([]), which is NOT the
    // departing view — there is nothing to mis-anchor at, so the fallback may still run (the
    // committed guard below is what actually gates it).
    if (this.state.resumeSwitch && (this.state.mainAgentSessions || []).length > 0) return;
    const ch = this._channels.getRendered();
    if (!ch || ch.vm.committed !== true) return;
    this._syncDeepLinkForView({
      sessions: this.state.mainAgentSessions,
      sid: this.state.attachedSid || (ch.scope && ch.scope.sid) || null,
    });
  }

  // App / Mobile render 共用：按生效的「仅展示当前会话」+ pin 切出传给 ChatView 的会话与上界。
  _displaySessionsFor(mainAgentSessions) {
    return resolveDisplaySessions(mainAgentSessions, this.state.pinnedStableId, this._effectiveOnlyCurrentSession());
  }

  /**
   * 单次遍历完成 timestamp 赋值 + session 构建 + 过滤 + index 重建。
   * 合并 assignMessageTimestamps + buildSessionsFromEntries + filterRelevantRequests + _rebuildRequestIndex，
   * 减少 3 次 O(n) 全量扫描。
   */
  _processEntries(entries) {
    const st = this._initProcessState();
    for (let i = 0; i < entries.length; i++) {
      this._processOneEntry(entries[i], i, st);
    }
    this._renderedVm().currentStableId = st.currentStableId;
    return { mainAgentSessions: st.sessions, filtered: st.filtered };
  }

  /** _processEntries 的循环前置：实例状态重置（_rebuildRequestIndex 内联）+ 遍历局部状态对象。
   *  同步 _processEntries 与分帧 _processEntriesChunked 共用，保证两条路径前置完全一致。 */
  _initProcessState() {
    // _rebuildRequestIndex 内联
    this._requestIndexMap.clear();
    const vm = this._renderedVm();
    vm.cacheLossProcessedCount = 0;
    vm.cacheLossLastMainAgent = null;
    vm.cacheLossMap = new Map();
    this._lastKvCacheContent = null;
    this._sseSlimmer = null; this._sseReconstructor = null;
    // _v2SseReconstructor resets with the SSE state, but _v2ColdSeed must
    // SURVIVE this pass — it is set after _processEntriesChunked and consumed
    // by the first live flush, so clearing it here would kill the prime path.
    this._v2SseReconstructor = null;

    return {
      timestamps: [],
      generatedTimestamps: [],   // 跟 timestamps 平行：position → _generatedTs（assistant 才有）
      prevMainAgentTs: null,      // 上一次 mainAgent entry 的 ts，给本次新增 assistant msg 赋
      prevUserId: null,
      prevEpoch: null,            // task B: 上一条 mainAgent 的 _seqEpoch，epoch 变化=确定性会话边界
      sessions: [],
      filtered: [],
      currentStableId: null,
    };
  }

  /** _processEntries 的循环体原样抽取（局部变量改读写 st.*，其余逐行一致）。
   *  同步与分帧路径共用此方法 —— mergeMainAgentSessions 的调用序列/参数/
   *  _stableId 赋值因此与抽取前完全相同（sessionMerge 脆弱区零语义变化）。 */
  _processOneEntry(entry, i, st) {
    // A literal null/non-object row in a torn log is never a renderable
    // request; skip it instead of dereferencing below. The live path guards
    // the same shape (`if (!rawEntry || ...) continue` in _flushPendingEntries).
    if (!entry) return;

    // Legacy v1 rotation-context sentinel: metadata frame from un-migrated
    // logs — never a renderable request (v2 sessions have no rotation).
    if (entry && entry.ccvRotationContext) return;

    // requestIndex
    this._requestIndexMap.set(`${entry.timestamp}|${entry.url}`, i);

    // filterRelevant
    if (isRelevantRequest(entry)) st.filtered.push(entry);

    // assignTimestamps + buildSessions（仅 mainAgent）
    if (isMainAgent(entry) && entry.body && Array.isArray(entry.body.messages)) {
      // Boundary detection + positional timestamp accumulation extracted to
      // applyBatchEntryTimestamps (sessionManager.js) — shares isSessionBoundary
      // with the live SSE path (_flushPendingEntries) so batch reload and live
      // streaming segment sessions identically (the "only show current session"
      // pin depends on stable ids matching across the two paths).
      // KEEP IN SYNC: test/session-boundary-parity.test.js runBatchLeg mirrors
      // this slim → applyBatchEntryTimestamps → merge call order.
      applyBatchEntryTimestamps(st, entry);

      // Session merge (skips _slimmed; the batch path additionally skips
      // stale/broken/inProgress — see the predicate JSDoc). Degradation
      // exception (shouldDegradeBrokenMerge): when a broken carrier is its
      // session's only carrier, merge it as a truthful prefix and STAMP
      // _partialData (the create branches propagate it, ChatView renders the
      // banner, and the same-session defuse branch keys off it) — avoids
      // blanking the whole chat (2026-07-26 orphan-slice regression).
      if (!entry._slimmed && (shouldDegradeBrokenMerge(entry, st.sessions) || !isMergeBlockedEntry(entry, { batch: true }))) {
        if (shouldDegradeBrokenMerge(entry, st.sessions)) entry._partialData = true;
        st.sessions = this.mergeMainAgentSessions(st.sessions, entry);
      }
    }

    entry._stableId = st.currentStableId;
  }

  /** _processEntries 的分帧版：同一循环插入让步，调用序列与同步版完全一致。 */
  async _processEntriesChunked(entries, ctl) {
    const st = this._initProcessState();
    const r = await runChunkedPass(entries.length, (i) => this._processOneEntry(entries[i], i, st), ctl);
    if (r.aborted) return { aborted: true };
    this._renderedVm().currentStableId = st.currentStableId;
    return { aborted: false, mainAgentSessions: st.sessions, filtered: st.filtered };
  }

  /** _batchSlim 的分帧版：与同步版完全同序 —— intern 全量 pass → slimmer.process 全量 pass
   *  → finalize 一次。两个 pass 各自分帧（保持"intern 先全部完成"的既有顺序假设）。 */
  async _batchSlimChunked(entries, ctl) {
    const r1 = await runChunkedPass(entries.length, (i) => { entries[i] = internEntryBigFields(entries[i]); }, ctl);
    if (r1.aborted) return { aborted: true };
    const slimmer = createEntrySlimmer(isMainAgent);
    const r2 = await runChunkedPass(entries.length, (i) => { slimmer.process(entries[i], entries, i); }, ctl);
    if (r2.aborted) return { aborted: true };
    slimmer.finalize(entries);
    return { aborted: false };
  }

  /** 分帧管线的并发控制句柄。progress 经 _loadingCountRafId rAF 节流写 fileLoadingCount。
   *  _loadingCountRafId/_ingestProgressCount 跨管线共享 —— onProgress 与 rAF 回调都按
   *  token 过滤，防被 supersede 的旧管线最后一批写入陈旧计数（进度数字乱跳）。 */
  _makeIngestCtl(myToken) {
    return {
      shouldAbort: () => this._ingestToken !== myToken || this._unmounted,
      onProgress: (count) => {
        if (this._ingestToken !== myToken) return;
        this._ingestProgressCount = count;
        if (this._loadingCountRafId) return;
        this._loadingCountRafId = requestAnimationFrame(() => {
          this._loadingCountRafId = null;
          if (this._ingestToken === myToken && !this._unmounted) {
            this.setState({ fileLoadingCount: this._ingestProgressCount });
          }
        });
      },
      yieldFn: yieldToMain,
      batchSize: INGEST_BATCH_SIZE,
    };
  }

  /** 冷启动共享分帧管线：reconstruct（整体一次）→ 分帧 slim → 分帧 process。
   *  reconstructEntries 有状态（running accumulated + _compensateBrokenEntries 全数组
   *  前向补偿），不可切片 —— 作为独立任务隔离，算法不动。
   *  Delta 重建必须在 entry-slim 之前：delta 条目的 body.messages 只有增量部分，
   *  先 slim 会永久丢失增量数据，导致重建后 messages 为空。 */
  async _runColdIngestCore(rawEntries, ctl) {
    // V2 transcript (Claude Code 2.x) rows are normalized into legacy-shaped
    // synthetic entries before delta reconstruction — the reconstructor is a
    // safe no-op on them (no _deltaFormat), and normalizing first keeps the
    // synthetic baseline from ever preceding legacy delta rows.
    const entries = Array.isArray(rawEntries) ? reconstructEntries(normalizeV2Entries(rawEntries)) : rawEntries;
    if (ctl.shouldAbort()) return { aborted: true };
    if (!(Array.isArray(entries) && entries.length > 0)) {
      return { aborted: false, empty: true, entries: Array.isArray(entries) ? entries : [], mainAgentSessions: [], filtered: [] };
    }
    await ctl.yieldFn();   // reconstruct 是长任务，先让出一帧再进分帧 passes
    if (ctl.shouldAbort()) return { aborted: true };
    const s = await this._batchSlimChunked(entries, ctl);
    if (s.aborted) return { aborted: true };
    const p = await this._processEntriesChunked(entries, ctl);
    if (p.aborted) return { aborted: true };
    // Seed the live v2 normalizer with the newest synthetic entry (synthetics
    // are appended last), so the first live row extends the cold session
    // instead of replacing it (merge REBUILD would truncate otherwise).
    // Must be set AFTER _processEntriesChunked — _initProcessState clears
    // _v2ColdSeed, so an earlier assignment would be wiped before first use.
    let v2Seed = null;
    for (const e of entries) if (e._syntheticV2) v2Seed = e;
    this._v2ColdSeed = v2Seed;
    return { aborted: false, empty: false, entries, mainAgentSessions: p.mainAgentSessions, filtered: p.filtered };
  }

  /** 管线提交：单次原子 setState；回调里关闸 + 泄洪 live 缓冲（对已提交基线重建）。
   *  `channel` 是发起这次管线的 channel：提交期间视图已切走（或 channel 不再渲染）
   *  则整体丢弃 —— 旧视图的基线绝不能落进新视图（也不落进非渲染 channel 的视图态）。 */
  _commitColdIngest(myToken, newState, channel, after) {
    if (this._ingestToken !== myToken || this._unmounted) return; // 已被 supersede
    const ch = channel === undefined ? this._channels.getRendered() : channel;
    if (ch && ch !== this._channels.getRendered()) return; // the view moved on
    // Committed HERE, not at load_end: a load_end whose pipeline was aborted by
    // a view switch never landed a whole baseline — the channel must not pass
    // the warm gate (its vm.react would be a stale/empty slice).
    if (ch) ch.vm.committed = true;
    // Deep-link write at commit time (decoupled from the pin): a pure cold load has no earlier
    // synchronous point, so anchor the URL the moment the restored slice commits. Only when
    // newState actually carries a sessions slice (Array.isArray) — an incremental empty commit
    // (no mainAgentSessions field) is UNKNOWN and must not touch the anchor. An EMPTY slice
    // clears the anchor only when there is no attached sid (an attach anchor survives it).
    const _sessions = newState && newState.mainAgentSessions;
    if (ch && Array.isArray(_sessions)) {
      this._syncDeepLinkForView({
        sessions: _sessions,
        // sid reads state (already flushed at commit time — this is async, not a synchronous
        // switch point), so the attached anchor is preserved; scope.sid is the fallback.
        sid: this.state.attachedSid || (ch.scope && ch.scope.sid) || null,
        // Re-verify ownership at the write instant (token + rendered) — a view switch may
        // supersede between the top-of-function guard and this point.
        guard: () => this._ingestToken === myToken && !this._unmounted
          && ch === this._channels.getRendered(),
      });
    }
    this._commitChannel(ch, newState, () => {
      if (this._ingestToken !== myToken) return; // setState 提交期间又被 supersede
      this._ingestRunning = false;
      const buffered = this._liveGateBuffer;
      this._liveGateBuffer = [];
      if (buffered.length > 0) {
        this._pendingEntries.push(...buffered);
        if (!this._flushRafId) {
          this._flushRafId = requestAnimationFrame(this._flushPendingEntries);
        }
      }
      if (after) after();
    });
  }

  /** 废弃在途分帧管线（baseline 重置路径调用：重连/full_reload/workspace 切换）。
   *  drain=true 时把闸门缓冲送回 _pendingEntries 走正常 flush（dedup 兜底重复）。 */
  _abortColdIngest({ drain = false } = {}) {
    this._ingestToken++;
    this._ingestRunning = false;
    // A baseline reset supersedes any in-flight shard prepend too — its entries
    // belong to the outgoing baseline, not whatever replaces it.
    this._closeShardES();
    const buffered = this._liveGateBuffer;
    this._liveGateBuffer = [];
    if (drain && buffered.length > 0) {
      this._pendingEntries.push(...buffered);
      if (!this._flushRafId) {
        this._flushRafId = requestAnimationFrame(this._flushPendingEntries);
      }
    }
  }

  /** Failure-path gate release. Only the pipeline that still owns the gate may
   *  reset it: a superseded pipeline's rejection must NOT ++token (it would
   *  invalidate the live newer pipeline's commit) nor drain the buffer (that
   *  would flush live entries against an uncommitted baseline — the exact
   *  sessionMerge hazard the gate exists to prevent). No-op when superseded. */
  _failColdIngest(myToken) {
    if (this._ingestToken !== myToken || this._unmounted) return;
    // Reuse the abort body for the reset itself (+token, gate open, drain in
    // arrival order → single scheduled flush). Bumping the token here only
    // invalidates the failed pipeline's own (terminal) token: we are the newest
    // at this instant, so nothing queued can be harmed.
    this._abortColdIngest({ drain: true });
    this._ingestProgressCount = 0;
    // A failed pipeline landed no baseline — the rendered channel must not pass
    // the warm gate afterwards (its next activate re-colds).
    const vm = this._renderedVm();
    if (vm) vm.committed = false;
    this._commitChannel(this._channels.getRendered(), { fileLoading: false, fileLoadingCount: 0, fileLoadingBytes: null });
    // Index repair MUST come after the gate is open and must not be able to
    // re-latch anything: _rebuildRequestIndex dereferences e.timestamp on the
    // committed baseline, which older caches could hold a null for.
    try { this._repairIndexAfterFailedIngest(); }
    catch (e) { reportSwallowed('sse.cold-ingest-repair', e); }
  }

  /** After a failed ingest the dedup index maps keys to INDICES OF THE FAILED
   *  PIPELINE'S ARRAY, while _flushPendingEntries (now taking the drained live
   *  entries) writes into a copy of state.requests — a stale index lands on an
   *  unrelated row or past the end (array holes → dropped/misplaced rows until
   *  the next reload). Re-derive it from the committed baseline.
   *  _v2ColdSeed is preserved on purpose: the seed belongs to the committed
   *  baseline and the next live v2 row must still prime from it, or
   *  mergeMainAgentSessions REBUILD-truncates the cold session. */
  _repairIndexAfterFailedIngest() {
    const seed = this._v2ColdSeed;
    // `|| []`: a null/undefined baseline (possible for version-drifted clients)
    // must leave an empty-but-consistent index, and the finally guarantees the
    // seed is restored even when _rebuildRequestIndex throws mid-rebuild —
    // otherwise the next live v2 row REBUILD-truncates the cold session.
    try { this._rebuildRequestIndex(this._renderedVm().react.requests || []); }
    finally { this._v2ColdSeed = seed; }
  }

  /** load_end 的分帧版主流程。`channel` = the channel whose baseline this is. */
  async _runSseColdIngest(rawEntries, { isIncremental, unlockContextBar, channel = null }) {
    const ch = channel || this._channels.getRendered();
    if (!ch) return;
    const myToken = ++this._ingestToken;
    // Gate closes SYNCHRONOUSLY before the first await — finish()/the v3
    // assembly path depends on this ordering (see the load_end comment).
    this._ingestRunning = true;
    try {
      const ctl = this._makeIngestCtl(myToken);
      const core = await this._runColdIngestCore(rawEntries, ctl);
      if (core.aborted) return;
      if (core.empty) {
        const st = { fileLoading: false, fileLoadingCount: 0, fileLoadingBytes: null };
        // Non-incremental empty cold load (a fresh project with no current
        // session): the view must become EMPTY, not keep the departing
        // project's entries — without zeroing them here, switching to an empty
        // project leaves the previous project's conversation on screen
        // forever (the detach-path stale-content bug, 2026-10). Incremental
        // empty loads (a reconnect with no delta) must NOT zero: the current
        // entries are still the truth (that case is normally short-circuited
        // earlier at the load_end merge branch, but guard here for the
        // state-empty edge).
        if (!isIncremental) {
          st.requests = [];
          st.thinkingRequests = [];
          st.mainAgentSessions = [];
          st.v2Rows = [];
          st.v2RowsMeta = { totalCount: 0, hasMore: false, oldestTs: '' };
          st.selectedIndex = null;
        }
        if (unlockContextBar) st.contextBarLocked = false;
        this._commitColdIngest(myToken, st, ch);
        return;
      }
      const { entries, mainAgentSessions, filtered } = core;

      const newState = {
        requests: entries,
        thinkingRequests: this._mergeIncrementalEntries(ch.vm.react.thinkingRequests || [], entries)
          .sort((left, right) => (left?.timestamp || '').localeCompare(right?.timestamp || '')),
        selectedIndex: filtered.length > 0 ? filtered.length - 1 : null,
        mainAgentSessions,
        fileLoading: false,
        fileLoadingCount: 0,
        fileLoadingBytes: null,
      };
      if (unlockContextBar) newState.contextBarLocked = false;
      this._commitColdIngest(myToken, newState, ch, () => {
        // Multi-project (2026-10): while VIEWING a parallel project, `entries`
        // belong to THAT project — persisting them under the BOUND project's
        // IndexedDB key would make the next cold start's incremental resume
        // continue from the wrong project's log. Only cache the bound view.
        if (isMobile && this.state.projectName && !this.state.viewedProject) {
          saveEntries(this.state.projectName, entries);
        }
      });
    } catch (err) {
      // Without this catch a mid-pipeline throw would leave _ingestRunning
      // latched true forever: every live entry would pile into the gate buffer
      // and the chat panel would freeze until a page reload (the 30s server
      // ping keeps renewing the heartbeat watchdog, so the reconnect abort
      // never fires).
      reportSwallowed('sse.cold-ingest', err, { token: myToken });
      this._failColdIngest(myToken);
    }
  }

  /** loadLocalLogFile load_end 的分帧版主流程（local-log 无 channel，走 _localVm）。 */
  async _runLocalLogIngest(rawEntries) {
    const myToken = ++this._ingestToken;
    this._ingestRunning = true;
    try {
      const ctl = this._makeIngestCtl(myToken);
      const core = await this._runColdIngestCore(rawEntries, ctl);
      if (core.aborted) return;
      if (core.empty) {
        this._commitColdIngest(myToken, { fileLoading: false, fileLoadingCount: 0, fileLoadingBytes: null, serverCachedContent: null }, null);
        return;
      }
      this._commitColdIngest(myToken, {
        requests: core.entries,
        thinkingRequests: core.entries,
        selectedIndex: core.filtered.length > 0 ? core.filtered.length - 1 : null,
        mainAgentSessions: core.mainAgentSessions,
        fileLoading: false,
        fileLoadingCount: 0,
        fileLoadingBytes: null,
        serverCachedContent: null,
      }, null);
    } catch (err) {
      reportSwallowed('sse.local-log-ingest', err, { token: myToken });
      this._failColdIngest(myToken);
    }
  }

  /**
   * Sharding (2026-11): "load earlier history" — fetch the frozen `.part<N>`
   * shard immediately older than the current window and PREPEND it onto the
   * committed baseline. The baseline itself is never rebuilt (live append is
   * untouched; the shard replays to its own cut state, so no cross-shard
   * baseline is needed).
   *
   * Two surfaces share this: the live channel (?sid + shardBefore → /events)
   * and the local-log read-only view (file + shardBefore → /api/local-log).
   */
  _loadEarlierShard = () => {
    const vm = this._renderedVm();
    const shards = vm && vm.shards;
    if (!shards || !shards.hasMore || !(shards.oldestSeq > 0)) return;
    if (vm.shardLoading) return; // one prepend in flight at a time
    if (!vm.committed || vm.react.fileLoading) return; // baseline must be committed first
    const isLocal = !!this._isLocalLog;
    const file = this._localLogFile;
    // The follow-latest (bound) view has no ?sid in scope — fall back to the
    // sid the server stamped on the shard cursor (events.js _initialShardCursor).
    const sid = this.state.attachedSid
      || (this._channels.getRendered() && this._channels.getRendered().scope.sid)
      || (shards && shards.sid)
      || null;
    let url;
    if (isLocal) {
      if (!file) return;
      url = `/api/local-log?file=${encodeURIComponent(file)}&shardBefore=${shards.oldestSeq}`;
    } else {
      if (!sid) return;
      const proj = this.state.viewedProject || this.state.projectName || '';
      const projQ = proj ? `&project=${encodeURIComponent(proj)}` : '';
      const instQ = this.state.viewedInstance ? `&instance=${encodeURIComponent(this.state.viewedInstance)}` : '';
      url = `/events?sid=${encodeURIComponent(sid)}${projQ}${instQ}&shardBefore=${shards.oldestSeq}&limit=${isMobile ? 200 : 400}`;
    }
    // The prepend runs on its OWN EventSource (not the live channel's socket):
    // the live channel must keep streaming undisturbed; this connection ends
    // at its own load_end.
    if (this._shardES) { try { this._shardES.close(); } catch {} this._shardES = null; }
    const es = new EventSource(apiUrl(url));
    this._shardES = es;
    // Capture the CLICK-TIME view so a mid-load view switch can't prepend the
    // old session's history into the new view (load_end/onerror use these, not
    // the then-current rendered channel).
    const capturedIsLocal = isLocal;
    const capturedChannel = this._channels.getRendered();
    const targetVm = vm;
    targetVm.shardLoading = true;
    targetVm.shardPrependEntries = [];
    // Remember the OWNING vm for teardown: _closeShardES must reset THIS vm's
    // flag, not whatever view is rendered when the teardown runs.
    this._shardTargetVm = targetVm;
    this._shardTargetIsLocal = capturedIsLocal;
    this._commitChannel(capturedIsLocal ? null : capturedChannel, { shardLoading: true });

    // An interrupted page must be retried from its original cursor.
    let nextCursor = null;
    es.addEventListener('load_start', (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.shard && typeof data.shard === 'object') {
          nextCursor = {
            hasMore: !!data.shard.hasMore,
            oldestSeq: (typeof data.shard.oldestSeq === 'number' && data.shard.oldestSeq > 0) ? data.shard.oldestSeq : null,
            partIndex: data.shard.partIndex || 0,
            sid: (typeof data.shard.sid === 'string' && data.shard.sid) ? data.shard.sid : (targetVm.shards && targetVm.shards.sid) || null,
          };
        }
      } catch (e) { reportSwallowed('sse.shard-load_start', e); }
    });
    es.addEventListener('load_chunk', (event) => {
      try {
        const chunk = JSON.parse(event.data);
        if (Array.isArray(chunk)) {
          if (!Array.isArray(targetVm.shardPrependEntries)) targetVm.shardPrependEntries = [];
          targetVm.shardPrependEntries.push(...chunk);
        }
      } catch (e) { reportSwallowed('sse.shard-load_chunk', e, { dataLen: event.data?.length }); }
    });
    es.addEventListener('load_end', () => {
      es.close();
      if (this._shardES === es) this._shardES = null;
      const entries = Array.isArray(targetVm.shardPrependEntries) ? targetVm.shardPrependEntries : [];
      targetVm.shardPrependEntries = [];
      targetVm.shardLoading = false;
      // Drop the prepend if the view moved on while the shard was loading —
      // the captured channel is no longer the rendered one (or local mode flipped).
      const viewMoved = capturedIsLocal
        ? !this._isLocalLog
        : (capturedChannel && capturedChannel !== this._channels.getRendered());
      if (viewMoved) {
        this._commitChannel(capturedIsLocal ? null : capturedChannel, { shardLoading: false });
        return;
      }
      if (nextCursor) targetVm.shards = nextCursor;
      this._runShardPrependIngest(entries, capturedIsLocal ? null : capturedChannel)
        .catch((err) => reportSwallowed('sse.shard-ingest-outer', err));
    });
    es.onerror = () => {
      es.close();
      if (this._shardES === es) this._shardES = null;
      targetVm.shardPrependEntries = [];
      targetVm.shardLoading = false;
      this._commitChannel(capturedIsLocal ? null : capturedChannel, { shardLoading: false });
    };
  }

  /** Close any in-flight shard-prepend EventSource and reset its view flag.
   *  Called from every teardown path (unmount, workspace stop, abort) so a
   *  stale shard load never writes into a view that moved on. Resets the vm
   *  that OWNS the load (recorded at click time), not the rendered one — a
   *  view switch mid-load would otherwise leak shardLoading:true on the old
   *  channel and block its "load earlier" button forever. */
  _closeShardES() {
    if (this._shardES) { try { this._shardES.close(); } catch {} this._shardES = null; }
    const vm = this._shardTargetVm;
    if (vm && vm.shardLoading) {
      vm.shardPrependEntries = [];
      vm.shardLoading = false;
      this._commitChannel(this._shardTargetIsLocal ? null : this._channels.getRendered(), { shardLoading: false });
    }
    this._shardTargetVm = null;
  }

  /** Prepend-commit pipeline for a shard load (load_end of _loadEarlierShard).
   *  Reconstructs + slims + processes the shard's entries on the SAME chunked
   *  machinery as a cold ingest, then unshifts them ahead of the committed
   *  baseline and rebuilds the dedup index. The baseline's own objects are
   *  never mutated in place — the commit swaps in a fresh array. */
  async _runShardPrependIngest(rawEntries, channel) {
    const myToken = ++this._ingestToken;
    const ch = channel === null ? null : (channel || this._channels.getRendered());
    const vm = ch ? ch.vm : this._localVm;
    if (!vm) return;
    if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
      this._commitChannel(ch, { shardLoading: false });
      return;
    }
    // Preserve the live-rebuild chain state across the shard pipeline: the
    // shared cold-ingest core would otherwise overwrite `_v2ColdSeed` with the
    // shard's OLDEST synthetic (breaking the "prime from the committed
    // baseline" contract) and `_initProcessState` would clear the live
    // reconstructors mid-stream. Snapshot + restore around the core.
    const savedColdSeed = this._v2ColdSeed;
    const savedSseReconstructor = this._sseReconstructor;
    const savedV2SseReconstructor = this._v2SseReconstructor;
    const savedSseSlimmer = this._sseSlimmer;
    try {
      const ctl = this._makeIngestCtl(myToken);
      const core = await this._runColdIngestCore(rawEntries, ctl);
      // Restore the live-rebuild state the core clobbered — the baseline's own
      // seed/reconstructors are still the authoritative ones (the shard's
      // entries are OLDER, never the live tail).
      this._v2ColdSeed = savedColdSeed;
      this._sseReconstructor = savedSseReconstructor;
      this._v2SseReconstructor = savedV2SseReconstructor;
      this._sseSlimmer = savedSseSlimmer;
      if (core.aborted) return;
      if (core.empty) {
        this._commitChannel(ch, { shardLoading: false });
        return;
      }
      const prev = vm.react;
      const mergedRequests = [...core.entries, ...(prev.requests || [])];
      const mergedThinking = [...core.entries, ...(prev.thinkingRequests || [])]
        .sort((l, r) => (l?.timestamp || '').localeCompare(r?.timestamp || ''));
      // ChatView renders the conversation from mainAgentSessions, NOT requests —
      // a prepend that only updates `requests` would load the shard without ever
      // showing it. The shard's entries are OLDER than the baseline, so its
      // sessions prepend ahead of the baseline's sessions (the shard window's
      // trailing session is the baseline's own first session — merged by the
      // reconstructor into a continuous one when the shard ends mid-conversation).
      const mergedSessions = [...(core.mainAgentSessions || []), ...(prev.mainAgentSessions || [])];
      const newState = {
        requests: mergedRequests,
        thinkingRequests: mergedThinking,
        mainAgentSessions: mergedSessions,
        shardLoading: false,
        // Signal ChatView to EXPAND its render window by the number of items the
        // prepend added — otherwise the older history lands above the visible
        // tail window and "load earlier" appears to do nothing. The counter
        // belongs to THIS vm (the load's target), not the rendered channel's —
        // a view switch mid-load must not bump the wrong channel's window.
        shardPrependCount: (vm.shardPrependCount || 0) + (core.filtered ? core.filtered.length : core.entries.length),
        // The shard window's oldest entry becomes the new history cursor.
        v2RowsMeta: {
          ...(prev.v2RowsMeta || { totalCount: 0, hasMore: false }),
          oldestTs: (core.entries[0] && core.entries[0].timestamp) || (prev.v2RowsMeta && prev.v2RowsMeta.oldestTs) || '',
        },
      };
      this._commitChannel(ch, newState, () => {
        // Re-derive the dedup index over the merged baseline — the prepend
        // shifted every index, so the stale map would misroute live updates.
        try { this._rebuildRequestIndex(mergedRequests); } catch (e) { reportSwallowed('sse.shard-reindex', e); }
      });
    } catch (err) {
      // Restore on the failure path too (a mid-pipeline throw must not leave
      // the live chain pointing at shard state).
      this._v2ColdSeed = savedColdSeed;
      this._sseReconstructor = savedSseReconstructor;
      this._v2SseReconstructor = savedV2SseReconstructor;
      this._sseSlimmer = savedSseSlimmer;
      reportSwallowed('sse.shard-ingest', err, { token: myToken });
      this._commitChannel(ch, { shardLoading: false });
    }
  }

  componentDidMount() {
    // pin 已改服务端存储：清掉旧版浏览器本地 ccv_pinnedSession_* 残留（一次性）。
    this._cleanupLegacyPinKeys();
    // 全局键盘缩放监听(Cmd/Ctrl +/-/0)仅 Electron 注册——驱动原生 setZoomFactor 并与下拉同步。
    // 纯浏览器**不**注册,把 Cmd/Ctrl +/- 交还浏览器原生缩放(不拦截)。unmount 时按同一 ref 卸载。
    if (hasNativeZoom) window.addEventListener('keydown', this._onScaleKeydown);
    // 拖拽被 Esc/失焦取消时 dragleave/drop 都不会触发，用 dragend/drop 兜底清掉
    // 分区遮罩与全屏 overlay（FileExplorer 有同款兜底）；否则遮罩会卡到下一次拖拽。
    // The drop reset runs in the capture phase: some controls inside the chat
    // zone (e.g. ArchivePreview's 5px tree sash) stopPropagation() the drop to
    // refuse an upload, which would also swallow a bubble-phase document
    // listener and leave the zone mask stranded. Capture runs before the
    // target's stopPropagation, so the reset still fires.
    document.addEventListener('dragend', this._resetDragFeedback);
    document.addEventListener('drop', this._resetDragFeedback, true);
    // claude-settings / preferences fetch 由 SettingsProvider 集中触发;
    // 这里仅订阅其 Promise,把字段同步到本地 state(沿用现有 13+ 个 setState 消费链路)。
    this.context._claudeSettingsReady.then(data => {
      if (!data) return;
      // showThinkingSummaries 不再镜像进 state —— render 经 _prefValues() 直接读
      // context.claudeSettings,fetch 回包触发 Provider 重渲染即生效。勿在此重加 setState。
      if (data.claudeAvailable === false) this.setState({ claudeMissing: true });
      if (typeof data.claudeProjectModel === 'string' && data.claudeProjectModel) {
        this.setState({ claudeProjectModel: data.claudeProjectModel });
      }
      // L1: shell hook 未安装/已损坏 —— 不弹窗(用户反馈:此类提醒静默即可),只在
      // 控制台留一条诊断日志;状态本身仍由 /api/claude-settings 暴露给需要的 UI。
      try {
        const sh = data.shellHook;
        if (sh && (sh.installed === false || sh.corrupt)) {
          console.warn('[CC Viewer] shell hook not active (terminal `claude` bypasses ccv):',
            sh.corrupt ? `corrupt block in ${sh.corrupt}` : 'not found in rc files; run `ccv -logger` in a new terminal to install');
        }
      } catch (e) { reportSwallowed('claude-settings.shell-hook-log', e); }
    });

    // ─── Approval modal: subscribe to electron main → tabBridge ──────────────────
    // No-op when running in pure web mode — window.tabBridge is only injected by tab-content-preload.js.
    // Subscription handles保存到 instance 以便 unmount 时卸载，避免 webContents reload 累加监听。
    this._tabBridgeDisposers = [];
    if (typeof window !== 'undefined' && window.tabBridge) {
      try {
        const offTabId = window.tabBridge.onTabIdInit?.((tabId) => {
          this.setState({ ownTabId: tabId });
        });
        const offBroadcast = window.tabBridge.onApprovalBroadcast?.((payload) => {
          if (!payload) return;
          // ownPending 只取计数（main 进程的 ptyPlan/ask Map 序列化为 [{id, projectName, ...}]）。
          // 不重写 approvalGlobal——闭包内的 handlers / questions 无法跨 IPC 还原，
          // 权威源仍是 ChatView 的 pendingAsk / pendingPtyPlan（WS 重连服务端会重放）。
          const op = payload.ownPending;
          const ownPendingCount = (op && typeof op === 'object')
            ? { ask: Array.isArray(op.ask) ? op.ask.length : 0, ptyPlan: Array.isArray(op.ptyPlan) ? op.ptyPlan.length : 0 }
            : { ask: 0, ptyPlan: 0 };
          this.setState((prev) => ({
            ownTabId: payload.ownTabId != null ? payload.ownTabId : prev.ownTabId,
            approvalOtherTabs: Array.isArray(payload.others) ? payload.others : [],
            approvalOwnPending: ownPendingCount,
          }));
        });
        if (typeof offTabId === 'function') this._tabBridgeDisposers.push(offTabId);
        if (typeof offBroadcast === 'function') this._tabBridgeDisposers.push(offBroadcast);
      } catch {}
    }

    // 等 SettingsProvider 完成 /api/preferences fetch,把字段同步到本地 state。
    // setLang / setClaudeConfigDir 已由 Provider 处理,这里不再重复。
    this.context._prefsReady.then(data => this._hydratePrefsFromData(data));

    // 获取系统用户头像和名字
    fetch(apiUrl('/api/user-profile'))
      .then(res => res.json())
      .then(data => this.setState({ userProfile: data }))
      .catch(() => { });

    // Fetch the proxy profile config (bound view's global effective value; refined per-instance by
    // handleLiveProjectsChange). Routed through _loadProxyProfiles so it joins the out-of-order
    // guard — never races the refine GET as a second unordered writer. onData only does the boot
    // auto-match: when the active is Default and the launch config matches a proxy profile
    // (origin + apiKey + model), pin to that profile.
    this._loadProxyProfiles(null, {
      onData: (data) => {
        const dc = data.defaultConfig;
        if ((data.active || 'max') !== 'max' || !dc?.origin || !Array.isArray(data.profiles)) return;
        const match = data.profiles.find(p => {
          if (p.id === 'max' || !p.baseURL) return false;
          try {
            if (new URL(p.baseURL).origin !== dc.origin) return false;
          } catch { return false; }
          if (dc.apiKey && p.apiKey) {
            if (dc.apiKey.slice(-4) !== p.apiKey.slice(-4)) return false;
          }
          const pModel = p.ANTHROPIC_MODEL || p.activeModel;
          if (dc.model && pModel && dc.model !== pModel) return false;
          return true;
        });
        if (match) this.handleProxyProfileChange({ active: match.id, profiles: data.profiles, scope: 'global' });
      },
    });

    // 获取代理重试配置（mode/interval/maxRetries 等，运行时热切换）
    fetch(apiUrl('/api/retry-config'))
      .then(res => res.json())
      .then(data => {
        if (data?.config) this.setState({ retryConfig: data.config, retryDefaults: data.defaults || null });
      })
      .catch(() => { });

    // 获取当前监控的项目名称
    const params = new URLSearchParams(window.location.search);
    const logfile = params.get('logfile');
    fetch(apiUrl('/api/project-name'))
      .then(res => res.json())
      .then(data => {
        const projectName = data.projectName || '';
        const displayName = data.displayName || projectName;
        this.setState({ projectName, projectDisplayName: displayName });
        if (data.profileNeedsReview) message.warning(t('ui.workspaces.reviewProfile', { name: displayName }), 12);
        // 移动端：从缓存恢复数据，在 SSE 数据到达前立即渲染
        if (isMobile && projectName && !logfile && this.state.requests.length === 0) {
          loadEntries(projectName).then(cached => {
            if (cached && this.state.requests.length === 0) {
              this._batchSlim(cached);
              const { mainAgentSessions, filtered } = this._processEntries(cached);
              // Channel-routed so the restore lands on whichever vm backs the
              // view at this instant (the boot channel, seeded from _localVm
              // when no channel exists yet — see _coldActivate).
              this._commitChannel(null, {
                requests: cached,
                selectedIndex: filtered.length > 0 ? filtered.length - 1 : null,
                mainAgentSessions,
                fileLoading: false,
              });
            }
          });
        }
      })
      .catch(() => { });

    // 检测 CLI 模式 / 工作区模式
    fetch(apiUrl('/api/cli-mode'))
      .then(res => res.json())
      .then(data => {
        if (data.workspaceMode) {
          this.setState({ cliMode: true, workspaceMode: true, isWorkspaceServer: true });
        } else if (data.cliMode) {
          this.setState({ cliMode: true, sdkMode: !!data.sdkMode, viewMode: 'chat' });
        }
      })
      .catch(() => { });

    // 检查是否是通过 ?logfile= 打开的历史日志
    if (logfile) {
      this.loadLocalLogFile(logfile);
    } else if (this._bootDeepLink()) {
      // A `#/<token>` deep link outranks both the persisted workspace and the
      // bound default: the URL names the exact session/project to anchor.
    } else {
      // Restore the last-viewed parallel workspace across refreshes (2026-10):
      // a persisted scope is validated against /api/live-processes BEFORE the
      // first SSE, so a refresh re-anchors to the workspace the user was
      // watching instead of always collapsing to the bound project. No saved
      // entry → the original bound boot with zero extra requests.
      const savedView = readViewedWorkspace();
      if (savedView) this._bootViewedWorkspace(savedView);
      else this._scheduleInitSSE();
    }
  }

  /**
   * Deep-link boot (`#/<token>`): anchor the main view to the named
   * session/project. Returns true when a hash token was present (the boot is
   * then owned by this path; false → fall through to the persisted/bound boot).
   *
   * Token forms: UUID → a specific session; anything else → a project (server
   * resolves its newest session); `tmp-*` → a not-yet-minted session looked up
   * in the local tmp→sessionId map. Resolution is view-only (read the
   * conversation, never inject/resume) and one-shot (not persisted).
   */
  _bootDeepLink() {
    const token = readDeepLinkToken();
    const parsed = classifyDeepLinkToken(token);
    if (!parsed) return false;
    // Resolve a tmp id to its real sessionId when the mapping exists locally;
    // otherwise there is nothing to anchor (a tmp link only resolves on the
    // browser that created it) → fall through to the default boot.
    if (parsed.kind === 'tmp') {
      const real = lookupTmpDeepLink(parsed.value);
      if (!real) return false;
      parsed.kind = 'session';
      parsed.value = real;
    }
    const qs = parsed.kind === 'session'
      ? `sid=${encodeURIComponent(parsed.value)}`
      : `project=${encodeURIComponent(parsed.value)}`;
    fetch(apiUrl(`/api/resolve-session?${qs}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (this._unmounted) return;
        if (!data || !data.ok || !data.sessionId) {
          // Unknown/expired link: tell the user, then boot the bound default.
          try { message.warning(t('ui.deepLink.notFound')); } catch {}
          this._scheduleInitSSE();
          return;
        }
        // View-only anchor: read the resolved session without injecting a
        // resume or steering the live view. project falls back to bound.
        // Boot through _scheduleInitSSE (the idle-deferred path — the Windows
        // cold-start mitigation), NOT _applyViewAttach's immediate _activateScope:
        // the resolve fetch returns while the bundle may still be compiling.
        this._applyViewAttach(data.sessionId, { project: data.project || null, instance: data.instanceKey || null }, { viewOnly: true, deferActivate: true });
      })
      .catch((err) => {
        reportSwallowed('deepLink.resolve', err);
        if (!this._unmounted) this._scheduleInitSSE();
      });
    return true;
  }

  // Viewed-workspace restore (2026-10): validate the persisted scope against a
  // fresh /api/live-processes snapshot, then boot the SSE scoped to it. A
  // dead/ambiguous saved scope falls back to the bound view. Validation first
  // (not optimistic restore): a dead-but-well-formed instance gets sid-not-found
  // from /events (reason instance-no-session → toast + auto-detach), so an
  // optimistic restore would flash the view and bounce back; conversely a LIVE
  // instance that has no session dir yet is a VALID view (empty state + live feed,
  // events.js liveness-aware guard) and must not be pre-filtered as dead.
  _bootViewedWorkspace(saved) {
    fetch(apiUrl('/api/live-processes'))      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (this._unmounted) return;
        const scope = resolveRestoredViewScope(saved, {
          processes: data && data.processes,
          currentProject: data && data.currentProject,
          currentInstanceKey: data && data.currentInstanceKey,
        });
        if (!scope) {
          this._scheduleInitSSE();
          return;
        }
        // Cross-project bleed fix (2026-10): a name-only restore (instance:null)
        // re-resolve to the live row's instanceKey when one exists. Without it,
        // restoring a parallel project that has a live PTY but NO session dir yet
        // would connect with `?project=<p>` and no `&instance=` — the server's
        // instance-no-session guard (events.js) needs a non-empty instance to
        // fire, so the cold load would silently fall through to the BOUND project's
        // current session until the viewed project's first live entry arrives.
        // Carrying the instance keeps that guard active (empty state, not bleed).
        let instance = scope.instance;
        if (!instance) {
          const row = (data && Array.isArray(data.processes) ? data.processes : [])
            .find((p) => p && p.project === scope.project && typeof p.instanceKey === 'string' && p.instanceKey);
          if (row) instance = row.instanceKey;
        }
        const cwd = resolveCwdForView(scope.project, instance, data.processes) || saved.cwd;
        this.setState({
          viewedProject: scope.project, viewedInstance: instance,
          viewedCwd: cwd, viewedDisplayName: projectDisplayName(cwd, scope.project),
        });
        // Same idempotent multi-PTY anchor as handleActivateChip / load_end
        // backstop (fire-and-forget). Re-anchored again at load_end.
        attachMainPty(scope.project, { instanceKey: instance });
        // Pass the restored scope explicitly — setState hasn't flushed (React
        // 18 batching), so reading this.state would boot the bound view.
        this._scheduleInitSSE({ sid: null, project: scope.project, instance });
        // Per-session proxy: reload the restored session's proxy view.
        this._loadProxyProfiles(instance || null);
      })
      .catch((err) => {
        reportSwallowed('viewed-workspace.restore', err);
        if (!this._unmounted) this._scheduleInitSSE();
      });
  }

  componentWillUnmount() {
    this._stopWireV2ConvertPoll();
    this._closeShardES();
    window.removeEventListener('keydown', this._onScaleKeydown);
    document.removeEventListener('dragend', this._resetDragFeedback);
    document.removeEventListener('drop', this._resetDragFeedback, true);
    if (Array.isArray(this._tabBridgeDisposers)) {
      for (const off of this._tabBridgeDisposers) {
        try { off(); } catch {}
      }
      this._tabBridgeDisposers = null;
    }
    this._unmounted = true;
    for (const key of this._channels.keys()) {
      const ch = this._channels.get(key);
      if (ch) clearChannelTimers(ch.vm, {
        clearTimeout: (id) => clearTimeout(id),
        cancelAnimationFrame: (id) => cancelAnimationFrame(id),
      });
    }
    this._channels.closeAll();
    this._streamTransport?.closeAll();
    clearChannelTimers(this._localVm, {
      clearTimeout: (id) => clearTimeout(id),
      cancelAnimationFrame: (id) => cancelAnimationFrame(id),
    });
    if (this._localLogES) { this._localLogES.close(); this._localLogES = null; }
    if (this._autoSelectTimer) clearTimeout(this._autoSelectTimer);
    if (this._loadingCountTimer) cancelAnimationFrame(this._loadingCountTimer);
    if (this._loadingCountRafId) cancelAnimationFrame(this._loadingCountRafId);
    if (this._cacheSaveTimer) clearTimeout(this._cacheSaveTimer);
    if (this._resumeSwitchTimer) { clearTimeout(this._resumeSwitchTimer); this._resumeSwitchTimer = null; }
  }

  // ─── SSE 通信（per-workspace channels, 2026-10）───────────
  //
  // One persistent EventSource per view scope, owned by this._channels
  // (utils/sseChannels.js). The channel the user is LOOKING at is "rendered":
  // its vm.react slice is mirrored into this.state and every view-scoped write
  // goes through _commitChannel(channel, patch). Background channels ("taps")
  // keep their own vm — live frames update it / append to its journal — so a
  // switch back is a warm state swap with no teardown and no cold load.

  /** The vm backing the rendered view. ?logfile= read-only mode has no SSE
   *  channel at all — the local vm keeps every vm-scoped reader on one path. */
  _renderedVm() {
    const ch = this._channels.getRendered();
    return (ch && ch.vm) || this._localVm;
  }

  _isRenderedChannel(channel) {
    return !!channel && channel === this._channels.getRendered();
  }

  /**
   * Identity guard for load_start/load_chunk/load_end frames (workspace-switch
   * crosstalk fix, 2026-12). A frame BELONGS to this channel when it carries no
   * identity (per-connection cold loads from /events and old servers — correct
   * by construction) or when its identity matches the view. A launch broadcast
   * frame whose project/instance contradicts the view is FOREIGN and must be
   * dropped before it touches any vm state. (`instanceKey` is forward-compat:
   * today's emitters tag `project` only.) An attached-session view (sid)
   * accepts only identity-less frames: a project identity cannot distinguish
   * "this channel's own cold load" from "the project's latest session reload",
   * and the latter must never replace the attached transcript.
   */
  _loadFrameBelongs(channel, data) {
    if (!data || typeof data !== 'object') return true;
    const hasIdentity = !!data.project || !!data.instanceKey;
    if (!hasIdentity) return true;
    const scope = (channel && channel.scope) || {};
    // Attach only ever scopes the RENDERED view (taps are read unfiltered —
    // the channel's own scope.sid is the per-channel case).
    if (scope.sid || (this._isRenderedChannel(channel) && this.state.attachedSid)) return false;
    const viewProject = scope.project || this.state.projectName || '';
    if (data.project && viewProject && data.project !== viewProject) return false;
    if (data.instanceKey && scope.instance && data.instanceKey !== scope.instance) return false;
    return true;
  }

  // 心跳续期：命名事件不经过 manager 的 onmessage 触达路径，必须显式续期，
  // 否则 45s 看门狗会在只收命名帧（ping 等）的连接上误判断开。
  _touchChannel(channel) {
    if (!channel) return;
    this._channels.touch(channel.key); // refresh lastFrameAt + re-arm the watchdog
    channel.lastFrameAt = Date.now();
  }

  /**
   * 视图态提交唯一咽喉：先写 channel.vm.react（权威副本），再按需镜像进
   * this.state（仅当该 channel 正在渲染）。全局/偏好类 setState 不走这里。
   * cb 仅在真正 setState 时作为 React 回调执行（非渲染 channel 同步执行）。
   */
  _commitChannel(channel, patch, cb) {
    if (!patch) return;
    const ch = channel || this._channels.getRendered();
    const vm = (ch && ch.vm) || this._localVm;
    if (vm) {
      Object.assign(vm.react, patch);
      this._updateVmCursor(vm);
    }
    if (!ch || ch === this._channels.getRendered()) {
      if (typeof cb === 'function') this.setState(patch, cb); else this.setState(patch);
    } else if (typeof cb === 'function') {
      cb();
    }
  }

  /** Resume cursor of a vm: the tail of the COMMITTED entry baseline (requests
   *  only — the ?since replay is entry-based; rows may run ahead when the
   *  channel journals live v3 deltas without merging them into requests). */
  _updateVmCursor(vm) {
    if (!vm) return;
    const reqs = vm.react.requests || [];
    let lastTs = null;
    for (let i = reqs.length - 1; i >= 0; i--) {
      const ts = reqs[i] && reqs[i].timestamp;
      if (typeof ts === 'string' && ts) { lastTs = ts; break; }
    }
    vm.lastCommittedTs = lastTs;
    vm.lastCommittedCount = reqs.length;
  }

  /** Re-seed the v2 cold seed from a committed baseline (mirrors the pipeline
   *  tail: synthetic entries are appended last, so the newest one wins). */
  _seedV2ColdSeed(requests) {
    let seed = null;
    for (const e of requests || []) if (e && e._syntheticV2) seed = e;
    this._v2ColdSeed = seed;
  }

  _scheduleInitSSE(scopeOverride = null) {
    const start = () => { if (!this._unmounted) this._activateScopeOf(scopeOverride, { reason: 'boot', overlay: false }); };
    // Windows 冷启动时 V8 需要 3-5 秒编译 ~7MB JS bundle（热启动有 Code Cache 则 <0.5s）。
    // timeout 设为 5 秒确保编译完成后再建 SSE 连接，避免数据处理与编译竞争导致 tab 崩溃。
    // 浏览器空闲时会提前触发（不必等满 5 秒），所以对热启动/Mac 无感知延迟。
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(start, { timeout: 5000 });
    } else {
      requestAnimationFrame(() => requestAnimationFrame(start));
    }
  }

  /** Boot/reconnect scope resolution: an explicit override wins (setState hasn't
   *  flushed under React 18 batching); else read current state. */
  _activateScopeOf(scopeOverride, opts) {
    const scope = scopeOverride || {
      sid: this.state.attachedSid || null,
      project: this.state.viewedProject,
      instance: this.state.viewedInstance,
    };
    // A full-history toggle must force a cold re-activation: the warm/warm-stale
    // paths never re-run the cold load that applies the limit change, so the
    // limit=0/windowed switch would be a no-op (the timeline stays windowed).
    const fullLoadReason = opts && (opts.reason === 'agentloop-full' || opts.reason === 'agentloop-windowed');
    this._activateScope(scope, fullLoadReason ? { ...opts, forceCold: true } : opts);
  }

  /**
   * Toggle the Agent-Loop full-history load. When on, reconnect the channel with
   * limit=0 (all entries) so the timeline spans the whole session; when off,
   * reconnect back to the windowed limit. NOTE: this resets + reloads the main
   * view (heavy for large sessions) — the tradeoff the user accepted.
   *
   * Local-log mode (`?logfile=` / imported log) is exempt: the whole log is
   * already loaded into `_localVm` and there is deliberately no channel to
   * reconnect. Re-activating here would open a live `/events` stream and replace
   * the read-only log view with the live bound session (and the modal's
   * `requests` prop would switch sessions mid-view). The timeline already sees
   * the full log, so no full load is needed.
   */
  _setAgentLoopFullLoad = (on) => {
    if (this._isLocalLog) return;
    if (this.state.agentLoopFullLoad === !!on) return;
    this.setState({ agentLoopFullLoad: !!on }, () => {
      this._activateScopeOf(null, { reason: on ? 'agentloop-full' : 'agentloop-windowed' });
    });
  };

  /** Tear down one channel's transient live state (turn flags + timers + the
   *  single-instance pipeline scratch). Defaults to the rendered channel. */
  _teardownTransientLiveState(channel = null) {
    const ch = channel || this._channels.getRendered();
    const vm = (ch && ch.vm) || this._localVm;
    this._pendingEntries = [];
    if (this._flushRafId) { cancelAnimationFrame(this._flushRafId); this._flushRafId = null; }
    if (vm) {
      if (vm.streamingOffTimer) { clearTimeout(vm.streamingOffTimer); vm.streamingOffTimer = null; }
      if (vm.turnStaleTimer) { clearTimeout(vm.turnStaleTimer); vm.turnStaleTimer = null; }
      vm.turnActiveSince = null;
      vm.turnSignalTs = null;
      vm.turnSessionId = null; // drop the live turn's sid with the transient live state
      if (vm.react.turnActive) this._commitChannel(ch, { turnActive: false, turnSessionId: null });
      if (ch) {
        vm.chunkedEntries = [];
        vm.chunkedTotal = 0;
        vm.isIncremental = false;
      }
    }
    if (this._loadingCountRafId) { cancelAnimationFrame(this._loadingCountRafId); this._loadingCountRafId = null; }
    this._sseSlimmer = null;
    this._sseReconstructor = null;
    this._v2SseReconstructor = null;
    this._v2ColdSeed = null;
    // 分帧管线闸门兜底复位（_pendingEntries 已清空，缓冲不泄洪直接丢弃）
    this._ingestToken++;
    this._ingestRunning = false;
    this._liveGateBuffer = [];
  }

  /** Loading progress fragment: byte progress on the v3 wire (server sends
   *  the exact frame byte total in load_start), legacy count-up otherwise. */
  _loadingProgressText() {
    const b = this.state.fileLoadingBytes;
    if (b && b.total > 0) {
      const mb = (n) => (n / 1048576).toFixed(1);
      const pct = Math.min(100, Math.round((b.recv / b.total) * 100));
      return `${mb(b.recv)}/${mb(b.total)} MB (${pct}%)`;
    }
    return `(${this.state.fileLoadingCount})`;
  }

  /** Wire v3 loading progress: accumulate received frame bytes, rAF-throttled
   *  into state (mirrors the legacy count-up throttling). */
  _v3TrackBytes(channel, event) {
    const vm = channel.vm;
    if (!vm.v3BytesTotal || vm.isIncremental) return;
    vm.v3RecvBytes += (event?.data?.length || 0);
    if (!vm.v3BytesRafId) {
      vm.v3BytesRafId = requestAnimationFrame(() => {
        vm.v3BytesRafId = null;
        if (vm.react.fileLoading) {
          this._commitChannel(channel, { fileLoadingBytes: { recv: Math.min(vm.v3RecvBytes, vm.v3BytesTotal), total: vm.v3BytesTotal } });
        }
      });
    }
  }

  /** Wire v3 (V3.S5): per-channel lazy assembler — replays native conv/
   *  responses lines into v1-shape entries for the existing ingest pipeline.
   *  Per-channel (not shared) so a background switch never wipes a mid-stream
   *  channel pointer (the single-shared-assembler warm-switch corruption). */
  _v3Assembler(channel = null) {
    const ch = channel || this._channels.getRendered();
    const vm = (ch && ch.vm) || this._localVm;
    if (!vm.v3AssemblerInst) vm.v3AssemblerInst = createV3Assembler();
    return vm.v3AssemblerInst;
  }

  /** Wire v3 baseline reset (review P0-2): every path that resets the entry
   *  baseline (fresh cold reset frame, workspace switch, full_reload) must
   *  also drop the v3 client state, or the assembler's channel pointers, the
   *  live dedup set and the rows list leak across cycles — stale-project rows
   *  in the list, 404 detail fetches, unbounded growth on reconnecting tabs.
   *  Resets ONE channel's assembler state + the single-instance cold scratch. */
  _v3ResetClientState(channel = null) {
    const ch = channel || this._channels.getRendered();
    const vm = (ch && ch.vm) || this._localVm;
    try { vm?.v3AssemblerInst?.reset(); } catch (e) { reportSwallowed('v3.reset', e); }
    vm?.v3SeenLive?.clear();
    if (vm) { vm.v3AdaptSource = null; vm.v3Adapted = null; }
    this._v3ColdRows = null;
    this._v3PendingLive = [];
    this._v2SseReconstructor = null;
    this._v2ColdSeed = null;
  }

  /** Deliver one assembled live entry to a channel: the rendered channel goes
   *  through the live ingest pipeline; a tap channel journals it (drained on
   *  the next warm switch). */
  _deliverChannelEntry(channel, entry) {
    if (!channel || this._isRenderedChannel(channel)) this._ingestLiveEntry(entry);
    else appendJournal(channel.vm, entry);
  }

  /** Apply one live v3 frame to the channel's assembler. Split out from the
   *  SSE handlers so frames buffered during the async cold assembly (review
   *  P1-1: a live delta advancing the channel ptr mid-assembly corrupts the
   *  remaining cold rows) replay through identical logic. */
  _applyV3Conv(channel, data) {
    const asm = this._v3Assembler(channel);
    if (data.lines) asm.addConvLines(data.sessionId, data.channel, data.lines);
    else if (data.line) asm.addConvLines(data.sessionId, data.channel, data.line);
  }

  _applyV3Resp(channel, data) {
    this._v3Assembler(channel).addRespLines(data.sessionId, data.lines ?? data.line);
  }

  _applyV3Delta(channel, row) {
    const vm = channel.vm;
    this._ingestV2Rows(channel, [row], { reset: false });
    // Correction re-sends replace the ROW (typeTag/cacheLoss); only new
    // seqs or the placeholder→completed transition rebuild an entry.
    const k = `${row.sessionId}\x00${row.seq}\x00${row.inProgress ? 1 : 0}`;
    if (vm.v3SeenLive?.has(k)) return;
    // Build BEFORE marking seen: if buildEntry throws on a torn row, the
    // server may re-send the correction — marking the seq seen first would
    // swallow that row for the rest of the session, permanently.
    let entry;
    try {
      entry = this._v3Assembler(channel).buildEntry(row);
    } catch (e) {
      reportSwallowed('v3.apply-delta', e, { seq: row.seq, sessionId: row.sessionId });
      return;
    }
    (vm.v3SeenLive ??= new Set()).add(k);
    this._deliverChannelEntry(channel, entry);
  }

  /** Drain frames buffered while the cold assembly owned the assembler. Each
   *  frame is re-dispatched to ITS OWN channel (a mid-assembly view switch can
   *  leave foreign-channel frames in the shared buffer). */
  _v3DrainPendingLive() {
    const pending = this._v3PendingLive || [];
    this._v3PendingLive = [];
    for (const p of pending) {
      try {
        const ch = p.channel;
        if (!ch || this._channels.get(ch.key) !== ch) continue; // channel closed — drop
        if (p.kind === 'conv') this._applyV3Conv(ch, p.data);
        else if (p.kind === 'resp') this._applyV3Resp(ch, p.data);
        else if (p.kind === 'delta') this._applyV3Delta(ch, p.data);
      } catch (e) { reportSwallowed('v3.pending-drain', e); }
    }
  }

  /** Live entry injection shared by the rendered channel's legacy `data:`
   *  frames (via _onChannelMessage) and its V3.S5 assembler-built entries.
   *  Gated during the ingest pipeline AND the v3 chunked cold assembly (both
   *  commit via the pipeline, which drains the gate buffer). */
  _ingestLiveEntry(entry) {
    if (this._ingestRunning || this._v3Assembling) {
      this._liveGateBuffer.push(entry);
      return;
    }
    this._pendingEntries.push(entry);
    if (!this._flushRafId) {
      this._flushRafId = requestAnimationFrame(this._flushPendingEntries);
    }
  }

  /** Gate release: buffered-but-unflushed live entries re-enter the normal
   *  flush path in arrival order (single scheduled flush). */
  _drainLiveGate() {
    const buffered = this._liveGateBuffer;
    this._liveGateBuffer = [];
    if (buffered.length > 0) {
      this._pendingEntries.push(...buffered);
      if (!this._flushRafId) {
        this._flushRafId = requestAnimationFrame(this._flushPendingEntries);
      }
    }
  }

  /** Wire v3 (V3.S3a): ingest metadata rows. `reset` replaces the whole list
   *  (cold v2_requests frame — reconnects re-send it, so replace is idempotent);
   *  otherwise upsert by (sessionId, seq) — live deltas send a placeholder row,
   *  its completed upgrade, and possibly a classification correction. */
  _ingestV2Rows(channel, rows, { reset = false, totalCount, hasMore, oldestTs } = {}) {
    const ch = channel || this._channels.getRendered();
    const vm = (ch && ch.vm) || this._localVm;
    const prevRows = Array.isArray(vm.react.v2Rows) ? vm.react.v2Rows : [];
    let next;
    if (reset) {
      next = rows;
    } else {
      next = prevRows.slice();
      const idx = new Map(next.map((r, i) => [`${r.sessionId}\x00${r.seq}`, i]));
      for (const row of rows) {
        const k = `${row.sessionId}\x00${row.seq}`;
        const at = idx.get(k);
        if (at !== undefined) next[at] = row;
        else { idx.set(k, next.length); next.push(row); }
      }
    }
    const meta = reset
      ? { totalCount: totalCount ?? rows.length, hasMore: !!hasMore, oldestTs: oldestTs || '' }
      : { ...vm.react.v2RowsMeta, totalCount: (vm.react.v2RowsMeta.totalCount || 0) + (next.length - prevRows.length) };
    this._commitChannel(ch, { v2Rows: next, v2RowsMeta: meta });
  }

  /** Reconnect ONE channel (heartbeat timeout / explicit). The rendered
   *  channel keeps the legacy semantics (mobile partial save, transient
   *  teardown, state resets); a tap channel just drops its live timers and
   *  resumes incrementally — the single-instance pipeline and this.state are
   *  never touched for it. */
  _reconnectChannel(channel) {
    if (!channel) return;
    const isRendered = this._isRenderedChannel(channel);
    const vm = channel.vm;
    // SSE 连接真死（心跳超时 / 重试上限），清除流式 overlay 避免卡死
    if (vm.react.streamingLatest) this._commitChannel(channel, { streamingLatest: null });
    const plan = this._channelUrlFor(channel.scope, { reconnect: true, channel });
    if (!this._channels.reconnect(channel.key, { url: plan.url })) {
      // Budget spent: the manager notified once and keeps slow-retrying.
      return;
    }
    vm.hasViewCache = !!plan.hasCache;
    if (!isRendered) {
      clearChannelTimers(vm, {
        clearTimeout: (id) => clearTimeout(id),
        cancelAnimationFrame: (id) => cancelAnimationFrame(id),
      });
      return;
    }

    // 必须在部分保存之前废弃在途分帧管线（review P1）：下方部分保存会同步跑
    // _processEntries → 清空 _requestIndexMap 等实例状态，若在途管线未先废弃，
    // 其下一批会基于被污染的状态继续写。
    // 不 drain 是有意的：闸门缓冲条目已由 interceptor 落盘，重连后 server replay
    // 必然重发；且下方 _teardownTransientLiveState 会清空 _pendingEntries，
    // drain 进去也会被立即清掉 —— 泄洪在此既无意义也有合并陈旧基线的风险。
    this._abortColdIngest();

    // 必须在 _teardownTransientLiveState() 之前，否则分段加载缓冲会被清零。
    if (vm.chunkedEntries && vm.chunkedEntries.length > 0 && isMobile) {
      try {
        const partial = reconstructEntries(normalizeV2Entries([...vm.chunkedEntries]));
        if (Array.isArray(partial) && partial.length > 0) {
          this._batchSlim(partial);
          const { mainAgentSessions } = this._processEntries(partial);
          // 保持 fileLoading: true，重连后继续加载
          this._commitChannel(channel, { requests: partial, mainAgentSessions });
          if (this.state.projectName) {
            const meta = getCacheMeta();
            const existingCount = (meta && meta.projectName === this.state.projectName) ? meta.count : 0;
            if (partial.length >= existingCount) {
              saveEntries(this.state.projectName, partial);
            }
          }
        }
      } catch (e) {
        console.warn('Failed to save partial entries on reconnect:', e);
      }
    }

    this._teardownTransientLiveState(channel);
    this._commitChannel(channel, { isStreaming: false, contextBarLocked: false });
    if (!plan.hasCache) this._commitChannel(channel, { fileLoading: true, fileLoadingCount: 0 });
    // The manager's reconnect timer opens the new socket (its gen guard drops
    // late frames from the old one).
  }

  _onChannelHeartbeatTimeout(channel) {
    console.warn('SSE heartbeat timeout, reconnecting...');
    // [ws.mux.diag] gated probe (localStorage.ccv_ws_mux_diag==='1') — lastFrameAgo
    // separates "server silent" from "touch lost" when diagnosing heartbeat loops.
    try {
      if (localStorage.getItem('ccv_ws_mux_diag') === '1') {
        console.log('[ws.mux.diag] heartbeat-timeout', {
          key: channel.key,
          lastFrameAgo: Date.now() - (channel.lastFrameAt || 0),
          readyState: channel.es ? channel.es.readyState : null,
          backend: channel.es ? channel.es._backend || 'es' : null,
          reconnects: channel.vm && channel.vm.reconnectsSinceCommit,
          committed: !!(channel.vm && channel.vm.committed),
        });
      }
    } catch { /* localStorage guarded — benign */ }
    this._reconnectChannel(channel);
  }

  animateLoadingCount(target, onDone, channel = null) {
    if (this._loadingCountTimer) {
      cancelAnimationFrame(this._loadingCountTimer);
      this._loadingCountTimer = null;
    }
    const duration = Math.min(800, Math.max(300, target * 0.5));
    const start = performance.now();
    const step = (now) => {
      const progress = Math.min((now - start) / duration, 1);
      const current = Math.round(progress * target);
      // Channel-scoped so an animation still in flight at a view switch can
      // never write the new view's counter (the final commit is token-gated).
      this._commitChannel(channel, { fileLoadingCount: current });
      if (progress < 1) {
        this._loadingCountTimer = requestAnimationFrame(step);
      } else {
        this._loadingCountTimer = null;
        onDone();
      }
    };
    this._loadingCountTimer = requestAnimationFrame(step);
  }

  // ── 视图激活（_activateScope） ─────────────────────────────
  // 切视图 = 激活一个 scope 对应的 channel：cold（无 channel / 未 commit）
  // 走今天的冷加载流程（遮罩 + ensure + load_end 提交）；warm（channel 已 commit
  // 且连接新鲜）直接整片换 state（无遮罩、无新连接）；warm-stale（连接不新鲜 /
  // journal 溢出）先瞬时上屏再按 ?since 增量续拉。
  //
  // Multi-instance / view-switch P0 fix (2026-10-06): React 18 batches setState, so reading
  // this.state.viewedProject/viewedInstance/attachedSid synchronously right after a setState
  // yields the PREVIOUS view's values — the SSE cold load would then target the wrong
  // project/instance (one step behind). Callers that just changed the view pass the NEW scope
  // explicitly; `_activateScopeOf` falls back to current state for boot/reconnect only.
  _activateScope(scope = {}, { reason = 'activate', overlay = null, overlayUuid = null, forceCold = false } = {}) {
    try {
      const norm = {
        sid: scope.sid || null,
        project: scope.project || null,
        instance: scope.instance || null,
      };
      const key = scopeKeyFor(norm);
      const existing = this._channels.get(key);
      const vm = existing ? existing.vm : null;
      // A full-history (limit=0) toggle must bypass the warm/warm-stale fast
      // paths: warm only re-pushes the committed slice, and warm-stale resumes
      // incrementally via ?since — neither re-runs the cold load that applies
      // the new limit, so the timeline would stay windowed (200/400). Force the
      // cold path so the limit change actually takes effect (reason is logged).
      if (!forceCold) {
        const warm = !!vm && vm.committed && !vm.journalDropped
          && existing.es && existing.es.readyState !== 2 // 2 = CLOSED
          && (Date.now() - (existing.lastFrameAt || 0)) < CHANNEL_HEARTBEAT_MS
          && (vm.reconnectsSinceCommit || 0) === 0;
        if (warm) {
          this._channels.setRendered(key);
          this._warmActivate(existing);
          return;
        }
        if (vm && vm.committed) {
          this._channels.setRendered(key);
          this._warmStaleActivate(existing);
          return;
        }
      }
      this._coldActivate(norm, key, { reason, overlay, overlayUuid });
    } catch (err) {
      reportSwallowed('sse.activate-scope', err, { reason });
    }
  }

  // ── URL 选择（从 initSSE 抽出，逐字节保持原 URL 形状） ─────────
  // Returns { url, hasCache, cacheKey, cached } — the caller applies the
  // cache-hit paint / loading overlay (side effects stay at the call site so
  // this stays a pure URL decision). `reconnect` is the old
  // `_sseReconnectCount > 0` gate for the desktop incremental-resume branch and
  // reads the channel's committed baseline instead of the rendered state.
  _channelUrlFor(scope, { reconnect = false, channel = null } = {}) {
    const _scopeSid = (scope && scope.sid) || null;
    const _scopeProject = (scope && scope.project) || null;
    const _scopeInstance = (scope && scope.instance) || null;
    const wantSid = _scopeSid;
    // Parallel-project view: while viewing another project, cold-load THAT
    // project's current session via /events?project=<name>. Also skips the
    // incremental branches (they're scoped to the bound project's session).
    const wantProject = (!wantSid && _scopeProject) ? _scopeProject : null;
    // Multi-instance: scope the view to the exact instance (cold-load picks THAT instance's
    // latest session, the live feed routes only its entries). Paired with wantProject.
    const wantInstance = (wantProject && _scopeInstance) ? _scopeInstance : null;
    const instQ = wantInstance ? `&instance=${encodeURIComponent(wantInstance)}` : '';
    // Multi-instance cache key: project + instance, NUL-separated (must match
    // _snapshotCurrentView; a bare concatenation could collide when a project name contains
    // the `ccv-` substring).
    const cacheKey = wantInstance ? `${wantProject}\x00${wantInstance}` : wantProject;
    // 尝试使用缓存元数据进行增量加载
    let url = '/events';
    let hasCache = false;
    let cached = null;
    if (wantSid) {
      // True-resume (2026-10-06): scope the ?sid= cold-load to the session's OWN project
      // (a parallel viewed project for a parallel resume), not the bound project — the sid
      // resolves under its own dir (events.js ?sid=&project=). Fall back to bound when the
      // scope carries no project (the legacy / bound resume path).
      const sidProject = _scopeProject || this.state.projectName;
      const projQ = sidProject ? `&project=${encodeURIComponent(sidProject)}` : '';
      // Multi-instance: carry the instance too so the server's view-scope key
      // (events.js _viewScopeKey) matches the producer's project\x00instance
      // bucket — without it the connect-time task/turn_active replay reads an
      // empty project-level bucket for a parallel-instance sid attach.
      const sidInstQ = _scopeInstance ? `&instance=${encodeURIComponent(_scopeInstance)}` : '';
      url = `/events?sid=${encodeURIComponent(wantSid)}${projQ}${sidInstQ}`;
      hasCache = false;
    } else if (wantProject) {
      // Multi-project instant switch-back (2026-10): restore the cached view
      // of this project (if any) and resume INCREMENTALLY from its lastTs —
      // renders instantly with no overlay, then merges the missed delta.
      // Without a cached cursor, fall back to a full cold load.
      const hit = this._viewCache.restore(cacheKey);
      if (hit && hit.lastTs) {
        url = `/events?project=${encodeURIComponent(wantProject)}${instQ}&since=${encodeURIComponent(hit.lastTs)}&cc=${hit.count}`;
        hasCache = true;
        cached = hit;
      } else {
        url = `/events?project=${encodeURIComponent(wantProject)}${instQ}&limit=${isMobile ? 200 : 400}`;
        hasCache = false;
      }
    } else if (isMobile) {
      const meta = getCacheMeta();
      if (meta && meta.lastTs && meta.count > 0) {
        url = `/events?since=${encodeURIComponent(meta.lastTs)}&cc=${meta.count}&project=${encodeURIComponent(meta.projectName || '')}`;
        hasCache = true;
      }
    }
    // 桌面端重连：用最后接收到的时间戳做增量加载，避免全量重载放大卡顿
    if (!wantSid && !wantProject && !hasCache && !isMobile && reconnect) {
      const reqs = (channel && channel.vm.react.requests) || this.state.requests || [];
      let lastTs = null;
      for (let i = reqs.length - 1; i >= 0; i--) {
        if (reqs[i]?.timestamp) { lastTs = reqs[i].timestamp; break; }
      }
      if (lastTs && this.state.projectName) {
        url = `/events?since=${encodeURIComponent(lastTs)}&cc=${reqs.length}&project=${encodeURIComponent(this.state.projectName)}`;
        hasCache = true;
      }
    }
    // Agent-Loop full-history load: while the analysis modal is open, load ALL
    // entries (limit=0 = server "all") instead of the windowed limit, so the
    // timeline spans the whole session. Only the default no-cache, non-scoped
    // path — a sid/project/instance-scoped view keeps its own scope semantics
    // (those branches above already set their own URL and must not be overwritten
    // by this fallback). The windowed default (mobile 200 / desktop 400) caps the
    // cold-load payload: an unbounded full reload of a very large session can
    // freeze or crash the tab on Windows Chrome, so we only stream the recent
    // window unless the Agent-Loop modal explicitly asks for everything.
    if (!hasCache && !wantSid && !wantProject) {
      url = this.state.agentLoopFullLoad ? '/events?limit=0' : `/events?limit=${isMobile ? 200 : 400}`;
    }
    return { url, hasCache, cacheKey: wantProject ? cacheKey : null, cached };
  }

  _coldActivate(norm, key, { reason = 'activate', overlay = null, overlayUuid = null } = {}) {
    // Mark the incoming channel as the render target BEFORE ensure's over-cap
    // eviction pass (the demoted previous rendered channel is the victim).
    const showOverlay = overlay === null ? (reason !== 'boot' && reason !== 'rebound') : !!overlay;
    if (showOverlay) {
      // Mark the switch in flight so the chat/terminal panels get a translucent
      // overlay until the cold load completes (load_end). A 30s backstop
      // prevents a lost SSE event from leaving the overlay up forever.
      const uuid = overlayUuid || norm.sid || norm.project || (this.state.projectName || 'bound');
      this.setState({ resumeSwitch: { uuid } });
      if (this._resumeSwitchTimer) clearTimeout(this._resumeSwitchTimer);
      this._resumeSwitchTimer = setTimeout(() => {
        this._resumeSwitchTimer = null;
        if (this._unmounted) return;
        this.setState({ resumeSwitch: null });
        try { message.warning(t('ui.resume.switchTimeout')); } catch {}
      }, RESUME_SWITCH_BACKSTOP_MS);
    }
    const hadRenderedChannel = !!this._channels.getRendered();
    const plan = this._channelUrlFor(norm, { reconnect: false });
    // Pass the full scope so a `sid:` channel keeps its project/instance (the
    // key alone can't reverse them) — every scope read downstream then sees the
    // parallel-viewed project, not the bound one.
    const ch = this._channels.ensure(key, { url: plan.url, cold: true, rendered: true, scope: norm });
    this._channels.setRendered(key);
    const vm = ch.vm;
    // Pre-channel baseline: on the very first activation the visible slice may
    // already carry content — the mobile IndexedDB restore paints before the
    // (idle-scheduled) SSE boots. Seed the virgin channel with it so the
    // `?since` delta merges on top of that baseline like the pre-channel code
    // (which read the same this.state).
    if (!hadRenderedChannel && vm.react.requests.length === 0 && this._localVm.react.requests.length > 0) {
      Object.assign(vm.react, this._localVm.react);
    }
    // Remembered for the load_start empty-view handler: an `empty:true` frame
    // invalidates THIS scope's snapshot (the session it restored was deleted).
    vm.cacheKey = plan.cacheKey;
    vm.hasViewCache = !!plan.cached;
    this._resetForViewSwitch(ch);
    if (plan.cached) {
      // Instant paint: put the cached view back on screen NOW (no overlay);
      // the incremental delta merges on top at load_end.
      const cached = plan.cached;
      this._commitChannel(ch, {
        requests: cached.requests,
        thinkingRequests: cached.thinkingRequests,
        v2Rows: cached.v2Rows,
        v2RowsMeta: cached.v2RowsMeta,
        mainAgentSessions: cached.mainAgentSessions,
        pinnedStableId: cached.pinnedStableId,
        selectedIndex: cached.selectedIndex,
      });
      // Deep-link pre-write: the cache hit already carries the whole committed slice, so the
      // URL can anchor NOW (before the delta's load_end / a pin advance). Read the committed
      // `cached` slice directly (this.state has not flushed under React 18 batching).
      this._anchorDeepLinkForChannel(ch, cached.mainAgentSessions, null, norm.sid || null);
      // A cache hit means the view is already complete — clear the switch
      // overlay immediately instead of waiting for the delta's load_end.
      if (this.state.resumeSwitch) this._clearResumeSwitch();
    }
    // 只有在无缓存时才显示 loading 遮罩
    if (!plan.hasCache) this._commitChannel(ch, { fileLoading: true, fileLoadingCount: 0, fileLoadingBytes: null });
    // Boot first-activation (no previously rendered channel, reason 'boot'):
    // preserve the SDK tracker so the browser-refresh restore that landed via
    // the WS replay isn't wiped. Genuine view switches (reason 'activate',
    // warm paths, or a switch to a different rendered channel) still reset.
    this._syncTaskStoreForChannel(ch, { preserveSdkTracker: reason === 'boot' && !hadRenderedChannel });
  }

  /** Warm switch: the channel is committed, fresh and connected — swap its
   *  whole slice in (no overlay, no new EventSource) and replay the live
   *  entries it journaled while in the background through the incremental
   *  ingest pipeline. */
  _warmActivate(ch) {
    const vm = ch.vm;
    this._resetPipelineScratch();
    // A warm switch supersedes any cold load still in flight (its load_end is dropped at the
    // tap-channel branch, so resumeSwitch would otherwise stick for the 30s backstop). Clear it
    // here so the overlay unsticks AND a live new-session boundary on this view can re-anchor
    // (the _maintainDeepLinkHash fallback skips while resumeSwitch is set).
    if (this.state.resumeSwitch) this._clearResumeSwitch();
    this.setState(vm.react);
    // Deep-link pre-write (decoupled from the pin): the target channel's committed slice is
    // already whole — anchor the URL synchronously now instead of waiting for a cold restore
    // or a pin advance. setRendered() ran before this (in _activateScope), so the write lands
    // on the view being switched TO. Read vm.react (not this.state): React 18 batching has
    // not flushed, but vm.react already carries the committed sessions.
    this._anchorDeepLinkForChannel(ch, vm.react.mainAgentSessions);
    this._rebuildRequestIndex(vm.react.requests);
    this._seedV2ColdSeed(vm.react.requests);
    this._syncTaskStoreForChannel(ch);
    const journal = vm.journal;
    vm.journal = [];
    if (journal.length > 0) {
      // The journal is consumed here: until the merge commits it, the vm.react
      // tail is no longer complete — a switch that aborts the drain must leave
      // the channel cold / ?since-resumable (committed flips true at commit).
      vm.committed = false;
      const unlockContextBar = this._contextBarUnlocks(vm.react, journal);
      const merged = this._mergeIncrementalEntries(vm.react.requests, journal);
      // async 不 await：live 条目在管线在途期间入闸门缓冲（_runSseColdIngest）。
      this._runSseColdIngest(merged, { isIncremental: true, unlockContextBar, channel: ch })
        .catch((err) => reportSwallowed('sse.cold-ingest-outer', err));
    }
  }

  /** Warm-stale: committed but the connection is not fresh (dead socket /
   *  reconnected / stale heartbeat) or the journal overflowed. Paint the
   *  committed slice instantly, then resume incrementally from the committed
   *  cursor (entries the journal could not cover replay via ?since). */
  _warmStaleActivate(ch) {
    const vm = ch.vm;
    this._resetPipelineScratch();
    // Same stuck-overlay fix as _warmActivate: a warm-stale switch supersedes any cold load in
    // flight whose load_end would otherwise leave resumeSwitch stuck for the 30s backstop.
    if (this.state.resumeSwitch) this._clearResumeSwitch();
    this.setState(vm.react);
    // Deep-link pre-write: the committed slice is already whole — anchor the URL synchronously
    // now (setRendered ran before this in _activateScope). The later ?since incremental resume
    // only appends newer entries; it does not change which session this slice anchors to.
    this._anchorDeepLinkForChannel(ch, vm.react.mainAgentSessions);
    this._rebuildRequestIndex(vm.react.requests);
    this._seedV2ColdSeed(vm.react.requests);
    this._syncTaskStoreForChannel(ch);
    // The ?since resume re-fetches whatever the (possibly dropped) journal
    // held, so it is never drained here. Until that resume commits, the tail
    // after lastCommittedTs is not covered by the vm — keep the channel off
    // the warm gate (an aborted resume then forces a cold load, never a gap).
    vm.committed = false;
    vm.journal = [];
    const { url, incremental } = this._warmStaleUrl(ch);
    vm.hasViewCache = incremental;
    if (!this._channels.reconnect(ch.key, { url })) {
      // Reconnect budget exhausted — force a fresh connection at the same URL
      // (the manager's reconnect is budget-limited; a view switch must not
      // leave the rendered channel dead). This is a COLD path: the server may
      // replay a fresh window, so reset the v3 baseline rather than merging new
      // rows onto a possibly-dead committed vm (stale baseline + replay = wrong
      // merge). The vm is already off the warm gate (committed=false above).
      this._v3ResetClientState(ch);
      this._channels.ensure(ch.key, { url, cold: true, rendered: true });
    }
    if (!incremental) {
      this._commitChannel(ch, { fileLoading: true, fileLoadingCount: 0, fileLoadingBytes: null });
    }
  }

  /** Incremental resume URL for a committed-but-stale channel. Project scopes
   *  use the view-cache shape (?project&since&cc); the bound scope uses the
   *  desktop-reconnect shape (?since&cc&project). Falls back to the generic
   *  URL builder when no cursor exists (or for sid scopes, which have no
   *  incremental form). */
  _warmStaleUrl(ch) {
    const vm = ch.vm;
    const proj = ch.scope.project || this.state.projectName;
    if (!isMobile && !ch.scope.sid && proj && vm.lastCommittedTs && vm.lastCommittedCount > 0) {
      const instQ = ch.scope.instance ? `&instance=${encodeURIComponent(ch.scope.instance)}` : '';
      const since = `since=${encodeURIComponent(vm.lastCommittedTs)}&cc=${vm.lastCommittedCount}`;
      return ch.scope.project
        ? { url: `/events?project=${encodeURIComponent(proj)}${instQ}&${since}`, incremental: true }
        : { url: `/events?${since}&project=${encodeURIComponent(proj)}`, incremental: true };
    }
    const plan = this._channelUrlFor(ch.scope, { reconnect: true, channel: ch });
    return { url: plan.url, incremental: plan.hasCache };
  }

  /** The single-instance pipeline scratch reset (rendered-view ingest +
   *  live-batch state). Channel-scoped state is left alone on purpose. */
  _resetPipelineScratch() {
    this._abortColdIngest();
    this._v3ColdRows = null;
    this._v3PendingLive = [];
    this._v2SseReconstructor = null;
    this._v2ColdSeed = null;
    this._pendingEntries = [];
    if (this._flushRafId) { cancelAnimationFrame(this._flushRafId); this._flushRafId = null; }
  }

  /** Incremental-merge unlock signal (shared by load_end and the warm drain):
   *  at least one mainAgent entry with real body.messages means the session
   *  actually advanced — the optimistic /clear lock can release. */
  _contextBarUnlocks(viewState, delta) {
    if (!viewState || !viewState.contextBarLocked) return false;
    return (delta || []).some((e) => {
      if (!e || !e.mainAgent) return false;
      const msgs = e.body?.messages;
      return Array.isArray(msgs) && msgs.length > 0;
    });
  }

  /** eKey dedup merge (delta wins over the base, new keys append in order) —
   *  the load_end incremental merge and the warm journal drain share it. */
  _mergeIncrementalEntries(base, delta) {
    const map = new Map();
    (base || []).forEach((e, i) => {
      const k = (e && e.timestamp && e.url) ? `${e.timestamp}|${e.url}` : `__nokey_c${i}`;
      map.set(k, e);
    });
    (delta || []).forEach((e, i) => {
      const k = (e && e.timestamp && e.url) ? `${e.timestamp}|${e.url}` : `__nokey_d${i}`;
      map.set(k, e);
    });
    return Array.from(map.values());
  }

  /** Evicted channel (LRU over cap): cancel its timers and keep a view-cache
   *  snapshot so a later return still hits the incremental resume path. The
   *  snapshot pre-merges the journal into requests so its `since` cursor sits
   *  on the same baseline the restored requests end at (v3 rows may run ahead
   *  of requests while a tap journals). */
  _onChannelEvict(ch) {
    try {
      clearChannelTimers(ch.vm, {
        clearTimeout: (id) => clearTimeout(id),
        cancelAnimationFrame: (id) => cancelAnimationFrame(id),
      });
      const key = cacheKeyForScope(ch.scope);
      if (key) {
        const requests = (ch.vm.journal && ch.vm.journal.length > 0)
          ? this._mergeIncrementalEntries(ch.vm.react.requests, ch.vm.journal)
          : ch.vm.react.requests;
        this._viewCache.snapshot(key, { ...ch.vm.react, requests });
      }
    } catch (err) {
      reportSwallowed('sse.channel-evict', err, { key: ch && ch.key });
    }
  }

  /** Task checklist follows the rendered scope: republish the channel's last
   *  known snapshot (its own connect-time replay will refresh it), or clear
   *  when it has none — the departing project's checklist must not linger.
   * `preserveSdkTracker` (boot only): skip the SDK tracker reset so a
   * browser-refresh restore that already landed via the WS replay is not
   * wiped by the deferred boot activation (review: double-refresh). */
  _syncTaskStoreForChannel(ch, { preserveSdkTracker = false } = {}) {
    try {
      // SDK mode: the hook-driven SSE snapshot is always empty, so replaying /
      // clearing it here would wipe the checklist the sdkTaskTracker maintains.
      // But the tracker only re-seeds on the NEXT frame for the new owner, so
      // switching to a workspace with no task activity would leave the previous
      // workspace's checklist on screen indefinitely — reset it on activation
      // (review P2-1). The new owner's first frame re-seeds via the owner branch.
      // Boot first-activation is NOT a view switch: the WS replay (restore +
      // authoritative snapshot) already ran, so resetting here would blank the
      // panel and let the next live frame delete the persisted checkpoint.
      if (this.state.sdkMode) { if (!preserveSdkTracker) resetSdkTaskTrackerForView(); return; }
      // Boot-hydration guard (browser refresh): sdkMode starts false and only
      // flips when /api/cli-mode resolves, so this boot activation can run while
      // the WS replay has already seeded the SDK tracker. The hook path would
      // then clearTaskStore() and blank the just-restored panel — and the tracker
      // would never republish (no new live frame when the stream is quiet). When
      // the tracker holds SDK state, leave the store to it instead.
      if (sdkTaskTrackerHasState()) return;
      const snap = ch && ch.vm && ch.vm.taskSnapshot;
      if (snap) publishTaskUpdate(snap);
      else clearTaskStore();
    } catch (err) { reportSwallowed('task.scope-sync', err); }
  }

  /** workspace_started(rebound): every channel whose server-side scope domain
   *  died with the old bound project is closed outright — the bound channel
   *  always (its ?project stamp is the dead name) plus any channel scoped to
   *  the departed project. */
  _closeReboundChannels(reboundFrom) {
    const renderedKey = (this._channels.getRendered() || {}).key;
    for (const key of this._channels.keys()) {
      if (key === renderedKey) continue; // never close the channel the user is looking at (freeze + dead re-click)
      const scope = scopeOfKey(key);
      if (key === BOUND_CHANNEL_KEY || (reboundFrom && scope.project === reboundFrom)) {
        this._channels.close(key);
      }
    }
  }

  /**
   * Does a NON-rebound workspace_started touch the view this channel renders?
   * (Crosstalk fix, 2026-12.) The bound view follows the server's rebind, and a
   * project-level view of the LAUNCHED project gets refilled by the
   * scope-filtered reload — both are "affected". Explicitly scoped views keep
   * their own baselines: an attached session (sid), a specific instance, or a
   * foreign project must never be reset by another tab's launch.
   */
  _launchAffectsRenderedView(channel, projectName) {
    const scope = (channel && channel.scope) || {};
    if (scope.sid || this.state.attachedSid) return false;   // attached session: pinned transcript
    if (scope.instance) return false;                        // instance view: owned by its own cold load
    if (scope.project) return !projectName || scope.project === projectName;
    return true;                                             // bound channel: follows the rebind
  }

  // ── channel 绑定 / 帧分发 ────────────────────────────────
  /** Register every named SSE listener on a (re)connected socket, wrapped with
   *  the per-channel stale() guard (a superseded socket's late frames are
   *  dropped) and the heartbeat touch. */
  _bindChannelEvents(channel, es, stale) {
    for (const name of Object.keys(CHANNEL_FRAME_HANDLERS)) {
      es.addEventListener(name, (event) => {
        if (stale()) return;
        this._touchChannel(channel);
        this._onChannelFrame(channel, name, event);
      });
    }
  }

  /** Frame dispatch: `message` (data:) → live entry pipeline/journal; named
   *  frames → the matching `_on<Name>(channel, event)` handler. */
  _onChannelFrame(channel, name, event) {
    if (name === 'message') return this._onChannelMessage(channel, event);
    const fn = this[CHANNEL_FRAME_HANDLERS[name]];
    if (typeof fn === 'function') fn.call(this, channel, event);
  }

  _onChannelOpen(channel) {
    // 每次连上都补一次 pin GET 同步：浏览器原生 EventSource 自愈重连复用同一 EventSource，
    // 不经过重连预算路径，故不能只在显式重连时同步，否则原生重连期间他端改的 pin 会一直 stale
    // 到下次 session_pin 或切项目。GET 幂等，_applyingRemotePin 防回写。pin 是 bound 作用域的
    // 状态 —— 只有 bound channel 的连线需要同步。
    if (channel.key === BOUND_CHANNEL_KEY) {
      this._hydratePin();
      // Record the project this bound connection's server-side stamp carries
      // (the server's _ccvViewProject is frozen at /events connect). The
      // workspace_started launch branch gates the cold re-scope on THIS, not on
      // state.projectName — handleWorkspaceLaunch's POST response may update
      // projectName BEFORE the frame lands, which would otherwise mask the
      // staleness and leave the tab blank (launcher response-first race).
      channel.vm.stampProject = this.state.projectName || '';
    }
    // Connected == healthy: clear the reconnect counter on EVERY successful
    // open (native EventSource auto-reconnect fires onopen too, not just the
    // manager's budget path). The old `_onLoadEnd` clear at :2586 only runs for
    // the RENDERED channel — a tap channel's load_end returns early at :2577,
    // so a heartbeat-watchdog reconnect (manager `reconnect()`) would leave its
    // `reconnectsSinceCommit` stuck > 0 and every later warm switch would
    // degrade to a warm-stale cold rebuild instead of an instant swap. Same for
    // `journalDropped`, which is otherwise only reset at a rendered load_start.
    channel.vm.reconnectsSinceCommit = 0;
    channel.vm.journalDropped = false;
  }

  /** `data:` (live entry) frames: the rendered channel feeds the live ingest
   *  pipeline; a tap channel journals the entry for the warm switch. */
  _onChannelMessage(channel, event) {
    try {
      const entry = JSON.parse(event.data);
      this._deliverChannelEntry(channel, entry);
    } catch (error) {
      reportSwallowed('sse.message', error, { dataLen: event.data?.length });
    }
  }

  // Live streaming overlay: 直接更新 streamingLatest state（不走 reconstructor / dedup）
  // rAF coalesce + startTransition：每个 SSE chunk 只在下一帧合并成一次 setState，
  // 并标记为低优先级渲染，避免阻塞用户输入。最终 chunk 经 entry path 交付而非
  // stream-progress，所以丢掉 trailing stream-progress 是安全的。
  _onStreamProgress(channel, event) {
    try {
      const data = JSON.parse(event.data);
      const vm = channel.vm;
      // B2 view-attach: while attached to a sid, drop the live
      // typewriter for any OTHER session — the primary session keeps streaming
      // and its overlay must not bleed over the attached view. Frames without a
      // sessionId (older server) fall through to today's behavior.
      // (Attach only ever scopes the rendered view; taps are read unfiltered.)
      if (this._isRenderedChannel(channel) && this.state.attachedSid && data.sessionId
          && data.sessionId.toLowerCase() !== this.state.attachedSid) return;
      // Multi-project (2026-10): drop the live typewriter for any project OTHER
      // than the one THIS CHANNEL is scoped to (a tap compares against its own
      // project — inverting the old rendered-only read, which made a
      // background channel's guard test the wrong view).
      const _viewing = channel.scope.project || this.state.projectName || '';
      if (data.project && _viewing && data.project !== _viewing) return;
      // 防 stale：若 requests 中已有同 timestamp 的完成条目，说明最终 entry 已到达，
      // 此 chunk 是乱序/延迟到达的旧包，直接丢弃以免复活已清除的 overlay
      const existingFinal = vm.react.requests.find(r =>
        r && r.timestamp === data.timestamp && !r.inProgress
      );
      if (existingFinal) return;
      // streamingLatest 生命周期只由两种信号终结（不再用短 timeout 兜底）：
      // 1) 正常：最终 entry 到达时 _flushPendingEntries 原子清除
      // 2) 异常：SSE 连接真死 (_reconnectChannel)
      // 避免长 thinking / 网络抖动 / 切 tab 等场景误杀 overlay。
      vm.pendingStreamingLatest = {
        timestamp: data.timestamp,
        url: data.url,
        content: data.content || [],
        model: data.model,
        updatedAt: Date.now(),
      };
      if (vm.streamingRaf) return;
      vm.streamingRaf = requestAnimationFrame(() => {
        vm.streamingRaf = null;
        const pending = vm.pendingStreamingLatest;
        vm.pendingStreamingLatest = null;
        if (!pending) return;
        React.startTransition(() => {
          this._commitChannel(channel, { streamingLatest: pending });
        });
      });
    } catch (e) { reportSwallowed('sse.stream-progress', e); }
  }

  // update_completed 事件已废弃：自 1.6.203 起后台 detached npm install 负责升级，
  // 当前进程内存里仍是旧版本，广播"已升级完成"会误导用户。保留 update_major_available
  // 作为"有新版可用"的统一信号（包含跨大版本提示 + 本版本忙时跳过两种场景）。
  // 1.7.0 P2：存在未迁移 v1 日志 → 弹迁移引导。是否展示由客户端决定：
  // 「不再提醒」偏好挡常规提示；continued=true（-c 续接旧对话）无视 dismissed
  // 再提醒——前半段对话在旧格式里，不迁移就看不到。
  // One-shot per page load (review P1)：/events 每次【重连】（心跳超时、网络
  // 抖动）都会重推本帧，且 continued 分支绕过 dismissed —— 不设一次性守卫
  // 会反复弹窗，甚至在用户已行动后再弹。工作区切换的广播携带新项目语境，
  // 由 workspace_started 重置守卫。
  _onMigratePrompt(channel, event) {
    if (!this._isRenderedChannel(channel)) return; // global frame — rendered view only
    try {
      const data = JSON.parse(event.data);
      if (this._migratePromptShown) return; // already shown/acted this page
      (this.context._prefsReady || Promise.resolve({})).then((initialPrefs) => {
        if (this._migratePromptShown) return; // raced a second frame
        const prefs = this.context?.preferences || initialPrefs;
        if (prefs?.wireV2MigratePromptDismissed && !data.continued) return;
        this._migratePromptShown = true;
        this.setState({ migratePromptVisible: true, migratePromptData: data });
      });
    } catch (e) { reportSwallowed('sse.migrate_prompt', e); }
  }
  _onUpdateProgress(channel, event) {
    if (!this._isRenderedChannel(channel)) return;
    try {
      const data = JSON.parse(event.data);
      this._applyUpdateJob?.(data);
    } catch (e) { reportSwallowed('sse.update_progress', e); }
  }
  _onUpdateMajorAvailable(channel, event) {
    if (!this._isRenderedChannel(channel)) return; // global frame — rendered view only
    try {
      const data = JSON.parse(event.data);
      this.setState({ updateInfo: { type: 'major', version: data.version } });
    } catch (e) { reportSwallowed('sse.update_major_available', e); }
  }

  // L2 裸续接:有会话经「绕过 ccv 的 claude -c」续接(注入丢失、前缀缓存重写)。
  // 不弹窗(用户反馈:静默即可),只留控制台诊断日志。
  _onResumeBypassed(channel, event) {
    if (!this._isRenderedChannel(channel)) return; // global frame — rendered view only
    try {
      const data = JSON.parse(event.data);
      console.warn('[CC Viewer] a session was continued via a `claude -c` that bypassed ccv — system-prompt injection lost, prefix cache will be fully rewritten once. uuid:', data?.uuid);
    } catch (e) { reportSwallowed('sse.resume_bypassed', e); }
  }

  _onLoadStart(channel, event) {
    try {
      const data = JSON.parse(event.data);
      const vm = channel.vm;
      // Identity guard FIRST (crosstalk fix): a launch broadcast for another
      // project/instance must not touch this channel at all — not even the shard
      // cursor, which used to be written before the rendered check (tap channels
      // included). `loadForeign` latches the drop for the identity-less chunks.
      if (!this._loadFrameBelongs(channel, data)) { vm.loadForeign = true; return; }
      vm.loadForeign = false;
      // Sharding (2026-11): every load_start may carry a `shard` block — the
      // hasMore cursor for "load earlier history". The ACTIVE-shard cold load
      // reports shards only when frozen `.part<N>` dirs exist. Track it on the
      // vm so the button stays available without a reload. (Shard-PREPEND loads
      // never travel this channel path — they run on the dedicated EventSource
      // opened by _loadEarlierShard, so no prepend special-casing is needed here.)
      if (data.shard && typeof data.shard === 'object') {
        vm.shards = {
          hasMore: !!data.shard.hasMore,
          oldestSeq: (typeof data.shard.oldestSeq === 'number' && data.shard.oldestSeq > 0) ? data.shard.oldestSeq : null,
          partIndex: data.shard.partIndex || 0,
          // The server stamps the session UUID so the follow-latest (bound) view
          // — which has no ?sid in scope — can still address the shardBefore read.
          sid: (typeof data.shard.sid === 'string' && data.shard.sid) ? data.shard.sid : (vm.shards && vm.shards.sid) || null,
        };
      } else {
        // A fresh non-shard baseline on an unsharded session clears the cursor
        // (a reload after the last shard was deleted must not keep a stale
        // "load earlier" button).
        vm.shards = { hasMore: false, oldestSeq: null, partIndex: 0 };
      }
      if (!this._isRenderedChannel(channel)) {
        // Tap channel: load frames never render here. An empty window marks the
        // scope stale (next activate goes cold); everything else is dropped —
        // a reconnected tap is marked stale (reconnectsSinceCommit) and the
        // next switch re-fetches the gap via ?since.
        if (data.empty) {
          this._viewCache.invalidate(cacheKeyForScope(channel.scope) || '');
          vm.committed = false;
        }
        return;
      }
      // A new baseline is being built: until this load COMMITS (see
      // _commitColdIngest) the vm must not pass the warm gate — a switch that
      // aborts the in-flight pipeline would otherwise leave a slice that is
      // missing this load's whole window. (Shard prepends are exempt by
      // construction: they never arrive here — they run on their own
      // EventSource and leave the committed baseline warm throughout.)
      vm.committed = false;
      vm.chunkedEntries = [];
      vm.chunkedTotal = data.total || 0;
      vm.isIncremental = !!data.incremental;
      // Empty-view flag (2026-10-10): the viewed instance has NO session dir
      // (new workspace, or its session was pruned while the PTY stayed alive).
      // This connection may be an incremental `?since&cc=` resume that just
      // restored a view-cache snapshot of the now-DELETED conversation — an
      // empty delta would otherwise merge onto that stale baseline and keep
      // rendering it. Invalidate the snapshot and clear the restored content;
      // load_end then commits an empty view and the per-project live feed
      // streams the instance's first turn in place once written.
      if (data.empty) {
        this._viewCache.invalidate(vm.cacheKey || '');
        vm.cacheKey = null;
        vm.hasViewCache = false;
        this._commitChannel(channel, {
          requests: [], mainAgentSessions: [], v2Rows: [],
          v2RowsMeta: { totalCount: 0, hasMore: false, oldestTs: '' }, selectedIndex: null,
        });
      }
      // Wire v3: the server pre-computes the exact frame byte total —
      // progress is received/total bytes instead of the legacy count-up.
      vm.v3BytesTotal = data.v3Bytes || 0;
      vm.v3RecvBytes = 0;
      // 增量模式下已有缓存数据在显示，不需要 loading 遮罩
      if (!vm.isIncremental) {
        this._commitChannel(channel, { fileLoading: true, fileLoadingCount: 0, fileLoadingBytes: vm.v3BytesTotal > 0 ? { recv: 0, total: vm.v3BytesTotal } : null });
      }
    } catch (e) { reportSwallowed('sse.load_start', e); }
  }

  _onLoadChunk(channel, event) {
    if (channel.vm && channel.vm.loadForeign) return; // chunks of a foreign load (untagged): latched by _onLoadStart
    if (!this._isRenderedChannel(channel)) return; // tap: see _onLoadStart
    try {
      const chunk = JSON.parse(event.data);
      const vm = channel.vm;
      if (Array.isArray(chunk)) {
        // Sharding (2026-11): a shard-prepend load buffers into its own slot —
        // mixing into chunkedEntries would corrupt the baseline cold load that
        // may be in flight (or leave stale chunks for the next baseline).
        if (vm.shardLoading) {
          if (!Array.isArray(vm.shardPrependEntries)) vm.shardPrependEntries = [];
          vm.shardPrependEntries.push(...chunk);
          return;
        }
        if (!Array.isArray(vm.chunkedEntries)) vm.chunkedEntries = [];
        vm.chunkedEntries.push(...chunk);
        // 增量模式下静默累积；非增量模式用 rAF 节流，每帧最多更新一次计数
        if (!vm.isIncremental && !this._loadingCountRafId) {
          this._loadingCountRafId = requestAnimationFrame(() => {
            this._loadingCountRafId = null;
            this._commitChannel(channel, { fileLoadingCount: (vm.chunkedEntries || []).length });
          });
        }
      }
    } catch (e) { reportSwallowed('sse.load_chunk', e, { dataLen: event.data?.length }); }
  }

  // The requested ?sid session no longer exists on disk (/clear-pruned or
  // quota-cleaned), OR the requested ?instance PTY died before its first write
  // (reason 'instance-no-session'). A LIVE instance with no session yet never
  // reaches this frame — the server serves an empty view and keeps the per-project
  // live feed attached (events.js liveness-aware guard). Either way the requested
  // view can never produce content: toast + auto-detach back to follow-latest.
  // On a BACKGROUND channel the frame only invalidates that scope (its next
  // activate goes cold) — toast/detach are rendered-view actions.
  _onSidNotFound(channel, event) {
    channel.vm.committed = false;
    if (!this._isRenderedChannel(channel)) return;
    let reason = null;
    try { reason = JSON.parse(event.data)?.reason || null; }
    catch (e) { reportSwallowed('sse.sid-not-found', e, { dataLen: event.data?.length }); }
    try { message.warning(t(reason === 'instance-no-session' ? 'ui.resume.noSession' : 'ui.resume.switchTimeout')); } catch {}
    this.handleDetachView();
  }
  _onLoadEnd(channel, event) {
    const vm = channel.vm;
    // Foreign load latched by _onLoadStart: drop it wholesale (a tap clears the
    // buffered chunks exactly like its own dropped loads), then unlatch.
    if (vm.loadForeign) {
      vm.loadForeign = false;
      if (!this._isRenderedChannel(channel)) { vm.chunkedEntries = []; vm.chunkedTotal = 0; }
      return;
    }
    // The launch reload tags load_end with `project`; re-check identity (the
    // start may have predated this client build's latch, e.g. a lost load_start).
    // Legacy/per-connection `data: {}` carries no identity and is accepted; a
    // malformed payload is treated as identity-less (every server emitter sends
    // valid JSON, but an SSE parse failure must not wedge the load).
    let endData = null;
    try { endData = JSON.parse(event.data || '{}'); }
    catch (e) { reportSwallowed('sse.load_end.parse', e); }
    if (!this._loadFrameBelongs(channel, endData)) return;
    if (!this._isRenderedChannel(channel)) {
      // Tap channel: its own load never commits (see _onLoadStart) — drop the
      // buffered chunks; a ?since resume at the next switch covers the window.
      vm.chunkedEntries = [];
      vm.chunkedTotal = 0;
      return;
    }
    // The reconnect counter is cleared with the whole load; the committed flag
    // flips at the pipeline's commit (_commitColdIngest), not here.
    vm.reconnectsSinceCommit = 0;
    // A view switch's cold load completed: clear the switch overlay.
    if (this.state.resumeSwitch) this._clearResumeSwitch();
    // Multi-PTY: the cold load of a viewed project is done — re-anchor the
    // terminal attachment as a backstop (covers server restarts / races where
    // the click-time attach landed before the record existed). Idempotent.
    if (this.state.viewedProject) attachMainPty(this.state.viewedProject, { instanceKey: this.state.viewedInstance || null });
    if (this._loadingCountRafId) { cancelAnimationFrame(this._loadingCountRafId); this._loadingCountRafId = null; }
    // Sharding (2026-11): a shard-prepend load ends here — its chunks were
    // buffered separately (shardPrependEntries, NOT chunkedEntries) and are
    // PREPENDED onto the committed baseline by _runShardPrependIngest. The
    // baseline itself is never rebuilt, so the live gate stays open and the
    // scroll anchor is preserved by the list's own keying.
    if (vm.shardLoading) {
      const shardEntries = Array.isArray(vm.shardPrependEntries) ? vm.shardPrependEntries : [];
      vm.shardPrependEntries = [];
      vm.shardLoading = false;
      this._runShardPrependIngest(shardEntries, channel)
        .catch((err) => reportSwallowed('sse.shard-ingest-outer', err));
      return;
    }
    // Wire v3 (V3.S5): flagged cold loads carry no legacy chunks — build
    // the window's entries from rows + native lines instead. All v3
    // frames precede load_end on the wire, so the assembler is complete.
    // Assembly is CHUNKED with main-thread yields (a synchronous build
    // over the whole window blocks paint — the loading UI would freeze);
    // live entries arriving during the async window are gated into
    // _liveGateBuffer (drained by the pipeline commit, same as during
    // the ingest pipeline itself).
    const finish = () => {
      const delta = Array.isArray(vm.chunkedEntries) ? vm.chunkedEntries : [];
      vm.chunkedEntries = [];
      vm.chunkedTotal = 0;
      const isIncremental = vm.isIncremental;
      vm.isIncremental = false;
      // 解锁信号：增量模式下出现至少一条**带 body.messages 的 mainAgent** 条目，说明
      // mainAgent 真有新一轮请求落盘。仅看 delta.length>0 会被 SSE 重连时 backlog
      // replay 的旧 entry（synthetic、post-stop hook 等）误触发；mainAgent + body.messages
      // 才是"用户实际发了内容"的最强信号。覆盖 TerminalPanel /clear 后用户没走 ChatView
      // 输入框（pty 直接键入 / 外部 hook / Agent 自驱）时血条卡 0% 的场景。
      // 注：解锁不再单独 setState，并入分帧管线末段的原子提交（避免与主提交分帧）。
      const unlockContextBar = isIncremental && this._contextBarUnlocks(vm.react, delta);

      // 增量模式：Map 去重合并（delta 条目覆盖同 key 的缓存条目）。
      // 覆盖所有增量路径：mobile 缓存、多项目视图缓存恢复（vm.hasViewCache）、以及 WS-mux
      // transport 的同 URL 重连（其 delta 是相对原 since/cc 游标的增量，而 vm.react.requests
      // 已是合并基线）。合并本身按 timestamp|url 幂等——只要基线非空就合并，避免「增量 delta
      // 整片替换基线」把视口历史截断为 since 之后的部分（既有缺陷，被 transport 主动重连放大）。
      let rawEntries;
      if (isIncremental && vm.react.requests.length > 0) {
        if (delta.length === 0) {
          // 无新数据，缓存已是最新，跳过重建（基线本就是完整的 → 记为 committed）
          const st = { fileLoading: false, fileLoadingCount: 0, fileLoadingBytes: null };
          if (unlockContextBar) st.contextBarLocked = false;
          vm.committed = true;
          // Deep-link write: this no-delta short-circuit bypasses every other hash entry point
          // (_commitColdIngest carries no mainAgentSessions, and the fallback only fires on a
          // sessions/attach/pin change), so a warm cache boot (mobile IndexedDB restore, or a
          // warm-stale ?since resume) would otherwise keep a stale / empty anchor. The baseline
          // is whole here — anchor at it now. sid reads state (already flushed at load_end).
          this._syncDeepLinkForView({
            sessions: vm.react.mainAgentSessions,
            sid: this.state.attachedSid || (channel.scope && channel.scope.sid) || null,
          });
          this._commitChannel(channel, st);
          vm.hasViewCache = false;
          return;
        }
        // 注意：合并结果含 vm.react.requests 的 live 引用 —— 分帧 slim/process 期间这些对象被
        // 原地变异（intern/_slimmed），让步间隙的 render 会看到中间态。旧同步代码同样原地
        // 变异（只是单任务内完成）；最终原子提交会以干净引用整体覆盖。
        rawEntries = this._mergeIncrementalEntries(vm.react.requests, delta);
      } else {
        rawEntries = delta;
      }

      // 分帧管线：reconstruct → 分帧 slim → 分帧 process → 原子提交。
      // async 不 await（EventSource 回调）；在途期间 live 条目入闸门缓冲（_onChannelMessage）。
      vm.hasViewCache = false;
      this._runSseColdIngest(rawEntries, { isIncremental, unlockContextBar, channel })
        // Last-resort net: semantic gate release lives in the pipeline's own
        // catch; this only guarantees the rejection is never silent.
        .catch((err) => reportSwallowed('sse.cold-ingest-outer', err));
    };

    if (this._wireV3 && this._v3ColdRows && (!vm.chunkedEntries || vm.chunkedEntries.length === 0)) {
      const rows = this._v3ColdRows;
      this._v3ColdRows = null;
      this._v3Assembling = true;
      this._v3AssemblingChannel = channel;
      (async () => {
        const entries = [];
        const asm = this._v3Assembler(channel);
        let assembled = false;
        try {
          for (let i = 0; i < rows.length; i++) {
            try { entries.push(asm.buildEntry(rows[i])); } catch (e) { reportSwallowed('v3.cold-assemble', e); }
            if ((i + 1) % 100 === 0) await yieldToMain();
          }
          assembled = true;
        } catch (err) {
          reportSwallowed('v3.cold-assemble-run', err);
        } finally {
          this._v3Assembling = false;
          this._v3AssemblingChannel = null;
        }
        if (this._channels.getRendered() !== channel) {
          // The view moved on mid-assembly: this window belongs to a channel
          // that no longer renders. A channel-scoped assembler makes the late
          // build harmless, but committing it would corrupt the NEW view — drop
          // it (the channel stays uncommitted → its next activate goes cold)
          // and release whatever live frames the gate buffered, each to its own
          // channel.
          this._drainLiveGate();
          this._v3DrainPendingLive();
          return;
        }
        if (!assembled) {
          // Never commit a half-assembled window (it would truncate the
          // chat): keep the previous baseline, release the gated live
          // frames through the normal live path, unblock the overlay.
          this._abortColdIngest({ drain: true });
          this._v3DrainPendingLive();
          this._commitChannel(channel, { fileLoading: false, fileLoadingCount: 0, fileLoadingBytes: null });
          return;
        }
        vm.chunkedEntries = entries;
        // finish() enters the ingest pipeline synchronously (sets
        // _ingestRunning before any await), so draining the buffered live
        // frames AFTER it routes their entries into the pipeline's gate
        // buffer — no window where a live entry merges against the
        // pre-commit baseline (review P1-1).
        finish();
        this._v3DrainPendingLive();
      })();
      return;
    }
    this._v3ColdRows = null;
    finish();
  }
  _onFullReload(channel, event) {
    if (!this._isRenderedChannel(channel)) {
      // Tap channel: the server is re-sending the whole window — its own view
      // can only be rebuilt by a cold load, so invalidate it outright.
      channel.vm.committed = false;
      return;
    }
    // 服务端要求整体重载 = baseline 重置：废弃在途分帧管线（防其稍后提交陈旧基线），
    // 闸门缓冲泄回 _pendingEntries（dedup 兜底与重载数据的重复）。
    this._abortColdIngest({ drain: true });
    // Baseline reset also drops the v3 client state (review P0-2): stale
    // rows would keep feeding _listSource after the reload's new baseline.
    this._v3ResetClientState(channel);
    this._commitChannel(channel, { v2Rows: [], v2RowsMeta: { totalCount: 0, hasMore: false, oldestTs: '' } });
    // NOTE: the task checklist is NOT cleared here — full_reload is a
    // same-session wire-baseline reset; the hook-fed checklist stays valid
    // and there is no re-push on this path (clearing would blank the HUD
    // until the next task event).
    // animateLoadingCount 回调有数百 ms 窗口：期间若新分帧管线启动（token 再 bump），
    // 本次 full_reload 的延迟 setState 不得覆盖新管线提交 —— 回调内按 token 失配丢弃。
    const reloadToken = this._ingestToken;
    try {
      const parsed = JSON.parse(event.data);
      const entries = Array.isArray(parsed) ? normalizeV2Entries(parsed) : parsed;
      if (Array.isArray(entries)) {
        // full_reload resets the baseline: drop the stale live v2
        // normalizer, then re-seed from the rebuilt entries AFTER
        // _processEntries (whose _initProcessState resets the seed).
        this._v2SseReconstructor = null;
        if (entries.length > 0) this._batchSlim(entries);
        const { mainAgentSessions, filtered } = entries.length > 0 ? this._processEntries(entries) : { mainAgentSessions: [], filtered: [] };
        this._seedV2ColdSeed(entries);
        if (entries.length > 0) {
          this.animateLoadingCount(entries.length, () => {
            if (this._ingestToken !== reloadToken) return; // 已被新管线 supersede
            this._commitChannel(channel, {
              requests: entries,
              selectedIndex: filtered.length > 0 ? filtered.length - 1 : null,
              mainAgentSessions,
              fileLoading: false,
              fileLoadingCount: 0,
              serverCachedContent: null,
            });
            if (isMobile && this.state.projectName) {
              saveEntries(this.state.projectName, entries);
            }
          }, channel);
        } else {
          this._commitChannel(channel, {
            requests: entries,
            selectedIndex: null,
            mainAgentSessions,
            fileLoading: false,
            fileLoadingCount: 0,
            serverCachedContent: null,
          });
          if (isMobile) clearEntries();
        }
      } else {
        this._commitChannel(channel, { fileLoading: false, fileLoadingCount: 0 });
      }
    } catch (e) {
      // A silently failed full reload discards the server's baseline — report, then recover.
      reportSwallowed('sse.full_reload', e);
      this._commitChannel(channel, { fileLoading: false, fileLoadingCount: 0 });
    }
  }
  // 工作区模式事件
  _onWorkspaceStarted(channel, event) {
    if (!this._isRenderedChannel(channel)) return; // global frame — rendered view only
    try {
      const data = JSON.parse(event.data);
      // A close of the BOUND project makes the server re-bind to a survivor
      // and broadcast workspace_started(rebound:true, reboundFrom:<old name>).
      // Only clients still in that project's view domain are affected: their
      // SSE is stamped with the OLD bound name (res._ccvViewProject is frozen
      // at connect time, events.js) and would never receive the survivor's
      // live feed. A tab viewing an UNRELATED project (parallel view or an
      // attached history session of a third project) keeps its view — the
      // server no longer touches its scope — so it must NOT be force-detached
      // / blanked. Snapshot the domain BEFORE any reset below (setState is
      // async; a second reset would see the cleared state and vacuously pass).
      // The dir-only rebind sends NO broadcast at all (name unchanged → every
      // client's stamp still matches), so this only ever runs for a full rebind.
      const isRebound = data.rebound === true;
      // Sibling launch (ANY same-cwd forceNew — SDK "+1" and PTY "New Session"
      // alike): the server tags workspace_started with sibling:true when a fresh
      // sibling was ADDED alongside the live one. A client that did NOT initiate
      // this launch (no pending _recentLaunchPin) must NOT hard-reset — it is
      // still viewing the live sibling's conversation, and a reset would blank
      // it. The launcher's own pin is handled by the _recentLaunchPin branch below.
      if (data.sibling === true && !isRebound && !(this._recentLaunchPin && this._recentLaunchPin.project === (data.projectName || ''))) {
        return; // not the launcher — keep viewing the live sibling untouched
      }
      // Fresh-instance relaunch (forceNew from the file explorer): handleWorkspaceLaunch
      // already pinned the view to the instance it spawned. If this same-name frame
      // lands AFTER that pin (the route writes the broadcast before res.end, but the
      // two connections are not ordered), the reset below would drop
      // viewedProject/viewedInstance and abort the pinned channel. Consume the
      // one-shot marker instead. Frame-first (the common order) needs nothing: the
      // normal reset runs, then the response handler pins.
      const pin = this._recentLaunchPin;
      if (pin && !isRebound && pin.project === (data.projectName || '')
          && (!pin.path || !data.path || data.path === pin.path)
          && (Date.now() - (pin.at || 0)) < 15000) {
        this._recentLaunchPin = null;
        return;
      }
      const reboundAffectsThisTab = reboundAffectsView({
        rebound: data.rebound,
        reboundFrom: data.reboundFrom,
        projectName: this.state.projectName,
        viewedProject: this.state.viewedProject,
      });
      // Snapshot the bound name BEFORE any reset (setState is async): a
      // NON-rebound workspace_started from ANOTHER tab launching a new
      // workspace changes this tab's bound domain from A to B too, but the
      // `else if (isRebound)` branch below only fires on rebound — so a tap
      // channel stamped with the old bound name A would stay warm (committed,
      // fresh socket) and a later warm switch would paint A's dead session and
      // never self-heal (filterClientsByViewProject routes only B's frames to
      // the new stamp, while ping keeps the watchdog alive). Mirror the
      // rebound teardown for that case (same as _onWorkspaceStopped does).
      const prevBoundProject = this.state.projectName || '';
      // A new project context may re-fire the one-shot migrate guide — reset the
      // guard for EVERY tab (unaffected viewers will switch into this project
      // later), independent of the content-reset predicate below.
      this._migratePromptShown = false;
      // Crosstalk fix (2026-12): a NON-rebound launch only resets views whose
      // content the server now owns — the bound view (follows the rebind) and a
      // project-level view of the LAUNCHED project. Explicitly scoped views
      // (a foreign project, a specific instance, an attached session) keep
      // their own baselines: another tab's switch must never blank them.
      const launchAffectsView = this._launchAffectsRenderedView(channel, data.projectName || '');
      const boundView = channel.key === BOUND_CHANNEL_KEY;
      const boundDomainChanged = !!(prevBoundProject && data.projectName && data.projectName !== prevBoundProject);
      const displayName = projectDisplayName(data.path, data.projectName);
      const shouldReset = isRebound ? reboundAffectsThisTab : launchAffectsView;
      if (shouldReset) {
        // 取消旧动画，防止旧 full_reload 回调覆盖新数据
        if (this._loadingCountTimer) {
          cancelAnimationFrame(this._loadingCountTimer);
          this._loadingCountTimer = null;
        }
        // 只在受影响域做全量重置：废弃在途分帧管线 + 清对话/任务/pin/attach，
        // 防被关项目的残留数据在新绑定下继续渲染。
        this._abortColdIngest();
        this._v3ResetClientState(channel); // review P0-2: old project's rows/assembler must not survive the switch
        this._rebuildRequestIndex([]);
        clearTaskStore(); // old project's task checklist must not linger into the new session
        clearSdkTaskTracker(); // SDK-mode tracker mirrors the same lifecycle
        // 切项目要连当前 session id 一并清掉：否则 _maintainPinState 的 lazy-lock 兜底
        // (getSessionStableId(null) || vm.currentStableId) 会拿旧项目的会话 id 误锁新项目，
        // 在 hydrate GET 抢先返回前可能把旧 id POST 进新项目的 pin 文件。
        channel.vm.currentStableId = null;
        // This view IS the one being force-detached: drop the attach so a
        // stale attach can't re-assert the old project's session under the
        // new binding.
        this.setState({ attachedSid: null, viewedProject: null, viewedInstance: null });
        // NOTE: no clearViewedWorkspace() here. workspace_started/stopped are
        // broadcast to EVERY SSE client (workspaces.js, not view-scoped), so an
        // unconditional clear would wipe a workspace another browser tab just
        // persisted. Storage is cleared only by real user actions (detach /
        // launch / return-to-list); a stale entry is harmlessly re-validated
        // against /api/live-processes on the next boot.
        if (data.profileNeedsReview) message.warning(t('ui.workspaces.reviewProfile', { name: displayName }), 12);
        // Reset isStreaming alongside streamingLatest — workspace switches happen
        // between user prompts and shouldn't leave streaming flags stuck. (turnEnd
        // false-fire on this transition is no longer a concern since we hook
        // turnEnd to the Stop SSE event, not to isStreaming falling-edge.)
        this._commitChannel(channel, {
          requests: [],
          v2Rows: [],
          v2RowsMeta: { totalCount: 0, hasMore: false, oldestTs: '' },
          mainAgentSessions: [],
          // 切项目：清空旧项目 pin，由 App.componentDidUpdate 按新 projectName 重新 hydrate
          pinnedStableId: null,
          selectedIndex: null,
          streamingLatest: null,
          isStreaming: false,
          turnActive: false, // new workspace/view owns its own turn state
          turnSessionId: null, // the departing turn's sid must never ride the switch
          contextBarLocked: false,
        });
        this.setState({
          workspaceMode: false,
          projectName: data.projectName || '',
          projectDisplayName: displayName,
          // viewMode is a pure display pref — inherit the user's current mode, don't force
          // 'chat' (user-pinned 2026-10-06, same principle as terminalVisible). cliMode stays
          // (a launched claude project needs the CLI surface).
          cliMode: true,
          // workspace 切换 = cwd 切换 → claude 的 lastModelUsage 也要重查；
          // 后端在 workspace_started 一并塞了新 cwd 对应的 hint，没有就清空。
          claudeProjectModel: (typeof data.claudeProjectModel === 'string' && data.claudeProjectModel) ? data.claudeProjectModel : null,
          // Workspace switch = a new SDK session; drop the old session's launch model so
          // a stale chip never lingers into the new workspace (the next sdk-init refills).
          sdkModel: null,
        });
        if (this.state.resumeSwitch) this._clearResumeSwitch();
        if (isMobile) clearEntries();
        // A rebound closes every channel whose server-side stamp died with the
        // old bound project; an affected tab then re-activates the (new) bound
        // scope COLD with an explicit empty scope so the new connection stamps
        // the NEW bound project — `_activateScope` takes the scope explicitly,
        // never read this.state here (setState hasn't flushed).
        if (isRebound) {
          this._closeReboundChannels(data.reboundFrom);
          // forceCold (symmetric with the launch-rebind branch below): a SAME-channel warm
          // re-activation would reuse the still-fresh-but-stale-stamped socket (it was committed
          // and the heartbeat is alive), so the rebind must bypass the warm gate to open a fresh,
          // correctly-stamped connection — otherwise the bound tab stays blank on a dead feed.
          this._activateScope({ sid: null, project: null, instance: null }, { reason: 'rebound', forceCold: true });
          // Reload the survivor workspace's proxy view — the previous value still reflects the
          // just-closed workspace. null = bound view (server resolves the effective value).
          this._loadProxyProfiles(null, { force: true });
        } else if (boundView) {
          // Bound view: re-scope COLD when this connection's server-side stamp
          // is now stale — the scope-filtered reload no longer targets stale
          // stamps (the close-rebind contract). Gate on the stamp recorded at
          // connect (vm.stampProject), NOT state.projectName: the launcher's
          // own POST response may already have set projectName to the new name
          // before this frame landed (response-first race), which would mask
          // the staleness and strand the tab on a dead feed. A relaunch whose
          // stamp still matches keeps the live connection + reload (no storm).
          // Honor an EMPTY-string stamp (a '' stamp means "connected before
          // anything was bound" — just as stale after a launch as an old name),
          // so only fall back to prevBoundProject when no stamp was recorded.
          const stampProject = channel.vm.stampProject !== undefined ? channel.vm.stampProject : prevBoundProject;
          // `data.projectName !== stampProject` covers BOTH the ''→name first
          // bind (stamp '') and a real rename; the response-first race is
          // unmasked because stampProject predates the POST's projectName set.
          if (data.projectName && data.projectName !== stampProject) {
            this._closeReboundChannels(prevBoundProject);
            // forceCold: a SAME-channel warm/warm-stale re-activation would
            // reuse the still-fresh-but-stale-stamped socket (it was committed
            // and the heartbeat is alive), so the rebind must bypass the warm
            // gate to open a fresh, correctly-stamped connection.
            this._activateScope({ sid: null, project: null, instance: null }, { reason: 'launch-rebind', overlay: false, forceCold: true });
            // Reload the newly-bound workspace's proxy view (server already re-bound before the
            // broadcast), so the chip doesn't linger on the previous workspace's value.
            this._loadProxyProfiles(null, { force: true });
          }
        } else {
          // Project-level view of the LAUNCHED project: its own ?project stamp
          // stays valid, so the scope-filtered reload refills it on the same
          // connection. Only dead bound-domain channels (bound + taps scoped to
          // the old bound name) are torn down.
          if (boundDomainChanged) this._closeReboundChannels(prevBoundProject);
        }
      } else if (isRebound) {
        // Unaffected tab: its VIEW stays, but the bound channel's scope domain
        // is gone regardless (the bound name changed for every client).
        this._closeReboundChannels(data.reboundFrom);
      } else {
        // UNAFFECTED launch viewer (explicit foreign project / instance / sid):
        // keep content and live feed intact — another tab's switch must never
        // blank it (the crosstalk class). Only track the new bound domain.
        this.setState({
          projectName: data.projectName || '',
          projectDisplayName: displayName,
          claudeProjectModel: (typeof data.claudeProjectModel === 'string' && data.claudeProjectModel) ? data.claudeProjectModel : null,
        });
        // The old bound domain died for every client: close the bound channel
        // and any tap scoped to the dead name, or a later warm switch would
        // paint the dead session (same hazard as the shouldReset path above).
        if (boundDomainChanged) this._closeReboundChannels(prevBoundProject);
      }
    } catch (e) { reportSwallowed('sse.workspace_started', e); }
  }

  _onWorkspaceStopped(channel, event) {
    if (!this._isRenderedChannel(channel)) return; // global frame — rendered view only
    this._teardownTransientLiveState(channel);
    this._v3ResetClientState(channel); // review P0-2
    this._rebuildRequestIndex([]);
    clearTaskStore(); // same as workspace_started: drop the old session's checklist
    clearSdkTaskTracker(); // SDK-mode tracker mirrors the same lifecycle
    channel.vm.currentStableId = null; // same as workspace_started: clear the old session id so lazy-lock can't misfire
    // No bound project survives: every channel's scope domain is gone.
    for (const key of this._channels.keys()) {
      const ch = this._channels.get(key);
      if (ch) clearChannelTimers(ch.vm, {
        clearTimeout: (id) => clearTimeout(id),
        cancelAnimationFrame: (id) => cancelAnimationFrame(id),
      });
    }
    this._channels.closeAll();
    this._streamTransport?.closeAll();
    // NOTE: no clearViewedWorkspace() here — workspace_stopped is broadcast to
    // every SSE client (see workspace_started note above); clearing storage on
    // a broadcast would clobber a workspace another tab just persisted.
    this.setState({
      workspaceMode: true,
      v2Rows: [],
      v2RowsMeta: { totalCount: 0, hasMore: false, oldestTs: '' },
      requests: [],
      mainAgentSessions: [],
      projectName: '',
      projectDisplayName: '',
      pinnedStableId: null,
      attachedSid: null, // switching projects is an authoritative boundary: force-detach any attach
      viewedProject: null,
      viewedInstance: null,
      selectedIndex: null,
      streamingLatest: null,
      contextBarLocked: false,
      isStreaming: false,
      turnActive: false, // new workspace/view owns its own turn state
      turnSessionId: null, // the departing turn's sid must never ride the switch
    });
  }
  _onContextWindow(channel, event) {
    try {
      const data = JSON.parse(event.data);
      const vm = channel.vm;
      // 收到新的 context_window 测量 → 同步解锁血条。
      // 兜底场景：onUserMessageSent / load_end fallback 都没触发解锁时
      //（WS 抖动、非增量 load、纯外部输入），SSE 推送的真实测量值就是
      //「会话已推进」的最强信号，避免 lock 永久卡 0%。
      this._commitChannel(channel, { contextWindow: data, contextBarOptimistic: false, contextBarLocked: false });
      if (vm.clearOptimisticTimer) { clearTimeout(vm.clearOptimisticTimer); vm.clearOptimisticTimer = null; }
    } catch (e) { reportSwallowed('sse.context_window', e); }
  }

  _onKvCacheContent(channel, event) {
    try {
      const cached = JSON.parse(event.data);
      // 防御：忽略无实际内容的 kv_cache_content（避免空数据覆盖有效缓存）
      if (cached && (cached.system?.length > 0 || cached.messages?.length > 0 || cached.tools?.length > 0)) {
        this._commitChannel(channel, { serverCachedContent: cached });
      }
    } catch (err) {
      reportSwallowed('sse.kv_cache_content', err, { dataLen: event.data?.length });
    }
  }

  _onWorkflowUpdate(channel, event) {
    try {
      const data = JSON.parse(event.data);
      // Scope guard: the additive payload.project must match THIS channel's
      // project (bound channel → the bound project name). Frames without a
      // project (older server) still pass.
      const p = data && data.project;
      if (p) {
        const isBound = channel.key === BOUND_CHANNEL_KEY;
        const matches = (channel.scope.project && p === channel.scope.project)
          || (isBound && p === (this.state.projectName || ''));
        if (!matches) return;
      }
      publishWorkflowUpdate(data);
    } catch (e) { reportSwallowed('sse.workflow_update', e); }
  }

  // Task checklist HUD feed (task-bridge hooks → server task-state full
  // snapshot). No sessionId guard on the client side: the snapshot id is a
  // Claude Code session UUID while vm.currentStableId is ccv's ts-based id —
  // different identity spaces. Freshness is instead guaranteed by the
  // clear-points (workspace_started/stopped) plus the server's
  // session-boundary resets and per-connection snapshot replay.
  // A BACKGROUND channel never publishes (that would clobber the rendered
  // view's checklist) — its snapshot is kept on the vm and republished when
  // the channel becomes rendered.
  _onTaskUpdate(channel, event) {
    try {
      const data = JSON.parse(event.data);
      // SDK mode: hooks never fire, so the server-side task-state bucket is
      // always empty and the connect-time SSE replay pushes `{ tasks: [] }`.
      // Publishing that empty snapshot would wipe the checklist the
      // sdkTaskTracker just rebuilt from WS sdk-task frames. Ignore hook
      // snapshots here — in SDK mode the tracker is the sole taskStore writer.
      // Gate on the tracker's actual state too, not just the sdkMode flag: on a
      // browser refresh the SSE connect replay can arrive while the async
      // /api/cli-mode fetch is still in flight (sdkMode still false), and the
      // empty hook snapshot would otherwise blank the just-restored panel.
      if (this.state.sdkMode || sdkTaskTrackerHasState()) return;
      if (!this._isRenderedChannel(channel)) { channel.vm.taskSnapshot = data; return; }
      // B2 view-attach: while attached to a sid, hide the primary
      // session's task checklist — it is not the attached sid's, and the resume
      // child never feeds the shared list (scope limit: we can only HIDE the
      // primary's checklist while attached, not show the attached child's).
      if (this.state.attachedSid && data && data.sessionId
          && String(data.sessionId).toLowerCase() !== this.state.attachedSid) return;
      channel.vm.taskSnapshot = data;
      publishTaskUpdate(data);
    } catch (e) { reportSwallowed('sse.task_update', e); }
  }

  _onProxyProfile(channel, event) {
    if (!this._isRenderedChannel(channel)) return; // global frame — rendered view only
    try {
      const data = JSON.parse(event.data);
      // 会话作用域帧只影响被寻址的实例；若它不是当前正在看的会话，忽略其 active。
      const myKey = this._proxyInstanceKey();
      if (data.instanceKey && data.instanceKey !== myKey) return;
      // 列表 / 角色 / 任一生效变更 → 以服务端为准重取当前会话视图（避免用别的实例的 active 覆盖）。
      if (data.profile || data.active || data.instanceKey) {
        this._loadProxyProfiles(myKey);
        return;
      }
      if (data.roles) this.setState({ proxyRoles: { ...this.state.proxyRoles, ...data.roles } });
    } catch (e) { reportSwallowed('sse.proxy_profile', e); }
  }

  _onRetryConfig(channel, event) {
    if (!this._isRenderedChannel(channel)) return; // global frame — rendered view only
    try {
      const data = JSON.parse(event.data);
      if (data?.config) this.setState({ retryConfig: data.config });
    } catch (e) { reportSwallowed('sse.retry_config', e); }
  }

  // Keep-alive: the binder already touched the channel's heartbeat on arrival.
  _onPing() {}

  // server_config: server 启动时一次性推 turnEnd debounce ms（CCV_TURN_END_DEBOUNCE_MS
  // 可能改过默认值），前端拿这个值同步 voicePackPlayer 的 turnEnd cooldown，避免硬常数漂移。
  // Processed on EVERY channel: the write is idempotent (same value on every socket).
  _onServerConfig(channel, event) {
    try {
      const cfg = JSON.parse(event?.data || '{}');
      if (typeof cfg.turnEndDebounceMs === 'number') setTurnEndCooldownMs(cfg.turnEndDebounceMs);
      // Wire v3 flag: synchronous instance field (NOT React state) — the
      // load_chunk/v2_requests handlers in this same load cycle must read
      // the fresh value; setState would lag a task behind. A forceUpdate
      // is unnecessary: rows arriving (setState) re-render, and flag-off
      // keeps v2Rows empty so _listSource stays on the legacy source.
      this._wireV3 = cfg.wireV3 === true;
      // Version-skew guard (review P2-a): a reconnect that reaches an
      // UPGRADED server would feed this stale bundle a wire it may not
      // understand — reload to pull the matching dist (index.html is
      // no-store, assets content-hashed, so this always heals).
      if (cfg.build) {
        if (this._serverBuild && this._serverBuild !== cfg.build) {
          window.location.reload();
          return;
        }
        this._serverBuild = cfg.build;
      }
    } catch { /* tolerate parse error */ }
  }

  // Wire v3 (V3.S2/S3a): request-list metadata rows. Cold frame replaces
  // the row source wholesale; live deltas upsert by (sessionId, seq).
  // V3.S5: the same rows drive the entry assembler — the cold frame's
  // entries land in the channel's chunk buffer (the legacy chunk buffer,
  // processed at load_end by the existing pipeline); live rows inject one
  // entry each.
  _onV2Requests(channel, event) {
    this._v3TrackBytes(channel, event);
    if (!this._isRenderedChannel(channel)) return; // tap: the row window is re-fetched at the next switch
    try {
      const data = JSON.parse(event?.data || '{}');
      const rows = Array.isArray(data.rows) ? data.rows : [];
      // Full reset frame (fresh cold load / reconnect replay): drop every
      // piece of v3 client state FIRST — a reconnect re-sends the window
      // and the assembler/seen-set/rows must not accumulate across cycles
      // (review P0-2: stale rows after workspace switch; unbounded growth;
      // stale channel ptr mis-assembly). Incremental frames (since-scoped
      // delta window, review P1-2) upsert instead.
      if (data.incremental) {
        this._ingestV2Rows(channel, rows, { reset: false });
      } else {
        this._v3ResetClientState(channel);
        this._ingestV2Rows(channel, rows, { reset: true, totalCount: data.totalCount, hasMore: data.hasMore, oldestTs: data.oldestTs });
      }
      this._v3ColdRows = rows; // consumed at load_end (after v3_conv/v3_resp frames land)
    } catch (e) { reportSwallowed('sse.v2_requests', e); }
  }

  _onV2RequestsDelta(channel, event) {
    try {
      const row = JSON.parse(event?.data || '{}');
      if (!row || !Number.isInteger(row.seq)) return;
      // The assembly gate only guards the channel being assembled — a
      // different channel's live rows are independent (per-channel assemblers).
      if (this._v3Assembling && this._v3AssemblingChannel === channel) {
        this._v3PendingLive.push({ kind: 'delta', data: row, channel });
        return;
      }
      this._applyV3Delta(channel, row);
    } catch (e) { reportSwallowed('sse.v2_requests_delta', e); }
  }

  _onV3Conv(channel, event) {
    this._v3TrackBytes(channel, event);
    try {
      const data = JSON.parse(event?.data || '{}');
      if (this._v3Assembling && this._v3AssemblingChannel === channel) {
        this._v3PendingLive.push({ kind: 'conv', data, channel });
        return;
      }
      this._applyV3Conv(channel, data);
    } catch (e) { reportSwallowed('sse.v3_conv', e); }
  }

  _onV3Resp(channel, event) {
    this._v3TrackBytes(channel, event);
    try {
      const data = JSON.parse(event?.data || '{}');
      if (this._v3Assembling && this._v3AssemblingChannel === channel) {
        this._v3PendingLive.push({ kind: 'resp', data, channel });
        return;
      }
      this._applyV3Resp(channel, data);
    } catch (e) { reportSwallowed('sse.v3_resp', e); }
  }
  // session_pin SSE — 本进程任一端改了「当前会话」pin 后广播，让同实例多端（电脑+手机）实时一致。
  // 采纳服务端值时置 _applyingRemotePin，避免 _maintainPinState 把它当本地改动回 POST（防回环）。
  // A broadcast value that mismatches the locally derived latest is rejected via
  // resolveHydratedPin (another client may have derived a stale "latest"). No
  // POST-back on reject — re-persisting inside the broadcast handler could
  // ping-pong between clients; healing flows through _maintainPinState's
  // normal persist path instead. The pin is bound-scope state: only the bound
  // channel adopts (a viewed parallel/sid scope keeps its own pin).
  _onSessionPin(channel, event) {
    if (channel.key !== BOUND_CHANNEL_KEY) return;
    try {
      // /resume view-attach: while attached, a remote/broadcast pin must not
      // clobber the attached session — the local deliberate attach wins
      // (P0-2 entry point 2/3). Project switch / cold reload is the
      // authoritative "remote truth" boundary and releases the attach there.
      if (this._viewAttached()) return;
      const data = JSON.parse(event?.data || '{}');
      const r = resolveHydratedPin(data.pinnedSessionId, this._derivedLatestId(), this._effectiveOnlyCurrentSession());
      if (r.adopt && r.value !== channel.vm.react.pinnedStableId) {
        this._applyingRemotePin = true;
        // Route through the single commit choke point: it writes vm.react and,
        // when this is the rendered channel, mirrors to this.state (invoking cb
        // after setState). A background bound channel gets only its own slice —
        // a later warm switch carries it. No manual vm.react double-write.
        this._commitChannel(channel, { pinnedStableId: r.value }, () => { this._applyingRemotePin = false; });
        // NOTE: the task checklist is deliberately NOT cleared on pin
        // adoption — the strip is live-session truth, and any clear would
        // be defeated by the next task_update / reconnect snapshot anyway
        // (review P2-1). Session boundaries (server side) own the resets.
      }
    } catch { /* tolerate parse error */ }
  }

  // scheduled_tasks SSE — task list changes + run outcomes. Scope-guarded like
  // _onWorkflowUpdate (a background channel's project must not toast on the rendered
  // view); cross-project run toasts are deduped by runId. Fires the tiny pub/sub that
  // an open ScheduleTaskModal subscribes to for refresh.
  _onScheduledTasks(channel, event) {
    let data = {};
    try { data = JSON.parse(event?.data || '{}'); }
    catch (err) { reportSwallowed('sse.scheduled_tasks', err); return; }
    try {
      // Project scope guard (review P1-2): only consume frames for THIS channel's project.
      const p = data && data.project;
      if (p) {
        const isBound = channel.key === BOUND_CHANNEL_KEY;
        const matches = (channel.scope && channel.scope.project && p === channel.scope.project)
          || (isBound && p === (this.state.projectName || ''));
        if (!matches) return;
      }
      publishScheduledTaskEvent(data);
    } catch (err) { reportSwallowed('sse.scheduled_tasks.publish', err); return; }
    if (data.type !== 'task_run') return;
    if (data.status === 'running') return; // in-progress marker, no toast
    // Dedup across channels: a bound + parallel channel both receive their frames.
    if (!this._schedRunToastSeen) this._schedRunToastSeen = new Set();
    if (data.runId) {
      if (this._schedRunToastSeen.has(data.runId)) return;
      this._schedRunToastSeen.add(data.runId);
      if (this._schedRunToastSeen.size > 200) { this._schedRunToastSeen.clear(); }
    }
    const summary = (data.summary || '').slice(0, 40);
    try {
      if (data.status === 'completed') message.success(t('ui.schedule.toast.completed', { summary }));
      else if (data.status === 'error') message.error(t('ui.schedule.toast.error', { summary, reason: reasonLabel(data.reason) }));
      else if (data.status === 'failed') message.error(t('ui.schedule.toast.dispatchFailed', { summary, reason: reasonLabel(data.reason) }));
      else if (data.status === 'missed') message.warning(t('ui.schedule.toast.missed', { summary }));
      // dispatched / skipped stay silent by design (the message appears in the session).
    } catch (err) { reportSwallowed('sse.scheduled_tasks.toast', err); }
  }

  // turn_active SSE — turn-level loading truth (PTY mode): the UserPromptSubmit
  // hook lights it at prompt time; the RAW Stop-hook POST clears it (pre-debounce).
  // This is what keeps the spinner alive across local tool execution gaps. The
  // frame carries the turn's sessionId (server tag) — keep it so the queue-suppress
  // interrupt can target the instance-keyed START bucket too (Plan C).
  _onTurnActive(channel, event) {
    try {
      const data = JSON.parse(event?.data || '{}');
      this._applyTurnActive(!!data.active, channel, data.sessionId || null);
    } catch (err) { reportSwallowed('sse.turn_active', err); }
  }

  // Shared scope guard for scope-routed turn-boundary frames (turn_end /
  // agent_loop_start / agent_loop_end): the server routes by project+instance,
  // but a stale cross-scope frame is still dropped defensively. Mirrors the
  // turn_end rules — project mismatch drops; instance narrows only when both
  // sides carry one.
  _frameMatchesChannelScope(channel, data) {
    if (data.project) {
      const proj = channel.scope.project
        || (channel.key === BOUND_CHANNEL_KEY ? (this.state.projectName || '') : '');
      if (proj && data.project !== proj) return false;
    }
    if (data.instance && channel.scope.instance && data.instance !== channel.scope.instance) return false;
    return true;
  }

  // turn_end SSE — broadcast by /api/turn-end-notify whenever Claude Code's Stop hook
  // fires (real end of a user-prompt turn). This is the **authoritative** turnEnd
  // signal — far more accurate than isStreaming falling-edge, which resets per-API-call
  // and would mis-fire during slow tool execution. 30s cooldown lives in voicePackPlayer.
  // Frames are scope-routed server-side (additive project/instance); a stale
  // mismatch is still dropped defensively. The turn-level clear applies to the
  // frame's OWN channel; only the rendered channel plays the voicePack — a
  // background project's turn end must not ring (or kill this view's spinner).
  _onTurnEnd(channel, event) {
    let data = {};
    try { data = JSON.parse(event?.data || '{}') || {}; } catch { /* fine */ }
    if (!this._frameMatchesChannelScope(channel, data)) return;
    this._applyTurnActive(false, channel);
    if (!this._isRenderedChannel(channel)) return;
    const vp = this.state.approvalPrefs && this.state.approvalPrefs.voicePack;
    if (vp && vp.enabled && vp.events && vp.events.turnEnd) {
      const serverTs = data.ts || null;
      // Double-ring suppression: when the authoritative agentLoopEnd cue already
      // played for THIS boundary (same session, ts within the inter-frame gap),
      // the legacy debounced turn_end must not ring a second time. Clear/state
      // handling above still runs — only the voice is skipped.
      const last = channel.vm.lastAgentLoopEnd;
      if (last && (!serverTs || serverTs <= last.ts + AGENT_LOOP_END_SUPPRESS_MS)
        && (!data.sessionId || !last.sessionId || data.sessionId === last.sessionId)) return;
      try {
        playVoiceEvent('turnEnd', vp, {
          // Prefer the server-supplied ts so a re-broadcast (server bug, two
          // SSE delivery paths) is deduped by the player. Falls back to a
          // unique key if absent — relies on COOLDOWN_MS.turnEnd to suppress.
          dedupeKey: `turnEnd:${serverTs || Date.now()}`,
        });
      } catch { /* never propagate */ }
    }
  }

  // agent_loop_start SSE — authoritative per-turn loop begin (both modes; PTY rising
  // edge / SDK push-accept). Lights the turn immediately (spinner shows at prompt
  // time, not at the first API call) and rings the opt-in voice cue once per turn.
  _onAgentLoopStart(channel, event) {
    let data = {};
    try { data = JSON.parse(event?.data || '{}') || {}; } catch { /* fine */ }
    if (!this._frameMatchesChannelScope(channel, data)) return;
    // A new turn invalidates the previous boundary's suppression record — otherwise
    // two turns finishing within the suppression window could silence the newer
    // boundary's legacy turnEnd ring when its own agentLoopEnd play was opted out.
    channel.vm.lastAgentLoopEnd = null;
    this._applyTurnActive(true, channel);
    if (!this._isRenderedChannel(channel)) return;
    const vp = this.state.approvalPrefs && this.state.approvalPrefs.voicePack;
    if (vp && vp.enabled && vp.events && vp.events.agentLoopStart) {
      try {
        playVoiceEvent('agentLoopStart', vp, {
          dedupeKey: `agentLoopStart:${data.turnId || data.ts || Date.now()}`,
        });
      } catch { /* never propagate */ }
    }
  }

  // agent_loop_end SSE — authoritative per-turn loop end. SDK frames are immediate
  // (real result, task-notification pseudo results filtered server-side); PTY frames
  // arrive with the debounced turn_end or instantly on user interrupt. The turn-level
  // clear applies to the frame's OWN channel; only the rendered channel rings.
  _onAgentLoopEnd(channel, event) {
    let data = {};
    try { data = JSON.parse(event?.data || '{}') || {}; } catch { /* fine */ }
    if (!this._frameMatchesChannelScope(channel, data)) return;
    this._applyTurnActive(false, channel);
    if (!this._isRenderedChannel(channel)) return;
    const vp = this.state.approvalPrefs && this.state.approvalPrefs.voicePack;
    if (vp && vp.enabled && vp.events && vp.events.agentLoopEnd) {
      try {
        const played = playVoiceEvent('agentLoopEnd', vp, {
          dedupeKey: `agentLoopEnd:${data.turnId || data.ts || Date.now()}`,
        });
        // Record only an actual play: _onTurnEnd suppresses the legacy voice only
        // when the new cue really rang for this boundary (an opted-out/failed play
        // must leave the legacy turnEnd path intact).
        if (played) {
          channel.vm.lastAgentLoopEnd = { ts: data.ts || Date.now(), sessionId: data.sessionId || null };
        }
      } catch { /* never propagate */ }
    }
  }

  // im_log_update SSE — 主服务 fs.watch 到某 IM worker 日志目录写入时广播（IM worker 独立端口，
  // turn_end 落在 worker 自己进程，主服务收不到，故用日志落盘信号驱动「对话记录」自动刷新）。
  // AppBase 不直接持有 ImConversationModal，转成 window 事件解耦派发，弹窗打开时自行监听并重拉。
  _onImLogUpdate(channel, event) {
    if (!this._isRenderedChannel(channel)) return; // global frame — rendered view only
    let platform = null;
    if (typeof event?.data === 'string') {
      try { platform = JSON.parse(event.data)?.platform || null; } catch { /* tolerate */ }
    }
    if (platform) {
      try { window.dispatchEvent(new CustomEvent('ccv:im-log-update', { detail: { platform } })); } catch { /* noop */ }
    }
  }

  _onStreamingStatus(channel, event) {
    try {
      const data = JSON.parse(event.data);
      const vm = channel.vm;
      if (data.active) {
        // 立即显示 loading
        clearTimeout(vm.streamingOffTimer);
        vm.streamingOffTimer = null;
        vm.turnSignalTs = Date.now(); // API activity also proves the turn is alive
        // agent 开始响应 = 新一轮已落实 → 顺手解锁血条。
        // 覆盖 onUserMessageSent 没触发的极端情况（WS 抖动 / 外部输入 /
        // pty 直接键入），避免 lock 永久卡 0%。
        const patch = { isStreaming: true };
        if (vm.react.contextBarLocked) patch.contextBarLocked = false;
        this._commitChannel(channel, patch);
      } else {
        // Delayed hide so the spinner doesn't flicker between tool calls.
        // turnActive gates the clear: while a turn is in flight (incl. local tool
        // execution) the spinner stays; the turn-level signal (turn_active:false /
        // sdk idle / turn_end) owns the real clear.
        clearTimeout(vm.streamingOffTimer);
        vm.streamingOffTimer = setTimeout(() => {
          vm.streamingOffTimer = null;
          if (!vm.react.turnActive) {
            this._commitChannel(channel, { isStreaming: false });
            return;
          }
          // Turn still running — keep the spinner. Staleness escape: if no API
          // stream has been ACTIVE for TURN_ACTIVE_STALE_MS, the turn-level clear
          // was lost (hook-only turn + lost Stop POST); fall back to the legacy
          // debounced behavior (never worse than pre-turnActive). Measured from
          // the last ACTIVE tick, not the last tick — stray inactive ticks from
          // housekeeping traffic must not postpone the escape forever. Re-arm so
          // the escape is re-evaluated even when no further frames arrive (the
          // server sends inactive frames only on the falling edge).
          this._checkTurnActiveStale(channel);
        }, 2000);
      }
    } catch (err) { reportSwallowed('sse.streaming_status', err); }
  }

  loadLocalLogFile(file) {
    // 独立 SSE 链路加载历史日志：/api/local-log 返回 event-stream，
    // 与 /events (CLI 模式) 完全隔离，不会触发 terminal/workspace 等 CLI 行为
    this._isLocalLog = true;
    this._localLogFile = file;
    // ?logfile= 只读模式没有 channel —— 视图态走 _localVm（_commitChannel(null)）。
    this._commitChannel(null, { fileLoading: true, fileLoadingCount: 0, serverCachedContent: null });

    // 关闭上一次的加载连接（防止快速切换时资源泄漏）
    if (this._localLogES) { this._localLogES.close(); this._localLogES = null; }

    const entries = [];
    // logfile 只读模式一次性全量加载（含移动端）：走服务端全量流式分支，
    // 由分帧管线 _runLocalLogIngest 消化大文件，避免「加载更早」手工分页。
    const es = new EventSource(apiUrl(`/api/local-log?file=${encodeURIComponent(file)}`));
    this._localLogES = es;

    es.addEventListener('load_start', (event) => {
      try {
        // Parse the shard cursor so the read-only view's "load earlier history"
        // button appears for a sharded session (server: logs.js _initialShardCursor).
        const data = JSON.parse(event.data || '{}');
        if (data.shard && typeof data.shard === 'object') {
          this._localVm.shards = {
            hasMore: !!data.shard.hasMore,
            oldestSeq: (typeof data.shard.oldestSeq === 'number' && data.shard.oldestSeq > 0) ? data.shard.oldestSeq : null,
            partIndex: data.shard.partIndex || 0,
            sid: (typeof data.shard.sid === 'string' && data.shard.sid) ? data.shard.sid : null,
          };
        } else {
          this._localVm.shards = { hasMore: false, oldestSeq: null, partIndex: 0 };
        }
        this._commitChannel(null, { fileLoadingCount: 0 });
      } catch (e) { reportSwallowed('sse.local-log.load_start', e); }
    });

    es.addEventListener('load_chunk', (event) => {
      try {
        const chunk = JSON.parse(event.data);
        if (Array.isArray(chunk)) {
          for (const entry of chunk) {
            entries.push(entry);
          }
          this._commitChannel(null, { fileLoadingCount: entries.length });
        }
      } catch (e) { reportSwallowed('sse.local-log.load_chunk', e, { dataLen: event.data?.length }); }
    });

    es.addEventListener('load_end', () => {
      es.close();
      // 分帧管线（reconstruct → 分帧 slim → 分帧 process → 原子提交）：
      // 历史日志同样可能含巨型 checkpoint，同步管线会卡死主线程。
      this._runLocalLogIngest(entries)
        .catch((err) => reportSwallowed('sse.local-log-ingest-outer', err));
    });

    es.onerror = () => {
      es.close();
      console.error('加载日志文件 SSE 连接错误');
      this._commitChannel(null, { fileLoading: false, fileLoadingCount: 0 });
    };
  }

  _flushPendingEntries = () => {
    this._flushRafId = null;
    const batch = this._pendingEntries;
    this._pendingEntries = [];
    if (batch.length === 0) return;

    // Hoisted to the _flushPendingEntries scope (NOT the commit below): the
    // returned patch (which sets it) AND the setState callback (which reads it to
    // re-scope the SSE) must close over it.
    let _detachedView = false;

    // The live flush is single-instance and always belongs to the RENDERED
    // channel: read its authoritative slice (kept in sync synchronously by
    // _commitChannel) rather than React's possibly-unflushed state. `prev`
    // aliases that slice so the loop below reads like the pre-channel code.
    const channel = this._channels.getRendered();
    const vm = (channel && channel.vm) || this._localVm;
    {
      const prev = vm.react;
      const requests = [...prev.requests]; // one copy per frame, not per message
      const thinkingRequests = [...(prev.thinkingRequests || [])];
      const thinkingSourceIndices = new Map(thinkingRequests.map((entry, index) => [`${entry?.timestamp}|${entry?.url}`, index]));
      let thinkingSourcesOrdered = true;

      let cacheExpireAt = this.state.cacheExpireAt;
      let cacheType = this.state.cacheType;
      let mainAgentSessions = prev.mainAgentSessions;
      let shouldClearStreaming = false;  // 检测到最终 entry 时原子清除 Live overlay
      // 本窗口实时新会话（/clear、/resume）时推进 pin —— 仅实时追加路径会跟随，
      // 整体重载（_processEntries）不动 pin，于是多开时 [对话] 不被重载/他实例拖走。
      let _newPinTs = null;
      // B2: `_detachedView` (hoisted above, shared with the callback) is set here
      // when a live boundary detaches the view (a genuinely-new primary session).
      // The committed state then clears attachedSid/pin.

      // P0 perf: lazy init 增量剪枝器
      if (!this._sseSlimmer) {
        this._sseSlimmer = createIncrementalSlimmer(isMainAgent);
      }
      // Delta 增量重建器：SSE 逐条到达的 delta entry 只有增量 messages，
      // 需要拼接为完整 messages（与批量加载时 reconstructEntries 对应）
      if (!this._sseReconstructor) {
        this._sseReconstructor = createIncrementalReconstructor();
      }
      // V2 transcript 增量重建器：Claude Code 2.x 顶层 message 行 → 合成 entry
      if (!this._v2SseReconstructor) {
        this._v2SseReconstructor = createV2IncrementalReconstructor();
      }

      for (const rawEntry of batch) {
        // Legacy v1 rotation sentinel: never a renderable request.
        if (rawEntry && rawEntry.ccvRotationContext) continue;
        // V2 transcript line: normalize via the incremental normalizer. The
        // first live row primes the cold-loaded synthetic entry so the merge
        // appends to the existing session instead of REBUILD-truncating it.
        // Metadata frames (mode / ai-title / ...) are dropped — isRelevantRequest
        // would otherwise surface them as garbage request rows.
        let entry;
        if (isV2TranscriptDisplayLine(rawEntry)) {
          if (this._v2SseReconstructor.empty() && this._v2ColdSeed) {
            this._v2SseReconstructor.prime(this._v2ColdSeed);
          }
          entry = this._v2SseReconstructor.reconstruct(rawEntry);
          if (!entry) continue; // sidechain row / replay of a seen uuid
          entry = internEntryBigFields(entry);
        } else if (isMetadataRow(rawEntry)) {
          continue;
        } else {
          // v3: intern body.tools / body.system → pool 共享引用，消除 fullEntry 累积
          // v5: 同时 intern body.messages 内 tool_result block.content（lazy-clone 三层
          //     messages/content/block）。下方 L1170-1175 mutate `messages[i]._timestamp`
          //     的安全前提：浅 clone 仅 spread 顶层字段保留 _timestamp 写位；共享的
          //     block.content 是 string primitive 不可变，跨 entry 共享 ref 不会串扰。
          entry = internEntryBigFields(this._sseReconstructor.reconstruct(rawEntry));
        }
        const key = `${entry.timestamp}|${entry.url}`;
        const existingIndex = this._requestIndexMap.get(key);

        if (existingIndex !== undefined) {
          requests[existingIndex] = entry;
          const sourceIndex = thinkingSourceIndices.get(key);
          if (sourceIndex !== undefined) thinkingRequests[sourceIndex] = entry;
          else {
            thinkingSourceIndices.set(key, thinkingRequests.length);
            thinkingRequests.push(entry);
            thinkingSourcesOrdered = false;
          }
          if (this._sseSlimmer) this._sseSlimmer.onDedup(existingIndex);
        } else {
          const newIdx = requests.length;
          if (this._sseSlimmer) this._sseSlimmer.processEntry(entry, requests, newIdx);
          this._requestIndexMap.set(key, newIdx);
          requests.push(entry);
          thinkingSourceIndices.set(key, thinkingRequests.length);
          thinkingRequests.push(entry);
          thinkingSourcesOrdered = false;
        }

        // 增量维护 KV-Cache 缓存内容：只在 completed MainAgent（有 usage）时更新，避免 inProgress 闪烁
        if (isMainAgent(entry) && !entry.inProgress && entry.response?.body?.usage) {
          const kvCached = extractCachedContent([entry]);
          if (kvCached && (kvCached.system.length > 0 || kvCached.messages.length > 0 || kvCached.tools.length > 0)) {
            this._lastKvCacheContent = kvCached;
          }
        }

        // PTY Esc-interrupt sniffing: the Stop hook does NOT fire on user interrupt
        // (documented Claude Code behavior) and a terminal-typed Esc produces no WS
        // control frame — the observable trace is the CLI's placeholder user entry
        // "[Request interrupted ...]". Match ONLY the full-placeholder form (whole
        // message == marker): real journals show the marker MERGED with the user's
        // next prompt as one message, and a prefix match would wrongly clear the
        // fresh turn's flag on its first request. A bare Esc produces no API request
        // at all — that path is covered by the queue-suppress clear (web Stop) and
        // the staleness backstop, not by this sniff.
        // Entry shape: live/v2 entries carry body.messages (the request.body.messages
        // path has no producer in this repo — kept as a harmless fallback).
        if (prev.turnActive && !this.state.sdkMode && isMainAgent(entry)) {
          const msgs = entry?.request?.body?.messages || entry?.body?.messages;
          const last = Array.isArray(msgs) && msgs.length ? msgs[msgs.length - 1] : null;
          const c = last?.role === 'user' ? last.content : null;
          const text = typeof c === 'string' ? c
            // eslint-disable-next-line no-nested-ternary -- compact block-to-text flatten
            : (Array.isArray(c) ? c.map((b) => (b && b.type === 'text' ? b.text : '') || '').join('') : '');
          if (/^\s*\[Request interrupted[^\]]*\]\s*$/i.test(text)) this._applyTurnActive(false, channel);
        }

        // Live overlay 原子清除：最终 entry（非 inProgress）到达且 timestamp 匹配 → 同 setState 清除 overlay
        if (!entry.inProgress && isMainAgent(entry) && prev.streamingLatest
            && prev.streamingLatest.timestamp === entry.timestamp) {
          shouldClearStreaming = true;
        }

        // 记录 mainAgent 缓存信息
        if (isMainAgent(entry)) {
          const usage = entry.response?.body?.usage;
          if (usage?.cache_creation) {
            const cc = usage.cache_creation;
            const reqTime = entry.timestamp ? new Date(entry.timestamp).getTime() : Date.now();
            let newExpireAt = null;
            let newType = null;
            if (cc.ephemeral_1h_input_tokens > 0) {
              newExpireAt = reqTime + 3600 * 1000;
              newType = '1h';
            } else if (cc.ephemeral_5m_input_tokens > 0) {
              newExpireAt = reqTime + 5 * 60 * 1000;
              newType = '5m';
            }
            if (newExpireAt && newExpireAt > Date.now()) {
              cacheExpireAt = newExpireAt;
              const cacheTotal = (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
              cacheType = cacheTotal > 0 ? formatTokenCount(cacheTotal) : newType;
              localStorage.setItem('ccv_cacheExpireAt', String(cacheExpireAt));
              localStorage.setItem('ccv_cacheType', cacheType);
            }
          }
        }

        // 合并 mainAgent sessions（跳过被剪枝的 entry，其 messages 已被清空；
        // 跳过重建层标记的乱序/断裂条目，防完成序倒置翻倍，见 isMergeBlockedEntry JSDoc）
        // KEEP IN SYNC: test/delta-reorder.test.js clientMergeSse 镜像本块守卫顺序
        // （mainAgent 形态 → teammate/blocked → applyInPlaceLastMsgReplace → merge），改动需同步
        if (isMainAgent(entry) && entry.body && Array.isArray(entry.body.messages) && !entry._slimmed && !isMergeBlockedEntry(entry)) {
          const timestamp = entry.timestamp || new Date().toISOString();
          const lastSession = mainAgentSessions.length > 0 ? mainAgentSessions[mainAgentSessions.length - 1] : null;
          const prevMessages = lastSession?.messages || [];
          const messages = entry.body.messages;
          const prevCount = prevMessages.length;

          const userId = entry.body.metadata?.user_id || null;
          // Session-boundary detection shares isSessionBoundary (clearCheckpoint.js)
          // with the batch path (applyBatchEntryTimestamps) so live streaming and
          // reload segment sessions identically: post-/clear checkpoint always
          // splits; a big count drop splits unless it's a /compact continuation
          // (same-machine multi-terminal user_id is identical, so the summary
          // msg[0] is the only reliable /compact-vs-new-terminal discriminator);
          // a user_id change splits (previously batch-only — without it, merge
          // appended a new session while timestamps were inherited positionally,
          // yielding two sessions with the SAME stable id and a mis-resolved pin).
          // KEEP IN SYNC: test/session-boundary-parity.test.js runLiveLeg mirrors
          // this boundary → assignMessageTimestamps → in-place/merge call order.
          const isNewSession = isSessionBoundary(entry, {
            prevCount,
            count: messages.length,
            prevUserId: lastSession ? lastSession.userId : null,
            userId,
            // task B: v2 session epoch change is a definitive boundary — split
            // even a short prior session (cold-load fallback → live supersede).
            prevEpoch: lastSession ? lastSession._seqEpoch : null,
            epoch: entry._seqEpoch || null,
          });

          // SSE 实时流每条 entry 都是完整 request+response，不存在"中间态"；
          // 历史代码曾在此处 `if (isTransient) continue` 跳过极短 entry 防中间态污染，
          // 但这会把真实的 /clear → 短对话（如 "hi"）也丢掉 —— 交给 mergeMainAgentSessions
          // 的 skipTransientFilter: true 统一放行，isNewSession 单独驱动 vm.currentStableId。
          if (isNewSession) {
            vm.currentStableId = timestamp;
            // 新 session 起点：reset prevMainAgentTs 防跨 session 串场（旧 session 的末尾 ts
            // 不应作为新 session 第一条 assistant msg 的"生成时 ts"）
            vm.prevMainAgentTs = null;
            // /resume view-attach release trigger (non-target new session): while
            // attached, a session boundary whose epoch does NOT prefix-match the
            // attached uuid means the user started a genuinely NEW session (a
            // /clear in the primary terminal, a brand-new terminal) → detach and
            // resume follow-latest. A boundary matching the attached uuid is the
            // attached session's OWN segment churn (a /clear inside it →
            // v2:<uuid>:<seg+1>) — it survives and re-resolves instead.
            // Read the uuid from _viewAttached() (attachedSid preferred, fallback
            // the takeover lock) so the durable attach is guarded, not just the
            // transient lock (P0-2). The detach itself clears BOTH and re-scopes
            // SSE in the commit callback below (the boundary tick can't re-activate).
            const _attachUuid = this.state.attachedSid || null;
            // viewOnly (deep-link) anchor FOLLOWS latest: a genuine NEW session (an
            // epoch that does NOT prefix-match the anchored uuid — a /clear in the
            // primary terminal, a brand-new terminal) releases the anchor, exactly like
            // a resume-attach. The anchor only survives while the anchored session is
            // still the latest (its own /clear segment churn re-resolves). This keeps
            // "always follow the newest session" intact after a shared-link refresh.
            if (_attachUuid && shouldReleaseTakeoverOnBoundary(entry._seqEpoch, _attachUuid)) {
              _detachedView = true; // → clear attachedSid/pin in the committed state, re-scope SSE in the callback
              // Fall through to the normal follow-latest advance below.
            }
            // 开启「仅展示当前会话」时，跟随本窗口新会话：把 pin 推进到新会话起点 ts
            //（= 新会话 messages[0]._timestamp，与 getSessionStableId 一致）。
            if (this._effectiveOnlyCurrentSession()) _newPinTs = timestamp;
          } else if (vm.currentStableId === null) {
            vm.currentStableId = timestamp;
          }

          // 赋 _timestamp 和 _generatedTs（assistant 角色新增 msg 拿 prevMainAgentTs 反映生成时 ts）
          assignMessageTimestamps(messages, prevMessages, isNewSession, prevCount, timestamp, vm.prevMainAgentTs);
          // 信号驱动短路：服务端已检测到末位替换（_inPlaceReplaceDetected:true）→ 直接 in-place
          // 替换 lastSession.messages 末位，避开 sessionMerge prefix-overlap 算法在
          // newLen===currentLen+末位fp异 场景必然 overlap=0 → push 整段 → 翻倍的陷阱。
          // helper 协议详见 src/utils/sessionManager.js applyInPlaceLastMsgReplace JSDoc。
          const inPlaceResult = applyInPlaceLastMsgReplace(mainAgentSessions, entry, timestamp, isNewSession);
          if (inPlaceResult.applied) {
            mainAgentSessions = inPlaceResult.sessions;
          } else {
            // SSE 实时追加：每条 entry 都已是完整 request+response，不存在中间态，
            // 跳过 transient 过滤以避免误伤真实的 /clear → 短消息对话。
            mainAgentSessions = this.mergeMainAgentSessions(mainAgentSessions, entry, { skipTransientFilter: true });
          }

          // 记录本次 mainAgent entry 的 timestamp，给下一次 entry 处理时
          // 当作 _generatedTs 赋给新增 assistant msg（反映"生成时刻"）。
          // 必须放在 if (isMainAgent && !_slimmed) 块内 —— timestamp 是该块内的 const
          vm.prevMainAgentTs = timestamp;
        }

        // 标记 entry 的 _stableId
        entry._stableId = vm.currentStableId;
      }

      let selectedIndex = prev.selectedIndex;

      if (mainAgentSessions.length > MAX_SESSIONS) {
        mainAgentSessions = mainAgentSessions.slice(-MAX_SESSIONS);
      }
      if (selectedIndex === null && requests.length > 0) {
        if (this._autoSelectTimer) clearTimeout(this._autoSelectTimer);
        this._autoSelectTimer = setTimeout(() => {
          const ch2 = this._channels.getRendered();
          const vm2 = (ch2 && ch2.vm) || this._localVm;
          if (vm2.react.selectedIndex === null && vm2.react.requests.length > 0) {
            const filtered = visibleRequests(vm2.react.requests, this.state.showAll);
            this._commitChannel(ch2, { selectedIndex: filtered.length > 0 ? filtered.length - 1 : null });
          }
        }, 200);
      }

      // The view slice commits through the choke point; cacheExpireAt/cacheType
      // (localStorage cache countdown) and attachedSid are AppBase-level fields
      // that must never enter a channel's vm.
      // Keep cached old producers before their carriers even when a late response arrives.
      if (!thinkingSourcesOrdered) thinkingRequests.sort((left, right) => (left?.timestamp || '').localeCompare(right?.timestamp || ''));
      this._commitChannel(channel, {
        requests,
        thinkingRequests,
        mainAgentSessions,
        ...(shouldClearStreaming && { streamingLatest: null }),
        ...(_newPinTs != null && { pinnedStableId: _newPinTs }),
      });
      const globals = { cacheExpireAt, cacheType };
      // B2 detach: a genuine new-primary boundary released the attach — clear
      // the durable attach + pin so follow-latest resumes (the takeover lock was
      // already released above; the SSE re-scope runs in the callback).
      if (_detachedView) { globals.attachedSid = null; globals.pinnedStableId = null; }
      this.setState(globals, () => {
        // B2 detach follow-through: re-scope the SSE back to no-sid and restore
        // follow-latest now that the view is no longer attached. Runs in the
        // callback because the re-activation can't run inside the patch.
        if (_detachedView) {
          this._hydratePinSeq++;
          this._resetForViewSwitch();
          // Follow-latest resumed on the bound view — drop the persisted workspace.
          clearViewedWorkspace();
          this._activateScopeOf(null, { reason: 'boundary-detach', overlay: false });
          this._maintainPinState(null);
        }
        // 移动端：防抖 5s 批量写入缓存
        if (isMobile && this.state.projectName) {
          if (this._cacheSaveTimer) clearTimeout(this._cacheSaveTimer);
          this._cacheSaveTimer = setTimeout(() => {
            if (this.state.projectName) {
              saveEntries(this.state.projectName, this.state.requests);
            }
          }, 5000);
        }
      });
    }
  };

  // ─── 数据处理 ───────────────────────────────────────────

  mergeMainAgentSessions(prevSessions, entry, options) {
    return _mergeMainAgentSessions(prevSessions, entry, options);
  }

  // ─── 选中 & 导航 ───────────────────────────────────────

  handleSelectRequest = (index) => {
    this._commitChannel(this._channels.getRendered(), { selectedIndex: index });
    this.setState({ scrollCenter: false });
  };

  handleScrollDone = () => { this.setState({ scrollCenter: false }); };
  handleScrollTsDone = () => { this.setState({ chatScrollToTs: null }); };
  // 用户点 /clear 时立即把 Header 上下文血条降到 OPTIMISTIC_CLEAR_PERCENT 水位；
  // 正常路径下一次 context_window SSE 推送会自动取消。
  // 30s 兜底：SSE 没及时来（PTY 未连接、后端没推、CLI 崩了）时自动清掉，避免血条卡在低位。
  // 同时进入 locked 状态：忽略 SSE / 其他 re-render，强制血条 0K (0%)，直到用户
  // 通过 _sendUserMessageImmediate 发出一条非 /clear 消息（见 handleUserMessageSent）。
  handleClearContextOptimistic = () => {
    const ch = this._channels.getRendered();
    const vm = (ch && ch.vm) || this._localVm;
    this._commitChannel(ch, { contextBarOptimistic: true, contextBarLocked: true });
    this.setState(prev => ({ sdkContextClearVersion: (prev.sdkContextClearVersion || 0) + 1 }));
    if (vm.clearOptimisticTimer) clearTimeout(vm.clearOptimisticTimer);
    vm.clearOptimisticTimer = setTimeout(() => {
      this._commitChannel(ch, { contextBarOptimistic: false });
      vm.clearOptimisticTimer = null;
    }, 30000);
  };

  // ChatView 在 _sendUserMessageImmediate 里对非 /clear 文本调用本方法解锁血条。
  handleUserMessageSent = () => {
    const vm = this._renderedVm();
    if (vm.react.contextBarLocked) this._commitChannel(this._channels.getRendered(), { contextBarLocked: false });
  };

  // SDK-mode launch model lifted from ChatView's sdk-init handler → AppHeader proxy-chip slot.
  handleSdkModel = (model) => { this.setState({ sdkModel: model || null }); };

  // Turn-level loading truth, single writer for all sources (turn_active SSE,
  // sdk-session-state WS via handleSdkSessionState, agent_loop_* SSE, turn_end
  // fallback). Lighting also marks the timestamp the staleness backstop measures
  // from AND lights isStreaming — the spinner must show at prompt/push time
  // (agent_loop_start / sdk running), not wait for the first API call; clearing
  // drops isStreaming so the spinner dies with the turn, not 2s later.
  // `channel` targets one scope (defaults to the rendered channel — the WS
  // caller and the Esc sniff are rendered-scope signals).
  _applyTurnActive = (active, channel = null, sessionId = null) => {
    const ch = channel || this._channels.getRendered();
    const vm = (ch && ch.vm) || this._localVm;
    vm.turnSignalTs = Date.now(); // any turn-level frame proves the turn is alive
    if (sessionId) vm.turnSessionId = sessionId; // track the live turn's sid (queue-suppress)
    if (active) {
      // Idempotent on the flag, but commit a newly-learned sid even while active:
      // the SSE connect replay carries `sessionId:null`, so a mid-turn refresh lights
      // turnActive with NO sid; the 10s heartbeat carries the real tag and must land
      // in React state, or the queue-suppress interrupt skips the server tag scan
      // (the exact stuck-instance-bucket bug② this feature closes).
      if (vm.react.turnActive) {
        if (sessionId && vm.react.turnSessionId !== vm.turnSessionId) {
          this._commitChannel(ch, { turnSessionId: vm.turnSessionId });
        }
        return;
      }
      vm.turnActiveSince = Date.now();
      clearTimeout(vm.turnStaleTimer);
      vm.turnStaleTimer = setTimeout(() => this._checkTurnActiveStale(ch), TURN_ACTIVE_STALE_MS);
      this._commitChannel(ch, { turnActive: true, isStreaming: true, turnSessionId: vm.turnSessionId || null });
      return;
    }
    if (!vm.react.turnActive) return; // idempotent
    vm.turnActiveSince = null;
    vm.turnSessionId = null;
    clearTimeout(vm.turnStaleTimer);
    vm.turnStaleTimer = null;
    clearTimeout(vm.streamingOffTimer);
    vm.streamingOffTimer = null;
    this._commitChannel(ch, { turnActive: false, isStreaming: false, turnSessionId: null });
  };

  // Staleness escape for the turn-level flag, self-rescheduling: fires only when the
  // turn has produced NEITHER API activity NOR any turn-level frame for
  // TURN_ACTIVE_STALE_MS — the signature of a lost Stop POST / killed PTY / dead
  // server. While the flag is legitimately up, the server's TURN_ACTIVE_HEARTBEAT
  // (PTY: ~10s turn_active re-broadcast; SDK: requires_action/session frames) keeps
  // refreshing `turnSignalTs`, so long silent local tools (Bash builds/tests) are
  // NOT killed; only a genuinely signal-dead turn is. Re-arms itself because no
  // further streaming_status frame may ever arrive.
  _checkTurnActiveStale = (channel = null) => {
    const ch = channel || this._channels.getRendered();
    const vm = (ch && ch.vm) || this._localVm;
    if (!vm.react.turnActive) return;
    const silentFor = Date.now() - (vm.turnSignalTs || 0);
    if (vm.turnActiveSince && silentFor > TURN_ACTIVE_STALE_MS) {
      console.warn('[turn-active] no turn-end signal and no turn-level activity for 30s — clearing stale loading flag');
      this._applyTurnActive(false, ch);
      return;
    }
    clearTimeout(vm.turnStaleTimer);
    vm.turnStaleTimer = setTimeout(() => this._checkTurnActiveStale(ch), TURN_ACTIVE_STALE_MS);
  };

  // SDK-mode session state (idle/running/requires_action), lifted from ChatView's
  // terminal-WS dispatch. Anything non-idle means the turn is still in flight
  // (requires_action = waiting on approval/question — also "not done").
  handleSdkSessionState = (state, meta) => {
    // Multi-workspace guard: compare by WORKSPACE (frame cwd vs viewed project), not
    // by wire sessionId — the viewed workspace's active SDK session legitimately
    // differs from attachedSid (a /resume-attached historical session), and the
    // attachedSid comparison would drop the viewed workspace's own frames whenever
    // the two diverge. Unknown-state frames are treated as idle-safe: only the two
    // known active states light the spinner.
    if (meta?.cwd) {
      // viewed is a SANITIZED project key (server projectKeyForCwd); compare against the
      // frame's cwd sanitized the same way or a space/CJK workspace drops its own frames.
      const viewed = this.state.viewedProject || this.state.projectName || '';
      const frameProj = projectKeyFromCwd(meta.cwd);
      if (viewed && frameProj && frameProj !== viewed) return; // background workspace's frame
    }
    // Same-basename instance guard: the 10s turn heartbeat re-broadcasts the state of the
    // OWNING instance only — without this a sibling instance's heartbeat keeps a bound
    // viewer's spinner/Stop lit even though its own twin is idle. The effective viewed
    // instance mirrors the resume-switch derivation (viewedInstance, else bound twin).
    if (meta?.instanceKey) {
      const viewedName = this.state.viewedProject || this.state.projectName || '';
      const effectiveInstance = this.state.viewedInstance
        || (viewedName === this.state.projectName ? (this.state.boundInstance || this._boundInstance || null) : null);
      if (effectiveInstance && meta.instanceKey !== effectiveInstance) return; // a sibling instance's frame
    }
    // Turn-epoch guard: session_state_changed carries no turn id of its own, so a
    // frame that settles the PREVIOUS turn (late idle, or a heartbeat flushed before
    // the server saw the new push) can arrive after this turn started. The server
    // stamps every frame with the turn's wall-clock start; an older stamp can never
    // belong to the current turn and is dropped. Absent stamp (old server) → today's
    // behavior. (sdk-session-state is a rendered-scope signal, so the guard lives on
    // the rendered channel's vm, same as _applyTurnActive's default target.)
    const epoch = Number.isFinite(meta?.turnStartedAt) ? meta.turnStartedAt : null;
    if (epoch != null && epoch > 0) {
      const vm = this._renderedVm();
      if (epoch < (vm.sdkTurnStartedAt || 0)) return; // stale frame from an older turn
      vm.sdkTurnStartedAt = epoch;
    }
    this._applyTurnActive(state === 'running' || state === 'requires_action');
  };

  // ─── 模式切换 ──────────────────────────────────────────

  handleWorkspaceLaunch = ({ projectName, path, instanceKey } = {}) => {
    this._isLocalLog = false;
    this._localLogFile = null;
    // forceNew launch (file explorer "New Workspace (Session)" on the current root):
    // the response carries the fresh instance's key — pin the view to THAT process.
    // A name-only attach 409s ("ambiguous") once a same-cwd twin exists, so the pin
    // path skips it and attaches by instanceKey via handleActivateChip instead.
    const pinInstance = typeof instanceKey === 'string' && instanceKey ? instanceKey : null;
    // Multi-PTY: the launch route's spawnClaude already makes the new project the
    // active PTY, but under concurrent spawns the LAST completed spawn wins — this
    // explicit attach re-anchors to the project the user just picked, whichever
    // order the spawns landed in. Idempotent.
    if (projectName && !pinInstance) attachMainPty(projectName);
    const ch = this._channels.getRendered();
    const vm = (ch && ch.vm) || this._localVm;
    // 切 project：清掉旧 project 残留的 /clear optimistic 30s timer，避免延迟到新 project 触发。
    if (vm.clearOptimisticTimer) {
      clearTimeout(vm.clearOptimisticTimer);
      vm.clearOptimisticTimer = null;
    }
    this._commitChannel(ch, { contextBarLocked: false, contextBarOptimistic: false });
    this._boundInstance = null;
    this._boundInstanceKey = null;
    this.setState({
      boundInstance: null,
      workspaceMode: false,
      projectName,
      projectDisplayName: projectDisplayName(path, projectName),
      // Do NOT force a view: keep the user's CURRENT display prefs (user-pinned 2026-10-06).
      // The old hard `viewMode:'chat'` yanked a user in 'raw' view back to chat on every
      // workspace launch. cliMode:true is kept (a launched claude project needs the CLI
      // surface); viewMode is a pure display pref and must be inherited.
      cliMode: true,
      // Do NOT force-close the terminal panel: a workspace (re)launch keeps the user's CURRENT
      // terminal-visibility preference (user-pinned 2026-10-06). The old hard `terminalVisible:
      // false` collapsed the panel the user had open for no reason.
      // A workspace (re)launch is an authoritative switch to the NEW bound project — clear any
      // parallel-project / instance view so no departing-view state lingers into it.
      viewedProject: null,
      viewedInstance: null,
      attachedSid: null,
    });
    // New bound project — drop the persisted workspace so a refresh lands on it.
    clearViewedWorkspace();
    if (pinInstance) {
      // Land the view on the process this launch created: handleActivateChip re-scopes
      // the SSE with ?project=&instance=, persists the viewed workspace, and owns the
      // only cold activation — skip the launch-rebind branch below (no second activation).
      // One-shot marker for _onWorkspaceStarted: the route broadcasts workspace_started
      // before ending the HTTP response, but cross-connection ordering is not guaranteed;
      // a late same-name frame must not unpin this view.
      // One-shot marker for _onWorkspaceStarted: the route broadcasts workspace_started
      // before ending the HTTP response, but cross-connection ordering is not guaranteed;
      // a late same-name frame must not unpin this view. Self-expires with the TTL — in
      // the common frame-first ordering nothing consumes it, and it must not linger to
      // swallow an unrelated same-project launch from another client.
      this._recentLaunchPin = { project: projectName || '', instanceKey: pinInstance, path: (typeof path === 'string' && path) || null, at: Date.now() };
      setTimeout(() => {
        if (this._recentLaunchPin && this._recentLaunchPin.instanceKey === pinInstance) this._recentLaunchPin = null;
      }, 15000);
      this.handleActivateChip({ project: projectName, instanceKey: pinInstance, cwd: path }, { blankView: true });
      return;
    }
    // Post-stop relaunch (review P1): after workspace_stopped's closeAll there
    // is NO channel left — the server-side workspace_started replay would have
    // no connection to arrive on and the panel would stay blank until refresh.
    // Rebuild the bound channel whenever (a) nothing is rendered, or (b) the
    // rendered channel is scoped to a DIFFERENT project (its server-side stamp
    // can't have followed the launch's rebind, so it would sit on a dead view).
    // A live BOUND channel (normal launch) is left exactly as-is (server replays onto it).
    const rendered = this._channels.getRendered();
    const renderedIsBound = rendered && rendered.key === 'bound';
    if (!rendered || !renderedIsBound) {
      this._activateScope({ sid: null, project: null, instance: null }, { reason: 'launch-rebind' });
    }
  };

  handleReturnToWorkspaces = () => {
    fetch(apiUrl('/api/workspaces/stop'), { method: 'POST' })
      .then(() => {
        const ch = this._channels.getRendered();
        this._teardownTransientLiveState(ch);
        this._rebuildRequestIndex([]);
        if (ch) ch.vm.currentStableId = null; // same as workspace_started: clear the old session id so lazy-lock can't misfire
        // Returned to the workspace list (no bound project) — drop the persisted workspace.
        clearViewedWorkspace();
        this._boundInstance = null;
        this._boundInstanceKey = null;
        this._commitChannel(ch, {
          requests: [],
          mainAgentSessions: [],
          pinnedStableId: null,
          selectedIndex: null,
          streamingLatest: null,
          contextBarLocked: false,
          isStreaming: false,
          turnActive: false, // new workspace/view owns its own turn state
          turnSessionId: null, // the departing turn's sid must never ride the switch
        });
        this.setState({
          boundInstance: null,
          workspaceMode: true,
          projectName: '',
          projectDisplayName: '',
          attachedSid: null, // switching projects is an authoritative boundary: force-detach any attach
          viewedProject: null,
          viewedInstance: null,
        });
      })
      .catch(() => {});
    // Back on the workspace list (no bound session) — reload the global proxy view.
    this._loadProxyProfiles(null);
  };

  // ─── Proxy Profile ─────────────────────────────────────

  // The instanceKey of the currently-viewed session (SDK). viewedInstance wins; on the
  // bound view falls back to the server's resolved bound instance — but ONLY in SDK mode
  // (a PTY "instance" must not be session-scoped: PTY keeps the legacy global behavior).
  // null only when there's no resolvable SDK instance — callers then degrade to global.
  _proxyInstanceKey = () => {
    if (this.state.sdkMode !== true) return null;
    const vi = this.state.viewedInstance;
    if (typeof vi === 'string' && /^ccv-[0-9a-f]+$/.test(vi)) return vi;
    const vp = this.state.viewedProject;
    if (!vp || vp === this.state.projectName) {
      const bi = this._boundInstanceKey || this.state.boundInstance || this._boundInstance;
      if (typeof bi === 'string' && /^ccv-[0-9a-f]+$/.test(bi)) return bi;
    }
    return null;
  };

  // Fetch proxy profiles, optionally resolved for a specific session instance. Pass an
  // instanceKey to resolve that session's view, `null` to force the bound-view (workspace
  // effective) value, or omit to follow the current view via _proxyInstanceKey(). A sequence
  // guard prevents a slower earlier response from clobbering a newer view's result. Loads for
  // the SAME resolved key as the previous call are skipped — callers on a recurring poll (the
  // 5s live-projects report) stay cheap; use force to bypass (explicit reloads after a write or
  // a workspace migration, where the same key must be re-read).
  _loadProxyProfiles = (instanceKey = this._proxyInstanceKey(), { force = false, onData = null } = {}) => {
    if (!force && instanceKey === this._lastProxyViewKey) return;
    this._lastProxyViewKey = instanceKey;
    const seq = ++this._proxyLoadSeq;
    const q = instanceKey ? `?instanceKey=${encodeURIComponent(instanceKey)}` : '';
    fetch(apiUrl('/api/proxy-profiles' + q))
      .then(res => res.json())
      .then(data => {
        if (!data.profiles || seq !== this._proxyLoadSeq) return;
        if (onData) onData(data);
        this.setState({
          proxyProfiles: data.profiles,
          activeProxyId: data.active || 'max',
          defaultConfig: data.defaultConfig || null,
          ...(data.roles ? { proxyRoles: data.roles } : {}),
          ...(typeof data.officialDefault === 'boolean' ? { proxyOfficialDefault: data.officialDefault } : {}),
        });
      })
      .catch(() => { });
  };

  handleProxyProfileChange = (data) => {
    const body = { ...data };
    // Session scope: bind the change to the currently-viewed session. PTY / no resolvable
    // instance degrades to 'global' (behavior identical to before this feature).
    if (body.scope === 'session') {
      const key = this._proxyInstanceKey();
      if (key) body.instanceKey = key;
      else body.scope = 'global';
    }
    // Return the promise so callers (e.g. "set as global default") can toast only on success.
    return fetch(apiUrl('/api/proxy-profiles'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then(r => r.json())
      .then((resp) => {
        // Merge roles per key (a single-key submit must not clear the other role). active/scope
        // always follow the server's resolution of the CURRENT view — re-fetch the effective
        // value rather than guessing from this POST's scope whether to adopt it.
        this.setState({
          proxyProfiles: data.profiles,
          ...(data.roles ? { proxyRoles: { ...this.state.proxyRoles, ...data.roles } } : {}),
        });
        this._loadProxyProfiles(undefined, { force: true });
        // A session switch applied in memory but not persisted (disk full / no perm / IM mode /
        // no instance) won't survive a restart — surface a one-line hint.
        if (resp?.scope === 'session' && resp?.persisted === false) {
          try { message.info(t('ui.proxy.sessionPickNotPersisted')); } catch { }
        }
      })
      .catch(() => { });
  };

  // Proxy retry config save: POST /api/retry-config (server writes retry-config.json
  // + watchFile hot-reload + pushes back via SSE). Optimistically update the local
  // retryConfig (the SSE retry_config event re-confirms it); roll back on failure.
  // Returns the POST Promise: resolves on success (SSE retry_config refreshes state);
  // on failure rolls back state + shows message.error, then rejects so the caller
  // (ProxyStatsModal / RetryConfigForm) can decide whether to keep the form open.
  handleRetryConfigChange = (config) => {
    const prev = this.state.retryConfig;
    this.setState({ retryConfig: config });
    return fetch(apiUrl('/api/retry-config'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config }),
    })
      .then((r) => {
        // Check HTTP status BEFORE .json(): a 4xx/5xx with a JSON body (the
        // server returns 400/403 + JSON on rejection) would otherwise let
        // r.json() resolve, skip the .catch, and leave the optimistic update
        // un-rolled-back while the form reports a false "saved".
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(() => { /* SSE retry_config refreshes state; nothing to do here */ })
      .catch((err) => {
        this.setState({ retryConfig: prev }); // roll back the optimistic update
        message.error(t('ui.retryConfig.saveFail'));
        throw err; // let the caller sense the failure (no false success, keep Modal open)
      });
  };

  // ─── 偏好设置 ──────────────────────────────────────────

  handleLangChange = () => {
    const lang = getLang();
    this.setState({ lang });
    this.context.updatePreferences({ lang });
  };

  handleCollapseToolResultsChange = (checked) => {
    // 单一真相源 = context;updatePreferences 内乐观 setState 即驱动重渲染。
    this.context.updatePreferences({ collapseToolResults: checked });
  };

  handleExpandThinkingChange = (checked) => {
    this.context.updatePreferences({ expandThinking: checked });
  };

  handleAutoApproveChange = (seconds) => {
    // 完全免审批 (-2) lifts the npm-publish hard gate — a dangerous tier that needs an
    // explicit second step no matter which surface it was picked from (quick menu or any
    // settings Select). Keep the confirm here in the shared handler rather than in the
    // quick-menu renderer so every entry point is covered (house convention:
    // handleDeleteLogs / handleResumeSession also confirm in the handler).
    if (seconds === AUTO_APPROVE_FULL && this.state.autoApproveSeconds !== AUTO_APPROVE_FULL) {
      Modal.confirm({
        title: t('ui.permission.autoApprove.fullConfirmTitle'),
        content: t('ui.permission.autoApprove.fullConfirmContent'),
        okText: t('ui.common.confirmYes'),
        okButtonProps: { danger: true },
        // Default focus on Cancel so a held/habitual Enter cannot confirm the risky tier.
        autoFocusButton: 'cancel',
        cancelText: t('ui.common.confirmCancel'),
        // zIndex above the quick-settings Popover (1030) so the dialog is never covered
        // by the still-open cascade menu (house precedent: ConfirmRemoveButton 1200).
        zIndex: 1200,
        onOk: () => {
          this.setState({ autoApproveSeconds: seconds });
          this.context.updatePreferences({ autoApproveSeconds: seconds });
        },
      });
      return;
    }
    this.setState({ autoApproveSeconds: seconds });
    this.context.updatePreferences({ autoApproveSeconds: seconds });
  };

  // 终端工具栏快捷设置菜单的 Plan 档位回调。稳定引用（类属性而非调用处内联箭头），
  // 避免 App/Mobile 每次 render 生成新闭包穿透 ChatView.shouldComponentUpdate。
  handlePlanAutoApproveChange = (seconds) => {
    this.handleApprovalPrefsChange({ planAutoApproveSeconds: seconds });
  };

  // 快捷设置菜单「问答题自动托管」档位回调。入参是 UI 档位（含 ASK_AUTO_ANSWER_OFF
  // sentinel=-1），落盘前经 askAutoAnswerPrefValue 转 null。稳定引用，理由同上。
  handleAskAutoAnswerChange = (uiValue) => {
    this.handleApprovalPrefsChange({ askAutoAnswerMinutes: askAutoAnswerPrefValue(uiValue) });
  };

  // ─── Approval modal: ChatView -> AppBase bubbling handlers ───────────────────────
  // Inject projectName from AppBase state so the modal chip / Notification body have
  // human-readable session context. ChatView itself doesn't track project name.
  _injectProjectName = (data, slot) => {
    if (!data) return data;
    const projectName = this.state.projectName || '';
    if (!projectName) return data;
    const innerKey = slot; // 'ptyPlan' | 'ask'
    if (data[innerKey] && data[innerKey].projectName === undefined) {
      return { ...data, [innerKey]: { ...data[innerKey], projectName } };
    }
    return data;
  };

  // Generic transition helper that mirrors a kind in/out of approvalGlobal AND wipes stale
  // dismissed entries for that kind. Used by both ask (static id reuse) and ptyPlan (timestamp ids
  // could repeat after long sessions). PTY plan and ask share the same dismiss-on-transition policy.
  //
  // Dismiss persistence across a WS blip: a reconnect replays sdk-plan-pending as null→value with
  // the SAME id. That must not reopen a modal the user minimised, so the wipe only runs when the
  // pending id actually CHANGES (a genuinely new plan) — not on a same-id re-bubble or a clear.
  // Tracked per kind in _lastApprovalKindId.
  _setApprovalKind = (kind, data) => {
    // View-switch synthetic clears arrive as { reason: 'view-switch' } so the wipe
    // policy can tell them apart from a real id → null clear (which must re-arm).
    // Only 'view-switch' is a synthetic clear: an unknown reason field on a real
    // payload must not silently null the pending approval (it would also fall into
    // the plain-clear branch of shouldWipeApprovalDismissal and wipe the dismissal).
    const reason = (data && typeof data === 'object' && data.reason === 'view-switch') ? 'view-switch' : null;
    const enriched = reason ? null : this._injectProjectName(data, kind);
    this.setState(prev => {
      const next = { ...prev.approvalGlobal };
      if (enriched) next[kind] = enriched;
      else next[kind] = null;
      const prevId = prev.approvalGlobal?.[kind]?.[kind]?.id ?? null;
      const nextId = enriched?.[kind]?.id ?? null;
      if (!shouldWipeApprovalDismissal(prevId, nextId, { reason })) {
        // Same id, both null, or a null→id transition (a genuinely new pending
        // has no dismissal to wipe, and a WS-reconnect replay of a minimised
        // plan must NOT be reopened): keep any existing dismissal untouched.
        return { approvalGlobal: next };
      }
      const dismissed = new Set(prev.approvalDismissedIds);
      let changed = false;
      for (const id of dismissed) {
        if (id.startsWith(`${kind}:`)) { dismissed.delete(id); changed = true; }
      }
      return changed
        ? { approvalGlobal: next, approvalDismissedIds: dismissed }
        : { approvalGlobal: next };
    });
  };

  handleApprovalAsk = (data) => this._setApprovalKind('ask', data);
  handleApprovalPtyPlan = (data) => this._setApprovalKind('ptyPlan', data);

  // Modal calls this when user presses ESC / clicks backdrop. Pending state untouched — only UI hides.
  handleApprovalDismiss = (kind, id) => {
    if (!kind || !id) return;
    this.setState(prev => {
      const next = new Set(prev.approvalDismissedIds);
      next.add(`${kind}:${id}`);
      return { approvalDismissedIds: next };
    });
  };

  // Bell / chip click reopens minimised modal — clear all dismissed entries currently pending.
  handleApprovalReopen = () => {
    this.setState({ approvalDismissedIds: new Set() });
  };

  // Cross-tab jump (electron only). Renderer doesn't directly switch — main does it.
  handleApprovalJumpTab = (tabId) => {
    if (typeof window !== 'undefined' && window.tabBridge?.jumpToTab && tabId != null) {
      try { window.tabBridge.jumpToTab(tabId); } catch {}
    }
  };

  handleApprovalPrefsChange = (patch) => {
    // 同源 next：setState + POST body 都用同一个 next，避免 rapid toggle 下第二次 POST 读到 stale state 漏 patch
    const next = { ...this.state.approvalPrefs, ...patch };
    this.setState({ approvalPrefs: next });
    // 同步给 electron main 进程,maybeNotify 立即用新 notifyOnlyWhenHidden 决策。
    // voicePack 不发给 main —— renderer 自己播放，main 只关心 OS notification。
    try {
      const { voicePack: _omit, ...forIpc } = next;
      window.tabBridge?.setApprovalPref?.(forIpc);
    } catch (e) { console.warn('[approvalPref IPC] onChange sync failed:', e); }
    this.context.updatePreferences({ approvalModal: next });
  };

  // Deep-merge change handler for the voicePack subtree — patches `events` field-by-field
  // so e.g. updating only `events.askQuestion` doesn't drop the bindings for other events.
  // Uses the shared mergeVoicePackInto helper (single source of truth across hydrate /
  // server POST / this handler — review dedup).
  handleVoicePackChange = (patch) => {
    if (!patch || typeof patch !== 'object') return;
    const nextVP = mergeVoicePackInto(this.state.approvalPrefs?.voicePack, patch);
    const nextPrefs = { ...this.state.approvalPrefs, voicePack: nextVP };
    this.setState({ approvalPrefs: nextPrefs });
    // SettingsContext.updatePreferences 是顶层浅 merge — 必须带完整 approvalModal，否则会把
    // modalEnabled / soundEnabled / notifyOnlyWhenHidden 抹成 undefined（直到下次 GET 才回来）。
    this.context.updatePreferences({ approvalModal: nextPrefs });
  };

  // 合并开关「审批提示音」的统一入口：原子地双写 soundEnabled + voicePack.enabled。
  // updatePreferences patch 带完整 next（含 voicePack.events / volume），因为 SettingsContext 是
  // 顶层浅 merge — 若只传 voicePack:{enabled} 会擦掉 events，AskTimeoutCountdown 与 ChatView SDK
  // 直接读 ctx.approvalModal.voicePack.events 立即变 undefined 致静音。
  // unlockAudio 在用户手势内立即调用，绕过移动浏览器的 autoplay policy（onChange 是 trusted gesture）。
  handleApprovalSoundToggle = (checked) => {
    if (checked) {
      try { unlockAudio(); } catch (e) { /* 内部已 try/catch，理论上 unreachable */ }
    }
    const prev = this.state.approvalPrefs;
    const nextVP = { ...prev.voicePack, enabled: checked };
    const next = { ...prev, soundEnabled: checked, voicePack: nextVP };
    this.setState({ approvalPrefs: next });
    try {
      const { voicePack: _omit, ...forIpc } = next;
      window.tabBridge?.setApprovalPref?.(forIpc);
    } catch (e) { console.warn('[approvalPref IPC] sound toggle sync failed:', e); }
    this.context.updatePreferences({ approvalModal: next });
  };

  /**
   * 主题应用收口：state / <html data-theme> / localStorage 三处镜像同步。
   * 三个调用方（hydrate / urlTheme / handleThemeColorChange）行为差异收敛到 opts。
   *
   * 幂等：setAttribute 只在值变化时调用，避免唤醒 TerminalPanel MutationObserver
   *       重赋 xterm theme（80×24 cell 重算 1-3ms）。
   */
  _applyTheme = (value, opts = {}) => {
    const theme = value === 'light' ? 'light' : 'dark';
    const { persistPref = false, remountMermaid = false } = opts;
    if (this.state.themeColor !== theme) this.setState({ themeColor: theme });
    if (document.documentElement.getAttribute('data-theme') !== theme) {
      document.documentElement.setAttribute('data-theme', theme);
    }
    try { localStorage.setItem('ccv_themeColor', theme); } catch {}
    if (remountMermaid) reinitializeMermaid();
    if (persistPref) this.context.updatePreferences({ themeColor: theme });
  };

  handleThemeColorChange = (value) => {
    this._applyTheme(value, { persistPref: true, remountMermaid: true });
    // 切换主题后让终端获得焦点，便于用户看到 /theme 切换效果
    window.dispatchEvent(new CustomEvent('ccv-focus-terminal'));
  };

  /**
   * 整体显示缩放收口：state / 原生缩放(webFrame.setZoomFactor)/ localStorage 三处同步。
   * 仅 Electron 桌面生效——用真·原生缩放(等同浏览器 Cmd/Ctrl +/-),避开 CSS zoom 的坐标空间分裂。
   * 纯浏览器无 JS API 设原生缩放,该档位不渲染下拉而提示用户用浏览器快捷键,故 hasNativeZoom=false 时早返回。
   * @param {number} pct 目标百分比
   * @param {{persistPref?: boolean}} opts persistPref=true 时写回 preferences.json
   */
  _applyDisplayScale = (pct, opts = {}) => {
    // 「显示大小」仅 Electron 桌面有效——经 webFrame.setZoomFactor 做真·原生缩放(不再用 CSS zoom,
    // 后者会引发 Chromium 128 标准化 zoom 的坐标空间分裂)。纯浏览器无法用 JS 设原生缩放,该档位
    // 不渲染下拉、改提示用户用浏览器快捷键,故这里直接早返回。
    if (!hasNativeZoom) return;
    const { persistPref = false } = opts;
    const scale = snapToPreset(pct);
    if (this.state.displayScale !== scale) this.setState({ displayScale: scale });
    try { window.tabBridge.setZoomFactor(scale / 100); } catch {}
    try { localStorage.setItem('ccv_displayScale', String(scale)); } catch {}
    if (persistPref) this.context.updatePreferences({ displayScale: scale });
  };

  handleDisplayScaleChange = (pct) => {
    this._applyDisplayScale(pct, { persistPref: true });
  };

  // 全局键盘缩放:Cmd/Ctrl + "+"/"-" 步进,Cmd/Ctrl + 0 复位 100%。
  // 行为对齐 Chrome —— 即便焦点在输入框内也生效。stored ref 以便 unmount 卸载。
  _onScaleKeydown = (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    if (isMobile && !isPad) return;
    const key = e.key;
    const code = e.code;
    let next = null;
    if (key === '=' || key === '+' || code === 'NumpadAdd') {
      next = stepPreset(this.state.displayScale, +1);
    } else if (key === '-' || key === '_' || code === 'NumpadSubtract') {
      next = stepPreset(this.state.displayScale, -1);
    } else if (key === '0' || code === 'Numpad0') {
      next = 100;
    }
    if (next === null) return;
    e.preventDefault();
    this.handleDisplayScaleChange(next);
  };

  handleLogDirChange = (value) => {
    if (!value || typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    this.setState({ logDir: trimmed });
    // logDir 服务端可能 normalize 后回写,read response.logDir 覆盖本地
    this.context.updatePreferences({ logDir: trimmed }).then(data => {
      if (data && data.logDir) this.setState({ logDir: data.logDir });
    });
  };

  // Global Settings "Workspace launch directory": an empty input CLEARS the override (server
  // reverts to CCV_WORKSPACES_ROOT env or the default ~/cc-viewer-workspaces); a non-empty path
  // must already exist and passes the same sensitive/root/ownership validation server-side.
  // The server canonicalizes (realpath) and may reject with a validation error — the echoed
  // workspacesRoot/workspacesRootEffective are the source of truth, so read them back.
  handleWorkspacesRootChange = (value) => {
    const trimmed = (typeof value === 'string' ? value : '').trim();
    this.setState({ workspacesRoot: trimmed });
    this.context.updatePreferences({ workspacesRoot: trimmed ? trimmed : null }).then(data => {
      if (!data) {
        // Server rejected the path (422 — non-existent / not absolute / sensitive). Surface
        // the failure and re-sync the input to the server's value instead of leaving the
        // rejected path displayed as if configured (mirrors _saveClaudeExecutable).
        message.error(t('ui.workspacesRoot.saveFailed'));
        this.context.refreshPreferences?.();
        return;
      }
      this.setState({
        workspacesRoot: typeof data.workspacesRoot === 'string' ? data.workspacesRoot : '',
        workspacesRootEffective: typeof data.workspacesRootEffective === 'string' ? data.workspacesRootEffective : '',
      });
    });
  };

  handleShowFullToolContentChange = (checked) => {
    this.context.updatePreferences({ showFullToolContent: checked });
  };

  handleMinimalChatChange = (checked) => {
    this.context.updatePreferences({ minimalChat: checked });
  };

  handleFilterIrrelevantChange = (checked) => {
    const newShowAll = !checked;
    const newFiltered = visibleRequests(this.state.requests, newShowAll);
    this._commitChannel(this._channels.getRendered(), {
      selectedIndex: newFiltered.length > 0 ? newFiltered.length - 1 : null,
    });
    this.setState({ showAll: newShowAll });
    this.context.updatePreferences({ filterIrrelevant: checked });
  };

  // ─── 日志管理 ──────────────────────────────────────────

  // 集中构造 /api/local-logs URL：打开弹窗 / 刷新统计 / 删除后 / 翻页这几处 refetch 都经此
  // helper（apiUrl 的 token 追加已正确处理已有 ?）。1.7.0 起列表恒为 v2 会话，
  // 且走服务端分页：只取 currentProject 的当前页（LOG_PAGE_SIZE 条/页）。
  // 查看非活动项目（logViewProject 非空且≠currentProject）时拼 ?project= 切换目标。
  _localLogsUrl(page = this.state.localLogsPage) {
    const { logViewProject, currentProject } = this.state;
    const proj = (logViewProject && logViewProject !== currentProject)
      ? `&project=${encodeURIComponent(logViewProject)}` : '';
    return apiUrl(`/api/local-logs?page=${page}&pageSize=${LOG_PAGE_SIZE}${proj}`);
  }

  handleImportLocalLogs = () => {
    // 打开弹窗总是回到「活动项目」视图（logViewProject 重置），重新拉第 1 页。
    this.setState({ importModalVisible: true, localLogsLoading: true, localLogsPage: 1, logViewProject: '' }, () => {
      // setState is async: _localLogsUrl reads logViewProject from state, so
      // the fetches must run in the callback or they would request the
      // PREVIOUSLY viewed project (same one-round-delay class as
      // handleLogsProjectChange; reachable when the migration completes while
      // the modal is open on a non-active project).
      this._fetchV2Logs(1);
      if (this.state.logView === 'v1') this._fetchV1Logs();
    });
    this._startWireV2ConvertPoll();
  };

  // v2 view: fetch one page of the current project's sessions. Server-side
  // paginated — only this page's sessions are summarized (rest ride the row
  // cache), so opening / paging / post-delete refetch all stay cheap.
  // 注意：不得用响应的 _currentProject 覆盖全局 currentProject —— _currentProject
  // 永远是「活动项目」，而查看项目由 logViewProject 自持；覆盖会让「查看项目 A」
  // 污染全局 currentProject（Sidebar / v1 key / 迁移计数连锁错乱）。
  _fetchV2Logs = (page) => {
    fetch(this._localLogsUrl(page))
      .then(res => {
        // Non-2xx (e.g. 400 invalid project) returns an {error} body — treat as
        // failure so we don't silently normalize it into an empty list.
        if (!res.ok) throw new Error(`local-logs ${res.status}`);
        return res.json();
      })
      .then(data => {
        const { _allProjects, _unmigratedV1Count, _unmigratedV1Bytes, _v1FileCount, items, total } = data;
        this.setState({
          localLogs: Array.isArray(items) ? items : [],
          localLogsTotal: total || 0,
          localLogsPage: page,
          allLogProjects: Array.isArray(_allProjects) ? _allProjects : [],
          localLogsLoading: false,
          unmigratedV1Count: _unmigratedV1Count || 0,
          unmigratedV1Bytes: _unmigratedV1Bytes || 0,
          v1FileCount: _v1FileCount || 0,
        });
      })
      .catch(() => {
        this.setState({ localLogs: [], localLogsTotal: 0, localLogsLoading: false });
      });
  };

  handleLogPageChange = (page) => {
    this.setState({ localLogsLoading: true });
    this._fetchV2Logs(page);
  };

  // 弹窗项目切换：设置「正在查看的项目」，重置分页/多选后重新拉第 1 页。
  // currentProject（活动项目）不动。v1 视图数据是全量 grouped，切 key 即可，无需 refetch。
  handleLogsProjectChange = (project) => {
    this.setState({
      logViewProject: project,
      localLogsPage: 1,
      localLogs: [],
      localLogsTotal: 0,
      localLogsLoading: true,
      selectedLogs: new Set(),
    }, () => {
      // setState is async: _localLogsUrl reads logViewProject from state, so
      // the fetch must run in the callback or it would request the PREVIOUS
      // project's list (the one-round-delay bug).
      if (this.state.logView !== 'v1') this._fetchV2Logs(1);
    });
  };

  // v1 view data — fetched lazily on entering the view (and on refreshes while
  // in it), never as part of the default modal open.
  _fetchV1Logs = () => {
    fetch(apiUrl('/api/local-logs?view=v1'))
      .then(res => {
        if (!res.ok) throw new Error(`local-logs?view=v1 ${res.status}`);
        return res.json();
      })
      .then(data => {
        const { _currentProject, ...logs } = data;
        this.setState({ localLogsV1: logs });
      })
      .catch(() => this.setState({ localLogsV1: {} }));
  };

  // Switch between the v2 (default) and v1 (legacy files) views of the logs
  // modal. Selection is view-scoped — clear it so a hidden row can't be deleted.
  handleSetLogView = (view) => {
    this.setState({ logView: view, selectedLogs: new Set() });
    if (view === 'v1') this._fetchV1Logs();
  };

  // wire-v2 S8: poll the resident migration task while the modal is open. The
  // task itself is server-side and survives the modal (and the browser); the
  // poll is pure presentation. A done-transition refreshes the list once.
  _fetchWireV2Convert = () => {
    fetch(apiUrl('/api/wire-v2-convert'))
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!data) return;
        const prev = this.state.wireV2Convert;
        const wasActive = !!(prev && (prev.running || (prev.state && (prev.state.status === 'running' || prev.state.status === 'verifying'))));
        const isActive = !!(data.running || (data.state && (data.state.status === 'running' || data.state.status === 'verifying')));
        this.setState({ wireV2Convert: data });
        if (wasActive && !isActive && data.state && data.state.status === 'done' && this.state.importModalVisible) {
          this.handleImportLocalLogs(); // migration finished while watching — show the result
        }
      })
      .catch(() => { });
  };

  _startWireV2ConvertPoll = () => {
    this._fetchWireV2Convert();
    if (this._wireV2ConvertTimer) return;
    this._wireV2ConvertTimer = setInterval(this._fetchWireV2Convert, 2000);
  };

  _stopWireV2ConvertPoll = () => {
    if (this._wireV2ConvertTimer) {
      clearInterval(this._wireV2ConvertTimer);
      this._wireV2ConvertTimer = null;
    }
  };

  handleStartWireV2Convert = () => {
    fetch(apiUrl('/api/wire-v2-convert'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start' }),
    })
      .then(res => res.json())
      .then(data => {
        if (data && data.error) throw new Error(data.error);
        message.success(t('ui.wireV2ConvertStarted'));
        this._fetchWireV2Convert();
      })
      .catch((err) => {
        reportSwallowed('fetch.wire-v2-convert', err);
        message.error(String(err?.message || err));
      });
  };

  handleStopWireV2Convert = () => {
    fetch(apiUrl('/api/wire-v2-convert'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'stop' }),
    })
      .then(res => res.json())
      .then(() => this._fetchWireV2Convert())
      .catch((err) => reportSwallowed('fetch.wire-v2-convert', err));
  };

  // 1.7.0 P2 迁移引导弹窗：立即迁移 = 启动常驻转换任务并打开日志弹窗看进度；
  // 暂不 = 关闭（勾选「不再提醒」则持久化偏好；continued 场景服务端会再次提示）。
  handleMigrateNow = () => {
    this.setState({ migratePromptVisible: false });
    this.handleStartWireV2Convert();
    // Progress UI lives in the modal's v1 view since 1.7.0 — open straight into it.
    this.handleSetLogView('v1');
    this.handleImportLocalLogs();
  };

  handleMigrateLater = (dontRemind) => {
    this.setState({ migratePromptVisible: false });
    if (dontRemind) {
      this.context.updatePreferences({ wireV2MigratePromptDismissed: true });
    }
  };

  handleCloseImportModal = () => {
    this._stopWireV2ConvertPoll();
    // Reset to the v2 view so a reopened modal always starts on the default list.
    this.setState({ importModalVisible: false, selectedLogs: new Set(), logView: 'v2', logViewProject: '' });
  };

  handleRefreshStats = () => {
    this.setState({ refreshingStats: true });
    fetch(apiUrl('/api/refresh-stats'), { method: 'POST' })
      .then(res => res.json())
      .then(data => {
        if (!data.ok) throw new Error(data.error || 'refresh failed');
        return fetch(this._localLogsUrl());
      })
      .then(res => {
        if (!res.ok) throw new Error(`local-logs ${res.status}`);
        return res.json();
      })
      .then(data => {
        const { _currentProject, _unmigratedV1Count, _unmigratedV1Bytes, _v1FileCount, items, total } = data;
        this.setState({
          localLogs: Array.isArray(items) ? items : [],
          localLogsTotal: total || 0,
          refreshingStats: false,
          unmigratedV1Count: _unmigratedV1Count || 0,
          unmigratedV1Bytes: _unmigratedV1Bytes || 0,
          v1FileCount: _v1FileCount || 0,
        });
        message.success(t('ui.refreshStatsSuccess'));
      })
      .catch(() => {
        // Reset both spinners — a failed refresh must not leave the list stuck
        // in its loading state.
        this.setState({ refreshingStats: false, localLogsLoading: false });
        message.error(t('ui.refreshStatsFailed'));
      });
  };

  renderLogTable(logs, mobile) {
    // v2 view is server-side paginated: the pager drives _fetchV2Logs. v1 view
    // keeps the legacy unpaged grouped list (localLogsV1), pagination=false.
    const isV2 = this.state.logView === 'v2';
    const total = this.state.localLogsTotal;
    // Gate explicitly instead of antd's hideOnSinglePage: during a project
    // switch localLogsTotal is stale for one render, so a prop-based gate
    // flickers the pager; here a single page of results never renders a pager
    // (incl. the "N items" total) at all.
    const pagination = isV2 && total > LOG_PAGE_SIZE ? {
      current: this.state.localLogsPage,
      pageSize: LOG_PAGE_SIZE,
      total,
      onChange: this.handleLogPageChange,
      showSizeChanger: false,
      showTotal: (n) => t('ui.logsTotal', { total: n }),
      size: 'small',
    } : false;
    return (
      <LogTable
        logs={logs}
        mobile={mobile}
        selectedLogs={this.state.selectedLogs}
        onToggleSelect={this.handleToggleLogSelect}
        onOpenLog={this.handleOpenLogFile}
        onDownloadLog={this.handleDownloadLogFile}
        pagination={pagination}
      />
    );
  }

  handleToggleLogSelect = (file, checked) => {
    this.setState(prev => {
      const selectedLogs = new Set(prev.selectedLogs);
      if (checked) selectedLogs.add(file);
      else selectedLogs.delete(file);
      return { selectedLogs };
    });
  };

  handleDeleteLogs = () => {
    const { selectedLogs } = this.state;
    if (selectedLogs.size === 0) return;

    Modal.confirm({
      title: t('ui.deleteLogs'),
      content: t('ui.deleteLogsConfirm', { count: selectedLogs.size }),
      okText: t('ui.deleteLogs'),
      okButtonProps: { danger: true },
      cancelText: t('ui.cancel'),
      onOk: () => {
        const files = [...selectedLogs];
        fetch(apiUrl('/api/delete-logs'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ files }),
        })
          .then(res => res.json())
          .then(data => {
            if (data.results) {
              const deleted = data.results.filter(r => r.ok).length;
              const failed = data.results.filter(r => r.error).length;
              if (deleted > 0) message.success(t('ui.deleteSuccess', { count: deleted }));
              if (failed > 0) message.error(t('ui.deleteFailed', { count: failed }));
              this.setState({ selectedLogs: new Set() });
              // 留在当前查看的项目（logViewProject 不变），只重拉当前页；
              // 不调 handleImportLocalLogs()——它会把 logViewProject 重置回活动项目。
              if (this.state.logView === 'v1') this._fetchV1Logs();
              else this._fetchV2Logs(this.state.localLogsPage);
            }
          })
          .catch(() => message.error('Delete failed'));
      },
    });
  };

  handleOpenLogFile = async (file) => {
    // 优先使用当前 URL 的 token（远程访问时已有）；本地访问时从 /api/local-url 获取带 token 的基础 URL
    let base = `${window.location.protocol}//${window.location.host}${getBasePath()}`;
    let token = new URLSearchParams(window.location.search).get('token');
    if (!token) {
      try {
        const r = await fetch(apiUrl('/api/local-url'));
        if (r.ok) {
          const data = await r.json();
          if (data.url) { base = data.url.split('?')[0]; token = new URL(data.url).searchParams.get('token'); }
        }
      } catch {}
    }
    const tokenParam = token ? `&token=${encodeURIComponent(token)}` : '';
    window.open(`${base}?logfile=${encodeURIComponent(file)}${tokenParam}`, '_blank');
    this.setState({ importModalVisible: false });
  };

  handleDownloadLogFile = (file) => {
    // v2 sessions are folders → download the lossless session-dir zip
    // (`format=raw`). v1 `.jsonl` keeps the rebuilt-stream default unchanged.
    const raw = file.startsWith('v2:') ? '&format=raw' : '';
    const url = apiUrl(`/api/download-log?file=${encodeURIComponent(file)}${raw}`);
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  // ─── 恢复会话 ──────────────────────────────────────────

  _finishLocalLoad = (entries, fileNames) => {
    if (entries.length === 0) {
      message.error(t('ui.noLogs'));
      this._commitChannel(null, { fileLoading: false, fileLoadingCount: 0 });
      return;
    }
    const normalized = normalizeV2Entries(entries);
    this.animateLoadingCount(normalized.length, () => {
      this._batchSlim(normalized);
      // Local-log mode renders the dedicated local vm — close every SSE channel
      // first so the local view is authoritative for every reader.
      for (const key of this._channels.keys()) {
        const ch = this._channels.get(key);
        if (ch) clearChannelTimers(ch.vm, {
          clearTimeout: (id) => clearTimeout(id),
          cancelAnimationFrame: (id) => cancelAnimationFrame(id),
        });
      }
      this._channels.closeAll();
      this._streamTransport?.closeAll();
      const { mainAgentSessions, filtered } = this._processEntries(normalized);
      this._isLocalLog = true;
      this._localLogFile = fileNames.length === 1 ? fileNames[0] : `${fileNames.length} files`;
      const vm = this._localVm;
      if (vm.streamingOffTimer) { clearTimeout(vm.streamingOffTimer); vm.streamingOffTimer = null; }
      this._commitChannel(null, {
        requests: normalized,
        selectedIndex: filtered.length > 0 ? filtered.length - 1 : null,
        mainAgentSessions,
        fileLoading: false,
        fileLoadingCount: 0,
      });
      this.setState({ importModalVisible: false });
    }, null);
  };

  // ─── 拖拽上传（App / Mobile 共享）─────────────────────────
  // 文件拖入窗口 → 上传 → 落入 pendingUploadPaths。子类用 _captureDropContext()/
  // _dispatchUploadedFiles() 两个 prototype 钩子定制分发（Mobile 按终端可见性分流）。
  _isInternalDrag = (e) => e.dataTransfer.types.includes('text/x-preset-reorder');

  _setDragZone = (zone) => {
    if (this.state.dragZone !== zone) this.setState({ dragZone: zone });
  };

  _resetDragFeedback = () => {
    if (this.state.isDragging || this.state.dragZone) {
      this.setState({ isDragging: false, dragZone: null });
    }
  };

  _onDragOver = (e) => {
    if (this._isInternalDrag(e)) return;
    // Keep internal moves out of external-upload feedback. This does not accept
    // a drop; the terminal/composer cancel their own dragover when eligible.
    if (e.dataTransfer.types.includes('text/x-internal-move')) {
      this._setDragZone(null);
      if (this.state.isDragging) this.setState({ isDragging: false });
      return;
    }
    // 指针位于 antd 弹层(Modal/Drawer,React 冒泡穿透 portal)上方:全局拖拽整体静默,
    // 由弹层自己(如 FileBrowserModal 的分区拖放)处理
    e.preventDefault();
    if (isOverModalPortal(e)) {
      this._setDragZone(null);
      if (this.state.isDragging) this.setState({ isDragging: false });
      return;
    }
    const overFileExplorer = e.target.closest && e.target.closest('[data-file-explorer]');
    if (overFileExplorer) {
      this._setDragZone(null);
      if (this.state.isDragging) this.setState({ isDragging: false });
      return;
    }
    // Mobile 沿用旧的全屏 overlay,不参与分区反馈
    if (isMobile) {
      if (!this.state.isDragging) this.setState({ isDragging: true });
      return;
    }
    // 桌面:只有悬停在响应区(data-drop-zone="chat" = 对话+终端)时才点亮对应遮罩;
    // 非响应区(页眉/请求列表等)无遮罩,且 drop 时被门禁拒收
    const overChat = e.target.closest && e.target.closest('[data-drop-zone="chat"]');
    this._setDragZone(overChat ? 'chat' : null);
  };

  _onDragLeave = (e) => {
    const layout = this._layoutRef.current;
    if (layout && !layout.contains(e.relatedTarget)) {
      this.setState({ isDragging: false, dragZone: null });
    }
  };

  _onDrop = (e) => {
    e.preventDefault();
    if (this._isInternalDrag(e)) return;
    this.setState({ isDragging: false, dragZone: null });
    // Internal file drops are consumed only by terminal/composer targets.
    if (e.dataTransfer.types.includes('text/x-internal-move')) return;
    const dragZone = this.state.dragZone;

    // 弹层上方的 drop 由弹层自己消费(或忽略),全局不参与
    if (isOverModalPortal(e)) return;
    // 桌面分区门禁:只有落在响应区(对话+终端)才接受;页眉/请求列表等区域静默拒收
    if (!isMobile && dragZone !== 'chat') return;
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    // drop 时刻同步捕获分发上下文（Mobile 需要 mobileTerminalVisible 的当时值，非上传完成后的值）
    const ctx = this._captureDropContext();
    // 拖拽上传在途占位:每文件登记 {id,name}(spinner-only,不建 objectURL 以免跨组件 revoke 竞态)。
    // ChatView 据 uploadingDrop 调谐占位 + 缓发,使图不漏发。
    const items = files.map(file => ({ id: `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: file.name }));
    this.setState(prev => ({ uploadingDrop: [...(prev.uploadingDrop || []), ...items] }));
    Promise.all(
      files.map(file =>
        uploadFileAndGetPath(file).then(path => ({ name: file.name, path }))
          .catch(err => { message.error(`${file.name}: ${err.message}`); return null; })
      )
    ).then(results => {
      // 关键顺序:先派发已 resolve 路径(落 pendingUploadPaths→pendingImages),再在同一 .then(同 tick,
      // React 批处理合并)清掉本批占位 —— 保证 ChatView 的 drain 重发在同一次渲染里读到已就绪的 pendingImages,
      // 不会出现「占位先清空、路径还没到 → drain 发出纯文字」的拖拽路径丢图竞态。
      this._dispatchUploadedFiles(results, ctx);
      const ids = new Set(items.map(i => i.id));
      this.setState(prev => ({ uploadingDrop: (prev.uploadingDrop || []).filter(d => !ids.has(d.id)) }));
    });
  };

  // 子类可 override（prototype 方法）。默认＝桌面行为：全落入 pendingUploadPaths。
  _captureDropContext() { return undefined; }

  _dispatchUploadedFiles(results) {
    const paths = results.filter(Boolean).map(r => `"${r.path}"`);
    if (paths.length > 0) {
      this.setState(prev => ({
        pendingUploadPaths: [...(prev.pendingUploadPaths || []), ...paths],
      }));
    }
  }

  handleUploadPathsConsumed = () => {
    this.setState({ pendingUploadPaths: [] });
  };

  // ─── 共享渲染辅助 ─────────────────────────────────────

  /** render() 前置计算，子类在 render 开头调用 */
  /** Wire v3 (V3.S3a): the request-list data source — metadata rows (adapted
   *  to list-item shape, memoized by rows-array reference) when the server
   *  announced wireV3 and rows have arrived; the legacy entries otherwise.
   *  EVERY selectedIndex-coupled call site must use this, not state.requests,
   *  or selection desynchronizes between the two shapes. */
  _listSource() {
    const rows = this.state.v2Rows;
    if (!this._wireV3 || !rows || rows.length === 0) return this.state.requests;
    // Adapt cache lives on the RENDERED channel's vm — a warm switch restores
    // the right rows→items mapping, never another scope's.
    const vm = this._renderedVm();
    if (vm.v3AdaptSource !== rows) {
      vm.v3AdaptSource = rows;
      vm.v3Adapted = rows.map(rowToListItem);
    }
    return vm.v3Adapted;
  }

  renderPrepare() {
    const { selectedIndex, showAll, fileLoading, fileLoadingCount, mainAgentSessions, viewMode } = this.state;
    const requests = this._listSource();
    const useRows = requests !== this.state.requests;
    const loss = this._renderedVm();

    // 过滤心跳请求
    if (this._filteredSource !== requests || this._filteredShowAll !== showAll) {
      this._filteredSource = requests;
      this._filteredShowAll = showAll;
      this._filteredRequests = visibleRequests(requests, showAll);
    }
    const filteredRequests = this._filteredRequests;

    // 增量 cache loss map — legacy path only: rows carry server-computed
    // cacheLoss inline (adapted items have no bodies for the client compute).
    if (useRows) {
      loss.cacheLossMap = new Map();
      loss.cacheLossLastMainAgent = null;
      loss.cacheLossProcessedCount = 0;
    } else {
      if (loss.cacheLossShowAll !== showAll) {
        loss.cacheLossShowAll = showAll;
        loss.cacheLossMap = new Map();
        loss.cacheLossLastMainAgent = null;
        loss.cacheLossProcessedCount = 0;
      }
      if (filteredRequests.length < loss.cacheLossProcessedCount) {
        loss.cacheLossMap = new Map();
        loss.cacheLossLastMainAgent = null;
        loss.cacheLossProcessedCount = 0;
      }
      if (filteredRequests.length > loss.cacheLossProcessedCount) {
        loss.cacheLossLastMainAgent = appendCacheLossMap(
          loss.cacheLossMap, filteredRequests,
          loss.cacheLossProcessedCount, loss.cacheLossLastMainAgent
        );
        loss.cacheLossProcessedCount = filteredRequests.length;
      }
    }

    const selectedRequest = selectedIndex !== null ? filteredRequests[selectedIndex] : null;

    // Wire v3 (V3.S5): deep consumers (ChatView bubbles, AppHeader stats and
    // prompts, team modal, tool-result maps) need entry bodies. On the rows
    // path those live in state.requests (assembler-built entries), NOT in the
    // adapted rows the list renders — hand them a separate filtered view.
    let deepRequests = filteredRequests;
    if (useRows) {
      if (this._deepSource !== this.state.requests || this._deepShowAll !== showAll) {
        this._deepSource = this.state.requests;
        this._deepShowAll = showAll;
        this._deepRequests = visibleRequests(this.state.requests, showAll);
      }
      deepRequests = this._deepRequests;
    }

    return {
      filteredRequests, deepRequests, selectedRequest, fileLoading, fileLoadingCount, mainAgentSessions, viewMode,
      // Sharding (2026-11): surfaced so App/Mobile can render the "load
      // earlier history" button (ChatView) without reaching into the channel
      // vm themselves.
      shards: loss.shards || { hasMore: false, oldestSeq: null, partIndex: 0 },
      shardLoading: !!loss.shardLoading,
      shardPrependCount: loss.shardPrependCount || 0,
    };
  }

  /** 工作区选择器渲染（PC/Mobile 共用） */
  renderWorkspaceMode() {
    return (
      <ConfigProvider theme={this.themeConfig}>
        <WorkspaceList onLaunch={this.handleWorkspaceLaunch} />
      </ConfigProvider>
    );
  }

  /** New-parallel-project picker modal (header [+] button; shared by PC/Mobile).
   *  onLaunch = handleWorkspaceLaunch: the server launches the picked project and
   *  the view switches to it; every other live project's process keeps running. */
  renderNewProjectModal() {
    return (
      <NewProjectModal
        open={this.state.newProjectOpen}
        onClose={this.handleCloseNewProject}
        onLaunch={this.handleWorkspaceLaunch}
        themeConfig={this.themeConfig}
      />
    );
  }

  /** Ant Design 主题配置 (dark/light)
   *
   * 历史尝试 `cssVar: true`（antd 5.14+）想砍 useToken/useGlobalCache 开销，但实测是性能
   * 负优化：trace3 vs trace2 显示 cssinjs 自身耗时 +170%，`flattenToken` +1426%，GC +56%，
   * 主线程 idle 从 16% 崩到 0.5%，dropped frames +64%。原因：启用 cssVar 后每个 token 多走
   * 一层 CSSVarRegister.path + flattenToken；4 处 ConfigProvider + 主题切换 + 大量 antd
   * 组件叠加，cache miss 路径被放大。antd 文档宣传的 20-35% 收益建立在「单 ConfigProvider
   * + 主题不切换」理想场景，本仓库不符合。结论：保持 hash style，不要开 cssVar。
   *
   * 引用稳定性：返回模块顶层冻结常量（LIGHT_THEME_CONFIG / DARK_THEME_CONFIG），
   * 主题不变时 React 每次 render 都拿到同一引用 → cssinjs useTheme useMemo 真正命中。
   */
  get themeConfig() {
    return this.state.themeColor === 'light' ? LIGHT_THEME_CONFIG : DARK_THEME_CONFIG;
  }
}

export default AppBase;

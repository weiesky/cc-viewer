import React from 'react';
import ReactDOM from 'react-dom';
import { Empty, Typography, Divider, Popover, Modal, message } from 'antd';
import ChatMessage from './ChatMessage';
import TerminalPanel, { uploadFileAndGetPath } from '../terminal/TerminalPanel';
import FileExplorer from '../files/FileExplorer';
import FileContentView from '../files/FileContentView';
import ImageViewer from '../viewers/ImageViewer';
import ImageLightbox from '../common/ImageLightbox';
import HtmlPreviewModal from '../common/HtmlPreviewModal';
import { ImagePlaceholderIcon } from '../common/ImagePlaceholder';
import GitChanges from '../git/GitChanges';
import GitDiffView from '../git/GitDiffView';
import ToolApprovalPanel from '../approval/ToolApprovalPanel';
import { getModelInfo, getEffectiveModel, resolveProducerModelInfo, AUTO_APPROVE_INSTANT, isInstantAutoApproveValue } from '../../utils/helpers';
import { formatPromptNavTime, formatHms } from '../../utils/formatters';
import { buildFullPromptIndex, shouldUseComposerPromptNav } from '../../utils/promptNav';
import { shouldUseComposerScheduleNav } from '../../utils/scheduleComposerNav';
import { IMAGE_REF_PLACEHOLDER } from '../../utils/userImageRefs';
import { getTeammateAvatar } from '../../utils/teammateAvatars';
import { resolveSubAgentIdentity, subAgentChatLabel, buildAgentToolUseMap } from '../../utils/activeAgents';
import { applyAvatarAnimationTargets } from '../../utils/avatarAnimationPostPass';
import { mergeToolRuns } from '../../utils/toolRunMerge';
import { buildResponseThinkingIndex, buildSessionThinkingDisplay, filterDisplayedResponseThinking } from '../../utils/responseThinking';
import { isCcvRetryPrompt } from '../../utils/ccvMarkers';
import { isSystemText, classifyUserContent, isMainAgent, isTeammate, resolveTeammateNames, extractDisplayText, isUltraplanText } from '@ccv/core/contentFilter';
import { extractQueuedPromptWireMessage, queuedPromptDisplayText } from '@ccv/core/queued-prompt';
import { queuedPromptsAfterIndex, queuedPromptsSignature } from './queuedPromptDisplay';
import { reconcileOptimisticQueueMessages, captureOptimisticQueueTextCounts } from './optimisticQueueMessage';
import { selectionInSingleAssistantQuoteRegion, selectionInSingleAssistantMarkdown, selectionPopupPosition, buildQuotePrefix, isSlashCommandText, truncateQuote } from './selectionQuote';
import { htmlToMarkdown } from '../../utils/markdownCopy';
import { classifyRequest, formatRequestTag, formatTeammateLabel } from '@ccv/core/requestType';
import { buildChunksForAnswer, buildBracketPasteSubmitChunks, BRACKET_PASTE_SUBMIT_SETTLE_MS } from '../../utils/ptyChunkBuilder';
import { isPlanApprovalPrompt, isDangerousOperationPrompt, pickPlanApproveOptionNumber } from '../../utils/promptClassifier';
import { resolvePlanAutoApproveTarget, sdkPlanMatchesView } from '../../utils/planAutoApprove';
import { startDeadlineCountdown } from '../../utils/deadlineCountdown';
import { reportSwallowed } from '../../utils/errorReport';
import { isImageFile } from '../../utils/commandValidator';
import { opensInFileViewer, getPreviewKind } from '../../utils/previewKind.js';
import { loadExpandedPaths, saveExpandedPaths } from '../../utils/fileExpandedPathsStorage';
import { createEmptyToolState, appendToolResultMap, cachedBuildToolResultMap, getToolResultCache, setToolResultCache, buildSubAgentResultMap, createEmptyGlobalIndexState, appendToGlobalToolResultIndex } from '../../utils/toolResultBuilder';
import { refreshCachedItemProp } from '../../utils/refreshCachedItemProp';
import { refreshResolvedModelInfo, healUnresolvedTeammateEntries, needsFullReqRescan } from '../../utils/identityHeal';
import { resolveBubbleProducerTs, getSessionStableId } from '../../utils/sessionManager';
import { terminalAnchor } from '../../utils/terminalAnchor';
import { isSafeAttachmentPath } from '../../utils/fileDragDrop';
import { TeamButton, TeamModal } from '../dashboard/TeamSessionPanel';
import { WorkflowButton, WorkflowRunsModal } from '../dashboard/WorkflowRunsPanel';
import { AgentLoopButton } from '../agentloop/AgentLoopButton';
import ScheduleNavButton from '../dashboard/ScheduleNavButton';
import UserPromptsModal from './UserPromptsModal';
import SnapLineOverlay from '../common/SnapLineOverlay';
import RoleFilterBar from './RoleFilterBar';
import ActiveAgentsBar from './ActiveAgentsBar';
import ChatInputBar, { resizeChatTextarea } from './ChatInputBar';
import ProxyChip from './ProxyChip';
import ProxyModal from '../settings/ProxyModal';
import WorkflowLiveHud from '../viewers/WorkflowLiveHud';
import TaskProgressHud from './TaskProgressHud';
import { applyFrame as applySdkTaskFrame, applySnapshot as applySdkTaskSnapshot, resetForSession as resetSdkTaskTrackerForSession, restoreFromStorage as restoreSdkTaskTrackerFromStorage } from '../../utils/sdkTaskTracker';
import PresetModal from '../terminal/PresetModal';
import ScheduleTaskModal from '../common/ScheduleTaskModal';
import ContextCompactionBar from './ContextCompactionBar';
import CompactionSettingsModal from '../common/CompactionSettingsModal';
import {
  COMPACTION_DEFAULTS,
  DEFAULT_COMPACTION_ITEM,
  FORCE_COMPACT_THRESHOLD_TOKENS,
  FORCE_COMPACT_CHECK_INTERVAL_MS,
  FORCE_COMPACT_COOLDOWN_MS,
  forceCompactTokens,
  isForceCompactLatched,
  normalizeCompactionConfig,
  buildCompactCommand,
  normalizeUsageReading,
  createTriggerState,
  resetTriggerState,
  markTurnStart,
  applyCheckpoint,
  markInjected,
  markExternalCompaction,
  markDeferred,
  markInjectFailed,
  markInjectBusy,
  markInjectRolledBack,
  assignCompactionIds,
  advanceTurn,
  TIMING_COUNTDOWN_MS,
} from '../../utils/contextCompaction';
import UltraPlanModal from '../terminal/UltraPlanModal';
import UltraplanPanel, { readUltraplanPopoverSize, ultraplanOverlayInnerStyle } from '../terminal/UltraplanPanel';
import UltraplanExpertManagerModal from '../terminal/UltraplanExpertManagerModal';
import { visibleExpertKeys } from '../../utils/ultraplanExperts';
import { TerminalWsContext } from '../terminal/TerminalWsContext';
import CustomUltraplanEditModal from '../terminal/CustomUltraplanEditModal';
import QueueEditModal from './QueueEditModal';
import { parseQueuedPromptForEdit, buildEditedQueueText, QUEUE_EDIT_MAX_LEN, summarizeQueuedPromptForDisplay } from '../../utils/queueEditDraft';
import { buildLocalUltraplan } from '../../utils/ultraplanTemplates';
import { Virtuoso } from 'react-virtuoso';
import { StickyBottomController } from '../../utils/stickyBottomController';
import { AskFlowController, ASK_KIND, LEGACY_ASK_PLACEHOLDER_ID } from './controllers/askFlowController';
import { UltraplanController } from '../../utils/ultraplanController';
import { shouldDeferSend, reduceUploading } from './uploadDeferLogic';
import { computeMessagesPending, healStalePendingIds, computeLrOwnership, filterLrContent, hasVisibleLrContent, collectLrAskQuestions, lrDuplicatesLastAssistant } from './interactionOwnership';
import { ScrollHighlightController } from './controllers/scrollHighlightController';
import { PermissionController } from './controllers/permissionController';
import { ToolFileChangeController } from './controllers/toolFileChangeController';
import { SplitDragController, TERMINAL_WIDTH_STORAGE_KEY, SIDEBAR_WIDTH_STORAGE_KEY } from './controllers/splitDragController';
import { PtyPromptController } from './controllers/ptyPromptController';
import { TERMINAL_CHAR_WIDTH, RESIZER_WIDTH_PX } from '../../utils/splitDragCalc';
import { isMobile, isIOS, isPad } from '../../env';
import { t } from '../../i18n';
import { apiUrl, withViewParams } from '../../utils/apiUrl';
import {
  CLOSED_SLASH_MENU, getSlashMenuContext, normalizeSdkCommands,
  buildSlashMenuModel, composeOutgoingText,
} from '../../utils/slashCommandMenu';
import { tryOpenWithSystem } from '../../utils/fileOpen';
import { checkPathsExist, dedupePaths, peekPathExists, MD_PATH_CANDIDATE_ATTR, MD_FILE_VERIFIED_ATTR } from '../../utils/mdCodePathVerify';
import { BUILTIN_PRESETS } from '../../utils/builtinPresets';
import defaultAvatarUrl from '../../img/default-avatar.svg';
import loadingPetUrl from '../../img/loading-pet.gif';
import Loading from '../common/Loading';
// 用 <object type="image/svg+xml"> 替代 <img>：WeChat / Android WebView 在 <img> 的 image 路径
// 下经常把 SMIL <animate> 当 raster 处理只渲染第 0 帧；<object> 走 SVG document 路径，所有 WebView
// 正确播放，且不依赖 dangerouslySetInnerHTML。
import shimmerUrl from '../../img/claude/shimmer.svg';
import orbitingUrl from '../../img/claude/orbiting.svg';
import styles from './ChatView.module.css';

const { Text } = Typography;

const QUEUE_THRESHOLD = 20;

// Normalize a viewer path to the project-relative form search results use (strip a leading ./),
// so the dirty-skip and post-replace open-file comparisons line up. (repo-prefixed git paths for
// non-root repos are an accepted edge — they simply won't match a project-relative search path.)
const normalizeProjectPath = (p) => (typeof p === 'string' && p.startsWith('./') ? p.slice(2) : p);

// 乐观停止兜底超时：到点仍未收到真实停止信号则强制清 stopOptimistic。必须 > AppBase 关闭路径
// （streaming_status{active:false} 的 SSE + 2s _streamingOffTimer），否则会在 isStreaming 仍为 true
// 时过早清除、让按钮回跳停止态。正常路径由 componentDidUpdate 的 isStreaming 下降沿先清除。
const STOP_OPTIMISTIC_FALLBACK_MS = 4000;
// Bounded wait for the optimistic send-now placeholder: covers the silent-rejection
// paths in the server queue (competing dispatch slot, unknown id, unknown anchor) where
// neither a queue-state removal nor a transcript echo ever arrives. The authoritative
// queue bubble stays visible so the user can retry; the placeholder must not stick forever.
const OPTIMISTIC_QUEUE_ACK_TIMEOUT_MS = 30 * 1000;
// CLI/PTY 停止：focus-in(\x1b[I) 与 ESC(\x1b) 之间的间隔——给 Claude 一次独立 PTY read 先更新聚焦态
// 再判定 ESC。对齐 _sendUserMessageImmediate 里 input→\r 的既有 50ms 约定（避免引入新魔数）。
const STOP_FOCUS_IN_ESC_DELAY_MS = 50;
// 图片上传在途时按发送 → 缓发(defer)等待上传 resolve 后自动带图发送的超时兜底:
// 到点仍未完成则提示重试,绝不静默发纯文字。
const UPLOAD_DEFER_TIMEOUT_MS = 10000;

// 免审批下 PTY 子代理 prompt 去重时窗：同一 prompt 在该窗口内被反复检测时只放行一次，
// 挡住 PTY 慢回显/重绘导致的二次自动放行（_promptSubmitting 仅 500ms，不足以覆盖）。

const MOBILE_ITEM_LIMIT = 400;
const IOS_ITEM_LIMIT = 300;
const MOBILE_LOAD_MORE_STEP = 300;
// 桌面端初始渲染上限。桌面不走虚拟化（useVirtuoso 仅 isMobile），长任务会把整段对话全量渲染成
// DOM，中后段 reconcile/layout 成本随条目数线性增长 → 主线程卡死（Windows 比 Mac 先撞上上限）。
// 与移动端一致：只渲染最近 N 条 item，更早的用「加载更早」按需展开。桌面给更大窗口。
const DESKTOP_ITEM_LIMIT = 800;
// 当前平台基础渲染上限。isMobile/isIOS 在模块加载时即固定（见 env.js），故可一次性求值。
const ITEM_LIMIT = isMobile ? (isIOS ? IOS_ITEM_LIMIT : MOBILE_ITEM_LIMIT) : DESKTOP_ITEM_LIMIT;
const useVirtuoso = isMobile && !isIOS && !isPad;
// Fold early history (2026-12): platform-wide fold threshold — on first entry, when the
// conversation exceeds this many items only the newest N stay mounted and the older ones fold
// behind "View more conversation". The anchor is pinned at init, so later live appends do not
// consume the budget or push the top out. Expanding is rAF-chunked on desktop/iOS to avoid a
// long-task full DOM mount; Android's Virtuoso handles it directly.
const FOLD_THRESHOLD = 1000;
// Cap on _foldBySession (FIFO on insert order): each entry is a few small fields, but long
// multi-workspace sessions accumulate keys; bounding it prevents unbounded growth.
const FOLD_STATE_MAX = 50;

// 稳定空对象引用，避免每次 render 创建新 {} 导致子组件重渲染
const EMPTY_OBJ = {};
const EMPTY_MAP = {};

// ASK_KIND / LEGACY_ASK_PLACEHOLDER_ID 现由 ./controllers/askFlowController 定义并 import（见顶部）。

// Virtuoso custom Scroller — 定义在类外部，避免每次 render 创建新组件引用
const VirtuosoScroller = React.forwardRef((props, ref) => (
  <div ref={ref} {...props} className={styles.container} />
));

// Keep the workspace inset outside the measured drag and snap coordinates.
function WorkspaceSplit({ splitRef, children }) {
  return (
    <div className={styles.workspaceSurface} data-workspace-pane="split">
      <div className={styles.innerSplitArea} ref={splitRef}>
        {children}
      </div>
    </div>
  );
}

function randomInterval() {
  return 100 + Math.random() * 50;
}

// Map a server sdk-retry-turn rejection reason to a localized label, falling back to the
// generic "unavailable" for reasons without a dedicated key.
function _sdkRetryReasonText(reason) {
  const key = `ui.sdkRetry.${reason}`;
  const v = t(key);
  return (v && v !== key) ? v : t('ui.sdkRetry.unavailable');
}

// UltraPlan modal 拖拽尺寸持久化 helper —— 单值 key,与 PanelResizer 风格一致。
// 手机模式(isMobile && !isPad)不读 localStorage,初值 null,保留 modal CSS 默认尺寸。
const _ULTRAPLAN_W_KEY = 'cc-viewer-ultraplan-modal-width';
const _ULTRAPLAN_H_KEY = 'cc-viewer-ultraplan-modal-height';
function _readUltraplanModalSize() {
  if (isMobile && !isPad) return null;
  try {
    const w = parseFloat(localStorage.getItem(_ULTRAPLAN_W_KEY));
    const h = parseFloat(localStorage.getItem(_ULTRAPLAN_H_KEY));
    if (Number.isFinite(w) || Number.isFinite(h)) {
      return { w: Number.isFinite(w) ? w : null, h: Number.isFinite(h) ? h : null };
    }
  } catch {}
  return null;
}
function _writeUltraplanModalSize(size) {
  if (isMobile && !isPad) return;
  try {
    if (size?.w) localStorage.setItem(_ULTRAPLAN_W_KEY, String(size.w));
    if (size?.h) localStorage.setItem(_ULTRAPLAN_H_KEY, String(size.h));
  } catch {}
}

// Hover-popover chrome for queue-bubble image previews (same palette as the other
// floating popovers in this file; the module CSS owns the preview sizing).
const QUEUE_THUMB_POPOVER_INNER = {
  background: 'var(--bg-elevated)',
  border: '1px solid var(--border-hover)',
  borderRadius: 8,
  padding: 4,
};

// Fallback for the enlarged preview only: thumbnails degrade to the shared,
// theme-aware ImagePlaceholderIcon, which <img> cannot inherit currentColor from.
const QUEUE_THUMB_FALLBACK_SRC = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#999" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="M21 15l-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/></svg>'
);

// Queue-bubble image attachment: small thumbnail; hovering (click on touch) shows the
// original in a floating popover (not a click-lightbox). A load error (e.g. the /tmp
// upload copy is gone after a restart) swaps to the shared placeholder glyph and drops
// the popover. No title on the <img> — a native tooltip would race the hover popover.
// Lazy/async attrs mirror ChatImage; memoized so streaming re-renders skip it.
const QueueBubbleThumb = React.memo(function QueueBubbleThumb({ src, name, path }) {
  const [failed, setFailed] = React.useState(false);
  // An in-place queue edit can swap the image under the same React key — retry it.
  React.useEffect(() => { setFailed(false); }, [src]);
  if (failed) {
    return (
      <span className={styles.queueBubbleThumbFallback} title={path}>
        <ImagePlaceholderIcon className={styles.queueBubbleThumbFallbackIcon} />
      </span>
    );
  }
  return (
    <Popover
      trigger={isMobile && !isPad ? 'click' : 'hover'}
      placement="top"
      overlayInnerStyle={QUEUE_THUMB_POPOVER_INNER}
      content={() => (
        <img
          className={styles.queueBubbleThumbPreview}
          src={src}
          alt={name}
          onError={(e) => { e.target.onerror = null; e.target.src = QUEUE_THUMB_FALLBACK_SRC; }}
        />
      )}
    >
      <img className={styles.queueBubbleThumb} src={src} alt={name} loading="lazy" decoding="async" onMouseDown={(e) => e.preventDefault()} onError={() => setFailed(true)} />
    </Popover>
  );
});

// Attachment strip render cap: enqueue allows up to 20 images per message, so a
// pathological queue item would otherwise mount (and fetch) every thumbnail even
// though the strip clips after a few visible ones.
const QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS = 6;

class ChatView extends React.Component {
  // 通过 Context 共享 App 层的单条 /ws/terminal,this.context = { send, isOpen, addMessageHandler, addStateListener }
  static contextType = TerminalWsContext;

  // 兼容 stub:历史代码大量使用 `this._inputWs.send(JSON.stringify(...))` 和
  // `this._inputWs.readyState === WebSocket.OPEN`。getter 返回一个轻量对象映射到 context API,
  // 这样现有发送/状态检查代码无需逐处替换(只删掉 connectInputWs/onclose/close 路径)。
  // ws 实例由 Provider 持有,readyState 仅区分 OPEN(1) / CLOSED(3),不暴露 CONNECTING/CLOSING 中间态。
  get _inputWs() {
    const ctx = this.context;
    if (!ctx || typeof ctx.send !== 'function') return null;
    return {
      get readyState() { return ctx.isOpen && ctx.isOpen() ? WebSocket.OPEN : WebSocket.CLOSED; },
      send: (s) => {
        let obj;
        try { obj = JSON.parse(s); } catch { return false; }
        return ctx.send(obj);
      },
    };
  }

  constructor(props) {
    super(props);
    this.containerRef = React.createRef();
    this.virtuosoRef = React.createRef();
    this.splitContainerRef = React.createRef();
    this.innerSplitRef = React.createRef();
    this.inputStackRef = React.createRef();
    this._inputStackRO = null;
    // Chat scroller gutter measurement → --chat-scrollbar-width (.inputStack bleed).
    this._chatScrollbarRO = null;
    this._chatScrollbarROEl = null;
    // markdown codespan 文件路径探测(渲染期打标 → 这里异步验证存在性 → 升级可点击)
    this._mdProbeWrapRef = React.createRef();
    this._mdProbeObserver = null;
    this._mdProbeObservedEl = null;
    this._mdProbeRaf = 0;
    // Selection→quote popup imperative fields (see the "Selection → quote chips" section).
    this._selQuoteBound = false;   // listeners bound
    this._selQuoteText = '';       // ref-held selection text read by the button's click
    this._selQuoteTextPrev = '';   // last text written to state, to skip no-op setState
    this._selMouseDown = false;    // a mouse-driven selection drag is in progress
    this._selQuoteRaf = 0;         // pending selectionchange debounce rAF

    // 增量 tool result 状态
    this._incToolState = null;
    this._incToolProcessedCount = 0;
    this._incToolSessionIdx = -1;
    this._prevSessions = null;
    // Value cache of the previous sessions' stable ids. The object-based
    // `_prevSessions` compare cannot see same-object in-place identity changes
    // (a big-drop replacement mutates lastSession.messages[0]._timestamp), so
    // attachment clearing compares these cached VALUES instead.
    this._prevStableIds = null;

    // requests 扫描增量缓存。按职责分 3 类，增量扫描时只追加不回溯：
    //
    // ── 扫描游标 ──
    //   processedCount       : requests 已扫到的位置（下次从此继续）
    //   subAgentProcessedCount: subAgentEntries 的扫描游标（由 buildAllItems 写入）
    //   tsToIndex            : req.timestamp → requests 数组下标；per-message modelInfo 解析的中转
    //
    // ── 模型状态机（区分"活跃 vs 已完成"）──
    //   modelName            : 最后扫到的 MainAgent req.body.model。即使 req 还在流式（没 response）也更新。
    //                          用于侧边栏角色菜单、权限模态、Last Response 面板等"需要最新态"的消费者。
    //   completedModelName   : 仅当 req.response 存在时才更新的 model。在流式进行中永远指向"上一次已完成的模型"，
    //                          用于 SSE streaming avatar —— 继承已完成而非推测 in-flight。避免头像闪烁。
    //   modelNameByReqIdx[i] : 每个 request 下标"当时活跃"的模型名（carry-over：无 body.model 的 req 继承前一个）。
    //                          per-message avatar 解析：tsToIndex[ts] → modelNameByReqIdx[idx] → getModelInfo。
    //
    // ── SubAgent/Teammate 渲染入口 ──
    //   subAgentEntries      : 非 MainAgent 的 Sub/Teammate 消息渲染数据（时序插入到主列表里）
    this._reqScanCache = { tsToIndex: {}, modelName: null, completedModelName: null, modelNameByReqIdx: [], subAgentEntries: [], processedCount: 0, subAgentProcessedCount: 0, requestCacheTokenMap: new Map(), globalIndexState: createEmptyGlobalIndexState(), globalIndexProcessedCount: 0 };

    // buildAllItems session 级缓存
    // 每项: { session, msgsLen, subCount, items, tsEntries, lastPendingAskId, lastPendingPlanId }
    this._sessionItemCache = [];
    this._itemCacheToggleSig = null;
    // Response-thinking restoration is derived from raw messages, never written
    // back into request/session data. Both caches follow the current view only.
    this._responseThinkingRequests = null;
    this._responseThinkingIndex = null;
    this._responseThinkingMergeCache = new WeakMap();
    // Minimal-chat merged-run memo (utils/toolRunMerge.js): runKey → { members, element }.
    this._toolRunCache = new Map();

    // View-switch synthetic approval clear, tracked PER SLOT: a single boolean is
    // consumed by whichever cDU branch runs first, so when one view-switch clears
    // BOTH ptyPlan and ask, the second branch would see false, treat its clear as
    // a real one and wipe the dismissal (re-opening a minimised modal).
    this._approvalViewSwitchClear = { ptyPlan: false, ask: false };

    // 文件详情滚动位置快照（写/编辑触发 fileVersion remount 时跨实例传递）。
    // 故意用 instance ref 而非 React state：onScroll throttle 100ms 期间会高频写入，
    // 走 setState 会反复 re-render ChatView/FileContentView 拖累滚动顺滑度。
    // FileContentView 通过 props.getFileScrollSnapshot()（闭包稳定）按需读取。
    // 形态：{ path, viewerType: 'code'|'markdown'|'mdx', line?: number, percent?: number } | null
    this._fileScrollSnapshot = null;


    // 从 localStorage 读取用户偏好的终端宽度（像素）
    const savedWidth = localStorage.getItem(TERMINAL_WIDTH_STORAGE_KEY);
    const initialTerminalWidth = savedWidth ? parseFloat(savedWidth) : null;

    this.state = {
      visibleCount: 0,
      loading: false,
      allItems: [],
      lastResponseItems: null,
      highlightTs: null,
      highlightFading: false,
      highlightVisibleIdx: -1,
      // SDK-mode session surface (broadcast via terminal WS — sdk-init / sdk-compact)
      sdkCompactNotices: [],
      // ts keys of compact notices the user dismissed (or that auto-hid when a new turn
      // started). A notice stays dismissed even though the underlying array is kept.
      dismissedSdkCompactTs: [],
      // SDK turn/query failures pinned in the dialogue tail (sdk-error WS frame) —
      // merged by message with a recurrence count; cleared on the next explicit send.
      sdkErrors: [],
      // 502/retry inline state (sdk-retry-state WS frame): the CLI's own retry progress,
      // then the manual [retry] affordance once retries are exhausted. Cleared with
      // sdkErrors on the next explicit send / recovered success.
      sdkRetry: null,
      // `/` skill-menu surface: menu open/query/active + two data sources (SDK broadcast
      // sdk-skills vs. the /api/skills fallback) — see utils/slashCommandMenu.js.
      slashMenu: { ...CLOSED_SLASH_MENU },
      sdkSkillCommands: [],
      sdkSkillsReady: false,
      slashMenuFsSkills: null, // null = not loaded yet, false = load failed, array = loaded
      sidebarWidth: parseInt(localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY), 10) || 240,
      terminalWidth: initialTerminalWidth || 624, // 默认 80cols * 7.8px
      needsInitialSnap: initialTerminalWidth === null, // 标记是否需要初始化吸附
      inputEmpty: true,
      pendingInput: null,
      // Server-authoritative busy queue (Enter-while-streaming) — mirrored from the
      // `queue-state` WS broadcast; rendered as floating bubbles above the composer.
      queuedMessages: [],
      // Local send-now placeholders: visible until the real prompt renders.
      optimisticQueueMessages: [],
      // Re-edit popup: the queued item id being edited + its parseQueuedPromptForEdit() seed.
      queueEditId: null,
      queueEditParsed: null,
      stickyBottom: true,
      userScrolling: false, // 用户滚动意图暂停窗口（wheel/touch/pointer 拖动进行中或空窗内）
      ptyPrompt: null,
      ptyPromptHistory: [],
      inputSuggestion: null,
      fileExplorerOpen: !isMobile
        ? localStorage.getItem('ccv_fileExplorerOpen') !== 'false'
        : (isPad ? localStorage.getItem('ccv_fileExplorerOpen') === 'true' : false),
      currentFile: null,
      currentGitDiff: null,
      htmlPreviewFile: null,
      scrollToLine: null,
      scrollToMatch: null,
      // Refresh persistence: restore the search panel's open flag from localStorage,
      // mirroring the panel's own ccv_search_* content persistence. Default closed.
      // Phones (isMobile && !isPad) use Mobile.jsx (no such panel) and stay closed.
      searchOpen: (isMobile && !isPad) ? false : localStorage.getItem('ccv_searchOpen') === 'true',
      fileExplorerExpandedPaths: loadExpandedPaths(props.viewProject || props.projectName),
      // 刷新保持(2026-10-08):desktop / iPad pad 模式从 localStorage 读回(与 fileExplorerOpen
      // 的 isPad 分支完全对称),手机恒 false(手机走 Mobile.jsx 独立 state)。默认关。
      // 互斥恢复:git 与 fileExplorer 运行时是互斥面板,但两者 storage key 独立。若上次
      // session 以「跳文件把 git 被动关 + fileExplorer 主动开」收尾,两条 storage 都是 true
      // —— 刷新后若都恢复会双开并排。此处 git 仅在 fileExplorer 恢复结果为 false 时才
      // 恢复为 true(让 fileExplorer 优先),与运行时的互斥不变量对齐。
      gitChangesOpen: (() => {
        if (isMobile && !isPad) return false;
        if (localStorage.getItem('ccv_gitChangesOpen') !== 'true') return false;
        const feOpen = !isMobile
          ? localStorage.getItem('ccv_fileExplorerOpen') !== 'false'
          : localStorage.getItem('ccv_fileExplorerOpen') === 'true';
        return !feOpen;
      })(),
      hasGit: true,
      snapLines: [],
      activeSnapLine: null,
      isDragging: false,
      fileVersion: 0, // 用于强制 FileContentView 重新挂载
      editorSessionId: null, // active $EDITOR session
      editorFilePath: null,
      fileExplorerRefresh: 0,
      gitChangesRefresh: 0,
      roleFilterOpen: false,
      roleFilterSelected: new Set(),
      // activeAgentsBarVisible drives the top-padding class without ChatView itself
      // subscribing to taskStore (the card auto-hides when no agent is active).
      activeAgentsBarVisible: false,
      teamModalSession: null,
      workflowModalRun: null,
      // User-prompt aggregate modal (opened from the nav popover's "more" entry)
      userPromptsModalOpen: false,
      // Composer-hosted user-prompt-nav Popover open state (only used in the --sdk /
      // terminal-hidden composer layout; sidebar hover popover is uncontrolled).
      promptNavOpen: false,
      mdLightboxSrc: null,
      streamingFading: false,
      stopOptimistic: false, // 点「停止」后乐观置 true：按钮/指示器立即切非运行态，真实 isStreaming 翻 false 或兜底超时后清除
      presetItems: [],
      mobilePresetModalVisible: false,
      scheduleModalVisible: false,
      scheduleModalTaskId: null, // task id from the countdown popover row — modal auto-selects + scrolls to it
      // Context compaction settings (2026-11): compaction command list + management modal + trigger confirm bar.
      compactionItems: [],
      compactionModalVisible: false,
      compactionBar: null, // { index, title, usedLabel, maxLabel, percentLabel, status:'idle'|'injecting' } | null
      localAskAnswers: {}, // 提交后的本地答案映射，用于 Last Response 立即切换到非交互式
      pendingPermission: null, // { id, toolName, input } — active permission approval request
      permissionQueue: [], // queued permission requests when one is already active
      pendingPlanApproval: null, // { id, input } — active ExitPlanMode approval in SDK mode
      pendingAsk: null, // { id, questions } — mirrored React state for global modal. _askHookQuestions / _sdkAskId 仍是提交路径权威源（handleAskQuestionSubmit 用于路由 SDK / hook bridge / PTY 三条提交路径）。
      askQueue: [], // queued asks ({ id, questions, kind: ASK_KIND.HOOK|SDK }) when one is already active — mirrors permissionQueue. server.js pendingAskHooks Map 来源；hook bridge 现已 id 多路复用，sub-agent 并发 / 上一轮没答的 ask 不再阻塞下一轮。
      askMetaMap: {}, // { [askId]: { startedAt, timeoutMs } } — 倒计时元数据。ask-pending 时 add，
      // ask resolve/cancel/timeout 时 delete，确保内存随 ask 生命周期回收（不会随会话增长无界累积）。
      pendingPtyPlan: null, // { id, prompt } — active plan approval. id 与 ExitPlanMode tool_use id (lastPendingPlanId) 同源，由 componentDidUpdate 从 _currentLastPendingPlanId 派生（cliMode 守卫 + _resolvedPlanIds 短暂窗口守卫）。
      planAutoApproveCountdown: null, // number|null — Remaining seconds for the active PTY/SDK plan countdown, rendered on the plan card.
      pendingImages: [], // [{ path, source, isDir }] — uploaded/pasted files or dragged explorer folders
      pendingQuotes: [], // [{ text }] — assistant-reply selections added via the "add to chat" popup
      selectionPopup: null, // { left, top, above } — floating "add to chat" button position over a valid assistant selection (text lives in the _selQuoteText ref)
      uploadingItems: [], // [{ id, name, previewUrl }] — 上传在途的占位项(路径还没 resolve);预览条只从 pendingImages 渲染缩略图,故占位需独立 state
      sendDeferred: false, // 仅渲染用:有上传在途时按了发送 → 缓发态(发送按钮 spinner)。权威双发标志是实例字段 _sendDeferred
      // Optimistic: agent-teams is on by default at launch, so assume enabled until
      // /api/claude-settings resolves — avoids a first-paint layout shift on the common
      // path. Flips to false on mount/update only for the rare explicit opt-out.
      agentTeamEnabled: true,
      ultraplanModalOpen: false, // 移动端专用（桌面走 ultraplanPopoverOpen 的终端同款弹层）
      ultraplanVariant: 'codeExpert',
      ultraplanPrompt: '',
      ultraplanFiles: [],
      // UltraPlan modal 拖拽 resize 后的尺寸,持久化到 localStorage 两个 key
      // (与 PanelResizer 单值风格一致);手机模式不读不写,初值固定 null。
      ultraplanModalSize: _readUltraplanModalSize(),
      customUltraplanExperts: [],
      customUltraplanEditOpen: false,
      customUltraplanEditing: null,
      // 受控的 token 统计 hover 弹层：点开「所有工具」(?) 目录时需主动收起本弹层
      tokenStatsPopoverOpen: false,
      // 桌面隐藏终端的输入栏 UltraPlan 弹层（与终端工具栏共用 UltraplanPanel）
      ultraplanPopoverOpen: false,
      // ProxyModal toggle for the input-bar proxy hot-switch chip (chip click lifts up here,
      // replacing the chip entry that used to live in AppHeader; the header/menu entries remain).
      proxyModalVisible: false,
      ultraplanPopoverSize: readUltraplanPopoverSize(), // 与终端弹层共享同一对 localStorage key
      ultraplanExpertOrder: [],
      ultraplanExpertHidden: [],
      ultraplanManagerOpen: false,
      ultraplanLightbox: null,
      ultraplanConfirming: false,
      // ExitPlanMode V2 input.planFilePath 异步读盘缓存：{ [planFilePath]: content }
      planFileContents: {},
    };
    this._projectDirCache = null; // 缓存项目目录绝对路径（toolFileChangeController 经 host 读）
    // 关闭期间累积的修改信号；下次面板打开时消费一次（与 setState 一并触发刷新计数 +1）。
    // toolFileChangeController 经 host.setPendingXxxRefresh 写，_setFileExplorerOpen / render Git 开关消费。
    this._pendingFileRefresh = false;
    this._pendingGitRefresh = false;
    this._queueTimer = null;
    this._prevItemsLen = 0;
    this._scrollTargetIdx = null;
    this._scrollTargetRef = React.createRef();
    // _inputWs 现在是 getter(挂在原型),不在 constructor 上设字段,避免覆盖 getter
    this._unsubWsHandler = null;
    this._unsubWsState = null;
    // `/` skill-menu fetch sequencing: bumped on workspace switch / unmount to invalidate
    // an in-flight /api/skills pull; `_slashSkillsLoading` dedupes concurrent pulls.
    this._slashSkillsSeq = 0;
    this._slashSkillsLoading = false;
    this._slashSkillsFailedAt = 0; // last /api/skills failure ts — gates the retry cooldown
    this._inputRef = React.createRef();
    this._stopOptimisticTimer = null; // 乐观停止兜底定时器
    this._sdkRetryResetTimer = null; // manual [retry] 15s fallback (componentWillUnmount clears)
    // Context compaction trigger (in-memory, not persisted): state machine + latest reading + timers. See utils/contextCompaction.js.
    this._compaction = createTriggerState();
    this._compactionSdkUsage = null;   // latest sdk-context-usage frame { usage, ts, trigger }
    this._compactionCheckpointTimer = null; // settle/reading-wait timer after turn end
    this._compactionBarTimer = null;   // confirm bar 90s timeout
    this._compactionAckTimer = null;   // injection 10s ack timeout
    // 900K streaming forced compaction: periodically evaluate the context_window reading during streaming; above the threshold, interrupt immediately + inject the default script.
    this._forceCompactTimer = null;    // streaming evaluation timer
    this._forceCompactLastFiredAt = 0; // last forced trigger timestamp (no second forced trigger within the cooldown window)
    this._forceCompactLatch = null;    // post-compaction latch {tokens,key}: do not re-trigger until the reading genuinely drops
    // Last sessionId seen on the VIEWED workspace's sdk-session-state frame — drives the
    // same-workspace /clear/resume tracker reset. Per-view state: a view switch nulls it
    // so the new view's first frame seeds it instead of comparing against another view's.
    this._lastSdkSessionStateSid = null;
    // Slow-upstream toast bookkeeping (review P2-1): track pending slow requests
    // by requestId so concurrent slow requests don't clobber one shared toast,
    // and tick the displayed elapsed time so it isn't frozen at the 30s emit.
    // Map<requestId, { startedAt }>; the toast shows the OLDEST pending wait.
    this._slowUpstreamPending = new Map();
    this._slowUpstreamTickTimer = null;
    // PTY byte-stream state (buffer/carry/debounce/current-prompt mirror/auto-allow
    // dedupe) is owned by this._ptyPrompt (PtyPromptController), see end of constructor.
    // 全部 ask 状态机字段 + 方法由 this._askFlow（AskFlowController）持有，见构造末尾。
    this._mobileExtraItems = 0;
    this._mobileSliceOffset = 0;
    this._totalItemCount = 0;
    this._autoFillRafId = null; // logfile 只读模式自动渐进扩窗的 rAF 句柄（_maybeScheduleLocalLogAutoFill）
    // Fold early history (2026-12): on first entry beyond FOLD_THRESHOLD items, the older items
    // are cut to a recent window; "View more conversation" expands them in one chunked pass;
    // after expanding, live appends no longer cut the head. State is keyed per session (single
    // ChatView instance is reused across conversations — keying prevents cross-session leaks).
    // Entry: { inited, revealOffset, expanded }. revealOffset is the slice index (folded-region
    // thickness): pinned at init to (len - FOLD_THRESHOLD), decremented each frame while expanding, 0 when expanded.
    this._foldBySession = new Map();
    this._foldExpandRafId = null;   // rAF handle for the chunked expand (live mode; localLog uses _autoFillRafId)
    this._foldExpandingUi = false;  // spinner flag for the chunked expand (rafId is null mid-step, so can't gate the UI)
    this._foldGen = 0;              // generation, ++ on identity/view switch to invalidate in-flight expand/anchor
    this._pendingAnchor = null;     // { ts, gen } pending anchor (click a folded prompt / scrollToTimestamp)

    // PTY plan modal 触发：用 lastPendingPlanId（ExitPlanMode tool_use id）作权威信号源（与 inline 卡片同源）。
    // _currentLastPendingPlanId 由 buildAllItems 末尾镜像；componentDidUpdate 派生 pendingPtyPlan。
    // _resolvedPlanIds 守卫用户已操作但 JSONL 还没回写 planApprovalMap 的短暂窗口（防 modal 闪回）。
    this._currentLastPendingPlanId = null;
    this._resolvedPlanIds = new Set();
    this._lastObservedLpid = null;
    // 「Plan 自动审批」倒计时：_planAutoTimer 为 deadlineCountdown 的 stop() 句柄；
    this._planAutoTimer = null;
    this._planAutoCancelled = new Set();
    // 权限审批的服务端倒计时取消记录（perm-hook-auto-cancel）：保持 pending 供手动决定，重放/重连不重武装。
    this._permAutoCancelled = new Set();
    // WS 断开时被清掉的 pending 快照（仅留 id/auto 字段）——open 时据此补发用户已点过
    // 但断线没能送达的取消（否则服务端兜底计时器仍会在到点自动批准）。
    this._prunedPendings = { plan: null, perm: null };
    // Queued-but-unsent composer text parked by a transient ws close; restored on
    // reopen. Shape {queued, optimistic} (mirrors the two state keys), null when empty.
    this._parkedQueuedMessages = null;
    // Plan V2 文件型 plan 的异步内容缓存（input.planFilePath → 文件正文）
    this._planFileFetches = new Set();
    this._streamSpinnerUrl = props.isStreaming
      ? (Math.random() < 0.5 ? orbitingUrl : shimmerUrl)
      : null;
    this._unmounted = false;
    // 流式吸底控制器：收敛 7 处 scrollTop 写入、3 套并行机制、引用计数 lock、用户滚动意图暂停窗口
    // 详见 src/utils/stickyBottomController.js + plan modular-floating-hopper.md (v2.1)
    this._stickyController = new StickyBottomController({
      getSticky: () => this.state.stickyBottom,
      setSticky: (v) => {
        if (this._unmounted) return;
        if (this.state.stickyBottom === v) return;
        this.setState({ stickyBottom: v });
      },
      getMode: () => useVirtuoso ? 'virtuoso' : 'desktop',
      // 用户滚动窗口开/关沿 → state.userScrolling，驱动 Virtuoso followOutput 门控
      onUserScrollChange: (active) => {
        if (this._unmounted) return;
        if (this.state.userScrolling === active) return;
        this.setState({ userScrolling: active });
      },
    });

    // ── Ask 问答流状态机控制器（逻辑从 ChatView 抽出，见 ./controllers/askFlowController.js）──
    // host 适配器把 ChatView 的 state / props / ws / PTY 字段桥接给控制器；ChatView 的 ask 方法
    // 退化为一行委托。state 仍留在 ChatView.state，行为不变。
    this._askFlow = new AskFlowController({
      getState: () => this.state,
      setState: (updater, cb) => this.setState(updater, cb),
      getProps: () => this.props,
      ws: () => this._inputWs,
      ctxSend: (obj) => this.context?.send?.(obj),
      ctxIsOpen: () => this.context?.isOpen?.(),
      addMessageHandler: (fn) => this.context.addMessageHandler(fn),
      getCurrentPtyPrompt: () => this._ptyPrompt.getCurrent(),
      setCurrentPtyPrompt: (v) => this._ptyPrompt.setCurrent(v),
      clearPtyDebounce: () => this._ptyPrompt.clearDebounce(),
      sendUserMessageImmediate: (text, ta, skip) => this._sendUserMessageImmediate(text, ta, skip),
      // View-ownership guard for SDK ask frames (same rule as the plan/perm guards in
      // ChatView): a frame stamped for a different workspace/instance must not surface.
      sdkFrameMatchesView: (msg) => this._sdkFrameMatchesView(msg),
      takePendingFlush: (askId) => {
        if (!this._pendingFlushQueue || this._pendingFlushQueue.length === 0) return null;
        const idx = this._pendingFlushQueue.findIndex(e => e.askId === askId);
        if (idx < 0) return null;
        const entry = this._pendingFlushQueue.splice(idx, 1)[0];
        if (entry?.tid) clearTimeout(entry.tid);
        return entry;
      },
      isUnmounted: () => this._unmounted,
      fetchPendingAsks: () => fetch(apiUrl('/api/pending-asks')).then(r => r.ok ? r.json() : null),
      notifyAskResolved: (payload) => {
        try {
          if (typeof window !== 'undefined' && window.tabBridge?.notifyAskResolved) {
            window.tabBridge.notifyAskResolved({ tabId: this.props.ownTabId ?? null, ...payload });
          }
        } catch {}
      },
      // PTY 提交失败的用户提示（antd Modal + i18n + JSX 留在 ChatView，控制器保持 node:test 可 import）
      warnSubmitRetry: (reason) => {
        try {
          Modal.warning({
            title: t('ui.askSubmitRetryHint'),
            content: (
              <div>
                <div style={{ whiteSpace: 'pre-line' }}>{t('ui.askSubmitFailedDetail')}</div>
                <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-muted)' }}>[reason] {String(reason || 'unknown')}</div>
              </div>
            ),
          });
        } catch {
          try { message.warning(t('ui.askSubmitRetryHint')); } catch {}
        }
      },
    });

    // UltraPlan 文件 / 自定义专家纯逻辑（与 TerminalPanel 共享，见 ../utils/ultraplanController）。
    // host 适配器桥接 state / 上传 / 提示 / 偏好 / 关闭编辑器；ChatView 的 6 个方法退化为委托。
    this._ultraplan = new UltraplanController({
      getState: () => this.state,
      setState: (updater) => this.setState(updater),
      onUpdatePreferences: (p) => this.props.onUpdatePreferences?.(p),
      uploadFile: (file) => uploadFileAndGetPath(file),
      messageError: (msg) => message.error(msg),
      closeEditor: () => this._closeCustomUltraplanEditor(),
    });

    // 跳转高亮「滚动即褪色」（见 ./controllers/scrollHighlightController）。
    this._scrollHighlight = new ScrollHighlightController({
      getScrollContainer: () => this._getScrollContainer(),
      setState: (updater) => this.setState(updater),
    });

    // 权限审批队列（见 ./controllers/permissionController）；state 仍留 ChatView.state。
    this._permission = new PermissionController({
      getState: () => this.state,
      setState: (updater) => this.setState(updater),
      ws: () => this._inputWs,
      promptOptionClick: (n) => this.handlePromptOptionClick(n),
    });

    // 工具文件变更监听 + LRU 去重（见 ./controllers/toolFileChangeController）。
    this._toolFileMonitor = new ToolFileChangeController({
      getState: () => this.state,
      setState: (updater) => this.setState(updater),
      getProps: () => this.props,
      getProjectDir: () => this._projectDirCache,
      setPendingFileRefresh: () => { this._pendingFileRefresh = true; },
      setPendingGitRefresh: () => { this._pendingGitRefresh = true; },
    });

    // Terminal/sidebar drag-resize lifecycle (see ./controllers/splitDragController;
    // pure snap geometry in utils/splitDragCalc.js).
    this._splitDrag = new SplitDragController({
      getState: () => this.state,
      setState: (update) => this.setState(update),
      getSplitRect: () => this.innerSplitRef.current?.getBoundingClientRect() ?? null,
      persistWidth: (key, px) => this._persistWidth(key, px),
    });

    // PTY prompt detection (buffer/carry/debounce/dedupe — see ./controllers/ptyPromptController).
    this._ptyPrompt = new PtyPromptController({
      getState: () => this.state,
      setState: (update, cb) => this.setState(update, cb),
      isInstantAutoApprove: () => isInstantAutoApproveValue(this.props.autoApproveSeconds),
      isAskSubmitting: () => this._askFlow._askSubmitting,
      permissionAutoAllow: (perm) => this._permission.autoAllow(perm),
      scrollToBottom: () => this.scrollToBottom(),
      now: () => Date.now(),
    });
  }

  _setFileExplorerOpen(open) {
    localStorage.setItem('ccv_fileExplorerOpen', String(open));
    if (open && this._pendingFileRefresh) {
      // 关闭期间累积的修改信号在打开瞬间消费一次
      this._pendingFileRefresh = false;
      this.setState(prev => ({
        fileExplorerOpen: true,
        fileExplorerRefresh: prev.fileExplorerRefresh + 1,
      }));
    } else {
      this.setState({ fileExplorerOpen: open });
    }
  }

  // Persists the search panel's open flag like _setFileExplorerOpen does for the
  // explorer, so a browser refresh restores whether the panel was showing.
  _setSearchOpen(open) {
    try { localStorage.setItem('ccv_searchOpen', String(open)); } catch { /* private mode */ }
    this.setState({ searchOpen: open });
  }

  // Mirrors _setFileExplorerOpen exactly: write localStorage first, then consume
  // _pendingGitRefresh on the opening branch. Active toggles go through here (nav
  // icon onClick / panel X / the FileExplorer icon's mutual-exclusion close);
  // passive closes stay as direct setState without touching storage (_detectGit's
  // no-repo probe, jump-to-file), so switching to a git-less project and back
  // keeps the user's last intent.
  _setGitChangesOpen(open) {
    try { localStorage.setItem('ccv_gitChangesOpen', String(open)); } catch { /* 隐私模式容错 */ }
    if (open && this._pendingGitRefresh) {
      // 关闭期间累积的修改信号在打开瞬间消费一次(与 fileExplorer 对称)
      this._pendingGitRefresh = false;
      this.setState(prev => ({ gitChangesOpen: true, gitChangesRefresh: (prev.gitChangesRefresh || 0) + 1 }));
    } else {
      this.setState({ gitChangesOpen: open });
    }
  }

  // 检测当前 viewed 项目是否有 git（优先多仓库 API，回退旧 API）。
  // Multi-project (2026-10)：viewedProject 切换时重跑（componentDidUpdate 调用），
  // 探测请求带 ?project=<viewProject>；无 viewProject 时走绑定项目（原行为）。
  _detectGit() {
    const q = withViewParams('', { project: this.props.viewProject, instance: this.props.viewInstance });
    fetch(apiUrl(`/api/git-repos${q}`)).then(r => r.ok ? r.json() : Promise.reject()).then(data => {
      if (!data.repos?.length) this.setState({ hasGit: false, gitChangesOpen: false });
      else this.setState({ hasGit: true });
    }).catch(() => {
      fetch(apiUrl(`/api/git-status${q}`)).then(r => {
        if (!r.ok) this.setState({ hasGit: false, gitChangesOpen: false });
        else this.setState({ hasGit: true });
      }).catch(() => this.setState({ hasGit: false, gitChangesOpen: false }));
    });
  }

  componentDidMount() {
    this.startRender();
    this._attachMdCodeProbe();
    // 注册 ws 消息 handler。Provider 本身根据 cliMode/terminalVisible 决定何时建立 ws,
    // ChatView 不再自己 connect/close;handler 在 ws 重连后会自动继续收到新消息。
    if (this.context && this.context.addMessageHandler) {
      this._unsubWsHandler = this.context.addMessageHandler(this._onTerminalWsMessage);
    }
    if (this.context && this.context.addStateListener) {
      this._unsubWsState = this.context.addStateListener(this._onTerminalWsState);
    }
    // 检测项目是否有 git（优先多仓库 API，回退旧 API）
    this._detectGit();
    // Agent Team 启用状态从 props.claudeSettings 派生(由 SettingsContext 集中 fetch);
    // mount 时若 settings 已 ready 立即同步(启用/关闭都要覆盖乐观默认),否则等
    // componentDidUpdate 接力。claudeSettings 未 ready(null)时保留乐观默认 true。
    if (this.props.claudeSettings) {
      const enabled = this.props.claudeSettings?.env?.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS === '1';
      if (enabled !== this.state.agentTeamEnabled) this.setState({ agentTeamEnabled: enabled });
    }
    // 桌面模式：containerRef 在 first render 后就绪，cdU 第一帧调 controller.bind
    // virtuoso 模式：scrollerRef 回调里 controller.bind
    // touch 守卫与 ResizeObserver 由 controller 内部管理（首次 bind 时统一注册 document touch）
    if (!useVirtuoso && this.containerRef.current) {
      this._stickyController.bind(this.containerRef.current);
    }
    this._bindInputStackRO();
    this._bindChatScrollbarRO();
    this._bindSelectionQuoteListeners();
    // 初始化时吸附到 60cols(SDK 模式无主 PTY 面板可吸附,跳过)
    if (this.state.needsInitialSnap && this.props.cliMode && this.props.terminalVisible && !this.props.sdkMode) {
      this._snapToInitialPosition();
    }
    // 加载 Agent Team 预置项 (props.preferences 已 ready 时立即加载,
    // 否则 componentDidUpdate 接力。preset 写入由 SettingsContext.updatePreferences
    // setState 触发 props 变化,无需 window event)
    this._loadPresets();
  }

  // Measure inputStack height → root CSS variable (consumed by .inputStackSpacer and .stickyBottomBtn).
  // Uses offsetHeight (layout px) — both consumers live in the same layout coordinate system.
  // Called from componentDidMount and componentDidUpdate (ref may be null on first mount if loading).
  _bindInputStackRO() {
    const stackEl = this.inputStackRef.current;
    if (!stackEl || !stackEl.isConnected) return;
    if (this._inputStackRO) return; // already bound
    const setInputStackVar = () => {
      const el = this.inputStackRef.current;
      if (!el || !el.isConnected) {
        document.documentElement.style.removeProperty('--input-stack-height');
        return;
      }
      document.documentElement.style.setProperty('--input-stack-height', (el.offsetHeight || 0) + 'px');
    };
    setInputStackVar();
    if (typeof ResizeObserver !== 'undefined') {
      this._inputStackRO = new ResizeObserver(setInputStackVar);
      this._inputStackRO.observe(stackEl);
    }
  }

  // Measure the chat scroller's scrollbar gutter into --chat-scrollbar-width.
  // Classic scrollbars: offsetWidth - clientWidth is exact for the borderless
  // .container/Virtuoso scroller. Overlay scrollbars (macOS default, mobile) report 0,
  // so we fall back to a fixed minimum bleed to keep the floating scrollbar visible.
  // Reset to 0 when the scroller is missing so a stale inset never lingers.
  _measureChatScrollbarWidth() {
    const el = this._getScrollContainer();
    if (!el || !el.isConnected) {
      document.documentElement.style.setProperty('--chat-scrollbar-width', '0px');
      return;
    }
    const gutter = Math.max(0, el.offsetWidth - el.clientWidth);
    const w = gutter > 0 ? gutter : ChatView._overlayScrollbarBleed();
    document.documentElement.style.setProperty('--chat-scrollbar-width', w + 'px');
  }

  // Detect overlay-scrollable platform by probing a temporary overflow:scroll element.
  // Returns the fixed bleed width for overlay scrollbars, 0 for classic scrollbars.
  static _overlayScrollbarBleed() {
    if (ChatView._cachedOverlayBleed != null) return ChatView._cachedOverlayBleed;
    const probe = document.createElement('div');
    probe.style.overflow = 'scroll';
    probe.style.visibility = 'hidden';
    probe.style.position = 'absolute';
    probe.style.top = '-9999px';
    document.body.appendChild(probe);
    const gutter = probe.offsetWidth - probe.clientWidth;
    document.body.removeChild(probe);
    // Overlay scrollbars (macOS, mobile) report 0 → use a fixed bleed so the
    // floating scrollbar is not covered by the input-stack gradient.
    ChatView._cachedOverlayBleed = gutter === 0 ? 12 : 0;
    return ChatView._cachedOverlayBleed;
  }

  // (Re)bind when the scroller node is swapped (loading ↔ loaded, Virtuoso mount).
  // A classic scrollbar appearing/disappearing shrinks/grows the content box, which
  // ResizeObserver reports; only rebinding/mount does the direct measurement.
  _bindChatScrollbarRO() {
    const el = this._getScrollContainer();
    if (!el || !el.isConnected || this._chatScrollbarROEl === el) return;
    if (this._chatScrollbarRO) { this._chatScrollbarRO.disconnect(); this._chatScrollbarRO = null; }
    this._chatScrollbarROEl = el;
    this._measureChatScrollbarWidth();
    if (typeof ResizeObserver !== 'undefined') {
      this._chatScrollbarRO = new ResizeObserver(() => this._measureChatScrollbarWidth());
      this._chatScrollbarRO.observe(el);
    }
  }

  shouldComponentUpdate(nextProps, nextState) {
    return (
      nextProps.requests !== this.props.requests ||
      nextProps.mainAgentSessions !== this.props.mainAgentSessions ||
      nextProps.sessionUpperBoundTs !== this.props.sessionUpperBoundTs ||
      nextProps.streamingLatest !== this.props.streamingLatest ||
      nextProps.collapseToolResults !== this.props.collapseToolResults ||
      nextProps.expandThinking !== this.props.expandThinking ||
      nextProps.showFullToolContent !== this.props.showFullToolContent ||
      nextProps.minimalChat !== this.props.minimalChat ||
      nextProps.onlyCurrentSession !== this.props.onlyCurrentSession ||
      nextProps.isLocalLog !== this.props.isLocalLog ||
      nextProps.scrollToTimestamp !== this.props.scrollToTimestamp ||
      nextProps.cliMode !== this.props.cliMode ||
      nextProps.terminalVisible !== this.props.terminalVisible ||
      nextProps.userProfile !== this.props.userProfile ||
      nextProps.pendingUploadPaths !== this.props.pendingUploadPaths ||
      nextProps.isStreaming !== this.props.isStreaming ||
      nextProps.turnActive !== this.props.turnActive ||
      nextProps.lang !== this.props.lang ||
      nextProps.showThinkingSummaries !== this.props.showThinkingSummaries ||
      nextProps.fileLoading !== this.props.fileLoading ||
      nextProps.loadingProgress !== this.props.loadingProgress ||
      // Sharding (2026-11): the "load earlier history" button + its spinner are
      // driven by these — a shard load must re-render even when nothing else changed.
      nextProps.shards !== this.props.shards ||
      nextProps.shardLoading !== this.props.shardLoading ||
      nextProps.shardPrependCount !== this.props.shardPrependCount ||
      nextProps.claudeSettings !== this.props.claudeSettings ||
      nextProps.preferences !== this.props.preferences ||
      // 审批档位值要直达终端工具栏快捷菜单：不能只依赖 preferences 引用同批变化放行
      nextProps.autoApproveSeconds !== this.props.autoApproveSeconds ||
      nextProps.planAutoApproveSeconds !== this.props.planAutoApproveSeconds ||
      // 「问答题自动托管」档位同样直达快捷菜单（分钟语义,null=不托管）
      nextProps.askAutoAnswerMinutes !== this.props.askAutoAnswerMinutes ||
      // Session-history star-menu row (2026-10-06): the viewed project + attached session +
      // the resume handler feed the row's list scope / blue dot / confirm, so they must
      // re-render ChatView (and re-thread into ChatInputBar/TerminalPanel) on change.
      // viewInstance joins viewProject (2026-10-12): TerminalPanel renders per-workspace
      // scratch groups keyed on both — an instance-only change must re-render too.
      nextProps.viewProject !== this.props.viewProject ||
      nextProps.viewInstance !== this.props.viewInstance ||
      nextProps.attachedSid !== this.props.attachedSid ||
      nextProps.onResumeSession !== this.props.onResumeSession ||
      // File-explorer "New Workspace (Session)" launch callback — stable class field
      // today, but an inline replacement must still reach FileExplorer.
      nextProps.onLaunchWorkspace !== this.props.onLaunchWorkspace ||
      // Input-bar proxy hot-switch chip (2026-10-22, migrated from AppHeader): the proxy/model
      // props must reach ChatInputBar, or the chip never re-renders on hot-switch, role assignment,
      // or SDK launch-model lift.
      nextProps.sdkMode !== this.props.sdkMode ||
      nextProps.sdkModel !== this.props.sdkModel ||
      nextProps.proxyProfiles !== this.props.proxyProfiles ||
      nextProps.activeProxyId !== this.props.activeProxyId ||
      nextProps.defaultConfig !== this.props.defaultConfig ||
      nextProps.proxyRoles !== this.props.proxyRoles ||
      nextProps.proxyOfficialDefault !== this.props.proxyOfficialDefault ||
      nextProps.onProxyProfileChange !== this.props.onProxyProfileChange ||
      nextState !== this.state
    );
  }

  componentDidUpdate(prevProps, prevState) {
    // Reset the composer-hosted nav popover when the layout predicate flips off (terminal
    // opened in --terminal, sdkMode/cliMode flipped, etc.) — otherwise the flag survives
    // the popover's unmount and the popover re-opens on its own when the layout returns.
    if (this.state.promptNavOpen && !this._useComposerPromptNav()) {
      this.setState({ promptNavOpen: false });
    }
    // Restore active-agents panel when SDK mode activates (covers the case where
    // sdkMode flips to true after mount, e.g. /api/cli-mode resolves late).
    // Uses the last-known sessionId (may be null on cold load — restore skips gracefully).
    if (!prevProps.sdkMode && this.props.sdkMode) {
      restoreSdkTaskTrackerFromStorage(this._lastSdkSessionStateSid);
    }
    // Auto-hide the compact notice when a new turn starts (turnActive rising edge): mark the
    // currently-visible notices as dismissed so the banner clears itself once the new reply
    // begins, without needing a manual close. A compaction during/after this turn gets a fresh
    // ts and re-surfaces.
    if (!prevProps.turnActive && this.props.turnActive) {
      const notices = this.state.sdkCompactNotices || [];
      const dismissed = this.state.dismissedSdkCompactTs || [];
      const pending = notices.filter(n => !dismissed.includes(n.ts));
      if (pending.length > 0) {
        this.setState({ dismissedSdkCompactTs: [...dismissed, ...pending.map(n => n.ts)] });
      }
      // Compaction trigger: turn start (rising edge) — advance turnSeq + clear the checkpoint. The bubble stays up and never auto-closes
      // (the user requires manual close only); while a new turn is running the bubble's "Run compaction" is disabled by busy (never inject mid-stream),
      // clickable only after this turn ends and the session is idle. The injecting state is finalized by ack/sdk-compact.
      markTurnStart(this._compaction);
      this._clearCompactionCheckpoint();
      this._startForceCompactWatch(); // 900K streaming force: evaluate context_window while the turn is running
    }
    // Compaction trigger: turn end (falling edge). Evaluate only on a real end — fake falling edges from view switches/attach are
    // caught by _compactionArmed() (attachedSid/isLocalLog/cliMode gates) and the viewKey check.
    if (prevProps.turnActive && !this.props.turnActive) {
      this._stopForceCompactWatch(); // 900K force: stop as soon as the turn ends (turn-end decisions go through the normal checkpoint)
      this._onCompactionTurnEnd();
    }
    // Sharding (2026-11): a "load earlier history" prepend landed. Under the fold anchor
    // (2026-12): if the session is still folded, the prepended (older) items join the folded
    // region — bump revealOffset so the anchor holds and nothing auto-expands; if expanded,
    // they're simply visible. The identity guard below no longer wipes this (Commit 1).
    if (prevProps.shardPrependCount !== this.props.shardPrependCount) {
      const added = (this.props.shardPrependCount || 0) - (prevProps.shardPrependCount || 0);
      if (added > 0) {
        const st = this._foldState();
        if (!st.expanded) st.revealOffset += added;   // folded: older shard joins the folded region
        const prevLen = this.state.allItems?.length || 0;
        const rawItems = this.buildAllItems();
        const allItems = this._applyMobileSlice(rawItems);
        const addedCount = allItems.length - prevLen;
        if (useVirtuoso && this.virtuosoRef.current) {
          this.setState({ allItems, lastResponseItems: this._lastResponseItems, visibleCount: allItems.length }, () => {
            if (this.virtuosoRef.current && addedCount > 0) this.virtuosoRef.current.scrollToIndex({ index: addedCount, align: 'start' });
          });
        } else {
          const el = this.containerRef.current;
          const prevScrollHeight = el ? el.scrollHeight : 0;
          const prevScrollTop = el ? el.scrollTop : 0;
          this.setState({ allItems, lastResponseItems: this._lastResponseItems, visibleCount: allItems.length }, () => {
            if (el) {
              this._stickyController.suppressOnce();
              el.scrollTop = prevScrollTop + (el.scrollHeight - prevScrollHeight);
            }
          });
        }
      }
    }
    this._bindInputStackRO();
    this._bindChatScrollbarRO();
    // messageListWrap 节点可能因 loading↔loaded / virtuoso 切换被换掉,需要时重挂观察器
    this._attachMdCodeProbe();
    if (prevProps.isStreaming !== this.props.isStreaming) {
      this._streamSpinnerUrl = this.props.isStreaming
        ? (Math.random() < 0.5 ? orbitingUrl : shimmerUrl)
        : null;
    }
    // workspace 切换：projectName 变了 → 按新 key 重新 hydrate；scroll 快照同样作废。
    // ChatView 是 class 组件不能直接用 useSessionStoragePersistedSet hook，这里手抄同款
    // 守卫语义：`空 → 非空` 是 /api/project-name 异步到达的延迟初始化，**跳过 rehydrate**
    // 保留 ctor lazy load 后用户在此窗口内的内存操作；非空 → 非空 / 非空 → 空 才是真切换。
    // （scroll 快照无所谓延迟初始化，工作流上用户必须先打开文件才有快照，每次都清安全。）
    if (prevProps.projectName !== this.props.projectName) {
      if (prevProps.projectName) {
        this.setState({ fileExplorerExpandedPaths: loadExpandedPaths(this.props.projectName) });
      }
      this._fileScrollSnapshot = null;
      // Clear SDK session surface on workspace switch to prevent stale data.
      if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
      this.setState({ sdkCompactNotices: [], dismissedSdkCompactTs: [], sdkErrors: [], sdkRetry: null });
      // `'' → 真实名` 是延迟初始化（/api/project-name 异步到达），不是真切换：跳过 reset，
      // 否则刷新后刚回放落地的 sdk-skills 会被立即清空、menu 永久退到 fs 回退。
      if (prevProps.projectName) this._resetSlashMenuSurface();
    }
    // viewed-project 切换（multi-project 2026-10）：viewProject 变了 → 文件树展开态按新 key
    // 重 hydrate；git 检测重跑（目标项目可能有无 git）；当前文件/git diff/scroll 快照作废
    //（它们属于上一个 viewed 项目）。
    if (prevProps.viewProject !== this.props.viewProject) {
      if (prevProps.viewProject) {
        this.setState({ fileExplorerExpandedPaths: loadExpandedPaths(this.props.viewProject) });
      }
      this._fileScrollSnapshot = null;
      this.setState({ currentFile: null, currentGitDiff: null, htmlPreviewFile: null });
      this._detectGit();
      // The slow-upstream toast is cleared in the shared viewSwitched/planLostView/
      // instanceTransition block below (covers this transition too) — see
      // _clearSlowUpstreamToast. No standalone destroy here.
    }
    // Viewed-project / viewed-instance switch: the `/` menu's skill list belongs to the
    // previous workspace/instance — reset it so a stale list never bleeds across views.
    // `null → 真实值` 是视图恢复的延迟初始化（ws 连接/校验异步），不是真切换，跳过 reset。
    const viewSwitched = (prevProps.viewProject && prevProps.viewProject !== this.props.viewProject)
      || (prevProps.viewInstance && prevProps.viewInstance !== this.props.viewInstance);
    const viewIdentityChanged = prevProps.viewProject !== this.props.viewProject
      || prevProps.viewInstance !== this.props.viewInstance;
    const planLostView = viewIdentityChanged && this.state.pendingPlanApproval
      && !this._sdkFrameMatchesView(this.state.pendingPlanApproval);
    // Instance-level transitions (null→instance or instance→null within the SAME project)
    // must also clear the SDK approval/error surfaces: viewSwitched is false there, but
    // the old instance's ask/perm/sdkErrors would otherwise linger beside the replayed
    // new-instance ones (and a stale [retry] would target the wrong anchor).
    const instanceTransition = viewIdentityChanged && !!(prevProps.viewInstance || this.props.viewInstance);
    if (viewSwitched || planLostView || instanceTransition) {
      this._resetSlashMenuSurface();
      // Approval actions must belong to the view that presented them. A later
      // attach/replay can surface the pending request again in its owning view.
      this._clearPlanAutoApprove();
      // ask/perm follow the same ownership rule as plan ONLY in SDK mode: the attach
      // replay that restores them is SDK-only (replaySdkPendingApprovals). PTY hook
      // ask/perm are NOT replayed on attach (only on a fresh WS connect / onWsOpen), so
      // clearing them here would orphan a live PTY modal into a silent timeout-deny.
      this.setState({
        pendingPlanApproval: null, pendingPtyPlan: null, planAutoApproveCountdown: null,
        // The active-agents card auto-hides via its own taskStore subscription;
        // reset only the padding flag so a view/instance switch never leaves a
        // stale inset once the new view's card reports its own visibility.
        activeAgentsBarVisible: false,
        ...(this.props.sdkMode ? { pendingAsk: null, askQueue: [], pendingPermission: null, permissionQueue: [] } : {}),
      });
      // The tracked session id belongs to the previous view. Null it so the new view's
      // first sdk-session-state seeds the tracker boundary instead of a same-workspace
      // reset firing against a sid from a different workspace/instance.
      this._lastSdkSessionStateSid = null;
      // Mark the pendingAsk/pendingPtyPlan clears above as view-switch synthetic so the
      // bubble (in the cDU diff below) can tell AppBase to skip the dismissal wipe —
      // the attach replay re-bubbles the same id, and wiping would reopen a minimised modal.
      // Per slot: one view-switch can clear both, and each cDU branch consumes only its own.
      this._approvalViewSwitchClear.ptyPlan = true;
      this._approvalViewSwitchClear.ask = true;
      if (viewSwitched || planLostView) { this._planAutoCancelled.clear(); this._permAutoCancelled.clear(); }
      // Pinned sdk-error rows belong to the previous view's workspace/instance.
      this._clearSdkErrors();
      // The compaction confirm bar and trigger counters belong to the previous view: close the bar + reset the state
      // machine (viewKey change), preventing the old view's anchor/readings from wrongly injecting into the new session.
      this._clearCompactionCheckpoint();
      this._clearCompactionAckTimer();
      this._stopForceCompactWatch();
      this._compactionSdkUsage = null;
      // The 900K latch/cooldown belong to the previous workspace/instance too: a latch armed on view A
      // must not suppress view B's forced compaction (review P2-1 / correctness P3-8).
      this._forceCompactLatch = null;
      this._forceCompactLastFiredAt = 0;
      if (this.state.compactionBar) this._closeCompactionBar();
      resetTriggerState(this._compaction, { viewKey: this._compactionViewKey() });
      // The slow-upstream toast belongs to the workspace that emitted it. Destroy
      // alone is not enough — the 5s tick re-opens it while _slowUpstreamPending is
      // non-empty, and the resolved frame for the old view is dropped by
      // _sdkFrameMatchesView, so without this clear it revives ~5s later and (the
      // duration resetting on each re-open) never clears (review P1-1).
      this._clearSlowUpstreamToast();
    }
    // Close the `/` menu when its composer becomes hidden/inert — terminal opened or local-log
    // view entered — otherwise a stale open menu (old query) revives over the remounted empty
    // textarea and keeps swallowing ↑↓/Tab/Enter.
    if ((this.props.terminalVisible && !prevProps.terminalVisible)
      || (this.props.isLocalLog && !prevProps.isLocalLog)) {
      this._closeSlashMenu();
    }
    // currentFile 变（含切到 null）→ 上一文件的 scroll 快照失效，集中在 cdU 一处清，
    // 比在 8 个 setState({currentFile:...}) 站点各加一行更稳。fileVersion bump 走的是同
    // currentFile 的 remount 路径，currentFile 不变 → 快照保留 → 用于 restore，正合需求。
    if (prevState.currentFile !== this.state.currentFile) {
      this._fileScrollSnapshot = null;
    }
    // SettingsContext 异步 fetch 完成后,props.claudeSettings / props.preferences 才到达;
    // 同步派生的 agentTeamEnabled 与 _loadPresets 都需在这里接力。
    if (prevProps.claudeSettings !== this.props.claudeSettings) {
      const enabled = this.props.claudeSettings?.env?.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS === '1';
      if (enabled !== this.state.agentTeamEnabled) {
        this.setState({ agentTeamEnabled: enabled });
      }
      this._loadPresets();
    }
    if (prevProps.preferences !== this.props.preferences) {
      this._loadPresets();
    }
    // 扫描 messages 中所有 ExitPlanMode tool_use 的 input.planFilePath，按需异步拉取磁盘内容
    // 仅在 messages 引用变化时遍历（O(N) 低频），fetch 去重 + _unmounted 守卫
    if (prevProps.messages !== this.props.messages) {
      const messages = this.props.messages || [];
      const cache = this.state.planFileContents || {};
      for (const msg of messages) {
        if (!msg || msg.role !== 'assistant' || !Array.isArray(msg.content)) continue;
        for (const blk of msg.content) {
          if (!blk || blk.type !== 'tool_use' || blk.name !== 'ExitPlanMode') continue;
          const inp = blk.input || {};
          // 已有内联 plan 不需要读盘（input.plan 是首选）
          if (typeof inp.plan === 'string' && inp.plan.trim()) continue;
          const fp = inp.planFilePath;
          if (typeof fp !== 'string' || !fp) continue;
          if (cache[fp] !== undefined) continue;
          if (this._planFileFetches.has(fp)) continue;
          this._planFileFetches.add(fp);
          fetch(apiUrl(`/api/plan-file?path=${encodeURIComponent(fp)}`))
            .then(r => r.ok ? r.json() : null)
            .then(j => {
              if (this._unmounted) return;
              if (j && j.ok && typeof j.content === 'string') {
                this.setState(s => ({ planFileContents: { ...(s.planFileContents || {}), [fp]: j.content } }));
              }
            })
            .catch(() => { /* 文件不存在/拒绝 → 静默回退到其他源 */ });
        }
      }
    }
    // 派生 pendingPtyPlan from _currentLastPendingPlanId（与 inline 卡片同源）。
    // _currentLastPendingPlanId 由 buildAllItems 末尾镜像；只在 cliMode && !sdkMode 下生效
    // （红线 2：PTY 卡片/全局 modal 走 PTY 击键 input——SDK 模式服务端丢弃 input，canUseTool
    // 承诺永不 resolve，卡死；故 SDK 不派生 pendingPtyPlan。SDK 的 ExitPlanMode 改由
    // pendingPlanApproval 驱动，经 onPendingPtyPlan bubble 复用同一 planModeBox 卡片与 modal）。
    // _resolvedPlanIds 守用户已操作但 JSONL 还没回写 planApprovalMap 的短暂窗口（提交后到 tool_result 落盘之间），
    // 防 CDU 把 modal 重弹；过期项在 lpid 变化时（即旧 plan 真正 resolve）下面分支自动清出。
    {
      const lpid = this._currentLastPendingPlanId || null;
      const curPtyPlan = this.state.pendingPtyPlan;
      const skipped = lpid && this._resolvedPlanIds.has(lpid);
      if (this.props.cliMode && !this.props.sdkMode && lpid && !skipped) {
        if (!curPtyPlan || curPtyPlan.id !== lpid) {
          this.setState({ pendingPtyPlan: { id: lpid, prompt: null } });
        }
      } else if (curPtyPlan) {
        this.setState({ pendingPtyPlan: null });
      }
      // lpid 变化才更新 _lastObservedLpid + 清出过期项；不变时 no-op 节省每帧无谓写
      if (this._lastObservedLpid !== lpid) {
        if (this._lastObservedLpid) {
          this._resolvedPlanIds.delete(this._lastObservedLpid);
        }
        this._lastObservedLpid = lpid;
      }
    }
    // 通知父组件权限审批状态变化（用于移动端全局浮层）
    if (prevState.pendingPermission !== this.state.pendingPermission && this.props.onPendingPermission) {
      if (this.state.pendingPermission) {
        this.props.onPendingPermission({
          permission: this.state.pendingPermission,
          modelName: this._reqScanCache?.modelName,
          handlers: {
            allow: this.handlePermissionAllow,
            allowSession: this.props.sdkMode ? this.handlePermissionAllowSession : null,
            deny: this.handlePermissionDeny,
            cancelAutoApprove: this.state.pendingPermission?.source === 'pty' ? null : this.cancelPermissionAutoApprove,
          },
        });
      } else {
        this.props.onPendingPermission(null);
      }
    }
    // Plan modal bubble — single writer for BOTH transports, collapsed into one derived entry to
    // remove the SDK/PTY double-writer race and level-vs-edge misreads (two blocks 30 lines apart
    // could otherwise bubble plan then immediately null it in the same commit). A tab is either
    // PTY or SDK mode, so exactly one source is non-null at a time; PTY wins if both somehow set.
    // SDK ExitPlanMode reuses the 'ptyPlan' ApprovalModal kind — its planModeBox portals into
    // ctx.ptyPlanSlot by id, exactly like a PTY plan. Keyed by plan ID (not object identity):
    // sdk-plan-pending replay after a WS reconnect refreshes the object and must not reopen a
    // user-dismissed modal. Sound is fired by ApprovalModal (ptyPlan → 'planApproval').
    {
      const modeOn = this.props.sdkMode;
      const prevModeOn = prevProps.sdkMode;
      const curId = modeOn
        ? (this.state.pendingPlanApproval?.id ?? null)
        : (this.state.pendingPtyPlan?.id ?? null);
      const prevId = prevModeOn
        ? (prevState.pendingPlanApproval?.id ?? null)
        : (prevState.pendingPtyPlan?.id ?? null);
      const entered = curId != null && (curId !== prevId || modeOn !== prevModeOn);
      const left = prevId != null && (prevId !== curId || modeOn !== prevModeOn);
      if (this.props.onPendingPtyPlan) {
        if (entered) {
          this.props.onPendingPtyPlan({
            ptyPlan: modeOn ? this.state.pendingPlanApproval : this.state.pendingPtyPlan,
            handlers: modeOn
              ? {
                approve: this.handleSdkPlanOptionClick,
                feedbackSubmit: this.handleSdkPlanFeedbackSubmit,
                cancelAutoApprove: this.cancelPlanAutoApprove,
              }
              : {
                approve: this.handlePromptOptionClick,
                feedbackSubmit: this.handlePlanFeedbackSubmit,
              },
          });
        } else if (left) {
          // Same view-switch synthetic-clear tag as the ask bubble below: a cleared plan
          // that the attach replay re-bubbles must not lose its dismissal.
          const viewSwitchedClear = this._approvalViewSwitchClear.ptyPlan;
          this._approvalViewSwitchClear.ptyPlan = false;
          this.props.onPendingPtyPlan(viewSwitchedClear ? { reason: 'view-switch' } : null);
        }
      }
      // Electron main parity：badge / flashFrame / OS 通知 + 其他 tab chip。直换（A→B 同帧）时
      // 先发 resolved(prevId) 再发 pending(curId)，main 的 per-id Map 正确处理，badge 不差一。
      try {
        if (left) {
          window.tabBridge?.notifyPtyPlanResolved?.({ id: prevId, tabId: this.props.ownTabId ?? null });
        }
        if (entered) {
          window.tabBridge?.notifyPtyPlanPending?.({
            id: curId,
            payload: { projectName: this.props.projectName || '' },
            tabId: this.props.ownTabId ?? null,
          });
        }
      } catch { /* never throw from componentDidUpdate */ }
    }
    // Hosting: the fallback modal snapshots askAutoAnswerAt/askAutoCancelled at bubble time;
    // a meta-only change (ask-auto-cancel local/sibling, replay re-stamp) keeps pendingAsk's
    // identity, so re-bubble on an askMetaMap reference change too — same id, so the modal's
    // dismissed state is preserved (shouldWipeApprovalDismissal).
    const askMetaChanged = prevState.askMetaMap !== this.state.askMetaMap;
    if (prevState.pendingAsk !== this.state.pendingAsk || (askMetaChanged && this.state.pendingAsk)) {
      if (this.props.onPendingAsk) {
        if (this.state.pendingAsk) {
          // Hosting fields ride the bubble so the ApprovalModal FALLBACK form (no
          // transcript portal yet) renders the same countdown strip + cancel button.
          const askMeta = this.state.pendingAsk?.id ? this.state.askMetaMap?.[this.state.pendingAsk.id] : null;
          this.props.onPendingAsk({
            ask: this.state.pendingAsk,
            askAutoAnswerAt: askMeta?.autoAnswerAt ?? null,
            askAutoCancelled: askMeta?.autoCancelled === true,
            handlers: { submit: this.handleAskQuestionSubmit, cancel: this.handleAskCancel, cancelAutoHosting: this.handleAskAutoCancel },
          });
        } else {
          // The view-switch clear above wipes pendingAsk but is NOT a real dismissal —
          // the attach replay re-bubbles the same id. Tag it so AppBase skips the
          // dismissal wipe and a minimised modal stays minimised across the round-trip.
          const viewSwitchedClear = this._approvalViewSwitchClear.ask;
          this._approvalViewSwitchClear.ask = false;
          this.props.onPendingAsk(viewSwitchedClear ? { reason: 'view-switch' } : null);
        }
      }
      // ask transition 时显式通知 main 清聚合状态。覆盖两种迁移：
      //  (a) prev 有 → 当前 null（resolve / unmount / WS 断连 兜底）
      //  (b) prev 有 → 当前也有但 id 变了（head swap，promote 队列下一个 ask 上头时旧 id 必须先释放）
      // 正常 resolve 路径 server 已 process.send 过 (a)，(b) 是新增的多并发场景下 Electron pendingByTab
      // Map<id> 同步必需，否则 main 进程 dock badge / flashFrame 仍认为旧 ask 在挂着。
      try {
        if (typeof window !== 'undefined' && window.tabBridge?.notifyAskResolved
            && prevState.pendingAsk
            && (this.state.pendingAsk == null
                || this.state.pendingAsk.id !== prevState.pendingAsk.id)) {
          window.tabBridge.notifyAskResolved({
            id: prevState.pendingAsk.id,
            tabId: this.props.ownTabId ?? null,
          });
        }
      } catch {}
    }
    // Perm auto-approve lifecycle: turning the setting OFF mid-countdown must destroy
    // the server-side fallback timer too (explicit off = keep for manual review),
    // symmetric to the plan path below. Queued requests each armed their own server
    // timer at arrival, so cancel every queued id too, not just the displayed one.
    if (prevProps.autoApproveSeconds !== this.props.autoApproveSeconds && !this.props.autoApproveSeconds) {
      const cur = this.state.pendingPermission;
      if (cur?.id && cur.source !== 'pty' && !cur.autoCancelled) {
        this.cancelPermissionAutoApprove(cur.id);
      }
      for (const q of this.state.permissionQueue || []) {
        if (q?.id && q.source !== 'pty' && !q.autoCancelled && !this._permAutoCancelled.has(q.id)) {
          this.cancelPermissionAutoApprove(q.id);
        }
      }
    }
    // Plan auto-approve lifecycle: PTY and SDK share one timer, but only the active
    // transport's pending plan in the current view may be approved.
    {
      const curTarget = resolvePlanAutoApproveTarget({
        sdkMode: this.props.sdkMode,
        pendingPlanApproval: this.state.pendingPlanApproval,
        pendingPtyPlan: this.state.pendingPtyPlan,
        viewProject: this.props.viewProject || this.props.projectName || '',
        viewInstance: this.props.viewInstance || null,
      });
      const prevTarget = resolvePlanAutoApproveTarget({
        sdkMode: prevProps.sdkMode,
        pendingPlanApproval: prevState.pendingPlanApproval,
        pendingPtyPlan: prevState.pendingPtyPlan,
        viewProject: prevProps.viewProject || prevProps.projectName || '',
        viewInstance: prevProps.viewInstance || null,
      });
      const curPlanId = curTarget?.id ?? null;
      const prevPlanId = prevTarget?.id ?? null;
      const planChanged = prevPlanId !== curPlanId || prevTarget?.channel !== curTarget?.channel;
      const enableChanged = prevProps.planAutoApproveSeconds !== this.props.planAutoApproveSeconds;
      // The SDK pending entry carries the server-side deadline; PTY plans have none
      // (keystroke injection stays a client-side affair).
      const curPlan = curTarget?.channel === 'sdk' ? this.state.pendingPlanApproval : null;
      const curAuto = {
        autoApproveAt: curPlan?.autoApproveAt ?? null,
        autoApproveSeconds: curPlan?.autoApproveSeconds ?? null,
        autoCancelled: curPlan?.autoCancelled === true,
      };
      // Retain cancellation until this plan is resolved, so another plan or a
      // later attach replay cannot silently turn it back into an auto-approval.
      if (planChanged || enableChanged) {
        if (!curTarget) {
          this._clearPlanAutoApprove();
        } else if (enableChanged && !this.props.planAutoApproveSeconds) {
          // Preference switched off mid-countdown: destroy the server-side timer too
          // (explicit off = keep the plan for manual review).
          this.cancelPlanAutoApprove();
        } else if (enableChanged) {
          // 偏好换档（含关→开、N→-1）：帧里的 autoApproveSeconds 是请求到达时的快照，
          // 会盖住刚改的新档位。换档时以 props 为准重新武装（deadline 取服务端截止与
          // 新档的较早者），否则"刚点开却没反应"体感像坏了。
          this._clearPlanAutoApprove();
          const newSec = this.props.planAutoApproveSeconds;
          const serverDeadline = curAuto.autoApproveAt;
          const localDeadline = newSec > 0 ? Date.now() + newSec * 1000 : null;
          const deadline = (serverDeadline > 0 && localDeadline)
            ? Math.min(serverDeadline, localDeadline)
            : (localDeadline ?? serverDeadline);
          this._startPlanAutoApprove(curTarget.id, curTarget.channel, {
            autoApproveAt: deadline,
            autoApproveSeconds: newSec, // props 优先（覆盖帧快照）
            autoCancelled: curAuto.autoCancelled,
          });
        } else {
          // planChanged：以最新服务器截止/档位重新武装。
          // A cancelled plan remains guarded inside _startPlanAutoApprove.
          this._clearPlanAutoApprove();
          this._startPlanAutoApprove(curTarget.id, curTarget.channel, curAuto);
        }
      }
    }
    // Last Response 出现/消失时，Footer 高度变化会导致 Virtuoso atBottom 误判，需要重新吸底
    if (useVirtuoso && prevState.lastResponseItems !== this.state.lastResponseItems && this.state.stickyBottom) {
      this._stickyController.startSmoothFollow(this._virtuosoScrollerEl);
    }
    // 同样：Live streaming overlay 变化时也要重新吸底（丝滑缓动，避免每个 chunk 画面硬跳）。
    // pin 锁在更早会话时（sessionUpperBoundTs != null），streaming 来自未展示的更新会话，不应抢滚动。
    if (prevProps.streamingLatest !== this.props.streamingLatest && this.state.stickyBottom && this.props.sessionUpperBoundTs == null) {
      const el = useVirtuoso ? this._virtuosoScrollerEl : this.containerRef.current;
      if (el) this._stickyController.startSmoothFollow(el);
    }
    // sdk-error rows grow the tail too: desktop/iOS use a plain .container whose
    // content growth never re-sticks — follow explicitly when pinned at the bottom.
    if (prevState.sdkErrors !== this.state.sdkErrors && (this.state.sdkErrors || []).length > 0 && this.state.stickyBottom) {
      const el = useVirtuoso ? this._virtuosoScrollerEl : this.containerRef.current;
      if (el) this._stickyController.startSmoothFollow(el);
    }
    // Session switch within the same workspace (resume/detach changes attachedSid) —
    // the pinned rows belong to the previous session. The active-agents card needs
    // no explicit clear: the tracker resets on the new session's first frame and the
    // card auto-hides when no agent is active.
    if (prevProps.attachedSid !== this.props.attachedSid) {
      this._clearSdkErrors();
    }
    // Streaming border fade-out: when isStreaming goes from true to false, trigger fade
    if (prevProps.isStreaming && !this.props.isStreaming) {
      this.setState({ streamingFading: true });
      clearTimeout(this._streamingFadeTimer);
      this._streamingFadeTimer = setTimeout(() => {
        this.setState({ streamingFading: false });
      }, 500);
      // 真实停止落地：清除乐观标志与兜底定时器（正常路径，先于 4s 兜底）
      if (this.state.stopOptimistic) this._clearStopOptimistic();
    }
    // 如果 streaming 在 fade-out 期间恢复，立即取消 fade 避免 spinner 以 opacity:0 显示
    if (!prevProps.isStreaming && this.props.isStreaming && this.state.streamingFading) {
      clearTimeout(this._streamingFadeTimer);
      this.setState({ streamingFading: false });
    }
    // 新一轮在「本端 handleInputSend 之外」发起（中断后队列消息自动续发 / 其他 client / 直接 PTY 键入）：
    // isStreaming 升起的上升沿即视为陈旧乐观标志失效，立即清除——否则 uiStreaming 会被旧 stopOptimistic
    // 压住，最长到 4s 兜底才恢复，期间无 spinner、无停止按钮。
    if (!prevProps.isStreaming && this.props.isStreaming && this.state.stopOptimistic) {
      this._clearStopOptimistic();
    }
    // Handle files dropped onto the app — add to pendingImages, send at submit time
    if (this.props.pendingUploadPaths && this.props.pendingUploadPaths.length > 0
      && this.props.pendingUploadPaths !== prevProps.pendingUploadPaths) {
      for (const p of this.props.pendingUploadPaths) {
        const raw = p.replace(/^"|"$/g, '');
        this._addPendingImage(raw, 'drop');
      }
      if (this.props.onUploadPathsConsumed) this.props.onUploadPathsConsumed();
    }
    // 拖拽上传在途占位:AppBase 在 _onDrop 里维护 uploadingDrop([{id,name,url}]),与 pendingUploadPaths
    // 同款 prop-diff 调谐进本端 uploadingItems(按 id 增删,移除时撤销 objectURL)。
    if (this.props.uploadingDrop !== prevProps.uploadingDrop) {
      const cur = this.props.uploadingDrop || [];
      const prevDrop = prevProps.uploadingDrop || [];
      const curIds = new Set(cur.map(d => d.id));
      for (const d of cur) {
        if (!this.state.uploadingItems.some(u => u.id === d.id)) {
          this._applyUploading({ type: 'add', item: { id: d.id, name: d.name, previewUrl: d.url } });
        }
      }
      for (const d of prevDrop) {
        if (!curIds.has(d.id)) this._applyUploading({ type: 'remove', id: d.id });
      }
    }
    // 缓发 drain:在途上传清零(且确为「从有到无」的下降沿)→ 自动重跑 handleInputSend(此时 pendingImages 已含路径)。
    // 超时已先把 _sendDeferred 置 false,故超时后才 resolve 不会触发偷偷重发。
    if (this._sendDeferred
      && this.state.uploadingItems.length === 0
      && prevState.uploadingItems.length > 0) {
      this._sendDeferred = false;
      clearTimeout(this._sendDeferTimer);
      this.setState({ sendDeferred: false }, () => {
        if (this._unmounted) return;
        this.handleInputSend();
      });
    }
    if (prevProps.viewProject !== this.props.viewProject
      || prevProps.viewInstance !== this.props.viewInstance
      || prevProps.attachedSid !== this.props.attachedSid) {
      this.setState({ optimisticQueueMessages: [] });
      this._clearOptimisticQueueSweepTimer();
      // A parked transient-close queue belongs to the old view's conversation.
      this._parkedQueuedMessages = null;
      // Composer attachments belong to the old view's conversation. Reuse the
      // viewSwitched predicate from above so a null→real async instance init
      // does not count as a switch. attachedSid changes are user-driven or a
      // terminal-side boundary release (_detachedView) — both real switches.
      if (viewSwitched || prevProps.attachedSid !== this.props.attachedSid) { this._clearPendingImages(); this._clearPendingQuotes(); this._hideSelectionPopup(); this._selQuoteText = ''; }
      // A pure view switch (mainAgentSessions ref unchanged, so the sessions branch below is
      // skipped) must also reset the load-earlier expansion — the new view starts at the recent
      // window, matching the reset in the sessions-identity branch below.
      if (viewSwitched || prevProps.attachedSid !== this.props.attachedSid) this._mobileExtraItems = 0;
      // Fold state: view switch → bump the generation to drop any in-flight expand/anchor (the
      // fold entries themselves are keyed per session, so the new view simply uses its own entry).
      if (viewSwitched || prevProps.attachedSid !== this.props.attachedSid) { this._foldGen++; if (this._foldExpandRafId) { cancelAnimationFrame(this._foldExpandRafId); this._foldExpandRafId = null; } this._foldExpandingUi = false; this._pendingAnchor = null; }
    }
    if (prevProps.sessionUpperBoundTs !== this.props.sessionUpperBoundTs) {
      this._reconcileOptimisticQueueMessages();
      // Pinning to a historical session hides the card (showActiveAgentsBar gate);
      // the card auto-hides once no live agent remains, so no explicit clear here.
    }
    if (prevProps.mainAgentSessions !== this.props.mainAgentSessions) {
      this._reconcileOptimisticQueueMessages();
      // Attachment identity check runs on EVERY sessions ref change, OUTSIDE the
      // object-identity guard below: mergeMainAgentSessions mutates the last
      // session in place and returns only a fresh outer array, so an epoch-less
      // big-drop replacement (same object, re-stamped messages[0]._timestamp)
      // leaves `sessionsActuallyChanged` false while the conversation changed.
      {
        const nextIds = (this.props.mainAgentSessions || []).map(getSessionStableId);
        const prevIds = this._prevStableIds || [];
        // Empty prev = first commit after mount, not a switch (nothing to leave).
        // A shard prepend is the same conversation growing backwards — skip the
        // clear only when the baseline tail survived unchanged (a live append
        // landing in the same commit still clears).
        const shardPrepended = (this.props.shardPrependCount || 0) > (prevProps.shardPrependCount || 0);
        const tailUnchanged = prevIds.length > 0 && nextIds.length >= prevIds.length
          && prevIds[prevIds.length - 1] === nextIds[nextIds.length - 1];
        const identityChanged = prevIds.length > 0 && !(shardPrepended && tailUnchanged)
          && this._sessionListIdentityChanged(prevIds, nextIds);
        if (identityChanged) { this._clearPendingImages(); this._clearPendingQuotes(); this._hideSelectionPopup(); this._selQuoteText = ''; }
        // Only reset the load-earlier expansion on a REAL identity change; a streaming tick (new
        // ref, same identity) and a shard prepend (same conversation growing backwards) keep it —
        // otherwise an expanded history window would be thrown back to the default on every SSE
        // tick. (This reset used to run unconditionally below, also wiping the shard-prepend bump.)
        if (identityChanged) this._mobileExtraItems = 0;
        // Fold state: real identity change → bump the generation to drop in-flight expand/anchor
        // (entries are keyed per session, so the new session uses its own entry). A shard prepend
        // does not trigger this (exempted by identityChanged), so the folded region can absorb the
        // prepended older items.
        if (identityChanged) { this._foldGen++; if (this._foldExpandRafId) { cancelAnimationFrame(this._foldExpandRafId); this._foldExpandRafId = null; } this._foldExpandingUi = false; this._pendingAnchor = null; }
        this._prevStableIds = nextIds;
      }
      // sessions 引用变化 → 仅在 session 对象真正变化时重置增量状态
      // Plan 1 的 push 模式下，外层数组是浅拷贝（新引用），但 session 对象不变 → 保留增量状态
      if (this.props.mainAgentSessions !== this._prevSessions) {
        const prev = this._prevSessions || [];
        const next = this.props.mainAgentSessions || [];
        const sessionsActuallyChanged = prev.length !== next.length ||
          prev.some((s, i) => s !== next[i]);
        if (sessionsActuallyChanged) {
          this._incToolState = null;
          this._incToolProcessedCount = 0;
          this._incToolSessionIdx = -1;
          this._reqScanCache = { tsToIndex: {}, modelName: null, completedModelName: null, modelNameByReqIdx: [], subAgentEntries: [], processedCount: 0, subAgentProcessedCount: 0, requestCacheTokenMap: new Map(), globalIndexState: createEmptyGlobalIndexState(), globalIndexProcessedCount: 0 };
          this._sessionItemCache = [];
          this._responseThinkingRequests = null;
          this._responseThinkingIndex = null;
          this._responseThinkingMergeCache = new WeakMap();
          // session 元素引用真变化（冷加载整批换 session 对象 /切会话）→ 工具文件监听
          // 的增量游标一并失效重建（其 check() 自身的 requests 截短检测覆盖不了「等长但
          // 内容全换」的情形）。
          this._toolFileMonitor.resetCursors();
          // 会话/工作区切换：清除乐观停止标志，避免陈旧 true 泄漏到新会话
          if (this.state.stopOptimistic) this._clearStopOptimistic();
          // Session/workspace switch: drop the parked busy queue on BOTH sides — queued text
          // belongs to the old session's context and must not fire into the new one later.
          // MUST stay inside this guard: mainAgentSessions gets a fresh array reference on
          // every streaming SSE tick, so an unguarded clear would destroy the queue exactly
          // while Claude is busy (this feature's primary scenario).
          if (this.state.queuedMessages.length || this.state.optimisticQueueMessages.length) {
            this.setState({ queuedMessages: [], optimisticQueueMessages: [] });
            this._clearOptimisticQueueSweepTimer();
            if (this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
              this._inputWs.send(JSON.stringify({ type: 'queue-clear', project: prevProps.viewProject || prevProps.projectName, instanceKey: prevProps.viewInstance || null }));
            }
          }
          // The parked transient-close queue belongs to the old session too.
          this._parkedQueuedMessages = null;
        }
        this._prevSessions = this.props.mainAgentSessions;
      }
      // (The _mobileExtraItems reset moved up into the identityChanged block above — cleared only
      // on a real session-identity change; streaming ticks / shard prepends keep the expansion.)
      this.startRender();
      if (this.state.pendingInput) {
        this.setState({ pendingInput: null });
      }
      this._updateSuggestion();
      this._toolFileMonitor.check();
    } else if (prevProps.requests !== this.props.requests) {
      // requests（filteredRequests）变化但 mainAgentSessions 未变 → 重建 tsToIndex 避免索引偏移
      this._reqScanCache.tsToIndex = {};
      this._reqScanCache.modelName = null;
      this._reqScanCache.completedModelName = null;
      this._reqScanCache.modelNameByReqIdx = [];
      this._reqScanCache.processedCount = 0;
      this._reqScanCache.subAgentEntries = [];
      this._reqScanCache.subAgentProcessedCount = 0;
      this._reqScanCache.requestCacheTokenMap = new Map();
      this._reqScanCache.globalIndexState = createEmptyGlobalIndexState();
      this._reqScanCache.globalIndexProcessedCount = 0;
      this.startRender();
      // subAgent / teammate 的 tool_result 只走 requests 路径（不进 mainAgentSessions），
      // 必须在这里也调一次刷新检查，否则它们的文件修改完全感知不到
      this._toolFileMonitor.check();
    } else if (prevProps.thinkingRequests !== this.props.thinkingRequests
            || prevProps.collapseToolResults !== this.props.collapseToolResults
            || prevProps.expandThinking !== this.props.expandThinking
            || prevProps.showFullToolContent !== this.props.showFullToolContent
            || prevProps.minimalChat !== this.props.minimalChat
            || prevProps.showThinkingSummaries !== this.props.showThinkingSummaries
            || prevProps.onlyCurrentSession !== this.props.onlyCurrentSession
            || prevProps.sessionUpperBoundTs !== this.props.sessionUpperBoundTs) {
      // 这些显示开关只改 buildAllItems 的输出，不改 mainAgentSessions/requests 引用，故上面两条增量
      // 分支不会触发。allItems 缓存在 state（render 读 state.allItems），必须在此显式重建，否则切换开关
      // 后 SCU 虽放行 re-render，画面仍是旧 allItems（[对话] 与派生它的 [用户 Prompt 导航] 都不刷新）。
      const rawItems = this.buildAllItems();
      const allItems = this._applyMobileSlice(rawItems);
      this.setState({ allItems, lastResponseItems: this._lastResponseItems, visibleCount: allItems.length });
    }
    // localAskAnswers 变化时重建 Last Response，使交互表单切换到已回答的静态视图
    if (prevState.localAskAnswers !== this.state.localAskAnswers &&
        prevProps.mainAgentSessions === this.props.mainAgentSessions &&
        prevProps.requests === this.props.requests) {
      this.startRender();
    }
    // scrollToTimestamp changed (e.g. switching back from raw mode to chat): rebuild and scroll.
    if (!prevProps.scrollToTimestamp && this.props.scrollToTimestamp) {
      // If the jump target is in the folded (unrendered) earlier region, drop revealOffset to just
      // expose it (anchor mechanism) — otherwise the jump/search would fail. Mobile + desktop alike.
      const rawItems = this.buildAllItems();
      const targetIdx = this._scrollTargetIdx;
      if (targetIdx != null && !this.props.isLocalLog) {
        const st = this._foldState();
        if (targetIdx < st.revealOffset) st.revealOffset = targetIdx; // expand just enough to include the target
        if (st.revealOffset === 0) st.expanded = true;
      }
      const allItems = this._applyMobileSlice(rawItems);
      this.setState({ allItems, lastResponseItems: this._lastResponseItems, visibleCount: allItems.length }, () => this.scrollToBottom());
    }
    // SDK plan 到达/决议时重建 items:lastPendingPlanId（驱动卡片可交互 + portal）与 planApprovalMap
    // （驱动卡片 pending→approved/rejected）都烘进缓存的 ChatMessage element，只在 buildAllItems 内重建。
    // sdk-plan-pending 仅 setState pendingPlanApproval，不触发上面的 startRender 分支；toggleSig 只失效
    // buildAllItems 内部的 _sessionItemCache，没有此处显式重建它是惰性无效的。按 id 比较（非对象身份），
    // WS replay 同 id 不重建；startRender 不触碰 pendingPlanApproval，无回环。
    if (prevState.pendingPlanApproval?.id !== this.state.pendingPlanApproval?.id) {
      this.startRender();
    }
    if (isMobile && this.props.mobileChatVisible && !prevProps.mobileChatVisible) {
      // 显式动作（面板切显示）：清除用户滚动窗口，贴底不被残留窗口抑制
      this._stickyController.resetUserScrollState();
      requestAnimationFrame(() => {
        if (this.virtuosoRef.current) {
          this.virtuosoRef.current.scrollToIndex({ index: 'LAST' });
        } else {
          const el = this.containerRef.current;
          if (el) this._stickyController.writeUnderLock(el, el.scrollHeight);
        }
      });
    }
    // 不再在此建立 ws — Provider 通过 props.open 派生(cliMode || terminalVisible)集中管理
    if (!useVirtuoso) this._stickyController.bind(this.containerRef.current);
    // logfile 只读模式：非虚拟化平台自动渐进扩窗（替代手工「加载更多」），每步 setState 后
    // 经本钩子接力调度下一步，直到 _mobileSliceOffset 归零。
    this._maybeScheduleLocalLogAutoFill();
  }

  // ── Slow-upstream toast helpers (review P2-1) ───────────────────────────
  // The toast shows the OLDEST pending wait. duration:90 is a bounded fallback
  // so a lost sdk-slow-upstream-resolved frame can never pin it forever (P1-1);
  // the tick re-opens it with fresh elapsed time (re-open resets duration).
  _renderSlowUpstreamToast() {
    if (this._slowUpstreamPending.size === 0) return;
    let oldest = Infinity;
    for (const { startedAt } of this._slowUpstreamPending.values()) oldest = Math.min(oldest, startedAt);
    const seconds = Math.max(0, Math.round((Date.now() - oldest) / 1000));
    try {
      message.open({
        key: 'sdk-slow-upstream',
        type: 'info',
        content: t('ui.sdkSlowUpstream', { seconds }),
        duration: 90,
      });
    } catch {}
  }

  _armSlowUpstreamTick() {
    if (this._slowUpstreamTickTimer) return;
    this._slowUpstreamTickTimer = setInterval(() => {
      if (this._slowUpstreamPending.size === 0) { this._stopSlowUpstreamTick(); return; }
      this._renderSlowUpstreamToast();
    }, 5000);
  }

  _stopSlowUpstreamTick() {
    if (this._slowUpstreamTickTimer) { clearInterval(this._slowUpstreamTickTimer); this._slowUpstreamTickTimer = null; }
  }

  // Single teardown for the slow-upstream toast (review P1-1): stop the tick,
  // clear pending requestIds, and destroy the toast. Called on every
  // project/instance transition AND on unmount, so a lost resolved frame can
  // never leave a toast (or a tick that revives it) behind.
  _clearSlowUpstreamToast() {
    this._stopSlowUpstreamTick();
    this._slowUpstreamPending.clear();
    try { message.destroy('sdk-slow-upstream'); } catch {}
  }

  componentWillUnmount() {
    this._unmounted = true;
    this._slashSkillsSeq++; // invalidate any in-flight /api/skills pull so it never setStates post-unmount
    this._clearSlowUpstreamToast();
    this._splitDrag.dispose();
    if (this._planAutoTimer) { this._planAutoTimer(); this._planAutoTimer = null; } // deadlineCountdown stop()
    if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
    // Context compaction: clear all timers and pending-ack state (no setState / injection after unmount).
    this._clearCompactionCheckpoint();
    this._clearCompactionBarTimer();
    this._clearCompactionAckTimer();
    this._stopForceCompactWatch();
    this._compaction.pendingInject = null;
    // 缓发超时 timer + 残留上传占位的 objectURL 清扫(卸载中 drain/超时回调已各自 _unmounted 守卫)。
    clearTimeout(this._sendDeferTimer);
    for (const u of (this.state.uploadingItems || [])) { if (u.previewUrl) { try { URL.revokeObjectURL(u.previewUrl); } catch {} } }
    // 清理全局审批/通知 — 切 session/关 tab 时让 modal 同步消失，main 进程 badge 归零
    if (this.props.onPendingPermission) this.props.onPendingPermission(null);
    if (this.props.onPendingAsk) this.props.onPendingAsk(null);
    if (this.props.onPendingPtyPlan) this.props.onPendingPtyPlan(null);
    try {
      // PTY plan 与 SDK plan（复用 ptyPlan modal kind）都要通知 main 清 badge/通知。
      const unmountPlanId = this.state.pendingPtyPlan?.id
        ?? (this.props.sdkMode ? this.state.pendingPlanApproval?.id : null);
      if (unmountPlanId && typeof window !== 'undefined' && window.tabBridge?.notifyPtyPlanResolved) {
        window.tabBridge.notifyPtyPlanResolved({
          id: unmountPlanId,
          tabId: this.props.ownTabId ?? null,
        });
      }
      if (typeof window !== 'undefined' && window.tabBridge?.notifyAskResolved) {
        const tabId = this.props.ownTabId ?? null;
        if (this.state.pendingAsk) {
          try { window.tabBridge.notifyAskResolved({ id: this.state.pendingAsk.id, tabId }); } catch {}
        }
        // Drain queued asks too — Electron main keeps pendingByTab[tabId].ask as Map<id>,
        // so each must be removed individually or the badge / dock count goes stale.
        // Per-item try-catch：单条 IPC throw 不中断后续清理。
        for (const q of (this.state.askQueue || [])) {
          try { window.tabBridge.notifyAskResolved({ id: q.id, tabId }); } catch {}
        }
      }
    } catch {}
    if (this._queueTimer) clearTimeout(this._queueTimer);
    this._clearOptimisticQueueSweepTimer();
    if (this._autoFillRafId) { cancelAnimationFrame(this._autoFillRafId); this._autoFillRafId = null; }
    if (this._foldExpandRafId) { cancelAnimationFrame(this._foldExpandRafId); this._foldExpandRafId = null; }
    this._foldExpandingUi = false;
    this._pendingAnchor = null;
    this._ptyPrompt.dispose();
    this._toolFileMonitor.dispose();
    if (this._wsReconnectTimer) clearTimeout(this._wsReconnectTimer);
    if (this._planFeedbackTimer) clearTimeout(this._planFeedbackTimer);
    if (this._streamingFadeTimer) clearTimeout(this._streamingFadeTimer);
    if (this._stopOptimisticTimer) clearTimeout(this._stopOptimisticTimer);
    // ask 流计时器 / _pendingHookAnswers / _pendingCancelIds 的清理收口到控制器 dispose()
    this._askFlow.dispose();
    // ask-cancel ack 协议清理：_pendingFlushQueue 留在 ChatView（生产者 handleInputSend），
    // clearTimeout 所有 in-flight 500ms 兜底 timer，否则 unmount 后还会 fire → 被新 session 收到
    if (this._pendingFlushQueue) {
      for (const entry of this._pendingFlushQueue) clearTimeout(entry.tid);
      this._pendingFlushQueue.length = 0;
    }
    this._scrollHighlight.dispose();
    // markdown codespan 探测:断开观察器 + 取消待执行 flush
    if (this._mdProbeObserver) { this._mdProbeObserver.disconnect(); this._mdProbeObserver = null; }
    this._mdProbeObservedEl = null;
    if (this._mdProbeRaf) { cancelAnimationFrame(this._mdProbeRaf); this._mdProbeRaf = 0; }
    // 流式吸底统一清理:dispose 内会卸 RO + scroll listener + document touch + cancel 全部 rAF
    if (this._stickyController) this._stickyController.dispose();
    if (this._inputStackRO) { this._inputStackRO.disconnect(); this._inputStackRO = null; }
    document.documentElement.style.removeProperty('--input-stack-height');
    if (this._chatScrollbarRO) { this._chatScrollbarRO.disconnect(); this._chatScrollbarRO = null; }
    this._chatScrollbarROEl = null;
    document.documentElement.style.removeProperty('--chat-scrollbar-width');
    if (this._unsubWsHandler) { try { this._unsubWsHandler(); } catch {} this._unsubWsHandler = null; }
    if (this._unsubWsState) { try { this._unsubWsState(); } catch {} this._unsubWsState = null; }
    this._unbindSelectionQuoteListeners();
  }

  startRender() {
    if (this._queueTimer) clearTimeout(this._queueTimer);

    const rawItems = this.buildAllItems();
    const lastResponseItems = this._lastResponseItems;
    const allItems = this._applyMobileSlice(rawItems);
    this._prevItemsLen = allItems.length;

    this.setState({ allItems, lastResponseItems, visibleCount: allItems.length, loading: false },
      () => {
        // (a) 跳转语义优先（scrollToTimestamp / _scrollTargetIdx）
        if (this._scrollTargetIdx != null || this.props.scrollToTimestamp) {
          this.scrollToBottom();
          return;
        }
        // (b) sticky 时同步写到底（避免 React 18 batched commit 后一帧"先看顶后瞬移"）
        // 先 refreshFollowTarget 复用一次 forced layout，writeUnderLock 直接用缓存值（修补 1）
        // 用户滚动窗口内不硬贴底（用户意志优先，停手终判会补追）
        if (this.state.stickyBottom && !this._stickyController.isUserScrolling()) {
          const el = useVirtuoso ? this._virtuosoScrollerEl : this.containerRef.current;
          if (el) {
            this._stickyController.refreshFollowTarget(el);
            this._stickyController.writeUnderLock(el, el.scrollHeight);
          }
        }
      });
  }

  queueNext(current, total) {
    if (current >= total) return;
    this._queueTimer = setTimeout(() => {
      this.setState({ visibleCount: current + 1 }, () => {
        this.scrollToBottom();
        this.queueNext(current + 1, total);
      });
    }, randomInterval());
  }

  _isNearBottom() {
    const el = this.containerRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= 30;
  }

  // 保留方法名（queueNext L759 仍在调）；常规吸底与跳转分流，常规吸底走 controller.writeUnderLock
  scrollToBottom() {
    // 单点守卫：用户滚动窗口内常规吸底分支全部停摆（含 Virtuoso scrollToIndex 兜底），
    // 跳转分支（scrollToTimestamp）不受影响
    const shouldStick = this.state.stickyBottom && !this._stickyController.isUserScrolling();
    // scrollToTimestamp 的目标不在当前渲染集合内（典型：被「仅展示当前会话」隐藏到更早 session —
    // tsItemMap 不含该 ts → _scrollTargetIdx 为 null、目标 ref 也未绑定）：下面两个平台跳转分支都不会
    // 命中，父层 chatScrollToTs 便永远清不掉，后续对任意 ts 的跳转全部失效。这里兜底清除该请求
    // （不跳转，继续按常规吸底渲染当前会话）。
    if (this.props.scrollToTimestamp && this._scrollTargetIdx == null && !this._scrollTargetRef.current) {
      if (this.props.onScrollTsDone) this.props.onScrollTsDone();
    }
    // 移动端 Virtuoso：跳转分支
    if (useVirtuoso && this.virtuosoRef.current) {
      if (this._scrollTargetIdx != null) {
        this.virtuosoRef.current.scrollToIndex({ index: this._scrollTargetIdx, align: 'center' });
        const targetTs = this.props.scrollToTimestamp;
        this._scrollTargetRef = React.createRef();
        if (targetTs) {
          this.setState({ highlightTs: targetTs, highlightFading: false });
          this._scrollHighlight.bind();
        }
        if (this.props.onScrollTsDone) this.props.onScrollTsDone();
        return;
      }
      if (shouldStick) {
        const scroller = this._virtuosoScrollerEl;
        if (scroller) {
          this._stickyController.writeUnderLock(scroller, scroller.scrollHeight);
        } else {
          this.virtuosoRef.current.scrollToIndex({ index: 'LAST', behavior: 'auto' });
        }
      }
      return;
    }
    // 桌面端/iPad/iPhone：scrollToTimestamp 跳转分支
    if (this._scrollTargetRef.current && this.props.scrollToTimestamp) {
      const targetEl = this._scrollTargetRef.current;
      const container = this.containerRef.current;
      if (container && targetEl.offsetHeight > container.clientHeight) {
        targetEl.scrollIntoView({ block: 'start', behavior: 'instant' });
      } else {
        targetEl.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      const targetTs = this.props.scrollToTimestamp;
      this._scrollTargetRef = React.createRef();
      if (targetTs) {
        this.setState({ highlightTs: targetTs, highlightFading: false });
        this._scrollHighlight.bind();
      }
      if (this.props.onScrollTsDone) this.props.onScrollTsDone();
      return;
    }
    // 常规吸底：走 controller writeUnderLock（lock 引用计数 + 防 onScroll 翻 sticky）
    if (shouldStick) {
      const el = this.containerRef.current;
      if (el) this._stickyController.writeUnderLock(el, el.scrollHeight);
    }
  }

  // 流式吸底状态机已收敛进 src/utils/stickyBottomController.js（StickyBottomController 实例）：
  //   - bind/unbind/dispose、scroll/RO 监听、引用计数 lock、双 rAF 缓动、用户滚动意图暂停窗口、决策去重
  //   - notifyAtBottom（Virtuoso 接管）、suppressOnce（handleLoadMore 用）、writeUnderLock（唯一写入）
  // 本类仅持 controller 实例（this._stickyController），所有 scrollTop 写入走 controller.writeUnderLock。

  // 稳定引用:传给被 AppHeader.renderTokenStats 缓存的 <ToolsHelp closeParent>,
  // 避免每次渲染新建闭包导致缓存子树持有过期引用(memo key 不含 closeParent)。
  _closeTokenStatsPopover = () => this.setState({ tokenStatsPopoverOpen: false });

  handleStickToBottom = () => {
    // 显式动作清除用户滚动窗口：在 setState 之前同步调，让 userScrolling:false 与
    // stickyBottom:true 同一 React 批次 commit，followOutput 不出现中间帧
    this._stickyController.resetUserScrollState();
    this.setState({ stickyBottom: true }, () => {
      if (useVirtuoso && this.virtuosoRef.current) {
        this.virtuosoRef.current.scrollToIndex({ index: 'LAST', behavior: 'smooth' });
      } else {
        const el = this.containerRef.current;
        if (el) this._stickyController.writeUnderLock(el, el.scrollHeight);
      }
    });
  };

  _addPendingImage = (path, source, isDir = false) => {
    if (!isSafeAttachmentPath(path)) return;
    this.setState(prev => {
      if (prev.pendingImages.length >= 20) return null; // cap
      if (prev.pendingImages.some(img => img.path === path)) return null; // dedup
      return { pendingImages: [...prev.pendingImages, { path, source, isDir }] };
    });
  };

  _removePendingImage = (index) => {
    this.setState(prev => {
      const img = prev.pendingImages[index];
      if (!img) return null;
      const next = prev.pendingImages.filter((_, i) => i !== index);
      // Notify other clients to remove the same file
      if (img.path && this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
        this._inputWs.send(JSON.stringify({ type: 'image-remove-notify', path: img.path }));
      }
      return { pendingImages: next };
    });
  };

  _clearPendingImages = () => {
    if (this.state.pendingImages.length > 0) {
      this.setState({ pendingImages: [] });
    }
  };

  // ── Selection → quote chips ─────────────────────────────────────────────────
  // A floating "add to chat" button (i18n key ui.chatQuote.addToChat) appears when the user
  // selects text inside a single assistant bubble's quotable region (markdown `.chat-md`, or a
  // `[data-ccv-quotable]` region such as Edit/Write diff code). Clicking it pushes the selection
  // into pendingQuotes; the chips ride the composer attachment strip and are sent as a `> `
  // blockquote prefix.
  //
  // The mouse show path is `mouseup` (so the button does not dance mid-drag); touch and
  // keyboard selections never fire a list mouseup, so `selectionchange` (debounced) shows the
  // popup for them once the mouse-drag flag is clear. scroll/resize/pointerdown-outside hide it.

  _bindSelectionQuoteListeners = () => {
    if (this._selQuoteBound) return;
    this._selQuoteBound = true;
    this._onSelChange = () => this._handleSelectionChange();
    this._onSelScroll = (e) => this._handleSelScroll(e);
    this._onSelResize = () => this._hideSelectionPopup();
    // Reset the mouse-drag flag even when the button is released outside the message list.
    this._onSelDocMouseUp = () => { this._selMouseDown = false; };
    // Dismiss the popup when the user presses anywhere outside the floating button (e.g. opening
    // a sidebar file overlay, clicking the header/terminal). The button is portaled to body and
    // marked with data-ccv-selection-quote-btn so we can exclude it. This is pointerdown (not click)
    // because a text selection survives button clicks, so selectionchange alone won't dismiss.
    this._onSelDocPointerDown = (e) => {
      if (!this.state.selectionPopup) return;
      const t0 = e && e.target;
      if (t0 && t0 instanceof Element && t0.closest('[data-ccv-selection-quote-btn]')) return;
      this._hideSelectionPopup();
    };
    document.addEventListener('selectionchange', this._onSelChange);
    // capture phase so the inner Virtuoso / .container scroller's scroll reaches us.
    document.addEventListener('scroll', this._onSelScroll, true);
    document.addEventListener('mouseup', this._onSelDocMouseUp);
    document.addEventListener('pointerdown', this._onSelDocPointerDown, true);
    window.addEventListener('resize', this._onSelResize);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', this._onSelResize);
  };

  _unbindSelectionQuoteListeners = () => {
    if (!this._selQuoteBound) return;
    this._selQuoteBound = false;
    document.removeEventListener('selectionchange', this._onSelChange);
    document.removeEventListener('scroll', this._onSelScroll, true);
    document.removeEventListener('mouseup', this._onSelDocMouseUp);
    document.removeEventListener('pointerdown', this._onSelDocPointerDown, true);
    window.removeEventListener('resize', this._onSelResize);
    if (window.visualViewport) window.visualViewport.removeEventListener('resize', this._onSelResize);
    if (this._selQuoteRaf) { cancelAnimationFrame(this._selQuoteRaf); this._selQuoteRaf = 0; }
  };

  // selectionchange: keep an already-shown popup in sync (hide when the selection becomes
  // invalid), AND surface the popup for non-mouse selections (touch long-press + selection
  // handles, keyboard Shift+arrow) which never fire a list `mouseup`. The mouse path stays on
  // mouseup so a mid-drag selection doesn't make the button dance; this debounce (rAF + a
  // trailing validity re-check) only *shows* when no popup is up yet.
  _handleSelectionChange = () => {
    if (this._selQuoteRaf) cancelAnimationFrame(this._selQuoteRaf);
    this._selQuoteRaf = requestAnimationFrame(() => {
      this._selQuoteRaf = 0;
      if (this._unmounted) return;
      if (this.state.selectionPopup) {
        // Already shown: track the live selection (touch-handle drags / Shift+arrow change it
        // without any list mouseup). The rAF debounce absorbs per-move jitter.
        this._syncQuotePopup();
        return;
      }
      // Not shown: surface for keyboard/touch selections. Skip while a mouse drag is in
      // progress (mousedown tracked via _selMouseDown) so desktop drag stays on mouseup.
      if (this._selMouseDown) return;
      this._syncQuotePopup();
    });
  };

  // Single show/sync path: validate the selection against a single assistant bubble's quotable
  // region (markdown `.chat-md`, or a `[data-ccv-quotable]` region such as Edit/Write diff code),
  // then write the ref-held text + popup position. Returns true when the popup is showing.
  // The click handler reads the ref-held text (not the live selection, which collapses on click),
  // so `_selQuoteText` always tracks the selection that the popup currently points at.
  _syncQuotePopup = () => {
    const sel = window.getSelection();
    if (selectionInSingleAssistantQuoteRegion(sel)) {
      const text = sel.toString();
      const pos = selectionPopupPosition(sel);
      if (text.trim() && pos) {
        this._selQuoteText = text;
        // Skip the setState when nothing moved, so a steady selection doesn't re-render ChatView.
        const cur = this.state.selectionPopup;
        if (!cur || cur.left !== pos.left || cur.top !== pos.top || cur.above !== pos.above || text !== this._selQuoteTextPrev) {
          this._selQuoteTextPrev = text;
          this.setState({ selectionPopup: { left: pos.left, top: pos.top, above: pos.above } });
        }
        return true;
      }
    }
    this._hideSelectionPopup();
    return false;
  };

  // The capture-phase scroll listener hears EVERY document scroll, including the xterm
  // viewport (terminal streaming) and unrelated panels. Only a scroll inside the chat message
  // list invalidates the selection's viewport rect, so ignore anything outside it — otherwise
  // the popup dies within a frame whenever the terminal or live answer is streaming.
  _handleSelScroll = (e) => {
    if (!this.state.selectionPopup) return;
    const wrap = this._mdProbeWrapRef && this._mdProbeWrapRef.current;
    const target = e && e.target;
    if (wrap && target && target instanceof Node && wrap.contains(target)) this._hideSelectionPopup();
  };

  _onMessageListMouseDown = () => {
    // Mark a mouse-driven selection drag; the selectionchange show path stays quiet until
    // mouseup so the button does not dance mid-drag. Reset on the next mouseup anywhere.
    this._selMouseDown = true;
  };

  _onMessageListMouseUp = () => {
    this._selMouseDown = false;
    this._syncQuotePopup();
  };

  _hideSelectionPopup = () => {
    if (this.state.selectionPopup) this.setState({ selectionPopup: null });
  };

  // Floating button click. The button uses onMouseDown preventDefault so the selection (and
  // this popup) survive until the click fires; we read the ref-held text, not the live
  // selection, which may already be collapsing.
  _handleAddQuoteFromPopup = () => {
    const text = this._selQuoteText;
    this._hideSelectionPopup();
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
    if (text && text.trim()) this._addPendingQuote(text);
  };

  _addPendingQuote = (text) => {
    // Cap/truncate a single quote so selecting an entire long answer cannot produce a huge
    // bracketed paste / oversized optimistic bubble. No user feedback on cap/dedup, mirroring
    // pendingImages.
    const trimmed = truncateQuote(text);
    if (!trimmed) return;
    this.setState(prev => {
      if (prev.pendingQuotes.length >= 20) return null; // cap, mirrors pendingImages
      if (prev.pendingQuotes.some(q => q.text === trimmed)) return null; // dedup
      return { pendingQuotes: [...prev.pendingQuotes, { text: trimmed }] };
    });
  };

  _removePendingQuote = (index) => {
    this.setState(prev => ({ pendingQuotes: prev.pendingQuotes.filter((_, i) => i !== index) }));
  };

  _clearPendingQuotes = () => {
    if (this.state.pendingQuotes.length > 0) {
      this.setState({ pendingQuotes: [] });
    }
  };



  // True when the session LIST identity changed (session switch / new session
  // appended), not merely session object identities: same-conversation rebuilds
  // (applyInPlaceLastMsgReplace, cold-load/shard replays) clone session objects
  // but preserve each session's messages[0]._timestamp, and getSessionStableId
  // compares that value — so their ids are unchanged. Both arguments are arrays
  // of stable-id VALUES (see the `_prevStableIds` cache): a null/undefined id
  // on either side is treated as changed (sessions without messages[0] have no
  // stable identity to compare).
  _sessionListIdentityChanged(prevIds, nextIds) {
    if (prevIds.length !== nextIds.length) return true;
    return prevIds.some((id, i) => id == null || nextIds[i] == null || id !== nextIds[i]);
  }

  // ===== 上传在途占位 + 缓发(defer) =====
  // 上传一开始(ChatInputBar 粘贴/选图、AppBase 拖拽)就登记占位,resolve/reject 时撤销;
  // 撤销 objectURL 的副作用由本方法执行(reduceUploading 只计算需 revoke 的 url 列表)。
  _applyUploading = (action) => {
    this.setState(prev => {
      const { next, revoke } = reduceUploading(prev.uploadingItems, action);
      if (next === prev.uploadingItems) return null;
      for (const url of revoke) { try { URL.revokeObjectURL(url); } catch {} }
      return { uploadingItems: next };
    });
  };

  // ChatInputBar 上传开始/结束回调(选图 + 粘贴)。onUploadEnd 的 path 仅用于配对结束,
  // 真正落 pendingImages 仍走既有 onUploadPath→handleUploadPath(保持广播 image-upload-notify)。
  handleUploadStart = (id, name, previewUrl) => this._applyUploading({ type: 'add', item: { id, name, previewUrl } });
  handleUploadEnd = (id) => this._applyUploading({ type: 'remove', id });

  // 缓发:有上传在途时被调用。幂等(挡双 Enter / IME 合成结束双触发);10s 超时兜底只提示、不发纯文字。
  _deferSend = () => {
    if (this._sendDeferred) return;
    this._sendDeferred = true;
    this.setState({ sendDeferred: true });
    clearTimeout(this._sendDeferTimer);
    this._sendDeferTimer = setTimeout(() => {
      if (this._unmounted || !this._sendDeferred) return;
      this._sendDeferred = false;
      this.setState({ sendDeferred: false });
      message.error(t('ui.chatInput.uploadTimeout'));
    }, UPLOAD_DEFER_TIMEOUT_MS);
  };

  _clearDeferSend = () => {
    if (!this._sendDeferred && !this.state.sendDeferred) return;
    this._sendDeferred = false;
    clearTimeout(this._sendDeferTimer);
    this.setState({ sendDeferred: false });
  };

  // logfile 只读模式（非虚拟化平台：桌面/iOS/iPad）自动渐进扩窗——替代手工点击「加载更多」。
  // 每个 rAF 帧执行一步 handleLoadMore（帧间让出主线程给绘制/输入，避免单次全量挂 DOM 的长任务卡死，
  // 见 DESKTOP_ITEM_LIMIT 注释），沿用其滚动补偿保持视口稳定；componentDidUpdate 接力续步直到全量渲染完成。
  _maybeScheduleLocalLogAutoFill() {
    if (!this.props.isLocalLog || useVirtuoso) return;
    if (this._mobileSliceOffset <= 0 || this._autoFillRafId || this._unmounted) return;
    this._autoFillRafId = requestAnimationFrame(() => {
      this._autoFillRafId = null;
      if (this._unmounted || this._mobileSliceOffset <= 0) return;
      this.handleLoadMore();
    });
  }

  handleLoadMore = () => {
    this._mobileExtraItems += MOBILE_LOAD_MORE_STEP;
    const prevLen = this.state.allItems?.length || 0;
    const rawItems = this.buildAllItems();
    const allItems = this._applyMobileSlice(rawItems);
    const addedCount = allItems.length - prevLen;
    if (useVirtuoso && this.virtuosoRef.current) {
      this.setState({ allItems, lastResponseItems: this._lastResponseItems, visibleCount: allItems.length }, () => {
        if (this.virtuosoRef.current && addedCount > 0) {
          this.virtuosoRef.current.scrollToIndex({ index: addedCount, align: 'start' });
        }
      });
    } else {
      const el = this.containerRef.current;
      const prevScrollHeight = el ? el.scrollHeight : 0;
      const prevScrollTop = el ? el.scrollTop : 0;
      this.setState({ allItems, lastResponseItems: this._lastResponseItems, visibleCount: allItems.length }, () => {
        if (el) {
          // suppressOnce：随后 RO fire（DOM 长高）期间锁短路，防止"维持位置"被吸底覆盖
          this._stickyController.suppressOnce();
          const newScrollHeight = el.scrollHeight;
          el.scrollTop = prevScrollTop + (newScrollHeight - prevScrollHeight);
        }
      });
    }
  };

  _getScrollContainer() {
    return useVirtuoso ? this._virtuosoScrollerEl : this.containerRef.current;
  }


  // 派生 per-keyPrefix 的 _mergedAskAnswerMap：cached.askAnswerMap 是原地 mutate 的，引用永远不变；
  // 用 _askDirty + localAsk 引用 + 上一轮 cache 引用做三信号失效判断。
  // localAsk（用户乐观更新缓存）每次提交都换新引用，要并入失效信号，否则用户答题后到 server ack 之间 UI 会闪回 pending。
  // 永远 spread 创建新引用，让下游 ChatMessage SCU 检测到 askAnswerMap 变化（修老 bug：local 空时复用 cached 引用导致 SCU 不命中）。
  _getMergedAskAnswerMap(messages, keyPrefix, localAsk) {
    const cached = getToolResultCache(messages);
    const askMap = cached?.askAnswerMap || EMPTY_MAP;
    const askDirty = cached?._askDirty || 0;
    if (!this._mergedAskAnswerMapByKey) this._mergedAskAnswerMapByKey = {};
    if (!this._prevAskCacheByKey) this._prevAskCacheByKey = {};
    if (!this._prevAskDirtyByKey) this._prevAskDirtyByKey = {};
    if (!this._prevAskLocalByKey) this._prevAskLocalByKey = {};
    if (this._prevAskCacheByKey[keyPrefix] !== askMap
        || this._prevAskDirtyByKey[keyPrefix] !== askDirty
        || this._prevAskLocalByKey[keyPrefix] !== localAsk) {
      const hasLocal = localAsk && Object.keys(localAsk).length > 0;
      this._mergedAskAnswerMapByKey[keyPrefix] = hasLocal
        ? { ...askMap, ...localAsk }
        : { ...askMap };
      this._prevAskCacheByKey[keyPrefix] = askMap;
      this._prevAskDirtyByKey[keyPrefix] = askDirty;
      this._prevAskLocalByKey[keyPrefix] = localAsk;
    }
    return this._mergedAskAnswerMapByKey[keyPrefix];
  }

  // 派生 per-session 的 _mergedPlanApprovalMap：cached.planApprovalMap 是原地 mutate 的，引用永远不变；
  // 用 _planDirty + 上一轮 cache 引用做失效判断，每次内容变化时创建一个新引用 {} 覆盖。
  // keyPrefix 区分 main session（s${si}）vs sub-agent（tm${si}），避免互相覆盖。
  // FULL HIT 路径（_sessionItemCache 命中）和内部 renderSessionMessages 都调用此方法，引用保持一致。
  _getMergedPlanApprovalMap(messages, keyPrefix) {
    const cached = getToolResultCache(messages);
    if (!cached) return EMPTY_MAP;
    const planDirty = cached._planDirty || 0;
    if (!this._mergedPlanApprovalMapByKey) this._mergedPlanApprovalMapByKey = {};
    if (!this._prevPlanCacheByKey) this._prevPlanCacheByKey = {};
    if (!this._prevPlanDirtyByKey) this._prevPlanDirtyByKey = {};
    if (this._prevPlanCacheByKey[keyPrefix] !== cached.planApprovalMap
        || this._prevPlanDirtyByKey[keyPrefix] !== planDirty) {
      this._mergedPlanApprovalMapByKey[keyPrefix] = { ...cached.planApprovalMap };
      this._prevPlanCacheByKey[keyPrefix] = cached.planApprovalMap;
      this._prevPlanDirtyByKey[keyPrefix] = planDirty;
    }
    return this._mergedPlanApprovalMapByKey[keyPrefix];
  }

  // 浏览本地历史日志时为 true；CLI / SDK 实时会话为 false。
  // 用作 ChatMessage 的 isHistoryLog prop，控制时间戳 compact 显示。
  _getIsHistoryLog() {
    return !this.props.cliMode && !this.props.sdkMode;
  }

  // teammateIdentity: only set by _buildTeammateFallbackItems (teammate session
  // logs). Assistant rows then carry the TEAMMATE's identity (label + portrait
  // via ChatMessage's teammate branch) instead of the model identity — a model
  // logo + model name on those rows reads as the MainAgent speaking in the
  // teammate's own log. animateAvatar:false keeps a long historic transcript
  // from mass-playing draw-ins (the fallback path returns before the
  // avatar-animation post-pass, and raw body.messages carry no timestamps).
  _getResponseThinkingIndex(requests) {
    if (this._responseThinkingRequests !== requests) {
      this._responseThinkingRequests = requests;
      this._responseThinkingIndex = buildResponseThinkingIndex(requests, isMainAgent);
    }
    return this._responseThinkingIndex;
  }

  renderSessionMessages(messages, keyPrefix, resolveModelInfo, tsToIndex, requestCacheTokenMap, startIdx = 0, teammateIdentity = null, displayContents = null, queuedPrompts = []) {
    const { userProfile, collapseToolResults, expandThinking, showFullToolContent, showThinkingSummaries, onViewRequest } = this.props;
    const isHistoryLog = this._getIsHistoryLog();
    // 增量 / WeakMap 缓存
    let cached = getToolResultCache(messages);
    // V2 live split rows merge tool_use blocks into an already-scanned message
    // (message count unchanged, content grown) — collect them so the incremental
    // scan can re-register the newly merged tool_use ids.
    let mergedToolUses = null;
    if (cached) {
      const scanEnd = Math.min(this._incToolProcessedCount, messages.length);
      for (let i = 0; i < scanEnd; i++) {
        const m = messages[i];
        if (m && Array.isArray(m._toolUses) && m._toolUses.length > 0) {
          (mergedToolUses = mergedToolUses || []).push(...m._toolUses);
        }
      }
    }
    if (cached && messages.length > this._incToolProcessedCount) {
      // WeakMap 命中但 messages 增长了（push 模式增量追加）→ 只处理新增消息的 tool 映射
      appendToolResultMap(cached, messages, this._incToolProcessedCount, mergedToolUses);
      this._incToolProcessedCount = messages.length;
    } else if (cached && mergedToolUses) {
      // 消息数未变但 content 增长了（v2 分流行合并）→ 补扫合并的 tool_use
      appendToolResultMap(cached, messages, this._incToolProcessedCount, mergedToolUses);
    }
    if (!cached) {
      const si = parseInt(keyPrefix.slice(1), 10);
      if (this._incToolSessionIdx === si && messages.length >= this._incToolProcessedCount && this._incToolProcessedCount > 0) {
        appendToolResultMap(this._incToolState, messages, this._incToolProcessedCount);
      } else {
        this._incToolState = createEmptyToolState();
        appendToolResultMap(this._incToolState, messages, 0);
        this._incToolSessionIdx = si;
      }
      this._incToolProcessedCount = messages.length;
      cached = this._incToolState;
      setToolResultCache(messages, cached);
    }
    const { toolUseMap, toolResultMap, readContentMap, editSnapshotMap, askAnswerMap, latestPlanContent } = cached;
    // planApprovalMap 派生统一走 _getMergedPlanApprovalMap（per keyPrefix），保证 FULL HIT 路径与 cache miss 路径
    // 拿到同一引用，prop diff 才能正确触发 ExitPlanMode 卡片重渲。
    const planApprovalMap = this._getMergedPlanApprovalMap(messages, keyPrefix);

    const activePlanPrompt = this.props.cliMode
      ? this.state.ptyPromptHistory.slice().reverse().find(p => isPlanApprovalPrompt(p) && p.status === 'active') || null
      : null;
    const activeDangerousPrompt = this.props.cliMode && !(this.state.pendingPermission?.source === 'pty')
      ? this.state.ptyPromptHistory.slice().reverse().find(p => isDangerousOperationPrompt(p) && p.status === 'active') || null
      : null;

    // 合并 localAskAnswers 到历史 askAnswerMap，使提交后立即显示已回答。
    // 派生统一走 _getMergedAskAnswerMap（per keyPrefix），保证 FULL HIT 路径与 cache miss 路径
    // 拿到同一引用，prop diff 才能正确触发 AskUserQuestion 卡片重渲。
    const _localAsk = this.state.localAskAnswers || {};
    const mergedAskAnswerMap = this._getMergedAskAnswerMap(messages, keyPrefix, _localAsk);
    // Pending ask/plan arbitration is centralized in interactionOwnership.js
    // (last-assistant-only rule + owner-index locking so exactly one bubble
    // gets the pending id). MERGED maps by design — see the module header.
    // (A dead full-history historyAskIds scan that lived here was removed —
    // it was filled but never read; the LR block builds its own sets.)
    const _pending = computeMessagesPending({ messages, planApprovalMap, askAnswerMap: mergedAskAnswerMap });
    let lastPendingAskId = _pending.lastPendingAskId;
    let lastPendingPlanId = _pending.lastPendingPlanId;
    const lastPendingAskOwnerIdx = _pending.askOwnerIdx;
    const lastPendingPlanOwnerIdx = _pending.planOwnerIdx;

    const renderedMessages = [];
    const appendQueuedPrompts = (afterIndex) => {
      for (const prompt of queuedPromptsAfterIndex(queuedPrompts, afterIndex)) {
        renderedMessages.push(
          <ChatMessage key={`${keyPrefix}-transcript-${prompt._ccvSourceId}`} role="user" text={queuedPromptDisplayText(prompt.content)} lang={this.props.lang} timestamp={prompt._timestamp || null} userProfile={userProfile} isHistoryLog={isHistoryLog} />
        );
      }
    };
    if (startIdx === 0) appendQueuedPrompts(-1);

    for (let mi = startIdx; mi < messages.length; mi++) {
      const msg = messages[mi];
      const content = msg.role === 'assistant' && displayContents ? displayContents[mi] : msg.content;
      const ts = msg._timestamp || null;  // carrier ts —— timestamp prop / resolveModelInfo / SubAgent 时间排序用
      // lookupTs：assistant 用 _generatedTs（producer 的 request ts），其他 role 用 _timestamp（即 carrier）。
      // 让 "查看请求" 按钮跳到真正产出该 bubble 内容的 mainAgent request，而不是下一次 carrier。
      const lookupTs = resolveBubbleProducerTs(msg);
      const reqIdx = lookupTs ? tsToIndex[lookupTs] : undefined;
      // cacheTotalTokens 仅传给 assistant 渲染处，避免 user 消息也接到该 prop 触发 SCU streaming 期间的虚假重渲。
      const cacheTotalTokens = reqIdx != null
        ? (requestCacheTokenMap?.get(reqIdx) ?? 0)
        : null;
      const hasViewRequest = reqIdx != null && onViewRequest;
      const modelInfo = resolveModelInfo(ts, msg.role);

      if (msg.role === 'user') {
        if (Array.isArray(content)) {
          const suggestionText = content.find(b => b.type === 'text' && /^\[SUGGESTION MODE:/i.test((b.text || '').trim()));
          const toolResults = content.filter(b => b.type === 'tool_result');

          if (suggestionText && toolResults.length > 0) {
            // AskUserQuestion 的用户回复：跳过渲染（答案已在 assistant 侧问卷卡片上显示）
          } else {
            const { commands, textBlocks, skillBlocks, teammateBlocks, taskNotificationBlocks, ultraplan } = classifyUserContent(content);
            // 渲染 slash command 作为独立用户输入
            for (let ci = 0; ci < commands.length; ci++) {
              renderedMessages.push(
                <ChatMessage key={`${keyPrefix}-cmd-${mi}-${ci}`} role="user" text={commands[ci]} lang={this.props.lang} timestamp={ts} userProfile={userProfile} modelInfo={modelInfo} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
              );
            }
            // 渲染 skill 加载块
            for (const sb of skillBlocks) {
              const nameMatch = sb.text.match(/^#\s+(.+)$/m);
              const skillName = nameMatch ? nameMatch[1] : 'Skill';
              renderedMessages.push(
                <ChatMessage key={`${keyPrefix}-skill-${mi}`} role="skill-loaded" text={sb.text} skillName={skillName} timestamp={ts} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
              );
            }
            // 渲染普通用户文本块
            for (let ti = 0; ti < textBlocks.length; ti++) {
              // A synthetic [cc-viewer:retry] continue prompt is session history the model
              // reads, not a user bubble — hide it (transcript/request panel keep it).
              if (isCcvRetryPrompt(textBlocks[ti].text)) continue;
              const isPlan = /Implement the following plan:/i.test(textBlocks[ti].text || '');
              renderedMessages.push(
                <ChatMessage key={`${keyPrefix}-user-${mi}-${ti}`} role={isPlan ? 'plan-prompt' : 'user'} text={textBlocks[ti].text} isUltraplan={!isPlan && ultraplan} lang={this.props.lang} timestamp={ts} userProfile={userProfile} modelInfo={modelInfo} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
              );
            }
            // 渲染 teammate-message 块
            for (let tmi = 0; tmi < teammateBlocks.length; tmi++) {
              const tm = teammateBlocks[tmi];
              renderedMessages.push(
                <ChatMessage
                  key={`${keyPrefix}-teammate-${mi}-${tmi}`}
                  role={tm.status ? 'teammate-status' : 'teammate-message'}
                  text={tm.content}
                  label={tm.status ? (tm.statusFrom || tm.id) : tm.id}
                  toolName={tm.status || null}
                  timestamp={ts}
                  modelInfo={modelInfo}
                  requestIndex={hasViewRequest ? reqIdx : undefined}
                  onViewRequest={hasViewRequest ? onViewRequest : undefined}
                  isHistoryLog={isHistoryLog}
                />
              );
            }
            // 渲染 task-notification 块
            for (let tni = 0; tni < taskNotificationBlocks.length; tni++) {
              const tn = taskNotificationBlocks[tni];
              renderedMessages.push(
                <ChatMessage
                  key={`${keyPrefix}-tasknotif-${mi}-${tni}`}
                  role="task-notification"
                  taskNotification={tn}
                  timestamp={ts}
                  modelInfo={modelInfo}
                  requestIndex={hasViewRequest ? reqIdx : undefined}
                  onViewRequest={hasViewRequest ? onViewRequest : undefined}
                  isHistoryLog={isHistoryLog}
                />
              );
            }
          }
        } else if (typeof content === 'string') {
          // 复用 classifyUserContent 解析 task-notification（避免重复正则）
          if (/<task-notification>/i.test(content)) {
            const { taskNotificationBlocks: strTnBlocks } = classifyUserContent([{ type: 'text', text: content }]);
            for (let tni = 0; tni < strTnBlocks.length; tni++) {
              renderedMessages.push(
                <ChatMessage
                  key={`${keyPrefix}-tasknotif-str-${mi}-${tni}`}
                  role="task-notification"
                  taskNotification={strTnBlocks[tni]}
                  timestamp={ts}
                  modelInfo={modelInfo}
                  requestIndex={hasViewRequest ? reqIdx : undefined}
                  onViewRequest={hasViewRequest ? onViewRequest : undefined}
                  isHistoryLog={isHistoryLog}
                />
              );
            }
          } else {
            const dispText = extractDisplayText(content);
            if (dispText && !isCcvRetryPrompt(dispText)) { // hide the synthetic [cc-viewer:retry] prompt
              const isPlan = /Implement the following plan:/i.test(dispText);
              const ultra = !isPlan && isUltraplanText(content);
              renderedMessages.push(
                <ChatMessage key={`${keyPrefix}-user-${mi}`} role={isPlan ? 'plan-prompt' : 'user'} text={dispText} isUltraplan={ultra} lang={this.props.lang} timestamp={ts} userProfile={userProfile} modelInfo={modelInfo} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
              );
            }
          }
        }
      } else if (msg.role === 'assistant') {
        // 定向传递 lastPendingAskId/PlanId：只传给"owner message"（即 streaming 中最新一份），
        // 避免同 toolId 出现在多条 message 时让多个 ChatMessage 都进 isInteractive 路径并双重 portal
        const msgLastAskId = (mi === lastPendingAskOwnerIdx) ? lastPendingAskId : null;
        // SDK 模式下 ExitPlanMode 卡片同样可交互：权威 pending id 来自 sdk-plan-pending 帧
        // （server 用 options.toolUseID 作 id，与 tool_use block id 同源）。点击由下方 sdkMode
        // 三元切到 SDK handler（sdk-plan-answer），不触发 PTY 击键。owner-idx 锁保留：同一
        // toolId 出现在多条 message 时只有 owner bubble 拿得到 id，防双 portal。
        const msgLastPlanId = (mi === lastPendingPlanOwnerIdx)
          ? (this.props.sdkMode ? (this.state.pendingPlanApproval?.id ?? null) : lastPendingPlanId)
          : null;
        // Normalize the two content shapes into one block list (null → skip):
        // array content drops system-text blocks (e.g. SUGGESTION MODE); string
        // content renders only if text survives chrome-stripping.
        let asstContent = null;
        if (Array.isArray(content)) {
          const filteredContent = content.filter(block =>
            block.type !== 'text' || !isSystemText(block.text)
          );
          if (filteredContent.length > 0) asstContent = filteredContent;
        } else if (typeof content === 'string') {
          const dispText = extractDisplayText(content);
          if (dispText) asstContent = [{ type: 'text', text: dispText }];
        }
        if (asstContent) {
          renderedMessages.push(
            <ChatMessage key={`${keyPrefix}-asst-${mi}`} role="assistant" isTeammate={teammateIdentity ? true : undefined} label={teammateIdentity?.label} animateAvatar={teammateIdentity ? false : undefined} content={asstContent} toolResultMap={toolResultMap} readContentMap={readContentMap} editSnapshotMap={editSnapshotMap} askAnswerMap={mergedAskAnswerMap} planApprovalMap={planApprovalMap} latestPlanContent={latestPlanContent} planFileContents={this.state.planFileContents} timestamp={ts} displayTs={msg._generatedTs} modelInfo={modelInfo} collapseToolResults={collapseToolResults} expandThinking={expandThinking} showFullToolContent={showFullToolContent} minimalChat={this.props.minimalChat} showThinkingSummaries={showThinkingSummaries} ptyPrompt={this.state.ptyPrompt} activePlanPrompt={activePlanPrompt} activePtyPlanId={this.state.pendingPtyPlan?.id ?? null} planAutoApproveCountdown={this.state.planAutoApproveCountdown} onCancelPlanAutoApprove={this.cancelPlanAutoApprove} activeDangerousPrompt={activeDangerousPrompt} lastPendingPlanId={msgLastPlanId} lastPendingAskId={msgLastAskId} onPlanApprovalClick={this.props.sdkMode ? this.handleSdkPlanOptionClick : this.handlePromptOptionClick} onPlanFeedbackSubmit={this.props.sdkMode ? this.handleSdkPlanFeedbackSubmit : this.handlePlanFeedbackSubmit} onDangerousApprovalClick={this.handlePromptOptionClick} onAskQuestionSubmit={this.handleAskQuestionSubmit} onAskQuestionCancel={this.handleAskCancel} onAskQuestionAutoCancel={this.handleAskAutoCancel} pendingAsk={this.state.pendingAsk} askMetaMap={this.state.askMetaMap} cliMode={this.props.cliMode} onOpenFile={this.handleOpenToolFilePath} cacheTotalTokens={cacheTotalTokens} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
          );
        }
      } else if (msg.role === 'system') {
        // Mid-conversation-system carries steering text in the model wire. Restore
        // its human identity only in this render copy: the original role/content
        // stays byte-faithful in the request store and detail views.
        const queuedPrompt = extractQueuedPromptWireMessage(msg);
        if (queuedPrompt) {
          renderedMessages.push(
            <ChatMessage key={`${keyPrefix}-queued-${mi}`} role="user" text={queuedPrompt.content} lang={this.props.lang} timestamp={ts} userProfile={userProfile} modelInfo={modelInfo} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
          );
          continue;
        }
        // Mid-conversation system messages (mid-conversation-system beta): plain string
        // content (task reminders, "Exited Plan Mode", ...). Rendered verbatim — do NOT
        // route through extractDisplayText/isSystemText, they would swallow the text.
        let sysText = '';
        if (typeof content === 'string') {
          sysText = content;
        } else if (Array.isArray(content)) {
          sysText = content.filter(b => b?.type === 'text' && b.text).map(b => b.text).join('\n\n');
        }
        if (sysText.trim()) {
          renderedMessages.push(
            <ChatMessage key={`${keyPrefix}-sys-${mi}`} role="system" text={sysText} timestamp={ts} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
          );
        }
      }
      appendQueuedPrompts(mi);
    }

    // ownerInRange：owner-idx 是否落在本轮渲染的范围（>= startIdx）；
    // 增量路径上层据此判断旧 sc.items 里 stale 的 lastPendingAskId/PlanId 是否需要清空。
    const askOwnerInRange = lastPendingAskOwnerIdx >= startIdx;
    const planOwnerInRange = lastPendingPlanOwnerIdx >= startIdx;
    return { items: renderedMessages, lastPendingAskId, lastPendingPlanId, askOwnerInRange, planOwnerInRange };
  }

  /**
   * Fallback: 当 mainAgentSessions 为空时，从 requests 中提取 teammate entries 渲染。
   * 解决 JSONL 截断后只剩 teammate entries 导致界面空白的问题。
   */
  _buildTeammateFallbackItems() {
    const { requests, collapseToolResults, expandThinking, showFullToolContent, onViewRequest } = this.props;
    const isHistoryLog = this._getIsHistoryLog();
    if (!requests || requests.length === 0) return [];

    // Teammate 名称解析
    resolveTeammateNames(requests);
    // 按 teammate 名称分组，保持时间顺序，取最后一条（最完整）的 messages
    const teammateMap = new Map(); // name → { messages, response, timestamp }
    for (const req of requests) {
      if (!isTeammate(req) || !req.body?.messages?.length) continue;
      const name = req.teammate || 'teammate';
      const existing = teammateMap.get(name);
      // 同名 teammate 后到的 entry messages 更完整（增量累积），取最后一条
      if (!existing || req.body.messages.length >= existing.messages.length) {
        teammateMap.set(name, {
          messages: req.body.messages,
          response: req.response,
          timestamp: req.timestamp,
          model: getEffectiveModel(req),
        });
      }
    }

    if (teammateMap.size === 0) return [];

    const allItems = [];
    let si = 0;
    for (const [name, session] of teammateMap) {
      allItems.push(
        <Divider key={`tm-div-${si}`} className={styles.sessionDivider}>
          <Text className={styles.sessionDividerText}>{name}</Text>
        </Divider>
      );
      // Assistant rows carry the TEAMMATE's identity: label (name + model
      // short-name via formatTeammateLabel) and teammate portrait, rendered by
      // ChatMessage's assistant teammate branch. modelInfo is supplied only as
      // the label fallback — rendering the model logo/name directly made these
      // rows read as the MainAgent speaking in the teammate's own log.
      // (Replaces both the v1.6.171 null resolver, which showed "MainAgent"
      // everywhere, and the first fix iteration, which showed model identity.)
      // Raw body.messages carry no _timestamp, so the resolver ignores ts.
      const tmModelInfo = getModelInfo(session.model);
      const tmModelResolver = (ts, role) => (role === 'assistant' ? tmModelInfo : null);
      const tmLabel = formatTeammateLabel(name, session.model);
      const { items: msgs } = this.renderSessionMessages(session.messages, `tm${si}`, tmModelResolver, {}, this._reqScanCache.requestCacheTokenMap, 0, { label: tmLabel });
      allItems.push(...msgs);

      // 渲染 response content（如果有）
      if (si === teammateMap.size - 1 && session.response?.body?.content) {
        const respContent = session.response.body.content;
        if (Array.isArray(respContent)) {
          const lastItems = respContent
            .filter(b => b.type === 'text' && b.text)
            .map((b, bi) => (
              <ChatMessage key={`tm-resp-${si}-${bi}`} role="assistant" isTeammate label={tmLabel} animateAvatar={false} content={[b]} timestamp={session.timestamp} modelInfo={tmModelInfo} collapseToolResults={collapseToolResults} expandThinking={expandThinking} showFullToolContent={showFullToolContent} minimalChat={this.props.minimalChat} onViewRequest={onViewRequest} onOpenFile={this.handleOpenToolFilePath} isHistoryLog={isHistoryLog} />
            ));
          if (lastItems.length > 0) {
            this._lastResponseItems = lastItems;
          }
        }
      }
      si++;
    }

    return allItems;
  }

  buildAllItems() {
    const { mainAgentSessions, requests, collapseToolResults, expandThinking, showFullToolContent, onlyCurrentSession, onViewRequest } = this.props;
    const isHistoryLog = this._getIsHistoryLog();
    this._lastResponseItems = null;
    this._lastResponseAskQuestions = null;
    // Reset the full ts set (folded-region detection source) on every rebuild, so early-return
    // paths like the teammate fallback don't leave a stale set from the previous conversation.
    this._fullTsSet = new Set();
    if (!mainAgentSessions || mainAgentSessions.length === 0) {
      // Fallback: 无 MainAgent 时，从 requests 提取 teammate entries 渲染其对话历史，
      // 避免 JSONL 截断只剩 teammate 时界面完全空白。
      this._currentLastPendingPlanId = null;
      return this._buildTeammateFallbackItems();
    }

    // 增量扫描 requests（tsToIndex + modelName 增量，subAgentEntries 可按需全量重扫）
    const cache = this._reqScanCache;
    if (requests) {
      // Identity guard: a mid-array INSERTION (an in-flight producer turn
      // completing enters the filtered array below the cursor) shifts every
      // index after it — the incremental scan would then build stale
      // tsToIndex/modelNameByReqIdx and subAgentEntries with wrong
      // requestIndex values, and the inserted turn's own row would never be
      // built. Detect via object identity of the last-scanned request and
      // force a full rescan. Accepted residual: a mid-array REPLACEMENT with
      // an unchanged element at processedCount-1 does not fire the guard —
      // worst case a stale token badge, not the identity bug.
      const fullRescan = needsFullReqRescan(requests, cache.processedCount, cache.lastScannedReq);
      // tsToIndex / modelName: 只追加不修改，增量扫描
      const startIdx = (!fullRescan && requests.length >= cache.processedCount) ? cache.processedCount : 0;
      if (startIdx === 0) {
        cache.tsToIndex = {};
        cache.modelName = null;
        cache.completedModelName = null;
        cache.modelNameByReqIdx = [];
        cache.requestCacheTokenMap = new Map();
        cache.subAgentEntries = [];
        cache.subAgentProcessedCount = 0;
        cache.globalIndexState = createEmptyGlobalIndexState();
        cache.globalIndexProcessedCount = 0;
      }
      // carry-over 初值：从上轮末态继承，保证流式追加时非 MainAgent 或无 body.model 的 req 也能拿到"最近活跃模型"
      let lastModelName = cache.modelName;
      for (let i = startIdx; i < requests.length; i++) {
        const req = requests[i];
        // isMainAgent short-circuits on req.mainAgent (contentFilter.js
        // _isMainAgentImpl) — v3 kind-derived entries pass through it, and the
        // internal isTeammate / cc_is_subagent / legacy mis-tag guards keep
        // protecting old logs. Do NOT short-circuit on the flag here: that
        // would bypass the guards for legacy double-tagged entries.
        const ma = isMainAgent(req);
        if (ma && req.timestamp) {
          cache.tsToIndex[req.timestamp] = i;
        }
        // V2 transcript sessions render as one synthetic entry while messages
        // carry real per-row timestamps — map those to the same entry index so
        // the "view request" jump works from every bubble, not just the first.
        if (ma && req._syntheticV2 && req.body && Array.isArray(req.body.messages)) {
          for (const m of req.body.messages) {
            if (!m) continue;
            const ts = m._generatedTs || m._timestamp;
            if (ts && cache.tsToIndex[ts] === undefined) cache.tsToIndex[ts] = i;
          }
        }
        const effectiveModel = getEffectiveModel(req);
        if (ma && effectiveModel) {
          lastModelName = effectiveModel;
          cache.modelName = lastModelName;
          // 只在 response 已到达时更新 completedModelName。
          // 流式进行中的 request 尚无 response，不应污染"上一次已完成的模型"。
          if (req.response) cache.completedModelName = lastModelName;
        }
        cache.modelNameByReqIdx[i] = lastModelName;
        // 上下文 token 总量（cache_read + cache_creation），用于在 assistant
        // 消息时间戳旁显示。usage 仅在 response 到达后存在；流式中保持 0。
        const usage = req?.response?.body?.usage;
        if (usage) {
          const total = (usage.cache_read_input_tokens || 0)
                      + (usage.cache_creation_input_tokens || 0);
          cache.requestCacheTokenMap.set(i, total);
        } else {
          // streaming 中或失败的请求：删除可能存在的旧值，确保 0K 显示而非过期数字
          cache.requestCacheTokenMap.delete(i);
        }
      }
      cache.processedCount = requests.length;
      cache.lastScannedReq = requests.length > 0 ? requests[requests.length - 1] : null;

      // Teammate 名称解析：在 classifyRequest 之前注入 req.teammate（prompt 内容匹配）
      resolveTeammateNames(requests);
      // Heal labels baked into surviving entries before the registry resolved
      // (or baked from a raw id) — entries carry the request object reference,
      // which survives filtered-array rebuilds and insertions.
      healUnresolvedTeammateEntries(cache.subAgentEntries);

      // subAgentEntries: response 可能被原地更新，从 subAgentProcessedCount 开始扫描
      // 回退一位重扫尾项：上一轮尾项的 classifyRequest(req, undefined) 可能因缺少 nextReq 而误判
      let subStart = cache.subAgentProcessedCount || 0;
      if (subStart > 0 && subStart < requests.length) {
        subStart--;
        // 移除上一轮尾项可能已推入的错误条目
        while (cache.subAgentEntries.length > 0 && cache.subAgentEntries[cache.subAgentEntries.length - 1].requestIndex >= subStart) {
          cache.subAgentEntries.pop();
        }
      }

      // 全局 tool_result 索引:并行 SubAgent / Teammate 的请求互相穿插,K+1 不可
      // 预测,需 id → result 全局映射。增量追加新请求,避免每次 setState 全量重扫。
      // 与 subStart 同样回退一位:上轮尾项的 response 可能刚到达,需补扫其 response.content。
      // `!(id in index)` 守卫保证幂等。
      let globalIndexStart = cache.globalIndexProcessedCount || 0;
      if (globalIndexStart > 0 && globalIndexStart < requests.length) globalIndexStart--;
      if (globalIndexStart < requests.length) {
        appendToGlobalToolResultIndex(cache.globalIndexState, requests, globalIndexStart);
        cache.globalIndexProcessedCount = requests.length;
      }
      const globalToolResultIndex = cache.globalIndexState.index;
      for (let i = subStart; i < requests.length; i++) {
        const req = requests[i];
        if (!req.timestamp) continue;
        const cls = classifyRequest(req, requests[i + 1]);
        if (cls.type === 'SubAgent' || cls.type === 'Teammate') {
          const respContent = req.response?.body?.content;
          if (Array.isArray(respContent) && respContent.length > 0) {
            const subToolResultMap = buildSubAgentResultMap(req, globalToolResultIndex);
            const isTeammateEntry = cls.type === 'Teammate';
            cache.subAgentEntries.push({
              timestamp: req.timestamp,
              content: respContent,
              toolResultMap: subToolResultMap,
              label: isTeammateEntry
                ? formatTeammateLabel(cls.subType, req.body?.model)
                : formatRequestTag(cls.type, cls.subType),
              isTeammate: isTeammateEntry,
              requestIndex: i,
              // All teammate entries stay healable: a truthy cls.subType can
              // be a raw id upgraded to a real name later. Object reference,
              // not index — indices shift on mid-array insertion.
              unresolved: isTeammateEntry,
              req,
            });
          }
        }
      }
      cache.subAgentProcessedCount = requests.length;
    }
    const tsToIndex = cache.tsToIndex;
    const requestCacheTokenMap = cache.requestCacheTokenMap;
    // globalModelInfo 仅给 line ~1342 的 lastResponse 路径（最新一轮 response 渲染）使用，
    // 1v1 per-message 解析不再回落到此值 —— 避免历史 logo 被最新 entry 模型污染。
    const globalModelInfo = getModelInfo(cache.modelName);
    // Per-message resolver：1v1 严格遵从，未匹配返回 null（ChatMessage 显示中性 'MainAgent'）。
    // assistant message 的 _timestamp 实际指向【下一轮 entry】的 ts（详见
    // src/AppBase.jsx:184-186, src/utils/sessionMerge.js:44/50），所以 producer
    // req idx = idx - 1；user message producer idx = idx。
    const resolveModelInfo = (ts, role) => resolveProducerModelInfo(ts, role, tsToIndex, cache.modelNameByReqIdx);
    const subAgentEntries = cache.subAgentEntries;

    // Raw, unmerged rows; `allItems` (declared below the forEach) is the
    // minimal-chat view of it. The forEach pushes into rawAllItems.
    const rawAllItems = [];
    const tsItemMap = {};

    // === session item 缓存：toggle 签名检查 ===
    // SDK plan 的交互态由 state 驱动（id 到达晚于 transcript 行），必须把 pendingPlanApproval.id
    // 与 sdkMode 纳入签名，让 session item cache 在 plan 到达/决议时失效以重建 lastPendingPlanId。
    const { showThinkingSummaries } = this.props;
    const activePromptIds = (this.state.ptyPromptHistory || []).filter(p => p.status === 'active').map(p => p.id).join(',');
    // ask hosting (问答题自动托管): pendingAsk identity + askMetaMap reference must invalidate
    // the session-item cache, else a cached ChatMessage element keeps a frozen askMetaMap
    // (autoAnswerAt/autoCancelled) and the hosting countdown never appears / never clears.
    // askMetaMap is rebuilt by _stampAskMeta / the ask-auto-cancel branch with a fresh object
    // identity on every change, so a reference compare is the version signal.
    const pendingAskId = this.state.pendingAsk?.id || '';
    const toggleSig = `${collapseToolResults}|${expandThinking}|${showFullToolContent}|${this.props.minimalChat}|${showThinkingSummaries}|${this.props.cliMode}|${this.state.pendingPlanApproval?.id || ''}|${!!this.props.sdkMode}|${this.state.ptyPrompt?.id || ''}|${activePromptIds}|${this.props.userProfile?.name || ''}|${this.props.lang || ''}|${Object.keys(this.state.localAskAnswers || {}).join(',')}|${pendingAskId}|${queuedPromptsSignature(mainAgentSessions.map((session) => session._ccvQueuedPrompts || []).flat())}`;
    if (toggleSig !== this._itemCacheToggleSig) {
      this._sessionItemCache = [];
      this._itemCacheToggleSig = toggleSig;
    }
    if (this._sessionItemCache.length > mainAgentSessions.length) {
      this._sessionItemCache.length = mainAgentSessions.length;
    }
    // 清理 _getMergedXxxMap 的 byKey 字典中已不存在的 main session 条目（s${si}），
    // 否则用户切换/删除 session 后旧 keyPrefix 永不释放（每条 entry 占 ~8 引用，重 session 用户累积可见内存）。
    // tm${si} (sub-agent) 的清理由各自 render 周期短，不在此处处理。
    const _validS = mainAgentSessions.length;
    const _byKeyDicts = [
      this._mergedPlanApprovalMapByKey, this._prevPlanCacheByKey, this._prevPlanDirtyByKey,
      this._mergedAskAnswerMapByKey, this._prevAskCacheByKey, this._prevAskDirtyByKey, this._prevAskLocalByKey,
    ];
    for (const dict of _byKeyDicts) {
      if (!dict) continue;
      for (const k of Object.keys(dict)) {
        if (!k.startsWith('s')) continue;
        const idx = parseInt(k.slice(1), 10);
        if (Number.isFinite(idx) && idx >= _validS) delete dict[k];
      }
    }

    let subIdx = 0;
    // SDK mode: a subagent bubble hashes the SAME `sa:<toolUseId>` portrait as the
    // active-agents card. The id is resolved per sub row by resolveSubAgentIdentity
    // (conv channel / own prompt first; the positional scan is only a last-resort
    // fallback) — immune to interleaving.
    const sdkSubAgent = !!this.props.sdkMode;
    // Spawn tool_use map, memoized by the requests reference (the same map the
    // card memoizes) so buildAllItems does not re-scan the whole transcript every
    // pass (streaming / local-log auto-fill can call this many times per second).
    const agentToolUseMap = this._memoAgentToolUseMap(requests);
    // Resolve a sub-agent row's spawn identity + display label + glyph once;
    // reused by both render loops below. Teammates keep their name label; subagents
    // get a description-based label (all modes), a subtype glyph (all modes), and a
    // portrait key (SDK only). The glyph comes from the spawn's subagent_type, NOT
    // by re-parsing the free-text label.
    const resolveSaIdentity = (sa) => {
      if (sa.isTeammate) return { toolUseId: null, label: sa.label, avatarType: 'teammate' };
      const identity = resolveSubAgentIdentity(requests, sa.req, sa.requestIndex, agentToolUseMap);
      const { label, avatarType } = subAgentChatLabel(identity, sa.label);
      return { toolUseId: sdkSubAgent ? identity.toolUseId : null, label, avatarType };
    };
    // 仅展示当前会话：跳过更早 session 的 SubAgent entries，避免它们 bleed 进当前 session 顶部
    //（下方 forEach 对更早 session 直接 return，不会推进 subIdx，故这里先把游标快进到当前 session 起点）。
    if (onlyCurrentSession && mainAgentSessions.length > 1) {
      const shown = mainAgentSessions[mainAgentSessions.length - 1];
      const shownStart = shown && shown.messages && shown.messages[0] && shown.messages[0]._timestamp;
      if (shownStart) {
        while (subIdx < subAgentEntries.length && subAgentEntries[subIdx].timestamp < shownStart) subIdx++;
      }
    }
    // 跨 session + LR 跟踪当前活跃的 ExitPlanMode tool_use id（最末非 null 即为当前 pending）。
    // 写入 this._currentLastPendingPlanId 供 componentDidUpdate 派生 pendingPtyPlan 用。
    let buildLpid = null;
    // Timestamp of the Last Response block (lives outside allItems) — folded
    // into the avatar-animation latest-timestamp scan below.
    let lastResponseTs = null;

    const startSi = onlyCurrentSession ? mainAgentSessions.length - 1 : 0;
    mainAgentSessions.forEach((session, si) => {
      // 仅展示当前会话：跳过当前(最末)session 之前的全部 session。
      if (si < startSi) return;
      if (si > startSi) {
        rawAllItems.push(
          <Divider key={`session-div-${si}`} className={styles.sessionDivider}>
            <Text className={styles.sessionDividerText}>{t('ui.session')}</Text>
          </Divider>
        );
      }

      // Degraded (partial-data) session banner — rendered unconditionally
      // inside the forEach: the divider above is skipped for the first visible
      // session, but the banner must render for it too (2026-07-26 orphan-slice
      // regression).
      if (session._partialData) {
        rawAllItems.push(
          <div key={`partial-${si}`} className={styles.partialDataBanner}>{t('ui.partialDataBanner')}</div>
        );
      }

      // Session-level model fallback: when per-message producer resolution is null (the session's
      // carrier entry is in-flight and filtered out — the "MainAgent" flash on carried-over
      // history), fall back to the session's stamped model. The `_fromSession` marker on the
      // wrapper object keeps such rows heal-eligible in refreshResolvedModelInfo (which MUST keep
      // receiving the precise resolver below), so they upgrade to the per-message model once the
      // producer becomes resolvable. Teammate rows use their own resolver (tmModelResolver) and
      // are untouched.
      const sessionModelInfo = session.model
        ? { ...getModelInfo(session.model), _fromSession: true }
        : null;
      const sessionResolveModelInfo = sessionModelInfo
        ? (ts, role) => resolveModelInfo(ts, role) || sessionModelInfo
        : resolveModelInfo;

      // === session 级缓存判断 ===
      const sc = this._sessionItemCache[si];
      let msgs, lastPendingAskId, lastPendingPlanId;
      // hoist 当前 session 的 planApprovalMap，供下方增量 cache 合并守卫 + LR 路径 lpid 守卫使用。
      // renderSessionMessages 内 L906 也基于 cached 派生 planApprovalMap，但其作用域只在 renderSessionMessages，
      // 这里的引用必须独立从 toolResultCache 取，与 LR 路径 L1508 的 _cachedLR.planApprovalMap 同源。
      const sessionPlanApprovalMap = (getToolResultCache(session.messages) || {}).planApprovalMap || {};
      // FULL HIT / INCREMENTAL 路径下用本派生 map 做 prop diff，与 renderSessionMessages 内 L955 同源（同一 keyPrefix）。
      const mergedPlanApprovalMap = this._getMergedPlanApprovalMap(session.messages, `s${si}`);
      const _localAskForSession = this.state.localAskAnswers || {};
      const mergedAskAnswerMap = this._getMergedAskAnswerMap(session.messages, `s${si}`, _localAskForSession);

      // === Last-Response ownership arbitration (single source of truth) ===
      // ONE computeLrOwnership call decides both the pre-scan flags (lrWillOwn* →
      // strip the messages side below, preventing the double-portal bug where
      // messages-side ChatMessage and the LR <ChatMessage key="resp-asst"> both
      // went interactive) AND the LR block's pending ids (respLastPending*).
      // Uses this session's MERGED ask map (incl. local optimistic answers) and
      // the RAW sessionPlanApprovalMap — see interactionOwnership.js header.
      const lr = computeLrOwnership({
        isLastSession: si === mainAgentSessions.length - 1,
        respContent: session.response?.body?.content,
        messages: session.messages,
        mergedAskAnswerMap,
        localAskAnswers: this.state.localAskAnswers || {},
        sessionPlanApprovalMap,
        // SDK 模式把 cliMode 压成 false：lrWillOwnPlan 与 pendingPtyPlan 派生（cDU）同源门控，
        // 防未来 lrWillOwnPlan 的新消费方在 SDK 模式下拿到「可交互」信号。
        cliMode: this.props.cliMode && !this.props.sdkMode,
      });
      const lrWillOwnAsk = lr.lrWillOwnAsk;
      const lrWillOwnPlan = lr.lrWillOwnPlan;
      const thinkingDisplay = buildSessionThinkingDisplay(session, this._getResponseThinkingIndex(this.props.thinkingRequests || requests), this._responseThinkingMergeCache);
      const { contents: displayContents, displayedResponses } = thinkingDisplay;
      const displayContentsUnchanged = sc && sc.displayContents.every((content, i) => displayContents[i] === content);

      if (sc && sc.session === session && sc.msgsLen === session.messages.length && displayContentsUnchanged) {
        // 完全命中：session 对象不变且消息数不变 → 直接复用。
        // 但 planApprovalMap / askAnswerMap 引用变化时（ExitPlanMode 审批落盘 / AskUserQuestion 答完），
        // 刷新持有相应 tool_use 的旧 element 的 prop，避免 React 因 element 引用未变跳过 SCU 让卡片永远停在 pending 视图。
        msgs = refreshCachedItemProp(sc.items, sc.planApprovalMap, mergedPlanApprovalMap, 'ExitPlanMode', 'planApprovalMap');
        msgs = refreshCachedItemProp(msgs, sc.askAnswerMap, mergedAskAnswerMap, 'AskUserQuestion', 'askAnswerMap');
        // Hosting (问答题自动托管): refresh the frozen askMetaMap + pendingAsk on cached
        // AskUserQuestion cards when those references change — a stamped autoAnswerAt must
        // reach the countdown, and an ask-auto-cancel must clear it. Reference compare is
        // the signal (askMetaMap is rebuilt per change; pendingAsk identity flips on promote).
        msgs = refreshCachedItemProp(msgs, sc.askMetaMap, this.state.askMetaMap, 'AskUserQuestion', 'askMetaMap');
        msgs = refreshCachedItemProp(msgs, sc.pendingAsk, this.state.pendingAsk, 'AskUserQuestion', 'pendingAsk');
        // Heal rows whose modelInfo was baked null before the request scan
        // could resolve the producer (post-refresh race). The resolver closes
        // over caches rebuilt earlier in THIS call; the write-back below
        // persists healed elements, so later FULL HITs are same-ref and free.
        // MUST stay the PRECISE resolver — never sessionResolveModelInfo (see
        // identityHeal.js: a wrapped resolver would re-"heal" marked rows).
        msgs = refreshResolvedModelInfo(msgs, resolveModelInfo);
        lastPendingAskId = sc.lastPendingAskId;
        lastPendingPlanId = sc.lastPendingPlanId;
      } else if (sc && sc.session === session && session.messages.length > sc.msgsLen && displayContentsUnchanged) {
        // 增量：session 对象不变但消息增长 → 只渲染新消息，拼接到缓存
        const result = this.renderSessionMessages(session.messages, `s${si}`, sessionResolveModelInfo, tsToIndex, requestCacheTokenMap, sc.msgsLen, null, displayContents, session._ccvQueuedPrompts);
        // 旧段同样要刷新 planApprovalMap / askAnswerMap prop（同 FULL HIT 理由）
        msgs = refreshCachedItemProp(sc.items, sc.planApprovalMap, mergedPlanApprovalMap, 'ExitPlanMode', 'planApprovalMap').slice();
        msgs = refreshCachedItemProp(msgs, sc.askAnswerMap, mergedAskAnswerMap, 'AskUserQuestion', 'askAnswerMap');
        // Hosting: keep the reused old segment's askMetaMap / pendingAsk current (same reason).
        msgs = refreshCachedItemProp(msgs, sc.askMetaMap, this.state.askMetaMap, 'AskUserQuestion', 'askMetaMap');
        msgs = refreshCachedItemProp(msgs, sc.pendingAsk, this.state.pendingAsk, 'AskUserQuestion', 'pendingAsk');
        // Same modelInfo healing for the reused old segment (see FULL HIT above).
        // MUST stay the PRECISE resolver — never sessionResolveModelInfo.
        msgs = refreshResolvedModelInfo(msgs, resolveModelInfo);
        // 增量 result 范围内若无新 pending plan/ask，但 sc 旧值仍未 resolved → 保留 sc 值，
        // 否则会让 modal 在 streaming 间隙短暂关闭再重弹（闪烁）。Heal logic shared
        // via interactionOwnership.healStalePendingIds (plan checks the RAW map,
        // ask checks the MERGED map — deliberate asymmetry).
        ({ lastPendingAskId, lastPendingPlanId } = healStalePendingIds({
          resultAskId: result.lastPendingAskId,
          resultPlanId: result.lastPendingPlanId,
          prevAskId: sc.lastPendingAskId,
          prevPlanId: sc.lastPendingPlanId,
          sessionPlanApprovalMap,
          mergedAskAnswerMap,
        }));
        // 如果 lastPendingAskId 迁移了，修补旧缓存中持有旧 id 的 ChatMessage
        if (sc.lastPendingAskId && sc.lastPendingAskId !== lastPendingAskId) {
          for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].props.lastPendingAskId === sc.lastPendingAskId) {
              msgs[i] = React.cloneElement(msgs[i], { lastPendingAskId: null });
              break;
            }
          }
        }
        if (sc.lastPendingPlanId && sc.lastPendingPlanId !== lastPendingPlanId) {
          for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].props.lastPendingPlanId === sc.lastPendingPlanId) {
              msgs[i] = React.cloneElement(msgs[i], { lastPendingPlanId: null });
              break;
            }
          }
        }
        // streaming 期间同一 toolId 可能在多条 message 里出现（增量 push 而非 mutate）。
        // owner-idx 算法保证 result.items 内只有一条 ChatMessage 拿到 lastPendingAskId。
        // 但 sc.items 里上一轮赋的 owner 可能 stale —— 当本轮 owner 落在 result 范围内时，
        // 必须清掉 sc.items 中所有持同一 id 的 ChatMessage，否则会出现两份 portal 到 modal askSlot。
        if (result.lastPendingAskId && result.askOwnerInRange) {
          for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].props.lastPendingAskId === result.lastPendingAskId) {
              msgs[i] = React.cloneElement(msgs[i], { lastPendingAskId: null });
            }
          }
        }
        if (result.lastPendingPlanId && result.planOwnerInRange) {
          for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].props.lastPendingPlanId === result.lastPendingPlanId) {
              msgs[i] = React.cloneElement(msgs[i], { lastPendingPlanId: null });
            }
          }
        }
        msgs = msgs.concat(result.items);
      } else {
        // 缓存未命中 → 全量渲染
        const result = this.renderSessionMessages(session.messages, `s${si}`, sessionResolveModelInfo, tsToIndex, requestCacheTokenMap, 0, null, displayContents, session._ccvQueuedPrompts);
        msgs = result.items;
        lastPendingAskId = result.lastPendingAskId;
        lastPendingPlanId = result.lastPendingPlanId;
      }

      // 更新缓存（保持 raw msgs / lastPendingAskId / lastPendingPlanId 未做 LR-stripping 的原始版本，
      // 使下一轮 LR 不再持权时 messages-side 能自动恢复为 interactive）
      this._sessionItemCache[si] = {
        session, msgsLen: session.messages.length,
        displayContents,
        items: msgs, lastPendingAskId, lastPendingPlanId,
        // 记下本轮 planApprovalMap / askAnswerMap 引用，下轮 FULL HIT / INCREMENTAL 据此判断是否要刷新旧 element 的 prop。
        planApprovalMap: mergedPlanApprovalMap,
        askAnswerMap: mergedAskAnswerMap,
        // Hosting: remember this round's askMetaMap / pendingAsk references so a later
        // FULL HIT / INCREMENTAL can detect a stamped deadline or a cancel and refresh
        // the frozen props on cached AskUserQuestion cards.
        askMetaMap: this.state.askMetaMap,
        pendingAsk: this.state.pendingAsk,
      };
      // LR 持有交互权 → 派生新的 msgs 数组（不污染 cache.items），让 messages-side 同 toolId 卡降级成静态展示，
      // 保证唯一交互点是 LR <ChatMessage key="resp-asst">。
      // 用 map 而非 in-place mutation，cache.items 保持原始；下一轮 LR 不持权时 cache 命中能恢复 interactive。
      if (lrWillOwnAsk && lastPendingAskId) {
        const _stripAskId = lastPendingAskId;
        msgs = msgs.map(m => m.props.lastPendingAskId === _stripAskId
          ? React.cloneElement(m, { lastPendingAskId: null }) : m);
        lastPendingAskId = null;
      }
      if (lrWillOwnPlan && lastPendingPlanId) {
        const _stripPlanId = lastPendingPlanId;
        msgs = msgs.map(m => m.props.lastPendingPlanId === _stripPlanId
          ? React.cloneElement(m, { lastPendingPlanId: null }) : m);
        lastPendingPlanId = null;
      }
      if (lastPendingPlanId) buildLpid = lastPendingPlanId;

      // 将 SubAgent entries 按时间戳插入到 session 消息之间
      for (const m of msgs) {
        // 拆两个 ts 语义：
        //   msgWallTs = m.props.timestamp (carrier) —— SubAgent 按 wall-clock 顺序穿插用
        //   msgLookupTs = m.props.displayTs || m.props.timestamp —— tsItemMap 反向跳转 key
        //     （assistant 已经收 displayTs={msg._generatedTs}，自动走 generation ts；
        //      其他 role displayTs=undefined 自动 fallback 到 carrier）
        const msgWallTs = m.props.timestamp;
        const msgLookupTs = m.props.displayTs || m.props.timestamp;
        // 插入时间戳 <= 当前消息时间戳的 SubAgent entries
        while (subIdx < subAgentEntries.length && msgWallTs && subAgentEntries[subIdx].timestamp <= msgWallTs) {
          const sa = subAgentEntries[subIdx];
          if (sa.timestamp) tsItemMap[sa.timestamp] = rawAllItems.length;
          const subCacheTotal = sa.requestIndex != null
            ? (requestCacheTokenMap?.get(sa.requestIndex) ?? 0)
            : null;
          // The subagent's spawn tool_use id (null → glyph fallback) + subtype glyph.
          const { toolUseId: saToolUseId, label: saLabel, avatarType: saAvatarType } = resolveSaIdentity(sa);
          rawAllItems.push(
            <ChatMessage key={`sub-${sa.requestIndex}-${sa.timestamp}`} role="sub-agent-chat" content={sa.content} toolResultMap={sa.toolResultMap} label={saLabel} avatarType={saAvatarType} isTeammate={sa.isTeammate} sdkMode={this.props.sdkMode} subAgentTaskId={saToolUseId} timestamp={sa.timestamp} collapseToolResults={collapseToolResults} expandThinking={expandThinking} showFullToolContent={showFullToolContent} minimalChat={this.props.minimalChat} requestIndex={sa.requestIndex} cacheTotalTokens={subCacheTotal} onViewRequest={onViewRequest} onOpenFile={this.handleOpenToolFilePath} isHistoryLog={isHistoryLog} />
          );
          subIdx++;
        }
        if (msgLookupTs) tsItemMap[msgLookupTs] = rawAllItems.length;
        rawAllItems.push(m);
      }
      // 插入剩余的 SubAgent entries（时间戳在最后一条消息之后）
      while (subIdx < subAgentEntries.length) {
        const sa = subAgentEntries[subIdx];
        // 只插入属于当前 session 时间范围内的（下一个 session 之前的）
        const nextSessionStart = si < mainAgentSessions.length - 1 && mainAgentSessions[si + 1].messages?.[0]?._timestamp;
        // pin 锁在更早会话时，传入的会话已被切到「以 pin 会话结尾」，nextSessionStart 失效（无 si+1），
        // 改用 sessionUpperBoundTs（= 下一个未展示会话的起点）截断，避免更晚会话的 sub-agent 渗入。
        const bound = nextSessionStart || this.props.sessionUpperBoundTs;
        if (bound && sa.timestamp > bound) break;
        if (sa.timestamp) tsItemMap[sa.timestamp] = rawAllItems.length;
        const subCacheTotal = sa.requestIndex != null
          ? (requestCacheTokenMap?.get(sa.requestIndex) ?? 0)
          : null;
        const { toolUseId: saToolUseId, label: saLabel, avatarType: saAvatarType } = resolveSaIdentity(sa);
        rawAllItems.push(
          <ChatMessage key={`sub-${sa.requestIndex}-${sa.timestamp}`} role="sub-agent-chat" content={sa.content} toolResultMap={sa.toolResultMap} label={saLabel} avatarType={saAvatarType} isTeammate={sa.isTeammate} sdkMode={this.props.sdkMode} subAgentTaskId={saToolUseId} timestamp={sa.timestamp} collapseToolResults={collapseToolResults} expandThinking={expandThinking} showFullToolContent={showFullToolContent} minimalChat={this.props.minimalChat} requestIndex={sa.requestIndex} cacheTotalTokens={subCacheTotal} onViewRequest={onViewRequest} onOpenFile={this.handleOpenToolFilePath} isHistoryLog={isHistoryLog} />
        );
        subIdx++;
      }

      if (si === mainAgentSessions.length - 1 && session.response?.body?.content) {
        const respContent = session.response.body.content;
        if (Array.isArray(respContent)) {
          // All LR ownership facts (shouldHide, history sets, pending ids) come
          // from the SAME computeLrOwnership result the pre-scan used — the two
          // sides can no longer disagree about who owns the interaction.
          const shouldHide = lr.shouldHide;

          // The SAME final turn can be echoed into BOTH session.messages (last
          // assistant bubble) and session.response.body.content (this LR),
          // rendering one reply twice. Hide the whole LR block only when it is
          // provably that same turn (trimmed `\n\n`-joined text equal AND the
          // tool_use id sequence equal — see interactionOwnership.js) AND the
          // LR owns no pending interaction the messages side does not already
          // render (lrWillOwn*/hasInteractiveBlock false). The ownership guard
          // keeps a pending Ask/ExitPlanMode card (and the PTY plan-modal
          // buildLpid chain) alive instead of hiding it with the block. This is
          // mode-agnostic (PTY/SDK/local-log all share the same wire path).
          const hideDuplicateLr =
            !lr.lrWillOwnAsk && !lr.lrWillOwnPlan && !lr.hasInteractiveBlock &&
            lrDuplicatesLastAssistant({ messages: session.messages, respContent });

          if (!shouldHide && !hideDuplicateLr) {
            // Last Response 单独存储，不混入主列表
            if (session.entryTimestamp) tsItemMap[session.entryTimestamp] = rawAllItems.length;
            const respLastPendingAskId = lr.respLastPendingAskId;
            // SDK 模式 LR 卡片同样可交互：id 取自 sdk-plan-pending state（与消息列表同源）。
            const respLastPendingPlanId = this.props.sdkMode
              ? (this.state.pendingPlanApproval?.id ?? null)
              : lr.respLastPendingPlanId;
            if (respLastPendingPlanId) buildLpid = respLastPendingPlanId;
            // 收集 Last Response 中所有 AskUserQuestion 的问题文本，用于 prompt 去重
            this._lastResponseAskQuestions = collectLrAskQuestions(respContent);
            const _cachedLR = getToolResultCache(session.messages) || {};
            // 复用 forEach 顶部 hoist 的 sessionPlanApprovalMap，避免重复一次 getToolResultCache 调用 + 同源同值
            const planApprovalMap = sessionPlanApprovalMap;
            const latestPlanContent = _cachedLR.latestPlanContent || null;
            const activePlanPrompt = this.props.cliMode
              ? this.state.ptyPromptHistory.slice().reverse().find(p => isPlanApprovalPrompt(p) && p.status === 'active') || null
              : null;
            const activeDangerousPrompt = this.props.cliMode && !this.state.pendingPermission
              ? this.state.ptyPromptHistory.slice().reverse().find(p => isDangerousOperationPrompt(p) && p.status === 'active') || null
              : null;
            // Last Response 过滤：隐藏 tool_use 块，仅保留交互卡片（AskUserQuestion / ExitPlanMode）
            // 去重：如果 AskUserQuestion / ExitPlanMode 已在消息历史中渲染，不再在 Last Response 重复显示
            const lrContent = filterDisplayedResponseThinking(
              filterLrContent(respContent, lr.historyAskIds, lr.historyPlanIds),
              respContent,
              displayedResponses,
            );
            // 如果过滤后没有可见内容，不显示 Last Response 区域
            if (!hasVisibleLrContent(lrContent)) return;
            const entryReqIdx = session.entryTimestamp ? tsToIndex[session.entryTimestamp] : undefined;
            const entryCacheTotal = entryReqIdx != null
              ? (requestCacheTokenMap?.get(entryReqIdx) ?? 0)
              : null;
            lastResponseTs = session.entryTimestamp || null;
            this._lastResponseItems = (
              <React.Fragment key="last-response-group">
                <Divider className={styles.lastResponseDivider}>
                  <Text type="secondary" className={styles.lastResponseLabel}>{t('ui.lastResponse')}</Text>
                </Divider>
                <ChatMessage key="resp-asst" role="assistant" content={lrContent} timestamp={session.entryTimestamp} modelInfo={globalModelInfo} collapseToolResults={collapseToolResults} expandThinking={expandThinking} showFullToolContent={showFullToolContent} minimalChat={this.props.minimalChat} toolResultMap={EMPTY_MAP} askAnswerMap={Object.keys(_localAskForSession).length > 0 ? _localAskForSession : EMPTY_MAP} planApprovalMap={planApprovalMap} latestPlanContent={latestPlanContent} planFileContents={this.state.planFileContents} lastPendingAskId={respLastPendingAskId} lastPendingPlanId={respLastPendingPlanId} activePlanPrompt={activePlanPrompt} activePtyPlanId={this.state.pendingPtyPlan?.id ?? null} planAutoApproveCountdown={this.state.planAutoApproveCountdown} onCancelPlanAutoApprove={this.cancelPlanAutoApprove} activeDangerousPrompt={activeDangerousPrompt} ptyPrompt={this.state.ptyPrompt} cacheTotalTokens={entryCacheTotal} onPlanApprovalClick={this.props.sdkMode ? this.handleSdkPlanOptionClick : this.handlePromptOptionClick} onPlanFeedbackSubmit={this.props.sdkMode ? this.handleSdkPlanFeedbackSubmit : this.handlePlanFeedbackSubmit} onDangerousApprovalClick={this.handlePromptOptionClick} cliMode={this.props.cliMode} onAskQuestionSubmit={this.handleAskQuestionSubmit} onAskQuestionCancel={this.handleAskCancel} onAskQuestionAutoCancel={this.handleAskAutoCancel} pendingAsk={this.state.pendingAsk} askMetaMap={this.state.askMetaMap} onOpenFile={this.handleOpenToolFilePath} isHistoryLog={isHistoryLog} />
              </React.Fragment>
            );
          }
        }
      }
    });

    // Minimal chat: merge each agent's consecutive tool-only turns into one
    // bubble (utils/toolRunMerge.js). Runs on the built element array, so the
    // per-session cache above stays raw; indices in tsItemMap are remapped and
    // everything index-based below (_scrollTargetIdx, avatar pass, mobile
    // slice) sees the merged array. Only meaningful in pill mode.
    let allItems = rawAllItems;
    if (this.props.minimalChat && !showFullToolContent) {
      const merged = mergeToolRuns(rawAllItems, this._toolRunCache);
      for (const k of Object.keys(tsItemMap)) tsItemMap[k] = merged.indexMap[tsItemMap[k]];
      allItems = merged.items;
    } else if (this._toolRunCache.size) {
      this._toolRunCache.clear();
    }

    // Record the scroll-target item index (local tsItemMap; the instance field was removed — anchoring
    // now resolves ts against the rendered visible, never this pre-filter/pre-slice index domain).
    const { scrollToTimestamp } = this.props;
    this._scrollTargetIdx = scrollToTimestamp && tsItemMap[scrollToTimestamp] != null
      ? tsItemMap[scrollToTimestamp] : null;
    // Full ts set (pre-slice): used for folded-region detection — keeps every ts (incl. the folded
    // region) so _tsInFullItems can tell "ts is in the folded region" from "ts is not in the current
    // universe".
    this._fullTsSet = new Set(Object.keys(tsItemMap));
    // 镜像本轮最末活跃 lpid 给 componentDidUpdate 派生 pendingPtyPlan 用
    this._currentLastPendingPlanId = buildLpid;

    // Avatar animation loading strategy: stale teammate rows are cloned to
    // static so a refresh of a long session does not start hundreds of SMIL
    // timelines at once (see avatarAnimationPostPass.js for the policy).
    applyAvatarAnimationTargets(allItems, lastResponseTs);

    return allItems;
  }

  // ── Fold early history (2026-12) ─────────────────────────────────────────────
  // Render window changed from a "limit that slides with total count" to a "pinned anchor +
  // one-shot expand": on first entry (cold load done) beyond FOLD_THRESHOLD, older items are cut
  // to the recent window; the anchor does NOT move as live appends arrive (visible count grows
  // naturally, the head is never cut); "View more conversation" expands it all in one chunked pass.
  _foldKey() {
    // Per-session key: scope + current session stable id. A single ChatView instance is reused
    // across conversations, so keying isolates state and prevents cross-session leaks.
    const p = this.props;
    const sessions = p.mainAgentSessions || [];
    const last = sessions[sessions.length - 1];
    const stableId = (last && last.messages && last.messages[0] && last.messages[0]._timestamp) || '';
    return `${p.viewProject || ''}\x00${p.viewInstance || ''}\x00${p.attachedSid || 'bound'}\x00${stableId}`;
  }

  _foldState() {
    const key = this._foldKey();
    let st = this._foldBySession.get(key);
    if (!st) {
      st = { inited: false, revealOffset: 0, expanded: false };
      this._foldBySession.set(key, st);
      // LRU cap: bound the map so long multi-workspace sessions don't grow it without limit.
      if (this._foldBySession.size > FOLD_STATE_MAX) {
        const oldest = this._foldBySession.keys().next().value;
        this._foldBySession.delete(oldest);
      }
    }
    return st;
  }

  // Pin the anchor synchronously before slicing (never in cDU, or the first commit would mount
  // the full DOM). Only runs after cold load completes, so a mobile-reconnect partial baseline
  // never gets anchored. A display-toggle rebuild that shrinks allItems re-clamps the anchor.
  _ensureFoldAnchor(allItems) {
    const st = this._foldState();
    if (this.props.fileLoading) { st.inited = false; st.revealOffset = 0; st.expanded = false; return st; }
    const len = allItems.length;
    if (!st.inited) {
      st.inited = true;
      if (len > FOLD_THRESHOLD) {
        st.revealOffset = len - FOLD_THRESHOLD;  // pin the anchor: keep only the newest FOLD_THRESHOLD
        st.expanded = false;
      } else {
        st.revealOffset = 0; st.expanded = false; // no-fold: everything visible
      }
    } else if (st.revealOffset > len) {
      // A rebuild branch (onlyCurrentSession / minimalChat / ...) shrank allItems a lot → clamp
      // so the offset never goes negative (which would render the whole thing at once).
      st.revealOffset = Math.max(0, len - FOLD_THRESHOLD);
    }
    return st;
  }

  // "View more conversation": expand the whole folded region in one go. Android's Virtuoso expands
  // directly (DOM only mounts the viewport); desktop/iOS (non-virtualized) walk revealOffset down
  // by STEP each rAF frame to avoid one long-task mount of thousands of nodes.
  _expandFoldedHistory() {
    const st = this._foldState();
    // Early-out with nothing to expand: drop any pending anchor so it isn't consumed later by an
    // unrelated expand completing (a stale target would anchor to the wrong place).
    if (st.expanded || st.revealOffset <= 0) { this._pendingAnchor = null; return; }
    // Re-entrancy: an expand is already walking the revealOffset down — a second call must not
    // start a parallel rAF chain that decrements the same offset twice per frame. _foldExpandingUi
    // stays true across the whole chain (rafId is null mid-step, so it can't gate this).
    if (this._foldExpandingUi) return;
    const gen = this._foldGen;
    if (useVirtuoso) {
      st.revealOffset = 0; st.expanded = true;
      this.setState({ allItems: this._applyMobileSlice(this.buildAllItems()), lastResponseItems: this._lastResponseItems, visibleCount: this._totalItemCount }, () => {
        this._afterExpandReveal(gen);
      });
      return;
    }
    this._foldExpandingUi = true; // drives the spinner; rafId alone is null mid-step so can't be the flag
    const step = () => {
      this._foldExpandRafId = null;
      if (this._unmounted || gen !== this._foldGen) { this._foldExpandingUi = false; return; } // view/session switch → drop the in-flight expand
      const s = this._foldState();
      const el = this.containerRef.current;
      const prevScrollHeight = el ? el.scrollHeight : 0;
      const prevScrollTop = el ? el.scrollTop : 0;
      s.revealOffset = Math.max(0, s.revealOffset - MOBILE_LOAD_MORE_STEP);
      if (s.revealOffset === 0) s.expanded = true;
      this.setState({ allItems: this._applyMobileSlice(this.buildAllItems()), lastResponseItems: this._lastResponseItems, visibleCount: this._totalItemCount }, () => {
        // Expanding inserts content above; compensate the scroll to keep the viewport stable
        // (same scrollHeight-delta compensation as loadMore).
        if (el) { this._stickyController.suppressOnce(); el.scrollTop = prevScrollTop + (el.scrollHeight - prevScrollHeight); }
        if (s.expanded) { this._foldExpandingUi = false; this._afterExpandReveal(gen); return; }
        this._foldExpandRafId = requestAnimationFrame(step);
      });
    };
    this._foldExpandRafId = requestAnimationFrame(step);
  }

  // After the expand completes: a folded-region prompt click triggered the expand; once done,
  // scroll to the target ts. Deferred one frame so the just-expanded DOM / _currentVisible is
  // fully settled before we resolve the index (the last expand frame's setState callback can run
  // before the browser has laid out the freshly-mounted bubbles).
  _afterExpandReveal(gen) {
    const pend = this._pendingAnchor;
    if (!pend || pend.gen !== gen) return;
    this._pendingAnchor = null;
    requestAnimationFrame(() => {
      if (this._unmounted || gen !== this._foldGen) return;
      this._scrollToTs(pend.ts);
    });
  }

  // Render-window slice: keep only the recent window (+ expanded) of items. Mobile and desktop
  // share this (desktop also clips to avoid the long-task full-DOM mount called out in DESKTOP_ITEM_LIMIT).
  _applyMobileSlice(allItems) {
    this._totalItemCount = allItems.length;
    // logfile 只读模式：虚拟化平台（Android，渲染 O(1)）直接一次性全量渲染；
    // 桌面/iOS/iPad 不走虚拟化，单次全量挂 DOM 会重现 DESKTOP_ITEM_LIMIT 注释里点名的长任务卡死，
    // 故保留 ITEM_LIMIT 窗口裁剪，由 _maybeScheduleLocalLogAutoFill 逐帧自动扩窗至全量（无需手工点击）。
    if (this.props.isLocalLog && useVirtuoso) {
      this._mobileSliceOffset = 0;
      return allItems;
    }
    // localLog (non-virtualized): keep the original window + autofill chunked-expand semantics
    // (the fold mechanism does not apply here — it wants the full log anyway).
    if (this.props.isLocalLog) {
      const limit = ITEM_LIMIT + this._mobileExtraItems;
      const offset = allItems.length <= limit ? 0 : allItems.length - limit;
      this._mobileSliceOffset = offset;
      this._adjustSliceMaps(offset);
      return allItems.slice(offset);
    }
    // Live mode: anchor-driven. Live appends do not change revealOffset (head never cut);
    // once expanded, revealOffset = 0 → everything visible.
    const st = this._ensureFoldAnchor(allItems);
    const offset = Math.max(0, Math.min(st.revealOffset, allItems.length));
    this._mobileSliceOffset = offset;
    this._adjustSliceMaps(offset);
    return allItems.slice(offset);
  }

  // After slicing, shift the scroll-target index by the offset (was inline in _applyMobileSlice;
  // extracted for reuse). The instance _tsItemMap was removed: ts anchoring resolves against the
  // rendered visible, not this pre-filter/pre-slice index domain.
  _adjustSliceMaps(offset) {
    if (offset <= 0) return;
    if (this._scrollTargetIdx != null) {
      this._scrollTargetIdx -= offset;
      if (this._scrollTargetIdx < 0) this._scrollTargetIdx = null;
    }
  }

  _extractSuggestion() {
    const { mainAgentSessions } = this.props;
    if (!mainAgentSessions?.length) return null;
    const lastSession = mainAgentSessions[mainAgentSessions.length - 1];
    const msgs = lastSession?.messages;
    if (!Array.isArray(msgs) || msgs.length === 0) return null;
    // 只有 SUGGESTION MODE 请求的响应才是有效建议
    const lastUserMsg = msgs[msgs.length - 1];
    if (lastUserMsg?.role !== 'user') return null;
    const userContent = lastUserMsg.content;
    const hasSuggestionMode = Array.isArray(userContent)
      ? userContent.some(b => b.type === 'text' && /^\[SUGGESTION MODE:/i.test((b.text || '').trim()))
      : typeof userContent === 'string' && /^\[SUGGESTION MODE:/im.test(userContent.trim());
    if (!hasSuggestionMode) return null;
    const resp = lastSession?.response;
    if (!resp) return null;
    const body = resp.body;
    if (!body) return null;
    const stop = body.stop_reason;
    if (stop !== 'end_turn' && stop !== 'max_tokens') return null;
    const content = body.content;
    if (!Array.isArray(content)) return null;
    for (let i = content.length - 1; i >= 0; i--) {
      if (content[i].type === 'text' && content[i].text?.trim()) {
        return content[i].text.trim();
      }
    }
    return null;
  }

  _updateSuggestion() {
    const text = this._extractSuggestion();
    this.setState({ inputSuggestion: text || null });
  }

  _loadPresets() {
    // 数据从 props 派生 (SettingsContext 集中 fetch);未 ready 时静默返回,
    // componentDidUpdate 监听 props.preferences / props.claudeSettings 后重试。
    const data = this.props.preferences;
    if (!data) return;
    // Context compaction commands load independently of the AgentTeam switch (the rules follow the
    // per-project preference scope like any other pref and must not be cut off by
    // CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS — otherwise rules never hydrate under the default config and the
    // confirm bar never triggers; review P1). Config content change → reset the trigger state machine to avoid stale counters misfiring.
    const compactionItems = normalizeCompactionConfig(data.contextCompaction);
    const compactionSignature = JSON.stringify(compactionItems);
    if (this._compaction && this._compaction.configSignature !== null && this._compaction.configSignature !== compactionSignature) {
      resetTriggerState(this._compaction, { configSignature: compactionSignature });
      this._clearCompactionAckTimer();
      if (this.state.compactionBar) this._closeCompactionBar();
    }
    if (this._compaction) this._compaction.configSignature = compactionSignature;
    // Assign a stable content-addressed id to each item (shared with TerminalPanel via
    // assignCompactionIds), so toggling / dragging / reloading can't shift row ids and delete the wrong row.
    const compactionItemsWithId = assignCompactionIds(compactionItems);

    const agentTeamEnabled = this.props.claudeSettings?.env?.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS === '1';
    if (!agentTeamEnabled) { this.setState({ compactionItems: compactionItemsWithId }); return; }
    const dismissed = Array.isArray(data.dismissedBuiltinPresets) ? new Set(data.dismissedBuiltinPresets) : new Set();
    let items = [];
    if (Array.isArray(data.presetShortcuts)) {
      items = data.presetShortcuts.map((item, i) => {
        if (typeof item === 'string') return { id: Date.now() + i, teamName: '', description: item };
        return { id: Date.now() + i, teamName: item.teamName || '', description: item.description || '',
          ...(item.builtinId ? { builtinId: item.builtinId } : {}), ...(item.modified ? { modified: true } : {}) };
      });
    }
    const existingBuiltinIds = new Set(items.filter(i => i.builtinId).map(i => i.builtinId));
    for (const bp of BUILTIN_PRESETS) {
      if (dismissed.has(bp.builtinId) || existingBuiltinIds.has(bp.builtinId)) continue;
      items.unshift({ id: Date.now() + Math.random(), builtinId: bp.builtinId, teamName: bp.teamName, description: bp.description });
    }
    const customExperts = Array.isArray(data.customUltraplanExperts) ? data.customUltraplanExperts : [];
    const expertOrder = Array.isArray(data.ultraplanExpertOrder) ? data.ultraplanExpertOrder : [];
    const expertHidden = Array.isArray(data.ultraplanExpertHidden) ? data.ultraplanExpertHidden : [];
    const next = {
      presetItems: items,
      customUltraplanExperts: customExperts,
      ultraplanExpertOrder: expertOrder,
      ultraplanExpertHidden: expertHidden,
      compactionItems: compactionItemsWithId,
    };
    // 若当前选中的变体已不可见（被另一端删除 / 隐藏），回退到首个可见专家（无可见则 codeExpert）。
    // 与 TerminalPanel._loadPresetShortcuts 同款语义。
    const current = this.state.ultraplanVariant;
    const visible = visibleExpertKeys(customExperts, expertOrder, expertHidden);
    if (typeof current === 'string' && !visible.includes(current)) {
      next.ultraplanVariant = visible[0] || 'codeExpert';
    }
    this.setState(next);
  }

  // 清空上下文的直接执行体（无确认弹层）：移动端菜单项经 Modal.confirm 包装调用；
  // 桌面输入栏独立按钮由 ChatInputBar 的 Popconfirm（与终端工具栏同款气泡）确认后调用。
  _doClearContext = () => {
    const textarea = this._inputRef.current;
    if (!textarea) return;
    this._closeSlashMenu();
    textarea.value = '/clear';
    // /clear 不应被「上传缓发」卡住:先撤销缓发 + 清空上传占位(并 revoke url),
    // setState 提交后再发 → handleInputSend 守卫看到 uploadingItems 为空,不会 defer。
    this._clearDeferSend();
    for (const u of this.state.uploadingItems) { if (u.previewUrl) { try { URL.revokeObjectURL(u.previewUrl); } catch {} } }
    this.setState({ inputEmpty: false, pendingImages: [], pendingQuotes: [], uploadingItems: [] }, () => this.handleInputSend());
    this.props.onClearContextOptimistic?.();
  };

  handlePresetSend = (description) => {
    if (!description) return;
    this._closeSlashMenu();
    const textarea = this._inputRef.current;
    if (textarea) {
      textarea.value = description;
      resizeChatTextarea(textarea, { focused: true });
      this.setState({ inputEmpty: false });
      textarea.focus();
    } else if (this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
      // 终端模式下没有 textarea，直接通过 PTY 发送。
      // 用 bracket-paste 包裹避免 description 含 `/` `!` `\t` 等被 Ink TUI 当特殊键解析。
      const anchor = this._terminalAnchor();
      this._inputWs.send(JSON.stringify({
        type: 'input-sequential',
        chunks: buildBracketPasteSubmitChunks(description),
        settleMs: BRACKET_PASTE_SUBMIT_SETTLE_MS,
        project: anchor.project,
        sessionId: anchor.sessionId,
        ...(anchor.instanceKey ? { instanceKey: anchor.instanceKey } : {}),
      }));
    }
  };

  // ─── UltraPlan handlers ─────────────────────────────────
  _handleUltraplanSend = () => {
    const trimmed = this.state.ultraplanPrompt.trim();
    if (!trimmed && this.state.ultraplanFiles.length === 0) return;
    const filePaths = this.state.ultraplanFiles.map(f => `"${f.path}"`).join(' ');
    const userInput = filePaths ? (trimmed ? `${filePaths} ${trimmed}` : filePaths) : trimmed;
    const variant = this.state.ultraplanVariant;
    let assembled;
    if (typeof variant === 'string' && variant.startsWith('custom:')) {
      const id = variant.slice('custom:'.length);
      const item = this.state.customUltraplanExperts.find(e => e.id === id);
      if (!item) return;
      assembled = buildLocalUltraplan(userInput, 'custom', undefined, item.content);
    } else {
      assembled = buildLocalUltraplan(userInput, variant);
    }
    if (!assembled) return;

    // WS 断开时不直接丢消息：把 assembled 写回 textarea 作草稿，让用户能手动重试。
    // 不设 pendingInput（没真发出去，不该显示 optimistic bubble）。
    const wsOpen = this._inputWs && this._inputWs.readyState === WebSocket.OPEN;
    if (!wsOpen) {
      const ta = this._inputRef.current;
      if (ta) {
        ta.value = assembled;
        resizeChatTextarea(ta, { focused: document.activeElement === ta });
      }
      this.setState({
        ultraplanModalOpen: false,
        ultraplanPopoverOpen: false,
        ultraplanPrompt: '',
        ultraplanVariant: 'codeExpert',
        ultraplanFiles: [],
        inputEmpty: ta ? !assembled : true,
      }, () => {
        if (ta) ta.focus();
      });
      return;
    }

    this.setState({
      ultraplanModalOpen: false,
      ultraplanPopoverOpen: false,
      ultraplanPrompt: '',
      ultraplanVariant: 'codeExpert',
      ultraplanFiles: [],
      pendingInput: userInput,
      inputSuggestion: null,
    }, () => {
      if (this.props.sdkMode) {
        // Multi-session: stamp the viewed workspace so the server routes this turn to that
        // cwd's SDK session (and switches the active session to it), not the global last one.
        this._clearSdkErrors();
        this._inputWs.send(JSON.stringify({ type: 'sdk-user-message', text: assembled, project: this.props.viewProject || this.props.projectName, instanceKey: this.props.viewInstance || null }));
      } else {
        const anchor = this._terminalAnchor();
        this._inputWs.send(JSON.stringify({
          type: 'input-sequential',
          chunks: buildBracketPasteSubmitChunks(assembled),
          settleMs: BRACKET_PASTE_SUBMIT_SETTLE_MS,
          project: anchor.project,
          sessionId: anchor.sessionId,
          ...(anchor.instanceKey ? { instanceKey: anchor.instanceKey } : {}),
        }));
      }
      this.scrollToBottom();
    });
  };

  // UltraPlan 文件 / 专家逻辑委托给共享控制器（见 ../utils/ultraplanController）。方法名保持不变，render 零改动。
  _handleUltraplanUpload = (...a) => this._ultraplan.handleUpload(...a);

  _handleUltraplanPaste = (...a) => this._ultraplan.handlePaste(...a);

  _handleUltraplanRemoveFile = (...a) => this._ultraplan.handleRemoveFile(...a);

  // UltraPlanModal pointerup 时回调 —— 一次性 setState + 写双 localStorage key。
  // 拖拽期 UltraPlanModal 已直接改 DOM style,这里只负责落盘 + 下次打开恢复。
  _handleUltraplanModalSizeChange = (size) => {
    if (!size) return;
    this.setState({ ultraplanModalSize: size });
    _writeUltraplanModalSize(size);
  };

  _openCustomUltraplanEditor = (item) => {
    if (isMobile) {
      // 移动端：打开专家编辑器时关闭父 UltraPlan 弹窗，避免两层 modal 叠加遮挡。
      // 用快照记录原本的打开状态，close 时按实际状态恢复——防御未来非 UltraPlan 路径调用。
      this.setState(prev => ({
        customUltraplanEditOpen: true,
        customUltraplanEditing: item || null,
        _ultraplanWasOpenBeforeEdit: prev.ultraplanModalOpen,
        ultraplanModalOpen: false,
      }));
      return;
    }
    // 桌面 popover 路径与终端逐字一致：编辑器打开不收面板，
    // 靠 _ultraplanPopoverOnOpenChange 守卫拦编辑器 mask 的外部点击
    this.setState({ customUltraplanEditOpen: true, customUltraplanEditing: item || null });
  };

  _closeCustomUltraplanEditor = () => {
    if (isMobile) {
      this.setState(prev => ({
        customUltraplanEditOpen: false,
        customUltraplanEditing: null,
        ultraplanModalOpen: !!prev._ultraplanWasOpenBeforeEdit,
        _ultraplanWasOpenBeforeEdit: false,
      }));
      return;
    }
    this.setState({ customUltraplanEditOpen: false, customUltraplanEditing: null });
  };

  // 桌面输入栏 UltraPlan 弹层的关闭守卫（与 TerminalPanel 的 onOpenChange 同机制）：
  // 编辑器/管理弹窗是 portal Modal，其 mask 对本 Popover 而言是「外部点击」——rc-trigger
  // 的 capture-phase mousedown 早于 rc-dialog 的 bubble click，守卫读到的状态仍为 true，
  // 直接拦掉本次关闭；lightbox / ConfirmRemoveButton 气泡同理。
  _ultraplanPopoverOnOpenChange = (v) => {
    if (!v && (this.state.ultraplanLightbox || this.state.ultraplanConfirming
      || this.state.customUltraplanEditOpen || this.state.ultraplanManagerOpen)) return;
    if (!v) this.setState({ ultraplanPopoverOpen: false });
  };

  _saveCustomUltraplanExpert = (...a) => this._ultraplan.saveExpert(...a);

  _deleteCustomUltraplanExpert = (...a) => this._ultraplan.deleteExpert(...a);

  // 通过 TerminalWsContext 共享单条 ws,本方法接收消息派发。
  // 注:`data` 分支不能省 — _ptyPrompt.appendData → detectPrompt 解析出的 ptyPrompt state 被多处引用
  // (renderDangerApproval / SubAgent 兜底权限面板路由 / handlePlanFeedbackSubmit isDanger 检查 /
  //  _submitViaSequentialQueue 非 danger 类型自检 等)。合并 ws 后 ChatView 仍需要这条解析路径,
  // CPU 开销保留,但网络层 1 条 ws 是仍有收益(改前 2 条同时收同一份 PTY 流)。
  _onTerminalWsMessage = (msg) => {
    try {
      // ask / sdk-ask 类消息交给 AskFlowController；返回 true 表示已处理 → 短路。
      if (this._askFlow.handleWsMessage(msg)) return;
      if (msg.type === 'data' || msg.type === 'data-resync') {
        // data-resync(反压恢复快照)同样喂给 prompt 检测:洪泛窗口内出现的交互
        // prompt 仍在快照末尾,控制器内部 buffer 自身 4KB 滚动封顶,无内存风险
        this._ptyPrompt.appendData(msg.data);
      } else if (msg.type === 'exit') {
          this._ptyPrompt.clearPrompt();
        } else if (msg.type === 'sdk-plan-pending') {
          // An auto-action must never target a plan from another viewed workspace/instance.
          if (!this._sdkFrameMatchesView(msg)) return;
          if (msg.autoCancelled) this._planAutoCancelled.add(String(msg.id));
          this.setState({ pendingPlanApproval: {
            id: msg.id, input: msg.input, cwd: msg.cwd || null,
            project: msg.project || null, instanceKey: msg.instanceKey || null,
            autoApproveAt: msg.autoApproveAt ?? null,
            autoApproveSeconds: msg.autoApproveSeconds ?? null,
            autoCancelled: msg.autoCancelled === true,
          } });
        } else if (msg.type === 'perm-hook-pending') {
          // A permission request must belong to the view that presents it: drop frames
          // stamped for a different workspace/instance (a bound view's connection would
          // otherwise surface a sibling's modal). PTY hook frames carry no cwd/instanceKey
          // and pass the guard (sdkPlanMatchesView returns true for them).
          if (!this._sdkFrameMatchesView(msg)) return;
          // 免审批：在请求到达处直接放行，不设 pendingPermission、不入队，从源头绕过
          // ToolApprovalPanel（否则面板会先挂载再于下一 tick 自动批准，残留一帧 + 200ms
          // 退场动画的闪烁）。ws 未连通时 autoAllow 返回 false → 回落到正常面板/队列路径，
          // 保持请求可见可恢复（重连服务端会重放），不静默丢成 timeout-deny。
          // 已取消服务端倒计时的请求不再即时直放（用户显式要求手动审）。
          // 服务器 stamp 的档位（含 0=off / npm publish 硬闸 / fork 语义）优先于本地
          // 全局偏好——loopback 客户端的 /api/preferences 不做 fork 解析，本地 prop 可能与
          // 服务器为该请求实际计算的档位不一致；以服务器为准才能守住 publish 硬闸与 fork-off。
          // -1/-2 两个即时档都在这里直放；publish 只有在服务端判定为 -2 时才会带着
          // 即时档 stamp 到达（其余档位下 stamp 为 0，走正常面板）。
          const effAutoSeconds = (msg.autoApproveSeconds != null) ? msg.autoApproveSeconds : this.props.autoApproveSeconds;
          const instantAllowed = msg.autoCancelled !== true
            && !this._permAutoCancelled.has(msg.id)
            && isInstantAutoApproveValue(effAutoSeconds)
            && this._permission.autoAllow({ id: msg.id });
          if (!instantAllowed) {
            // Queue support: if a permission panel is already showing, queue the new one
            this.setState(state => {
              if (state.pendingPermission?.id === msg.id || state.permissionQueue.some((entry) => entry.id === msg.id)) return null;
              const autoFields = {
                autoApproveAt: msg.autoApproveAt ?? null,
                autoApproveSeconds: msg.autoApproveSeconds ?? null,
                autoCancelled: msg.autoCancelled === true,
              };
              if (msg.autoCancelled) this._permAutoCancelled.add(String(msg.id));
              if (state.pendingPermission) {
                return { permissionQueue: [...state.permissionQueue, { id: msg.id, toolName: msg.toolName, input: msg.input, ...autoFields }] };
              }
              return { pendingPermission: { id: msg.id, toolName: msg.toolName, input: msg.input, ...autoFields } };
            });
          }
        } else if (msg.type === 'perm-hook-auto-cancel') {
          // 服务端/其他端取消了自动审批倒计时：保持 pending 供手动决定，本地不再武装。
          if (msg.id) {
            this._permAutoCancelled.add(String(msg.id));
            this.setState(state => {
              if (state.pendingPermission?.id === msg.id) {
                return { pendingPermission: { ...state.pendingPermission, autoCancelled: true, autoApproveAt: null } };
              }
              const q = state.permissionQueue;
              const idx = q.findIndex((p) => p.id === msg.id);
              if (idx < 0) return null;
              const nextQ = q.slice();
              nextQ[idx] = { ...nextQ[idx], autoCancelled: true, autoApproveAt: null };
              return { permissionQueue: nextQ };
            });
          }
        } else if (msg.type === 'perm-hook-timeout') {
          // Id-addressed terminal clear. Compare inside a functional update: under React 18
          // batching a same-tick pending setState may not be committed yet, so reading
          // this.state here could miss the very request this frame resolves.
          if (msg.id == null) {
            // Legacy timeout without id — clear all (kept scoped server-side).
            this.setState({ pendingPermission: null, permissionQueue: [] });
            return;
          }
          const permId = String(msg.id);
          this._permAutoCancelled.delete(permId);
          this.setState(state => {
            if (String(state.pendingPermission?.id) === permId) {
              const next = state.permissionQueue[0] || null;
              return { pendingPermission: next, permissionQueue: state.permissionQueue.slice(1) };
            }
            const nextQueue = state.permissionQueue.filter(p => String(p.id) !== permId);
            return nextQueue.length === state.permissionQueue.length ? null : { permissionQueue: nextQueue };
          });
        } else if (msg.type === 'perm-hook-resolved') {
          // Id-addressed terminal clear (another end approved). Deliberately NOT view-guarded
          // and functional for the same stale-state reason as above.
          if (msg.id == null) return;
          const permId = String(msg.id);
          this._permAutoCancelled.delete(permId);
          this.setState(state => {
            if (String(state.pendingPermission?.id) === permId) {
              const next = state.permissionQueue[0] || null;
              return { pendingPermission: next, permissionQueue: state.permissionQueue.slice(1) };
            }
            const nextQueue = state.permissionQueue.filter(p => String(p.id) !== permId);
            return nextQueue.length === state.permissionQueue.length ? null : { permissionQueue: nextQueue };
          });
        } else if (msg.type === 'sdk-plan-auto-cancel') {
          if (msg.id && this._sdkFrameMatchesView(msg)) {
            this._planAutoCancelled.add(msg.id);
            if (this.state.pendingPlanApproval?.id === msg.id) this._clearPlanAutoApprove();
          }
        } else if (msg.type === 'sdk-plan-resolved') {
          // Id-addressed terminal clear. Deliberately NOT view-guarded: the server broadcasts
          // these to every connection, and an unmatched id is a no-op. CRITICAL: read the id
          // inside a functional update. Under React 18 batching, an instant-tier auto-approve
          // emits sdk-plan-pending and sdk-plan-resolved in the SAME tick — the pending setState
          // may not be committed when this frame arrives, so `this.state.pendingPlanApproval`
          // would still read null and the clear would no-op, leaving the modal stuck forever.
          if (msg.id == null) return;
          const planId = String(msg.id);
          this._planAutoCancelled.delete(planId);
          this.setState(state => (
            state.pendingPlanApproval != null && String(state.pendingPlanApproval.id) === planId
              ? { pendingPlanApproval: null }
              : null
          ));
        } else if (msg.type === 'image-upload-notify') {
          // 另一个视图/设备上传了图片，同步到本端 pendingImages
          this._addPendingImage(msg.path, msg.source);
        } else if (msg.type === 'image-remove-notify') {
          // 另一端删除了预览中的文件，同步移除
          if (msg.path) {
            this.setState(prev => {
              const next = prev.pendingImages.filter(img => img.path !== msg.path);
              if (next.length === prev.pendingImages.length) return null;
              return { pendingImages: next };
            });
          }
        } else if (msg.type === 'sdk-error') {
          // SDK turn/query failure — toast (eager alert) plus a persistent row pinned in
          // the dialogue tail, so a dead turn no longer looks like a silent hang. Same
          // view guard as sdk-skills: background workspace/instance frames must not land here.
          if (!this._sdkFrameMatchesView(msg)) return;
          // A terminal failure supersedes the retry progress line (the retries are done —
          // the error row below, with its own [retry] button when retryable, is the truth).
          if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
          const detail = String(msg.message || '');
          message.error(t('ui.sdkError', { detail }));
          const ts = Date.now();
          this.setState(prev => {
            // Same error recurring → refresh the single row (count+1, move to tail)
            // instead of stacking duplicate rows; cap applies to distinct messages.
            const kept = (prev.sdkErrors || []).filter(e => e.message !== detail);
            const prevEntry = (prev.sdkErrors || []).find(e => e.message === detail);
            return {
              sdkRetry: null, // terminal error supersedes the retry progress line
              // A terminal failure also unlocks any row stuck in `recovering` (a retried
              // turn that failed again) — otherwise its [retry] button never returns.
              sdkErrors: [...kept.map(e => e.recovering ? { ...e, recovering: false } : e), {
              message: detail, ts, count: (prevEntry?.count || 0) + 1,
              // Retry metadata for the inline [重试] affordance (502/turn-stuck/session-ended).
              turnId: msg.turnId || null, retryable: msg.retryable === true,
              apiStatus: (typeof msg.apiStatus === 'number') ? msg.apiStatus : null,
              attempt: msg.attempt || 0, maxRetries: msg.maxRetries || 0, code: msg.code || null,
            }].slice(-3) };
          });
        } else if (msg.type === 'sdk-send-failed') {
          // Directed (initiator-only) notice that a composer send never reached the SDK
          // session. The draft is preserved client-side; surface the failure so it is
          // never dropped silently.
          try { message.warning(t('ui.sendFailed')); } catch {}
        } else if (msg.type === 'sdk-slow-upstream') {
          // Proxy-side advisory: a non-utility LLM request has been waiting past
          // the slow threshold for ANY upstream byte. Both retry layers are
          // legitimately idle here (CLI retries a settled failure; the proxy
          // retries a settled response) — without this frame the user only sees a
          // bare spinner for minutes (review: the 164s ECONNRESET turn).
          if (!this._sdkFrameMatchesView(msg)) return;
          // Track by requestId (fallback to a synthetic key when absent) so
          // concurrent slow requests don't clobber a single shared toast and a
          // resolve only clears its own (review P2-1).
          const rid = msg.requestId || `anon-${msg.cwd || ''}`;
          const startedAt = Date.now() - (msg.waitingMs || 0);
          this._slowUpstreamPending.set(rid, { startedAt });
          this._renderSlowUpstreamToast();
          this._armSlowUpstreamTick();
        } else if (msg.type === 'sdk-slow-upstream-resolved') {
          if (!this._sdkFrameMatchesView(msg)) return;
          const rid = msg.requestId || `anon-${msg.cwd || ''}`;
          this._slowUpstreamPending.delete(rid);
          if (this._slowUpstreamPending.size === 0) {
            this._stopSlowUpstreamTick();
            try { message.destroy('sdk-slow-upstream'); } catch {}
          } else {
            this._renderSlowUpstreamToast();
          }
        } else if (msg.type === 'sdk-retry-state') {
          // 502/retry lifecycle: the CLI's own retry (retrying) → manual [retry] click
          // (recovering) → success (recovered) or a refusal (rejected). Cleanup matches by
          // retryOf = the FAILED turn's id (never the new turn's id), so a retry's success
          // clears the failed row's progress/button.
          if (!this._sdkFrameMatchesView(msg)) return;
          if (msg.phase === 'retrying') {
            this.setState({ sdkRetry: { phase: 'retrying', turnId: msg.turnId || null, attempt: msg.attempt || 0, maxRetries: msg.maxRetries || 0, errorStatus: (typeof msg.errorStatus === 'number') ? msg.errorStatus : null, error: msg.error || null } });
            // Re-arm the fallback so a retried turn that never resolves can't leave the
            // progress line up forever (and a fresh window can't be wiped by an OLD timer).
            this._armSdkRetryReset();
          } else if (msg.phase === 'recovering') {
            this.setState(prev => ({
              sdkRetry: { phase: 'recovering', retryOf: msg.retryOf || null, turnId: msg.turnId || null },
              sdkErrors: (prev.sdkErrors || []).map(e => (msg.retryOf && e.turnId === msg.retryOf) ? { ...e, recovering: true } : e),
            }));
            this._armSdkRetryReset();
          } else if (msg.phase === 'recovered') {
            if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
            this.setState(prev => ({
              sdkRetry: null,
              // Clear ONLY the failed turn's row (retryOf). A missing retryOf must NOT
              // wipe every retryable row.
              sdkErrors: (prev.sdkErrors || []).filter(e => !(msg.retryOf && e.retryable && e.turnId === msg.retryOf)),
            }));
          } else if (msg.phase === 'rejected') {
            if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
            this.setState(prev => ({
              sdkRetry: null,
              sdkErrors: (prev.sdkErrors || []).map(e => e.recovering ? { ...e, recovering: false } : e),
            }));
            message.warning(_sdkRetryReasonText(msg.reason));
          }
        } else if (msg.type === 'sdk-init') {
          // SDK 会话的 slash 命令面 + 模型(headless 会话没有 TUI `/` 帮助)。
          // 每个 session 只广播一次(server 侧去重)。模型上提给 AppHeader 渲染。
          const model = msg.model || null;
          // Lift the launch model up to AppBase so AppHeader can render it in the proxy-chip
          // slot as a hot-switch fallback (AppHeader can't subscribe to TerminalWsContext —
          // single contextType — so the value travels up via this callback; AppBase owns it).
          if (typeof this.props.onSdkModel === 'function') this.props.onSdkModel(model);
        } else if (msg.type === 'sdk-skills') {
          // Skill menu surface (supportedCommands: name + description + argumentHint).
          // Guard against background-workspace / cross-instance frames before landing. No
          // sdkMode gate here — the frame only ever exists in SDK mode, and WS replay can
          // arrive before /api/cli-mode flips sdkMode true; landing it unconditionally (like
          // the sdk-init branch) keeps the surface available, while buildSlashMenuModel still
          // only consumes it when sdkMode is on.
          if (!this._sdkFrameMatchesView(msg)) return;
          this.setState(prev => ({
            sdkSkillCommands: normalizeSdkCommands(msg.commands),
            sdkSkillsReady: true,
            slashMenu: prev.slashMenu.open ? { ...prev.slashMenu, activeIndex: 0 } : prev.slashMenu,
          }));
        } else if (msg.type === 'sdk-session-state') {
          // Turn-level busy truth (idle/running/requires_action) — lift to AppBase,
          // which owns the spinner's turn-level state (same onSdkModel lift pattern).
          // cwd travels so AppBase can drop frames from background workspaces
          // (multi-workspace SDK: one broadcast reaches every viewer). instanceKey too —
          // the 10s turn heartbeat would otherwise light a same-basename sibling's client.
          // Session boundary within the SAME workspace (/clear, in-place resume/fork):
          // reset the task tracker so the previous session's agents don't linger when
          // the new session is slow to emit its first sdk-task frame. View-filtered —
          // the tracker is a single instance, so only the VIEWED workspace's
          // frames may reset it (a background workspace's sid change must not wipe
          // the card the user is looking at). The lift below stays unfiltered:
          // AppBase applies its own cwd/instance ownership check.
          if (this._sdkFrameMatchesView(msg)) {
            const newSid = msg.sessionId || null;
            if (newSid && this._lastSdkSessionStateSid && newSid !== this._lastSdkSessionStateSid) {
              resetSdkTaskTrackerForSession();
            }
            if (newSid) this._lastSdkSessionStateSid = newSid;
            // Restore persisted tasks for this session (browser refresh recovery).
            // Seed-only: skipped if the tracker already has live data.
            if (newSid) restoreSdkTaskTrackerFromStorage(newSid);
          }
          if (typeof this.props.onSdkSessionState === 'function') this.props.onSdkSessionState(msg.state, { sessionId: msg.sessionId || null, cwd: msg.cwd || null, instanceKey: msg.instanceKey || null, turnId: msg.turnId || null, turnStartedAt: Number.isFinite(msg.turnStartedAt) ? msg.turnStartedAt : null, heartbeat: msg.heartbeat === true, activity: msg.activity === true });
        } else if (msg.type === 'sdk-task') {
          // SDK-mode task lifecycle relay (task_started/progress/updated/notification).
          // Fed into the client-side tracker which publishes taskStore-compatible
          // snapshots so TaskProgressHud works without hooks.
          if (!this._sdkFrameMatchesView(msg)) return;
          applySdkTaskFrame(msg);
        } else if (msg.type === 'sdk-task-snapshot') {
          // Authoritative table replayed on WS reconnect: reconcile the delta-only
          // tracker (drops tasks the server no longer tracks — e.g. a lost terminal
          // frame or a switched-away session — so the card cannot linger).
          if (!this._sdkFrameMatchesView(msg)) return;
          applySdkTaskSnapshot(msg);
        } else if (msg.type === 'sdk-compact') {
          // SDK-side compact (invisible on the wire) — render as a system notice.
          // Cap at 10 entries to prevent unbounded growth; only the latest is rendered.
          this.setState(prev => ({
            sdkCompactNotices: [...(prev.sdkCompactNotices || []), {
              ts: Date.now(),
              trigger: msg.trigger || null,
              preTokens: msg.preTokens ?? null,
              postTokens: msg.postTokens ?? null,
            }].slice(-10),
          }));
          // Compaction actually happened → close the confirm bar + reset counters + enter cooldown (injection success ≠ compaction happened; this is authoritative).
          // View filtering: a background workspace's compaction must not affect the current view's trigger state (review P1).
          if (this._sdkFrameMatchesView(msg)) this._onExternalCompaction();
        } else if (msg.type === 'sdk-context-usage') {
          // SDK-mode usage snapshot (pushed by the server at turn end / after compaction, carrying ts+trigger). Stored as the preferred
          // reading source for compaction decisions; attached history views do not participate. usage:null is an authoritative clear signal → clear the reading.
          if (this.props.sdkMode && !this.props.attachedSid && this._sdkFrameMatchesView(msg)) {
            this._compactionSdkUsage = msg.usage ? { usage: msg.usage, ts: Number.isFinite(msg.ts) ? msg.ts : Date.now(), trigger: msg.trigger || null } : null;
          }
        } else if (msg.type === 'compact-inject-done') {
          // Ack for this end's compact-inject (directed).
          this._onCompactionAck(msg);
        } else if (msg.type === 'context-compaction-injected') {
          // Another tab in the same scope has injected successfully → this end closes the bar + enters cooldown.
          this._onCompactionInjectedElsewhere(msg);
        } else if (msg.type === 'queue-state') {
          // Server-authoritative busy queue → floating bubbles above the composer.
          // Full-snapshot semantics: replace, never merge.
          // Same-name twin guard: a frame stamped with an instance key belongs to THAT
          // workspace's session — a viewer of the same-basename twin must ignore it, or
          // closing one workspace wipes the other's queue bubbles (review P2).
          if (msg.instanceKey && (this.props.viewInstance || null) && msg.instanceKey !== this.props.viewInstance) return;
          const viewedQueueProject = this.props.viewProject || this.props.projectName;
          if (viewedQueueProject && msg.project && msg.project !== viewedQueueProject) return;
          const items = Array.isArray(msg.items) ? msg.items : [];
          this.setState(
            (prev) => ({
              queuedMessages: items,
              // Vanish-guard: close the re-edit popup if its item left the queue (edited /
              // sent / removed elsewhere). Runs only here — never on a transient WS close or
              // a view switch — so a reconnect can't discard an in-progress draft.
              ...(prev.queueEditId && !items.some((it) => it.id === prev.queueEditId)
                ? { queueEditId: null, queueEditParsed: null }
                : null),
              optimisticQueueMessages: reconcileOptimisticQueueMessages(
                prev.optimisticQueueMessages.map((pending) => items.some((item) => item.id === pending.id && item.status === 'dispatching')
                  ? { ...pending, dispatchingSeen: true }
                  : pending),
                this.props.mainAgentSessions,
                items,
                this._queueViewScope(),
                { allowTextAck: !this.props.sessionUpperBoundTs },
              ),
            }),
            () => { if (this.state.optimisticQueueMessages.length === 0) this._clearOptimisticQueueSweepTimer(); },
          );
        } else if (msg.type === 'queue-rejected') {
          // Negative ack for an optimistic enqueue (e.g. queue full): the composer was
          // already cleared, so tell the user the message went nowhere.
          const viewedQueueProject = this.props.viewProject || this.props.projectName;
          if ((msg.instanceKey && (this.props.viewInstance || null) && msg.instanceKey !== this.props.viewInstance)
            || (viewedQueueProject && msg.project && msg.project !== viewedQueueProject)) return;
          if (msg.id) {
            this.setState(
              (prev) => ({ optimisticQueueMessages: prev.optimisticQueueMessages.filter((item) => item.id !== msg.id) }),
              () => { if (this.state.optimisticQueueMessages.length === 0) this._clearOptimisticQueueSweepTimer(); },
            );
          }
          message.warning(t(msg.reason === 'target-gone' ? 'ui.chatInput.queueTargetGone' : 'ui.chatInput.queueFull'));
        } else if (msg.type === 'queue-edit-rejected') {
          // Directed ack: the server refused an in-place re-edit (the item is dispatching,
          // over the length cap, or belongs to another scope). The converging queue-state
          // already restored the bubble; just tell the initiating user why nothing changed.
          message.warning(t('ui.chatInput.queueEditFailed'));
        }
    } catch (e) { reportSwallowed('ws.terminal-msg', e, { msgType: msg?.type }); }
  };

  // ws 状态变更监听:close 时清残留审批面板(原 _inputWs.onclose 行为);Provider 内部已自动 2s 重连。
  // 'open' 的 ask 相关恢复逻辑（重发 _pendingCancelIds + 拉 /api/pending-asks）已搬到 AskFlowController.onWsOpen。
  _handleQueueSendNow = (item) => {
    if (item.status === 'dispatching' || !this._inputWs || this._inputWs.readyState !== WebSocket.OPEN) return;
    // "Send now" starts a fresh turn immediately — same explicit-send clear as
    // the composer send paths. The placeholder stays outside model history.
    this._clearSdkErrors();
    const scope = this._queueViewScope();
    const sessions = this.props.mainAgentSessions || [];
    const baselineTextCounts = captureOptimisticQueueTextCounts(sessions);
    const optimistic = { id: item.id, text: item.text, ts: item.ts || Date.now(), sentAt: Date.now(), baselineTextCount: baselineTextCounts[item.text] || 0, ...scope };
    this.setState((prev) => ({
      optimisticQueueMessages: [...prev.optimisticQueueMessages.filter((pending) => pending.id !== item.id), optimistic],
    }), () => {
      this.scrollToBottom();
      this._scheduleOptimisticQueueSweep();
    });
    this._inputWs.send(JSON.stringify({ type: 'queue-send-now', id: item.id, project: this.props.viewProject || this.props.projectName, instanceKey: this.props.viewInstance || null }));
  };

  // Open the re-edit popup for one queued bubble. Guards mirror the remove button: a
  // dispatching item is owned by the dispatch slot, and an item with a send-now placeholder
  // in flight is being acked — editing either would desync the optimistic reconciliation.
  _openQueueEdit = (item) => {
    if (!item || item.status === 'dispatching') return;
    if ((this.state.optimisticQueueMessages || []).some((p) => p.id === item.id)) return;
    let parsed;
    try {
      parsed = parseQueuedPromptForEdit(item.text, { customExperts: this.state.customUltraplanExperts });
    } catch (err) {
      reportSwallowed('queue-edit.parse', err);
      parsed = { mode: 'plain', text: item.text || '', attachments: [] };
    }
    this.setState({ queueEditId: item.id, queueEditParsed: parsed });
  };

  _closeQueueEdit = () => this.setState({ queueEditId: null, queueEditParsed: null });

  // Re-flatten the edited draft and send the in-place queue-edit frame. The server owns the
  // result: on success every client converges via queue-state; on refusal a directed
  // queue-edit-rejected toast explains why (and the bubble is restored untouched).
  _handleQueueEditSave = (draft) => {
    const id = this.state.queueEditId;
    if (!id) return;
    const text = buildEditedQueueText(draft);
    if (!text) { message.warning(t('ui.chatInput.queueEditEmpty')); return; }
    if (text.length > QUEUE_EDIT_MAX_LEN) { message.warning(t('ui.chatInput.queueEditTooLong', { max: QUEUE_EDIT_MAX_LEN })); return; }
    if (!this._inputWs || this._inputWs.readyState !== WebSocket.OPEN) { message.warning(t('ui.chatInput.queueEditFailed')); return; }
    this._inputWs.send(JSON.stringify({
      type: 'queue-edit', id, text,
      project: this.props.viewProject || this.props.projectName,
      instanceKey: this.props.viewInstance || null,
    }));
    this._closeQueueEdit();
  };

  _queueViewScope(props = this.props) {
    return {
      project: props.viewProject || props.projectName || null,
      instanceKey: props.viewInstance || null,
      attachedSid: props.attachedSid || null,
    };
  }

  _reconcileOptimisticQueueMessages(queuedMessages = this.state.queuedMessages, sessions = this.props.mainAgentSessions) {
    this.setState((prev) => {
      if (prev.optimisticQueueMessages.length === 0) return null;
      const optimisticQueueMessages = reconcileOptimisticQueueMessages(
        prev.optimisticQueueMessages,
        sessions,
        queuedMessages,
        this._queueViewScope(),
        { allowTextAck: !this.props.sessionUpperBoundTs },
      );
      return optimisticQueueMessages.length === prev.optimisticQueueMessages.length
        && optimisticQueueMessages.every((item, index) => item === prev.optimisticQueueMessages[index])
        ? null
        : { optimisticQueueMessages };
    }, () => { if (this.state.optimisticQueueMessages.length === 0) this._clearOptimisticQueueSweepTimer(); });
  }

  // Arm a single timeout for the oldest unresolved send-now placeholder. No-op while a
  // timer is already armed or no placeholders remain; the timer self-clears via the sweep.
  _scheduleOptimisticQueueSweep = () => {
    if (this._unmounted) return;
    if (this._optimisticQueueSweepTimer) return;
    const pending = this.state.optimisticQueueMessages;
    if (!pending || pending.length === 0) return;
    const now = Date.now();
    const earliest = pending.reduce((min, item) => {
      const sentAt = typeof item.sentAt === 'number' ? item.sentAt : now;
      return Math.min(min, sentAt);
    }, now);
    const delay = Math.max(0, earliest + OPTIMISTIC_QUEUE_ACK_TIMEOUT_MS - now);
    this._optimisticQueueSweepTimer = setTimeout(() => {
      this._optimisticQueueSweepTimer = null;
      if (this._unmounted) return;
      this._sweepExpiredOptimisticQueueMessages();
    }, delay);
    if (typeof this._optimisticQueueSweepTimer.unref === 'function') this._optimisticQueueSweepTimer.unref();
  };

  _sweepExpiredOptimisticQueueMessages = (now = Date.now()) => {
    if (this._unmounted) return;
    this.setState((prev) => {
      if (prev.optimisticQueueMessages.length === 0) return null;
      const kept = prev.optimisticQueueMessages.filter((item) => {
        const sentAt = typeof item.sentAt === 'number' ? item.sentAt : now;
        return now - sentAt < OPTIMISTIC_QUEUE_ACK_TIMEOUT_MS;
      });
      if (kept.length === prev.optimisticQueueMessages.length) return null;
      return { optimisticQueueMessages: kept };
    }, () => {
      if (this.state.optimisticQueueMessages.length > 0) this._scheduleOptimisticQueueSweep();
    });
  };

  _clearOptimisticQueueSweepTimer = () => {
    if (this._optimisticQueueSweepTimer) {
      clearTimeout(this._optimisticQueueSweepTimer);
      this._optimisticQueueSweepTimer = null;
    }
  };

  _onTerminalWsState = (state) => {
    if (state === 'open') {
      // open precedes the server's replay messages. Reconcile from its pending
      // request snapshots instead of retaining requests resolved during a silent
      // provider disconnect (for example, entering a local-log view).
      this._clearSlowUpstreamToast();
      this._askFlow.onWsOpen();
      // 断线期间没发出去的取消在重连时补发（服务端计时器需被销毁）。
      this._resendPendingAutoCancels();
      // WS 恢复后重武装计划倒计时：此前 _startPlanAutoApprove 在 ws 未 OPEN 时静默
      // 放弃且无重试（偶发"不自动审批"的来源之一）。服务端的 autoApproveAt 会随
      // 重放帧到达并覆盖；这里用 state 里已有的字段武装一次兜底。
      this._rearmPlanAutoApproveOnOpen();
      // Recover what the close below only PARKED: the user's typed-but-unsent queue
      // survives a transient reconnect (half-open watchdog, sleep/wake); a terminal
      // teardown (session-ended / stop) still clears it via the flows that never
      // reopen the socket. Approval/permission modals stay cleared on close — the
      // server re-asks after its own timeout, and resurfacing a live countdown for a
      // dead modal would be more dangerous than re-asking.
      if (this._parkedQueuedMessages) {
        const parked = this._parkedQueuedMessages;
        this._parkedQueuedMessages = null;
        // Dedup by id: a live queue-state frame replayed during the gap already
        // re-seeded the state, so a parked entry the server still holds must not be
        // re-added. The dominant safety net, though, is the server-authoritative
        // queue-state snapshot that follows and replaces the list wholesale — this
        // restore only bridges the render flicker before that frame lands.
        this.setState((prev) => {
          const restoredQueued = parked.queued.filter(
            (m) => !prev.queuedMessages.some((live) => live.id === m.id),
          );
          const restoredOptimistic = parked.optimistic.filter(
            (m) => !prev.optimisticQueueMessages.some((live) => live.id === m.id),
          );
          if (!restoredQueued.length && !restoredOptimistic.length) return null;
          return {
            queuedMessages: [...prev.queuedMessages, ...restoredQueued],
            optimisticQueueMessages: [...prev.optimisticQueueMessages, ...restoredOptimistic],
          };
        }, () => {
          // Re-arm the expiry sweep: without it a restored "sending" bubble whose
          // queue-state echo never arrives would linger forever (the sweep's only
          // other arm point is the send path, which does not run on reconnect).
          if (this.state.optimisticQueueMessages.length > 0) this._scheduleOptimisticQueueSweep();
        });
      }
      return;
    }
    if (state !== 'close') return;
    // A disconnected view cannot receive the request's resolved frame. Clear both
    // the toast and its tick source; reconnect replays requests that are still waiting.
    this._clearSlowUpstreamToast();
    if (this.state.pendingPtyPlan?.id) {
      this._resolvedPlanIds.add(this.state.pendingPtyPlan.id);
    }
    // Drain Electron pendingByTab[tabId].ask Map：清 askQueue 时每条都得逐条 notifyAskResolved，
    // 否则 dock badge / flashFrame 状态不归零。镜像 componentWillUnmount drain 模式 +
    // per-item try-catch 防单条 IPC throw 中断后续。
    try {
      if (typeof window !== 'undefined' && window.tabBridge?.notifyAskResolved) {
        const tabId = this.props.ownTabId ?? null;
        if (this.state.pendingAsk) {
          try { window.tabBridge.notifyAskResolved({ id: this.state.pendingAsk.id, tabId }); } catch {}
        }
        for (const q of (this.state.askQueue || [])) {
          try { window.tabBridge.notifyAskResolved({ id: q.id, tabId }); } catch {}
        }
      }
    } catch {}
    if (this.state.pendingPermission || this.state.pendingPlanApproval || this.state.pendingAsk
        || this.state.pendingPtyPlan || this.state.askQueue?.length || this.state.queuedMessages?.length
        || this.state.optimisticQueueMessages?.length) {
      // 快照 plan/perm 的 id + auto 字段（state 即将清空），供 open 时补发取消。
      const plan = this.state.pendingPlanApproval;
      const perm = this.state.pendingPermission;
      this._prunedPendings = {
        plan: plan?.id ? { id: plan.id, cwd: plan.cwd || null, project: plan.project || null, instanceKey: plan.instanceKey || null } : null,
        perm: perm?.id && perm.source !== 'pty' ? { id: perm.id } : null,
      };
      // Park (not drop) the typed-but-unsent queue: a transient watchdog reconnect
      // restores it on 'open'. Deliberately NOT parked: pendingPermission /
      // pendingPlanApproval / pendingAsk / askQueue — the server holds an independent
      // timeout for those and re-asks, while a resurrected modal would carry a stale
      // client-side countdown (see _prunedPendings + _resendPendingAutoCancels).
      if (this.state.queuedMessages?.length || this.state.optimisticQueueMessages?.length) {
        this._parkedQueuedMessages = {
          queued: this.state.queuedMessages,
          optimistic: this.state.optimisticQueueMessages,
        };
      }
      this.setState({ pendingPermission: null, permissionQueue: [], pendingPlanApproval: null, pendingAsk: null, askQueue: [], askMetaMap: {}, pendingPtyPlan: null, queuedMessages: [], optimisticQueueMessages: [] });
      this._clearOptimisticQueueSweepTimer();
    }
    // ask 实例 flag 由控制器 reset（state 键已在上面那条合并 setState 里清）
    this._askFlow.resetAskFlagsOnClose();
  };

  // Plan auto-approve: after a short countdown, approve the pending plan unless cancelled.
  // ChatView is the only timer and WS owner; desktop/mobile panels only display its state.
  //
  // Deadline-driven (wall-clock): when the server armed its own fallback timer the frame
  // carries `autoApproveAt` — the client counts down to that absolute deadline (replays
  // show the REMAINING time instead of restarting a full countdown) and fires at the
  // deadline, while the server's own timer fires 1s later as the no-client fallback.
  // Background-tab timer throttling no longer stalls the countdown (Date.now() deltas).
  _startPlanAutoApprove = (planId, channel, { autoApproveAt = null, autoApproveSeconds = null, autoCancelled = false } = {}) => {
    if (this._planAutoTimer) return;                                   // 已在倒计时
    const seconds = autoApproveSeconds ?? this.props.planAutoApproveSeconds; // 0=off / N=countdown seconds / -1=instant
    if (!seconds) return;                                              // 0/undefined → manual approval
    if (!planId || autoCancelled || this._planAutoCancelled.has(planId)) return; // A cancelled plan never re-arms
    if (seconds === AUTO_APPROVE_INSTANT && !(autoApproveAt > 0)) {
      const wsInstant = this._inputWs;
      if (!wsInstant || wsInstant.readyState !== WebSocket.OPEN) return; // 断线时让服务端兜底
      this._firePlanAutoApprove(planId, channel);
      return;
    }
    // WS 未就绪时不武装本地计时器——服务端的兜底计时器（若有）会接管；open 时会重武装。
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const deadline = (typeof autoApproveAt === 'number' && autoApproveAt > 0)
      ? autoApproveAt
      : Date.now() + seconds * 1000;
    // 已过期的 deadline：startDeadlineCountdown 会同步 fire，此时 _planAutoTimer 还是
    // null（赋值在返回后才发生），_clearPlanAutoApprove 清不掉、随后存进来的 noop stop
    // 会谎称"倒计时进行中"挡住 open 重武装。已过期就不武装——服务端兜底计时器会接管。
    if (deadline <= Date.now()) return;
    this._planAutoTimer = startDeadlineCountdown({
      deadlineMs: deadline,
      onTick: (s) => { if (!this._unmounted) this._setPlanCountdown(s); },
      onExpire: () => {
        this._clearPlanAutoApprove();
        this._firePlanAutoApprove(planId, channel);
      },
    });
  };

  _clearPlanAutoApprove = () => {
    if (this._planAutoTimer) { this._planAutoTimer(); this._planAutoTimer = null; }
    if (!this._unmounted && this.state.planAutoApproveCountdown != null) {
      this._setPlanCountdown(null);
    }
  };

  // 倒计时 tick 同时刷新缓存的 plan 卡片 prop。planAutoApproveCountdown 每秒变但不触发
  // buildAllItems,而卡片 element 存在 state（allItems 数组 / _lastResponseItems 单 Fragment),
  // 不 clone 刷新就会停在创建时的旧值（refreshCachedItemProp 同款 FULL HIT 冻结问题）。
  _setPlanCountdown = (s) => {
    const patch = { planAutoApproveCountdown: s, onCancelPlanAutoApprove: this.cancelPlanAutoApprove };
    const next = { planAutoApproveCountdown: s };
    const patchCard = (el) => {
      if (!el || !el.props || el.props.role !== 'assistant' || !Array.isArray(el.props.content)) return el;
      if (!el.props.content.some(b => b.type === 'tool_use' && b.name === 'ExitPlanMode')) return el;
      return React.cloneElement(el, patch);
    };
    const allItems = Array.isArray(this.state.allItems) ? this.state.allItems.map(patchCard) : this.state.allItems;
    let lastResponseItems = this.state.lastResponseItems;
    if (lastResponseItems && lastResponseItems.props) {
      const kids = React.Children.toArray(lastResponseItems.props.children);
      const patched = kids.map(patchCard);
      if (patched.some((k, i) => k !== kids[i])) {
        lastResponseItems = React.cloneElement(lastResponseItems, {}, ...patched);
      }
    }
    this.setState({ ...next, allItems, lastResponseItems });
  };

  // WS 重连后：补发仍处于 pending 的 SDK 计划/权限的取消（服务端兜底计时器需被销毁）。
  // state 在 close 时已清空，所以用 close 时快照的 _prunedPendings + 当前 state 两路取 id。
  _resendPendingAutoCancels = () => {
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const plan = this.state.pendingPlanApproval || this._prunedPendings.plan;
    if (plan?.id && this._planAutoCancelled.has(plan.id)) {
      try {
        ws.send(JSON.stringify({
          type: 'sdk-plan-auto-cancel', id: plan.id,
          cwd: plan.cwd || null, project: plan.project || null,
          instanceKey: plan.instanceKey || null,
        }));
      } catch (err) { reportSwallowed('chatview.plan-auto-cancel-resend', err); }
    }
    const perm = this.state.pendingPermission || this._prunedPendings.perm;
    if (perm?.id && perm.source !== 'pty' && this._permAutoCancelled.has(perm.id)) {
      try { ws.send(JSON.stringify({ type: 'perm-hook-auto-cancel', id: perm.id })); } catch (err) { reportSwallowed('chatview.perm-auto-cancel-resend', err); }
    }
  };

  // WS 重连后重武装计划倒计时（此前 ws 未 OPEN 时 _startPlanAutoApprove 静默放弃）。
  _rearmPlanAutoApproveOnOpen = () => {
    if (this._planAutoTimer) return;
    const target = resolvePlanAutoApproveTarget({
      sdkMode: this.props.sdkMode,
      pendingPlanApproval: this.state.pendingPlanApproval,
      pendingPtyPlan: this.state.pendingPtyPlan,
      viewProject: this.props.viewProject || this.props.projectName || '',
      viewInstance: this.props.viewInstance || null,
    });
    if (!target) return;
    const plan = target.channel === 'sdk' ? this.state.pendingPlanApproval : null;
    this._startPlanAutoApprove(target.id, target.channel, {
      autoApproveAt: plan?.autoApproveAt ?? null,
      autoApproveSeconds: plan?.autoApproveSeconds ?? null,
      autoCancelled: plan?.autoCancelled === true,
    });
  };

  _firePlanAutoApprove = (planId, channel) => {
    // 到点再校验一次：仍是同一个 pending plan、未被取消、ws 仍开。
    const target = resolvePlanAutoApproveTarget({
      sdkMode: this.props.sdkMode,
      pendingPlanApproval: this.state.pendingPlanApproval,
      pendingPtyPlan: this.state.pendingPtyPlan,
      viewProject: this.props.viewProject || this.props.projectName || '',
      viewInstance: this.props.viewInstance || null,
    });
    if (target?.id !== planId || target.channel !== channel) return;
    if (this._planAutoCancelled.has(planId)) return;
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (channel === 'sdk') {
      this.handlePlanApprove(planId);
      return;
    }
    // 选批准项：优先用检测到的 plan prompt 选项做文本匹配，否则回退 option 1（与卡片按钮判定一致）。
    const planPrompt = this.state.ptyPromptHistory.slice().reverse().find(p => isPlanApprovalPrompt(p) && p.status === 'active');
    const approveNum = pickPlanApproveOptionNumber(planPrompt?.options || []);
    this.handlePromptOptionClick(approveNum);  // 复用同一入口：自带 _promptSubmitting / ws / _resolvedPlanIds 守卫
  };

  // 用户在倒计时期间点「取消」：记下该 plan id 不再重启，并停掉倒计时（保持待手动审批）。
  cancelPlanAutoApprove = () => {
    const target = resolvePlanAutoApproveTarget({
      sdkMode: this.props.sdkMode,
      pendingPlanApproval: this.state.pendingPlanApproval,
      pendingPtyPlan: this.state.pendingPtyPlan,
      viewProject: this.props.viewProject || this.props.projectName || '',
      viewInstance: this.props.viewInstance || null,
    });
    if (target) {
      this._planAutoCancelled.add(target.id);
      if (target.channel === 'sdk') {
        const plan = this.state.pendingPlanApproval;
        const ws = this._inputWs;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'sdk-plan-auto-cancel', id: target.id,
            cwd: plan?.cwd || null, project: plan?.project || null,
            instanceKey: plan?.instanceKey || null,
          }));
        }
      }
    }
    this._clearPlanAutoApprove();
  };

  // 权限审批的倒计时取消：标记本地不重武装、面板保持打开供手动决定、通知服务端销毁兜底计时器。
  cancelPermissionAutoApprove = (id) => {
    if (!id) return;
    this._permAutoCancelled.add(id);
    const cur = this.state.pendingPermission;
    if (cur?.id === id) {
      this.setState({ pendingPermission: { ...cur, autoCancelled: true, autoApproveAt: null } });
    }
    if (cur?.source !== 'pty') this._permission.cancelAutoApprove(id);
  };

  handlePromptOptionClick = (number) => {
    if (this._promptSubmitting) return;
    // SDK 模式没有 PTY：input 帧会被服务端丢弃，击键式审批必然空转（plan 走 sdk-plan-answer）。
    if (this.props.sdkMode) return;
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    // ptyPrompt 可能为 null（ExitPlanMode 渲染后 PTY prompt 尚未检测到），
    // 回退到 ptyPromptHistory 中最近的 active prompt，或构造默认 prompt（光标在第1项）
    let prompt = this.state.ptyPrompt;
    if (!prompt) {
      prompt = this.state.ptyPromptHistory.slice().reverse().find(p => p.status === 'active')
        || { options: Array.from({ length: Math.max(number, 3) }, (_, i) => ({ number: i + 1, selected: i === 0 })) };
    }
    this._promptSubmitting = true;

    // Claude Code TUI 使用 Ink SelectInput，需要用箭头键移动光标再回车
    const options = prompt.options;
    const targetIdx = options.findIndex(o => o.number === number);
    let currentIdx = options.findIndex(o => o.selected);
    if (currentIdx < 0) currentIdx = 0;

    const diff = targetIdx - currentIdx;
    const arrowKey = diff > 0 ? '\x1b[B' : '\x1b[A';
    const steps = Math.abs(diff);

    const sendStep = (i) => {
      if (i < steps) {
        ws.send(JSON.stringify({ type: 'input', data: arrowKey }));
        setTimeout(() => sendStep(i + 1), 30);
      } else {
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'input', data: '\r' }));
          }
        }, 50);
      }
    };
    sendStep(0);

    // 标记历史中最后一个 active 为 answered
    this._ptyPrompt.setCurrent(null);
    // 用户已提交本轮 plan：把当前 pendingPtyPlan.id 加入 _resolvedPlanIds，
    // 防 PTY 答案到 JSONL 之间的窗口期 CDU 把 modal 重弹（lpid 仍指向同一 id 直到 tool_result 写入 planApprovalMap）。
    if (this.state.pendingPtyPlan?.id) {
      this._resolvedPlanIds.add(this.state.pendingPtyPlan.id);
    }
    this.setState(state => {
      const history = state.ptyPromptHistory.slice();
      const last = history[history.length - 1];
      if (last && last.status === 'active') {
        history[history.length - 1] = { ...last, status: 'answered', selectedNumber: number };
      }
      // Atomic clear of pendingPtyPlan so the global modal closes in lockstep with the inline state.
      return { ptyPrompt: null, ptyPromptHistory: history, pendingPtyPlan: null };
    });
    this._ptyPrompt.resetBufferAfterSubmit();
    setTimeout(() => { this._promptSubmitting = false; }, 500);
  };

  // Shift the next queued permission request into active position
  // 权限审批委托给 PermissionController（见 ./controllers/permissionController）。方法名不变，render/cDU 引用不动。
  handlePermissionAllow = (id) => this._permission.allow(id);
  handlePermissionAllowSession = (id) => this._permission.allowSession(id);
  handlePermissionDeny = (id) => this._permission.deny(id);

  handlePlanApprove = (id) => {
    const plan = this.state.pendingPlanApproval;
    if (plan?.id !== id || !this._sdkFrameMatchesView(plan)) return;
    const ws = this._inputWs;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'sdk-plan-answer', id, approve: true }));
    }
    this.setState({ pendingPlanApproval: null });
  };

  handlePlanReject = (id, feedback) => {
    const plan = this.state.pendingPlanApproval;
    if (plan?.id !== id || !this._sdkFrameMatchesView(plan)) return;
    const ws = this._inputWs;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'sdk-plan-answer', id, approve: false, feedback: feedback || '' }));
    }
    this.setState({ pendingPlanApproval: null });
  };

  // ── SDK plan card(planModeBox portaled into ApprovalModal)──
  // 卡片用 OPTION NUMBER 调 onPlanApprovalClick(1=批准,2=批准并改→textarea,3=拒绝 — 默认选项)。
  // pendingPlanApproval.id 是 sdk-plan-answer 的权威目标。
  handleSdkPlanOptionClick = (number) => {
    const id = this.state.pendingPlanApproval?.id;
    if (!id) return;
    if (number === 1) this.handlePlanApprove(id);
    else this.handlePlanReject(id, ''); // 选项 3;选项 2 走 textarea 路径,不会到这
  };

  handleSdkPlanFeedbackSubmit = (number, text) => {
    const id = this.state.pendingPlanApproval?.id;
    if (!id) return;
    // approve:false + feedback === PTY「批准并修改」:Claude 改完再提 plan。
    this.handlePlanReject(id, text);
  };

  handlePlanFeedbackSubmit = (number, text) => {
    if (this.props.sdkMode) return; // 同 handlePromptOptionClick：SDK 模式无 PTY，击键必被丢弃
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    let prompt = this.state.ptyPrompt;
    if (!prompt) {
      prompt = this.state.ptyPromptHistory.slice().reverse().find(p => p.status === 'active')
        || { options: Array.from({ length: Math.max(number, 3) }, (_, i) => ({ number: i + 1, selected: i === 0 })) };
    }

    const options = prompt.options;
    const targetIdx = options.findIndex(o => o.number === number);
    let currentIdx = options.findIndex(o => o.selected);
    if (currentIdx < 0) currentIdx = 0;
    const diff = targetIdx - currentIdx;
    const arrowKey = diff > 0 ? '\x1b[B' : '\x1b[A';
    const steps = Math.abs(diff);

    const sendStep = (i) => {
      if (i < steps) {
        ws.send(JSON.stringify({ type: 'input', data: arrowKey }));
        setTimeout(() => sendStep(i + 1), 30);
      } else {
        // 回车选中选项
        setTimeout(() => {
          ws.send(JSON.stringify({ type: 'input', data: '\r' }));
          // 轮询等待 CLI 进入文本输入模式（buffer 变化说明已响应）
          const startBuf = this._ptyPrompt.getBuffer();
          let attempts = 0;
          const poll = () => {
            attempts++;
            if (attempts > 20 || this._ptyPrompt.getBuffer() !== startBuf) {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'input', data: text }));
                setTimeout(() => {
                  ws.send(JSON.stringify({ type: 'input', data: '\r' }));
                }, 50);
              }
              return;
            }
            setTimeout(poll, 100);
          };
          setTimeout(poll, 100);
        }, 50);
      }
    };
    sendStep(0);

    this._ptyPrompt.setCurrent(null);
    // 用户已提交 plan + feedback：守 modal 不被 CDU 重弹（同 handlePromptOptionClick 注释）
    if (this.state.pendingPtyPlan?.id) {
      this._resolvedPlanIds.add(this.state.pendingPtyPlan.id);
    }
    this.setState(state => {
      const history = state.ptyPromptHistory.slice();
      const last = history[history.length - 1];
      if (last && last.status === 'active') {
        history[history.length - 1] = { ...last, status: 'answered', selectedNumber: number };
      }
      // Atomic clear of pendingPtyPlan — modal closes together with inline state.
      return { ptyPrompt: null, ptyPromptHistory: history, pendingPtyPlan: null };
    });
    this._ptyPrompt.resetBufferAfterSubmit();
  };

  // 委托 → AskFlowController（handleAskCancel 是 public 入口：bubble handlers + ChatMessage props 引用）
  handleAskCancel = (askId, reason) => this._askFlow.handleAskCancel(askId, reason);

  // 「取消托管」入口:销毁服务端本题托管定时器,题保持 pending 等手动回答;全局设置不变。
  handleAskAutoCancel = (askId) => this._askFlow.handleAskAutoCancel(askId);

  /**
   * Send queued user message after ack received (or 500ms timeout best effort).
   * Extracted from handleInputSend so handleInputSend can short-circuit with ack-wait
   * when there's a pending ask to cancel first.
   *
   * skipUiState=true 用于 typed-interrupt 路径 — handleInputSend 已经先 setState pendingInput
   * 给用户即时反馈，flush 时不再重复 setState 浪费一次 commit + scrollToBottom 双触发。
   */
  // The anchor attached to every terminal-bound send frame (terminal/chat
  // consistency, 2026-10-05): the server routes by {project, sessionId} rather
  // than the global activePtyKey, so a send lands in the viewed conversation's
  // PTY even mid-view-switch.
  _terminalAnchor = () => terminalAnchor({
    viewProject: this.props.viewProject,
    projectName: this.props.projectName,
    viewInstance: this.props.viewInstance,
    attachedSid: this.props.attachedSid,
    mainAgentSessions: this.props.mainAgentSessions,
  });

  // Send a terminal-bound frame stamped with the viewed project (so PTY
  // interactions — arrows/enter/interrupt/suggestion — land on the viewed
  // project's PTY, not the last-attached global one). Chat sends additionally
  // carry sessionId; this helper covers the non-chat `input` frames.
  _sendTerminalFrame = (frame) => {
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    const anchor = this._terminalAnchor();
    try {
      // Multi-instance: stamp instanceKey too so a same-cwd project's frame lands on the
      // viewed process, not whichever instance basename routing happens to pick.
      ws.send(JSON.stringify({ ...frame, project: anchor.project, ...(anchor.instanceKey ? { instanceKey: anchor.instanceKey } : {}) }));
      return true;
    } catch (e) {
      console.warn('[ChatView] terminal frame send failed:', e && e.message);
      return false;
    }
  };

  // Second-line guard for sdk-skills frames (the server already routes by view project).
  // Mirrors AppBase.handleSdkSessionState's cwd-basename check, plus an instanceKey check
  // so two same-basename instances don't cross-populate the menu. Also scopes the
  // sdk-error dialogue row/toast: a background workspace's failure must not land here.
  _sdkFrameMatchesView = (msg) => {
    return sdkPlanMatchesView(msg, this.props.viewProject || this.props.projectName || '', this.props.viewInstance || null);
  };

  /* ------------------------------------------------------------------ *
   * Context compaction trigger (2026-11)
   * Decisions live in the frontend (it owns usage, busy/idle, and confirm-bar interaction); injection goes through the server's authoritative idle validation.
   * Trigger: usage is the only trusted source; show on the first fresh above-threshold reading; hysteresis/cooldown/circuit breaker;
   * evaluate only at real turn-end boundaries, never mid-stream; the confirm bar freezes anchor+viewKey.
   * ------------------------------------------------------------------ */

  // Whether the current view can arm compaction decisions (not a history attach, not a local log, a live session).
  _compactionArmed = () => {
    if (!this.props.cliMode) return false;
    if (this.props.isLocalLog) return false;
    if (this.props.attachedSid) return false;
    return true;
  };

  _compactionViewKey = () => `${this.props.viewProject || this.props.projectName || ''}|${this.props.viewInstance || ''}|${this.props.attachedSid || ''}`;

  // Reverse-scan props.requests for the freshest mainAgent request carrying a usage object.
  // Shared by _collectCompactionReading (turn-end checkpoint) and _evaluateForceCompact (900K
  // streaming check) so the two never drift. Returns { usage, ts } or null.
  _latestMainAgentUsage = () => {
    const reqs = this.props.requests;
    if (!Array.isArray(reqs)) return null;
    for (let i = reqs.length - 1; i >= 0; i--) {
      const r = reqs[i];
      if (isMainAgent(r) && r.response && r.response.body && r.response.body.usage) {
        return { usage: r.response.body.usage, ts: r.timestamp };
      }
    }
    return null;
  };

  // Collect one usage reading (single-source priority: SDK snapshot → PTY context_window → request fallback).
  // Returns normalizeUsageReading's result; no usable reading → { ok:false }.
  _collectCompactionReading = () => {
    // After /clear, contextBarLocked holds the lock: contextWindow is still the pre-clear high watermark (AppBase locks until the next
    // non-/clear message); do not read PTY context_window/request fallback then, avoiding false triggers from pre-clear readings.
    const locked = this.props.contextBarLocked === true;
    const sdkUsage = this.props.sdkMode && !this.props.attachedSid ? (this._compactionSdkUsage && this._compactionSdkUsage.usage) : null;
    const sdkTs = this._compactionSdkUsage ? this._compactionSdkUsage.ts : null;
    const contextWindow = locked ? null : (this.props.contextWindow || null);
    // Request fallback: freshest mainAgent request carrying usage (shared helper).
    const last = locked ? null : this._latestMainAgentUsage();
    const mainAgentUsage = last ? { ...last.usage, ts: last.ts } : null;
    return normalizeUsageReading({ sdkUsage, sdkTs, contextWindow, mainAgentUsage });
  };

  // 900K streaming forced compaction: start periodic evaluation on the turnActive rising edge, stop on the falling edge.
  // Mid-stream only context_window (SSE) updates along the way, so the reading goes through forceCompactTokens (ignores the stale SDK snapshot).
  _startForceCompactWatch = () => {
    this._stopForceCompactWatch();
    if (!this._compactionArmed()) return;
    this._forceCompactTimer = setInterval(() => {
      if (this._unmounted) { this._stopForceCompactWatch(); return; }
      this._evaluateForceCompact();
    }, FORCE_COMPACT_CHECK_INTERVAL_MS);
  };

  _stopForceCompactWatch = () => {
    if (this._forceCompactTimer) { clearInterval(this._forceCompactTimer); this._forceCompactTimer = null; }
  };

  // Each evaluation: take the latest context_window reading; ≥ 900K and not latched/cooling → force interrupt + inject the default script.
  _evaluateForceCompact = () => {
    if (!this._compactionArmed()) return;
    // Single slot: an injection already in flight (forced or normal) means no re-trigger.
    if (this._compaction.pendingInject) return;
    // Cooldown window: after one force, no second force within FORCE_COMPACT_COOLDOWN_MS (interrupt+compaction itself takes time).
    if (Date.now() - this._forceCompactLastFiredAt < FORCE_COMPACT_COOLDOWN_MS) return;
    // Take the latest reading visible mid-stream: context_window first, request fallback (ignore the /clear lock period).
    if (this.props.contextBarLocked === true) return;
    const contextWindow = this.props.contextWindow || null;
    const last = this._latestMainAgentUsage();
    const reading = forceCompactTokens({ contextWindow, mainAgentUsage: last ? last.usage : null });
    if (!reading) return;
    // Reading dropped below the threshold → the latch (if any) has served its purpose; clear it so a
    // later rise can trigger again. This MUST run before the threshold early-return, otherwise the
    // latch can never be cleared (the <900K branch that clears it would be unreachable) and 900K
    // becomes a one-shot safety net (review P0-1 / security P1-1).
    if (reading.tokens < FORCE_COMPACT_THRESHOLD_TOKENS) { this._forceCompactLatch = null; return; }
    // Post-compaction latch: once triggered, do not interrupt again while the reading has not genuinely dropped (still the stale
    // pre-compaction high reading); prevents "being repeatedly interrupted by the same old reading in the next round / during a long
    // compaction after compaction" (review P0). Only a reading below the threshold or a new reading with a clear drop clears it.
    if (isForceCompactLatched(this._forceCompactLatch, reading, FORCE_COMPACT_THRESHOLD_TOKENS)) return;
    // Trigger forced compaction: use the CURRENT saved script of the built-in default rule (the
    // user may have edited it — 900K uses whatever the default rule currently holds, never empty),
    // Note: 900K is the last-resort safety net against context overflow, so it is NOT gated on the
    // rule's `enabled` flag — disabling the rule only stops its threshold reminder, not this fallback.
    // falling back to the built-in script if somehow absent.
    const items = Array.isArray(this.state.compactionItems) ? this.state.compactionItems : [];
    const defaultRule = items.find((i) => i && i.builtinId === 'default');
    const script = (defaultRule && typeof defaultRule.script === 'string' && defaultRule.script.trim())
      ? defaultRule.script
      : DEFAULT_COMPACTION_ITEM.script;
    const sent = this._dispatchCompaction({
      index: -1,
      item: { script },
      source: 'force',
      force: true,
      anchor: this._terminalAnchor(),
    });
    // Only after a real send: arm cooldown + latch (recording the reading fingerprint at trigger time); an early guard return does not waste the cooldown.
    if (sent) {
      this._forceCompactLastFiredAt = Date.now();
      this._forceCompactLatch = { tokens: reading.tokens, key: reading.key };
    }
  };

  // Called at real turn-end boundaries (turnActive falling edge). Evaluate once with a fresh reading after settle; when the reading
  // is not yet available, or is the same one already evaluated in the previous round (stale), wait up to freshnessWaitMs for the
  // next new reading — the freshness fingerprint (lastCountedKey) prevents acting on an already-evaluated stale snapshot.
  _onCompactionTurnEnd = () => {
    if (!this._compactionArmed()) return;
    const viewKey = this._compactionViewKey();
    if (this._compaction.viewKey !== viewKey) {
      resetTriggerState(this._compaction, { viewKey });
      // viewKey changed → the latch/cooldown belong to the previous view; clear them too.
      this._forceCompactLatch = null;
      this._forceCompactLastFiredAt = 0;
    }
    // Turn advance: completedTurns+1 and per-turn release of due cooldowns/deferrals. Call unconditionally (reading-independent),
    // otherwise when readings are stale / a bar is showing, deferrals are never released per-turn (review P0-4).
    advanceTurn(this._compaction);
    this._clearCompactionCheckpoint();
    const startedAt = Date.now();
    const evaluate = () => {
      if (this._unmounted) return;
      // A new turn started mid-way (queue drain immediately starts one) → abandon this checkpoint.
      if (this.props.turnActive || this.props.isStreaming) return;
      // A live queued item is about to drain and start a turn — but a parked `restored`
      // (restart-survivor) bubble never auto-drains, so it must NOT suppress the checkpoint.
      if (this.state.queuedMessages && this.state.queuedMessages.some((m) => !m.restored)) return;
      if (!this._compactionArmed()) return;
      const reading = this._collectCompactionReading();
      // Reading unavailable, or the same one as last counted → wait for the next. The fingerprint (reading.key = source|tokens|max|ts)
      // holds for both SDK (has ts) and PTY/request fallback (no ts, relies on content fingerprint).
      const stale = !reading.ok
        || (reading.key != null && this._compaction.lastCountedKey != null && reading.key === this._compaction.lastCountedKey);
      if (stale) {
        if (Date.now() - startedAt < COMPACTION_DEFAULTS.freshnessWaitMs) {
          this._compactionCheckpointTimer = setTimeout(evaluate, COMPACTION_DEFAULTS.readingPollMs);
        }
        return;
      }
      this._runCompactionCheckpoint(reading);
    };
    this._compactionCheckpointTimer = setTimeout(evaluate, COMPACTION_DEFAULTS.readingPollMs);
  };

  // Evaluation once a fresh reading is ready: run the state machine; on a hit, branch by execution timing —
  // auto injects directly (no bubble); user/s30/m3 shows the bubble (waiting for a click or countdown).
  _runCompactionCheckpoint = (reading) => {
    const items = (this.state.compactionItems || []).filter(i => i && i.enabled !== false);
    if (!items.length) return;
    if (this._compaction.circuitOpen) return;
    if (this.state.compactionBar) return; // one is already showing
    const pick = applyCheckpoint(this._compaction, items, reading);
    // Record the reading fingerprint counted this time (for the next round's "same reading" check).
    if (reading.key != null) this._compaction.lastCountedKey = reading.key;
    if (!pick) return;
    if (pick.item.executionTiming === 'auto') {
      // auto: inject directly at the due time, no bubble. Reuse the unified send kernel (single-slot guard; if the slot is taken, skip this round).
      // Must carry an anchor (the user path takes bar._frozen; auto has no bar and must capture the current view's anchor on the spot).
      this._dispatchCompaction({ index: pick.index, item: pick.item, source: 'auto', reading, anchor: this._terminalAnchor() });
      return;
    }
    this._openCompactionBar(pick.index, pick.item, reading);
  };

  _fmtK = (tokens) => (tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}K` : `${Math.round(tokens)}`);

  _openCompactionBar = (index, item, reading) => {
    this._clearCompactionBarTimer();
    // Freeze the anchor + viewKey + reading at bar time; clicks send only the frozen values (preventing injection into the wrong session after a view switch).
    // The reading values (tokens/maxTokens) are also stored in _frozen, used as the deferred growth baseline when (x) closes (review P1).
    const anchor = this._terminalAnchor();
    const timing = item.executionTiming || 'user';
    const countdownMs = TIMING_COUNTDOWN_MS[timing] || 0;
    const bar = {
      index,
      title: item.builtinId != null ? (item.title || t('ui.contextCompaction.builtinDefaultTitle')) : (item.title || t('ui.contextCompaction.defaultTitle')),
      usedLabel: this._fmtK(reading.tokens),
      maxLabel: this._fmtK(reading.maxTokens),
      percentLabel: (Math.round(reading.percent * 10) / 10).toString(),
      status: 'idle',
      timing,                                   // user|s30|m3 (the bubble uses this to decide whether to show a countdown)
      countdownEndsAt: countdownMs ? Date.now() + countdownMs : null, // absolute countdown deadline (local tick inside the bubble)
      _frozen: { anchor, viewKey: this._compactionViewKey(), item, reading },
    };
    this.setState({ compactionBar: bar });
    // The bubble can only be closed manually: no automatic timeout is attached. user mode waits for the user to click (x) / "Ignore" / "Run compaction";
    // s30/m3 modes are driven by the in-bubble countdown to auto-execute at zero. Clicking blank space/switching messages/sending a message never closes it (explicit user requirement).
  };

  _closeCompactionBar = () => {
    this._clearCompactionBarTimer();
    if (this.state.compactionBar) this.setState({ compactionBar: null });
  };

  // Bubble countdown reached zero (s30/m3): equivalent to the user clicking "Run compaction", going through the unified confirm entry (with idle/WS guards).
  // While the countdown is invisible the bubble component should already have paused it; guard once more here — if the bar is already closed/injecting at expiry, stay silent.
  _onCompactionCountdownExpire = () => {
    if (this._unmounted) return;
    const bar = this.state.compactionBar;
    if (!bar || bar.status !== 'idle') return;
    this._confirmCompaction();
  };

  _clearCompactionCheckpoint = () => {
    if (this._compactionCheckpointTimer) { clearTimeout(this._compactionCheckpointTimer); this._compactionCheckpointTimer = null; }
  };
  _clearCompactionBarTimer = () => {
    if (this._compactionBarTimer) { clearTimeout(this._compactionBarTimer); this._compactionBarTimer = null; }
  };
  _clearCompactionAckTimer = () => {
    if (this._compactionAckTimer) { clearTimeout(this._compactionAckTimer); this._compactionAckTimer = null; }
  };

  // The user clicks "Run compaction": take the frozen values from the bubble and go through the unified send kernel (source:'user').
  _confirmCompaction = () => {
    const bar = this.state.compactionBar;
    if (!bar || bar.status !== 'idle' || this._compaction.pendingInject) return;
    const frozen = bar._frozen;
    if (!frozen || frozen.viewKey !== this._compactionViewKey()) { this._closeCompactionBar(); return; }
    this._dispatchCompaction({ index: bar.index, item: frozen.item, source: 'user', reading: frozen.reading, anchor: frozen.anchor, bar });
  };

  // Unified send kernel: all three sources (user / countdown / auto) go through here (single-slot guard + ack ownership).
  // source: 'user' user click | 'countdown' countdown expired | 'auto' automatic execution.
  // Returns true when the inject frame was actually put on the wire (callers use this to only
  // arm cooldown/latch AFTER a real send, not when an early guard returned without sending).
  _dispatchCompaction = ({ index, item, source, reading, anchor, bar, force }) => {
    if (this._compaction.pendingInject) return false; // single slot: abandon this attempt if in flight (warn for user, silent for auto/countdown)
    const isUser = source === 'user';
    const isForce = force === true || source === 'force';
    // 900K forced compaction: the only path allowed to inject mid-stream (interrupts the current session). Other sources never inject mid-stream.
    if (!isForce && (this.props.turnActive || this.props.isStreaming)) {
      if (isUser) { try { message.warning(t('ui.contextCompaction.bar.busy')); } catch {} }
      return false; // never inject mid-stream; auto silently gives up (reevaluate next round)
    }
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      if (isUser) { try { message.warning(t('ui.contextCompaction.bar.failed')); } catch {} }
      return false;
    }
    // Anchor fallback: user/countdown take bar._frozen, auto captures on the spot at the call site; if any new caller omits it,
    // fall back to the current view's anchor, avoiding a swallowed undefined dereference of anchor.project (review P0-1 defense).
    const a = anchor || this._terminalAnchor();
    if (!a || !a.project) return false; // never blind-send without a valid anchor
    const reqId = `cc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const text = buildCompactCommand(item.script);
    this._clearCompactionBarTimer();
    this._clearCompactionAckTimer();
    this._compaction.pendingInject = { reqId, index, source };
    if (bar) this.setState({ compactionBar: { ...bar, status: 'injecting' } });
    this._compactionAckTimer = setTimeout(() => {
      if (this._unmounted) return;
      // Ack timeout is treated as a failure (circuit-breaker counting).
      const open = markInjectFailed(this._compaction, index);
      this._closeCompactionBar();
      // A timed-out force inject must not stay latched either (review P0-1).
      this._forceCompactLatch = null;
      this._forceCompactLastFiredAt = 0;
      try { message.warning(t(open ? 'ui.contextCompaction.circuitOpen' : 'ui.contextCompaction.bar.failed')); } catch {}
    }, COMPACTION_DEFAULTS.ackTimeoutMs);
    try {
      ws.send(JSON.stringify({
        type: 'compact-inject',
        reqId,
        text,
        project: a.project,
        ...(isForce ? { force: true } : {}),
        ...(a.instanceKey ? { instanceKey: a.instanceKey } : {}),
        ...(a.sessionId ? { sessionId: a.sessionId } : {}),
      }));
      return true;
    } catch (e) {
      reportSwallowed('chatview.compaction.send', e);
      this._clearCompactionAckTimer();
      this._compaction.pendingInject = null;
      if (bar) this.setState({ compactionBar: { ...bar, status: 'idle' } });
      return false;
    }
  };

  // (x) close (user declined this time) / confirm bar timeout / interrupted by a new round: defer the reminder — released when the
  // next turn ends or context +50K/+5pt arrives first, then remind again. Not a permanent snooze: the user only declined "this time".
  _deferCompaction = (reason = 'x') => {
    const bar = this.state.compactionBar;
    if (bar) markDeferred(this._compaction, bar.index, this._deferBaselineReading(bar), reason);
    this._closeCompactionBar();
  };

  // When closing the bubble, take the deferred growth baseline reading: prefer the current new reading, otherwise fall back to the reading frozen at bar time.
  _deferBaselineReading = (bar) => {
    const fresh = this._collectCompactionReading();
    if (fresh && fresh.ok) return fresh;
    return (bar && bar._frozen && bar._frozen.reading) || null;
  };

  // Server ack compact-inject-done (sent only to this end): matches pendingInject's reqId.
  // Note: an early SDK routing failure may send an optimistic ok first and then a not-delivered — ok already cleared pending,
  // so not-delivered matches by "the most recently confirmed reqId", revoking the earlier success and reporting the failure.
  _onCompactionAck = (msg) => {
    if (!msg.reqId) return;
    const pending = this._compaction.pendingInject;
    const isLive = pending && msg.reqId === pending.reqId;
    // Late not-delivered: match the reqId of the most recent ok. Note a newer pendingInject may exist by now
    // (user/countdown/auto fired another one) — the late rollback revokes only "that ok'd one's" cooldown (lastAckedIndex),
    // never clears the current pending/ack timer, otherwise it would wrongly delete the new injection's ownership (review P2-3).
    if (!isLive && msg.reason === 'not-delivered' && msg.reqId === this._compaction.lastAckedReqId) {
      markInjectRolledBack(this._compaction, this._compaction.lastAckedIndex, { clearPending: false });
      try { message.warning(t('ui.contextCompaction.bar.failed')); } catch {}
      return;
    }
    if (!isLive) return;
    this._clearCompactionAckTimer();
    this._compaction.pendingInject = null;
    // Successful/duplicate from the auto source shows no toast (automatic execution needs no interruption; it already has the sdk-compact notice bar).
    const isAutoSource = pending && pending.source === 'auto';
    if (msg.ok) {
      // ok = this end's injection was accepted; duplicate = another end/in-flight already injected (this end did not send). Both close the bar + enter cooldown.
      // duplicate shows no "sent" toast (this end did not actually send; the hint would mislead).
      this._compaction.lastAckedReqId = msg.reqId;
      this._compaction.lastAckedIndex = pending ? pending.index : undefined;
      markInjected(this._compaction, pending ? pending.index : undefined);
      this._closeCompactionBar();
      if (!msg.duplicate && !isAutoSource) { try { message.success(t('ui.contextCompaction.bar.sent')); } catch {} }
      return;
    }
    if (msg.reason === 'busy') {
      // Retryable: not counted as a failure, no cooldown; the confirm bar is kept and shows again next round.
      markInjectBusy(this._compaction);
      this._closeCompactionBar();
      // Force injection that failed to land must NOT stay latched — otherwise one failed/busy attempt
      // permanently disables the 900K safety net (review P0-1 / security P1-1). Clear the latch + cooldown
      // so the next evaluation can retry.
      this._forceCompactLatch = null;
      this._forceCompactLastFiredAt = 0;
      if (!isAutoSource) { try { message.warning(t('ui.contextCompaction.bar.busy')); } catch {} }
      return;
    }
    if (msg.reason === 'not-delivered') {
      // Early routing failure (may arrive right after an optimistic ok): revoke the applied cooldown and explicitly report the failure.
      markInjectRolledBack(this._compaction, pending ? pending.index : undefined);
      this._closeCompactionBar();
      this._forceCompactLatch = null;
      this._forceCompactLastFiredAt = 0;
      try { message.warning(t('ui.contextCompaction.bar.failed')); } catch {}
      return;
    }
    const open = markInjectFailed(this._compaction, pending ? pending.index : undefined);
    this._closeCompactionBar();
    this._forceCompactLatch = null;
    this._forceCompactLastFiredAt = 0;
    try { message.warning(t(open ? 'ui.contextCompaction.circuitOpen' : 'ui.contextCompaction.bar.failed')); } catch {}
  };

  // Another end (another tab in the same scope) has injected successfully: close the bar + cooldown all items.
  _onCompactionInjectedElsewhere = (msg) => {
    const proj = this.props.viewProject || this.props.projectName || '';
    const inst = this.props.viewInstance || null;
    if (msg.project && proj && msg.project !== proj) return;
    // When this view is locked to a specific instance, a broadcast without an instance stamp does not close this view's bar (it may be
    // another instance of the same project); the same applies when the frame carries an instance stamp that does not match.
    if (inst && msg.instanceKey !== inst) return;
    this._clearCompactionAckTimer();
    this._compaction.pendingInject = null;
    // Another end already injected: this end also enters force cooldown + latch, preventing its own 2s evaluator from reading the stale pre-compaction reading and forcing again (multi-tab chaining).
    this._forceCompactLastFiredAt = Date.now();
    this._forceCompactLatch = { tokens: FORCE_COMPACT_THRESHOLD_TOKENS, key: null };
    markExternalCompaction(this._compaction, (this.state.compactionItems || []).filter(i => i && i.enabled !== false));
    this._closeCompactionBar();
  };

  // External compaction event (SDK compact_boundary / triggered by another end): close the bar + reset counters + cooldown.
  _onExternalCompaction = () => {
    this._clearCompactionAckTimer();
    this._compaction.pendingInject = null;
    // Same as above: enter force cooldown + latch.
    this._forceCompactLastFiredAt = Date.now();
    this._forceCompactLatch = { tokens: FORCE_COMPACT_THRESHOLD_TOKENS, key: null };
    markExternalCompaction(this._compaction, (this.state.compactionItems || []).filter(i => i && i.enabled !== false));
    this._closeCompactionBar();
  };

  // --- Active subAgent/teammate card (--sdk mode) ---
  // A class arrow field (stable reference across renders) so ActiveAgentsBar's
  // useEffect deps never see a new callback identity per render — a new identity
  // would re-fire the padding effect pointlessly.
  _handleActiveAgentsVisibility = (visible) => {
    if (visible !== this.state.activeAgentsBarVisible) this.setState({ activeAgentsBarVisible: visible });
  };

  // Memoized spawn tool_use map, keyed by the requests reference. buildAllItems
  // runs many times per second while streaming / local-log auto-filling, and
  // buildAgentToolUseMap re-scans every request's response (1500+ rows) — so the
  // map (and its lazily-built conv-suffix index, cached on the map object) is
  // rebuilt only when the transcript actually changes.
  _memoAgentToolUseMap(requests) {
    if (this._agentToolUseMapRequests !== requests || !this._agentToolUseMap) {
      this._agentToolUseMapRequests = requests;
      this._agentToolUseMap = buildAgentToolUseMap(requests);
    }
    return this._agentToolUseMap;
  }

  // Role-filter chip key for one sub-agent-chat row. Subagents group by their
  // glyph subtype (`sub:<avatarType>` — one chip per subtype, stable across a
  // subagent's whole run and immune to the free-text description label changing
  // mid-stream); teammates group by name. Shared by the chip collector and the
  // filter predicate so the two can never drift.
  _subAgentChipKey(props) {
    if (props && props.isTeammate) return `tm:${props.label || 'Teammate'}`;
    return `sub:${(props && props.avatarType) || 'sub'}`;
  }

  // An explicit user send starts a fresh turn: drop the pinned error rows (a retry's
  // own failure re-posts a row). Cleared here — NOT on sdk-session-state 'running' —
  // because the server's queue auto-drain announces running right after the error
  // frame, which would wipe the row before the user ever sees it.
  _clearSdkErrors = () => {
    if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
    if ((this.state.sdkErrors || []).length || this.state.sdkRetry) this.setState({ sdkErrors: [], sdkRetry: null });
  };

  // Manual [retry] of a retryable failed turn. Sends sdk-retry-turn to the server; a
  // rejected phase / 15s fallback restores the row's button if the server never answers.
  _handleSdkRetry = (row) => {
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      try { message.warning(t('ui.sendFailed')); } catch {}
      return;
    }
    this.setState(prev => ({
      sdkRetry: { phase: 'recovering', retryOf: row.turnId || null, turnId: null },
      sdkErrors: (prev.sdkErrors || []).map(e => (e === row || (row.turnId && e.turnId === row.turnId)) ? { ...e, recovering: true } : e),
    }));
    try { ws.send(JSON.stringify({ type: 'sdk-retry-turn', project: this.props.viewProject || this.props.projectName || undefined, instanceKey: this.props.viewInstance || undefined, turnId: row.turnId || null })); }
    catch (err) {
      // Roll back ONLY the clicked row (a broadcast 'recovering' on a sibling row must
      // not be un-locked by this send failure).
      try { message.warning(t('ui.sendFailed')); } catch {}
      this.setState(prev => ({ sdkRetry: null, sdkErrors: (prev.sdkErrors || []).map(e => (row.turnId && e.turnId === row.turnId) ? { ...e, recovering: false } : e) }));
      return;
    }
    this._armSdkRetryReset();
  };

  _armSdkRetryReset = () => {
    if (this._sdkRetryResetTimer) clearTimeout(this._sdkRetryResetTimer);
    this._sdkRetryResetTimer = setTimeout(() => {
      this._sdkRetryResetTimer = null;
      if (this._unmounted) return;
      this.setState(prev => ({
        sdkRetry: null,
        sdkErrors: (prev.sdkErrors || []).map(e => e.recovering ? { ...e, recovering: false } : e),
      }));
    }, 15000);
  };

  // Persistent sdk-error rows pinned at the dialogue tail (all three messageList
  // branches render them). One live region for the stack; rows are plain divs.
  // P2-5 a11y: a visually-hidden live region carries a one-line announcement of the
  // Dismiss a compact notice by ts (manual × close). The notice stays in the array but is
  // filtered out at render; a later compaction gets a fresh ts and re-surfaces.
  _dismissSdkCompactNotice = (ts) => {
    this.setState(prev => ({
      dismissedSdkCompactTs: [...(prev.dismissedSdkCompactTs || []), ts],
    }));
  };

  // LATEST error (always mounted, so the first error is reliably announced; the visible
  // stack itself is not a live region, so recurrences never re-read 3 stack traces).
  _renderSdkErrorAnnouncer = () => {
    const rows = this.state.sdkErrors || [];
    if (!this.props.sdkMode) return null;
    const latest = rows.length ? rows[rows.length - 1] : null;
    return (
      <div className={styles.srOnly} role="status">
        {latest ? t('ui.sdkError', { detail: latest.message }) : ''}
      </div>
    );
  };

  _renderSdkErrors = (emptyState = false) => {
    const rows = this.state.sdkErrors || [];
    const retry = this.state.sdkRetry;
    if (rows.length === 0 && !retry) return null;
    // Retry progress line (the CLI's own 502 retry): "API 请求失败(502)，正在重试 1/N".
    // Uses the network-error variant when there is no HTTP status. The recovering line
    // shows while a manual [retry] turn is resuming the interrupted reply.
    const retryRow = retry ? (
      <div key="sdk-retry" className={styles.sdkRetryRow} role="status">
        {retry.phase === 'recovering'
          ? t('ui.sdkRetry.recovering')
          : (retry.errorStatus != null
            ? t('ui.sdkRetry.retrying', { status: retry.errorStatus, attempt: retry.attempt, max: retry.maxRetries })
            : t('ui.sdkRetry.retryingNetwork', { attempt: retry.attempt, max: retry.maxRetries }))}
      </div>
    ) : null;
    return (
      <div className={emptyState ? `${styles.sdkErrorStack} ${styles.sdkErrorStackEmpty}` : styles.sdkErrorStack}>
        {retryRow}
        {rows.map((row) => {
          const { message: detail, ts, count, turnId, retryable, code, recovering } = row;
          // A row whose retry is in progress is hidden ENTIRELY (error text, [retry]
          // button, timestamp) — only the top recovering/retrying progress line shows.
          // Showing the error beside a "recovering" tag reads as two parallel states.
          // The row reappears only when the retry settles to a failure (recovering reset
          // to false) or is cleared on success.
          if (recovering) return null;
          // A localized code label replaces the raw detail in the visible text, but the
          // raw detail is preserved on title/aria-label for diagnosis.
          const codeKey = code ? `ui.sdkErrorCode.${code}` : null;
          const codeLabel = codeKey && t(codeKey) !== codeKey ? t(codeKey) : null;
          const label = codeLabel || t('ui.sdkError', { detail });
          const showRetry = retryable && turnId;
          return (
            <div key={detail} className={styles.sdkErrorRow} title={detail} aria-label={detail}>
              {label}
              {count > 1 ? <span className={styles.sdkErrorCount}>×{count}</span> : null}
              {showRetry ? (
                <button type="button" className={styles.sdkRetryBtn} onClick={() => this._handleSdkRetry(row)}>
                  {t('ui.sdkRetry.retry')}
                </button>
              ) : null}
              <span className={styles.sdkErrorTs}>{formatHms(new Date(ts))}</span>
            </div>
          );
        })}
      </div>
    );
  };

  _closeSlashMenu = () => {
    if (this.state.slashMenu.open) this.setState({ slashMenu: { ...CLOSED_SLASH_MENU } });
  };

  _resetSlashMenuSurface = () => {
    this._slashSkillsSeq++; // invalidate any in-flight /api/skills pull
    // Clear the in-flight gate too — the stale request's .finally won't (seq no longer
    // matches), so without this the latch stays true and the menu never reloads.
    this._slashSkillsLoading = false;
    this._slashSkillsFailedAt = 0;
    this.setState({
      slashMenu: { ...CLOSED_SLASH_MENU },
      sdkSkillCommands: [],
      sdkSkillsReady: false,
      slashMenuFsSkills: null,
    });
  };

  _buildSlashMenuModel = () => buildSlashMenuModel({
    sdkReady: !!(this.props.sdkMode && this.state.sdkSkillsReady),
    sdkCommands: this.state.sdkSkillCommands,
    fsSkills: Array.isArray(this.state.slashMenuFsSkills) ? this.state.slashMenuFsSkills : null,
    query: this.state.slashMenu.query,
  });

  // Lazy /api/skills pull — the fallback + grouping source for the `/` menu. Runs even in
  // SDK mode (its `source` field classifies SDK skill names into personal/builtin). Loads
  // once per workspace; seq-guarded so a workspace switch can't land a stale result.
  // Failure is retryable: `slashMenuFsSkills=false` + a timestamp, so a later menu open
  // re-arms the pull after a short cooldown instead of pinning "no skills" for the view's life.
  _ensureSlashSkillsLoaded = () => {
    if (this.props.isLocalLog) return;
    if (this._slashSkillsLoading || this.state.slashMenuFsSkills !== null) return;
    // Retry window after a failed pull.
    if (this._slashSkillsFailedAt && Date.now() - this._slashSkillsFailedAt < 5000) return;
    const seq = ++this._slashSkillsSeq;
    this._slashSkillsLoading = true;
    fetch(apiUrl(withViewParams('/api/skills', {
      project: this.props.viewProject || this.props.projectName,
      instance: this.props.viewInstance || undefined,
    })))
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`http:${r.status}`))))
      .then(data => {
        if (seq !== this._slashSkillsSeq) return;
        const skills = data && Array.isArray(data.skills) ? data.skills : [];
        this._slashSkillsFailedAt = 0;
        this.setState({ slashMenuFsSkills: skills });
      })
      .catch((err) => {
        if (seq !== this._slashSkillsSeq) return;
        reportSwallowed('chat.slash-skills-fetch', err);
        this._slashSkillsFailedAt = Date.now();
        this.setState({ slashMenuFsSkills: false });
      })
      .finally(() => {
        if (seq === this._slashSkillsSeq) this._slashSkillsLoading = false;
      });
  };

  // 打开菜单时若上次失败且已过冷却，允许重试（清回 null 重新拉）。
  _retrySlashSkillsIfFailed = () => {
    if (this.state.slashMenuFsSkills === false
      && (!this._slashSkillsFailedAt || Date.now() - this._slashSkillsFailedAt >= 5000)) {
      this.setState({ slashMenuFsSkills: null }, () => this._ensureSlashSkillsLoaded());
    }
  };

  _sendUserMessageImmediate = (text, textareaToReset, skipUiState, clearQuotes = true) => {
    if (!text) return;
    this._closeSlashMenu();
    const ws = this._inputWs;
    // WS not open: warn and KEEP the draft — never silently drop the user's message.
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      try { message.warning(t('ui.sendFailed')); } catch {}
      return;
    }
    const isClear = /^\s*\/clear\s*$/.test(text);
    // /clear 自身不解锁血条 lock（lock 是清空确认后由 AppBase.handleClearContextOptimistic 设置）；
    // 其他正常用户消息（包括 slash 命令）都视为「新请求」并解锁血条。
    if (!isClear) this.props.onUserMessageSent?.();
    if (this.props.sdkMode) {
      this._clearSdkErrors();
      ws.send(JSON.stringify({ type: 'sdk-user-message', text, project: this.props.viewProject || this.props.projectName, instanceKey: this.props.viewInstance || null }));
    } else {
      // Anchor the send to the viewed PROJECT's live PTY (terminal/chat
      // consistency): the server routes by {project, sessionId} instead of the
      // global activePtyKey. When a historical session is attached (a pure
      // view), sessionId is null and the send goes to that project's live PTY —
      // NOT into the attached historical conversation (which has no live turn).
      const anchor = this._terminalAnchor();
      if (text.includes('\n')) {
        // Multi-line content (a quote prefix always introduces newlines): a raw `input`
        // frame would let the Ink TUI read each `\n` as a submit. Reuse the bracketed-paste
        // path (already used for preset/terminal sends), which makes the TUI treat the whole
        // block as a literal paste and submits atomically; the paste boundary sequences are
        // stripped to prevent paste-injection.
        ws.send(JSON.stringify({
          type: 'input-sequential',
          chunks: buildBracketPasteSubmitChunks(text),
          settleMs: BRACKET_PASTE_SUBMIT_SETTLE_MS,
          project: anchor.project,
          sessionId: anchor.sessionId,
          ...(anchor.instanceKey ? { instanceKey: anchor.instanceKey } : {}),
        }));
      } else {
        ws.send(JSON.stringify({ type: 'input', data: text, project: anchor.project, sessionId: anchor.sessionId, ...(anchor.instanceKey ? { instanceKey: anchor.instanceKey } : {}) }));
        setTimeout(() => {
          if (this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
            this._inputWs.send(JSON.stringify({ type: 'input', data: '\r', project: anchor.project, sessionId: anchor.sessionId, ...(anchor.instanceKey ? { instanceKey: anchor.instanceKey } : {}) }));
          }
        }, 50);
      }
    }
    if (textareaToReset) {
      textareaToReset.value = '';
      // 发送后 textarea 仍保持聚焦（现有行为）：聚焦态回落到两行，非聚焦态收回一行
      resizeChatTextarea(textareaToReset, { focused: document.activeElement === textareaToReset });
    }
    if (!skipUiState) {
      this._clearPendingImages();
      // Quote prefix was only embedded for non-slash text; on a slash send keep the chips.
      if (clearQuotes) this._clearPendingQuotes();
      this.setState({ inputEmpty: true, pendingInput: text, inputSuggestion: null }, () => this.scrollToBottom());
    }
  };

  // 委托 → AskFlowController
  handleAskQuestionSubmit = (answers, askId, questions) => this._askFlow.handleAskQuestionSubmit(answers, askId, questions);

  // 清除乐观停止标志 + 兜底定时器。收口 4 处重复（流式下降沿/上升沿、会话切换、发起新一轮）；
  // 各调用点自带触发条件，这里只统一做 timer + state 清理。
  _clearStopOptimistic = () => {
    clearTimeout(this._stopOptimisticTimer);
    this.setState({ stopOptimistic: false });
  };

  handleInputStop = () => {
    // Stop 取消「等上传完成的缓发」必须在 ws 早返之前——否则 ws 不 OPEN 时点停止,缓发不会被撤销。
    // 上传本身(HTTP)继续 resolve 进 pendingImages,无害,用户可稍后再发。
    this._clearDeferSend();
    if (!this._inputWs || this._inputWs.readyState !== WebSocket.OPEN) return;
    // Stop should halt everything in flight: clear the typed-interrupt armed pending-flush
    // queue (including its 500ms fallback timers). Otherwise a later ask-hook-cancelled ack
    // (local handleAskCancel or a server broadcast) would takePendingFlush + send it — i.e.
    // "stop" would auto-send a message. (The server-side busy queue is NOT cleared on Stop —
    // it stays parked per product decision; PTY mode sends queue-suppress below instead.)
    if (this._pendingFlushQueue && this._pendingFlushQueue.length) {
      for (const entry of this._pendingFlushQueue) clearTimeout(entry.tid);
      this._pendingFlushQueue.length = 0;
    }
    // 按模式分流中断（与 _sendUserMessageImmediate 的 sdkMode 分流同源）：
    // SDK 模式模型不在 PTY 里，ESC 无效 → 发 sdk-interrupt 让服务端 close 当前 query（保留会话）；
    // CLI/PTY 模式 → ESC 打断 Claude TUI 当前生成。
    if (this.props.sdkMode) {
      this._clearSlowUpstreamToast();
      this._inputWs.send(JSON.stringify({ type: 'sdk-interrupt', project: this.props.viewProject || this.props.projectName, instanceKey: this.props.viewInstance || null }));
    } else {
      // CLI/PTY 模式：ESC 打断 Claude TUI 当前生成。
      // 关键修复：点击 HTML 停止按钮会让隐藏的 xterm 失焦，向 claude 上报 focus-out (\x1b[O)，
      // 之后 claude(Ink) 会忽略 ESC（仅在「聚焦」时把 ESC 当中断）。所以先补一个 focus-in (\x1b[I)
      // 让 claude 认为终端已聚焦，再发 ESC —— 等价于在聚焦的终端里按 Esc（终端里按 Esc 本就有效）。
      this._sendTerminalFrame({ type: 'input', data: '\x1b[I' });
      setTimeout(() => {
        this._sendTerminalFrame({ type: 'input', data: '\x1b' });
      }, STOP_FOCUS_IN_ESC_DELAY_MS);
      // Stop keeps the busy queue parked (product decision): suppress the automatic
      // turn-end drain so the ESC'd turn doesn't immediately fire the queued bubbles.
      // Per-workspace (2026-10): carry the view's project/instance so the server
      // clears exactly this scope's turn flag (absent ⇒ bound). Plan C (2026-12):
      // also carry the live turn's sessionId so the server tag-scan clears the
      // instance-keyed START bucket that a project-level view scope would miss.
      if (this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
        this._inputWs.send(JSON.stringify({
          type: 'queue-suppress',
          project: this.props.viewProject || this.props.projectName || null,
          instanceKey: this.props.viewInstance || null,
          sessionId: this.props.turnSessionId || null,
        }));
      }
    }
    // 乐观即时切非运行态：中断已即时发出，按钮无需等 AppBase 的 SSE+2s 才翻 false。
    this.setState({ stopOptimistic: true });
    clearTimeout(this._stopOptimisticTimer);
    // 兜底清除（见 STOP_OPTIMISTIC_FALLBACK_MS 注释）。正常路径由 isStreaming 下降沿/上升沿先清除。
    this._stopOptimisticTimer = setTimeout(() => this.setState({ stopOptimistic: false }), STOP_OPTIMISTIC_FALLBACK_MS);
  };

  handleInputSend = () => {
    const textarea = this._inputRef.current;
    if (!textarea) return;
    // 图片上传仍在途 → 不丢图:进入缓发态,等 uploadingItems 清零后由 componentDidUpdate 自动重跑本方法。
    // _deferSend 自身幂等(已 deferred 不重复武装),故第二次 Enter 也走这里 return,不会落到立即发送丢图。
    if (shouldDeferSend({ uploadingCount: this.state.uploadingItems.length })) {
      this._deferSend();
      return;
    }
    const userText = textarea.value.trim();
    // 拼接 pendingImages 路径（发送时才注入，支持用户删除后不发）。slash 命令必须保持在
    // 消息开头，图片路径排在其后；普通文本维持图片在前的旧行为。
    const imagePaths = this.state.pendingImages.map(img => `"${img.path.replace(/"/g, '')}"`).join(' ');
    // Quote prefix goes before everything for ordinary text, but NEVER before a slash command:
    // prefixing would break CLI/SDK command recognition (incl. /clear). Slash → keep chips, skip prefix.
    const isSlash = isSlashCommandText(userText);
    const quotePrefix = isSlash ? '' : buildQuotePrefix(this.state.pendingQuotes);
    const text = quotePrefix + composeOutgoingText(userText, imagePaths);
    if (!text) return;
    this._closeSlashMenu();

    // 发起新一轮：清除可能仍挂着的乐观停止标志，确保新 run 的按钮正确显示为停止态。
    if (this.state.stopOptimistic) this._clearStopOptimistic();

    // 打字打断（typed-interrupt）：检测到当前有 pending AskUserQuestion 时，先发 ask-cancel
    // + 等 server ack（ask-hook-cancelled，SDK + Hook 双路统一）后再发 user message。
    // 等价 terminal Claude Code 的 screens/REPL.tsx:2137-2141 + handlePromptSubmit 的 abort+enqueue。
    // ack 协议防 race：cancel 必须在 user message 之前到 server，否则模型可能把 user message
    // 当 follow-up answer 处理。500ms 超时兜底（best effort，不卡死用户）。
    if (this.state.pendingAsk?.id && this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
      const askId = this.state.pendingAsk.id;
      // 先把 textarea 清空 + 收 pending images（与正常路径一致的视觉反馈）
      textarea.value = '';
      resizeChatTextarea(textarea, { focused: document.activeElement === textarea });
      this._clearPendingImages();
      // Slash send never embeds the quote prefix, so keep the chips for the next message
      // instead of silently discarding the user's selection.
      if (!isSlash) this._clearPendingQuotes();
      this.setState({ inputEmpty: true, pendingInput: userText || imagePaths, inputSuggestion: null }, () => this.scrollToBottom());
      this.handleAskCancel(askId, 'Interrupted by user');
      // 数组队列代替 Map[askId] 索引：连续两次 typed-interrupt < 500ms 时（handleAskCancel 内
      // setState 还没 commit，第二次 handleInputSend 仍读到旧 askId），避免 Map.set(askId, ...)
      // 把第一条 prompt 静默覆盖。每个 entry 自带 tid 用于精确 clear / 配对 ack。
      if (!this._pendingFlushQueue) this._pendingFlushQueue = [];
      const tid = setTimeout(() => {
        if (this._unmounted) return;
        // 500ms 兜底：按 tid 找到自己 entry，flush 后移除（不用 askId 因可能已重复）
        const idx = this._pendingFlushQueue.findIndex(e => e.tid === tid);
        if (idx >= 0) {
          const entry = this._pendingFlushQueue.splice(idx, 1)[0];
          this._sendUserMessageImmediate(entry.text, null, true);
        }
      }, 500);
      this._pendingFlushQueue.push({ askId, text, tid });
      return;
    }

    // Busy → enqueue instead of sending immediately (Codex/Claude-Code queue parity):
    // the server holds the message and broadcasts `queue-state`, rendered as floating
    // bubbles above the composer with per-item "send now" / remove actions.
    // No `pendingInput` here: the bubble IS the visual (setting both would double-render).
    // `onUserMessageSent` still fires for non-/clear text so a queued follow-up unlocks
    // the context bar the same way an immediate send would.
    const uiStreamingNow = this.props.isStreaming && !this.state.stopOptimistic;
    if (uiStreamingNow) {
      const ws = this._inputWs;
      // keep the draft (WS-closed precedent) — but tell the user instead of dropping silently
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        try { message.warning(t('ui.sendFailed')); } catch {}
        return;
      }
      if (!/^\s*\/clear\s*$/.test(text)) this.props.onUserMessageSent?.();
      textarea.value = '';
      resizeChatTextarea(textarea, { focused: document.activeElement === textarea });
      this._clearPendingImages();
      if (!isSlash) this._clearPendingQuotes();
      this.setState({ inputEmpty: true, inputSuggestion: null });
      if (this.props.sdkMode) {
        // sdk-manager self-queues when busy and broadcasts queue-state.
        this._clearSdkErrors();
        ws.send(JSON.stringify({ type: 'sdk-user-message', text, project: this.props.viewProject || this.props.projectName, instanceKey: this.props.viewInstance || null }));
      } else {
        const anchor = this._terminalAnchor();
        ws.send(JSON.stringify({ type: 'queue-message', text, project: anchor.project, sessionId: anchor.sessionId, ...(anchor.instanceKey ? { instanceKey: anchor.instanceKey } : {}) }));
      }
      return;
    }

    this._sendUserMessageImmediate(text, textarea, false, !isSlash);
  };

  handleInputKeyDown = (e) => {
    // `/` skill menu takes precedence while open AND actually visible (same condition the
    // render uses) — an open-but-hidden menu (terminal shown / local-log) must not intercept.
    const slashMenuLive = this.state.slashMenu.open && !this.props.terminalVisible && !this.props.isLocalLog;
    if (slashMenuLive && !e.isComposing && e.keyCode !== 229) {
      const model = this._buildSlashMenuModel();
      const count = model.flatItems.length;
      const plain = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if (e.key === 'Escape') {
        e.preventDefault();
        this._closeSlashMenu();
        return;
      }
      if (count > 0 && plain && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const cur = Math.min(this.state.slashMenu.activeIndex, count - 1);
        const next = e.key === 'ArrowDown' ? Math.min(count - 1, cur + 1) : Math.max(0, cur - 1);
        this.setState(prev => ({ slashMenu: { ...prev.slashMenu, activeIndex: next } }));
        return;
      }
      if (count > 0 && plain && e.key === 'Tab') {
        e.preventDefault();
        this.handleSlashMenuSelect(this.state.slashMenu.activeIndex);
        return;
      }
      if (count > 0 && plain && e.key === 'Enter') {
        e.preventDefault();
        this.handleSlashMenuSelect(this.state.slashMenu.activeIndex);
        return;
      }
      // count === 0: fall through so Enter still sends the typed `/xyz` text.
    }
    if (e.key === 'Escape' && this.state.planAutoApproveCountdown != null
        && this.state.pendingPlanApproval && this._sdkFrameMatchesView(this.state.pendingPlanApproval)) {
      e.preventDefault();
      this.cancelPlanAutoApprove();
      return;
    }
    if (e.key === 'Tab' && this.state.inputSuggestion) {
      e.preventDefault();
      const textarea = this._inputRef.current;
      if (textarea) {
        textarea.value = this.state.inputSuggestion;
        resizeChatTextarea(textarea, { focused: document.activeElement === textarea });
      }
      this.setState({ inputSuggestion: null, inputEmpty: false });
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      this.handleInputSend();
    }
  };

  // Insert the picked skill as `/name ` (never auto-send) so the user can add args.
  handleSlashMenuSelect = (index) => {
    const model = this._buildSlashMenuModel();
    const item = model.flatItems[index];
    if (!item) { this._closeSlashMenu(); return; }
    const ta = this._inputRef.current;
    if (!ta) { this._closeSlashMenu(); return; }
    const nextValue = `/${item.name} `;
    ta.value = nextValue;
    resizeChatTextarea(ta, { focused: true });
    this.setState({ inputEmpty: false, inputSuggestion: null, slashMenu: { ...CLOSED_SLASH_MENU } }, () => {
      ta.focus();
      try { ta.setSelectionRange(nextValue.length, nextValue.length); } catch { /* caret best-effort */ }
    });
  };

  handleSlashMenuHover = (index) => {
    if (index === this.state.slashMenu.activeIndex) return;
    this.setState(prev => ({ slashMenu: { ...prev.slashMenu, activeIndex: index } }));
  };

  handleInputChange = (e) => {
    const textarea = e.target;
    resizeChatTextarea(textarea, { focused: document.activeElement === textarea });
    const empty = !textarea.value.trim();
    // IME composition mid-gesture: don't recompute the menu (avoids flicker); close it.
    const composing = !!(e.nativeEvent && e.nativeEvent.isComposing);
    const ctx = (!this.props.isLocalLog && !composing)
      ? getSlashMenuContext(textarea.value, textarea.selectionStart)
      : null;
    if (ctx) this._retrySlashSkillsIfFailed();
    if (ctx) this._ensureSlashSkillsLoaded();
    this.setState(prev => ({
      inputEmpty: empty,
      inputSuggestion: (prev.inputSuggestion && !empty) ? null : prev.inputSuggestion,
      slashMenu: ctx
        ? { open: true, query: ctx.query, activeIndex: ctx.query === prev.slashMenu.query ? prev.slashMenu.activeIndex : 0 }
        : { ...CLOSED_SLASH_MENU },
    }));
  };

  handleSuggestionToTerminal = () => {
    const text = this.state.inputSuggestion;
    if (!text) return;
    if (!this._sendTerminalFrame({ type: 'input', data: text })) return;
    setTimeout(() => {
      this._sendTerminalFrame({ type: 'input', data: '\r' });
    }, 50);
    this.setState({ inputSuggestion: null, pendingInput: text }, () => this.scrollToBottom());
  };

  handleUploadPath = (path) => {
    // 不插入 textarea，不立即注入 PTY — 仅添加到预览条，发送时再拼接路径
    this._addPendingImage(path, 'chat');
    if (this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
      this._inputWs.send(JSON.stringify({ type: 'image-upload-notify', path, source: 'chat' }));
    }
  };

  handleSplitMouseDown = (e) => this._splitDrag.onTerminalHandleDown(e);

  handleSidebarMouseDown = (e) => this._splitDrag.onSidebarHandleDown(e);

  // 文件详情 scroll 快照：FileContentView 内部 onScroll throttle 后调用；写 instance ref 不触发 re-render。
  // path 守卫：throttle 100ms 内用户切文件 / unmount cleanup flush 时旧实例可能发来旧 path 的 snap，
  // 这里单点拦下，独立于 React 生命周期时序（cdU vs effect cleanup 顺序），消除"跨文件污染"整类风险。
  handleUpdateFileScroll = (snap) => {
    if (snap && snap.path !== this.state.currentFile) return;
    this._fileScrollSnapshot = snap || null;
  };

  // FileContentView 消费一次后清空，避免下次 mount 又恢复。
  handleConsumeFileScroll = () => {
    this._fileScrollSnapshot = null;
  };

  // 给 FileContentView 拿快照的稳定闭包，避免每次 render 创建新引用。
  getFileScrollSnapshot = () => this._fileScrollSnapshot;

  // Track whether the open file has unsaved edits, so the Search/replace panel can skip it.
  // Path-guarded like handleUpdateFileScroll: a stale unmount of an old file must not clobber a
  // newer file's flag. Stored on an instance ref (no re-render).
  handleFileDirtyChange = (isDirty, path) => {
    if (isDirty) this._openFileDirty = normalizeProjectPath(path);
    else if (this._openFileDirty === normalizeProjectPath(path)) this._openFileDirty = null;
  };
  getOpenFileDirtyPath = () => this._openFileDirty || null;

  handleToggleExpandPath = (path) => {
    // capture viewProject 到闭包：用户毫秒内切 viewed/workspace 时，callback 触发的写盘
    // 应该落到"toggle 发生时"那个 viewed 项目的 key，不要被切换后的 props 牵走
    //（multi-project 2026-10：viewProject = viewedProject || projectName）。
    const viewProject = this.props.viewProject || this.props.projectName;
    this.setState(state => {
      const newSet = new Set(state.fileExplorerExpandedPaths);
      if (newSet.has(path)) {
        newSet.delete(path);
      } else {
        newSet.add(path);
      }
      return { fileExplorerExpandedPaths: newSet };
    }, () => {
      saveExpandedPaths(viewProject, this.state.fileExplorerExpandedPaths);
    });
  };

  // 对话 markdown 内的点击委托（挂在 messageListWrap）：
  //  1) 图片 → 灯箱；2) a[data-md-file]（本地文件链接，渲染层打标）→ 内嵌文件查看器；
  //  3) code[data-md-file-verified]（反引号路径,经 /api/files-exists 验证存在）→ 同上。
  // 外链在渲染层已带 target=_blank，无需 JS 拦截，浏览器原生处理。
  // 顺序约束：img 分支必须在前 —— [![alt](img)](file.md) 图片套链接保持开灯箱;
  // code 分支必须在 a[data-md-file] 之后 —— 链接内的 codespan 保持链接语义。
  handleChatMdClick = (e) => {
    const img = e.target.closest('.chat-md img');
    if (img && img.src) {
      e.preventDefault();
      this.setState({ mdLightboxSrc: img.src });
      return;
    }
    const fileLink = e.target.closest('.chat-md a[data-md-file]');
    // 仅拦截裸左键；中键/修饰键放行默认行为（对仍有 href 的相对路径链接是导航,
    // 对 file:// 链接 href 已被 DOMPurify 剥掉、无任何行为）
    if (fileLink && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      this.handleOpenToolFilePath(fileLink.getAttribute('data-md-file'));
      return;
    }
    // 验证过的 codespan 没有 href,所有点击都得在这里拦;同样只响应裸左键。
    // 守卫: codespan 嵌在任意 <a> 里(外链/锚点/文件链接)都让位给链接语义,
    // 否则 [见 `x.md`](https://a.com) 会开文件查看器而不是跳外链。
    const verifiedCode = e.target.closest('.chat-md code[data-md-file-verified]');
    if (verifiedCode && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey
        && !verifiedCode.closest('.chat-md a')) {
      e.preventDefault();
      const line = parseInt(verifiedCode.getAttribute('data-md-file-line'), 10) || null;
      this.handleOpenToolFilePath(verifiedCode.getAttribute('data-md-path-candidate'), line);
    }
  };

  // 键盘可达性: 升级后的 codespan 带 tabindex=0,Enter/Space 等价于点击
  // (Space 默认滚动页面,必须 preventDefault); 嵌在链接里的 codespan 同样让位。
  handleChatMdKeydown = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.repeat) return; // 长按 repeat 会反复打开同一文件
    const verifiedCode = e.target.closest('.chat-md code[data-md-file-verified]');
    if (verifiedCode && !verifiedCode.closest('.chat-md a')) {
      e.preventDefault();
      const line = parseInt(verifiedCode.getAttribute('data-md-file-line'), 10) || null;
      this.handleOpenToolFilePath(verifiedCode.getAttribute('data-md-path-candidate'), line);
    }
  };

  // Intercept copy events whose selection sits entirely inside one assistant bubble's
  // .chat-md markdown body, and write both markdown source (text/plain) and the original
  // rendered HTML (text/html) to the clipboard. Selections outside .chat-md (user bubbles,
  // diff cards, cross-bubble selections) fall through to the native copy behavior.
  handleMessageListCopy = (e) => {
    const sel = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!selectionInSingleAssistantMarkdown(sel)) return;
    const cd = e.clipboardData;
    if (!cd) return;
    let markdown, html;
    try {
      const div = document.createElement('div');
      div.appendChild(sel.getRangeAt(0).cloneContents());
      html = div.innerHTML;
      markdown = htmlToMarkdown(html);
    } catch (err) {
      reportSwallowed('chat.copy-markdown', err);
      return;
    }
    if (!markdown.trim()) return;
    e.preventDefault();
    cd.setData('text/plain', markdown);
    try { cd.setData('text/html', html); } catch { /* some browsers restrict text/html */ }
  };

  // ── markdown codespan 路径探测(渲染期打标 data-md-path-candidate → 异步验证) ──
  // 渲染管线是纯同步+按原文缓存的,存在性检查不能进去;这里挂载后扫描 DOM,
  // 批量 POST /api/files-exists,存在则补 data-md-file-verified(点击/CSS 的锚点)。
  // 观察 childList+subtree: dangerouslySetInnerHTML 替换是 childList 突变,
  // 我们自己的 setAttribute 是属性突变不被观察 → 无反馈环。

  _attachMdCodeProbe = () => {
    if (typeof MutationObserver === 'undefined') return;
    const wrap = this._mdProbeWrapRef.current;
    if (!wrap) {
      // 无数据/加载分支没有 ref —— 观察器必须断开,否则会一直扫描已 detach 的旧树
      if (this._mdProbeObserver) { this._mdProbeObserver.disconnect(); this._mdProbeObserver = null; }
      this._mdProbeObservedEl = null;
      return;
    }
    if (wrap === this._mdProbeObservedEl) return;
    if (this._mdProbeObserver) this._mdProbeObserver.disconnect();
    this._mdProbeObserver = new MutationObserver(() => this._scheduleMdCodeVerify());
    this._mdProbeObserver.observe(wrap, { childList: true, subtree: true });
    this._mdProbeObservedEl = wrap;
    // 初始扫描: observer 只对后续 mutation 触发,挂载前的历史消息要补一次
    this._scheduleMdCodeVerify();
  };

  _scheduleMdCodeVerify = () => {
    if (this._mdProbeRaf) return; // 本帧已排过,合并
    this._mdProbeRaf = requestAnimationFrame(() => {
      this._mdProbeRaf = 0;
      this._verifyMdCodePaths();
    });
  };

  _verifyMdCodePaths = async () => {
    const wrap = this._mdProbeObservedEl;
    if (!wrap || this._unmounted) return;
    // Multi-project (2026-10)：路径存在性判定按 viewed 项目 key 缓存与校验
    //（viewProject = viewedProject || projectName），否则绑定项目的判定会被复用到并行视图。
    const projectKey = this.props.viewProject || this.props.projectName || '';
    const selector = 'code[data-md-path-candidate]:not([data-md-file-verified])';
    const els = wrap.querySelectorAll(selector);
    if (els.length === 0) return;
    const candidates = [];
    for (const el of els) {
      const p = el.getAttribute(MD_PATH_CANDIDATE_ATTR);
      if (p) candidates.push(p);
    }
    // 单次 flush 上限 200。批次只取【未探测过】的路径(peek 不到缓存值)——
    // 否则 >200 候选且前 200 全部不存在时,选择器永远命中同一批已缓存元素,
    // truncated 恒 true → 每帧自旋(drain 死循环)。剩余未探测项 >0 时才续排。
    const unique = dedupePaths(candidates);
    const unprobed = [];
    for (const p of unique) {
      if (peekPathExists(p, projectKey) === undefined) unprobed.push(p);
    }
    // 无未探测项:可能全是缓存的 false —— apply 一遍(覆盖重渲染丢标记的元素)后停
    const batch = (unprobed.length > 0 ? unprobed : unique).slice(0, 200);
    if (batch.length === 0) return;
    const results = await checkPathsExist(batch, { projectKey, instance: this.props.viewInstance });
    // apply 双守卫: ① 项目切换后旧项目的判定不得盖到新 DOM; ② 按候选属性值
    // 精确匹配——流式重渲染可能已在 fetch 期间换掉候选内容
    if (this._unmounted || (this.props.viewProject || this.props.projectName || '') !== projectKey) return;
    const fresh = wrap.querySelectorAll(selector);
    for (const el of fresh) {
      const p = el.getAttribute(MD_PATH_CANDIDATE_ATTR);
      if (p && results.get(p) === true) {
        el.setAttribute(MD_FILE_VERIFIED_ATTR, '');
        el.setAttribute('title', p);
        // 键盘可达: <code> 默认不可聚焦,升级后补上(tab 序列 + Enter/Space 见
        // handleChatMdKeydown)
        el.setAttribute('tabindex', '0');
      }
    }
    if (unprobed.length > 200) this._scheduleMdCodeVerify();
  };

  handleOpenToolFilePath = async (filePath, line) => {
    if (!filePath) return;
    if (tryOpenWithSystem(filePath, 'chat-message', { project: this.props.viewProject || this.props.projectName, instance: this.props.viewInstance })) return;
    let resolved = filePath;
    if (filePath.startsWith('/')) {
      // 懒加载项目目录（只请求一次，后续用缓存）
      if (!this._projectDirCache) {
        try {
          const r = await fetch(apiUrl('/api/project-dir'));
          if (r.ok) {
            const data = await r.json();
            if (data && data.dir) this._projectDirCache = data.dir;
          }
        } catch { /* ignore */ }
      }
      if (this._projectDirCache && filePath.startsWith(this._projectDirCache + '/')) {
        resolved = filePath.slice(this._projectDirCache.length + 1);
      }
    }
    // 计算所有祖先目录路径，加入 expandedPaths 以展开目录树
    const parts = resolved.split('/');
    const ancestors = [];
    for (let i = 1; i < parts.length; i++) {
      ancestors.push(parts.slice(0, i).join('/'));
    }
    // 移动端：通过回调打开 MobileFileExplorer(目标协议只有 file/ancestors,行号暂不支持)
    if (this.props.onMobileOpenFile) {
      this.props.onMobileOpenFile(resolved, ancestors);
      return;
    }
    // HTML 与文件浏览器对齐：开沙箱 iframe 预览，而非通用文本查看器
    if (getPreviewKind(resolved) === 'html') {
      this.setState({ htmlPreviewFile: resolved });
      return;
    }
    this._setFileExplorerOpen(true);
    this.setState(prev => {
      const newSet = new Set(prev.fileExplorerExpandedPaths);
      ancestors.forEach(p => newSet.add(p));
      return {
        currentFile: resolved,
        currentGitDiff: null,
        // markdown codespan 的 `:N` 行号后缀(scrollToLine 管线同搜索跳行)
        scrollToLine: line || null,
        gitChangesOpen: false,
        fileExplorerExpandedPaths: newSet,
      };
    });
  };

  _handleInsertPathToChat = (filePath) => {
    const quoted = `"${filePath}"`;
    // 终端开启时写入终端，否则写入对话输入框(SDK 模式无主 PTY,terminalVisible 是 scratchOpen,不路由到 PTY input)
    if (this.props.terminalVisible && !this.props.sdkMode) {
      if (this._sendTerminalFrame({ type: 'input', data: quoted })) return;
    }
    this._closeSlashMenu();
    const textarea = this._inputRef.current;
    if (!textarea) return;
    const cur = textarea.value;
    textarea.value = cur ? `${cur} ${quoted}` : quoted;
    resizeChatTextarea(textarea, { focused: true });
    this.setState({ inputEmpty: false });
    textarea.focus();
  };

  // Guarded width persistence shared by the drag-controller host and _snapToInitialPosition.
  _persistWidth(key, px) {
    try { localStorage.setItem(key, String(px)); } catch {}
  }

  _snapToInitialPosition() {
    // 初始化时吸附到 60cols
    const targetCols = 60;
    const terminalPx = targetCols * TERMINAL_CHAR_WIDTH; // 468px

    this.setState({ terminalWidth: terminalPx, needsInitialSnap: false });
    this._persistWidth(TERMINAL_WIDTH_STORAGE_KEY, terminalPx);
  }

  _renderNavSidebar(showFileExplorerAndGit) {
    return (
      <div className={styles.navSidebar}>
        <button
          className={this.state.roleFilterOpen ? styles.navBtnActive : styles.navBtn}
          onClick={() => this.setState(prev => prev.roleFilterOpen ? { roleFilterOpen: false, roleFilterSelected: new Set() } : { roleFilterOpen: true })}
          title={t('ui.roleFilter')}
          aria-pressed={!!this.state.roleFilterOpen}
        >
          {this.state.roleFilterOpen ? (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
            </svg>
          )}
        </button>
        {showFileExplorerAndGit && (
          <button
            className={this.state.fileExplorerOpen ? styles.navBtnActive : styles.navBtn}
            onClick={() => { this._setFileExplorerOpen(!this.state.fileExplorerOpen); this._setGitChangesOpen(false); this._setSearchOpen(false); }}
            title={t('ui.fileExplorer')}
            aria-pressed={!!this.state.fileExplorerOpen}
          >
            {this.state.fileExplorerOpen ? (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2z"/>
              </svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2z"/>
              </svg>
            )}
          </button>
        )}
        {showFileExplorerAndGit && this.state.hasGit && (
          <button
            className={this.state.gitChangesOpen ? styles.navBtnActive : styles.navBtn}
            onClick={() => {
              this._setFileExplorerOpen(false);
              this._setGitChangesOpen(!this.state.gitChangesOpen);
              this._setSearchOpen(false);
            }}
            title={t('ui.gitChanges')}
            aria-pressed={!!this.state.gitChangesOpen}
          >
            {/* Same branch glyph in both states; activation only fills the 3 node
                centers (currentColor at 0.8 opacity — stronger than the 0.35
                funnel/folder fill so the nodes read clearly on the solid glyph). */}
            <svg width="24" height="24" viewBox="0 0 1024 1024" fill="currentColor">
              <path d="M759.53332137 326.35000897c0-48.26899766-39.4506231-87.33284994-87.87432908-86.6366625-46.95397689 0.69618746-85.08957923 39.14120645-85.39899588 86.09518335-0.23206249 40.68828971 27.53808201 74.87882971 65.13220519 84.47074592 10.82958281 2.78474987 18.41029078 12.37666607 18.64235327 23.51566553 0.38677082 21.11768647-3.40358317 44.40128953-17.24997834 63.81718442-22.20064476 31.17372767-62.42480948 42.46743545-97.93037026 52.44612248-22.43270724 6.26568719-38.75443563 7.89012462-53.14230994 9.28249954-20.42149901 2.01120825-39.76003975 3.94506233-63.89453858 17.79145747-5.10537475 2.93945818-10.13339535 6.18833303-14.85199928 9.74662453-4.09977063 3.09416652-9.90133285 0.15470833-9.90133286-4.95066641V302.60228095c0-9.43720788 5.26008307-18.17822829 13.69168683-22.3553531 28.69839444-14.23316598 48.42370599-43.93716454 48.19164353-78.20505872-0.38677082-48.57841433-41.15241468-87.71962076-89.730829-86.01782918C338.80402918 117.57112321 301.59667683 155.70672553 301.59667683 202.58334827c0 34.03583169 19.64795738 63.50776777 48.1916435 77.66357958 8.43160375 4.17712479 13.69168685 12.76343689 13.69168684 22.12329062v419.02750058c0 9.43720788-5.26008307 18.17822829-13.69168684 22.3553531-28.69839444 14.23316598-48.42370599 43.93716454-48.1916435 78.20505872 0.30941665 48.57841433 41.07506052 87.6422666 89.65347484 86.01782918C437.74000359 906.42887679 474.87000179 868.2159203 474.87000179 821.41665173c0-34.03583169-19.64795738-63.50776777-48.1916435-77.66357958-8.43160375-4.17712479-13.69168685-12.76343689-13.69168684-22.12329062v-14.85199926c0-32.48874844 15.39347842-63.27570528 42.00331048-81.91805854 2.39797906-1.70179159 4.95066642-3.32622901 7.50335379-4.79595812 14.92935344-8.58631209 25.91364457-9.66927037 44.09187287-11.4484161 15.62554091-1.54708326 35.04143581-3.48093734 61.65126786-10.90693699 39.06385228-10.98429114 92.51557887-25.91364457 124.84961898-71.39789238 18.56499911-26.06835292 27.38337367-58.01562219 26.37776956-95.14562041-0.15470833-5.33743724-0.54147915-10.67487447-1.08295828-16.16702004-0.85089578-8.27689543 2.70739569-16.24437421 9.12779121-21.50445729 19.57060322-15.78024923 32.02462345-39.99210223 32.02462345-67.14341343zM351.1033411 202.58334827c0-20.49885317 16.63114503-37.12999821 37.1299982-37.1299982s37.12999821 16.63114503 37.12999821 37.1299982-16.63114503 37.12999821-37.12999821 37.1299982-37.12999821-16.63114503-37.1299982-37.1299982z m74.25999641 618.83330346c0 20.49885317-16.63114503 37.12999821-37.12999821 37.1299982s-37.12999821-16.63114503-37.1299982-37.1299982 16.63114503-37.12999821 37.1299982-37.1299982 37.12999821 16.63114503 37.12999821 37.1299982z m247.53332139-457.93664456c-20.49885317 0-37.12999821-16.63114503-37.1299982-37.1299982s16.63114503-37.12999821 37.1299982-37.12999821 37.12999821 16.63114503 37.1299982 37.12999821-16.63114503 37.12999821-37.1299982 37.1299982z"/>
              {this.state.gitChangesOpen && (
                // Node centers derived from the glyph's three hole subpaths
                // (verified by rasterizing the glyph): (388.23, 202.58),
                // (388.23, 821.42), (672.90, 326.35). r=39 is a touch larger than
                // the 37.13 hole so the fill covers the ring seam.
                <g fillOpacity="0.8">
                  <circle cx="388.2333393" cy="202.58334827" r="39"/>
                  <circle cx="388.2333393" cy="821.41665173" r="39"/>
                  <circle cx="672.8966589" cy="326.35000897" r="39"/>
                </g>
              )}
            </svg>
          </button>
        )}
        <div className={styles.navDivider} aria-hidden="true" />
        <Popover
          content={() => (
            // 上下各留 24px：顶部贴标题栏，底部留出工具栏 / chat input 视觉余量，
            // 避免窄屏 + 长内容时 popup 紧贴底部 footer 区域
            <div style={{ maxHeight: 'calc(100vh - 48px)', overflowY: 'auto', overflowX: 'hidden' }}>
              {this.props.getTokenStatsContent?.(this._closeTokenStatsPopover)}
            </div>
          )}
          trigger="hover"
          open={this.state.tokenStatsPopoverOpen}
          onOpenChange={(o) => this.setState({ tokenStatsPopoverOpen: o })}
          placement="right"
          arrow={{ pointAtCenter: true }}
          autoAdjustOverflow={false}
          align={{ overflow: { adjustX: true, shiftY: true } }}
          overlayInnerStyle={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-hover)', borderRadius: 8, padding: '8px 8px' }}
        >
          <button className={styles.navBtn} title={t('ui.tokenStats')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 14l4-4"/>
              <path d="M3.34 19a10 10 0 1 1 17.32 0"/>
            </svg>
          </button>
        </Popover>
        {/* Rail fallback: kept only when the composer cannot host the entry (mobile, or
            --terminal with the PTY shown — the terminal's own toolbar hosts a copy in that
            layout). Mirrors the prompt-nav sidebar fallback. */}
        {!this._useComposerScheduleNav() && !isMobile && this.props.cliMode && !this.props.isLocalLog && (this.props.viewProject || this.props.projectName) && (
          <ScheduleNavButton
            project={this.props.viewProject || this.props.projectName || null}
            instance={this.props.viewInstance || null}
            onOpenTask={(taskId) => this.setState({ scheduleModalVisible: true, scheduleModalTaskId: taskId })}
            navBtnClass={styles.navBtn}
          />
        )}
        <TeamButton requests={this.props.requests} onOpenSession={(session) => this.setState({ teamModalSession: session })} navBtnClass={styles.navBtn} />
        <WorkflowButton requests={this.props.requests} onOpenRun={(run) => this.setState({ workflowModalRun: run })} navBtnClass={styles.navBtn} />
        {/* Agent-Loop nav entry: local-log mode keeps this position; regular chat
            hides it (network mode uses the request-list title entry instead). The
            modal itself renders in App. */}
        {this.props.isLocalLog && (
          <AgentLoopButton requests={this.props.requests} onOpen={() => this.props.onAgentLoopOpenChange?.(true)} navBtnClass={styles.navBtn} />
        )}
        {/* Sidebar avatar entry: kept only when the composer cannot host the nav entry —
            i.e. --terminal with the PTY shown (input bar yields to the terminal) and the
            read-only log viewer (no composer at all). In --sdk or --terminal-with-terminal-
            hidden the entry moves into ChatInputBar (see the promptNavPopover prop). */}
        {!this._useComposerPromptNav() && (
          <Popover
            content={this._buildUserPromptNav()}
            trigger="hover"
            placement="right"
            arrow={{ pointAtCenter: true }}
            autoAdjustOverflow={false}
            align={{ overflow: { adjustX: true, shiftY: true } }}
            overlayStyle={{ maxWidth: 400 }}
            overlayInnerStyle={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-light)', padding: 0 }}
          >
            <button className={styles.navBtn} title={t('ui.userPromptNav')}>
              <img
                src={this.props.userProfile?.avatar || defaultAvatarUrl}
                className={styles.navAvatarImg}
                alt="User"
                onError={(e) => { e.target.onerror = null; e.target.src = defaultAvatarUrl; }}
              />
            </button>
          </Popover>
        )}
      </div>
    );
  }

  // Whether the "User Prompt Nav" entry lives inside the chat composer (true) or stays as
  // the sidebar avatar (false). Thin wrapper over utils/promptNav.shouldUseComposerPromptNav
  // so the predicate stays single-sourced and unit-testable.
  _useComposerPromptNav() {
    return shouldUseComposerPromptNav({
      isMobile,
      sdkMode: this.props.sdkMode,
      terminalVisible: this.props.terminalVisible,
      cliMode: this.props.cliMode,
    });
  }

  // Whether the scheduled-tasks entry lives inside the chat composer (true) or keeps the
  // nav-rail fallback (false). Thin wrapper over utils/scheduleComposerNav so the predicate
  // stays single-sourced and unit-testable.
  _useComposerScheduleNav() {
    return shouldUseComposerScheduleNav({
      sdkMode: this.props.sdkMode,
      terminalVisible: this.props.terminalVisible,
    });
  }

  // Content signature for the full prompt index cache. Must change exactly when the index's
  // content could change: a new prompt/session, a shard prepend (more messages), a queued prompt
  // add/resolve, a scope flip, or the language (display text is translated). A streaming tick that
  // only swaps the sessions array reference (same prompts) keeps the same signature → cache hit.
  _promptIndexSignature() {
    const sessions = this.props.mainAgentSessions || [];
    const startSi = this.props.onlyCurrentSession ? sessions.length - 1 : 0;
    let msgs = 0, lastTs = '', queued = 0;
    for (let si = Math.max(0, startSi); si < sessions.length; si++) {
      const s = sessions[si];
      const m = s && s.messages;
      if (Array.isArray(m)) {
        msgs += m.length;
        const last = m[m.length - 1];
        const ts = last && (last._generatedTs || last._timestamp);
        if (ts && ts > lastTs) lastTs = ts;
      }
      const q = s && s._ccvQueuedPrompts;
      if (Array.isArray(q)) queued += q.length;
    }
    return `${sessions.length - Math.max(0, startSi)}:${msgs}:${lastTs}:${queued}:${this.props.onlyCurrentSession ? 1 : 0}:${this.props.sessionUpperBoundTs || ''}:${this.props.lang || ''}`;
  }

  /**
   * Build the user-prompt nav list content. Two call sites: the sidebar avatar's hover
   * popover (_renderNavSidebar) and the composer-hosted button's click popover
   * (promptNavPopover prop on ChatInputBar). Both share the same content; only the
   * trigger and placement differ.
   *
   * Items come from buildFullPromptIndex over the current session scope (not just the render
   * window), so every entry carries a ts used for scroll anchoring and highlight.
   */
  _buildUserPromptNav() {
    // The full index no longer depends on the render window (_currentVisible); no sessions → no nav.
    if (!this.props.mainAgentSessions || this.props.mainAgentSessions.length === 0) return null;

    // Cache keyed on a content fingerprint, NOT the `visible` reference: render() rebuilds
    // `visible` via filteredItems.slice() every pass (see this._currentVisible assignment in
    // render), so a reference compare would never hit and buildPromptNavItems — which now
    // walks every assistant bubble's content blocks — would re-run on every render /
    // streaming token. The key is computed once per render in render() (this._navCacheKey)
    // from the stable inputs.
    const cacheKey = this._navCacheKey;
    if (cacheKey != null && this._navCacheKeyUsed === cacheKey && this._navCacheResult) return this._navCacheResult;

    // 纯逻辑（会话边界标记 / 去重 / 图片清理 / 无 ts 容错）抽到 utils/promptNav，便于单测；此处只管缓存与渲染。
    // Full index (2026-12): covers every user prompt in the current-session scope (incl. the folded
    // early ones), no longer limited by the render window. Same scope as buildAllItems
    // (onlyCurrentSession / sessionUpperBoundTs). Cached by a CONTENT signature (session count +
    // per-session message count + last ts + scope) so a streaming tick — which only swaps the
    // sessions array reference without changing prompt content — does NOT force a full rescan.
    const sig = this._promptIndexSignature();
    let prompts = (this._promptIndexSig === sig && this._promptIndexCache) ? this._promptIndexCache : null;
    if (!prompts) {
      prompts = buildFullPromptIndex(this.props.mainAgentSessions, {
        onlyCurrentSession: !!this.props.onlyCurrentSession,
        upperBoundTs: this.props.sessionUpperBoundTs || null,
      });
      this._promptIndexSig = sig;
      this._promptIndexCache = prompts;
    }
    if (prompts.length === 0) { this._navCacheKeyUsed = cacheKey; this._navCacheResult = null; return null; }

    const result = (
      <div className={styles.userPromptNavWrap}>
        <div className={styles.userPromptNavTitle}>
          <span>{t('ui.userPromptNav')} ({prompts.length})</span>
          <button
            type="button"
            className={styles.userPromptNavMore}
            onClick={() => this.setState({ userPromptsModalOpen: true, promptNavOpen: false })}
          >
            {t('ui.more')}
          </button>
        </div>
        <div className={styles.userPromptNavList}>
          {prompts.map((p, idx) => {
            const timeStr = formatPromptNavTime(p.ts);
            // Plan/Ask/UltraPlan entries get a colored badge to set them apart from plain
            // prompts. When display is empty (streaming hollow / no plan title), the text falls
            // back to: plan → the approval label (ui.exitPlanModeResolved), ask/ultraplan → their
            // own badge label. kind:'prompt' has no badge and keeps the original rendering.
            const kindUi = p.kind === 'plan'
              ? { badgeCls: styles.userPromptNavBadgePlan, label: t('ui.navBadgePlan'), fallback: t('ui.exitPlanModeResolved') }
              : p.kind === 'ask'
                ? { badgeCls: styles.userPromptNavBadgeAsk, label: t('ui.navBadgeAsk'), fallback: t('ui.navBadgeAsk') }
                : p.kind === 'ultraplan'
                  ? { badgeCls: styles.userPromptNavBadgeUltraplan, label: t('ui.ultraplan'), fallback: t('ui.ultraplan') }
                  : null;
            const badge = kindUi ? <span className={kindUi.badgeCls}>{kindUi.label}</span> : null;
            const text = p.display || (kindUi ? kindUi.fallback : '');
            // Image refs arrive as single-char sentinels (promptNav keeps them
            // instead of hiding them); swap each for the bare icon glyph —
            // the nav shows the SVG only, no "[图片]" text.
            const textNodes = (typeof text === 'string' && text.includes(IMAGE_REF_PLACEHOLDER))
              ? text.split(IMAGE_REF_PLACEHOLDER).flatMap((part, i, arr) => {
                  const nodes = [];
                  if (part) nodes.push(part);
                  if (i < arr.length - 1) {
                    nodes.push(<ImagePlaceholderIcon key={`img-${i}`} className={styles.userPromptNavImageIcon} />);
                  }
                  return nodes;
                })
              : text;
            return (
              <React.Fragment key={`${p.kind}-${p.ts}-${idx}`}>
                {p.newSession && (
                  <div className={styles.userPromptNavSessionSep}><span>{t('ui.session')}</span></div>
                )}
                <div className={styles.userPromptNavItem}
                  onClick={() => this._scrollToTs(p.ts)}>
                  {timeStr && <span className={styles.userPromptNavTime}>{timeStr}</span>}
                  {badge}
                  <span className={styles.userPromptNavText}>{textNodes}</span>
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    );
    this._navCacheKeyUsed = cacheKey;
    this._navCacheResult = result;
    return result;
  }

  /**
   * ts anchor (2026-12): scroll to the message with the given timestamp and highlight it. Three cases:
   *  1. ts is in the current visible window (found in _currentVisible) → scroll directly;
   *  2. ts is in the folded region (in _fullTsSet but not visible) → record _pendingAnchor, expand
   *     first, then scroll once expanded;
   *  3. ts is not in the current render universe (earlier session hidden by onlyCurrentSession /
   *     already gone) → terminal no-op.
   * Uses ts throughout, never index — the container prepends shardBtn/loadMoreBtn so children[idx]
   * is offset, and an index drifts under folding / live append.
   * @param {string|null} ts
   */
  _scrollToTs(ts) {
    if (ts == null) return;
    if (this.state.promptNavOpen) this.setState({ promptNavOpen: false });
    // Find the index in the currently-rendered visible — never use _tsItemMap here: it is the
    // unfiltered allItems domain (counted pre-slice, then shifted by _adjustSliceMaps), while
    // visible is role-filtered then slice(0, visibleCount). The two index domains diverge under
    // role filter / merge / slicing, so using _tsItemMap[ts] as a visible index scrolls to the
    // wrong row (the bug this fixes).
    const idx = this._findVisibleIdxByTs(ts);
    if (idx != null && idx >= 0) { this._scrollToIdxWithHighlight(idx, ts); return; }
    // ts not visible: if it exists in the full data (i.e. folded region), expand first then anchor; else terminal.
    const inUniverse = this._tsInFullItems(ts);
    if (inUniverse && this._mobileSliceOffset > 0) {
      this._pendingAnchor = { ts, gen: this._foldGen };
      this._expandFoldedHistory();
    }
    // else: not in the current render universe (earlier session / gone) → terminal no-op.
  }

  // Find ts in the currently-rendered visible (_currentVisible). An assistant bubble's props.timestamp
  // is the carrier (the NEXT entry's ts); props.displayTs is the producer ts — matching promptNav's
  // ts convention (displayTs || timestamp); runMembers (absorbed into a minimalChat merged run) also match.
  // The prompt nav anchors to USER prompts, so a user bubble wins over an assistant bubble that
  // happens to share the same ts (an assistant's carrier/displayTs can equal the producing request's
  // ts); otherwise a folded-region click lands on the wrong (earlier) bubble.
  _findVisibleIdxByTs(ts) {
    const visible = this._currentVisible;
    if (!visible) return -1;
    let firstMatch = -1;
    for (let i = 0; i < visible.length; i++) {
      const p = visible[i] && visible[i].props;
      if (!p) continue;
      const hit = (p.displayTs || p.timestamp) === ts
        || (p.runMembers && p.runMembers.some(m => (m.props?.displayTs || m.props?.timestamp) === ts));
      if (!hit) continue;
      if (p.role === 'user' || p.role === 'plan-prompt') return i; // a user prompt is the real target
      if (firstMatch < 0) firstMatch = i;
    }
    return firstMatch;
  }

  // Whether ts is in this buildAllItems product (folded region counts). buildAllItems fills _fullTsSet at the end.
  _tsInFullItems(ts) {
    return !!(this._fullTsSet && this._fullTsSet.has(ts));
  }

  _scrollToIdxWithHighlight(idx, ts) {
    this.setState({ highlightTs: ts, highlightFading: false, highlightVisibleIdx: idx }, () => {
      this._doScrollToVisibleIdx(idx);
      this._scrollHighlight.bind();
    });
  }

  _doScrollToVisibleIdx(idx) {
    if (useVirtuoso && this.virtuosoRef.current) {
      this.virtuosoRef.current.scrollToIndex({ index: idx, align: 'center', behavior: 'smooth' });
    } else {
      const el = this.containerRef.current;
      // The container renders shardBtn/loadMoreBtn before the items, so the children index needs + leading non-item count.
      const leading = (this._shardBtnRendered ? 1 : 0) + (this._loadMoreBtnRendered ? 1 : 0);
      const target = el && el.children[idx + leading];
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  // Floating "add to chat" button (ui.chatQuote.addToChat) over a valid assistant selection.
  // Portaled to document.body so it is positioned against the viewport (unaffected by the mobile
  // zoom/transform ancestor or the floating .inputStack) and so its own mouseup does not bubble
  // back into the message list's onMouseUp handler. onMouseDown preventDefault keeps the
  // selection alive until the click reads the ref-held text (mousedown would otherwise collapse
  // the selection → selectionchange hides the popup → the click never fires).
  _renderSelectionQuotePopup() {
    const popup = this.state.selectionPopup;
    if (!popup) return null;
    return ReactDOM.createPortal(
      <button
        type="button"
        data-ccv-selection-quote-btn
        className={`${styles.selectionQuoteBtn}${popup.above ? '' : ` ${styles.selectionQuoteBtnBelow}`}`}
        style={{ left: popup.left, top: popup.top }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={this._handleAddQuoteFromPopup}
      >
        {t('ui.chatQuote.addToChat')}
      </button>,
      document.body
    );
  }

  render() {
    const { mainAgentSessions, cliMode, terminalVisible, onToggleTerminal } = this.props;
    const { allItems, visibleCount, loading, terminalWidth, sidebarWidth, lastResponseItems } = this.state;
    // `/` skill menu derived model (rebuilt only from current state; empty when closed).
    const slashMenuModel = this.state.slashMenu.open ? this._buildSlashMenuModel() : { groups: [], flatItems: [] };
    // Loading = menu open but neither data source has landed yet (SDK broadcast pending and
    // the /api/skills fallback still in flight).
    const slashMenuLoading = this.state.slashMenu.open
      && !(this.props.sdkMode && this.state.sdkSkillsReady)
      && this.state.slashMenuFsSkills === null;
    const streamSpinnerUrl = this._streamSpinnerUrl || shimmerUrl;

    // Proxy hot-switch chip (migrated from AppHeader into the input bar's bottom-right): shown in
    // --sdk mode and in PTY mode once the terminal panel is closed. While the PTY terminal is open
    // the input bar is unmounted and the chip moves back to the Header (see AppHeader's fallback).
    // Hidden on pure phones (isMobile && !isPad — phone entry is the Mobile hamburger menu) and in
    // Electron native-tab mode (window.tabBridge — the tab bar already has a proxy button).
    const isElectronTab = (typeof window !== 'undefined' && !!window.tabBridge);
    const showProxyChip = (this.props.sdkMode || !terminalVisible) && !(isMobile && !isPad) && !isElectronTab;
    const proxyChipNode = showProxyChip ? (
      <ProxyChip
        proxyProfiles={this.props.proxyProfiles}
        activeProxyId={this.props.activeProxyId}
        proxyRoles={this.props.proxyRoles}
        proxyOfficialDefault={this.props.proxyOfficialDefault}
        sdkMode={this.props.sdkMode}
        sdkModel={this.props.sdkModel}
        onOpenProxyModal={() => this.setState({ proxyModalVisible: true })}
      />
    ) : null;

    // 计算 SnapLineOverlay 的 currentLeft（侧栏拖拽时用侧栏宽度，终端拖拽时用终端位置）
    let snapCurrentLeft = 0;
    if (this.state.isDragging) {
      if (this._splitDrag.dragTarget() === 'sidebar') {
        snapCurrentLeft = sidebarWidth;
      } else if (this._splitDrag.dragTarget() === 'terminal') {
        const c = this.innerSplitRef.current;
        if (c) snapCurrentLeft = c.getBoundingClientRect().width - terminalWidth - RESIZER_WIDTH_PX;
      }
    }

    const noMainAgent = !mainAgentSessions || mainAgentSessions.length === 0;
    // 仅展示当前会话开启、且当前 session 暂无可渲染项（如 /clear 后新 session 首条消息尚未到达）时，
    // 复用既有空/加载占位，避免空白面板（下方 fileLoading 守卫已在初始加载期抑制 Empty→内容 闪烁）。
    const noData = (!allItems || allItems.length === 0) && (noMainAgent || this.props.onlyCurrentSession);

    if (noData && !cliMode) {
      // 初始 SSE 加载期间复用既有 Spin 占位（wire v3 下列表首帧即达、
      // 只有对话区仍在装配——无需全局遮罩，就地显示加载与字节进度）。
      if (this.props.fileLoading) {
        return (
          <div className={styles.centerEmpty}>
            <Loading size="large" />
            {this.props.loadingProgress && (
              <div style={{ marginTop: 8, color: 'var(--text-muted)' }}>{this.props.loadingProgress}</div>
            )}
          </div>
        );
      }
      return (
        <div className={styles.centerEmpty}>
          <Empty description={t('ui.noChat')} />
        </div>
      );
    }

    if (loading && !cliMode) {
      return (
        <div className={styles.centerEmpty}>
          <Loading size="large" />
        </div>
      );
    }

    // --- 角色收集 + 筛选 ---
    const collectedRolesMap = new Map();
    const userProfile = this.props.userProfile;
    // Chip fallback mirrors the per-row session-model fallback: when the scan has no model yet
    // (the session's carrier entry is in-flight), use the latest main-agent session's stamp so
    // the assistant chip stays in sync with the rows instead of degrading to "Claude".
    const latestSessionModel = (this.props.mainAgentSessions || []).length
      ? this.props.mainAgentSessions[this.props.mainAgentSessions.length - 1].model
      : null;
    const modelInfo = getModelInfo((this._reqScanCache && this._reqScanCache.modelName) || latestSessionModel);
    // Chip avatar backdrop: translucent tint of the chip icon color so the pair
    // stays legible in every theme (white-on-white was invisible in light).
    // Read the live <html data-theme> (single source of truth set by AppBase._applyTheme)
    // rather than a prop — ChatView is not threaded themeColor.
    const chipAvatarBg = (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light')
      ? 'rgba(0,0,0,0.06)'
      : 'rgba(255,255,255,0.1)';
    for (const item of allItems) {
      if (!item || !item.props) continue;
      const role = item.props.role;
      if (role === 'user' || role === 'plan-prompt') {
        if (!collectedRolesMap.has('user')) {
          collectedRolesMap.set('user', { key: 'user', name: userProfile?.name || 'User', avatarType: 'user', color: chipAvatarBg, avatarImg: userProfile?.avatar || null });
        }
      } else if (role === 'assistant') {
        if (!collectedRolesMap.has('assistant')) {
          collectedRolesMap.set('assistant', { key: 'assistant', name: modelInfo?.short || modelInfo?.name || 'Claude', avatarType: 'agent', color: modelInfo?.color || chipAvatarBg, avatarSvg: modelInfo?.svg || null });
        }
      } else if (role === 'system') {
        if (!collectedRolesMap.has('system')) {
          collectedRolesMap.set('system', { key: 'system', name: t('ui.systemMessage'), avatarType: 'system', color: chipAvatarBg });
        }
      } else if (role === 'sub-agent-chat') {
        const key = this._subAgentChipKey(item.props);
        if (!collectedRolesMap.has(key)) {
          const label = item.props.label || 'SubAgent';
          const isTeammate = item.props.isTeammate;
          let avatarType = 'sub';
          let chipName = label;
          if (isTeammate) {
            avatarType = 'teammate';
          } else {
            avatarType = item.props.avatarType || 'sub';
            // Chip label = the subtype (Search/Plan/general), not the description.
            chipName = { 'sub-search': 'Search', 'sub-plan': 'Plan', sub: 'SubAgent' }[avatarType] || 'SubAgent';
          }
          const tmA = isTeammate ? getTeammateAvatar(label, { animated: false }) : null;
          collectedRolesMap.set(key, { key, name: chipName.length > 12 ? chipName.slice(0, 12) + '…' : chipName, avatarType, avatarSvg: tmA ? tmA.svg : undefined, color: tmA ? tmA.color : chipAvatarBg });
        }
      }
    }
    const collectedRoles = Array.from(collectedRolesMap.values());

    let filteredItems = allItems;
    const _selSize = this.state.roleFilterSelected.size;
    if (_selSize > 0 && _selSize < collectedRoles.length) {
      filteredItems = allItems.filter(item => {
        if (!item || !item.props) return true;
        const role = item.props.role;
        if (role === 'user' || role === 'plan-prompt') return this.state.roleFilterSelected.has('user');
        if (role === 'assistant') return this.state.roleFilterSelected.has('assistant');
        if (role === 'system') return this.state.roleFilterSelected.has('system');
        if (role === 'sub-agent-chat') {
          return this.state.roleFilterSelected.has(this._subAgentChipKey(item.props));
        }
        return false;
      });
    }

    // Only the role filter gates the main agent's pinned Last Response and its
    // live streaming overlay now (the active-agent focus filter was removed in
    // the card refactor).
    const _isFiltering = _selSize > 0 && _selSize < collectedRoles.length;
    let filteredLastResponseItems = lastResponseItems && _isFiltering && !this.state.roleFilterSelected.has('assistant') ? null : lastResponseItems;

    // Live streaming overlay: 实时打字机效果，独立于 mainAgentSessions / dedup 路径
    // 仅显示 text + thinking blocks（tool_use 由最终 entry 通过 Last Response 渲染）。
    // roleFilter 反选 assistant 时跳过 overlay 以遵从过滤语义（否则一边过滤一边仍实时输出自相矛盾）。
    let streamingLiveItem = null;
    const _assistantFilteredOut = _isFiltering && !this.state.roleFilterSelected.has('assistant');
    // 乐观停止：点「停止」后即时停掉实时打字机浮层，避免按钮/页内指示器已切非运行态、
    // 而中断落地前的残余 SSE chunk 仍在 overlay 里继续吐字（自相矛盾）。
    // pin 锁在更早会话时（sessionUpperBoundTs != null），streaming 来自未展示的更新会话，
    // 不应把它的实时浮层叠在 pin 会话底部（会显示用户根本没看的会话内容）。
    if (this.props.streamingLatest && !_assistantFilteredOut && !this.state.stopOptimistic && this.props.sessionUpperBoundTs == null) {
      const sl = this.props.streamingLatest;
      const liveBlocks = (sl.content || []).filter(b =>
        b.type === 'text' || b.type === 'thinking'
      );
      const hasVisibleContent = liveBlocks.some(b => {
        if (b.type === 'text') return typeof b.text === 'string' && b.text.trim().length > 0;
        if (b.type === 'thinking') return typeof b.thinking === 'string' && b.thinking.trim().length > 0;
        return false;
      });
      if (hasVisibleContent) {
        // SSE streaming 消息的 modelInfo：继承"上一次已完成的 MainAgent model"，
        // 而非当前正在进行中的 request.body.model（后者可能还没被扫到或不稳定）。
        // completedModelName 仅在 req.response 存在时更新，流式期间永远指向上一次已完成模型。
        // fallback 到 modelName 只是为了冷启动（从未有已完成请求时的边界情况）。
        // Tail fallback sl.model: the stream-progress SSE's own model — fires only when NO
        // MainAgent request was ever scanned (very first turn of a fresh view), where the
        // deliberate "don't use the in-flight model" note above has nothing better to offer;
        // previously that window rendered the generic "MainAgent" fallback.
        const cache = this._reqScanCache;
        const streamingModelInfo = getModelInfo((cache && (cache.completedModelName || cache.modelName)) || sl.model);
        streamingLiveItem = (
          <ChatMessage
            key="streaming-live-msg"
            role="assistant"
            content={liveBlocks}
            timestamp={sl.timestamp}
            modelInfo={streamingModelInfo}
            collapseToolResults={this.props.collapseToolResults}
            expandThinking={this.props.expandThinking}
            showFullToolContent={this.props.showFullToolContent}
            minimalChat={this.props.minimalChat}
            showTrailingCursor={true}
            toolResultMap={EMPTY_MAP}
            isHistoryLog={this._getIsHistoryLog()}
          />
        );
        // 方案 D：保留 Last Response（上一轮）显示让用户能对比参考，仅通过 CSS 隐藏
        // "---Last Response---" Divider 标识避免与 overlay 的"正在生成"语义重复。
        // 两处渲染点（Virtuoso Footer 与非 Virtuoso 容器）把 filteredLastResponseItems
        // 外包一层条件 div (styles.hideLastResponseDivider)，子 CSS display:none 掉 Divider。
      }
    }

    // 仅在 streaming 或淡出期间挂 <img>，避免 ChatView 冷加载就 fetch 76KB 的 shimmer + orbiting。
    // streamingFading 由 isStreaming true→false 时拉起 500ms（line ~551），覆盖淡出动画窗口。
    // 乐观停止：点「停止」后立即按非运行态渲染（按钮 + 页内指示器），无需等 AppBase 的 SSE+2s。
    const uiStreaming = this.props.isStreaming && !this.state.stopOptimistic;
    const showSpinner = uiStreaming || this.state.streamingFading;
    const spinnerNode = showSpinner ? (
      <div className={`${styles.streamingSpinnerWrap}${(!uiStreaming || streamingLiveItem) ? ' ' + styles.streamingSpinnerHidden : ''}`}>
        <object type="image/svg+xml" data={streamSpinnerUrl} width="20" height="20" aria-hidden="true" tabIndex={-1} />
      </div>
    ) : null;

    const targetIdx = this._scrollTargetIdx;
    const { highlightTs, highlightFading, highlightVisibleIdx } = this.state;
    const visible = filteredItems.slice(0, _isFiltering ? filteredItems.length : visibleCount);
    // Cache visible for _doScrollToVisibleIdx highlight (prompt nav now uses the full buildFullPromptIndex)
    this._currentVisible = visible;
    // Nav-build cache fingerprint. `visible` is a fresh slice every render, so the popover can't
    // key on its reference. Key on the inputs that actually change the nav list instead: the
    // allItems / mainAgentSessions references (stable until a setState rebuilds them), the role
    // filter state, the visibleCount — and the UI language, since the cached result holds already
    // -translated badge/placeholder strings (issue #142: switching language must not reuse it).
    this._navRefIds = this._navRefIds || { map: new WeakMap(), next: 1 };
    const refId = (o) => {
      if (!o || (typeof o !== 'object')) return 0;
      let id = this._navRefIds.map.get(o);
      if (!id) { id = this._navRefIds.next++; this._navRefIds.map.set(o, id); }
      return id;
    };
    this._navCacheKey = `${refId(allItems)}:${refId(this.props.mainAgentSessions)}:${_isFiltering ? [...this.state.roleFilterSelected].sort().join(',') : ''}:${visibleCount}:${visible.length}:${this.props.lang || ''}`;
    // 优先使用精确的 visibleIdx（同一请求的多条消息共享 timestamp，findIndex 会匹配到第一条）
    // findIndex 用 displayTs ?? timestamp 作 key —— assistant bubble 的 props.timestamp 是 carrier
    // (= 下一次 entry 的 ts)，而 highlightTs 来自 scrollToTimestamp (= request 自身 ts)；只看 timestamp
    // 会让 assistant bubble 永远匹配不上，蓝色虚线选框落到错位的 bubble。displayTs 恰好就是 _generatedTs
    // (producer request 的 ts)，跟 highlightTs 同源。其他 role 没 displayTs 自动 fallback 到 timestamp。
    const highlightIdx = highlightVisibleIdx >= 0 && highlightVisibleIdx < visible.length
      ? highlightVisibleIdx
      : (highlightTs != null ? visible.findIndex(item =>
          (item.props?.displayTs || item.props?.timestamp) === highlightTs
          // Minimal-chat merged run: the target may be an absorbed (non-last) member.
          || (item.props?.runMembers || []).some(m => (m.props?.displayTs || m.props?.timestamp) === highlightTs)
        ) : -1);

    const { pendingInput, stickyBottom, ptyPromptHistory } = this.state;

    const pendingBubble = cliMode && pendingInput ? (
      <ChatMessage key="pending-input" role="user" text={pendingInput} lang={this.props.lang} timestamp={new Date().toISOString()} userProfile={this.props.userProfile} isHistoryLog={false} />
    ) : null;
    const optimisticQueueBubbles = cliMode && this.props.sdkMode && this.state.optimisticQueueMessages.length > 0 ? (
      <div className={styles.optimisticQueueStack}>
        {this.state.optimisticQueueMessages.map((item) => (
          <div key={`optimistic-queue-${item.id}`} className={styles.optimisticQueueItem}>
            <ChatMessage
              role="user"
              text={item.text}
              lang={this.props.lang}
              timestamp={new Date(item.ts).toISOString()}
              userProfile={this.props.userProfile}
              isHistoryLog={false}
              labelSuffix={(
                <span className={styles.optimisticQueueStatus} role="status">{t('ui.chatInput.queueDispatching')}</span>
              )}
            />
          </div>
        ))}
      </div>
    ) : null;

    const stickyBtn = !stickyBottom ? (
      <button className={styles.stickyBottomBtn} onClick={this.handleStickToBottom}>
        {uiStreaming && <img src={loadingPetUrl} className={styles.loadingPet} alt="" />}
        <span>{t('ui.stickyBottom')}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
    ) : null;

    // "View more conversation": live mode expands the folded region in one chunked pass (rAF on
    // desktop/iOS, spinner while expanding); localLog keeps its autofill loading state.
    // count = folded-region size (before the anchor, stable — it does not drift).
    const foldSt = !this.props.isLocalLog ? this._foldState() : null;
    const foldExpanding = !!(foldSt && !foldSt.expanded && this._foldExpandingUi);
    const loadMoreBtn = this._mobileSliceOffset > 0 ? (
      <div className={styles.loadMoreWrap}>
        {this.props.isLocalLog ? (
          // logfile 只读模式自动渐进扩窗中：展示加载态而非可点按钮（_maybeScheduleLocalLogAutoFill 驱动）
          <div className={`${styles.loadMoreBtn} ${styles.loadMoreBtnLoading}`}>
            <span className={styles.loadMoreSpinner} />
            {t('ui.loading')}
          </div>
        ) : foldExpanding ? (
          <div className={`${styles.loadMoreBtn} ${styles.loadMoreBtnLoading}`}>
            <span className={styles.loadMoreSpinner} />
            {t('ui.loading')}
          </div>
        ) : (
          <button className={styles.loadMoreBtn} onClick={() => this._expandFoldedHistory()}>
            {t('ui.viewMoreConversation', { count: this._mobileSliceOffset })}
          </button>
        )}
      </div>
    ) : null;

    // Sharding (2026-11): when the session has frozen `.part<N>` shards older
    // than the loaded window, offer a "load earlier history" button. Rendered
    // ABOVE the slice-expand button (a shard prepend is the only way to reach
    // history beyond the current in-memory baseline). Driven entirely by the
    // server-stamped cursor (AppBase._loadEarlierShard); the button hides
    // itself once the oldest shard is loaded (hasMore=false).
    const shards = this.props.shards;
    const shardBtn = (shards && shards.hasMore) ? (
      <div className={styles.loadMoreWrap}>
        {this.props.shardLoading ? (
          <div className={`${styles.loadMoreBtn} ${styles.loadMoreBtnLoading}`}>
            <span className={styles.loadMoreSpinner} />
            {t('ui.loading')}
          </div>
        ) : (
          <button className={styles.loadMoreBtn} onClick={this.props.onLoadEarlierShard}>
            {t('ui.loadEarlierShard')}
          </button>
        )}
      </div>
    ) : null;

    // Record how many non-item nodes the container renders before the items (_doScrollToVisibleIdx adds it to children[idx]).
    this._shardBtnRendered = !!shardBtn;
    this._loadMoreBtnRendered = !!loadMoreBtn;

    const roleFilterBar = this.state.roleFilterOpen && collectedRoles.length > 0 ? (
      <RoleFilterBar roles={collectedRoles} selectedRoles={this.state.roleFilterSelected} onToggle={(key) => this.setState(prev => {
        const next = new Set(prev.roleFilterSelected);
        next.has(key) ? next.delete(key) : next.add(key);
        return { roleFilterSelected: next };
      })} />
    ) : null;

    // Active subAgent/teammate card (--sdk only). Hidden while the role filter
    // bar is open (they'd overlap at the top of the list), while pinned to a
    // historical session (sessionUpperBoundTs), AND while attached to a resumed/
    // historical session (?sid=): in all three the visible rows belong to an older
    // session, but the card's agents come from the LIVE one, so it is hidden.
    // Rendered in BOTH the empty and loaded branches below so its visibility
    // effect always runs. sdkMode is passed through so every row (subagent or
    // teammate) is routed through the teammate avatar pipeline.
    const showActiveAgentsBar = this.props.sdkMode && !this.state.roleFilterOpen && this.props.sessionUpperBoundTs == null && this.props.attachedSid == null;
    const activeAgentsBar = showActiveAgentsBar ? (
      <ActiveAgentsBar
        requests={this.props.requests}
        sdkMode={this.props.sdkMode}
        onVisibleChange={this._handleActiveAgentsVisibility}
      />
    ) : null;

    const messageList = (noData || loading) ? (
      <div className={styles.messageListWrap}>
        <div ref={this.containerRef} className={styles.container}>
          {(!cliMode || loading) ? (
            <div className={styles.centerEmpty}>
              {loading ? <Loading size="large" /> : <Empty description={t('ui.noChat')} />}
            </div>
          ) : null}
          {pendingBubble}{optimisticQueueBubbles}
          {this._renderSdkErrors(true)}
          {/* Keeps the floating composer from overlapping the error rows; .sdkErrorStackEmpty
              self-anchors to the bottom via margin-top:auto in this column flex container. */}
          <div className={styles.inputStackSpacer} aria-hidden="true" />
        </div>
        {activeAgentsBar}
        {stickyBtn}
      </div>
    ) : (
      <div className={roleFilterBar ? `${styles.messageListWrap} ${styles.withRoleFilter}` : (activeAgentsBar && this.state.activeAgentsBarVisible ? `${styles.messageListWrap} ${styles.withActiveAgents}` : styles.messageListWrap)} onClick={this.handleChatMdClick} onKeyDown={this.handleChatMdKeydown} onMouseDown={this._onMessageListMouseDown} onMouseUp={this._onMessageListMouseUp} onCopy={this.handleMessageListCopy} ref={this._mdProbeWrapRef}>
        {roleFilterBar}
        {activeAgentsBar}
        {this.state.mdLightboxSrc && (
          <ImageLightbox src={this.state.mdLightboxSrc} alt="" onClose={() => this.setState({ mdLightboxSrc: null })} />
        )}
        {useVirtuoso ? (
          this._virtuosoHeader = <>{shardBtn}{loadMoreBtn}</>,
          this._virtuosoFooter = <>
            {spinnerNode}
          {filteredLastResponseItems && (
            <div className={streamingLiveItem ? styles.hideLastResponseDivider : undefined}>
              {filteredLastResponseItems}
            </div>
          )}{pendingBubble}{optimisticQueueBubbles}{this._renderSdkErrors()}{streamingLiveItem && (
            !filteredLastResponseItems && targetIdx != null && targetIdx >= visible.length
              ? <div key="stream-resp-anchor" ref={this._scrollTargetRef}>{streamingLiveItem}</div>
              : streamingLiveItem
          )}<div className={styles.inputStackSpacer} aria-hidden="true" /></>,
          <Virtuoso
            ref={this.virtuosoRef}
            className={styles.mobileVirtuoso}
            data={visible}
            initialTopMostItemIndex={Math.max(0, visible.length - 1)}
            followOutput={this.state.stickyBottom && !this.state.userScrolling ? 'auto' : false}
            atBottomStateChange={(atBottom) => this._stickyController.notifyAtBottom(atBottom)}
            atBottomThreshold={60}
            increaseViewportBy={{ top: 200, bottom: 200 }}
            computeItemKey={(index) => visible[index]?.key || `v-${index}`}
            itemContent={(index) => {
              const item = visible[index];
              const isScrollTarget = index === targetIdx;
              const needsHighlight = index === highlightIdx;
              let el = item;
              if (needsHighlight) el = React.cloneElement(el, { highlight: highlightFading ? 'fading' : 'active' });
              return isScrollTarget ? <div ref={this._scrollTargetRef}>{el}</div> : el;
            }}
            scrollerRef={(ref) => { this._virtuosoScrollerEl = ref; this._stickyController.bind(ref); this._bindChatScrollbarRO(); }}
            context={{ header: this._virtuosoHeader, footer: this._virtuosoFooter }}
            components={this._virtuosoComponents || (this._virtuosoComponents = {
              Scroller: VirtuosoScroller,
              Header: ({ context }) => context.header,
              Footer: ({ context }) => context.footer,
            })}
          />
        ) : (
          <div
            ref={this.containerRef}
            className={styles.container}
          >
            {shardBtn}
            {loadMoreBtn}
            {visible.map((item, i) => {
              const isScrollTarget = i === targetIdx;
              const needsHighlight = i === highlightIdx;
              let el = item;
              if (needsHighlight) {
                el = React.cloneElement(el, { highlight: highlightFading ? 'fading' : 'active' });
              }
              return isScrollTarget
                ? <div key={item.key + '-anchor'} ref={this._scrollTargetRef}>{el}</div>
                : el;
            })}
            {spinnerNode}
            {filteredLastResponseItems && (
              <div className={streamingLiveItem ? styles.hideLastResponseDivider : undefined}>
                {targetIdx != null && targetIdx >= visible.length
                  ? <div key="last-resp-anchor" ref={this._scrollTargetRef}>{filteredLastResponseItems}</div>
                  : filteredLastResponseItems}
              </div>
            )}
            {pendingBubble}{optimisticQueueBubbles}
            {this._renderSdkErrors()}
            {streamingLiveItem && (
              !filteredLastResponseItems && targetIdx != null && targetIdx >= visible.length
                ? <div key="stream-resp-anchor" ref={this._scrollTargetRef}>{streamingLiveItem}</div>
                : streamingLiveItem
            )}
            <div className={styles.inputStackSpacer} aria-hidden="true" />
          </div>
        )}
        {stickyBtn}
      </div>
    );

    if (!cliMode) {
      return (<>
        <div className={styles.splitContainer}>
          {this._renderNavSidebar(false)}
          <div className={styles.navSidebarContent} data-workspace-pane>
            {messageList}
          </div>
        </div>
        <TeamModal session={this.state.teamModalSession} requests={this.props.requests} mainAgentSessions={this.props.mainAgentSessions} collapseToolResults={this.props.collapseToolResults} expandThinking={this.props.expandThinking} showFullToolContent={this.props.showFullToolContent} userProfile={this.props.userProfile} onViewRequest={this.props.onViewRequest} isHistoryLog={this._getIsHistoryLog()} lang={this.props.lang} onClose={() => this.setState({ teamModalSession: null })} />
        <WorkflowRunsModal run={this.state.workflowModalRun} onClose={() => this.setState({ workflowModalRun: null })} />
        <UserPromptsModal open={this.state.userPromptsModalOpen} requests={this.props.requests} onClose={() => this.setState({ userPromptsModalOpen: false })} />
        {this._renderSelectionQuotePopup()}
      </>);
    }

    return (<>
      <div ref={this.splitContainerRef} className={styles.splitContainer}>
        {this._renderNavSidebar(true)}
        <WorkspaceSplit splitRef={this.innerSplitRef}>
          <SnapLineOverlay isDragging={this.state.isDragging} activeSnapLine={this.state.activeSnapLine} snapLines={this.state.snapLines} currentLeft={snapCurrentLeft} />
          {this.state.fileExplorerOpen && (
            <FileExplorer
              style={{ width: this.state.sidebarWidth }}
              refreshTrigger={this.state.fileExplorerRefresh}
              onManualRefresh={() => this.setState(prev => ({ fileExplorerRefresh: prev.fileExplorerRefresh + 1 }))}
              project={this.props.viewProject || this.props.projectName}
              instance={this.props.viewInstance}
              onClose={() => { this._setSearchOpen(false); this._setFileExplorerOpen(false); }}
              onFileClick={(path) => {
                if (tryOpenWithSystem(path, 'file-explorer', { project: this.props.viewProject || this.props.projectName, instance: this.props.viewInstance })) return;
                this.setState({ currentFile: path, currentGitDiff: null, scrollToLine: null, scrollToMatch: null });
              }}
              expandedPaths={this.state.fileExplorerExpandedPaths}
              onToggleExpand={this.handleToggleExpandPath}
              currentFile={this.state.currentFile}
              onAttachToChat={(filePath) => this._addPendingImage(filePath, 'explorer')}
              onInsertPathToChat={this._handleInsertPathToChat}
              onLaunchWorkspace={this.props.onLaunchWorkspace}
              onFileRenamed={(oldPath, newPath) => {
                this.setState(prev => ({
                  currentFile: prev.currentFile === oldPath ? newPath : prev.currentFile,
                  fileExplorerRefresh: prev.fileExplorerRefresh + 1,
                }));
              }}
              searchOpen={this.state.searchOpen}
              onToggleSearch={() => this._setSearchOpen(!this.state.searchOpen)}
              searchGetDirtyPath={this.getOpenFileDirtyPath}
              onSearchReplaceApplied={(files) => {
                this.setState(prev => ({ fileExplorerRefresh: prev.fileExplorerRefresh + 1 }));
                const cur = normalizeProjectPath(this.state.currentFile);
                if (cur && files.some(f => normalizeProjectPath(f) === cur)) {
                  // Reload the open (non-dirty — dirty is skipped) viewer to show replaced content.
                  this.setState(prev => ({ fileVersion: (prev.fileVersion || 0) + 1 }));
                }
              }}
              onOpenSearchResult={(path, line, range) => {
                // Capture the viewed project up front for the persistence
                // callback below (same race guard as handleToggleExpandPath):
                // it runs after setState, by which time a same-tick project
                // switch would write the old project's paths under the new
                // project's key. The tryOpenWithSystem call keeps the inline
                // expression per the chat-file-open-scope source contract.
                const viewProject = this.props.viewProject || this.props.projectName;
                if (tryOpenWithSystem(path, 'search', { project: this.props.viewProject || this.props.projectName, instance: this.props.viewInstance })) return;
                // Opening a result finishes any active $EDITOR session (mirrors the viewer's
                // onClose) so the blocked terminal editor is released, not orphaned.
                if (this.state.editorSessionId) {
                  fetch(apiUrl('/api/editor-done'), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ sessionId: this.state.editorSessionId }),
                  }).catch((err) => reportSwallowed('chat.editor-done', err));
                }
                // Reveal the hit in the adjacent tree too: expand its ancestors so the
                // opened file is visible (same pattern as GitChanges.onOpenFile).
                const parts = path.split('/');
                const ancestors = [];
                for (let i = 1; i < parts.length; i++) ancestors.push(parts.slice(0, i).join('/'));
                this.setState(prev => {
                  const newSet = new Set(prev.fileExplorerExpandedPaths);
                  ancestors.forEach(p => newSet.add(p));
                  return {
                    currentFile: path,
                    scrollToLine: line || 1,
                    scrollToMatch: range || null,
                    currentGitDiff: null,
                    editorSessionId: null,
                    editorFilePath: null,
                    fileVersion: 0,
                    fileExplorerExpandedPaths: newSet,
                  };
                }, () => {
                  saveExpandedPaths(viewProject, this.state.fileExplorerExpandedPaths);
                });
              }}
            />
          )}
          {this.state.gitChangesOpen && (
            <GitChanges
              style={{ width: this.state.sidebarWidth }}
              refreshTrigger={this.state.gitChangesRefresh}
              onManualRefresh={() => this.setState(prev => ({ gitChangesRefresh: prev.gitChangesRefresh + 1 }))}
              projectName={this.props.projectName}
              project={this.props.viewProject || this.props.projectName}
              instance={this.props.viewInstance}
              onClose={() => this._setGitChangesOpen(false)}
              onAttachToChat={(filePath) => this._addPendingImage(filePath, 'explorer')}
              onInsertPathToChat={this._handleInsertPathToChat}
              onFileClick={(repoPath, filePath, commitHash) => {
                const resolvedPath = repoPath && repoPath !== '.' ? `${repoPath}/${filePath}` : filePath;
                if (tryOpenWithSystem(resolvedPath, 'git-changes', { project: this.props.viewProject || this.props.projectName, instance: this.props.viewInstance })) return;
                if (opensInFileViewer(getPreviewKind(resolvedPath))) {
                  this.setState({ currentGitDiff: null, currentFile: resolvedPath });
                  return;
                }
                this.setState({ currentGitDiff: { repo: repoPath, file: filePath, commit: commitHash || null }, currentFile: null });
              }}
              onOpenFile={(repoPath, filePath) => {
                const resolvedPath = repoPath && repoPath !== '.' ? `${repoPath}/${filePath}` : filePath;
                if (tryOpenWithSystem(resolvedPath, 'git-changes', { project: this.props.viewProject || this.props.projectName, instance: this.props.viewInstance })) return;
                const parts = resolvedPath.split('/');
                const ancestors = [];
                for (let i = 1; i < parts.length; i++) ancestors.push(parts.slice(0, i).join('/'));
                this._setFileExplorerOpen(true);
                const viewProject = this.props.viewProject || this.props.projectName;
                this.setState(prev => {
                  const newSet = new Set(prev.fileExplorerExpandedPaths);
                  ancestors.forEach(p => newSet.add(p));
                  return { currentGitDiff: null, currentFile: resolvedPath, scrollToLine: null, scrollToMatch: null, gitChangesOpen: false, fileExplorerExpandedPaths: newSet };
                }, () => {
                  saveExpandedPaths(viewProject, this.state.fileExplorerExpandedPaths);
                });
              }}
            />
          )}
          {(this.state.fileExplorerOpen || this.state.gitChangesOpen) && (
            <div className={styles.vResizer} onMouseDown={this.handleSidebarMouseDown} />
          )}
          <div className={styles.chatSection} data-drop-zone="chat">
            {/* 外部文件拖拽悬停遮罩:常置节点,仅当 AppBase 在 Layout 上写入
                data-external-drag-zone="chat" 时由 CSS 点亮(pointer-events:none 不拦截拖拽)。
                挂在 chatSection 层(而非内层 chatSectionFlex),与 zone marker 同元素,
                使遮罩覆盖到与侧栏之间的 vResizer 分隔条,不留未点亮缝隙。 */}
            <div className={styles.dropZoneMask} aria-hidden="true">{t('ui.dragDropHint')}</div>
            <div
              className={styles.chatSectionFlex}
              data-workspace-panel={this.state.currentFile || this.state.currentGitDiff ? 'document' : undefined}
            >
            {this.state.currentGitDiff && (
              <div className={styles.overlayPanel}>
                <GitDiffView
                  filePath={this.state.currentGitDiff.file}
                  repoPath={this.state.currentGitDiff.repo}
                  commitHash={this.state.currentGitDiff.commit || null}
                  project={this.props.viewProject || this.props.projectName}
                  instance={this.props.viewInstance}
                  onClose={() => this.setState({ currentGitDiff: null })}
                  sdkMode={this.props.sdkMode}
                  onOpenFile={(path, line) => {
                    const repo = this.state.currentGitDiff?.repo;
                    const resolvedPath = repo && repo !== '.' ? `${repo}/${path}` : path;
                    if (tryOpenWithSystem(resolvedPath, 'git-diff', { project: this.props.viewProject || this.props.projectName, instance: this.props.viewInstance })) return;
                    const parts = resolvedPath.split('/');
                    const ancestors = [];
                    for (let i = 1; i < parts.length; i++) {
                      ancestors.push(parts.slice(0, i).join('/'));
                    }
                    this._setFileExplorerOpen(true);
                    const viewProject = this.props.viewProject || this.props.projectName;
                    this.setState(prev => {
                      const newSet = new Set(prev.fileExplorerExpandedPaths);
                      ancestors.forEach(p => newSet.add(p));
                      return {
                        currentGitDiff: null,
                        currentFile: resolvedPath,
                        scrollToLine: line || 1,
                        scrollToMatch: null,
                        gitChangesOpen: false,
                        fileExplorerExpandedPaths: newSet,
                      };
                    }, () => {
                      saveExpandedPaths(viewProject, this.state.fileExplorerExpandedPaths);
                    });
                  }}
                />
              </div>
            )}
            {this.state.currentFile && (
              <div className={styles.overlayPanel}>
                {isImageFile(this.state.currentFile) ? (
                  <ImageViewer
                    key={this.state.fileVersion}
                    filePath={this.state.currentFile}
                    editorSession={!!this.state.editorSessionId}
                    project={this.props.viewProject || this.props.projectName}
                    instance={this.props.viewInstance}
                    onClose={() => {
                      if (this.state.editorSessionId) {
                        fetch(apiUrl('/api/editor-done'), {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ sessionId: this.state.editorSessionId }),
                        }).catch(() => {});
                      }
                      this.setState({ currentFile: null, fileVersion: 0, editorSessionId: null, editorFilePath: null });
                    }}
                  />
                ) : (
                  <FileContentView
                    key={this.state.fileVersion}
                    filePath={this.state.currentFile}
                    scrollToLine={this.state.scrollToLine}
                    scrollToMatch={this.state.scrollToMatch}
                    project={this.props.viewProject || this.props.projectName}
                    instance={this.props.viewInstance}
                    editorSession={!!this.state.editorSessionId}
                    onUpdateScroll={this.handleUpdateFileScroll}
                    getRestoreScrollSnapshot={this.getFileScrollSnapshot}
                    onConsumeScrollSnapshot={this.handleConsumeFileScroll}
                    onDirtyChange={this.handleFileDirtyChange}
                    onClose={() => {
                      if (this.state.editorSessionId) {
                        fetch(apiUrl('/api/editor-done'), {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ sessionId: this.state.editorSessionId }),
                        }).catch(() => {});
                      }
                      this.setState({ currentFile: null, fileVersion: 0, editorSessionId: null, editorFilePath: null });
                    }}
                  />
                )}
              </div>
            )}
            {this.state.htmlPreviewFile && (
              <HtmlPreviewModal
                path={this.state.htmlPreviewFile}
                onClose={() => this.setState({ htmlPreviewFile: null })}
                zIndex={1190}
                project={this.props.viewProject || this.props.projectName}
                instance={this.props.viewInstance}
              />
            )}
            {messageList}
            {/* inputStack 把审批面板 + 输入栏包成同一个定位容器，
                面板用 position:absolute; bottom:100% 自动贴在输入栏顶部之上，不遮挡 */}
            <div className={styles.inputStack} ref={this.inputStackRef}>
            {/* 如果父组件处理全局渲染（移动端通过 suppressInlineApprovalPanels），跳过本地渲染 */}
            {!this.props.suppressInlineApprovalPanels && (
              <ToolApprovalPanel
                toolName={this.state.pendingPermission?.toolName}
                toolInput={this.state.pendingPermission?.input}
                requestId={this.state.pendingPermission?.id}
                onAllow={this.handlePermissionAllow}
                onAllowSession={
                  (this.props.sdkMode || (this.state.pendingPermission?.source === 'pty' && this.state.pendingPermission?.ptyPrompt?.options?.length >= 3))
                    ? this.handlePermissionAllowSession
                    : null
                }
                onDeny={this.handlePermissionDeny}
                visible={!!this.state.pendingPermission}
                autoApproveSeconds={this.props.autoApproveSeconds}
                autoApproveSecondsServer={this.state.pendingPermission?.autoApproveSeconds ?? null}
                autoApproveAt={this.state.pendingPermission?.autoApproveAt ?? null}
                autoCancelled={this.state.pendingPermission?.autoCancelled === true}
                onCancelAutoApprove={this.state.pendingPermission?.source === 'pty' ? null : this.cancelPermissionAutoApprove}
                onAutoApproveChange={this.props.onAutoApproveChange}
                source={this.state.pendingPermission?.source}
                queueDepth={this.state.permissionQueue.length}
              />
            )}
            {/* SDK plan 审批（ExitPlanMode）已复用全局 ApprovalModal 的 planModeBox 卡片
                （portal 进 ptyPlan slot），不再渲染底部权限样式面板。权限审批面板在上方保留。 */}
            <WorkflowLiveHud />
            {this._renderSdkErrorAnnouncer()}
            {this.props.sdkMode && this.state.sdkCompactNotices.length > 0 && (() => {
              const dismissed = this.state.dismissedSdkCompactTs || [];
              const visible = this.state.sdkCompactNotices.filter(n => !dismissed.includes(n.ts));
              if (visible.length === 0) return null;
              const n = visible[visible.length - 1];
              const tokens = (n.preTokens != null && n.postTokens != null)
                ? ` (${Math.round(n.preTokens / 1000)}k → ${Math.round(n.postTokens / 1000)}k)`
                : '';
              return (
                <div className={styles.sdkNoticeBanner} key={`sdkc-${n.ts}`} role="status">
                  <span>{t('ui.sdkCompacted')}{tokens}</span>
                  <button
                    type="button"
                    className={styles.sdkNoticeBannerClose}
                    onClick={() => this._dismissSdkCompactNotice(n.ts)}
                  >×</button>
                </div>
              );
            })()}
            {/* Queued-message bubbles (Enter-while-busy). FIFO top→bottom; each row offers
                "send now" (interrupt + inject immediately) and remove. Server-authoritative:
                rows appear/disappear only via queue-state broadcasts. */}
            {this.state.queuedMessages.length > 0 && (
              <div className={styles.queueBubbleStack} role="status" aria-label={t('ui.chatInput.queueHint')}>
                {this.state.queuedMessages.map((item) => {
                  // Display-only projection: strip attachment path tokens / the UltraPlan
                  // template wrapper for the bubble; item.text itself stays byte-lossless
                  // for the edit path (summarizeQueuedPromptForDisplay).
                  const summary = summarizeQueuedPromptForDisplay(item.text, { customExperts: this.state.customUltraplanExperts });
                  const fileSrc = (path) => apiUrl(withViewParams(
                    `/api/file-raw?path=${encodeURIComponent(path)}`,
                    { project: this.props.viewProject || this.props.projectName, instance: this.props.viewInstance },
                  ));
                  return (
                  <div className={`${styles.queueBubble} ${item.status === 'dispatching' ? styles.queueBubbleDispatching : ''} ${item.restored ? styles.queueBubbleRestored : ''}`} key={item.id} aria-busy={item.status === 'dispatching'}>
                    {item.restored && (
                      <span
                        className={`${styles.queueBubbleRestoredChip} ${item.restoredUncertain ? styles.queueBubbleRestoredUncertain : ''}`}
                        title={t(item.restoredUncertain ? 'ui.chatInput.queueRestoredUncertain' : 'ui.chatInput.queueRestored')}
                      >{t(item.restoredUncertain ? 'ui.chatInput.queueRestoredUncertain' : 'ui.chatInput.queueRestored')}</span>
                    )}
                    {summary.isUltraplan && (
                      <span className={styles.queueBubbleTypeTagUltraplan}>[{t('ui.ultraplan')}]</span>
                    )}
                    {summary.attachments.length > 0 && (
                      <>
                        <span className={styles.queueBubbleAttachments}>
                          {summary.attachments.slice(0, QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS).map((att, idx) => att.isImage ? (
                            <QueueBubbleThumb key={`${item.id}-att-${idx}`} src={fileSrc(att.path)} name={att.name} path={att.path} />
                          ) : (
                            <span key={`${item.id}-att-${idx}`} className={styles.queueBubbleFileChip} title={att.path}>
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                              </svg>
                              <span className={styles.queueBubbleFileName}>{att.name}</span>
                            </span>
                          ))}
                        </span>
                        {/* The +k chip is a row-level sibling (not inside the clipped strip),
                            so it stays visible exactly when the strip overflows. */}
                        {summary.attachments.length > QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS && (
                          <span
                            className={styles.queueBubbleMoreChip}
                            title={summary.attachments.slice(QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS).map((a) => a.name).join('\n')}
                          >+{summary.attachments.length - QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS}</span>
                        )}
                      </>
                    )}
                    <span className={styles.queueBubbleText} title={summary.body || undefined}>{summary.body}</span>
                    <button
                      type="button"
                      className={styles.queueBubbleEdit}
                      aria-label={t('ui.chatInput.queueEdit')}
                      title={t('ui.chatInput.queueEdit')}
                      disabled={item.status === 'dispatching'}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => this._openQueueEdit(item)}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className={styles.queueBubbleRemove}
                      aria-label={t('ui.chatInput.queueRemove')}
                      title={t('ui.chatInput.queueRemove')}
                      disabled={item.status === 'dispatching'}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        if (item.status !== 'dispatching' && this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
                          this._inputWs.send(JSON.stringify({ type: 'queue-remove', id: item.id, project: this.props.viewProject || this.props.projectName, instanceKey: this.props.viewInstance || null }));
                        }
                      }}
                    >&times;</button>
                    <button
                      type="button"
                      className={styles.queueBubbleSendNow}
                      disabled={item.status === 'dispatching'}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => this._handleQueueSendNow(item)}
                    >{item.status === 'dispatching' ? t('ui.chatInput.queueDispatching') : t('ui.chatInput.queueSendNow')}</button>
                  </div>
                  );
                })}
              </div>
            )}
            {/* Task checklist HUD (Claude Code TaskCreate/TaskUpdate via hooks).
                Self-subscribes to taskStore; renders null when no tasks, so no
                cliMode gate is needed here (SDK mode never receives task_update). */}
            <TaskProgressHud />
            {/* Context compaction reminder bubble: appears when the threshold is reached, the current turn has ended, and the session is idle.
                Bubble form: absolutely positioned above the input via .composerAnchor, left edge aligned with the quick-settings star (not covering
                the input; absolutely positioned children do not count toward --input-stack-height, so the message area is not pushed up);
                PTY terminal layout (terminalVisible && !sdkMode, ChatInputBar returns null with no star to anchor to) → falls back to the old horizontal bar. */}
            {(() => {
              const composerHidden = terminalVisible && !this.props.sdkMode;
              const compactionBubble = (
                <ContextCompactionBar
                  bar={this.state.compactionBar}
                  busy={this.props.turnActive || this.props.isStreaming}
                  injecting={this.state.compactionBar ? this.state.compactionBar.status === 'injecting' : false}
                  visible={!this.state.compactionModalVisible}
                  fallback={composerHidden}
                  onConfirm={this._confirmCompaction}
                  onClose={() => this._deferCompaction('x')}
                  onExpire={this._onCompactionCountdownExpire}
                  onOpenSettings={() => this.setState({ compactionModalVisible: true })}
                />
              );
              // Always render ChatInputBar (it internally decides between the full input / suggestion chip / null based on terminalVisible),
              // never unmount it because of composerHidden — otherwise the suggestion chip is lost under the PTY terminal layout (review P1-3).
              // When composerHidden, the bubble uses the fallback old horizontal bar (document flow, counts toward --input-stack-height);
              // otherwise the bubble floats above the input via composerAnchor absolute positioning (not in document flow).
              return (
                <div className={composerHidden ? undefined : styles.composerAnchor}>
                  {compactionBubble}
                  <ChatInputBar
              inputRef={this._inputRef}
              inputEmpty={this.state.inputEmpty}
              inputSuggestion={this.state.inputSuggestion}
              terminalVisible={terminalVisible}
              sdkMode={this.props.sdkMode}
              slashMenuOpen={this.state.slashMenu.open && !terminalVisible && !this.props.isLocalLog}
              slashMenuGroups={slashMenuModel.groups}
              slashMenuActiveIndex={this.state.slashMenu.activeIndex}
              slashMenuLoading={slashMenuLoading}
              onSlashMenuHover={this.handleSlashMenuHover}
              onSlashMenuSelect={this.handleSlashMenuSelect}
              onSlashMenuClose={this._closeSlashMenu}
              onKeyDown={this.handleInputKeyDown}
              onChange={this.handleInputChange}
              onSend={this.handleInputSend}
              onStop={this.handleInputStop}
              onSuggestionClick={this.handleSuggestionToTerminal}
              onUploadPath={this.handleUploadPath}
              onAttachPath={(path, isDir) => this._addPendingImage(path, 'explorer', isDir)}
              presetItems={this.state.presetItems}
              onPresetSend={this.handlePresetSend}
              onOpenPresetModal={() => this.setState({ mobilePresetModalVisible: true })}
              onOpenScheduleModal={(this.props.cliMode && !this.props.isLocalLog && (this.props.viewProject || this.props.projectName))
                ? () => this.setState({ scheduleModalVisible: true })
                : null}
              onOpenCompactionSettings={() => this.setState({ compactionModalVisible: true })}
              compactionCount={(this.state.compactionItems || []).filter(i => i && i.enabled !== false).length}
              onOpenUltraPlan={this.state.agentTeamEnabled && this.props.cliMode
                ? (isMobile ? () => this.setState({ ultraplanModalOpen: true }) : () => this.setState({ ultraplanPopoverOpen: true }))
                : null}
              ultraplanPopover={(!isMobile && this.state.agentTeamEnabled && this.props.cliMode) ? {
                open: this.state.ultraplanPopoverOpen,
                onOpenChange: this._ultraplanPopoverOnOpenChange,
                overlayInnerStyle: ultraplanOverlayInnerStyle(this.state.ultraplanPopoverSize),
                content: (
                  <UltraplanPanel
                    variant={this.state.ultraplanVariant}
                    prompt={this.state.ultraplanPrompt}
                    files={this.state.ultraplanFiles}
                    customExperts={this.state.customUltraplanExperts}
                    expertOrder={this.state.ultraplanExpertOrder}
                    expertHidden={this.state.ultraplanExpertHidden}
                    onVariantChange={(v) => this.setState({ ultraplanVariant: v })}
                    onPromptChange={(p) => this.setState({ ultraplanPrompt: p })}
                    onSend={this._handleUltraplanSend}
                    onUpload={this._handleUltraplanUpload}
                    onPaste={this._handleUltraplanPaste}
                    onRemoveFile={this._handleUltraplanRemoveFile}
                    onClose={() => this.setState({ ultraplanPopoverOpen: false })}
                    onOpenManager={() => this.setState({ ultraplanManagerOpen: true })}
                    onOpenCustomEditor={this._openCustomUltraplanEditor}
                    onPreviewImage={(lb) => this.setState({ ultraplanLightbox: lb })}
                    onConfirmingChange={(open) => this.setState({ ultraplanConfirming: open })}
                    onSizeChange={(size) => this.setState({ ultraplanPopoverSize: size })}
                  />
                ),
              } : null}
              onClearContext={this.props.cliMode ? () => {
                Modal.confirm({
                  title: t('ui.chatInput.clearContextConfirm'),
                  okType: 'danger',
                  okText: t('ui.chatInput.clearContext'),
                  onOk: this._doClearContext,
                });
              } : null}
              onClearContextNow={this.props.cliMode ? this._doClearContext : null}
              isStreaming={uiStreaming}
              // Server turn truth keeps Stop visible through long tool runs (isStreaming
              // alone flickers off between streaming bursts). stopOptimistic preserves the
              // instant-hide feedback right after the user clicks Stop.
              turnActive={this.props.turnActive && !this.state.stopOptimistic}
              pendingImages={this.state.pendingImages}
              onRemovePendingImage={this._removePendingImage}
              pendingQuotes={this.state.pendingQuotes}
              onRemovePendingQuote={this._removePendingQuote}
              uploadingItems={this.state.uploadingItems}
              sendDeferred={this.state.sendDeferred}
              onUploadStart={this.handleUploadStart}
              onUploadEnd={this.handleUploadEnd}
              setContextBarSlot={this.props.setContextBarSlot}
              autoApproveSeconds={this.props.autoApproveSeconds}
              onAutoApproveChange={this.props.onAutoApproveChange}
              planAutoApproveSeconds={this.props.planAutoApproveSeconds}
              onPlanAutoApproveChange={this.props.onPlanAutoApproveChange}
              askAutoAnswerMinutes={this.props.askAutoAnswerMinutes}
              onAskAutoAnswerChange={this.props.onAskAutoAnswerChange}
              agentTeamEnabled={this.state.agentTeamEnabled}
              onResumeSession={this.props.isLocalLog ? null : this.props.onResumeSession}
              viewProject={this.props.viewProject}
              attachedSid={this.props.attachedSid}
              proxyChip={proxyChipNode}
              promptNavPopover={this._useComposerPromptNav() ? {
                open: this.state.promptNavOpen,
                onOpenChange: (open) => this.setState({ promptNavOpen: open }),
                content: this._buildUserPromptNav(),
                // Same avatar asset as the sidebar entry — keeps the "this is your prompts"
                // visual metaphor after the move into the composer.
                avatarSrc: this.props.userProfile?.avatar || defaultAvatarUrl,
              } : null}
              scheduleNavProps={(this._useComposerScheduleNav() && this.props.cliMode && !this.props.isLocalLog && (this.props.viewProject || this.props.projectName)) ? {
                project: this.props.viewProject || this.props.projectName || null,
                instance: this.props.viewInstance || null,
                onOpenTask: (taskId) => this.setState({ scheduleModalVisible: true, scheduleModalTaskId: taskId }),
              } : null}
            />
                </div>
              );
            })()}
            </div>
            {/* On pure phones the chip never renders, so this ProxyModal can never open — phones use
                the Mobile hamburger menu's fullscreen drawer. Mount this copy only for the PC/iPad
                input-bar chip, avoiding a duplicate always-mounted in-tab-order drawer on phones. */}
            {!(isMobile && !isPad) && (
            <ProxyModal
              open={this.state.proxyModalVisible}
              onClose={() => this.setState({ proxyModalVisible: false })}
              proxyProfiles={this.props.proxyProfiles}
              activeProxyId={this.props.activeProxyId}
              defaultConfig={this.props.defaultConfig}
              proxyRoles={this.props.proxyRoles}
              proxyOfficialDefault={this.props.proxyOfficialDefault}
              onProxyProfileChange={this.props.onProxyProfileChange}
              sdkMode={this.props.sdkMode}
            />
            )}
            <UltraPlanModal
              open={this.state.ultraplanModalOpen}
              variant={this.state.ultraplanVariant}
              prompt={this.state.ultraplanPrompt}
              files={this.state.ultraplanFiles}
              customExperts={this.state.customUltraplanExperts}
              expertOrder={this.state.ultraplanExpertOrder}
              expertHidden={this.state.ultraplanExpertHidden}
              onClose={() => this.setState({ ultraplanModalOpen: false })}
              onVariantChange={(v) => this.setState({ ultraplanVariant: v })}
              onPromptChange={(t) => this.setState({ ultraplanPrompt: t })}
              onSend={this._handleUltraplanSend}
              onUpload={this._handleUltraplanUpload}
              onPaste={this._handleUltraplanPaste}
              onRemoveFile={this._handleUltraplanRemoveFile}
              onOpenCustomEditor={this._openCustomUltraplanEditor}
              onOpenManager={() => this.setState({ ultraplanManagerOpen: true })}
              modalSize={this.state.ultraplanModalSize}
              onModalSizeChange={this._handleUltraplanModalSizeChange}
            />
            <CustomUltraplanEditModal
              open={this.state.customUltraplanEditOpen}
              initial={this.state.customUltraplanEditing}
              onSave={this._saveCustomUltraplanExpert}
              onDelete={this._deleteCustomUltraplanExpert}
              onClose={this._closeCustomUltraplanEditor}
            />
            <QueueEditModal
              open={!!this.state.queueEditParsed}
              parsed={this.state.queueEditParsed}
              customExperts={this.state.customUltraplanExperts}
              expertOrder={this.state.ultraplanExpertOrder}
              expertHidden={this.state.ultraplanExpertHidden}
              viewProject={this.props.viewProject || this.props.projectName}
              viewInstance={this.props.viewInstance}
              uploadFile={uploadFileAndGetPath}
              onSave={this._handleQueueEditSave}
              onClose={this._closeQueueEdit}
              onUpdatePreferences={this.props.onUpdatePreferences}
            />
            <UltraplanExpertManagerModal
              open={this.state.ultraplanManagerOpen}
              customExperts={this.state.customUltraplanExperts}
              order={this.state.ultraplanExpertOrder}
              hidden={this.state.ultraplanExpertHidden}
              onPersist={({ order, hidden }) => this._ultraplan.persistExpertLayout({ order, hidden })}
              onClose={() => this.setState({ ultraplanManagerOpen: false })}
            />
            {this.state.ultraplanLightbox && (
              <ImageLightbox
                src={this.state.ultraplanLightbox.src}
                alt={this.state.ultraplanLightbox.alt}
                zIndex={1200}
                onClose={() => this.setState({ ultraplanLightbox: null })}
              />
            )}
            </div>
          </div>
          {cliMode && onToggleTerminal && (
            <div
              className={styles.terminalToggle}
              onClick={onToggleTerminal}
              title={terminalVisible ? t('ui.collapseTerminal') : t('ui.expandTerminal')}
            >
              <svg viewBox="0 0 8 24" width="8" height="24">
                {terminalVisible
                  ? <path d="M4 8 L7 12 L4 16" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
                  : <path d="M4 8 L1 12 L4 16" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
                }
              </svg>
            </div>
          )}
          {/* Right-side terminal container (shared by both modes): divider + container.
              SDK mode renders the scratchOnly sub-terminal inside (no main-PTY area /
              toolbar); PTY mode renders the full TerminalPanel. terminalVisible is
              scratchOpen (App state) in SDK mode.
              Suppressed on the whole Mobile tree (phone + iPad — main.jsx splits on
              isMobile) in BOTH modes: in SDK mode it would double-mount the same
              (id, cwd) scratch PTYs against the Mobile overlay panel; in PTY mode the
              hidden embedded copy measures its own (zoom-scaled, ~1.67x taller)
              container and its sendResize would win over the visible overlay panel's
              on the shared /ws/terminal. The overlay is the only mobile host. */}
          {terminalVisible && !isMobile && (
            <>
              <div className={styles.vResizer} onMouseDown={this.handleSplitMouseDown} />
              <div className={styles.terminalPanelWrap} data-workspace-panel style={{ width: terminalWidth }} data-drop-zone="chat">
                {/* 与聊天区同属 'chat' 响应区,一起激活、行为一致(落入聊天 pendingImages) */}
                <div className={styles.dropZoneMask} aria-hidden="true">{t('ui.dragDropHint')}</div>
                {this.props.sdkMode ? (
                  <TerminalPanel scratchOnly scratchOpen={terminalVisible} viewProject={this.props.viewProject} viewInstance={this.props.viewInstance} />
                ) : (
                <TerminalPanel claudeSettings={this.props.claudeSettings} preferences={this.props.preferences} onUpdatePreferences={this.props.onUpdatePreferences} onUpdateClaudeSettings={this.props.onUpdateClaudeSettings} onEditorOpen={(sessionId, filePath) => {
                  this.setState({
                    editorSessionId: sessionId,
                    editorFilePath: filePath,
                    currentFile: filePath,
                    currentGitDiff: null,
                    scrollToLine: null,
                    fileVersion: (this.state.fileVersion || 0) + 1,
                  });
                }} onFilePath={(path) => {
                  // 加入 pendingImages，在终端 Enter 时统一注入 PTY
                  this._addPendingImage(path, 'terminal');
                }}
                pendingImages={this.state.pendingImages}
                onRemovePendingImage={this._removePendingImage}
                onClearPendingImages={this._clearPendingImages}
                modelName={this._reqScanCache?.modelName}
                getChatScroller={() => this._getScrollContainer()}
                onClearContextOptimistic={this.props.onClearContextOptimistic}
                setContextBarSlot={this.props.setContextBarSlot}
                autoApproveSeconds={this.props.autoApproveSeconds}
                onAutoApproveChange={this.props.onAutoApproveChange}
                planAutoApproveSeconds={this.props.planAutoApproveSeconds}
                onPlanAutoApproveChange={this.props.onPlanAutoApproveChange}
                askAutoAnswerMinutes={this.props.askAutoAnswerMinutes}
                onAskAutoAnswerChange={this.props.onAskAutoAnswerChange}
                isStreaming={uiStreaming}
                onResumeSession={this.props.isLocalLog ? null : this.props.onResumeSession}
                viewProject={this.props.viewProject}
                viewInstance={this.props.viewInstance}
                attachedSid={this.props.attachedSid}
                />
                )}
              </div>
            </>
          )}

        </WorkspaceSplit>
      </div>
      <TeamModal session={this.state.teamModalSession} requests={this.props.requests} mainAgentSessions={this.props.mainAgentSessions} collapseToolResults={this.props.collapseToolResults} expandThinking={this.props.expandThinking} showFullToolContent={this.props.showFullToolContent} userProfile={this.props.userProfile} onViewRequest={this.props.onViewRequest} isHistoryLog={this._getIsHistoryLog()} lang={this.props.lang} onClose={() => this.setState({ teamModalSession: null })} />
      <WorkflowRunsModal run={this.state.workflowModalRun} onClose={() => this.setState({ workflowModalRun: null })} />
      <UserPromptsModal open={this.state.userPromptsModalOpen} requests={this.props.requests} onClose={() => this.setState({ userPromptsModalOpen: false })} />
      <PresetModal open={this.state.mobilePresetModalVisible} onClose={() => this.setState({ mobilePresetModalVisible: false })} items={this.state.presetItems} onItemsChange={(items) => this.setState({ presetItems: items })} onSavePresets={(payload) => { if (this.props.onUpdatePreferences) this.props.onUpdatePreferences(payload); }} />
      {/* Context compaction settings panel (ChatView host, shared by desktop/mobile); autoCompactThreshold comes from the SDK snapshot.
          items already carry stable ids (_loadPresets content addressing); save/sort strips runtime ids before persisting. */}
      <CompactionSettingsModal
        open={this.state.compactionModalVisible}
        onClose={() => this.setState({ compactionModalVisible: false })}
        items={this.state.compactionItems || []}
        onItemsChange={(items) => this.setState({ compactionItems: items })}
        onSave={(payload) => { const fn = this.props.onUpdatePreferences; if (fn) fn(payload); }}
        autoCompactThreshold={(this._compactionSdkUsage && this._compactionSdkUsage.usage && this._compactionSdkUsage.usage.autoCompactThreshold) || null}
      />
      <ScheduleTaskModal
        open={this.state.scheduleModalVisible}
        onClose={() => this.setState({ scheduleModalVisible: false, scheduleModalTaskId: null })}
        project={this.props.viewProject || this.props.projectName || null}
        instance={this.props.viewInstance || null}
        serverTimezone={this.props.serverTimezone || null}
        onResumeSession={this.props.isLocalLog ? null : this.props.onResumeSession}
        initialTaskId={this.state.scheduleModalTaskId}
      />
      {this._renderSelectionQuotePopup()}
    </>);
  }
}

export default ChatView;

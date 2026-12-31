import React from 'react';
import { lazy, Suspense } from 'react';
import { ConfigProvider, Layout, theme, Modal, Button, Checkbox, Alert, message, Tooltip, Popconfirm, Select } from 'antd';
import { UploadOutlined, DeleteOutlined, ReloadOutlined, SwapOutlined } from '@ant-design/icons';
import AppBase, { styles } from './AppBase';
import Loading from './components/common/Loading';
import { isMobile, isElectron, setViewMode } from './env';
import AppHeader from './components/dashboard/AppHeader';
import RequestList from './components/dashboard/RequestList';
import DetailPanel from './components/dashboard/DetailPanel';
import ChatView from './components/chat/ChatView';
import ApprovalModal from './components/approval/ApprovalModal';
import { TerminalWsProvider } from './components/terminal/TerminalWsContext';
import { SdkContextUsageProvider } from './components/dashboard/SdkContextUsageProvider';
import TerminalPanel from './components/terminal/TerminalPanel';
import PanelResizer from './components/common/PanelResizer';
import OpenFolderIcon from './components/common/OpenFolderIcon';
import CountryFlag from './components/common/CountryFlag';
import UsageWindowPill from './components/dashboard/UsageWindowPill';
import { extractLatestPlanUsage } from './utils/rateLimitParser';
import { setViewScope } from './utils/viewScope';
import { isHiddenStreamUpdate } from './utils/viewChannelState';
import { t } from './i18n';
import { reportSwallowed } from './utils/errorReport';
import { filterRelevantRequests, visibleRequests, findPrevMainAgentTimestamp } from './utils/helpers';
import { formatSize } from './utils/formatters';
import { isMainAgent } from '@ccv/core/contentFilter';
import { classifyRequest } from '@ccv/core/requestType';
import { apiUrl } from './utils/apiUrl';
import { BLUR_MASK_STYLE } from './utils/modalMask';
import UpdateModal from './components/update/UpdateModal';
import RestartOverlay from './components/update/RestartOverlay';
import { restartPollDecision } from './utils/updateProgress';
import { isProxyMode } from './utils/isProxyMode';

// 代理重试面板（配置+统计融合）：懒加载
const ProxyStatsModal = lazy(() => import('./components/proxy-stats/ProxyStatsModal'));

// Agent-Loop analysis timeline: lazy-loaded (only mounted when the user opens it).
const AgentLoopModal = lazy(() => import('./components/agentloop/AgentLoopModal'));
import { AgentLoopButton } from './components/agentloop/AgentLoopButton';

// Lightweight error boundary for the unified proxy page modal.
class ProxyPageErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(error) { reportSwallowed('proxyPage.errorBoundary', error); }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '100%', gap: 12 }}>
          <span style={{ color: 'var(--text-tertiary)' }}>Something went wrong</span>
          <Button size="small" onClick={() => { this.setState({ hasError: false }); this.forceUpdate(); }}>Retry</Button>
        </div>
      );
    }
    return this.props.children;
  }
}

class App extends AppBase {
  constructor(props) {
    super(props);
    // Desktop-only state
    Object.assign(this.state, {
      leftPanelWidth: 380,
      terminalVisible: true,
      // SDK 模式:Header「终端」按钮切换的多 tab scratch 子终端(无主 PTY)。与 terminalVisible 独立。
      // Persisted (global ccv_ panel-open pattern, same as ccv_fileExplorerOpen): a
      // refresh must restore the open/closed state instead of always starting closed.
      scratchOpen: (() => { try { return localStorage.getItem('ccv_scratchOpen') === 'true'; } catch { return false; } })(),
      proxyStatsVisible: false,
      // Agent-Loop analysis modal open state — the modal is lazy-rendered only when open.
      agentLoopOpen: false,
      currentTab: 'context',
      pendingCacheHighlight: null,
      contextBarSlot: null, // DOM slot registered by TerminalPanel toolbar / ChatInputBar bottom button area; AppHeader renders the usage pill bar there via createPortal
      planUsage: null, // Plan usage snapshot (OAuth only): auto-follows the latest response, updates only when requests reference changes and the parsed value differs (see componentDidUpdate)
      installMethod: null, // 'electron' | 'brew' | 'npm' | 'pnpm'
      updateJob: { status: 'idle', error: null },
      restarting: false,
      restartError: null,
      restartOverlaySlow: false, // flips once the restart outlives the ~2min expectation, switching the overlay copy
    });
    this.appHeaderRef = React.createRef();
    this._getTokenStatsContent = (closeParent) => this.appHeaderRef.current?.renderTokenStats?.(closeParent) ?? null;
  }

  // Check if a non-built-in proxy is active.
  _checkProxyActive() {
    return isProxyMode(this.state.activeProxyId, this.state.defaultConfig);
  }

  // SDK scratch terminal open/closed — persist (global ccv_ panel-open pattern)
  // so a refresh restores it instead of resetting to closed. Mirrors
  // ChatView._setFileExplorerOpen/_setGitChangesOpen.
  _setScratchOpen = (open) => {
    try { localStorage.setItem('ccv_scratchOpen', String(!!open)); } catch {}
    this.setState({ scratchOpen: !!open });
  };

  // Child components (TerminalPanel / ChatInputBar) register the usage-bar slot DOM via ref callback;
  // when terminalVisible toggles, old slot unregisters (ref(null)) → new slot registers (ref(el)),
  // and AppHeader responds to the prop change by relocating the portal.
  // Guards: 1) skip disconnected DOM nodes (defense against transient race); 2) skip setState when reference is unchanged (avoid render loop).
  setContextBarSlot = (el) => {
    if (el && !el.isConnected) return;
    if (el === this.state.contextBarSlot) return;
    this.setState({ contextBarSlot: el });
  };

  // The server owns the release metadata and update job; the client only triggers actions.
  openUpdateModal = async () => {
    this.setState({ updateModalVisible: true, installMethod: null, restartError: null });
    try {
      const [infoRes, jobRes] = await Promise.all([fetch(apiUrl('/api/version-info')), fetch(apiUrl('/api/update/status'))]);
      const info = await infoRes.json();
      this.setState({ installMethod: info.installMethod || 'npm', updateProcessId: info.processId, canRestart: info.canRestart === true });
      if (jobRes.ok) this._applyUpdateJob(await jobRes.json());
    } catch (err) { reportSwallowed('update.open', err); this.setState({ updateJob: { status: 'error', error: err.message } }); }
  };

  _applyUpdateJob = (data) => {
    if (!data?.status) return;
    if (data.updatedAt && this.state.updateJob?.updatedAt && data.updatedAt < this.state.updateJob.updatedAt) return;
    const patch = { updateJob: data };
    if (data.status === 'latest' || data.status === 'available') patch.updateInfo = data.status === 'latest' ? null : { type: 'major', version: data.version };
    this.setState(patch);
  };

  checkUpdate = async () => {
    this.setState({ updateJob: { ...this.state.updateJob, status: 'checking', error: null } });
    try {
      const res = await fetch(apiUrl('/api/update/check'), { method: 'POST' });
      const data = await res.json();
      this._applyUpdateJob(res.ok ? data : { status: 'error', error: data.error || `HTTP ${res.status}`, errorCode: data.errorCode || data.code });
    } catch (err) { this.setState({ updateJob: { status: 'error', error: err.message } }); }
  };

  startUpdate = async ({ force = false } = {}) => {
    this.setState({ updateJob: { ...this.state.updateJob, status: this.state.updateJob.version ? 'downloading' : 'checking', error: null } });
    try {
      const res = await fetch(apiUrl('/api/update/start'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      const data = await res.json();
      this._applyUpdateJob(res.ok ? data : { status: 'error', error: data.error || `HTTP ${res.status}`, errorCode: data.errorCode || data.code });
    } catch (err) { this.setState({ updateJob: { status: 'error', error: err.message } }); }
  };

  restartForUpdate = async () => {
    this.setState({ restarting: true, restartError: null, restartOverlaySlow: false });
    try {
      const res = await fetch(apiUrl('/api/update/restart'), { method: 'POST' });
      if (!res.ok) {
        const data = await res.json();
        this.setState({ restarting: false, restartOverlaySlow: false, restartError: data.error || t('ui.update.restartFailed') });
        return;
      }
      const deadline = Date.now() + 16 * 60 * 1000;
      const slowDeadline = Date.now() + 2 * 60 * 1000;
      while (Date.now() < deadline) {
        if (!this.state.restartOverlaySlow && Date.now() > slowDeadline) this.setState({ restartOverlaySlow: true });
        await new Promise(resolve => setTimeout(resolve, 500));
        try {
          const info = await fetch(apiUrl('/api/version-info'), { cache: 'no-store', signal: AbortSignal.timeout(3000) }).then(r => r.ok ? r.json() : null);
          const decision = restartPollDecision({ info, previousProcessId: this.state.updateProcessId, targetVersion: this.state.updateJob.version });
          if (decision === 'reload') { window.location.reload(); return; }
          if (decision === 'restored') {
            try {
              const stateRes = await fetch(apiUrl('/api/update/status'), { signal: AbortSignal.timeout(3000) });
              if (stateRes.ok) this._applyUpdateJob(await stateRes.json());
            } catch { /* The fallback process may still be starting. */ }
            this.setState({ restarting: false, restartOverlaySlow: false, restartError: t('ui.update.restartFailed') });
            return;
          }
        } catch { /* Expected while the old process is shutting down. */ }
      }
      throw new Error(t('ui.update.restartTimeout'));
    } catch (err) { this.setState({ restarting: false, restartOverlaySlow: false, restartError: err.message }); }
  };

  shouldComponentUpdate(nextProps, nextState) {
    // React still commits the latest snapshot. Switching back renders it even
    // if the stream has gone quiet, without remounting the composer.
    return nextProps !== this.props || !isHiddenStreamUpdate(this.state, nextState);
  }

  // 套餐用量:额度搭车在常规 Claude 响应头(anthropic-ratelimit-unified-*)上，SSE 已把最新响应
  // 喂进 requests，故无需独立请求/手动刷新——pill 自动跟随最新响应。仅在「有新响应」(requests 引用变化)
  // 时重算;解析值未变则不 setState，避免流式期间多余重渲染。
  // 注意:开关以「响应里是否解析出套餐用量」为准,不再用首请求的 authType 卡死——unified 头本身即证明是订阅账号,
  // 避免第一条请求碰巧未带 Authorization(走 x-api-key/Unknown) 时永久压住 pill。
  componentDidUpdate(prevProps, prevState) {
    if (super.componentDidUpdate) super.componentDidUpdate(prevProps, prevState);
    // Mirror the current view scope into the module singleton so withViewParams' instance
    // fallback (and any non-React reader) resolves the same scope the UI is showing. Written
    // every update (cheap; setViewScope only touches the 4 keys) so it can never go stale.
    setViewScope({
      projectName: this.state.projectName,
      viewedProject: this.state.viewedProject,
      viewedInstance: this.state.viewedInstance,
      boundInstance: this._boundInstance,
    });
    this._syncDetailFetch(prevState);
    if (this._isLocalLog) return;
    const reqs = this.state.requests;
    if (!reqs || reqs.length === 0) return;
    // 无新响应且已有快照 → 跳过(extractLatestPlanUsage 从尾部命中，通常 O(1))。
    if (prevState && prevState.requests === reqs && this.state.planUsage) return;
    const pu = extractLatestPlanUsage(reqs);
    if (!pu) return;
    const sig = JSON.stringify(pu);
    if (sig === this._planUsageSig) return; // 值未变，避免重复 setState/重渲染
    this._planUsageSig = sig;
    this.setState({ planUsage: pu });
  }

  componentDidMount() {
    super.componentDidMount();
    // Seed the view-scope singleton on mount (componentDidUpdate doesn't fire for the
    // initial render) — same payload as the per-update mirror above.
    setViewScope({
      projectName: this.state.projectName,
      viewedProject: this.state.viewedProject,
      viewedInstance: this.state.viewedInstance,
      boundInstance: this._boundInstance,
    });
    // Electron：模式切换只跟随右上角开关（device mode 状态），不随窗口宽度变化；挂载时按当前状态对齐。
    // 浏览器：窗口 < 600px 时弹框提示切换到侧边栏(pad)模式。
    const inElectronTab = typeof window !== 'undefined' && !!window.tabBridge;
    if (inElectronTab) {
      this._onDeviceMode = (on) => {
        const target = on ? 'pad' : 'pc';
        if (localStorage.getItem('ccv_viewMode') !== target) setViewMode(target);
      };
      this._disposeDeviceMode = window.tabBridge.onDeviceModeChange?.(this._onDeviceMode);
      window.tabBridge.requestDeviceMode?.();
      return;
    }
    this._mqlNarrow = window.matchMedia('(max-width: 600px)');
    this._modeSwitchDialog = null;
    this._onNarrowChange = (e) => {
      if (e.matches) {
        this._modeSwitchDialog = Modal.confirm({
          title: t('ui.modeSwitchTitle'),
          content: t('ui.modeSwitchToSidebar'),
          okText: t('ui.ok'),
          onOk: () => { this._modeSwitchDialog = null; setViewMode('pad'); },
          onCancel: () => { this._modeSwitchDialog = null; },
        });
      } else if (this._modeSwitchDialog) {
        this._modeSwitchDialog.destroy();
        this._modeSwitchDialog = null;
      }
    };
    this._mqlNarrow.addEventListener('change', this._onNarrowChange);
  }

  componentWillUnmount() {
    if (this._disposeDeviceMode) { this._disposeDeviceMode(); this._disposeDeviceMode = null; }
    if (this._mqlNarrow) {
      this._mqlNarrow.removeEventListener('change', this._onNarrowChange);
    }
    if (this._modeSwitchDialog) {
      this._modeSwitchDialog.destroy();
      this._modeSwitchDialog = null;
    }
    super.componentWillUnmount();
  }

  // ─── PC 专属方法 ───────────────────────────────────────

  handleViewRequest = (index) => {
    this.setState({ viewMode: 'raw', selectedIndex: index, scrollCenter: true });
  };

  // ─── Wire v3 (V3.S3b): on-demand detail fetch ─────────────────────────
  // Driven from componentDidUpdate so EVERY selection path (click, keyboard,
  // cache-msg navigation, chat jump-back) funnels through one fetch. A row's
  // live upgrade (placeholder→completed / classification correction) replaces
  // its object in v2Rows, which changes the signature and refreshes the open
  // detail. Rapid row switching aborts the in-flight fetch.
  _detailRowSig(row) {
    return row ? `${row.sessionId}\x00${row.seq}\x00${row.inProgress ? 1 : 0}\x00${row.status ?? ''}` : null;
  }

  _syncDetailFetch(prevState) {
    const source = this._listSource();
    if (source === this.state.requests) {
      if (this.state.detailEntry || this.state.detailLoading || this.state.detailError) {
        this.setState({ detailEntry: null, detailPrevMain: null, detailLoading: false, detailError: null });
      }
      this._detailSig = null;
      return;
    }
    const filtered = visibleRequests(source, this.state.showAll);
    const row = this.state.selectedIndex != null ? filtered[this.state.selectedIndex]?._v3Row : null;
    const sig = this._detailRowSig(row);
    if (sig === this._detailSig) return;
    this._detailSig = sig;
    if (this._detailAbort) { this._detailAbort.abort(); this._detailAbort = null; }
    if (!row) {
      this.setState({ detailEntry: null, detailPrevMain: null, detailLoading: false, detailError: null });
      return;
    }
    const ctrl = new AbortController();
    this._detailAbort = ctrl;
    this.setState({ detailLoading: true, detailError: null });
    // Same-name fix (2026-10-07): the entry's project is the VIEWED project (whose session pool
    // the row came from), NOT necessarily the bound projectName. With multiple/parallel projects
    // (viewed ≠ bound), using projectName builds v2:<boundProject>/<otherProjectSid> → 404.
    const detailProject = this.state.viewedProject || this.state.projectName;
    const file = `v2:${detailProject}/${row.sessionId}`;
    fetch(apiUrl(`/api/v2-entry?file=${encodeURIComponent(file)}&seq=${row.seq}&sid=${encodeURIComponent(row.sessionId)}`), { signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        this.setState({ detailLoading: false, detailError: null, detailEntry: data.entry || null, detailPrevMain: data.prevMain || null });
      })
      .catch((e) => {
        if (e && e.name === 'AbortError') return; // benign: user switched rows
        reportSwallowed('v3.detail-fetch', e);
        if (!ctrl.signal.aborted) this.setState({ detailLoading: false, detailEntry: null, detailPrevMain: null, detailError: String((e && e.message) || e) });
      });
  }

  handleDetailRetry = () => {
    this._detailSig = null; // force refetch of the same row
    this._syncDetailFetch(this.state);
  };

  handleViewInChat = () => {
    this.setState(prev => {
      // Wire v3: selection indexes into the ACTIVE list source (metadata rows
      // when flagged) — prev.requests would desynchronize the two shapes.
      const source = this._listSource();
      const filteredRequests = visibleRequests(source, prev.showAll);
      const selectedReq = filteredRequests[prev.selectedIndex];
      if (!selectedReq) return null;
      let targetTs = null;
      if (isMainAgent(selectedReq) && selectedReq.timestamp) {
        targetTs = selectedReq.timestamp;
      } else {
        const cls = selectedReq._v3Row?.typeTag || classifyRequest(selectedReq);
        if ((cls.type === 'SubAgent' || cls.type === 'Teammate') && selectedReq.timestamp) {
          targetTs = selectedReq.timestamp;
        } else {
          const idx = source.indexOf(selectedReq);
          if (idx >= 0) {
            targetTs = findPrevMainAgentTimestamp(source, idx);
          }
        }
        if (!targetTs) {
          message.info(t('ui.cannotMap'));
        }
      }
      return { viewMode: 'chat', chatScrollToTs: targetTs };
    });
  };

  handleToggleProxyStats = () => {
    this.setState(prev => ({
      proxyStatsVisible: !prev.proxyStatsVisible,
    }));
  }

  // Open/close the Agent-Loop analysis modal and toggle the full-history (limit=0)
  // cold load while it's open. Single handler used by both the network-mode
  // request-list entry and the local-log nav entry.
  handleAgentLoopOpenChange = (open) => {
    this.setState({ agentLoopOpen: !!open });
    if (this._setAgentLoopFullLoad) this._setAgentLoopFullLoad(!!open);
  }

  handleToggleViewMode = () => {
    this.setState(prev => {
      const newMode = prev.viewMode === 'raw' ? 'chat' : 'raw';
      // 切换视图模式时关闭代理统计视图（否则 showProxyStats 仍占主内容区，网络视图看不到）
      const closeProxyStats = { proxyStatsVisible: false };
      // Wire v3 (review P1-5): selectedIndex indexes the ACTIVE list source
      // (adapted rows when flagged) — prev.requests would mis-select.
      const source = this._listSource();
      if (newMode === 'raw') {
        if (prev.selectedIndex === null) {
          const filtered = visibleRequests(source, prev.showAll);
          return {
            viewMode: newMode,
            selectedIndex: filtered.length > 0 ? filtered.length - 1 : null,
            scrollCenter: true,
            ...closeProxyStats,
          };
        }
        return { viewMode: newMode, scrollCenter: true, ...closeProxyStats };
      }
      const filtered = visibleRequests(source, prev.showAll);
      const selectedReq = prev.selectedIndex != null ? filtered[prev.selectedIndex] : null;
      if (selectedReq) {
        let targetTs = null;
        if (isMainAgent(selectedReq) && selectedReq.timestamp) {
          targetTs = selectedReq.timestamp;
        } else {
          const cls = selectedReq._v3Row?.typeTag || classifyRequest(selectedReq);
          if ((cls.type === 'SubAgent' || cls.type === 'Teammate') && selectedReq.timestamp) {
            targetTs = selectedReq.timestamp;
          } else {
            const idx = source.indexOf(selectedReq);
            if (idx >= 0) {
              targetTs = findPrevMainAgentTimestamp(source, idx);
            }
            if (!targetTs) {
              message.info(t('ui.cannotMap'));
            }
          }
        }
        return { viewMode: newMode, chatScrollToTs: targetTs, ...closeProxyStats };
      }
      return { viewMode: newMode, chatScrollToTs: null, ...closeProxyStats };
    }, () => {
      if (this.state.viewMode === 'chat' && this.state.terminalVisible && this.state.cliMode && !this.state.sdkMode && !isMobile) {
        requestAnimationFrame(() => {
          const ta = document.querySelector('.xterm-helper-textarea');
          if (ta) ta.focus();
        });
      }
    });
  };

  handleTabChange = (key) => {
    this.setState({ currentTab: key });
  };

  handleCacheHighlightDone = () => { this.setState({ pendingCacheHighlight: null }); };

  handleNavigateCacheMsg = (msgIdx) => {
    const filteredRequests = visibleRequests(this._listSource(), this.state.showAll);
    let targetIdx = -1;
    for (let i = filteredRequests.length - 1; i >= 0; i--) {
      if (isMainAgent(filteredRequests[i])) { targetIdx = i; break; }
    }
    if (targetIdx < 0) return;
    this.setState({ selectedIndex: targetIdx, scrollCenter: true, currentTab: 'kv-cache-text', pendingCacheHighlight: { msgIdx, key: Date.now() } });
  };

  handleResize = (clientX) => {
    const container = this.mainContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const newWidth = Math.max(250, Math.min(800, clientX - rect.left));
    if (newWidth !== this.state.leftPanelWidth) this.setState({ leftPanelWidth: newWidth });
  };

  // ─── 文件处理 & 拖拽 ────────────────────────────────────

  handleLoadLocalJsonlFile = () => {
    const input = document.createElement('input');
    input.type = 'file';
    // v2 sessions are folders; a `.zip` round-trips through the server (which
    // unpacks + rebuilds it), while a legacy `.jsonl` stays on the pure
    // client-side path as the v1 escape hatch.
    input.accept = '.zip,.jsonl';
    input.multiple = true;
    input.onchange = (e) => {
      const files = Array.from(e.target.files);
      if (files.length === 0) return;
      const totalSize = files.reduce((s, f) => s + f.size, 0);
      if (totalSize > 500 * 1024 * 1024) {
        message.error(t('ui.fileTooLarge'));
        return;
      }
      this.setState({ fileLoading: true, fileLoadingCount: 0 });

      // Both a legacy .jsonl file and the server's rebuilt v2 stream use the
      // same `\n---\n`-delimited raw-entry wire format.
      const parseRawStream = (text) => text.split('\n---\n')
        .filter(line => line.trim())
        .map(entry => { try { return JSON.parse(entry); } catch { return null; } })
        .filter(Boolean);

      // Incrementally parse the '\n---\n' rebuild off res.body so a large session
      // (the server may rebuild a v2 folder into a multi-GB v1 stream) never has
      // to fit in one JS string — `await res.text()` throws RangeError past V8's
      // ~512MB string cap, exactly for the big sessions this transport targets.
      const parseReadableStream = async (res) => {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const entries = [];
        let buf = '';
        const drain = (last) => {
          let idx;
          while ((idx = buf.indexOf('\n---\n')) !== -1) {
            const piece = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 5);
            if (piece) { try { entries.push(JSON.parse(piece)); } catch { /* skip malformed */ } }
          }
          if (last) { const tail = buf.trim(); if (tail) { try { entries.push(JSON.parse(tail)); } catch { /* skip */ } } }
        };
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          drain(false);
        }
        buf += decoder.decode();
        drain(true);
        return entries;
      };

      const loadZip = (file) => fetch(apiUrl('/api/upload-log-zip'), { method: 'POST', body: file })
        .then(async (res) => {
          if (!res.ok) {
            let code = '';
            try { code = (await res.json())?.code || ''; } catch { /* non-JSON error body */ }
            const err = new Error(`upload-log-zip ${res.status} ${code}`);
            err.httpStatus = res.status;
            err.serverCode = code; // TOO_LARGE / ZIP_BOMB / INVALID_ZIP / NOT_V2
            throw err;
          }
          // Prefer streaming; fall back to text() where res.body is unavailable.
          return res.body ? parseReadableStream(res) : parseRawStream(await res.text());
        });

      // Promisified FileReader so the legacy path can be awaited alongside the
      // async zip uploads under one completion gate (the old readCount barrier
      // only counted FileReader.onload — a zip-only pick would hang forever).
      const loadJsonl = (file) => new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (ev) => { try { resolve(parseRawStream(ev.target.result)); } catch (err) { reportSwallowed('upload.jsonl.parse', err); resolve([]); } };
        reader.onerror = () => { reportSwallowed('upload.jsonl.read', reader.error); resolve([]); };
        reader.readAsText(file);
      });

      let hadError = false;
      Promise.all(files.map((file) => {
        const isZip = /\.zip$/i.test(file.name);
        return (isZip ? loadZip(file) : loadJsonl(file))
          .then((entries) => ({ name: file.name, entries }))
          .catch((err) => {
            hadError = true;
            reportSwallowed('upload.zip', err);
            // A ZIP_BOMB (valid session, too big when expanded) and a hard 413
            // are both "too large"; other 400s are malformed/not-a-v2-session.
            const tooLarge = err?.httpStatus === 413 || err?.serverCode === 'TOO_LARGE' || err?.serverCode === 'ZIP_BOMB';
            const key = tooLarge ? 'ui.uploadZipTooLarge'
              : err?.httpStatus === 400 ? 'ui.uploadZipInvalid'
              : 'ui.uploadZipFailed';
            message.error(t(key, { name: file.name }));
            return { name: file.name, entries: [] };
          });
      })).then((results) => {
        const allEntries = [];
        const fileNames = [];
        for (const r of results) {
          if (r.entries.length) { allEntries.push(...r.entries); fileNames.push(r.name); }
        }
        // When everything failed we already showed a per-file error toast; skip
        // _finishLocalLoad's redundant "no logs" toast and just reset the state.
        if (!allEntries.length && hadError) { this.setState({ fileLoading: false, fileLoadingCount: 0 }); return; }
        this._finishLocalLoad(allEntries, fileNames);
      });
    };
    input.click();
  };

  // 拖拽上传（_isInternalDrag/_onDragOver/_onDragLeave/_onDrop/handleUploadPathsConsumed）
  // 与默认分发逻辑已上提到 AppBase；App 用基类默认行为（全落 pendingUploadPaths），无需 override。

  // ─── PC 渲染 ──────────────────────────────────────────

  render() {
    const { filteredRequests, deepRequests, selectedRequest, fileLoading, fileLoadingCount, mainAgentSessions, viewMode, shards, shardLoading, shardPrependCount } = this.renderPrepare();
    // 日志弹窗：是否正在查看「非活动项目」。此时 v1 迁移按钮/横幅需隐藏（迁移只作用于活动项目）。
    const logsViewingOther = !!(this.state.logViewProject && this.state.logViewProject !== this.state.currentProject);
    // 「仅展示当前会话」锁定：把传给 ChatView 的会话切到「以 pin 会话结尾」，
    // 让 pin 会话从 ChatView 视角即最后一个会话（LR 卡片 / 审批 modal 等既有逻辑原样可用）。
    const { sessions: displaySessions, upperBoundTs: sessionUpperBoundTs } = this._displaySessionsFor(mainAgentSessions);
    const { selectedIndex, leftPanelWidth, currentTab } = this.state;
    const prefs = this._prefValues();
    // Same-name file-tree fix (2026-10-07): the instance the file explorer (and other
    // view-scoped readers) should scope to. Read straight from React state (immediate this
    // render) — the module singleton is for non-React readers (withViewParams), not for the
    // App's own render, which must not depend on a mount/update-time mirror.
    const viewInstanceForChat = this.state.viewedInstance
      || ((this.state.viewedProject || this.state.projectName) === this.state.projectName
          ? (this.state.boundInstance || this._boundInstance || null)
          : null);

    // 工作区选择器模式
    if (this.state.workspaceMode) {
      return this.renderWorkspaceMode();
    }

    // 代理重试统计面板（内嵌就地切换视图）：在主内容区渲染，保留完整 AppHeader。
    // 不用独立 Layout——否则 AppHeader 拿不到完整 props（主题/视图模式等按钮失效）。

    // 单条 /ws/terminal 的开启条件:非本地日志查看即开(SDK 模式也连)。
    // (历史:合并前 ChatView 的 _inputWs 始终连;v1.6.226 一度绑到 cliMode || terminalVisible,
    // 在 mobile 隐藏终端 / web-only 浏览等场景下 hook bridge / PTY 提交全失败,触发"请求未送达"toast。
    // 回退到与合并前 _inputWs 始终连等价的语义。SDK 模式曾排除在外——那是 latent issue:
    // sdk-user-message / 审批三态全走这条 WS,断开后 web UI 发不出消息。现已恢复;
    // PTY 专属消息(input/resize/resync)由 server 侧 isSdkMode guard no-op 兜底。)
    const wsOpen = !this._isLocalLog;
    const isElectronTab = typeof window !== 'undefined' && !!window.tabBridge;

    return (
      <ConfigProvider theme={this.themeConfig}>
        {/* viewedProject: multi-PTY attach scope — the shared terminal stream
            follows the VIEWED project (chip switch), not the last-spawned one. */}
        <TerminalWsProvider open={wsOpen} viewedProject={this.state.viewedProject || this.state.projectName || null} viewedInstance={viewInstanceForChat}>
        <SdkContextUsageProvider
          enabled={!this._isLocalLog && this.state.sdkMode && !this.state.attachedSid}
          viewProject={this.state.viewedProject || this.state.projectName || null}
          viewInstance={viewInstanceForChat}
          clearVersion={this.state.sdkContextClearVersion}
          locked={this.state.contextBarLocked}
          optimistic={this.state.contextBarOptimistic}
        >
        <ApprovalModal
          enabled={this.state.approvalPrefs.modalEnabled}
          soundEnabled={this.state.approvalPrefs.soundEnabled}
          voicePackPrefs={this.state.approvalPrefs.voicePack}
          approvalGlobal={this.state.approvalGlobal}
          dismissedIds={this.state.approvalDismissedIds}
          onDismiss={this.handleApprovalDismiss}
          onJumpTab={this.handleApprovalJumpTab}
          otherTabs={this.state.approvalOtherTabs}
        >
        {/* Wire v3: no loading mask — rows land in the first frame so the
            list/detail are interactive immediately; the chat area shows its
            own inline Spin + byte progress (ChatView loadingProgress prop). */}
        {/* 桌面分区拖拽反馈:不再渲染全屏 overlay;dragZone 写到 Layout 属性上,
            各响应区(对话+终端)的遮罩由 CSS 按该属性点亮。Mobile 仍用自己的 overlay。 */}
        <Layout className={styles.layout} data-workspace-root data-electron-tab={isElectronTab || undefined} ref={this._layoutRef} data-external-drag-zone={this.state.dragZone || undefined} onDragOver={this._onDragOver} onDragLeave={this._onDragLeave} onDrop={this._onDrop}>
          <Layout.Header className={styles.header} inert={isElectronTab ? '' : undefined} style={isElectronTab ? { height: 0, minHeight: 0, padding: 0, overflow: 'hidden', border: 'none', lineHeight: 0 } : undefined}>
            <AppHeader
              ref={this.appHeaderRef}
              requestCount={filteredRequests.length}
              requests={deepRequests}
              viewMode={viewMode}
              cacheExpireAt={this.state.cacheExpireAt}
              cacheType={this.state.cacheType}
              onToggleViewMode={this.handleToggleViewMode}
              onLangChange={this.handleLangChange}
              onImportLocalLogs={this.handleImportLocalLogs}
              isLocalLog={!!this._isLocalLog}
              localLogFile={this._localLogFile}
              projectName={this.state.projectName}
              projectDisplayName={this.state.projectDisplayName}
              viewDisplayName={this._visibleProjectName()}
              filterIrrelevant={!this.state.showAll}
              onFilterIrrelevantChange={this.handleFilterIrrelevantChange}
              logDir={this.state.logDir}
              onLogDirChange={this.handleLogDirChange}
              workspacesRoot={this.state.workspacesRoot}
              workspacesRootEffective={this.state.workspacesRootEffective}
              onWorkspacesRootChange={this.handleWorkspacesRootChange}
              cliMode={this.state.cliMode}
              sdkMode={this.state.sdkMode}
              sdkModel={this.state.sdkModel}
              terminalVisible={this.state.sdkMode ? this.state.scratchOpen : this.state.terminalVisible}
              onToggleTerminal={() => (this.state.sdkMode ? this._setScratchOpen(!this.state.scratchOpen) : this.setState(prev => ({ terminalVisible: !prev.terminalVisible })))}
              proxyStatsVisible={this.state.proxyStatsVisible}
              onToggleProxyStats={this.handleToggleProxyStats}
              contextWindow={this.state.contextWindow}
              contextBarOptimistic={this.state.contextBarOptimistic}
              contextBarLocked={this.state.contextBarLocked}
              onNavigateCacheMsg={this.handleNavigateCacheMsg}
              serverCachedContent={this.state.serverCachedContent || this._lastKvCacheContent}
              themeColor={this.state.themeColor}
              onThemeColorChange={this.handleThemeColorChange}
              displayScale={this.state.displayScale}
              onDisplayScaleChange={this.handleDisplayScaleChange}
              autoApproveSeconds={this.state.autoApproveSeconds}
              onAutoApproveChange={this.handleAutoApproveChange}
              approvalPrefs={this.state.approvalPrefs}
              onApprovalPrefsChange={this.handleApprovalPrefsChange}
              preferences={this.context?.preferences}
              onToggleProjectScoped={this.handleToggleProjectScoped}
              onRefreshProjectPrefs={this.refreshAllPrefs}
              onVoicePackChange={this.handleVoicePackChange}
              onApprovalSoundToggle={this.handleApprovalSoundToggle}
              approvalGlobal={this.state.approvalGlobal}
              approvalDismissedIds={this.state.approvalDismissedIds}
              approvalOwnPending={this.state.approvalOwnPending}
              onApprovalReopen={this.handleApprovalReopen}
              retryConfig={this.state.retryConfig}
              retryDefaults={this.state.retryDefaults}
              onRetryConfigChange={this.handleRetryConfigChange}
              proxyProfiles={this.state.proxyProfiles}
              activeProxyId={this.state.activeProxyId}
              defaultConfig={this.state.defaultConfig}
              proxyRoles={this.state.proxyRoles}
              proxyOfficialDefault={this.state.proxyOfficialDefault}
              onProxyProfileChange={this.handleProxyProfileChange}
              contextBarSlot={this.state.contextBarSlot}
              claudeProjectModel={this.state.claudeProjectModel}
              // (2026-10-06) onResumeSession/attachedSid/isStreaming no longer flow into the
              // Header — the recent-sessions dropdown moved to the star quick-settings menu
              // (threaded into ChatView instead).
              onNewProject={isElectronTab ? null : this.handleNewProject}
              onActivateChip={this.handleActivateChip}
              viewedProject={this.state.viewedProject || null}
              viewedInstance={this.state.viewedInstance || null}
              resumeSwitch={this.state.resumeSwitch || null}
              viewProject={this.state.viewedProject || this.state.projectName || null}
              onDetachView={this.handleDetachView}
              onCloseProject={this.handleCloseProject}
              onLaunchWorkspace={this.handleWorkspaceLaunch}
              onLiveProjectsChange={this.handleLiveProjectsChange}
              liveProcessRefreshToken={this.state.liveProcessRefreshToken}
            />
          </Layout.Header>
          {!isElectronTab && this.renderNewProjectModal()}
          {this.state.claudeMissing && (
            <Alert
              type="warning"
              showIcon
              banner
              message={t('ui.claudeMissing.title')}
              description={<span>{t('ui.claudeMissing.desc')}<br /><code style={{ background: 'var(--bg-code)', padding: '2px 6px', borderRadius: 3 }}>npm install -g @anthropic-ai/claude-code</code> <span style={{ color: 'var(--text-muted)', margin: '0 4px' }}>{t('ui.claudeMissing.or')}</span> <a href="https://claude.ai/download" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-primary-light)' }}>{t('ui.claudeMissing.native')}</a></span>}
            />
          )}
          <Layout.Content className={styles.content} data-workspace-pane={viewMode === 'raw' || undefined}>
            {viewMode === 'raw' && (
              filteredRequests.length === 0 && fileLoading ? (
                // Legacy wire / v1 files populate the list only at load_end —
                // show a loading state instead of flashing the onboarding
                // guide during the cold load (review P1-3; the v3 path fills
                // rows in the first frame so this rarely shows).
                <div className={styles.centerLoading}>
                  <Loading size="large" />
                  <div style={{ marginTop: 8, color: 'var(--text-muted)' }}>{this._loadingProgressText()}</div>
                </div>
              ) : filteredRequests.length === 0 ? (
                <div className={styles.guideContainer}>
                  <div className={styles.guideContent}>
                    <h2 className={styles.guideTitle}>{t('ui.guide.title')}</h2>

                    <div className={styles.guideStep}>
                      <div className={styles.guideStepNum}>1</div>
                      <div className={styles.guideStepBody}>
                        <p className={styles.guideText}>{t('ui.guide.step1')}</p>
                        <code className={styles.guideCode}>{t('ui.guide.exampleQuestion')}</code>
                      </div>
                    </div>

                    <div className={styles.guideStep}>
                      <div className={styles.guideStepNum}>2</div>
                      <div className={styles.guideStepBody}>
                        <p className={styles.guideText}>{t('ui.guide.step2')}</p>
                        <code className={styles.guideCode}>{t('ui.guide.troubleshootCmd')}</code>
                      </div>
                    </div>

                    <div className={styles.guideStep}>
                      <div className={styles.guideStepNum}>3</div>
                      <div className={styles.guideStepBody}>
                        <p className={styles.guideText}>{t('ui.guide.step3')}</p>
                        <code className={styles.guideCode}>npm install -g @anthropic-ai/claude-code</code>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
              <div
                ref={this.mainContainerRef}
                className={styles.mainContainer}
              >
                <div className={styles.leftPanel} data-workspace-panel style={{ width: leftPanelWidth }}>
                  <div className={styles.leftPanelHeader}>
                    <span className={styles.leftPanelTitle}>
                      {t('ui.requestList')}
                      {/* Network-mode entry, immediately adjacent to the title. */}
                      <AgentLoopButton requests={deepRequests} onOpen={() => this.handleAgentLoopOpenChange(true)} navBtnClass={styles.agentLoopTitleBtn} />
                    </span>
                    <span className={styles.leftPanelCount}>{t('ui.totalRequests', { count: filteredRequests.length })}</span>
                  </div>
                  <div className={styles.leftPanelBody}>
                    <RequestList
                      requests={filteredRequests}
                      selectedIndex={selectedIndex}
                      scrollCenter={this.state.scrollCenter}
                      onSelect={this.handleSelectRequest}
                      onScrollDone={this.handleScrollDone}
                      cacheLossMap={this._cacheLossMap}
                    />
                  </div>
                </div>

                <PanelResizer onResize={this.handleResize} />

                <div className={styles.rightPanel}>
                  <DetailPanel
                    request={selectedRequest?._v3Row ? this.state.detailEntry : selectedRequest}
                    requests={filteredRequests}
                    allRequests={this.state.requests}
                    selectedIndex={selectedIndex}
                    currentTab={currentTab}
                    onTabChange={this.handleTabChange}
                    onViewInChat={this.handleViewInChat}
                    expandDiff={prefs.expandDiff}
                    pendingCacheHighlight={this.state.pendingCacheHighlight}
                    onCacheHighlightDone={this.handleCacheHighlightDone}
                    hasPrevMainOverride={!!selectedRequest?._v3Row}
                    prevMainOverride={this.state.detailPrevMain}
                    detailLoading={!!(selectedRequest?._v3Row && this.state.detailLoading)}
                    detailError={selectedRequest?._v3Row ? this.state.detailError : null}
                    onDetailRetry={this.handleDetailRetry}
                    sdkMode={this._isLocalLog ? false : this.state.sdkMode}
                  />
                </div>
              </div>
              )
            )}
            <div className={styles.chatViewWrapper} style={{ display: viewMode === 'chat' ? 'flex' : 'none' }}>
              <ChatView loadingProgress={fileLoading ? this._loadingProgressText() : null} {...this._settingsProps()} getTokenStatsContent={this._getTokenStatsContent} requests={deepRequests} thinkingRequests={this.state.thinkingRequests || deepRequests} mainAgentSessions={displaySessions} sessionUpperBoundTs={sessionUpperBoundTs} streamingLatest={this.state.streamingLatest} userProfile={this.state.userProfile} collapseToolResults={prefs.collapseToolResults} expandThinking={prefs.expandThinking} showFullToolContent={prefs.showFullToolContent} minimalChat={prefs.minimalChat} onlyCurrentSession={!this._isLocalLog} isLocalLog={!!this._isLocalLog} shards={shards} shardLoading={shardLoading} shardPrependCount={shardPrependCount} onLoadEarlierShard={this._loadEarlierShard} onAgentLoopOpenChange={this.handleAgentLoopOpenChange} showThinkingSummaries={prefs.showThinkingSummaries} onViewRequest={this.handleViewRequest} scrollToTimestamp={this.state.chatScrollToTs} onScrollTsDone={this.handleScrollTsDone} cliMode={this._isLocalLog ? false : this.state.cliMode} sdkMode={this._isLocalLog ? false : this.state.sdkMode} onSdkModel={this.handleSdkModel} onSdkSessionState={this.handleSdkSessionState} terminalVisible={this._isLocalLog ? false : (this.state.sdkMode ? this.state.scratchOpen : this.state.terminalVisible)} onToggleTerminal={() => (this.state.sdkMode ? this._setScratchOpen(!this.state.scratchOpen) : this.setState(prev => ({ terminalVisible: !prev.terminalVisible })))} pendingUploadPaths={this.state.pendingUploadPaths} onUploadPathsConsumed={this.handleUploadPathsConsumed} uploadingDrop={this.state.uploadingDrop} fileLoading={this.state.fileLoading} isStreaming={this.state.isStreaming} turnActive={this.state.turnActive} turnSessionId={this.state.turnSessionId || null} lang={this.state.lang} autoApproveSeconds={this.state.autoApproveSeconds} onAutoApproveChange={this.handleAutoApproveChange} planAutoApproveSeconds={this.state.approvalPrefs?.planAutoApproveSeconds} onPlanAutoApproveChange={this.handlePlanAutoApproveChange} askAutoAnswerMinutes={this.state.approvalPrefs?.askAutoAnswerMinutes} onAskAutoAnswerChange={this.handleAskAutoAnswerChange} onClearContextOptimistic={this.handleClearContextOptimistic} onUserMessageSent={this.handleUserMessageSent} onPendingAsk={this.handleApprovalAsk} onPendingPtyPlan={this.handleApprovalPtyPlan} ownTabId={this.state.ownTabId} projectName={this.state.projectName} viewProject={this.state.viewedProject || this.state.projectName || null} setContextBarSlot={this.setContextBarSlot} attachedSid={this.state.attachedSid || null} viewInstance={viewInstanceForChat} onResumeSession={this.handleResumeSession} onLaunchWorkspace={this.handleWorkspaceLaunch} sdkModel={this.state.sdkModel} proxyProfiles={this.state.proxyProfiles} activeProxyId={this.state.activeProxyId} defaultConfig={this.state.defaultConfig} proxyRoles={this.state.proxyRoles} proxyOfficialDefault={this.state.proxyOfficialDefault} onProxyProfileChange={this.handleProxyProfileChange} contextWindow={this.state.contextWindow} contextBarLocked={this.state.contextBarLocked} />
            </div>
            {/* View-switch overlay removed (2026-10-08): the tab strip already shows a
                spinning ring (projectTabRingSpin) for the in-flight switch, and the cold
                load is fast enough that the fullscreen mask read as flicker. */}
          </Layout.Content>
          <div className={styles.footer}>
            {/* Geo badge is only meaningful for Anthropic official subscriptions: mount it (and
                thereby fire its ipinfo.io lookups) only when the endpoint is official AND plan
                usage headers have actually been seen. Mirrors the UsageWindowPill guard. */}
            {!this._isLocalLog && this.state.proxyOfficialDefault === true && this.state.planUsage && (
              <CountryFlag />
            )}
            {/* 套餐用量:额度搭车在常规响应头上，自动跟随最新响应更新(仅有新响应时重算)。
                数据拿不到时整个功能隐藏 —— 不再渲染 OAuth 静默占位 pill。 */}
            {!this._isLocalLog && this.state.planUsage && (
              <UsageWindowPill planUsage={this.state.planUsage} />
            )}
            <div className={styles.footerRight}>
              <a href="https://github.com/weiesky/cc-viewer" target="_blank" rel="noopener noreferrer" className={styles.footerLink}>
                <svg className={styles.footerIcon} viewBox="0 0 16 16" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" /></svg>
                GitHub
              </a>
              <span className={styles.footerSep}>|</span>
              <span className={styles.footerVersion} onClick={this.openUpdateModal} style={{ cursor: 'pointer' }}>
                v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : ''}
              </span>
              {this.state.updateInfo && (
                <Tooltip title={t('ui.update.newBadge')} placement="top">
                  <span
                    className={styles.newBadgeText}
                    onClick={this.openUpdateModal}
                  >
                    {t('ui.update.newBadge')}
                  </span>
                </Tooltip>
              )}
            </div>
          </div>
        </Layout>

        {/* Agent-Loop analysis timeline: rendered only while open (lazy), works in
            all modes (network request-list entry + local-log nav entry both set
            agentLoopOpen). */}
        {this.state.agentLoopOpen && (
          <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh' }}><Loading size="large" /></div>}>
            <AgentLoopModal
              open={this.state.agentLoopOpen}
              requests={deepRequests}
              mainAgentSessions={displaySessions}
              onClose={() => this.handleAgentLoopOpenChange(false)}
            />
          </Suspense>
        )}
        <UpdateModal
          open={this.state.updateModalVisible}
          onCancel={() => { if (!this.state.restarting) this.setState({ updateModalVisible: false }); }}
          currentVersion={typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : ''}
          method={isElectron ? 'electron' : (this.state.installMethod || 'npm')}
          state={this.state.updateJob}
          updateInfo={this.state.updateInfo}
          onCheck={this.checkUpdate}
          onStart={this.startUpdate}
          onRestart={this.restartForUpdate}
          restarting={this.state.restarting}
          canRestart={this.state.canRestart}
          restartError={this.state.restartError}
        />
        <RestartOverlay
          open={this.state.restarting}
          version={this.state.updateJob?.version}
          slow={this.state.restartOverlaySlow}
        />
        <Modal
          title={null}
          open={this.state.proxyStatsVisible}
          onCancel={() => this.setState({ proxyStatsVisible: false })}
          footer={null}
          width="calc(100vw - 80px)"
          centered
          destroyOnClose
          styles={{
            body: { background: 'var(--bg-base)', height: 'calc(100vh - 120px)', overflow: 'hidden', padding: 0, display: 'flex' },
            mask: BLUR_MASK_STYLE,
            content: { background: 'var(--bg-container)', border: '1px solid var(--border-primary)', borderRadius: 8, padding: 0 },
          }}
        >
          <ProxyPageErrorBoundary>
            <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}><Loading size="large" /></div>}>
              <ProxyStatsModal
                retryConfig={this.state.retryConfig}
                retryDefaults={this.state.retryDefaults}
                onRetryConfigChange={this.handleRetryConfigChange}
                project={this.state.viewedProject || this.state.projectName || null}
              />
            </Suspense>
          </ProxyPageErrorBoundary>
        </Modal>
        <Modal
          title={t('ui.migratePrompt.title')}
          open={this.state.migratePromptVisible}
          onCancel={() => this.handleMigrateLater(false)}
          footer={
            <div>
              <div className={styles.resumeFooterRight}>
                <Button type="primary" onClick={this.handleMigrateNow} className={styles.btnMarginRight}>
                  {t('ui.migratePrompt.now')}
                </Button>
                <Button onClick={() => this.handleMigrateLater(this.state.migrateDontRemind)}>
                  {t('ui.migratePrompt.later')}
                </Button>
              </div>
              {!this.state.migratePromptData?.continued && (
                <div className={styles.resumeFooterLeft}>
                  <Checkbox
                    checked={!!this.state.migrateDontRemind}
                    onChange={(e) => this.setState({ migrateDontRemind: e.target.checked })}
                    className={styles.resumeCheckboxOpacity}
                  >
                    <span className={styles.resumeCheckboxOpacity}>{t('ui.migratePrompt.dontRemind')}</span>
                  </Checkbox>
                </div>
              )}
            </div>
          }
        >
          <p>
            {this.state.migratePromptData?.continued
              ? t('ui.migratePrompt.bodyContinued', {
                  files: this.state.migratePromptData?.files ?? 0,
                  size: formatSize(this.state.migratePromptData?.totalBytes || 0),
                })
              : t('ui.migratePrompt.body', {
                  files: this.state.migratePromptData?.files ?? 0,
                  size: formatSize(this.state.migratePromptData?.totalBytes || 0),
                })}
          </p>
          {(this.state.migratePromptData?.otherProjects || 0) > 0 && (
            <p className={styles.pendingHint}>{t('ui.migratePrompt.otherProjects', { count: this.state.migratePromptData.otherProjects })}</p>
          )}
        </Modal>
        <Modal
          title={<span className={styles.modalTitleInline}><OpenFolderIcon apiEndpoint={apiUrl('/api/open-log-dir')} title={t('ui.openLogDir')} size={16} />{t('ui.importLocalLogs')}</span>}
          open={this.state.importModalVisible}
          onCancel={this.handleCloseImportModal}
          footer={null}
          width={1000}
          styles={{ body: { overflow: 'hidden' }, mask: BLUR_MASK_STYLE }}
        >
          <div className={styles.modalActions}>
            {/* Project switcher: view another project's logs without switching
                the active workspace. currentProject = active project (from the
                server); logViewProject = the project being viewed ('' = active). */}
            <Select
              size="small"
              style={{ minWidth: 180, marginRight: 8 }}
              value={this.state.logViewProject || this.state.currentProject || undefined}
              placeholder={t('ui.selectProject')}
              options={(this.state.allLogProjects || []).map(p => ({ value: p, label: p }))}
              onChange={this.handleLogsProjectChange}
            />
            <Button size="small" icon={<UploadOutlined />} onClick={this.handleLoadLocalJsonlFile}>
              {t('ui.loadLocalJsonl')}
            </Button>
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              disabled={this.state.selectedLogs.size === 0}
              onClick={this.handleDeleteLogs}
              className={styles.btnMarginLeft}
            >
              {t('ui.deleteLogs')}
            </Button>
            <Button
              size="small"
              icon={<ReloadOutlined spin={this.state.refreshingStats} />}
              loading={this.state.refreshingStats}
              onClick={this.handleRefreshStats}
              className={styles.btnMarginLeft}
            >
              {t('ui.refreshStats')}
            </Button>
            {/* v1 view entry — gated on "v1 files ON DISK" (not "unmigrated"):
                the converter never deletes sources, so the view must stay
                reachable after a finished migration until the user deletes the
                leftovers from inside it. Hidden when no v1 file exists.
                查看非活动项目时禁用——v1FileCount 只反映活动项目，计数会误导。 */}
            {this.state.logView === 'v2' && this.state.v1FileCount > 0 && (
              <Tooltip title={logsViewingOther ? t('ui.migrateCurrentProjectOnly') : ''}>
                <Button size="small" type="link" disabled={logsViewingOther} onClick={() => this.handleSetLogView('v1')}>
                  {t('ui.viewV1Logs', { count: this.state.v1FileCount })}
                </Button>
              </Tooltip>
            )}
            {this.state.logView === 'v1' && (
              <Button size="small" type="link" onClick={() => this.handleSetLogView('v2')}>
                {t('ui.backToV2Logs')}
              </Button>
            )}
            {/* wire-v2 S8: one-click v1→v2 migration of legacy v1 logs. The
                task is resident server-side; this row is just its remote.
                Lives in the v1 view only (the v2 view carries no migration UI);
                gated on "unmigrated v1 files present" (an active/just-finished
                task stays visible so its progress/result can be read).
                查看非活动项目（logsViewingOther）时禁用——迁移只作用于活动项目。 */}
            {this.state.logView === 'v1' && (this.state.unmigratedV1Count > 0 || this.state.wireV2Convert?.running || this.state.wireV2Convert?.state) && (() => {
              const cv = this.state.wireV2Convert;
              const st = cv && cv.state;
              const active = !!(cv && (cv.running || (st && (st.status === 'running' || st.status === 'verifying'))));
              if (active) {
                const total = st && Array.isArray(st.files) ? st.files.length : 0;
                const done = st && Array.isArray(st.files) ? st.files.filter(f => f.done).length : 0;
                // Verify progress MUST come from st.verifyIndex/verifyTotal —
                // the convert-phase `done/total` above are files with f.done,
                // which are ALL done by verify time (would render a frozen n/n).
                const label = st && st.status === 'verifying'
                  ? t('ui.wireV2ConvertVerifying', {
                      done: st.verifyIndex || 0,
                      total: st.verifyTotal || total,
                      entries: (st.verifyEntries || 0).toLocaleString(),
                    })
                  : t('ui.wireV2ConvertProgress', { done, total, sessions: (st && st.sessionsConverted) || 0 });
                return (
                  <span className={styles.btnMarginLeft}>
                    <Loading size="small" /> <span className={styles.pendingHint}>{label}</span>
                    <Button size="small" className={styles.btnMarginLeft} onClick={this.handleStopWireV2Convert}>
                      {t('ui.wireV2ConvertStop')}
                    </Button>
                  </span>
                );
              }
              return (
                <span className={styles.btnMarginLeft}>
                  {logsViewingOther ? (
                    <Tooltip title={t('ui.migrateCurrentProjectOnly')}>
                      <Button size="small" icon={<SwapOutlined />} disabled>{t('ui.wireV2Convert')}</Button>
                    </Tooltip>
                  ) : (
                    <Popconfirm
                      title={t('ui.wireV2Convert')}
                      description={t('ui.wireV2ConvertConfirm')}
                      onConfirm={this.handleStartWireV2Convert}
                      okText={t('ui.wireV2ConvertOk')}
                      cancelText={t('ui.cancel')}
                    >
                      <Button size="small" icon={<SwapOutlined />}>{t('ui.wireV2Convert')}</Button>
                    </Popconfirm>
                  )}
                  {st && st.status === 'done' && (
                    <span className={styles.pendingHint}> {t('ui.wireV2ConvertDone', { sessions: st.sessionsConverted || 0, skipped: st.sessionsSkipped || 0 })}</span>
                  )}
                  {st && st.status === 'done' && st.sessionsQuarantined > 0 && (
                    <Tooltip title={<span>{(st.quarantined || []).map(q => <div key={q.sessionId}>{q.sessionId}</div>)}</span>}>
                      <span className={styles.pendingHint}> {t('ui.wireV2ConvertQuarantined', { count: st.sessionsQuarantined })}</span>
                    </Tooltip>
                  )}
                  {st && (st.status === 'error' || st.status === 'stopped') && (
                    <Tooltip title={st.lastError || ''}>
                      <span className={styles.pendingHint}> {t(st.status === 'error' ? 'ui.wireV2ConvertError' : 'ui.wireV2ConvertStopped')}</span>
                    </Tooltip>
                  )}
                </span>
              );
            })()}
          </div>
          {this.state.logView === 'v1' && this.state.unmigratedV1Count > 0 && !logsViewingOther && (
            <Alert
              type="info"
              showIcon
              className={styles.btnMarginLeft}
              style={{ marginBottom: 8 }}
              message={t('ui.unmigratedV1Hint', {
                count: this.state.unmigratedV1Count,
                size: formatSize(this.state.unmigratedV1Bytes || 0),
              })}
            />
          )}
          <div className={styles.logsModalContent}>
            {this.state.localLogsLoading ? (
              <div className={styles.spinCenter}><Loading /></div>
            ) : (() => {
              // v2 view: localLogs is the current page (flat array, server-paginated).
              // v1 view: localLogsV1 stays the legacy grouped-by-project object;
              // the project switcher applies to it too (logViewProject overrides).
              const viewProject = this.state.logViewProject || this.state.currentProject;
              const currentLogs = this.state.logView === 'v1'
                ? this.state.localLogsV1[viewProject]
                : this.state.localLogs;
              if (!currentLogs || currentLogs.length === 0) {
                return (
                  <div className={styles.emptyCenter}>
                    {t('ui.noLogs')}
                  </div>
                );
              }
              return (
                <div className={styles.logListContainer}>
                  {this.renderLogTable(currentLogs, false)}
                </div>
              );
            })()}
          </div>
        </Modal>
        </ApprovalModal>
        </SdkContextUsageProvider>
        </TerminalWsProvider>
      </ConfigProvider>
    );
  }
}

export default App;

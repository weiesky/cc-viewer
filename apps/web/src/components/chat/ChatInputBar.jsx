import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { Popconfirm, Popover } from 'antd';
import Loading from '../common/Loading';
import { uploadFileAndGetPath } from '../terminal/TerminalPanel';
import { apiUrl, withViewParams } from '../../utils/apiUrl';
import { isMobile, isPad } from '../../env';
import { t, getLang } from '../../i18n';
import ImageLightbox from '../common/ImageLightbox';
import ConfirmRemoveButton from '../common/ConfirmRemoveButton';
import styles from './ChatInputBar.module.css';
import chrome from '../common/sharedChrome.module.css';
import { UltraplanIcon, UploadIcon, TrashIcon, ScheduleIcon, ZapIcon, CompressIcon, SPARKLE_MASK_STYLE, ULTRAPLAN_MASK_STYLE } from '../common/quickMenuIcons';
import QuickAutoApproveRows from '../common/QuickAutoApproveRows';
import ResumeSessionsRow from '../common/ResumeSessionsRow';
import SlashCommandMenu from './SlashCommandMenu';
import ScheduleNavButton from '../dashboard/ScheduleNavButton';
import { getFileIcon } from '../../utils/fileIcons';
import { isFileDrag, getDraggedEntry, formatFolderPath } from '../../utils/fileDragDrop';
import { createQuickMenuHoverIntent } from '../../utils/quickMenuHoverIntent';

const SpeechRec = typeof window !== 'undefined' && window.isSecureContext
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null;

// Desktop textarea vertical metrics (must stay in sync with ChatInputBar.module.css):
// padding 12px top + 4px bottom, line-height 21px (14 * 1.5).
const FOCUS_VPAD = 16;
const LINE_H = 21;
const MIN_LINES = 1;
const MAX_LINES = 12;
const FOCUS_LINES = 2;

// Shared autosize helper: measures the content box (scrollHeight minus vertical padding)
// so an empty textarea snaps to exactly one line; `focused` pads short content up to two lines.
// Mobile (isMobile && !isPad) keeps the legacy total-box behavior (different padding/font metrics).
// Callers typically run right before the state commit that removes a min-height class
// (.chatTextareaTwoLines/.chatTextareaFocused), so neutralize any min-height while
// reading scrollHeight — otherwise the floor inflates scrollHeight and the inline
// height stays stuck at the old floor until the next keystroke.
export function resizeChatTextarea(ta, { focused = false } = {}) {
  if (!ta) return;
  const prevMin = ta.style.minHeight;
  ta.style.minHeight = '0px';
  ta.style.height = 'auto';
  const measured = ta.scrollHeight;
  if (isMobile && !isPad) {
    ta.style.height = Math.min(measured, 160) + 'px';
    ta.style.minHeight = prevMin;
    return;
  }
  // border-box: style.height includes padding, so do NOT subtract FOCUS_VPAD from
  // the cap — measured already is the full box height. Subtracting it made the
  // 12-line cap render as ~11 lines and left the CSS max-height (268px) dead.
  const content = Math.min(Math.max(measured, LINE_H * MIN_LINES + FOCUS_VPAD), LINE_H * MAX_LINES + FOCUS_VPAD);
  ta.style.height = (focused ? Math.max(content, LINE_H * FOCUS_LINES + FOCUS_VPAD) : content) + 'px';
  ta.style.minHeight = prevMin;
}

const SPEECH_LANG_MAP = {
  zh: 'zh-CN', 'zh-TW': 'zh-TW', en: 'en-US', ko: 'ko-KR',
  ja: 'ja-JP', de: 'de-DE', es: 'es-ES', fr: 'fr-FR',
  it: 'it-IT', da: 'da-DK', pl: 'pl-PL', ru: 'ru-RU',
  ar: 'ar-SA', no: 'nb-NO', 'pt-BR': 'pt-BR', th: 'th-TH',
  tr: 'tr-TR', uk: 'uk-UA',
};

function ChatInputBar({ inputRef, inputEmpty, inputSuggestion, terminalVisible, sdkMode, onKeyDown, onChange, onSend, onStop, onSuggestionClick, onUploadPath, onAttachPath, presetItems, onPresetSend, onOpenPresetModal, onOpenUltraPlan, onOpenScheduleModal, onOpenCompactionSettings, compactionCount, onClearContext, isStreaming, turnActive, pendingImages, onRemovePendingImage, pendingQuotes, onRemovePendingQuote, uploadingItems, sendDeferred, onUploadStart, onUploadEnd, setContextBarSlot, autoApproveSeconds, onAutoApproveChange, planAutoApproveSeconds, onPlanAutoApproveChange, askAutoAnswerMinutes, onAskAutoAnswerChange, onClearContextNow, ultraplanPopover, agentTeamEnabled, onResumeSession, viewProject, attachedSid, slashMenuOpen, slashMenuGroups, slashMenuActiveIndex, slashMenuLoading, onSlashMenuHover, onSlashMenuSelect, onSlashMenuClose, proxyChip, promptNavPopover, scheduleNavProps }) {
  // SDK-layout switch: true under --sdk (composer always mounted), or under --terminal
  // while the PTY terminal is hidden (chat-only layout aligned with --sdk). When true,
  // the prompt-nav button renders in the left cluster (replacing mic) and mic moves to
  // the right cluster, between proxyChip and send. Single-sourced in
  // utils/promptNav.shouldUseComposerPromptNav — this component just consumes the decision
  // via the promptNavPopover prop's presence.
  const micOnRight = !isMobile && (sdkMode || !terminalVisible);
  const [plusOpen, setPlusOpen] = useState(false);
  // 桌面四芒星菜单的级联展开行（与终端工具栏同款交互）：null | 'perm' | 'plan' | 'agentteam'
  const [quickExpanded, setQuickExpanded] = useState(null);
  // latest-value ref：hover-intent 的延迟提交需要现场读最新展开行（见 utils/quickMenuHoverIntent）
  const quickExpandedRef = useRef(quickExpanded);
  quickExpandedRef.current = quickExpanded;
  const qmHoverRef = useRef(null);
  if (!qmHoverRef.current) {
    qmHoverRef.current = createQuickMenuHoverIntent({
      getExpanded: () => quickExpandedRef.current,
      setExpanded: setQuickExpanded,
    });
  }
  const qmHover = qmHoverRef.current;
  useEffect(() => () => qmHover.cancel(), [qmHover]);
  const [recording, setRecording] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [lightbox, setLightbox] = useState(null);
  // Index of the quote chip whose full-text preview Popover is open (null = none).
  const [quotePreviewIdx, setQuotePreviewIdx] = useState(null);
  // Reset a stale open-preview index when the chip list is cleared externally (send, session
  // switch, /clear) — otherwise the next quote added at that index would auto-open its Popover.
  useEffect(() => {
    if (!pendingQuotes || pendingQuotes.length === 0) setQuotePreviewIdx(null);
  }, [pendingQuotes]);
  const recRef = useRef(null);
  const anchorRef = useRef({ prefix: '', suffix: '' });
  const rootRef = useRef(null);
  // Desktop-only focus expand: focused empty/one-line input grows to two lines (animated via CSS).
  const [focusExpand, setFocusExpand] = useState(false);
  const focusExpandRef = useRef(false);
  // The ghost suggestion is clamped to two lines. When it needs more than the resting
  // one line, raise the composer to a two-line floor (.chatTextareaTwoLines) so the
  // toolbar row keeps its space instead of being painted over.
  const ghostRef = useRef(null);
  const [ghostTwoLines, setGhostTwoLines] = useState(false);
  // Highlight the composer while a sidebar file is over it.
  const [fileDragOver, setFileDragOver] = useState(false);
  const fileDragOverRef = useRef(false);

  useEffect(() => {
    const reset = () => {
      fileDragOverRef.current = false;
      setFileDragOver(false);
    };
    document.addEventListener('dragend', reset);
    document.addEventListener('drop', reset);
    return () => {
      document.removeEventListener('dragend', reset);
      document.removeEventListener('drop', reset);
    };
  }, []);

  const resizeInput = (focused) => {
    const ta = inputRef?.current;
    if (!ta) return;
    resizeChatTextarea(ta, { focused });
  };
  const applyFocusExpand = (on) => {
    focusExpandRef.current = on;
    setFocusExpand(on);
    resizeInput(on);
  };

  useLayoutEffect(() => {
    const ghost = ghostRef.current;
    if (!ghost) {
      setGhostTwoLines(false);
      return;
    }
    // .ghostText is line-clamped to two lines, so a clamped height above one line's
    // line-height + vertical padding means the composer needs the two-line floor.
    const measure = () => {
      const cs = getComputedStyle(ghost);
      const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5 || 0;
      const padV = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const twoLines = ghost.clientHeight > lineH + padV + 1;
      setGhostTwoLines(prev => (prev === twoLines ? prev : twoLines));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(ghost);
    return () => ro.disconnect();
    // terminalVisible/sdkMode: the ghost unmounts while the PTY branch early-returns;
    // closing the terminal must re-run the measurement on the remounted ghost.
  }, [inputSuggestion, inputEmpty, terminalVisible, sdkMode]);

  useEffect(() => () => {
    const rec = recRef.current;
    if (rec) {
      rec.onend = null;
      rec.onresult = null;
      rec.onerror = null;
      try { rec.abort(); } catch {}
      recRef.current = null;
    }
  }, []);

  // 把 ChatInputBar 顶部到视口底部的距离写到 document CSS 变量 --chat-input-bar-height。
  // 用于移动端 .panelGlobal（Mobile.jsx 全局渲染，不在 .inputStack 内）动态上浮。
  //
  // 必须使用 getBoundingClientRect() 而非 offsetHeight，因为 mobileChatInner 在手机端
  // 有 zoom:0.6 / scale(0.6) 缩放，而 .panelGlobal 在缩放容器外用 viewport px 定位。
  // getBoundingClientRect 已包含所有 transform/zoom 效果，属视口坐标。
  //
  // 视口高度必须用 visualViewport.height（iOS Safari 键盘开启时 window.innerHeight
  // 不会变，interactive-widget=resizes-content 在 WebKit 不生效，只有 visualViewport
  // 才反映真实可视区）。fallback 到 innerHeight 是为了不支持 visualViewport 的环境。
  //
  // useLayoutEffect 同步首次写入避免首帧竞态；只监听 visualViewport.resize（iOS 键盘升降），
  // 不监听 scroll —— scroll 在 iOS 动量滚动期间每帧触发，会让面板随惯性抖动。
  //
  // 依赖 [terminalVisible]：terminalVisible=true 时本组件早期 return null/chip，
  // <div ref={rootRef}> 不再渲染，rootRef.current 变成 null。若依赖留空 []，
  // 旧 effect 的 cleanup 不会触发，闭包里的 el 仍指向已脱离 DOM 的旧元素；后续
  // visualViewport.resize（开 Terminal 时 transform transition / iOS 键盘 / 浏览器
  // 工具栏抖动均会触发）调用 setVar，对脱离 DOM 的元素 getBoundingClientRect() 返回
  // {top:0,...}，让 distFromBottom = vh（≈ 800px），写入 --chat-input-bar-height: 800px，
  // 把 .panelGlobal 的 bottom 顶到 812px 飞出屏幕。改为 [terminalVisible] 后，切换时
  // 旧 listener 正确 disconnect，新 effect 拿到当前 rootRef；null 时清除 CSS 变量让
  // .panelGlobal 回退 fallback 200px（max() 兜底 56px），即 Terminal 模式下 modal
  // 自然贴底 212px。
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) {
      document.documentElement.style.removeProperty('--chat-input-bar-height');
      return;
    }
    // 折算祖先 zoom：Android WebView 在 zoom 容器内 getBoundingClientRect() 给的是 zoom 前 layout
    // 坐标，乘 parentZoom 才是视觉坐标；Chrome/Safari/iPad（zoom=1 或 pad-mode 覆盖回 1）天然
    // parentZoom=1，乘 1 等价于不动。每次 setVar 重读，支持运行时 mobile↔pad 切换。
    const findParentZoom = () => {
      let p = el.parentElement;
      while (p) {
        const z = parseFloat(getComputedStyle(p).zoom);
        if (z && z > 0 && z !== 1) return z;
        p = p.parentElement;
      }
      return 1;
    };
    const setVar = () => {
      // 防御 stale el：极端情况下 RO / vv callback 可能在 el 卸载后的下一轮派发仍触发。
      // isConnected 兜底 detached 节点；w=h=0 兜底 display:none 祖先（attached 但无 layout box）。
      if (!el.isConnected) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const visualTop = rect.top * findParentZoom();
      const distFromBottom = vh - visualTop;
      // 拒绝异常量测（rect.top ≥ vh 让 distFromBottom ≤ 0）；正常小输入栏 ≥ 50px 远高于阈值。
      if (distFromBottom < 5) return;
      document.documentElement.style.setProperty('--chat-input-bar-height', distFromBottom + 'px');
    };
    setVar();
    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(setVar);
      ro.observe(el);
    }
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', setVar);
    }
    window.addEventListener('resize', setVar);
    return () => {
      if (ro) ro.disconnect();
      if (vv) {
        vv.removeEventListener('resize', setVar);
      }
      window.removeEventListener('resize', setVar);
    };
  }, [terminalVisible]);

  useEffect(() => {
    if (terminalVisible && recRef.current) {
      try { recRef.current.abort(); } catch {}
    }
  }, [terminalVisible]);

  const startRecording = () => {
    if (!SpeechRec || recRef.current) return;
    const ta = inputRef?.current;
    if (!ta) return;
    const pos = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length;
    anchorRef.current = { prefix: ta.value.slice(0, pos), suffix: ta.value.slice(pos) };

    let rec;
    try { rec = new SpeechRec(); } catch (err) {
      console.error('[CC Viewer] SpeechRecognition init failed:', err);
      return;
    }
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = SPEECH_LANG_MAP[getLang()] || 'en-US';

    rec.onresult = (event) => {
      const t2 = inputRef?.current;
      if (!t2) return;
      const { prefix, suffix } = anchorRef.current;
      // 外部(Tab补全/发送/ClearContext)改过 textarea.value 就放弃合并，避免把已发送的内容写回
      if (!t2.value.startsWith(prefix) || !t2.value.endsWith(suffix)) {
        try { rec.abort(); } catch {}
        return;
      }
      let interim = '';
      let finalAcc = '';
      for (let i = 0; i < event.results.length; i++) {
        const r = event.results[i];
        const transcript = r[0]?.transcript ?? '';
        if (r.isFinal) finalAcc += transcript;
        else interim += transcript;
      }
      t2.value = prefix + finalAcc + suffix;
      resizeChatTextarea(t2, { focused: focusExpandRef.current });
      setInterimText(interim);
      onChange?.({ target: t2 });
    };
    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        try { alert(t('ui.chatInput.voicePermissionDenied')); } catch {}
      } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
        console.error('[CC Viewer] SpeechRecognition error:', event.error);
      }
    };
    rec.onend = () => {
      setRecording(false);
      setInterimText('');
      recRef.current = null;
    };

    try {
      rec.start();
      recRef.current = rec;
      setRecording(true);
    } catch (err) {
      console.error('[CC Viewer] SpeechRecognition start failed:', err);
    }
  };

  const stopRecording = () => {
    try { recRef.current?.stop(); } catch {}
  };

  const toggleRecording = () => {
    if (recRef.current) stopRecording(); else startRecording();
  };

  // Shared mic button element. Rendered from one of two mutually exclusive slots below:
  // legacy layout places it in the left cluster (after UltraPlan / clear-context), SDK
  // layout (micOnRight) places it in the right cluster (between proxyChip and send).
  // Hoisting it here keeps the recording state, i18n keys, and aria attributes single-
  // sourced — only one of the two sites renders at a time.
  const micButton = SpeechRec ? (
    <button
      type="button"
      className={`${styles.micBtn}${recording ? ` ${styles.micBtnRecording}` : ''}`}
      onClick={toggleRecording}
      title={t(recording ? 'ui.chatInput.voiceStop' : 'ui.chatInput.voiceStart')}
      aria-label={t(recording ? 'ui.chatInput.voiceStop' : 'ui.chatInput.voiceStart')}
      aria-pressed={recording}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
        <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
        <line x1="12" y1="19" x2="12" y2="23"/>
        <line x1="8" y1="23" x2="16" y2="23"/>
      </svg>
    </button>
  ) : null;

  const handleTextareaInput = (e) => {
    if (recRef.current && e.nativeEvent?.inputType && !e.nativeEvent?.isComposing) {
      try { recRef.current.abort(); } catch {}
    }
    onChange?.(e);
  };

  // Accept sidebar files anywhere in the composer; no upload request is made.
  const handleFileDragOver = (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!fileDragOverRef.current) {
      fileDragOverRef.current = true;
      setFileDragOver(true);
    }
  };

  const handleFileDragLeave = (e) => {
    if (fileDragOverRef.current && !e.currentTarget.contains(e.relatedTarget)) {
      fileDragOverRef.current = false;
      setFileDragOver(false);
    }
  };

  const handleFileDrop = (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    fileDragOverRef.current = false;
    setFileDragOver(false);
    const entry = getDraggedEntry(e);
    if (entry) onAttachPath?.(entry.path, entry.isDir);
    inputRef?.current?.focus();
  };

  // 统一上传:上传一开始就登记在途占位(onUploadStart),resolve/reject 都结束占位(onUploadEnd)。
  // 这样「上传未完成时按发送」能被 ChatView 的守卫感知并缓发,图绝不漏发。objectURL 所有权移交 ChatView。
  const runUpload = async (file) => {
    const id = `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    let previewUrl = null;
    try { if (file.type?.startsWith('image/')) previewUrl = URL.createObjectURL(file); } catch {}
    onUploadStart?.(id, file.name, previewUrl);
    try {
      const path = await uploadFileAndGetPath(file);
      onUploadPath?.(path);
      onUploadEnd?.(id, path);
    } catch (err) {
      console.error('[CC Viewer] Upload failed:', err);
      onUploadEnd?.(id, null);
    }
  };

  const handlePaste = async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) return;
        await runUpload(file);
        return;
      }
    }
  };

  // 关闭 [+] 菜单的统一出口：清 hover-intent 定时器 + 收起级联展开行
  const closePlusMenu = () => {
    qmHover.cancel();
    setQuickExpanded(null);
    setPlusOpen(false);
  };

  // 「上传文件」菜单项：桌面/移动两个菜单分支共用
  const handleUploadPick = () => {
    closePlusMenu();
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      await runUpload(file);
    };
    input.click();
  };

  // SDK 模式：terminalVisible 是 scratchOpen（伴随 scratch 终端开关），对话输入框必须始终可见，
  // 不随终端开合隐藏。仅 PTY 模式（terminalVisible = 主 PTY 面板）才在终端打开时让位。
  if (terminalVisible && !sdkMode) {
    if (!inputSuggestion) return null;
    return (
      <div className={styles.suggestionChip} onClick={onSuggestionClick}>
        <span className={styles.suggestionChipText}>{inputSuggestion}</span>
        <span className={styles.suggestionChipAction}>↵</span>
      </div>
    );
  }

  return (
    <div className={styles.chatInputBar} ref={rootRef}>
      <div
        className={`${styles.chatInputWrapper}${fileDragOver ? ` ${styles.chatInputWrapperDragOver}` : ''}`}
        onDragOver={handleFileDragOver}
        onDragLeave={handleFileDragLeave}
        onDrop={handleFileDrop}
      >
        <div className={styles.chatTextareaWrap}>
          {((pendingImages && pendingImages.length > 0) || (pendingQuotes && pendingQuotes.length > 0) || (uploadingItems && uploadingItems.length > 0)) && (
            <div className={styles.imagePreviewStrip}>
              {pendingQuotes && pendingQuotes.map((q, i) => {
                const preview = (q.text || '').replace(/\s+/g, ' ').trim();
                return (
                  <Popover
                    key={`quote-${q.text}`}
                    open={quotePreviewIdx === i}
                    onOpenChange={(open) => setQuotePreviewIdx(open ? i : null)}
                    trigger="click"
                    placement="topLeft"
                    overlayStyle={{ maxWidth: 420 }}
                    content={
                      <div className={styles.quotePreviewBody}>
                        <div className={styles.quotePreviewTitle}>{t('ui.chatQuote.previewTitle')}</div>
                        <div className={styles.quotePreviewText}>{q.text}</div>
                      </div>
                    }
                  >
                    <div
                      className={styles.quotePreviewChip}
                      title={preview}
                      role="button"
                      tabIndex={0}
                      aria-label={t('ui.chatQuote.previewTitle')}
                      onKeyDown={(e) => {
                        // Ignore keys from the nested remove button so its own Enter/Space activation works.
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setQuotePreviewIdx(quotePreviewIdx === i ? null : i); }
                      }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 21c3-1 4-4 4-7H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6c0 4-2 8-6 10z" />
                        <path d="M14 21c3-1 4-4 4-7h-3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6c0 4-2 8-6 10z" />
                      </svg>
                      <span className={styles.quotePreviewName}>{preview}</span>
                      <ConfirmRemoveButton
                        title={t('ui.chatQuote.confirmRemove')}
                        onConfirm={() => { setQuotePreviewIdx(null); onRemovePendingQuote?.(i); }}
                        className={styles.filePreviewClose}
                        ariaLabel={t('ui.chatQuote.remove')}
                      >&times;</ConfirmRemoveButton>
                    </div>
                  </Popover>
                );
              })}
              {pendingImages.map((img, i) => {
                const fileName = img.path.split('/').pop() || img.path;
                const isImage = !img.isDir && /\.(png|jpe?g|gif|svg|bmp|webp|avif|ico|apng|jfif)$/i.test(fileName);
                const src = apiUrl(withViewParams(`/api/file-raw?path=${encodeURIComponent(img.path)}`, { project: viewProject }));
                return isImage ? (
                  <div key={img.path} className={styles.imagePreviewItem}>
                    <img
                      src={src}
                      className={styles.imagePreviewThumb}
                      alt={fileName}
                      role="button"
                      tabIndex={0}
                      onClick={() => setLightbox({ src, alt: fileName })}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setLightbox({ src, alt: fileName }); } }}
                    />
                    <ConfirmRemoveButton
                      title={t('ui.chatInput.confirmRemoveImage')}
                      onConfirm={() => onRemovePendingImage?.(i)}
                      className={styles.imagePreviewRemove}
                      ariaLabel={t('ui.chatInput.removeImage')}
                    >&times;</ConfirmRemoveButton>
                  </div>
                ) : (
                  <div key={img.path} className={styles.filePreviewChip} title={img.path}>
                    {img.isDir ? getFileIcon(fileName, 'directory') : (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                      </svg>
                    )}
                    <span className={styles.filePreviewName}>{img.isDir ? formatFolderPath(img.path) : fileName}</span>
                    <ConfirmRemoveButton
                      title={t('ui.chatInput.confirmRemoveFile')}
                      onConfirm={() => onRemovePendingImage?.(i)}
                      className={styles.filePreviewClose}
                      ariaLabel={t('ui.chatInput.removeImage')}
                    >&times;</ConfirmRemoveButton>
                  </div>
                );
              })}
              {uploadingItems && uploadingItems.map(item => (
                <div
                  key={item.id}
                  className={`${styles.imagePreviewItem} ${styles.imagePreviewUploading}`}
                  title={t('ui.chatInput.uploading')}
                  aria-label={t('ui.chatInput.uploading')}
                >
                  {item.previewUrl && (
                    <img src={item.previewUrl} className={styles.imagePreviewThumb} alt="" aria-hidden="true" />
                  )}
                  <div className={styles.imagePreviewSpinner}><Loading size="small" /></div>
                </div>
              ))}
            </div>
          )}
          <div className={styles.textareaWithGhost}>
            <textarea
              ref={inputRef}
              className={`${styles.chatTextarea}${focusExpand ? ` ${styles.chatTextareaFocused}` : ''}${ghostTwoLines ? ` ${styles.chatTextareaTwoLines}` : ''}`}
              placeholder={inputSuggestion ? '' : t('ui.chatInput.placeholder')}
              rows={1}
              onKeyDown={onKeyDown}
              onInput={handleTextareaInput}
              onPaste={handlePaste}
              onFocus={() => applyFocusExpand(true)}
              onBlur={() => applyFocusExpand(false)}
            />
            {inputSuggestion && inputEmpty && (
              <div ref={ghostRef} className={styles.ghostText}>{inputSuggestion}</div>
            )}
            {recording && interimText && (
              <div className={styles.interimPreview}>{interimText}</div>
            )}
          </div>
          <SlashCommandMenu
            open={slashMenuOpen}
            groups={slashMenuGroups}
            activeIndex={slashMenuActiveIndex}
            loading={slashMenuLoading}
            onHover={onSlashMenuHover}
            onSelect={onSlashMenuSelect}
            onClose={onSlashMenuClose}
          />
        </div>
        <div className={styles.chatInputBottom}>
          <div className={styles.chatInputBottomLeft}>
          <div className={styles.plusArea}>
            <button className={`${styles.plusBtn}${plusOpen ? ` ${styles.plusBtnOpen}` : ''}`} onClick={() => (plusOpen ? closePlusMenu() : setPlusOpen(true))} title={!isMobile ? t('ui.terminal.quickSettings') : t('ui.chatInput.more')}>
              {!isMobile ? <span className={styles.plusGlyph} style={SPARKLE_MASK_STYLE} aria-hidden="true" /> : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              )}
            </button>
            {plusOpen && (
              <>
              <div className={styles.plusOverlay} onClick={closePlusMenu} />
              <div className={`${styles.plusMenu}${!isMobile ? ` ${styles.plusMenuQuick}` : ''}`}>
                {!isMobile ? (
                  <>
                    {/* Upload lives as a top-level row of the (+) menu (same cascade-row look as the
                        settings rows below); pick/paste/drag all share the runUpload chain.
                        onMouseEnter 收起任何展开的级联行：顶层行不参与 hover-intent，从「历史会话」
                        等组斜向移入时若不显式收起，子菜单会残留展开。 */}
                    <button
                      className={chrome.quickMenuRow}
                      onClick={handleUploadPick}
                      onMouseEnter={() => { qmHover.cancel(); if (quickExpanded) setQuickExpanded(null); }}
                    >
                      <span className={chrome.quickMenuRowIcon}><UploadIcon /></span>
                      <span className={chrome.quickMenuLabel}>{t('ui.terminal.upload')}</span>
                    </button>
                    {/* Scheduled tasks — opens the manager modal. A top-level row like Upload,
                        so it shares the hover-intent collapse (moving diagonally from a cascaded
                        row must close the open submenu). Hidden when the host can't run a
                        scheduler (onOpenScheduleModal is null). */}
                    {onOpenScheduleModal && (
                      <button
                        className={chrome.quickMenuRow}
                        onClick={() => { closePlusMenu(); onOpenScheduleModal(); }}
                        onMouseEnter={() => { qmHover.cancel(); if (quickExpanded) setQuickExpanded(null); }}
                      >
                        <span className={chrome.quickMenuRowIcon}><ScheduleIcon /></span>
                        <span className={chrome.quickMenuLabel}>{t('ui.schedule.menuItem')}</span>
                      </button>
                    )}
                    {/* Context compaction settings (always present, independent of project binding) */}
                    {onOpenCompactionSettings && (
                      <button
                        className={chrome.quickMenuRow}
                        onClick={() => { closePlusMenu(); onOpenCompactionSettings(); }}
                        onMouseEnter={() => { qmHover.cancel(); if (quickExpanded) setQuickExpanded(null); }}
                      >
                        <span className={chrome.quickMenuRowIcon}><CompressIcon /></span>
                        <span className={chrome.quickMenuLabel}>{t('ui.contextCompaction.menuItem')}</span>
                        {compactionCount > 0 && <span className={chrome.quickMenuValue}>[{compactionCount}]</span>}
                      </button>
                    )}
                    {/* 桌面：与终端工具栏四芒星菜单同款级联结构（共享 QuickAutoApproveRows）。
                        改值必须走 AppBase handler（经 ChatView 钻取的 onAutoApproveChange /
                        onPlanAutoApproveChange），原因见组件内注释 */}
                    <QuickAutoApproveRows
                      autoApproveSeconds={autoApproveSeconds}
                      planAutoApproveSeconds={planAutoApproveSeconds}
                      askAutoAnswerMinutes={askAutoAnswerMinutes}
                      onAutoApproveChange={onAutoApproveChange}
                      onPlanAutoApproveChange={onPlanAutoApproveChange}
                      onAskAutoAnswerChange={onAskAutoAnswerChange}
                      expandedKey={quickExpanded}
                      onToggle={setQuickExpanded}
                      onHoverEnter={qmHover.enter}
                      onHoverLeave={qmHover.leave}
                      // 选「完全免审批」时整个菜单关闭，避免确认弹窗出现时菜单仍开着。
                      onRequestClose={closePlusMenu}
                      middle={
                        <ResumeSessionsRow
                          expanded={quickExpanded === 'history'}
                          onToggle={setQuickExpanded}
                          onHoverEnter={qmHover.enter}
                          onHoverLeave={qmHover.leave}
                          project={viewProject}
                          attachedUuid={attachedSid}
                          isStreaming={isStreaming}
                          onResumeSession={onResumeSession}
                        />
                      }
                    />
                    {/* AgentTeam ▸：自定义快捷方式 + 预设列表。AgentTeam 启动时默认开启；
                        仅当用户显式关闭（export CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=0）时整组隐藏 */}
                    {agentTeamEnabled && (
                      <div
                        className={`${chrome.quickMenuGroup} ${quickExpanded === 'agentteam' ? chrome.quickMenuGroupOpen : ''}`}
                        onMouseEnter={() => qmHover.enter('agentteam')}
                        onMouseLeave={() => qmHover.leave('agentteam')}
                      >
                        <button className={chrome.quickMenuRow} onClick={() => setQuickExpanded(quickExpanded === 'agentteam' ? null : 'agentteam')}>
                          <span className={chrome.quickMenuRowIcon}><ZapIcon /></span>
                          <span className={chrome.quickMenuLabel}>{t('ui.terminal.agentTeam')}</span>
                          <span className={chrome.quickMenuCaret}>▸</span>
                        </button>
                        <div className={chrome.quickMenuSubWrap}>
                          <div className={chrome.quickMenuSub}>
                            {onOpenPresetModal && (
                              <button className={`${styles.plusMenuItem} ${styles.plusMenuItemMuted} ${styles.quickMenuPresetItem}`} onClick={() => { closePlusMenu(); onOpenPresetModal(); }}>
                                {t('ui.terminal.customShortcuts')}
                              </button>
                            )}
                            {(presetItems || []).map(item => {
                              const isBuiltinRaw = item.builtinId && !item.modified;
                              const name = isBuiltinRaw ? t(item.teamName) : item.teamName;
                              const desc = isBuiltinRaw ? t(item.description) : item.description;
                              return (
                                <button key={item.id} className={`${styles.plusMenuItem} ${styles.quickMenuPresetItem}`} onClick={() => { closePlusMenu(); onPresetSend?.(desc); }} title={desc}>
                                  {name || desc}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {/* 移动端：保持原平铺菜单，仅 UltraPlan 移出为输入栏独立按钮 */}
                    {presetItems && presetItems.length > 0 && onOpenPresetModal && (
                      <button className={`${styles.plusMenuItem} ${styles.plusMenuItemMuted}`} onClick={() => { closePlusMenu(); onOpenPresetModal(); }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                        <span className={styles.presetLabel}>{t('ui.terminal.customShortcuts')}</span>
                      </button>
                    )}
                    {presetItems && presetItems.length > 0 && presetItems.map(item => {
                      const isBuiltinRaw = item.builtinId && !item.modified;
                      const name = isBuiltinRaw ? t(item.teamName) : item.teamName;
                      const desc = isBuiltinRaw ? t(item.description) : item.description;
                      return (
                        <button key={item.id} className={styles.plusMenuItem} onClick={() => {
                          closePlusMenu();
                          onPresetSend?.(desc);
                        }} title={desc}>
                          <ZapIcon />
                          <span className={styles.presetLabel}>{name || desc}</span>
                        </button>
                      );
                    })}
                    {onClearContext && (
                      <button className={styles.plusMenuItem} onClick={() => { closePlusMenu(); onClearContext(); }}>
                        <TrashIcon />
                        <span>{t('ui.chatInput.clearContext')}</span>
                      </button>
                    )}
                    <button className={styles.plusMenuItem} onClick={handleUploadPick}>
                      <UploadIcon />
                      <span>{t('ui.terminal.upload')}</span>
                    </button>
                    {/* Mobile: scheduled tasks entry (flat menu), mirrors the desktop row. */}
                    {onOpenScheduleModal && (
                      <button className={styles.plusMenuItem} onClick={() => { closePlusMenu(); onOpenScheduleModal(); }}>
                        <ScheduleIcon />
                        <span>{t('ui.schedule.menuItem')}</span>
                      </button>
                    )}
                    {/* Mobile: context compaction settings entry (flat menu), consistent with the desktop row */}
                    {onOpenCompactionSettings && (
                      <button className={styles.plusMenuItem} onClick={() => { closePlusMenu(); onOpenCompactionSettings(); }}>
                        <CompressIcon />
                        <span>{t('ui.contextCompaction.menuItem')}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
              </>
            )}
          </div>
          {/* UltraPlan / clear-context stay as standalone round buttons in the input bar (same order as
              the terminal toolbar); upload moved into the (+) menu.
              Mobile per requirement only lifts UltraPlan out; upload/clear stay in the (+) flat menu.
              桌面 ultraplanPopover 由 ChatView 组装（终端同款 UltraplanPanel + 守卫），
              按钮点击走 onOpenUltraPlan 开、onOpenChange 只关——镜像终端单向模式 */}
          {onOpenUltraPlan && (ultraplanPopover ? (
            <Popover
              trigger="click"
              placement="top"
              overlayClassName="ccv-ultraplan-popover"
              open={ultraplanPopover.open}
              onOpenChange={ultraplanPopover.onOpenChange}
              overlayInnerStyle={ultraplanPopover.overlayInnerStyle}
              content={ultraplanPopover.content}
            >
              <button className={`${styles.plusBtn}${ultraplanPopover.open ? ` ${styles.plusBtnUltraOpen}` : ''}`} title="UltraPlan" onClick={onOpenUltraPlan}>
                <span className={styles.plusGlyph} style={ULTRAPLAN_MASK_STYLE} aria-hidden="true" />
              </button>
            </Popover>
          ) : (
            <button className={styles.plusBtn} title="UltraPlan" onClick={onOpenUltraPlan}>
              <UltraplanIcon />
            </button>
          ))}
          {/* Left-cluster prompt-nav entry: rendered only in the SDK layout (micOnRight).
              Click opens a Popover driven by ChatView's promptNavPopover bundle. The legacy
              layout (--terminal with the PTY shown, mobile) keeps the mic in this slot
              instead — the two layouts are mutually exclusive via micOnRight. */}
          {micOnRight && promptNavPopover && (
            <Popover
              trigger="click"
              placement="topLeft"
              arrow={{ pointAtCenter: true }}
              autoAdjustOverflow={false}
              align={{ overflow: { adjustX: true, shiftY: true } }}
              overlayStyle={{ maxWidth: 400 }}
              overlayInnerStyle={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-light)', padding: 0 }}
              open={promptNavPopover.open}
              onOpenChange={promptNavPopover.onOpenChange}
              content={promptNavPopover.content}
            >
              <button
                type="button"
                className={styles.plusBtn}
                title={t('ui.userPromptNav')}
                aria-label={t('ui.userPromptNav')}
              >
                <img
                  src={promptNavPopover.avatarSrc}
                  className={styles.plusBtnAvatar}
                  alt=""
                  aria-hidden="true"
                />
              </button>
            </Popover>
          )}
          {/* Scheduled-task countdown entry: lives in the composer toolbar when the composer
              is the visible input surface (SDK layout / chat-only terminal layout); in the
              PTY-terminal layout the terminal's own toolbar hosts a copy instead (the
              composer is not rendered then). scheduleNavProps is null whenever the terminal
              toolbar hosts it, so the entry never double-renders. */}
          {scheduleNavProps && (
            <ScheduleNavButton
              {...scheduleNavProps}
              navBtnClass={styles.plusBtn}
              popoverPlacement="topLeft"
            />
          )}
          {!isMobile && onClearContextNow && (() => {
            // 与终端工具栏清空按钮同款 Popconfirm 气泡确认（非居中 Modal）：
            // i18n 是单句 "X？Y。" 结构，按 ? / ？ 拆成 title + description 以换行呈现
            const confirmFull = t('ui.chatInput.clearContextConfirm');
            const qIdx = Math.max(confirmFull.indexOf('？'), confirmFull.indexOf('?'));
            const confirmTitle = qIdx > 0 ? confirmFull.slice(0, qIdx + 1) : confirmFull;
            const confirmDesc = qIdx > 0 ? confirmFull.slice(qIdx + 1).trim() : null;
            return (
              <Popconfirm
                title={confirmTitle}
                description={confirmDesc}
                okText={t('ui.chatInput.clearContext')}
                cancelText={t('ui.common.confirmCancel')}
                okButtonProps={{ danger: true }}
                placement="top"
                onConfirm={onClearContextNow}
              >
                <button className={styles.plusBtn} title={t('ui.chatInput.clearContext')}>
                  <TrashIcon />
                </button>
              </Popconfirm>
            );
          })()}
          {!micOnRight && micButton}
          </div>
          {/* Middle: blood-bar portal slot. Mounted with the composer (hidden only on pure phones);
              in SDK mode terminalVisible is the scratch toggle, so the slot survives scratch open/close
              (same predicate as the early return above). flex-basis 200 + flex-shrink 1 fills up to
              200px; AppHeader portals LiveTagPopover in via createPortal. */}
          {!(isMobile && !isPad) && !(terminalVisible && !sdkMode) && setContextBarSlot && (
            <div className={styles.ctxBarSlot} ref={setContextBarSlot} />
          )}
          <div className={styles.chatInputBottomRight}>
          <div className={styles.chatInputHint}>
            {(isMobile && !isPad)
              ? null
              : (inputSuggestion && inputEmpty ? t('ui.chatInput.hintTab') : t('ui.chatInput.hintEnter'))}
          </div>
          {proxyChip && (
            <div className={styles.proxyChipSlot}>{proxyChip}</div>
          )}
          {/* SDK layout: mic moves to the right cluster, right after proxyChip and flush
              against send. The legacy layout renders mic on the left, so it is not rendered
              here — the two layouts are mutually exclusive via micOnRight. */}
          {micOnRight && micButton}
          <div className={styles.sendBtnWrap}>
            {(isStreaming || turnActive) && onStop ? (
              <button
                type="button"
                className={styles.sendBtn}
                onClick={onStop}
                title={t('ui.chatInput.stop')}
                aria-label={t('ui.chatInput.stop')}
              >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                  <rect x="1.5" y="1.5" width="9" height="9" rx="1.5" />
                </svg>
              </button>
            ) : sendDeferred ? (
              <button
                type="button"
                className={`${styles.sendBtn} ${styles.sendBtnDisabled}`}
                disabled
                title={t('ui.chatInput.uploading')}
                aria-label={t('ui.chatInput.uploading')}
              >
                <Loading size="small" />
              </button>
            ) : (
              <button
                type="button"
                className={`${styles.sendBtn} ${inputEmpty && !(pendingImages?.length) && !(pendingQuotes?.length) ? styles.sendBtnDisabled : ''}`}
                onClick={onSend}
                disabled={inputEmpty && !(pendingImages?.length) && !(pendingQuotes?.length)}
                title={t('ui.chatInput.send')}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="19" x2="12" y2="5" />
                  <polyline points="5 12 12 5 19 12" />
                </svg>
              </button>
            )}
          </div>
          </div>
        </div>
      </div>
      {lightbox && (
        <ImageLightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}

export default ChatInputBar;

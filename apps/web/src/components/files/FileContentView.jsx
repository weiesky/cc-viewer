import React, { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import { DownloadOutlined, CopyOutlined, CameraOutlined, CodeOutlined, TableOutlined } from '@ant-design/icons';
import { Modal, message } from 'antd';
import { apiUrl, withViewParams, withTargetParams } from '../../utils/apiUrl';
import { useMarkdownExport } from '../../hooks/useMarkdownExport';
import { detectMdExtensions } from '../../utils/mdExtensionDetect';
import { getPreviewKind, isDownloadOnlyPreview, isBinaryContentError } from '../../utils/previewKind.js';
import UnsupportedFilePreview from '../viewers/UnsupportedFilePreview';
import CsvPreview from '../viewers/CsvPreview';
import { parseCsv } from '../../utils/csvPreview';
import { reportSwallowed } from '../../utils/errorReport';
import { handleStaleChunk } from '../../utils/lazyWithReload';
import CodeMirror from '@uiw/react-codemirror';
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { showMinimap } from '@replit/codemirror-minimap';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { java } from '@codemirror/lang-java';
import { cpp } from '@codemirror/lang-cpp';
import { rust } from '@codemirror/lang-rust';
import { php } from '@codemirror/lang-php';
import { xml } from '@codemirror/lang-xml';
import { json } from '@codemirror/lang-json';
import { yaml } from '@codemirror/lang-yaml';
import { markdown } from '@codemirror/lang-markdown';
import { css } from '@codemirror/lang-css';
import { sql } from '@codemirror/lang-sql';
import { go } from '@codemirror/lang-go';
import { keymap } from '@codemirror/view';
import { t as i18n } from '../../i18n';
import { renderMarkdown } from '../../utils/markdown';
import { isMobile } from '../../env';
import styles from './FileContentView.module.css';

// 单独 chunk + 仅在打开 .md 文件时才加载，避免 ~850KB MDXEditor 进首屏。
// chunk 失效自愈见 utils/lazyWithReload.js；onReload 在 reload 前 200ms 触发，
// 给 antd toast 一帧时间画出来，让用户知道为啥页面突然刷。
const MdxEditorPanel = lazy(() =>
  import('./MdxEditorPanel').catch((err) =>
    handleStaleChunk('MdxEditorPanel', err, {
      onReload: () => message.warning(i18n('ui.chunkOutdatedReloading')),
    }),
  ),
);

// Feature flag：默认开；用户可在 devtools 里 localStorage.setItem('mdxEditorEnabled','false') 回退
function readMdxFeatureFlag() {
  try {
    return typeof localStorage !== 'undefined'
      ? localStorage.getItem('mdxEditorEnabled') !== 'false'
      : true;
  } catch {
    return true;
  }
}

const LANG_MAP = {
  js: javascript,
  jsx: javascript,
  mjs: javascript,
  cjs: javascript,
  ts: javascript,
  tsx: javascript,
  py: python,
  java: java,
  c: cpp,
  cpp: cpp,
  cc: cpp,
  cxx: cpp,
  h: cpp,
  hpp: cpp,
  go: go,
  rs: rust,
  php: php,
  html: xml,
  htm: xml,
  xml: xml,
  svg: xml,
  json: json,
  yml: yaml,
  yaml: yaml,
  md: markdown,
  markdown: markdown,
  css: css,
  scss: css,
  sass: css,
  less: css,
  sql: sql,
};

function getLanguageExtension(filePath) {
  const ext = filePath.split('.').pop()?.toLowerCase();
  return LANG_MAP[ext] ? [LANG_MAP[ext]()] : [];
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// 静态主题 Extension — 使用 CSS 变量以适配 light/dark
const editorTheme = EditorView.theme({
  '&': {
    backgroundColor: 'var(--bg-base-alt)',
    color: 'var(--text-primary)',
    height: '100%',
    overflow: 'visible',
  },
  // 隐藏 CodeMirror 内置行号栏（由外部行号栏替代），但保留 minimap
  '.cm-gutters:not(.cm-minimap-gutter)': {
    display: 'none',
  },
  // scroller 绝对定位以支持横向滚动
  '& .cm-scroller': {
    position: 'absolute',
    inset: '0',
    fontFamily: 'var(--font-mono)',
    fontSize: '12px',
    lineHeight: '1.5',
  },
  // minimap 样式（位置由插件自行管理）
  '.cm-minimap-gutter': {
    background: 'var(--bg-base-alt)',
    borderLeft: '1px solid var(--border-primary)',
  },
  '.cm-minimap-overlay': {
    border: '1px solid rgba(158, 174, 235, 0.8)',
    background: 'rgba(95, 110, 185, 0.45)',
    borderRadius: '2px',
    transition: 'opacity 0.2s ease',
  },
  '.cm-minimap-gutter:hover .cm-minimap-overlay': {
    border: '1px solid rgba(178, 194, 255, 0.95)',
    background: 'rgba(95, 110, 225, 0.45)',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--overlay-light-faint)',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--text-primary)',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: 'var(--color-selection-bg)',
  },
  // Search / Replace 面板
  '.cm-panels': {
    backgroundColor: 'var(--bg-container)',
    borderBottom: '1px solid var(--border-secondary)',
  },
  '.cm-panel.cm-search': {
    padding: '8px 12px 10px',
    fontSize: '13px',
    color: 'var(--text-primary)',
    backgroundColor: 'var(--bg-container)',
  },
  '.cm-panel.cm-search input[type=text], .cm-panel.cm-search input[main]': {
    height: '26px',
    padding: '2px 11px',
    fontSize: '100%',
    color: 'var(--text-primary)',
    backgroundColor: 'var(--bg-elevated)',
    border: '1px solid var(--border-light)',
    borderRadius: '6px',
    outline: 'none',
    transition: 'border-color 0.2s',
    verticalAlign: 'middle',
    boxSizing: 'border-box',
  },
  '.cm-panel.cm-search input[type=text]:focus': {
    borderColor: 'var(--color-primary)',
    boxShadow: '0 0 0 2px var(--color-primary-bg-light)',
  },
  // Overrides for CodeMirror's base-theme .cm-textfield/.cm-button. The base
  // theme's light/dark rules compile to the same (0,2,0) specificity as plain
  // theme selectors, so ties resolve by fragile stylesheet mount order. The
  // `&.cm-editor ` prefix compiles to `.ͼx.cm-editor …` (0,3,0), beating every
  // base rule deterministically — no `!important` needed.
  '&.cm-editor .cm-textfield': {
    height: '26px',
    padding: '2px 11px',
    fontSize: '100%',
    color: 'var(--text-primary)',
    backgroundColor: 'var(--bg-elevated)',
    border: '1px solid var(--border-light)',
    borderRadius: '6px',
    outline: 'none',
    verticalAlign: 'middle',
    boxSizing: 'border-box',
  },
  '&.cm-editor .cm-textfield:focus': {
    borderColor: 'var(--color-primary)',
    boxShadow: '0 0 0 2px var(--color-primary-bg-light)',
  },
  '.cm-panel.cm-search input[type=checkbox]': {
    accentColor: 'var(--color-primary)',
    width: '14px',
    height: '14px',
    verticalAlign: 'middle',
    marginRight: '4px',
    cursor: 'pointer',
  },
  // (0,3,1)/(0,4,1) selectors — already outrank every base-theme .cm-button
  // rule on specificity alone, no bump needed.
  '.cm-panel.cm-search button': {
    height: '26px',
    padding: '2px 12px',
    fontSize: '100%',
    color: 'var(--text-primary)',
    backgroundColor: 'transparent',
    backgroundImage: 'none',
    border: '1px solid var(--border-light)',
    borderRadius: '6px',
    cursor: 'pointer',
    transition: 'background 0.2s, border-color 0.2s, color 0.2s',
    verticalAlign: 'middle',
    lineHeight: '1',
  },
  '.cm-panel.cm-search button:hover': {
    color: 'var(--text-white)',
    backgroundColor: 'var(--overlay-light-faint)',
    backgroundImage: 'none',
    borderColor: 'var(--text-disabled)',
  },
  '.cm-panel.cm-search button:active': {
    backgroundColor: 'var(--overlay-light-medium)',
    backgroundImage: 'none',
  },
  // Same specificity bump for the base theme's .cm-button gradient.
  '&.cm-editor .cm-button': {
    height: '26px',
    padding: '2px 12px',
    fontSize: '100%',
    color: 'var(--text-primary)',
    backgroundColor: 'transparent',
    backgroundImage: 'none',
    border: '1px solid var(--border-light)',
    borderRadius: '6px',
    cursor: 'pointer',
    lineHeight: '1',
  },
  '&.cm-editor .cm-button:hover': {
    color: 'var(--text-white)',
    backgroundColor: 'var(--overlay-light-faint)',
    backgroundImage: 'none',
    borderColor: 'var(--text-disabled)',
  },
  // The base theme nests `&:active` gradients under its light/dark .cm-button
  // rules at (0,3,0) — this (0,4,0) rule must exist or the click-flash gradient
  // would win once `!important` is gone.
  '&.cm-editor .cm-button:active': {
    backgroundImage: 'none',
    backgroundColor: 'var(--overlay-light-medium)',
  },
  '.cm-panel.cm-search button[name=close]': {
    position: 'absolute',
    top: '8px',
    right: '8px',
    width: '28px',
    height: '28px',
    padding: '0',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '16px',
    color: 'var(--text-muted)',
    backgroundColor: 'transparent',
    border: 'none',
    borderRadius: '6px',
  },
  '.cm-panel.cm-search button[name=close]:hover': {
    color: 'var(--text-primary)',
    backgroundColor: 'var(--bg-surface)',
  },
  '.cm-panel.cm-search label': {
    fontSize: '13px',
    color: 'var(--text-light)',
    verticalAlign: 'middle',
    cursor: 'pointer',
  },
  '.cm-panel.cm-search label:hover': {
    color: 'var(--text-primary)',
  },
  '.cm-panel.cm-search [name=close]': {
    fontSize: '16px',
  },
  // Search match highlight colors (markdown inline-code scheme). Background/outline
  // only — no text color, so syntax highlighting inside matches stays intact.
  '.cm-searchMatch': {
    backgroundColor: 'color-mix(in srgb, var(--code-inline-color) 18%, transparent)',
    outline: '1px solid color-mix(in srgb, var(--code-inline-color) 45%, transparent)',
  },
  '.cm-searchMatch-selected': {
    backgroundColor: 'color-mix(in srgb, var(--code-inline-color) 40%, transparent)',
    outline: '2px solid var(--code-inline-color)',
  },
}, { dark: typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') !== 'light' : true });

// 语法高亮配色 — 调色板即 global.css 里的 --code-* 变量（暗色 = VS Code Dark+，
// 亮色 = GitHub Light）；此处 var() 第二参只是变量缺失时的防御兜底。
const highlightStyle = HighlightStyle.define([
  { tag: t.keyword, color: 'var(--code-keyword)' },
  { tag: [t.name, t.deleted, t.character, t.propertyName, t.macroName], color: 'var(--code-name)' },
  { tag: [t.function(t.variableName), t.labelName], color: 'var(--code-function)' },
  { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: 'var(--code-number)' },
  { tag: [t.definition(t.name), t.separator], color: 'var(--code-text)' },
  { tag: [t.typeName, t.className, t.changed, t.annotation, t.modifier, t.self, t.namespace], color: 'var(--code-type)' },
  { tag: [t.operator, t.operatorKeyword, t.url, t.escape, t.regexp, t.link, t.special(t.string)], color: 'var(--code-text)' },
  { tag: [t.meta, t.comment], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, color: 'var(--code-keyword)', textDecoration: 'underline' },
  { tag: t.heading, fontWeight: 'bold', color: 'var(--code-keyword)' },
  { tag: [t.atom, t.bool, t.special(t.variableName)], color: 'var(--code-keyword)' },
  { tag: [t.processingInstruction, t.string, t.inserted], color: 'var(--code-string)' },
  { tag: t.invalid, color: 'var(--code-error)' },
]);

const syntaxTheme = syntaxHighlighting(highlightStyle);

const ArchivePreview = lazy(() =>
  import('../viewers/ArchivePreview').catch((err) =>
    handleStaleChunk('ArchivePreview', err, {
      onReload: () => message.warning(i18n('ui.chunkOutdatedReloading')),
    }),
  ),
);

const AudioPreview = lazy(() =>
  import('../viewers/AudioPreview').catch((err) =>
    handleStaleChunk('AudioPreview', err, {
      onReload: () => message.warning(i18n('ui.chunkOutdatedReloading')),
    }),
  ),
);

const SubtitlePreview = lazy(() =>
  import('../viewers/SubtitlePreview').catch((err) =>
    handleStaleChunk('SubtitlePreview', err, {
      onReload: () => message.warning(i18n('ui.chunkOutdatedReloading')),
    }),
  ),
);

const PdfPreview = lazy(() =>
  import('../viewers/PdfPreview').catch((err) =>
    handleStaleChunk('PdfPreview', err, {
      onReload: () => message.warning(i18n('ui.chunkOutdatedReloading')),
    }),
  ),
);

function FileContentViewImpl({
  filePath,
  fileOpenId = 0,
  csv,
  onClose,
  editorSession,
  scrollToLine,
  scrollToMatch,
  onUpdateScroll,
  getRestoreScrollSnapshot,
  onConsumeScrollSnapshot,
  onDirtyChange,
  project,
  instance,
  readOnly: readOnlyProp = false,
  displayPath,
  target,          // optional; CLAUDE.md/skill browser modal — save resolves the
                   // navigation root from this target identity (query), not the
                   // project view root. filePath is already the absolute path.
}) {
  const [content, setContent] = useState(null);
  const [currentContent, setCurrentContent] = useState(null);
  const [error, setError] = useState(null);
  const [fileSize, setFileSize] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saveStatus, setSaveStatus] = useState(null);
  const [lineCount, setLineCount] = useState(0);
  const [closing, setClosing] = useState(false);
  const [binaryFallback, setBinaryFallback] = useState(null);
  if (binaryFallback?.path && binaryFallback.path !== filePath) setBinaryFallback(null);
  const [readOnlyEncoding, setReadOnlyEncoding] = useState(null);
  const readOnly = readOnlyProp || readOnlyEncoding?.path === filePath;
  const isMdFile = getPreviewKind(filePath) === 'markdown';
  const [viewMode, setViewMode] = useState(isMdFile ? 'markdown' : 'text');
  // Only an explicit Source click opts out of the table for this opening.
  // Selecting the same path again keeps currentContent, including unsaved edits.
  const [csvSourceFor, setCsvSourceFor] = useState(null);
  const showCsv = csv && csvSourceFor !== fileOpenId;
  const csvTable = useMemo(() => showCsv && currentContent !== null ? parseCsv(currentContent) : null,
    [showCsv, currentContent]);
  const csvScroller = useRef(null);
  const setCsvScroller = useCallback(el => { csvScroller.current = el; }, []);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  // MDX 编辑相关 state
  const [mdxFeatureEnabled] = useState(readMdxFeatureFlag);
  const [extensionDetected, setExtensionDetected] = useState(false);
  // MDXEditor 运行时解析失败（例如文件含 <system-reminder> 这类自定义 JSX 标签，
  // mdExtensionDetect 的正则白名单覆盖不到）时置 true，触发降级到旧 marked 渲染。
  // 每次切文件都会在 loadFileContent 里重置——单文件失败不污染其他文件。
  const [mdxParseErrored, setMdxParseErrored] = useState(false);
  const containerRef = useRef(null);
  const mounted = useRef(true);
  const saveTimeoutRef = useRef(null);
  const saveRef = useRef(null);
  const lineNumRef = useRef(null);
  const editorViewRef = useRef(null);
  const markdownPreviewRef = useRef(null);
  const downloadWrapRef = useRef(null);
  const editorWrapperRef = useRef(null);
  const mdxRef = useRef(null);
  // 解析失败 1-frame flash 守卫：MDXEditor 在同一 React commit 里既触发 onError，
  // 又把红色 "Parsing of the following markdown structure failed" 横幅写进 DOM。
  // setState 走下一帧才生效，浏览器可能在中间 paint 一次，用户看到一闪而过的红
  // 横幅。在 onError 同步把 wrapper.style.display='none'，让中间 paint 时 wrapper
  // 已经隐藏；下一帧 mdxParseErrored=true 让 wrapper 直接卸载，inline style 失效。
  const mdxWrapperRef = useRef(null);
  // 总是反映最新 filePath（不通过 useCallback closure），doSave 完成回调用它做
  // "保存中切文件 race" 的兜底比对：保存时 snapshot 当前 filePath，保存完成后
  // 若 filePathRef.current 已变（用户切到别的文件），不再 setContent，避免把
  // 旧文件的内容写到新文件的 state。
  const filePathRef = useRef(filePath);
  filePathRef.current = filePath;

  const isDirty = content !== null && currentContent !== null && content !== currentContent;

  // Lift dirty state so an external component (Search/replace) can refuse to overwrite a file
  // with unsaved edits. The cleanup reports clean on unmount so closing a dirty file can't leave
  // a stale "this path is dirty" pointer behind (there is no autosave — dirty is real).
  useEffect(() => {
    onDirtyChange?.(isDirty, filePath);
    return () => onDirtyChange?.(false, filePath);
  }, [isDirty, filePath, onDirtyChange]);

  // 「使用 MDX 编辑」= flag 开 + 非移动端 + 无扩展语法 + 未解析失败
  // 移动端直接降级到旧 marked 渲染：屏幕小 + 触屏体验差 + bundle 加载成本高，
  // GUI 编辑能力性价比不足，统一走 fallback 预览路径。
  const useMdxEditor = isMdFile && mdxFeatureEnabled && !isMobile && !extensionDetected && !mdxParseErrored && !readOnly;
  // 「展示旧 marked 预览」= viewMode='markdown' && !useMdx
  const useLegacyPreview = isMdFile && viewMode === 'markdown' && !useMdxEditor;

  // 当前活跃 viewer 类型。snapshot 严格按 viewerType 匹配恢复，避免跨视图位置乱跳。
  // 注意：useMdxEditor 已含 viewMode 隐式条件（mdx 仅在 markdown 视图下激活）。
  const viewerType = showCsv ? 'csv' : useMdxEditor ? 'mdx' : (useLegacyPreview ? 'markdown' : 'code');

  // ── 文件详情 scroll 位置记忆（write/edit 触发 remount 时跨实例恢复）─────────────
  // 用 ref 镜像 filePath / 回调，避免 throttle 闭包读到陈旧值（filePath 跨文件时 setState
  // 异步，scroll handler 里直接读 state 可能拿到旧路径写到新文件的 snapshot）。
  const scrollMemoFilePathRef = useRef(filePath);
  scrollMemoFilePathRef.current = filePath;
  const scrollMemoUpdateRef = useRef(onUpdateScroll);
  scrollMemoUpdateRef.current = onUpdateScroll;

  // trailing-edge throttle：onScroll 高频触发，100ms 内只上报一次（取最新值）。
  // unmount cleanup flush 一次，保证 fileVersion bump 前最后那一帧的位置不丢。
  const scrollSnapPendingRef = useRef(null);
  const scrollSnapTimerRef = useRef(null);
  const reportScrollSnap = useCallback((snap) => {
    scrollSnapPendingRef.current = snap;
    if (scrollSnapTimerRef.current) return;
    scrollSnapTimerRef.current = setTimeout(() => {
      scrollSnapTimerRef.current = null;
      const pending = scrollSnapPendingRef.current;
      if (pending) scrollMemoUpdateRef.current?.(pending);
    }, 100);
  }, []);
  const handleCsvScroll = useCallback(({ currentTarget }) => {
    reportScrollSnap({ path: filePath, viewerType: 'csv', top: currentTarget.scrollTop, left: currentTarget.scrollLeft });
  }, [filePath, reportScrollSnap]);
  useEffect(() => {
    return () => {
      // unmount 时 flush 待发的 snapshot —— remount 实例靠它恢复。
      if (scrollSnapTimerRef.current) {
        clearTimeout(scrollSnapTimerRef.current);
        scrollSnapTimerRef.current = null;
      }
      const pending = scrollSnapPendingRef.current;
      if (pending) scrollMemoUpdateRef.current?.(pending);
    };
  }, []);

  // 取当前文本：MDX 模式优先从 editor ref 读 markdown（保持 GUI 编辑里的最新值），
  // 否则走原 content/currentContent。
  // 空串兜底：跟 doSave 一致——MDX mount 早期可能返回 ''，若原文件非空则用
  // currentContent/content 回退，避免 Copy 按钮在快速点击时复制到空字符串。
  const getCurrentText = useCallback(() => {
    if (useMdxEditor && mdxRef.current?.getMarkdown) {
      try {
        const fromMdx = mdxRef.current.getMarkdown() ?? '';
        if (fromMdx.length > 0 || (content?.length ?? 0) === 0) {
          return fromMdx;
        }
      } catch {
        // fall through to legacy path
      }
    }
    return (isDirty ? currentContent : content) ?? '';
  }, [useMdxEditor, isDirty, currentContent, content]);

  const { handleCopy, handleSaveAs, handleSaveAsImage } = useMarkdownExport({
    getText: getCurrentText,
    getSnapshotTarget: useCallback(() => markdownPreviewRef.current, []),
    onDone: useCallback(() => setDownloadMenuOpen(false), []),
  });

  useEffect(() => {
    if (!downloadMenuOpen) return;
    const onDocClick = (e) => {
      if (downloadWrapRef.current && !downloadWrapRef.current.contains(e.target)) {
        setDownloadMenuOpen(false);
      }
    };
    const onKey = (e) => { if (e.key === 'Escape') setDownloadMenuOpen(false); };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [downloadMenuOpen]);

  const handleClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    const el = containerRef.current;
    if (el) {
      el.addEventListener('animationend', () => onClose(), { once: true });
    } else {
      onClose();
    }
  }, [closing, onClose]);

  // MDX onChange：把 markdown 同步到 currentContent，触发 isDirty + 行号刷新
  const handleMdxChange = useCallback((md) => {
    if (typeof md !== 'string') return;
    setCurrentContent(md);
    setLineCount(md.split('\n').length);
  }, []);

  // MDXEditor 解析失败：标志置位 + 一次性 toast。useMdxEditor 条件在下一次渲染就把
  // <MdxEditorPanel> 卸载，渲染回旧 marked 预览路径——用户看到的不是红色错误横幅，
  // 而是和 extensionDetected 命中时一致的"自动降级"体验。
  const handleMdxParseError = useCallback(() => {
    // 同步隐藏 wrapper（详见 mdxWrapperRef 注释）—— 必须在 setState 之前，否则浏
    // 览器可能在 React 下一帧 commit 之前 paint 一次红横幅。
    if (mdxWrapperRef.current) {
      mdxWrapperRef.current.style.display = 'none';
    }
    setMdxParseErrored(true);
    try {
      message.open({ key: 'mdxParseFallback', type: 'info', content: i18n('ui.mdEditor.parseFallbackToast') });
    } catch {
      // 没有 antd App context 也无所谓——降级本身已经发生
    }
  }, []);

  // viewMode 切换前的 dirty 守护：弹 confirm 让用户保存或丢弃
  const requestViewModeSwitch = useCallback((next) => {
    if (next === viewMode) return;
    if (!isDirty) { setViewMode(next); return; }
    Modal.confirm({
      title: i18n('ui.mdEditor.unsavedConfirmTitle'),
      content: i18n('ui.mdEditor.unsavedConfirmContent'),
      okText: i18n('ui.mdEditor.unsavedConfirmDiscard'),
      cancelText: i18n('ui.mdEditor.unsavedConfirmKeep'),
      okButtonProps: { danger: true },
      onOk: () => {
        // 丢弃：把 currentContent 回滚到 content（消除 isDirty）后再切
        setCurrentContent(content);
        setLineCount((content ?? '').split('\n').length);
        setViewMode(next);
      },
    });
  }, [viewMode, isDirty, content]);

  const doSave = useCallback(async () => {
    if (readOnly || binaryFallback || !isDirty) return;
    // MDX 模式下优先从 editor ref 取最新 markdown（onChange 是 debounced，currentContent 可能滞后）
    let saveContent = currentContent;
    if (useMdxEditor && mdxRef.current?.getMarkdown) {
      try {
        const fromMdx = mdxRef.current.getMarkdown();
        // 防御：MDX 在 mount 早期 / 状态异常时 getMarkdown() 可能返回 ''，
        // 若原文件非空则不要让空串覆盖（用 currentContent 兜底）。
        if (typeof fromMdx === 'string' && (fromMdx.length > 0 || (content?.length ?? 0) === 0)) {
          saveContent = fromMdx;
        }
      } catch {
        // fall through to currentContent
      }
    }
    // Snapshot 当前 filePath，用于保存完成后比对是否切了文件
    const startFilePath = filePathRef.current;
    setSaveStatus('saving');
    try {
      const res = await fetch(apiUrl(withViewParams(withTargetParams('/api/file-content', target), { project, instance })), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: filePath, content: saveContent, ...(editorSession ? { editorSession: true } : {}) }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      // 切文件后落空保护：若保存期间用户切到别的文件，filePathRef 已变，
      // 此时绝不能 setContent (会把旧文件的内容写到新文件的 state)
      if (mounted.current && filePathRef.current === startFilePath) {
        setContent(saveContent);
        setCurrentContent(saveContent);
        setFileSize(data.size);
        setSaveStatus('saved');
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = setTimeout(() => {
          if (mounted.current) setSaveStatus(null);
        }, 2000);
      }
    } catch (err) {
      if (mounted.current) {
        setSaveStatus('failed');
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = setTimeout(() => {
          if (mounted.current) setSaveStatus(null);
        }, 3000);
      }
    }
  }, [isDirty, filePath, currentContent, useMdxEditor, editorSession, project, instance, readOnly, target, binaryFallback]);

  saveRef.current = doSave;

  // CodeMirror has its own save keymap. In a CSV preview only handle
  // shortcuts inside this file view, never those of a different editor.
  useEffect(() => {
    if (!useMdxEditor && !(showCsv && isDirty)) return;
    const scope = showCsv ? containerRef.current : document;
    if (!scope) return;
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        saveRef.current?.();  // 内部已有 isDirty 守卫，不脏不发请求
      }
    };
    scope.addEventListener('keydown', onKeyDown);
    return () => scope.removeEventListener('keydown', onKeyDown);
  }, [useMdxEditor, showCsv, isDirty]);

  // 纵向滚动同步：CodeMirror 滚动时同步行号栏
  const scrollSyncExtension = useMemo(() =>
    EditorView.updateListener.of((update) => {
      if (update.geometryChanged || update.viewportChanged) {
        const scroller = update.view.scrollDOM;
        if (lineNumRef.current) {
          lineNumRef.current.scrollTop = scroller.scrollTop;
        }
      }
    }),
  []);

  // 手动绑定 scroll 事件以获得实时同步
  const onEditorCreate = useCallback((view) => {
    editorViewRef.current = view;
    const scroller = view.scrollDOM;
    const syncScroll = () => {
      if (lineNumRef.current) {
        lineNumRef.current.scrollTop = scroller.scrollTop;
      }
      // 同步上报视口顶部行号给 ChatView。elementAtHeight 兼容 soft-wrap / 异高 block，
      // 比 scrollTop/lineHeight 精准；view destroy 期间 try/catch 兜底。
      try {
        const block = view.elementAtHeight(scroller.scrollTop);
        const lineNum = view.state.doc.lineAt(block.from).number;
        reportScrollSnap({
          path: scrollMemoFilePathRef.current,
          viewerType: 'code',
          line: lineNum,
        });
      } catch {
        // ignored
      }
    };
    scroller.addEventListener('scroll', syncScroll);
    // 初始同步
    syncScroll();
  }, [reportScrollSnap]);

  const loadFileContent = useCallback(() => {
    const controller = new AbortController();
    mounted.current = true;
    setContent(null);
    setCurrentContent(null);
    setError(null);
    setBinaryFallback(null);
    setReadOnlyEncoding(null);
    setLoading(true);
    setLineCount(0);
    // 切换文件时重置 MDX 相关 state，避免上一个文件的扩展检测/解析错误跨文件污染
    setExtensionDetected(false);
    setMdxParseErrored(false);

    fetch(apiUrl(withViewParams(`/api/file-content?path=${encodeURIComponent(filePath)}${editorSession ? '&editorSession=true' : ''}`, { project, instance })), { signal: controller.signal })
      .then((r) => {
        if (!r.ok) {
          return r
            .json()
            .catch((error) => {
              if (error.name === 'AbortError' || controller.signal.aborted) throw error;
              reportSwallowed('fileContent.errorBody', error);
              return {};
            })
            .then((err) => {
              if (controller.signal.aborted) return null;
              if (!mounted.current) return null;
              if (isBinaryContentError(r.status, err)) {
                setContent(null);
                setCurrentContent(null);
                setFileSize(err.size || 0);
                setBinaryFallback({ path: filePath, size: err.size });
                setLoading(false);
                return null;
              }
              // 服务端 file-access-policy 现在统一返回 {error, reason, allowedRoots?}
              const reasonMsg = err.reason
                ? (i18n(`ui.fileLoadError.reason.${err.reason}`) || err.error)
                : (err.error || `HTTP ${r.status}`);
              const e = new Error(reasonMsg);
              if (err.allowedRoots) e.allowedRoots = err.allowedRoots;
              throw e;
            });
        }
        return r.json();
      })
      .then((data) => {
        if (data && mounted.current && !controller.signal.aborted) {
          setError(null);
          setContent(data.content);
          setCurrentContent(data.content);
          setFileSize(data.size);
          setReadOnlyEncoding(data.encoding || data.readOnly ? { path: filePath, encoding: data.encoding } : null);
          setLineCount(data.content.split('\n').length);
          setLoading(false);
          // 仅对 .md 且 flag 开启时做扩展检测，命中则提示 + 走旧 marked 渲染（自动 fallback）
          if (isMdFile && mdxFeatureEnabled) {
            const det = detectMdExtensions(data.content);
            if (det.anyExtension) {
              setExtensionDetected(true);
              try {
                // 用固定 key 去重，连续打开多个含扩展的 .md 不会叠 toast
                message.open({ key: 'mdxExtFallback', type: 'info', content: i18n('ui.mdEditor.extensionFallbackToast') });
              } catch {
                // 没 antd App 上下文也无所谓
              }
            }
          }
        }
      })
      .catch((err) => {
        if (mounted.current && !controller.signal.aborted && err.name !== 'AbortError') {
          setError(`${i18n('ui.fileLoadError')}: ${err.message}`);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [filePath, editorSession, isMdFile, mdxFeatureEnabled, project, instance]);

  useEffect(() => {
    const abort = loadFileContent();
    return () => {
      abort();
      mounted.current = false;
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    };
  }, [loadFileContent]);

  // 滚动到指定行；若带 scrollToMatch（搜索结果的列区间），选中该匹配以高亮
  useEffect(() => {
    if (showCsv || !scrollToLine || loading || content === null) return;
    // CodeMirror creates its view after the container mounts. Read the live
    // view on the next frame, including when switching from a CSV table.
    const frame = requestAnimationFrame(() => {
      const view = editorViewRef.current;
      if (!view?.dom.isConnected) return;
      const lineNum = Math.min(scrollToLine, view.state.doc.lines);
      const line = view.state.doc.line(lineNum);
      if (scrollToMatch && Number.isInteger(scrollToMatch.start) && Number.isInteger(scrollToMatch.end)) {
        const anchor = Math.min(line.from + scrollToMatch.start, line.to);
        const head = Math.min(line.from + scrollToMatch.end, line.to);
        view.dispatch({
          selection: { anchor, head },
          effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
        });
      } else {
        view.dispatch({
          effects: EditorView.scrollIntoView(line.from, { y: 'start' }),
        });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollToLine, scrollToMatch, loading, content, showCsv]);

  // 旧 marked 预览的 scroll 监听：记百分比（mermaid / 高亮异步渲染会撑高文档，
  // 用百分比比像素鲁棒）。content 变化 → markdown 重渲染 → 重新挂监听。
  useEffect(() => {
    if (!useLegacyPreview || loading || content === null) return;
    const el = markdownPreviewRef.current;
    if (!el) return;
    const handler = () => {
      if (el.scrollHeight <= 0) return;
      reportScrollSnap({
        path: scrollMemoFilePathRef.current,
        viewerType: 'markdown',
        percent: el.scrollTop / el.scrollHeight,
      });
    };
    el.addEventListener('scroll', handler);
    return () => el.removeEventListener('scroll', handler);
  }, [useLegacyPreview, loading, content, reportScrollSnap]);

  // MDX 编辑器 scroll 监听：MDXEditor 是 lazy chunk + 异步初始化，contenteditable
  // 未必立即在 DOM。轮询 50ms × 20 次（总 1s）找到 getScrollEl 暴露的容器再挂监听。
  useEffect(() => {
    if (!useMdxEditor || loading || content === null) return;
    let attachedEl = null;
    let cancelled = false;
    let retries = 0;
    let retryTimer = null;
    const handler = () => {
      if (!attachedEl || attachedEl.scrollHeight <= 0) return;
      reportScrollSnap({
        path: scrollMemoFilePathRef.current,
        viewerType: 'mdx',
        percent: attachedEl.scrollTop / attachedEl.scrollHeight,
      });
    };
    const tryAttach = () => {
      if (cancelled) return;
      const el = mdxRef.current?.getScrollEl?.();
      if (el) {
        attachedEl = el;
        attachedEl.addEventListener('scroll', handler);
      } else if (retries++ < 20) {
        retryTimer = setTimeout(tryAttach, 50);
      }
    };
    tryAttach();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (attachedEl) attachedEl.removeEventListener('scroll', handler);
    };
  }, [useMdxEditor, loading, content, reportScrollSnap]);

  // 恢复 scroll 位置：mount 完成 + 内容 ready + 无 scrollToLine（git diff 跳行优先）。
  // viewerType 严格匹配 + path 匹配，避免跨视图 / 跨文件错位。rAF 等首帧 layout，
  // CodeMirror / MDX 可能需要多轮重试拿到非空 view / 非空 scrollHeight。
  useEffect(() => {
    if (loading || content === null) return;
    if (scrollToLine) return;
    const snap = getRestoreScrollSnapshot?.();
    if (!snap || snap.path !== filePath || snap.viewerType !== viewerType) return;
    let cancelled = false;
    let retries = 0;
    const attempt = () => {
      if (cancelled) return;
      if (snap.viewerType === 'code') {
        const view = editorViewRef.current;
        // view.scrollDOM.clientHeight <= 0：CodeMirror mount 早期 measure 还没跑完，
        // 此时 dispatch scrollIntoView 会被零高度容器吞掉，consume 完就没第二次机会；
        // 走 RAF 重试直到 measure 完成。
        if (!view || !view.scrollDOM || view.scrollDOM.clientHeight <= 0) {
          if (retries++ < 10) requestAnimationFrame(attempt);
          return;
        }
        const lineNum = Math.max(1, Math.min(snap.line || 1, view.state.doc.lines));
        const line = view.state.doc.line(lineNum);
        // try/catch 兜底 view 在 RAF 间隙被 destroy 的微窗口（cancelled flag 已防大部分）
        try {
          view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'start' }) });
        } catch {
          // view destroyed mid-RAF — 静默忽略
        }
      } else if (snap.viewerType === 'csv') {
        const el = csvScroller.current;
        if ((!el || el.scrollHeight < snap.top + el.clientHeight) && retries++ < 10) {
          requestAnimationFrame(attempt);
          return;
        }
        el?.scrollTo(snap.left, snap.top);
      } else if (snap.viewerType === 'markdown') {
        const el = markdownPreviewRef.current;
        if (!el || el.scrollHeight <= 0) {
          if (retries++ < 10) requestAnimationFrame(attempt);
          return;
        }
        el.scrollTop = el.scrollHeight * (snap.percent || 0);
      } else if (snap.viewerType === 'mdx') {
        const el = mdxRef.current?.getScrollEl?.();
        if (!el || el.scrollHeight <= 0) {
          if (retries++ < 30) { setTimeout(attempt, 50); return; }
          return;
        }
        el.scrollTop = el.scrollHeight * (snap.percent || 0);
      }
      onConsumeScrollSnapshot?.();
    };
    requestAnimationFrame(attempt);
    return () => { cancelled = true; };
  }, [loading, content, viewerType, filePath, scrollToLine, getRestoreScrollSnapshot, onConsumeScrollSnapshot]);

  // viewerType 切换（用户在打开期间切 markdown ↔ text）→ 旧 viewerType 的 snapshot
  // 永远 match 不上新 viewerType，但留着会在切回老 viewerType 时拿到陈旧位置；主动清。
  const prevViewerTypeRef = useRef(viewerType);
  useEffect(() => {
    if (prevViewerTypeRef.current !== viewerType) {
      prevViewerTypeRef.current = viewerType;
      onConsumeScrollSnapshot?.();
    }
  }, [viewerType, onConsumeScrollSnapshot]);

  const extensions = useMemo(() => {
    const exts = [
      ...getLanguageExtension(filePath),
      syntaxTheme,
      scrollSyncExtension,
      keymap.of([{
        key: 'Mod-s',
        run: () => { if (!readOnly) saveRef.current?.(); return true; },
      }]),
    ];

    // 添加 minimap（优化配置）
    exts.push(
      showMinimap.compute(['doc'], (state) => {
        return {
          create: (view) => {
            const dom = document.createElement('div');
            return { dom };
          },
          displayText: 'characters', // 使用字符显示而非色块，更清晰
          showOverlay: 'mouse-over',  // 仅在鼠标悬停时显示 overlay，减少视觉干扰
        };
      })
    );

    return exts;
  }, [filePath, scrollSyncExtension, readOnly]);

  // 跟踪文档行数变化
  const handleChange = useCallback((value) => {
    if (readOnly) return;
    setCurrentContent(value);
    setLineCount(value.split('\n').length);
  }, [readOnly]);

  const saveStatusText = saveStatus === 'saving'
    ? i18n('ui.saving')
    : saveStatus === 'saved'
      ? i18n('ui.saved')
      : saveStatus === 'failed'
        ? i18n('ui.saveFailed')
        : null;

  // 生成行号
  const lineNumbers = useMemo(() => {
    if (showCsv || lineCount <= 0) return null;
    const lines = [];
    for (let i = 1; i <= lineCount; i++) {
      lines.push(<div key={i} className={styles.lineNumRow}>{i}</div>);
    }
    return lines;
  }, [lineCount, showCsv]);

  if (binaryFallback?.path === filePath) {
    return <UnsupportedFilePreview {...{ filePath, displayPath, onClose, project, instance }} kind="binary" contentDetected fileSize={binaryFallback.size} />;
  }

  return (
    <div ref={containerRef} className={`${styles.fileContentView}${closing ? ` ${styles.closing}` : ''}`}>
      {editorSession && (
        <div className={styles.editorBanner} onClick={handleClose} role="button" tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') handleClose(); }}>
          {i18n('ui.editorSession.banner')}
        </div>
      )}
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <button className={styles.backBtn} onClick={handleClose} title={i18n('ui.backToChat')}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6"/>
            </svg>
          </button>
          <span className={styles.filePath}>{displayPath || filePath}</span>
          {readOnlyEncoding?.path === filePath && readOnlyEncoding.encoding && <span className={styles.fileSize} title={i18n('ui.filePreview.utf16ReadOnly')}>UTF-16</span>}
          {fileSize > 0 && (
            <span className={styles.fileSize}>{formatFileSize(fileSize)}</span>
          )}
          {csvTable?.header.length > 0 && (
            <span className={styles.csvSize}>
              {i18n('ui.filePreview.csv.size', { rows: csvTable.rows.length, columns: csvTable.header.length })}
            </span>
          )}
        </div>
        <div className={styles.headerRight}>
          {saveStatusText && (
            <span className={`${styles.saveStatus} ${saveStatus === 'failed' ? styles.saveStatusFailed : saveStatus === 'saved' ? styles.saveStatusSaved : ''}`}>
              {saveStatusText}
            </span>
          )}
          {isMdFile && (
            <div className={styles.downloadWrap} ref={downloadWrapRef}>
              <button
                className={styles.viewToggleBtn}
                onClick={() => setDownloadMenuOpen(v => !v)}
                title={i18n('ui.saveAs')}
                aria-label={i18n('ui.saveAs')}
                aria-expanded={downloadMenuOpen}
              >
                <DownloadOutlined />
              </button>
              {downloadMenuOpen && (
                <div className={styles.downloadMenu}>
                  <button className={styles.downloadMenuItem} onClick={handleSaveAs}>
                    <DownloadOutlined />
                    <span>{i18n('ui.saveAsMd')}</span>
                  </button>
                  <button className={styles.downloadMenuItem} onClick={handleCopy}>
                    <CopyOutlined />
                    <span>{i18n('ui.copyTextContent')}</span>
                  </button>
                  <button
                    className={styles.downloadMenuItem}
                    onClick={handleSaveAsImage}
                    disabled={viewMode !== 'markdown' || useMdxEditor}
                    title={
                      viewMode !== 'markdown'
                        ? i18n('ui.saveAsImageHintMd')
                        : useMdxEditor
                          ? i18n('ui.mdEditor.saveAsImageDisabled')
                          : undefined
                    }
                  >
                    <CameraOutlined />
                    <span>{i18n('ui.saveAsImage')}</span>
                  </button>
                </div>
              )}
            </div>
          )}
          {/* MDX 状态下三态切换器（DiffSourceToggleWrapper 在 toolbar 里）已包含 source 模式访问，
              外层不再放重复按钮；fallback / 旧 marked / 含扩展自动降级 / 移动端 状态保留作为兜底入口。 */}
          {isMdFile && !useMdxEditor && (
            <button
              className={`${styles.viewToggleBtn}${viewMode === 'markdown' ? ` ${styles.viewToggleActive}` : ''}`}
              onClick={() => requestViewModeSwitch(viewMode === 'markdown' ? 'text' : 'markdown')}
              title={viewMode === 'markdown' ? i18n('ui.viewText') : i18n('ui.viewMarkdown')}
            >
              {viewMode === 'markdown' ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 3h20v18H2z"/><path d="M7 15V9l2 3 2-3v6"/><path d="M17 9l-2 3h4l-2 3"/>
                </svg>
              )}
              {viewMode === 'markdown' ? i18n('ui.viewText') : i18n('ui.viewMarkdown')}
            </button>
          )}
          {csv && !loading && content !== null && (
            <div className={styles.csvModes}>
              <button type="button" aria-pressed={showCsv} onClick={() => setCsvSourceFor(null)}>
                <TableOutlined aria-hidden="true" />{i18n('ui.filePreview.csv.table')}
              </button>
              <button type="button" aria-pressed={!showCsv} onClick={() => setCsvSourceFor(fileOpenId)}>
                <CodeOutlined aria-hidden="true" />{i18n('ui.filePreview.csv.raw')}
              </button>
            </div>
          )}
          {!readOnly && (!showCsv || isDirty) && <button
            className={styles.saveBtn}
            onClick={doSave}
            disabled={!isDirty || saveStatus === 'saving'}
            title={`${i18n('ui.save')} (Ctrl+S)`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
              <polyline points="17 21 17 13 7 13 7 21"/>
              <polyline points="7 3 7 8 15 8"/>
            </svg>
            {i18n('ui.save')}
          </button>}
          <button className={styles.closeBtn} onClick={handleClose} title={i18n('ui.backToChat')}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </div>
      <div className={styles.contentContainer}>
        {error && <div className={styles.error}>{error}</div>}
        {loading && !error && <div className={styles.loading}>{i18n('ui.loading')}</div>}
        {!loading && content !== null && viewMode === 'markdown' && isMdFile && useMdxEditor && (
          <div ref={mdxWrapperRef} style={{ display: 'contents' }}>
            <Suspense fallback={<div className={styles.loading}>{i18n('ui.loading')}</div>}>
              <MdxEditorPanel
                key={filePath}
                ref={mdxRef}
                initialMarkdown={content}
                onChange={handleMdxChange}
                onParseError={handleMdxParseError}
              />
            </Suspense>
          </div>
        )}
        {!loading && content !== null && useLegacyPreview && (
          <div ref={markdownPreviewRef} className={styles.markdownPreview} dangerouslySetInnerHTML={{ __html: renderMarkdown(isDirty ? currentContent : content) }} />
        )}
        {!loading && content !== null && showCsv && (
          <CsvPreview key={fileOpenId} table={csvTable} filePath={filePath} line={scrollToLine}
            scrollerRef={setCsvScroller} onScroll={handleCsvScroll} />
        )}
        {!loading && content !== null && !showCsv && !(viewMode === 'markdown' && isMdFile) && (
          <div className={styles.editorWrapper} ref={editorWrapperRef}>
            <div className={styles.lineNumCol} ref={lineNumRef}>
              {lineNumbers}
            </div>
            <div className={styles.editorCol}>
              <CodeMirror
                value={csv ? currentContent : content}
                height="100%"
                theme={editorTheme}
                extensions={extensions}
                readOnly={readOnly}
                editable={!readOnly}
                onChange={handleChange}
                onCreateEditor={onEditorCreate}
                basicSetup={{
                  lineNumbers: false,
                  foldGutter: false,
                  highlightActiveLine: true,
                  highlightSelectionMatches: true,
                  bracketMatching: true,
                  autocompletion: false,
                }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Keep this dispatcher hook-free: callers may replace preview paths in place.
export default function FileContentView(props) {
  const kind = getPreviewKind(props.filePath);
  if (kind === 'archive') {
    return (
      <Suspense fallback={<div className={styles.fileContentView}><div className={styles.loading}>{i18n('ui.loading')}</div></div>}>
        <ArchivePreview key={props.filePath} {...props} />
      </Suspense>
    );
  }
  if (kind === 'audio') {
    return (
      <Suspense fallback={<div className={styles.fileContentView}><div className={styles.loading}>{i18n('ui.loading')}</div></div>}>
        <AudioPreview key={props.filePath} {...props} />
      </Suspense>
    );
  }
  // Subtitle preview is read-only; an $EDITOR session must keep the editable
  // text editor so the terminal flow can actually save the file.
  if (kind === 'subtitle' && !props.editorSession) {
    return (
      <Suspense fallback={<div className={styles.fileContentView}><div className={styles.loading}>{i18n('ui.loading')}</div></div>}>
        <SubtitlePreview key={props.filePath} {...props} />
      </Suspense>
    );
  }
  // PDF preview is read-only by nature (binary), so unlike subtitle it needs no
  // editorSession guard: an $EDITOR session previews inline instead of a download placeholder.
  if (kind === 'pdf') {
    return (
      <Suspense fallback={<div className={styles.fileContentView}><div className={styles.loading}>{i18n('ui.loading')}</div></div>}>
        <PdfPreview key={props.filePath} {...props} />
      </Suspense>
    );
  }
  if (isDownloadOnlyPreview(kind)) return <UnsupportedFilePreview key={props.filePath} {...props} kind={kind} />;
  const csv = kind === 'csv' && !props.editorSession;
  return <FileContentViewImpl key={csv ? props.filePath : undefined} {...props} csv={csv} />;
}

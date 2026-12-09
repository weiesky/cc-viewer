import React, { useMemo, useRef, useEffect, useState } from 'react';
import * as Diff from 'diff';
import { t } from '../../i18n';
import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import python from 'highlight.js/lib/languages/python';
import java from 'highlight.js/lib/languages/java';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import php from 'highlight.js/lib/languages/php';
import ruby from 'highlight.js/lib/languages/ruby';
import swift from 'highlight.js/lib/languages/swift';
import kotlin from 'highlight.js/lib/languages/kotlin';
import css from 'highlight.js/lib/languages/css';
import scss from 'highlight.js/lib/languages/scss';
import xml from 'highlight.js/lib/languages/xml';
import json from 'highlight.js/lib/languages/json';
import yaml from 'highlight.js/lib/languages/yaml';
import markdown from 'highlight.js/lib/languages/markdown';
import bash from 'highlight.js/lib/languages/bash';
import sql from 'highlight.js/lib/languages/sql';
import 'highlight.js/styles/github-dark.css';
import styles from './FullFileDiffView.module.css';
import DiffMiniMap from './DiffMiniMap';
import { buildSplitRows, buildSplitInlineHighlights, buildCollapsibleRows, flattenDisplayRows, escapeHtml } from '../../utils/splitDiff';

// 注册语言
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('python', python);
hljs.registerLanguage('java', java);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('go', go);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('php', php);
hljs.registerLanguage('ruby', ruby);
hljs.registerLanguage('swift', swift);
hljs.registerLanguage('kotlin', kotlin);
hljs.registerLanguage('css', css);
hljs.registerLanguage('scss', scss);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('json', json);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sql', sql);

const LANG_MAP = {
  js: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  java: 'java',
  c: 'cpp',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  h: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  go: 'go',
  rs: 'rust',
  php: 'php',
  rb: 'ruby',
  swift: 'swift',
  kt: 'kotlin',
  css: 'css',
  scss: 'scss',
  sass: 'scss',
  less: 'css',
  html: 'xml',
  htm: 'xml',
  xml: 'xml',
  svg: 'xml',
  json: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  md: 'markdown',
  markdown: 'markdown',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  sql: 'sql',
};

function getLanguage(filePath) {
  const ext = filePath.split('.').pop()?.toLowerCase();
  return LANG_MAP[ext] || null;
}

function highlightLines(content, lang) {
  if (!content) return [];
  // 与 computeDiffLines 保持一致：CRLF 归一化后再切行，
  // 否则带 \r 的行会跟随 dl.html 渲染到 DOM，复制粘贴会带出 CR。
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lang) {
    try {
      const highlighted = hljs.highlight(normalized, { language: lang });
      return highlighted.value.split('\n');
    } catch {
      return lines.map(line => escapeHtml(line));
    }
  }
  return lines.map(line => escapeHtml(line));
}

function computeDiffLines(oldStr, newStr) {
  const normalizedOld = (oldStr || '').replace(/\r\n/g, '\n');
  const normalizedNew = (newStr || '').replace(/\r\n/g, '\n');
  const changes = Diff.diffLines(normalizedOld, normalizedNew);
  const lines = [];
  let oldLineNum = 1;
  let newLineNum = 1;

  for (const part of changes) {
    const partLines = part.value.replace(/\n$/, '').split('\n');
    if (part.value === '') continue;

    for (const text of partLines) {
      if (part.added) {
        lines.push({ type: 'add', oldNum: null, newNum: newLineNum++, text, oldIdx: null, newIdx: lines.filter(l => l.type !== 'del').length });
      } else if (part.removed) {
        lines.push({ type: 'del', oldNum: oldLineNum++, newNum: null, text, oldIdx: null, newIdx: null });
      } else {
        lines.push({ type: 'context', oldNum: oldLineNum++, newNum: newLineNum++, text, oldIdx: null, newIdx: null });
      }
    }
  }
  return lines;
}

// Side-by-side layout is rendered from a single vertical scroll container whose rows each
// hold both the old (left) and new (right) cells, so no two-pane scroll-sync JS is needed.
// Changed lines render as plain escaped text + <em> word segments (hljs escapes quotes
// differently and spans <span> boundaries, so word highlights cannot be overlaid on its
// HTML); context lines keep the hljs syntax color. Mode is resolved by the caller
// (GitDiffView) — this component only honors the `viewMode` prop.

export default function FullFileDiffView({ file_path, old_string, new_string, viewMode = 'unified' }) {
  const lineNumScrollRef = useRef(null);
  const codeScrollRef = useRef(null);
  const splitScrollRef = useRef(null);
  const isSplit = viewMode === 'split';

  // Collapsed-by-default unchanged runs: ids of the gaps the user has expanded. Reset
  // synchronously during render when the file/mode identity changes (rather than in a
  // post-paint effect) so a stale expansion set never flashes one frame on mode/file switch.
  const [expandedGaps, setExpandedGaps] = useState(() => new Set());
  const [gapResetKey, setGapResetKey] = useState(() => `${file_path}${viewMode}`);
  const currentGapKey = `${file_path}${viewMode}`;
  if (gapResetKey !== currentGapKey) {
    setGapResetKey(currentGapKey);
    setExpandedGaps(new Set());
  }
  const toggleGap = (id) => setExpandedGaps(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  // 纵向滚动同步：代码区滚动时同步行号列（仅 unified 布局有独立行号列）
  useEffect(() => {
    if (isSplit) return;
    const codeEl = codeScrollRef.current;
    const lineEl = lineNumScrollRef.current;
    if (!codeEl || !lineEl) return;
    const onScroll = () => { lineEl.scrollTop = codeEl.scrollTop; };
    codeEl.addEventListener('scroll', onScroll);
    return () => codeEl.removeEventListener('scroll', onScroll);
  });

  // 检测文件状态
  const isDeleted = !new_string || new_string.trim() === '';
  const isNew = !old_string || old_string.trim() === '';

  const lang = getLanguage(file_path);

  // 分别高亮旧内容和新内容
  const oldHighlightedLines = useMemo(
    () => highlightLines(old_string || '', lang),
    [old_string, lang]
  );
  const newHighlightedLines = useMemo(
    () => highlightLines(new_string || '', lang),
    [new_string, lang]
  );

  // 计算 unified diff 行
  const diffLines = useMemo(() => {
    if (isNew) {
      // 新文件：所有行都是 add
      const lines = (new_string || '').replace(/\r\n/g, '\n').split('\n');
      return lines.map((text, i) => ({
        type: 'add', oldNum: null, newNum: i + 1, text
      }));
    }
    if (isDeleted) {
      // 删除文件：所有行都是 del
      const lines = (old_string || '').replace(/\r\n/g, '\n').split('\n');
      return lines.map((text, i) => ({
        type: 'del', oldNum: i + 1, newNum: null, text
      }));
    }
    return computeDiffLines(old_string, new_string);
  }, [old_string, new_string, isDeleted, isNew]);

  // 将高亮行映射到 diff 行
  const highlightedDiffLines = useMemo(() => {
    let oldIdx = 0;
    let newIdx = 0;
    return diffLines.map(dl => {
      let html;
      if (dl.type === 'del') {
        html = oldHighlightedLines[oldIdx] ?? '';
        oldIdx++;
      } else if (dl.type === 'add') {
        html = newHighlightedLines[newIdx] ?? '';
        newIdx++;
      } else {
        // context: advance both
        html = newHighlightedLines[newIdx] ?? '';
        oldIdx++;
        newIdx++;
      }
      return { ...dl, html };
    });
  }, [diffLines, oldHighlightedLines, newHighlightedLines]);

  const addedCount = highlightedDiffLines.filter(l => l.type === 'add').length;
  const deletedCount = highlightedDiffLines.filter(l => l.type === 'del').length;

  // Split rows + per-changed-pair inline word highlights (split mode only).
  const splitRows = useMemo(
    () => (isSplit ? buildSplitRows(diffLines) : []),
    [isSplit, diffLines]
  );
  // Aggregate-capped so a large diff can't run a word-diff for every changed pair at once.
  const splitInline = useMemo(
    () => (isSplit ? buildSplitInlineHighlights(splitRows) : null),
    [isSplit, splitRows]
  );
  // Collapse long unchanged runs into gap bars (both modes). The classification depends only
  // on the diff rows; flattening depends on which gaps are expanded — split into two memos so
  // toggling one gap doesn't recompute the whole classification. Each entry carries the
  // source `index`; renderer and minimap share the flattened rows so they always agree.
  const unifiedCollapsible = useMemo(
    () => (isSplit ? [] : buildCollapsibleRows(highlightedDiffLines)),
    [isSplit, highlightedDiffLines]
  );
  const unifiedRows = useMemo(
    () => flattenDisplayRows(unifiedCollapsible, expandedGaps),
    [unifiedCollapsible, expandedGaps]
  );
  const splitCollapsible = useMemo(
    () => (isSplit ? buildCollapsibleRows(splitRows, { isContext: r => r.left?.kind === 'context' && r.right?.kind === 'context' }) : []),
    [isSplit, splitRows]
  );
  const splitRenderRows = useMemo(
    () => flattenDisplayRows(splitCollapsible, expandedGaps),
    [splitCollapsible, expandedGaps]
  );

  // Minimap inputs derived from the flattened (expanded-aware) rows. Split rows have no
  // `.type`, so reuse the kind-mapping; gap bars count as context.
  const unifiedMiniMapLines = useMemo(
    () => unifiedRows.map(r => (r.type === 'gapbar' ? { type: 'context' } : { type: r.item.type })),
    [unifiedRows]
  );
  const splitMiniMapLines = useMemo(
    () => splitRenderRows.map(r => {
      if (r.type === 'gapbar') return { type: 'context' };
      const row = r.item;
      return {
        type: row.left?.kind === 'context' && row.right?.kind === 'context'
          ? 'context'
          : (row.right?.kind === 'add' ? 'add' : 'del'),
      };
    }),
    [splitRenderRows]
  );

  // A collapsed-run "expand" bar. One-way: once a gap is expanded the bar is replaced by
  // its lines (no collapse-back bar), so it never re-occupies a row. `variant` picks CSS.
  const renderGapBar = (entry, variant) => (
    <button
      key={entry.id}
      type="button"
      className={`${styles.gapRow} ${variant === 'split' ? styles.gapRowSplit : styles.gapRowUnified}`}
      aria-expanded={false}
      onClick={() => toggleGap(entry.id)}
    >
      {t('ui.diffExpandLines', { count: entry.count })}
    </button>
  );

  // Render one side's content for a split cell. Changed (del/add) lines use escaped text +
  // <em> word segments; context lines reuse the hljs-highlighted HTML.
  const renderSplitCellContent = (cell, segs, highlighted) => {
    if (!cell || cell.kind === 'empty') return ' ';
    if ((cell.kind === 'del' || cell.kind === 'add') && segs) {
      return segs.map(s => (s.em ? `<em class="${styles.wordEm}">${escapeHtml(s.text)}</em>` : escapeHtml(s.text))).join('') || ' ';
    }
    return highlighted || ' ';
  };

  if (isSplit) {
    return (
      <div className={styles.fullFileDiffView}>
        <div className={styles.diffSummary}>
          {addedCount > 0 && <span className={styles.addedBadge}>+{addedCount}</span>}
          {deletedCount > 0 && <span className={styles.deletedBadge}>-{deletedCount}</span>}
        </div>
        <div className={styles.splitCodeContainer}>
          <div className={styles.splitScroll} ref={splitScrollRef}>
            <div className={styles.splitInner}>
              {splitRenderRows.map((entry) => {
                if (entry.type === 'gapbar') return renderGapBar(entry, 'split');
                const row = entry.item;
                return (
                  <div key={`l${entry.index}`} className={styles.splitRow}>
                    {['left', 'right'].map(side => {
                      const cell = row[side];
                      // Word highlights keyed by the ORIGINAL splitRows index, not the
                      // display position (a collapsed gap shifts display indices).
                      const segs = splitInline ? splitInline[entry.index]?.[side] : null;
                      const highlighted = side === 'left'
                        ? oldHighlightedLines[(cell?.num ?? 0) - 1]
                        : newHighlightedLines[(cell?.num ?? 0) - 1];
                      const kindClass =
                        cell?.kind === 'del' ? styles.splitCellDel
                        : cell?.kind === 'add' ? styles.splitCellAdd
                        : cell?.kind === 'empty' ? styles.splitCellEmpty
                        : styles.splitCellContext;
                      return (
                        <div key={side} className={`${styles.splitCell} ${kindClass}`}>
                          <span className={styles.splitGutter}>{cell?.num ?? ''}</span>
                          <span
                            className={styles.splitCellContent}
                            dangerouslySetInnerHTML={{ __html: renderSplitCellContent(cell, segs, highlighted) }}
                          />
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
          <DiffMiniMap diffLines={splitMiniMapLines} scrollRef={splitScrollRef} />
        </div>
      </div>
    );
  }

  return (
    <div className={styles.fullFileDiffView}>
      <div className={styles.diffSummary}>
        {addedCount > 0 && <span className={styles.addedBadge}>+{addedCount}</span>}
        {deletedCount > 0 && <span className={styles.deletedBadge}>-{deletedCount}</span>}
      </div>
      <div className={styles.codeContainer}>
        <div className={styles.lineNumberCol} ref={lineNumScrollRef}>
          {unifiedRows.map((entry) => {
            if (entry.type === 'gapbar') {
              // Gutter twin of the expand bar: same row height + opaque bg so the column's
              // border-right divider is hidden behind it (the bar reads as one continuous row).
              return <div key={entry.id} className={`${styles.gapRow} ${styles.gapRowGutter}`} aria-hidden="true" />;
            }
            const dl = entry.item;
            let numClass = styles.lineNumNormal;
            if (dl.type === 'add') numClass = styles.lineNumAdd;
            else if (dl.type === 'del') numClass = styles.lineNumDelete;
            return (
              <div key={`n${entry.index}`} className={`${styles.lineNumRow} ${numClass}`}>
                <span className={styles.oldLineNum}>{dl.oldNum ?? ''}</span>
                <span className={styles.newLineNum}>{dl.newNum ?? ''}</span>
              </div>
            );
          })}
        </div>
        <div className={styles.codeColWrap}>
          <div className={styles.codeCol} ref={codeScrollRef}>
            <div className={styles.codeInner}>
              {unifiedRows.map((entry) => {
                if (entry.type === 'gapbar') return renderGapBar(entry, 'unified');
                const dl = entry.item;
                let lineClass;
                if (dl.type === 'add') lineClass = styles.lineAdd;
                else if (dl.type === 'del') lineClass = styles.lineDelete;
                else lineClass = styles.lineNormal;

                const prefix = dl.type === 'add' ? '+' : dl.type === 'del' ? '-' : ' ';

                return (
                  <div key={`c${entry.index}`} className={`${styles.codeLine} ${lineClass}`}>
                    <span className={styles.linePrefix}>{prefix}</span>
                    <span
                      className={styles.lineContent}
                      dangerouslySetInnerHTML={{ __html: dl.html || ' ' }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
          <DiffMiniMap diffLines={unifiedMiniMapLines} scrollRef={codeScrollRef} />
        </div>
      </div>
    </div>
  );
}

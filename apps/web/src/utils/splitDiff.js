/**
 * Side-by-side (split) diff helpers for the git full-file diff view.
 *
 * Pure functions so the pairing / inline-highlight / view-mode-resolution logic can be
 * unit-tested in isolation (same convention as toolsDiff.js). All comments are English
 * per project rule.
 *
 * The split layout derives from the SAME unified `diffLines` array the unified view and
 * the +/- badges use, so rows / counts / minimap markers never diverge (it also inherits
 * the existing new-file / deleted-file / trailing-newline semantics for free).
 */
import * as Diff from 'diff';

export const DIFF_VIEW_MODES = ['unified', 'split'];

/**
 * Collapse long unchanged runs into clickable gap bars (GitHub-style), shared by the
 * unified and split diff views.
 *
 * The classifier is a predicate so the caller's item objects stay intact (their `type` /
 * `kind` fields drive rendering and minimap colors — never overwrite them). Each emitted
 * entry carries the original input `index` so parallel arrays (e.g. splitInline) and React
 * keys can use the source position rather than the display position.
 *
 * Collapse rules (contextLines defaults to 3):
 *   - middle run (changes on both sides): collapse when run.length > 2*contextLines + 1,
 *     keeping `contextLines` head + a gap + `contextLines` tail.
 *   - leading run (start of file): collapse when run.length > contextLines, keeping only
 *     the inner `contextLines` tail (gap first).
 *   - trailing run (end of file): collapse when run.length > contextLines, keeping only
 *     the inner `contextLines` head (gap last).
 * A file with zero change entries is never collapsed.
 *
 * @param {Array} items
 * @param {{ contextLines?: number, isContext?: (item:any)=>boolean }} [opts]
 * @returns {Array<{type:'line', item:any, index:number} |
 *                 {type:'gap', id:string, count:number, hidden:Array<{item:any, index:number}>}>}
 */
export function buildCollapsibleRows(items, { contextLines = 3, isContext = (it) => it.type === 'context' } = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const hasChange = items.some((it) => !isContext(it));
  if (!hasChange) return items.map((item, index) => ({ type: 'line', item, index }));

  const isChangeAt = (i) => i >= 0 && i < items.length && !isContext(items[i]);
  const out = [];
  let i = 0;
  while (i < items.length) {
    if (!isContext(items[i])) {
      out.push({ type: 'line', item: items[i], index: i });
      i++;
      continue;
    }
    // Maximal context run [start, end).
    const start = i;
    while (i < items.length && isContext(items[i])) i++;
    const end = i;
    const run = items.slice(start, end);
    const runLen = run.length;
    const hasChangeBefore = isChangeAt(start - 1);
    const hasChangeAfter = isChangeAt(end);

    const pushLine = (offset) => out.push({ type: 'line', item: run[offset], index: start + offset });
    const pushGap = (hiddenStart, hiddenEnd) => {
      const hidden = [];
      for (let k = hiddenStart; k < hiddenEnd; k++) hidden.push({ item: run[k], index: start + k });
      out.push({ type: 'gap', id: `gap-${start}`, count: hidden.length, hidden });
    };

    if (hasChangeBefore && hasChangeAfter && runLen > 2 * contextLines + 1) {
      for (let k = 0; k < contextLines; k++) pushLine(k);
      pushGap(contextLines, runLen - contextLines);
      for (let k = runLen - contextLines; k < runLen; k++) pushLine(k);
    } else if (!hasChangeBefore && hasChangeAfter && runLen > contextLines) {
      pushGap(0, runLen - contextLines);
      for (let k = runLen - contextLines; k < runLen; k++) pushLine(k);
    } else if (hasChangeBefore && !hasChangeAfter && runLen > contextLines) {
      for (let k = 0; k < contextLines; k++) pushLine(k);
      pushGap(contextLines, runLen);
    } else {
      for (let k = 0; k < runLen; k++) pushLine(k);
    }
  }
  return out;
}

/**
 * Flatten a collapsible display model into the visible row list given which gaps are
 * expanded. A collapsed gap contributes one 'gapbar' (dir 'expand'); once expanded the gap
 * bar is REPLACED by its hidden lines (no collapse-back bar — re-collapsing would waste a
 * row and break the file's reading continuity). Consumed by BOTH the renderer and the
 * minimap so they always agree on what is on screen.
 *
 * Round-trip invariant: flattenDisplayRows(rows, allGapIds).filter(line).map(item) deep-
 * equals the original items array.
 *
 * @param {Array} displayRows output of buildCollapsibleRows
 * @param {Set<string>} expandedIds
 * @returns {Array<{type:'line', item:any, index:number} |
 *                 {type:'gapbar', id:string, count:number, dir:'expand'}>}
 */
export function flattenDisplayRows(displayRows, expandedIds) {
  const out = [];
  for (const entry of displayRows || []) {
    if (entry.type === 'line') {
      out.push(entry);
    } else if (entry.type === 'gap') {
      if (expandedIds && expandedIds.has(entry.id)) {
        for (const h of entry.hidden) out.push({ type: 'line', item: h.item, index: h.index });
      } else {
        out.push({ type: 'gapbar', id: entry.id, count: entry.count, dir: 'expand' });
      }
    }
  }
  return out;
}

/**
 * Escape text for safe injection as HTML element content (never into attributes).
 * Note: helpers.js exports a different escapeHtml that also escapes quotes and returns ''
 * for falsy input; that module pulls in an SVG import chain that node-test cannot load, so
 * this file keeps its own element-content-only variant. Do not use it for attribute values.
 */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Build left/right rows for the side-by-side layout from unified diff lines.
 *
 * Input: the array produced by FullFileDiffView.computeDiffLines (and its new/deleted-file
 * branches): [{ type: 'add'|'del'|'context', oldNum, newNum, text }]. jsdiff emits a removed
 * run followed by an added run per change block; regions can also start with an added part
 * (line shuffles), which the region flush handles.
 *
 * Pairing: accumulate a contiguous del-run and add-run, flush on a context line or end of
 * input, and pair index-by-index. Extra lines on the longer side pair with an `empty` cell.
 * Context lines appear on both sides.
 *
 * @param {Array<{type:string, oldNum:number|null, newNum:number|null, text:string}>} diffLines
 * @returns {Array<{left: {num:number|null, text:string, kind:string}|null,
 *                  right:{num:number|null, text:string, kind:string}|null}>}
 */
export function buildSplitRows(diffLines) {
  const rows = [];
  let dels = [];
  let adds = [];

  const flush = () => {
    if (!dels.length && !adds.length) return;
    const len = Math.max(dels.length, adds.length);
    for (let i = 0; i < len; i++) {
      const d = dels[i] || null;
      const a = adds[i] || null;
      rows.push({
        left: d ? { num: d.oldNum, text: d.text, kind: 'del' } : { num: null, text: '', kind: 'empty' },
        right: a ? { num: a.newNum, text: a.text, kind: 'add' } : { num: null, text: '', kind: 'empty' },
      });
    }
    dels = [];
    adds = [];
  };

  for (const line of diffLines || []) {
    if (line.type === 'del') {
      dels.push(line);
    } else if (line.type === 'add') {
      adds.push(line);
    } else {
      // context (or anything else) flushes the pending change region, then spans both panes.
      flush();
      rows.push({
        left: { num: line.oldNum, text: line.text, kind: 'context' },
        right: { num: line.newNum, text: line.text, kind: 'context' },
      });
    }
  }
  flush();
  return rows;
}

// Cap word-level highlighting on very long lines to bound the hot path on large files
// (the server permits diffs up to ~5MB).
const INLINE_HIGHLIGHT_MAX_CHARS = 1000;
// Aggregate cap across all pairs in one render: beyond this many total changed chars we
// stop computing per-word diffs, so a multi-MB file can't block the main thread.
const INLINE_HIGHLIGHT_MAX_TOTAL_CHARS = 200000;

/**
 * Compute inline word highlights for every changed del/add pair, with an aggregate budget.
 * Returns an array parallel to `rows` (null for rows that are not changed pairs, and for
 * changed pairs once the aggregate budget is exhausted — those render without word marks).
 */
export function buildSplitInlineHighlights(rows) {
  let total = 0;
  return (rows || []).map(row =>
    row.left?.kind === 'del' && row.right?.kind === 'add'
      ? (() => {
          total += row.left.text.length + row.right.text.length;
          return total <= INLINE_HIGHLIGHT_MAX_TOTAL_CHARS
            ? inlineHighlights(row.left.text, row.right.text)
            : null;
        })()
      : null
  );
}

/**
 * Compute inline (word-level) highlight segments for a changed old/new pair.
 *
 * Returns `{ left: [{text, em}], right: [{text, em}] }` where `em: true` marks the changed
 * segments. Uses diffWordsWithSpace so each side's segments re-join to its exact original
 * text. Skipped (returns whole-line `em: true` on both sides) for pairs over the char cap.
 *
 * @param {string} oldText
 * @param {string} newText
 * @returns {{left: Array<{text:string, em:boolean}>, right: Array<{text:string, em:boolean}>}}
 */
export function inlineHighlights(oldText, newText) {
  const oldStr = oldText == null ? '' : String(oldText);
  const newStr = newText == null ? '' : String(newText);
  if (oldStr.length > INLINE_HIGHLIGHT_MAX_CHARS || newStr.length > INLINE_HIGHLIGHT_MAX_CHARS) {
    return {
      left: [{ text: oldStr, em: true }],
      right: [{ text: newStr, em: true }],
    };
  }
  const parts = Diff.diffWordsWithSpace(oldStr, newStr);
  const left = [];
  const right = [];
  for (const part of parts) {
    if (part.added) {
      right.push({ text: part.value, em: true });
    } else if (part.removed) {
      left.push({ text: part.value, em: true });
    } else {
      left.push({ text: part.value, em: false });
      right.push({ text: part.value, em: false });
    }
  }
  return { left, right };
}

/**
 * Resolve the effective diff view mode from the persisted preference, the sdk default and
 * whether split is allowed on this device.
 *
 * Precedence:
 *   1. allowSplit === false  -> 'unified' (mobile / iPad stays unified).
 *   2. a valid stored prefValue ('unified' | 'split') wins over the sdk default.
 *   3. sdkDefault === true   -> 'split' (ccv --sdk, user has not chosen).
 *   4. otherwise             -> 'unified'.
 * Unknown / junk pref values are treated as unset so a corrupted preference never crashes
 * the view (and preferences starts as null on boot).
 */
export function resolveDiffViewMode({ prefValue, sdkDefault = false, allowSplit = true } = {}) {
  if (!allowSplit) return 'unified';
  const valid = DIFF_VIEW_MODES.includes(prefValue) ? prefValue : null;
  if (valid) return valid;
  return sdkDefault ? 'split' : 'unified';
}

/**
 * Unit tests for src/utils/splitDiff.js
 * (buildSplitRows / inlineHighlights / resolveDiffViewMode / escapeHtml)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as Diff from 'diff';
import {
  buildSplitRows,
  buildSplitInlineHighlights,
  buildCollapsibleRows,
  flattenDisplayRows,
  inlineHighlights,
  resolveDiffViewMode,
  escapeHtml,
} from '../src/utils/splitDiff.js';

// Build unified diff lines exactly like FullFileDiffView.computeDiffLines does.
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
      if (part.added) lines.push({ type: 'add', oldNum: null, newNum: newLineNum++, text });
      else if (part.removed) lines.push({ type: 'del', oldNum: oldLineNum++, newNum: null, text });
      else lines.push({ type: 'context', oldNum: oldLineNum++, newNum: newLineNum++, text });
    }
  }
  return lines;
}

// New-file branch (mirrors FullFileDiffView): every line is an add; split('\n') keeps a
// phantom trailing empty line for '\n'-terminated content.
function newFileDiffLines(content) {
  return (content || '').replace(/\r\n/g, '\n').split('\n')
    .map((text, i) => ({ type: 'add', oldNum: null, newNum: i + 1, text }));
}

// Deleted-file branch (mirrors FullFileDiffView): every line is a del.
function deletedFileDiffLines(content) {
  return (content || '').replace(/\r\n/g, '\n').split('\n')
    .map((text, i) => ({ type: 'del', oldNum: i + 1, newNum: null, text }));
}

describe('buildSplitRows', () => {
  it('equal adds and dels pair index-by-index', () => {
    const rows = buildSplitRows(computeDiffLines('a\nb\nc', 'a\nX\nc'));
    const changed = rows.filter(r => r.left.kind !== 'context' || r.right.kind !== 'context');
    assert.equal(changed.length, 1);
    assert.deepEqual(changed[0].left, { num: 2, text: 'b', kind: 'del' });
    assert.deepEqual(changed[0].right, { num: 2, text: 'X', kind: 'add' });
  });

  it('context lines appear on both sides with their own line numbers', () => {
    const rows = buildSplitRows(computeDiffLines('a\nb\nc', 'a\nX\nc'));
    assert.deepEqual(rows[0], {
      left: { num: 1, text: 'a', kind: 'context' },
      right: { num: 1, text: 'a', kind: 'context' },
    });
    assert.deepEqual(rows[2], {
      left: { num: 3, text: 'c', kind: 'context' },
      right: { num: 3, text: 'c', kind: 'context' },
    });
  });

  it('extra adds produce empty left cells', () => {
    // one del, two adds
    const rows = buildSplitRows(computeDiffLines('a\nb\nc', 'a\nX\nY\nc'));
    const region = rows.slice(1, 3);
    assert.deepEqual(region[0].left, { num: 2, text: 'b', kind: 'del' });
    assert.deepEqual(region[0].right, { num: 2, text: 'X', kind: 'add' });
    assert.deepEqual(region[1].left, { num: null, text: '', kind: 'empty' });
    assert.deepEqual(region[1].right, { num: 3, text: 'Y', kind: 'add' });
  });

  it('extra dels produce empty right cells', () => {
    const rows = buildSplitRows(computeDiffLines('a\nb\nc\nd', 'a\nX\nd'));
    // rows: [context a][del b + add X][del c + empty][context d]
    assert.deepEqual(rows[1].left, { num: 2, text: 'b', kind: 'del' });
    assert.deepEqual(rows[1].right, { num: 2, text: 'X', kind: 'add' });
    assert.deepEqual(rows[2].left, { num: 3, text: 'c', kind: 'del' });
    assert.deepEqual(rows[2].right, { num: null, text: '', kind: 'empty' });
  });

  it('add-first region (line shuffle) flushes correctly', () => {
    const rows = buildSplitRows(computeDiffLines('a\nb', 'x\na\nb'));
    // first row: empty left + add 'x'; then context a,b on both sides
    assert.deepEqual(rows[0].left, { num: null, text: '', kind: 'empty' });
    assert.deepEqual(rows[0].right, { num: 1, text: 'x', kind: 'add' });
    assert.deepEqual(rows[1].left, { num: 1, text: 'a', kind: 'context' });
    assert.deepEqual(rows[1].right, { num: 2, text: 'a', kind: 'context' });
  });

  it('CRLF is normalized before splitting', () => {
    const rows = buildSplitRows(computeDiffLines('a\r\nb', 'a\r\nB'));
    const changed = rows.find(r => r.left.kind === 'del');
    assert.equal(changed.left.text, 'b');
    assert.equal(changed.right.text, 'B');
  });

  it('new file (all adds) pairs every line with an empty left cell', () => {
    const rows = buildSplitRows(newFileDiffLines('a\nb\nc'));
    assert.equal(rows.length, 3);
    for (let i = 0; i < 3; i++) {
      assert.equal(rows[i].left.kind, 'empty');
      assert.equal(rows[i].right.kind, 'add');
      assert.equal(rows[i].right.num, i + 1);
    }
  });

  it('new file ending with newline keeps the phantom trailing add (parity with unified)', () => {
    // 'a\nb\n' → split('\n') → ['a','b',''] so 3 add rows; buildSplitRows must not drop it.
    const rows = buildSplitRows(newFileDiffLines('a\nb\n'));
    assert.equal(rows.length, 3);
    assert.equal(rows[2].right.text, '');
    assert.equal(rows[2].right.kind, 'add');
  });

  it('empty input → no rows', () => {
    assert.deepEqual(buildSplitRows([]), []);
    assert.deepEqual(buildSplitRows(null), []);
  });

  it('deleted file (all dels) pairs every line with an empty right cell', () => {
    const rows = buildSplitRows(deletedFileDiffLines('a\nb\nc'));
    assert.equal(rows.length, 3);
    for (let i = 0; i < 3; i++) {
      assert.equal(rows[i].left.kind, 'del');
      assert.equal(rows[i].left.num, i + 1);
      assert.equal(rows[i].right.kind, 'empty');
    }
  });

  it('two independent change regions pair separately and preserve total row count', () => {
    // a B c D e vs a X c Y e → regions {b/X} and {d/Y} separated by context c.
    const rows = buildSplitRows(computeDiffLines('a\nb\nc\nd\ne', 'a\nX\nc\nY\ne'));
    assert.equal(rows.length, 5);
    assert.deepEqual(rows.map(r => r.left.kind), ['context', 'del', 'context', 'del', 'context']);
    assert.deepEqual(rows.map(r => r.right.kind), ['context', 'add', 'context', 'add', 'context']);
    // region 2 pairs d ↔ Y independently (no leak from region 1)
    assert.equal(rows[3].left.text, 'd');
    assert.equal(rows[3].right.text, 'Y');
    assert.equal(rows[1].left.text, 'b');
    assert.equal(rows[1].right.text, 'X');
  });

  it('whitespace-only new_string is treated as all-deleted (no adds)', () => {
    // mirrors the unified isDeleted branch: old content all del, right side all empty.
    const rows = buildSplitRows(deletedFileDiffLines('a\nb'));
    assert.ok(rows.every(r => r.right.kind === 'empty'));
    assert.ok(rows.every(r => r.left.kind === 'del'));
  });
});

describe('inlineHighlights', () => {
  it('segments re-join to the exact original text on both sides', () => {
    const { left, right } = inlineHighlights('const x = foo(bar);', 'const x = baz(bar);');
    assert.equal(left.map(s => s.text).join(''), 'const x = foo(bar);');
    assert.equal(right.map(s => s.text).join(''), 'const x = baz(bar);');
  });

  it('marks only the changed words as em', () => {
    const { left, right } = inlineHighlights('hello world today', 'hello there today');
    const leftEm = left.filter(s => s.em).map(s => s.text).join('');
    const rightEm = right.filter(s => s.em).map(s => s.text).join('');
    assert.ok(leftEm.includes('world'));
    assert.ok(rightEm.includes('there'));
    // unchanged prefix/suffix present as non-em
    assert.ok(left.some(s => !s.em && s.text.includes('hello')));
    assert.ok(left.some(s => !s.em && s.text.includes('today')));
  });

  it('skips word diff for very long pairs (whole line em)', () => {
    const long = 'x'.repeat(1500);
    const { left, right } = inlineHighlights(long, long + 'y');
    assert.deepEqual(left, [{ text: long, em: true }]);
    assert.deepEqual(right, [{ text: long + 'y', em: true }]);
  });

  it('handles null/empty safely', () => {
    const { left, right } = inlineHighlights(null, 'new');
    assert.equal(left.map(s => s.text).join(''), '');
    assert.equal(right.map(s => s.text).join(''), 'new');
  });
});

describe('buildSplitInlineHighlights', () => {
  const changedRow = (l, r) => ({
    left: { num: 1, text: l, kind: 'del' },
    right: { num: 1, text: r, kind: 'add' },
  });
  const contextRow = (txt) => ({
    left: { num: 1, text: txt, kind: 'context' },
    right: { num: 1, text: txt, kind: 'context' },
  });

  it('returns segments for changed pairs and null for context rows', () => {
    const out = buildSplitInlineHighlights([contextRow('same'), changedRow('a b', 'a c')]);
    assert.equal(out[0], null);
    assert.ok(Array.isArray(out[1].left) && Array.isArray(out[1].right));
    assert.equal(out[1].left.map(s => s.text).join(''), 'a b');
    assert.equal(out[1].right.map(s => s.text).join(''), 'a c');
  });

  it('stops computing word diffs once the aggregate budget is exhausted', () => {
    // Each pair is ~40k chars; the 200k aggregate cap should trip before the last pair.
    const big = 'x'.repeat(20000);
    const rows = Array.from({ length: 20 }, () => changedRow(big, big + 'y'));
    const out = buildSplitInlineHighlights(rows);
    const computed = out.filter(Boolean).length;
    assert.ok(computed < rows.length, `expected some pairs skipped, computed ${computed}/${rows.length}`);
    assert.ok(computed > 0, 'pairs within budget still computed');
  });

  it('handles empty/null rows', () => {
    assert.deepEqual(buildSplitInlineHighlights([]), []);
    assert.deepEqual(buildSplitInlineHighlights(null), []);
  });
});

describe('buildCollapsibleRows + flattenDisplayRows', () => {
  // items: unified-style rows where `type` is 'context' or a change type.
  const ctx = (n) => Array.from({ length: n }, (_, i) => ({ type: 'context', text: `c${i}` }));
  const chg = (text) => ({ type: 'add', text });
  const gapIds = (rows) => rows.filter(r => r.type === 'gap').map(r => r.id);
  const types = (rows) => rows.map(r => r.type);

  it('returns [] for null/empty input', () => {
    assert.deepEqual(buildCollapsibleRows(null), []);
    assert.deepEqual(buildCollapsibleRows([]), []);
  });

  it('does NOT collapse a whole-context file (zero changes)', () => {
    const rows = buildCollapsibleRows(ctx(30));
    assert.equal(rows.length, 30);
    assert.ok(rows.every(r => r.type === 'line'));
  });

  it('change lines are never collapsed', () => {
    const rows = buildCollapsibleRows([chg('x'), ...ctx(3), chg('y')]);
    assert.ok(rows.every(r => r.type === 'line'));
  });

  it('middle run of exactly 7 does NOT collapse; 8 collapses with 3 head + gap + 3 tail', () => {
    const seven = buildCollapsibleRows([chg('a'), ...ctx(7), chg('b')]);
    assert.equal(gapIds(seven).length, 0);

    const eight = buildCollapsibleRows([chg('a'), ...ctx(8), chg('b')]);
    // 1 change + 3 head + gap + 3 tail + 1 change = 9 entries
    assert.equal(types(eight).filter(t => t === 'gap').length, 1);
    const gap = eight.find(r => r.type === 'gap');
    assert.equal(gap.count, 8 - 6); // hidden middle = run.length - 2*contextLines
    assert.equal(gap.hidden.length, 2);
    // 3 head context lines before the gap, 3 tail after
    const gapIdx = eight.indexOf(gap);
    assert.ok(eight[gapIdx - 1].type === 'line' && eight[gapIdx + 1].type === 'line');
  });

  it('leading run collapses to gap + inner 3 tail only', () => {
    const rows = buildCollapsibleRows([...ctx(10), chg('x')]);
    const gap = rows.find(r => r.type === 'gap');
    assert.ok(gap, 'leading run collapses');
    assert.equal(gap.count, 10 - 3);
    // entries after the gap are the 3 inner context lines + the change
    const gapIdx = rows.indexOf(gap);
    assert.deepEqual(types(rows).slice(gapIdx), ['gap', 'line', 'line', 'line', 'line']);
  });

  it('leading/trailing threshold: exactly 3 context lines does NOT collapse; 4 collapses', () => {
    // leading
    assert.equal(gapIds(buildCollapsibleRows([...ctx(3), chg('x')])).length, 0);
    const lead4 = buildCollapsibleRows([...ctx(4), chg('x')]);
    assert.equal(lead4.find(r => r.type === 'gap').count, 1); // 4 - 3
    // trailing
    assert.equal(gapIds(buildCollapsibleRows([chg('x'), ...ctx(3)])).length, 0);
    const trail4 = buildCollapsibleRows([chg('x'), ...ctx(4)]);
    assert.equal(trail4.find(r => r.type === 'gap').count, 1);
  });

  it('trailing run collapses to 3 head + gap only', () => {
    const rows = buildCollapsibleRows([chg('x'), ...ctx(10)]);
    const gap = rows.find(r => r.type === 'gap');
    assert.ok(gap, 'trailing run collapses');
    assert.equal(gap.count, 10 - 3);
    const gapIdx = rows.indexOf(gap);
    assert.deepEqual(types(rows).slice(0, gapIdx + 1), ['line', 'line', 'line', 'line', 'gap']);
  });

  it('multiple runs get distinct ids and expand independently', () => {
    const rows = buildCollapsibleRows([chg('a'), ...ctx(9), chg('b'), ...ctx(9), chg('c')]);
    const ids = gapIds(rows);
    assert.equal(ids.length, 2);
    assert.notEqual(ids[0], ids[1]);
    // expand only the first: its bar is replaced by its lines (no collapse-back bar)
    const flat = flattenDisplayRows(rows, new Set([ids[0]]));
    const bars = flat.filter(r => r.type === 'gapbar');
    assert.ok(!bars.some(b => b.id === ids[0]), 'expanded gap no longer renders a bar');
    assert.equal(bars.find(b => b.id === ids[1]).dir, 'expand');
  });

  it('honors the contextLines override', () => {
    const rows = buildCollapsibleRows([chg('a'), ...ctx(8), chg('b')], { contextLines: 1 });
    const gap = rows.find(r => r.type === 'gap');
    assert.equal(gap.count, 8 - 2); // 8 - 2*1
  });

  it('expand round-trip restores the original item order/count', () => {
    const items = [chg('a'), ...ctx(9), chg('b'), ...ctx(12), chg('c')];
    const rows = buildCollapsibleRows(items);
    const flat = flattenDisplayRows(rows, new Set(gapIds(rows)));
    const restored = flat.filter(r => r.type === 'line').map(r => r.item);
    assert.deepEqual(restored, items);
  });

  it('preserves original type/object identity on line entries (no type overwrite)', () => {
    const items = [{ type: 'del', text: 'd', oldNum: 5 }, ...ctx(8), { type: 'add', text: 'a', newNum: 9 }];
    const rows = buildCollapsibleRows(items);
    const first = rows.find(r => r.type === 'line');
    assert.equal(first.item.type, 'del');
    assert.equal(first.item.oldNum, 5);
    assert.strictEqual(first.item, items[0]);
  });

  it('carries the original source index on line and hidden entries', () => {
    const items = [chg('a'), ...ctx(9), chg('b')];
    const rows = buildCollapsibleRows(items);
    const gap = rows.find(r => r.type === 'gap');
    // hidden indices point at the original positions within the context run
    assert.equal(gap.hidden[0].index, 1 + 3); // after the 3 head lines
    const flat = flattenDisplayRows(rows, new Set([gap.id]));
    const lineAfterGap = flat.filter(r => r.type === 'line').pop();
    assert.equal(lineAfterGap.index, items.length - 1);
  });
});

describe('resolveDiffViewMode', () => {
  it('allowSplit=false always yields unified (mobile)', () => {
    assert.equal(resolveDiffViewMode({ prefValue: 'split', sdkDefault: true, allowSplit: false }), 'unified');
    assert.equal(resolveDiffViewMode({ prefValue: 'unified', sdkDefault: false, allowSplit: false }), 'unified');
  });

  it('valid stored pref wins over sdk default', () => {
    assert.equal(resolveDiffViewMode({ prefValue: 'unified', sdkDefault: true, allowSplit: true }), 'unified');
    assert.equal(resolveDiffViewMode({ prefValue: 'split', sdkDefault: false, allowSplit: true }), 'split');
  });

  it('sdk default split applies only when no valid pref', () => {
    assert.equal(resolveDiffViewMode({ prefValue: null, sdkDefault: true, allowSplit: true }), 'split');
    assert.equal(resolveDiffViewMode({ prefValue: undefined, sdkDefault: true, allowSplit: true }), 'split');
  });

  it('junk / unknown pref falls back to default (not crash)', () => {
    assert.equal(resolveDiffViewMode({ prefValue: 'weird', sdkDefault: true, allowSplit: true }), 'split');
    assert.equal(resolveDiffViewMode({ prefValue: 42, sdkDefault: false, allowSplit: true }), 'unified');
  });

  it('defaults to unified with no pref and no sdk default', () => {
    assert.equal(resolveDiffViewMode({}), 'unified');
    assert.equal(resolveDiffViewMode(), 'unified');
  });
});

describe('escapeHtml', () => {
  it('escapes &, <, > so markup-like content is inert', () => {
    assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
    assert.equal(escapeHtml('a & b'), 'a &amp; b');
    assert.equal(escapeHtml('<script>'), '&lt;script&gt;');
  });
});

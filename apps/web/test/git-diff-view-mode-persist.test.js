/**
 * Source-contract tests for the git full-file diff view's Unified/Split (side-by-side)
 * mode toggle and its persisted preference (2026-12-09).
 *
 * Behavior locked in:
 *   - GitDiffView renders an antd Segmented (Unified/Split) that writes the server-side
 *     preference via SettingsContext.updatePreferences({ diffViewMode: value }).
 *   - The effective mode is resolved by resolveDiffViewMode: a stored preference always
 *     wins; otherwise ccv --sdk (sdkMode) defaults to split for users who never chose.
 *   - Split is desktop-only: gated on env isMobile (this overlay is reachable from the
 *     Mobile tree via ChatView), and the toggle is only offered for real text diffs
 *     (not image / binary / large).
 *   - FullFileDiffView renders the split layout only from its `viewMode` prop; MobileGitDiff
 *     passes none and therefore always stays unified.
 *
 * These are class/function components rendered deep in the tree, so we assert the source
 * directly (same pattern as git-changes-open-persist.test.js).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const gitDiffViewSrc = readFileSync(join(here, '../src/components/git/GitDiffView.jsx'), 'utf8');
const fullFileDiffSrc = readFileSync(join(here, '../src/components/git/FullFileDiffView.jsx'), 'utf8');
const mobileGitDiffSrc = readFileSync(join(here, '../src/components/mobile/MobileGitDiff.jsx'), 'utf8');
const chatViewSrc = readFileSync(join(here, '../src/components/chat/ChatView.jsx'), 'utf8');
const fullFileDiffCss = readFileSync(join(here, '../src/components/git/FullFileDiffView.module.css'), 'utf8');

describe('git diff view mode (Unified/Split) toggle + persistence', () => {
  it('GitDiffView consumes SettingsContext for preferences + updatePreferences', () => {
    assert.match(gitDiffViewSrc, /useContext\(SettingsContext\)/);
    assert.match(gitDiffViewSrc, /updatePreferences/);
  });

  it('resolves the mode via resolveDiffViewMode with the sdk default + isMobile gate', () => {
    assert.match(gitDiffViewSrc, /resolveDiffViewMode\(\{/);
    assert.match(gitDiffViewSrc, /prefValue:\s*preferences\?\.diffViewMode/);
    assert.match(gitDiffViewSrc, /sdkDefault:\s*!!sdkMode/);
    assert.match(gitDiffViewSrc, /allowSplit/);
    assert.match(gitDiffViewSrc, /const allowSplit = !isMobile;/);
    assert.match(gitDiffViewSrc, /import \{ isMobile \} from '\.\.\/\.\.\/env'/);
  });

  it('renders a Segmented that persists diffViewMode via updatePreferences', () => {
    assert.match(gitDiffViewSrc, /<Segmented/);
    assert.match(gitDiffViewSrc, /updatePreferences\(\{ diffViewMode: value \}\)/);
    assert.match(gitDiffViewSrc, /value: 'unified'/);
    assert.match(gitDiffViewSrc, /value: 'split'/);
  });

  it('Segmented uses the diff-view i18n labels', () => {
    assert.match(gitDiffViewSrc, /t\('ui\.diffViewUnified'\)/);
    assert.match(gitDiffViewSrc, /t\('ui\.diffViewSplit'\)/);
  });

  it('only offers the toggle for real text diffs (not image / binary / large)', () => {
    assert.match(gitDiffViewSrc, /isTextDiff && allowSplit/);
    // Single shared renderer-selection predicate — toggle and content branch must agree.
    assert.match(gitDiffViewSrc, /getDiffRenderKind\(diffData, filePath\)/);
    assert.match(gitDiffViewSrc, /if \(diffData\.is_large\) return 'large'/);
    assert.match(gitDiffViewSrc, /isImageFile\(filePath\) && !diffData\.is_deleted/);
    assert.match(gitDiffViewSrc, /if \(diffData\.is_binary\) return 'binary'/);
    assert.match(gitDiffViewSrc, /const isTextDiff = renderKind === 'text'/);
  });

  it('passes the resolved mode to FullFileDiffView as viewMode', () => {
    assert.match(gitDiffViewSrc, /<FullFileDiffView[\s\S]{0,300}?viewMode=\{diffViewMode\}/);
  });

  it('Segmented exposes the diff-view-mode accessible name', () => {
    assert.match(gitDiffViewSrc, /aria-label=\{t\('ui\.diffViewMode'\)\}/);
  });

  it('ChatView threads sdkMode into GitDiffView (enables the --sdk split default)', () => {
    const m = chatViewSrc.match(/<GitDiffView[\s\S]*?sdkMode=\{this\.props\.sdkMode\}/);
    assert.ok(m, 'GitDiffView render in ChatView must pass sdkMode');
  });

  it('FullFileDiffView renders the split layout from the viewMode prop', () => {
    assert.match(fullFileDiffSrc, /viewMode = 'unified'/);
    assert.match(fullFileDiffSrc, /viewMode === 'split'/);
    assert.match(fullFileDiffSrc, /buildSplitRows\(diffLines\)/);
  });

  it('FullFileDiffView split branch renders cells with escaped inline highlights + minimap', () => {
    // Lock the actual split render (not just the memo) so deleting it turns a test red.
    assert.match(fullFileDiffSrc, /renderSplitCellContent/);
    assert.match(fullFileDiffSrc, /escapeHtml\(s\.text\)/);
    assert.match(fullFileDiffSrc, /styles\.splitPaneInner/);
    assert.match(fullFileDiffSrc, /styles\.splitCell/);
    assert.match(fullFileDiffSrc, /diffLines=\{splitMiniMapLines\}/);
  });

  it('MobileGitDiff passes no viewMode (stays unified)', () => {
    const m = mobileGitDiffSrc.match(/<FullFileDiffView[\s\S]*?\/>/);
    assert.ok(m, 'MobileGitDiff renders FullFileDiffView');
    assert.ok(!/viewMode/.test(m[0]), 'MobileGitDiff must not pass viewMode');
  });
});

describe('diff unchanged-run collapse + split divider', () => {
  it('builds collapsible rows and flattens them with the expanded-gaps set (both modes)', () => {
    assert.match(fullFileDiffSrc, /buildCollapsibleRows\(/);
    assert.match(fullFileDiffSrc, /flattenDisplayRows\(/);
    // split rows need an explicit both-cells-context predicate (unified uses the default).
    assert.match(fullFileDiffSrc, /isContext: r => r\.left\?\.kind === 'context' && r\.right\?\.kind === 'context'/);
    assert.match(fullFileDiffSrc, /expandedGaps/);
  });

  it('keeps split and unified expanded-gap sets independent; resets both on file change', () => {
    // Each mode has its OWN bucket so expanding a gap in split can never leak into unified
    // (and vice versa) — the two renderers must not interfere.
    assert.match(fullFileDiffSrc, /setSplitExpandedGaps/);
    assert.match(fullFileDiffSrc, /setUnifiedExpandedGaps/);
    assert.match(fullFileDiffSrc, /const expandedGaps = isSplit \? splitExpandedGaps : unifiedExpandedGaps/);
    // toggleGap writes the bucket for the active mode.
    assert.match(fullFileDiffSrc, /isSplit \? setSplitExpandedGaps : setUnifiedExpandedGaps/);
    // Both buckets reset together when the FILE changes (render-phase reset, no one-frame flash).
    assert.match(fullFileDiffSrc, /gapResetKey !== file_path/);
    assert.match(fullFileDiffSrc, /setGapResetKey\(file_path\)/);
    // No shared single expandedGaps state keyed by file+viewMode anymore.
    assert.ok(!/currentGapKey/.test(fullFileDiffSrc), 'no file+viewMode reset key');
  });

  it('renders a one-way expand bar (no collapse-back bar) with i18n label and aria state', () => {
    assert.match(fullFileDiffSrc, /'ui\.diffExpandLines'/);
    // One-way expand only: the collapse label was removed so an expanded gap never
    // re-occupies a row (reading continuity).
    assert.ok(!/ui\.diffCollapseLines/.test(fullFileDiffSrc), 'no collapse-back bar');
    assert.match(fullFileDiffSrc, /aria-expanded=/);
    assert.match(fullFileDiffSrc, /toggleGap\(/);
  });

  it('looks up split word highlights by the original source index (not display index)', () => {
    assert.match(fullFileDiffSrc, /splitInline\[entry\.index\]/);
  });

  it('feeds the minimap an expanded-aware (display-derived) array in both modes', () => {
    assert.match(fullFileDiffSrc, /diffLines=\{unifiedMiniMapLines\}/);
    assert.match(fullFileDiffSrc, /diffLines=\{splitMiniMapLines\}/);
    assert.match(fullFileDiffSrc, /r\.type === 'gapbar' \? \{ type: 'context' \}/);
    // split minimap must also guard gapbar rows (r.item is undefined there) or it throws.
    assert.match(fullFileDiffSrc, /if \(r\.type === 'gapbar'\) return \{ type: 'context' \};/);
  });

  it('draws a continuous center divider between the two panes via an overlay line', () => {
    assert.match(fullFileDiffCss, /\.splitCodeContainer\s*\{[^}]*position:\s*relative/);
    assert.match(fullFileDiffCss, /\.splitCodeContainer::after\s*\{[^}]*left:\s*50%/);
    assert.match(fullFileDiffCss, /\.splitCodeContainer::after\s*\{[\s\S]*?background:\s*var\(--border-primary\)/);
  });

  it('renders the split expand bar as an overlay spanning both panes, ignoring horizontal scroll', () => {
    // Panes render a same-height placeholder in place of a gap row (keeps rows aligned).
    assert.match(fullFileDiffSrc, /styles\.splitGapPlaceholder/);
    // The real bars live in an overlay that spans both panes and is translated only on the
    // vertical axis, so horizontal dragging never moves them.
    assert.match(fullFileDiffSrc, /styles\.splitGapOverlay/);
    assert.match(fullFileDiffSrc, /splitGapOverlayRef/);
    assert.match(fullFileDiffSrc, /style=\{\{ top: displayRow \* SPLIT_ROW_HEIGHT \}\}/);
    assert.match(fullFileDiffSrc, /translateY\(\$\{-pane\.scrollTop\}px\)/);
    // Overlay bar is absolutely positioned across the full visible width (not sticky/cqw).
    assert.match(fullFileDiffCss, /\.gapRowSplit\s*\{[^}]*position:\s*absolute/);
    assert.match(fullFileDiffCss, /\.splitGapOverlay\s*\{[^}]*position:\s*absolute/);
    assert.match(fullFileDiffCss, /\.splitGapOverlay\s*\{[^}]*inset:\s*0/);
    // Opaque bg + hover signal it is clickable.
    assert.match(fullFileDiffSrc, /variant === 'split' \? styles\.gapRowSplit : styles\.gapRowUnified/);
    assert.match(fullFileDiffCss, /\.gapRow\s*\{[^}]*background:\s*var\(--bg-container\)/);
    assert.match(fullFileDiffCss, /\.gapRow:hover\s*\{[^}]*background:\s*var\(--bg-elevated\)/);
  });

  it('gap bars share one box-sizing so the unified two columns stay row-aligned', () => {
    assert.match(fullFileDiffCss, /\.gapRow\s*\{[^}]*box-sizing:\s*border-box/);
  });

  it('unified gutter divider is per-row so the expand bar spans both columns without the line', () => {
    // Divider drawn per line-number row (not a column border); the gutter twin of the
    // expand bar omits it, so no vertical line cuts through the expand bar.
    assert.match(fullFileDiffCss, /\.lineNumRow\s*\{[^}]*border-right:\s*1px solid var\(--border-primary\)/);
    assert.match(fullFileDiffCss, /\.gapRowGutter\s*\{/);
    assert.match(fullFileDiffSrc, /styles\.gapRowGutter/);
  });

  it('module CSS uses no !important (project rule)', () => {
    assert.ok(!/!important/.test(fullFileDiffCss), 'no !important allowed in diff CSS');
  });
});

describe('split diff whole-pane horizontal scroll-sync', () => {
  it('renders each pane as ONE continuous scroll container holding a whole file', () => {
    // Two panes keyed left/right, each its own overflow:auto scroller (both axes).
    assert.match(fullFileDiffSrc, /ref=\{splitPaneRefs\[side\]\}/);
    assert.match(fullFileDiffSrc, /data-side=\{side\}/);
    assert.match(fullFileDiffSrc, /onScroll=\{syncSplitPaneScroll\}/);
    assert.match(fullFileDiffSrc, /styles\.splitPane\b/);
    assert.match(fullFileDiffCss, /\.splitPane\s*\{[^}]*overflow:\s*auto/);
    // Content grows to the longest line so the pane scrolls horizontally as one
    // (no per-line scroller): a long line is never truncated per-row.
    assert.match(fullFileDiffCss, /\.splitPaneInner\s*\{[^}]*width:\s*max-content/);
    assert.match(fullFileDiffCss, /\.splitPaneInner\s*\{[^}]*min-width:\s*100%/);
    // A row is just gutter + content; it is NOT a scroll container (no per-row grey bar).
    assert.ok(!/\.splitCell\s*\{[^}]*overflow-x/.test(fullFileDiffCss), 'row cell is not a scroller');
  });

  it('pins the line-number gutter while the pane scrolls (sticky + separating border)', () => {
    assert.match(fullFileDiffCss, /\.splitGutter\s*\{[^}]*position:\s*sticky/);
    assert.match(fullFileDiffCss, /\.splitGutter\s*\{[^}]*left:\s*0/);
    assert.match(fullFileDiffCss, /\.splitGutter\s*\{[^}]*border-right:\s*1px solid var\(--border-primary\)/);
  });

  it('syncs the two panes 1:1 on BOTH axes (clamped), so they move together', () => {
    // Peer is the other whole pane; copy scrollLeft and scrollTop 1:1, clamped to its range.
    assert.match(fullFileDiffSrc, /splitPaneRefs\.(left|right)\.current/);
    assert.match(fullFileDiffSrc, /peer\.scrollLeft = Math\.min\(pane\.scrollLeft, maxX\)/);
    assert.match(fullFileDiffSrc, /peer\.scrollTop = Math\.min\(pane\.scrollTop, maxY\)/);
    // No proportional ratio math (1:1 preserves column alignment across the divider).
    assert.ok(!/scrollLeft \/ srcRange|ratio \* range\(/.test(fullFileDiffSrc), 'no proportional ratio math');
    // The minimap tracks a whole pane's vertical scroll.
    assert.match(fullFileDiffSrc, /scrollRef=\{splitPaneRefs\.left\}/);
  });

  it('detects its own echoed scroll events by value (WeakMap), not a timed boolean guard', () => {
    assert.match(fullFileDiffSrc, /new WeakMap\(\)/);
    assert.match(fullFileDiffSrc, /splitSyncedScrollRef\.current\.get\(/);
    assert.match(fullFileDiffSrc, /Math\.abs\(pane\.scrollLeft - wrote\.left\) < 0\.5/);
    // The rAF + boolean guard was removed (async echo would slip past it).
    assert.ok(!/splitSyncGuardRef/.test(fullFileDiffSrc), 'no timed boolean re-entrancy guard');
    assert.ok(!/requestAnimationFrame/.test(fullFileDiffSrc), 'no rAF-based guard release');
  });

  it('locks SPLIT_ROW_HEIGHT to the CSS row height (overlay bar tops depend on it)', () => {
    // The overlay positions each gap bar at displayRow * SPLIT_ROW_HEIGHT, so the constant
    // must equal the actual rendered row height in the CSS or every bar below row N drifts.
    const jsHeight = fullFileDiffSrc.match(/SPLIT_ROW_HEIGHT = (\d+)/)[1];
    const cssPx = (re) => { const m = fullFileDiffCss.match(re); return m && m[1]; };
    for (const re of [
      /\.splitCell\s*\{[^}]*min-height:\s*(\d+)px/,
      /\.splitGapPlaceholder\s*\{[^}]*min-height:\s*(\d+)px/,
      /\.gapRow\s*\{[^}]*height:\s*(\d+)px/,
    ]) {
      assert.equal(cssPx(re), jsHeight, `row height must match SPLIT_ROW_HEIGHT (${re})`);
    }
  });

  it('overlay does NOT clip itself (P1) and forwards wheel to the pane', () => {
    // overflow:hidden on the overlay would move with translateY and clip every bar past the
    // first viewport; the untransformed .splitCodeContainer must be the clipper instead.
    assert.ok(!/\.splitGapOverlay\s*\{[^}]*overflow:\s*hidden/.test(fullFileDiffCss), 'overlay must not clip');
    assert.match(fullFileDiffCss, /\.splitCodeContainer\s*\{[^}]*overflow:\s*hidden/);
    // The overlay is not inside a scroller, so it forwards wheel to the pane.
    assert.match(fullFileDiffSrc, /onWheel=\{forwardOverlayWheel\}/);
    assert.match(fullFileDiffSrc, /el\.scrollTop \+= e\.deltaY/);
  });
});

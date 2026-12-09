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
    assert.match(fullFileDiffSrc, /styles\.splitRow/);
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

  it('resets expansion synchronously on render when the file or view mode changes', () => {
    // Derived-state-during-render reset (not a post-paint effect) avoids a one-frame stale
    // expansion flash when switching unified/split or files.
    assert.match(fullFileDiffSrc, /gapResetKey !== currentGapKey/);
    assert.match(fullFileDiffSrc, /viewMode/);
    assert.match(fullFileDiffSrc, /setExpandedGaps\(new Set\(\)\)/);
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

  it('draws a continuous center divider in split mode via an overlay line', () => {
    assert.match(fullFileDiffCss, /\.splitInner\s*\{[^}]*position:\s*relative/);
    assert.match(fullFileDiffCss, /\.splitInner::after\s*\{[^}]*left:\s*50%[^}]*border|\.splitInner::after\s*\{[^}]*left:\s*50%/);
    assert.match(fullFileDiffCss, /\.splitInner::after\s*\{[\s\S]*?background:\s*var\(--border-primary\)/);
  });

  it('floats the split expand bar above the divider with an opaque bg + hover change', () => {
    // z-index lifts the bar over `.splitInner::after`; opaque bg (white/black per theme)
    // keeps the divider from showing through; hover signals it is clickable.
    assert.match(fullFileDiffCss, /\.gapRowSplit\s*\{[^}]*z-index:\s*1/);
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

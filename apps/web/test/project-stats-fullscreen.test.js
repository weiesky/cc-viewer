/**
 * project-stats-fullscreen.test.js — source-contract tests for the 2026-12 project-stats
 * re-homing:
 *  - the hamburger menu descriptor is gone (pin eligibility included); siblings remain,
 *  - AppHeader exposes openProjectStats() and hosts a near-full-screen Modal (no Drawer),
 *  - the token-stats (ring/gauge) hover popover gains a bottom-right footer button that
 *    closes the popover and opens the modal via the same AppHeader render path,
 *  - the full-screen layout classes exist (scroll wrapper, 1100px column, auto-fit grid).
 *
 * Render-level tests cannot run under node:test, so we assert the JSX/CSS wiring directly,
 * following the queue-bubbles.test.js / nav-sidebar-icon-fill.test.js style.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, '..', 'src', p), 'utf-8');
const APP_HEADER = read('components/dashboard/AppHeader.jsx');
const HEADER_CSS = read('components/dashboard/AppHeader.module.css');

function slice(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  assert.ok(s >= 0, `missing marker: ${startMarker}`);
  const e = src.indexOf(endMarker, s + startMarker.length);
  assert.ok(e > s, `unterminated block after: ${startMarker}`);
  return src.slice(s, e);
}

function cssBlock(css, selector) {
  return slice(css, `${selector} {`, '\n}');
}

describe('project stats — hamburger descriptor removed', () => {
  it('the descriptors list no longer contains the project-stats item, siblings remain', () => {
    const descriptors = slice(APP_HEADER, '_getMenuDescriptors() {', '\n  }');
    assert.ok(!descriptors.includes("key: 'project-stats'"), 'project-stats descriptor removed');
    for (const keep of ["'import-local'", "'proxy-switch'", "'edit-system-prompt'"]) {
      assert.ok(descriptors.includes(keep), `${keep} descriptor kept`);
    }
  });
});

describe('project stats — AppHeader hosts a full-screen Modal', () => {
  it('the old handler is renamed to a public openProjectStats opener that fetches the stats', () => {
    assert.ok(!APP_HEADER.includes('handleShowProjectStats'), 'old handler name gone');
    const opener = slice(APP_HEADER, 'openProjectStats = () => {', '\n  };');
    assert.ok(opener.includes('this.setState({ projectStatsVisible: true, projectStatsLoading: true, projectStats: null })'), 'open sets visible + loading');
    assert.ok(opener.includes("/api/project-stats"), 'open fetches the stats endpoint');
    assert.ok(opener.includes('withViewParams'), 'view scoping preserved');
  });

  it('drops the full response and cancels stale loads on close, switch and unmount', () => {
    const opener = slice(APP_HEADER, 'openProjectStats = () => {', '\n  };');
    const close = slice(APP_HEADER, 'closeProjectStats = () => {', '\n  };');
    assert.ok(opener.includes('projectStatsView(data)'));
    assert.ok(opener.includes('!request.signal.aborted'));
    assert.ok(close.includes('this._statsRequest?.abort()') && close.includes('projectStats: null'));
    assert.ok(slice(APP_HEADER, 'componentDidUpdate(prevProps)', '\n  }').includes('this.closeProjectStats()'));
    assert.ok(slice(APP_HEADER, 'componentWillUnmount()', '\n  }').includes('this._statsRequest?.abort()'));
  });

  it('projectStatsVisible drives an antd Modal (not a Drawer) with the full-screen geometry', () => {
    const openIdx = APP_HEADER.indexOf('open={this.state.projectStatsVisible}');
    assert.ok(openIdx >= 0, 'open state still drives the dialog');
    const modalIdx = APP_HEADER.lastIndexOf('<Modal', openIdx);
    const drawerIdx = APP_HEADER.lastIndexOf('<Drawer', openIdx);
    assert.ok(modalIdx > drawerIdx, 'nearest enclosing dialog tag is a Modal, not a Drawer');
    const modal = slice(APP_HEADER.slice(modalIdx), '<Modal', '</Modal>');
    for (const expected of [
      'onCancel={this.closeProjectStats}',
      'footer={null}',
      'width="calc(100vw - 80px)"',
      'zIndex={1100}',
      'destroyOnHidden',
      'maskClosable={false}',
      'mask: BLUR_MASK_STYLE',
      'styles.projectStatsScroll',
      "t('ui.projectStats')",
    ]) {
      assert.ok(modal.includes(expected), `modal contains ${expected}`);
    }
    assert.ok(APP_HEADER.includes("import { BLUR_MASK_STYLE } from '../../utils/modalMask';"), 'blur mask imported');
  });
});

describe('project stats — token-stats popover footer entry', () => {
  // renderTokenStats memoizes the stat columns; the footer is appended fresh so its
  // presence can never go stale with the cache.
  const stats = slice(APP_HEADER, 'renderTokenStats(closeParent) {', '\n  }\n\n  _cacheUnbindScrollFade');

  it('renders a bottom-right footer button labeled ui.projectStats.cumulative', () => {
    assert.ok(stats.includes('styles.tokenStatsFooter'), 'footer wrapper class used');
    assert.ok(stats.includes('styles.tokenStatsCumulative'), 'button class used');
    assert.ok(stats.includes("t('ui.projectStats.cumulative')"), 'label is the new i18n key');
  });

  it('the cache-hit early return also includes the footer (it is outside the memoized columns)', () => {
    // Regression guard: renderTokenStats memoizes ONLY the stat columns; the footer is
    // appended by _withTokenStatsFooter on every call — cache hit included — or the entry
    // vanishes whenever the cached columns are reused.
    assert.ok(
      stats.includes('return this._withTokenStatsFooter(this._tokenStatsCache, closeParent);'),
      'cache-hit return goes through the footer wrapper',
    );
    assert.ok(
      stats.includes('return this._withTokenStatsFooter(result, closeParent);'),
      'fresh-compute return goes through the footer wrapper',
    );
    assert.ok(
      APP_HEADER.includes('_withTokenStatsFooter(columns, closeParent) {'),
      'footer wrapper is a shared helper',
    );
    // The cached object must store only the columns, never the wrapper.
    assert.ok(
      !/this\._tokenStatsCache\s*=\s*this\._withTokenStatsFooter/.test(APP_HEADER),
      'cache stores bare columns, not the footer-wrapped node',
    );
  });

  it('clicking closes the popover before opening the modal', () => {
    const footer = slice(stats, 'styles.tokenStatsCumulative', '</button>');
    const closeIdx = footer.indexOf('closeParent?.()');
    const openCallIdx = footer.indexOf('this.openProjectStats()');
    assert.ok(closeIdx >= 0, 'footer click closes the parent popover');
    assert.ok(openCallIdx > closeIdx, 'popover closes before the modal opener runs');
  });
});

describe('project stats — layout CSS', () => {
  it('footer CSS exists with a right-aligned row and theme-token hover, no !important', () => {
    const footer = cssBlock(HEADER_CSS, '.tokenStatsFooter');
    assert.ok(footer.includes('justify-content: flex-end'), 'footer right-aligned');
    assert.ok(footer.includes('border-top'), 'footer separated from the stats columns');
    const hover = cssBlock(HEADER_CSS, '.tokenStatsCumulative:hover');
    assert.ok(hover.includes('color: var(--color-primary)'), 'hover uses the theme primary token');
    const section = HEADER_CSS.slice(HEADER_CSS.indexOf('.tokenStatsFooter'), HEADER_CSS.indexOf('.tokenStatsColumn'));
    assert.ok(!section.includes('!important'), 'no !important in the new footer CSS');
  });

  it('full-screen stats layout: scroll wrapper, fluid content, responsive grids', () => {
    const scroll = cssBlock(HEADER_CSS, '.projectStatsScroll');
    assert.ok(scroll.includes('overflow-y: auto'), 'inner wrapper owns the scroll');
    const content = cssBlock(HEADER_CSS, '.projectStatsContent');
    assert.ok(content.includes('width: 100%'), 'content fills the modal width');
    assert.ok(!/max-width\s*:/.test(content), 'no artificial width cap on the content column');
    const summary = cssBlock(HEADER_CSS, '.projectStatsSummary');
    assert.ok(summary.includes('repeat(auto-fit, minmax(180px, 1fr))'), 'summary cards wrap responsively');
    const modelGrid = cssBlock(HEADER_CSS, '.projectStatsModelGrid');
    assert.ok(modelGrid.includes('repeat(auto-fit, minmax(340px, 1fr))'), 'model cards lay out 3/2/1 per row');
    assert.ok(!HEADER_CSS.includes('!important'), 'no !important in the stats CSS');
  });

  it('model cards are wrapped in the responsive grid container', () => {
    const renderer = slice(APP_HEADER, 'renderProjectStatsContent()', 'projectStatsModelCard');
    assert.ok(renderer.includes('styles.projectStatsModelGrid'), 'model map is wrapped in the grid container');
  });

  it('loading and empty states fill the tall modal body', () => {
    for (const sel of ['.projectStatsCenter', '.projectStatsEmpty']) {
      const block = cssBlock(HEADER_CSS, sel);
      assert.ok(block.includes('min-height: 100%'), `${sel} fills the body height`);
      assert.ok(block.includes('align-items: center'), `${sel} vertically centered`);
      // content-box + min-height:100% + vertical padding would overflow the scroll
      // wrapper by exactly the padding (phantom scroll + off-center content).
      assert.ok(block.includes('box-sizing: border-box'), `${sel} includes its padding in the 100% height`);
    }
  });
});

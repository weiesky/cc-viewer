// Unit tests for src/utils/splitDragCalc.js — the pure snap/clamp geometry
// extracted from ChatView's terminal/sidebar drag handlers, and the archive
// preview's tree/detail split clamp (clampArchiveTreeWidth).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTerminalSnapLines,
  computeSidebarSnapLines,
  clampTerminalWidth,
  clampSidebarWidth,
  findActiveSnapLine,
  clampArchiveTreeWidth,
  TERMINAL_CHAR_WIDTH,
  RESIZER_WIDTH_PX,
  SNAP_THRESHOLD_PX,
  ARCHIVE_TREE_MIN_PX,
  ARCHIVE_TREE_DEFAULT_PX,
  ARCHIVE_TREE_SASH_PX,
  ARCHIVE_TREE_DETAIL_MIN_PX,
  ARCHIVE_TREE_MAX_RATIO,
} from '../src/utils/splitDragCalc.js';

describe('computeTerminalSnapLines', () => {
  it('produces one line per standard column count inside the 15%-75% band', () => {
    // 1400px container: 60col=468px..120col=936px (+5 resizer) all within 210..1050.
    const lines = computeTerminalSnapLines(1400);
    assert.deepEqual(lines.map(l => l.cols), [60, 80, 100, 120]);
    for (const l of lines) {
      assert.equal(l.terminalPx, l.cols * TERMINAL_CHAR_WIDTH);
      assert.equal(l.linePosition, 1400 - l.terminalPx - RESIZER_WIDTH_PX);
    }
  });

  it('drops lines wider than 75% of the container (narrow container)', () => {
    // 800px container: 75% = 600px → 80col(624+5) and above are dropped.
    const lines = computeTerminalSnapLines(800);
    assert.deepEqual(lines.map(l => l.cols), [60]);
  });

  it('drops lines narrower than 15% of the container (huge container)', () => {
    // 4000px container: 15% = 600px → 60col(468+5=473) is dropped, 80col(629) kept.
    const lines = computeTerminalSnapLines(4000);
    assert.deepEqual(lines.map(l => l.cols), [80, 100, 120]);
  });

  it('returns [] for zero/absent container width', () => {
    assert.deepEqual(computeTerminalSnapLines(0), []);
    assert.deepEqual(computeTerminalSnapLines(undefined), []);
  });
});

describe('computeSidebarSnapLines', () => {
  it('keeps only widths under 40% of the container, in legacy line shape', () => {
    // 700px container: 40% = 280 → 180, 240 kept; 300, 360 dropped.
    const lines = computeSidebarSnapLines(700);
    assert.deepEqual(lines, [
      { cols: 180, terminalPx: 180, linePosition: 180 },
      { cols: 240, terminalPx: 240, linePosition: 240 },
    ]);
  });

  it('returns [] when nothing fits or the container width is missing', () => {
    assert.deepEqual(computeSidebarSnapLines(400), []); // 40% = 160 < 180
    assert.deepEqual(computeSidebarSnapLines(0), []);
  });
});

describe('clamps', () => {
  it('clampTerminalWidth anchors to the right edge within 200px..75%', () => {
    assert.equal(clampTerminalWidth(1400, 900, 1400), 500); // free drag
    assert.equal(clampTerminalWidth(1400, 1350, 1400), 200); // floor
    assert.equal(clampTerminalWidth(1400, 0, 1400), 1050); // 75% ceiling
  });

  it('clampSidebarWidth anchors to the left edge within 160px..40%', () => {
    assert.equal(clampSidebarWidth(300, 0, 1000), 300); // free drag
    assert.equal(clampSidebarWidth(50, 0, 1000), 160); // floor
    assert.equal(clampSidebarWidth(900, 0, 1000), 400); // 40% ceiling
  });
});

describe('findActiveSnapLine', () => {
  const lines = [
    { cols: 60, terminalPx: 468, linePosition: 927 },
    { cols: 80, terminalPx: 624, linePosition: 771 },
  ];

  it('returns the nearest line when within the threshold', () => {
    assert.equal(findActiveSnapLine(920, lines).cols, 60);
    assert.equal(findActiveSnapLine(800, lines).cols, 80);
  });

  it('returns null when the nearest line is at or beyond the threshold', () => {
    // Nearest to 700 is 771 (distance 71 >= 60).
    assert.equal(findActiveSnapLine(700, lines), null);
    // Exactly at the threshold is NOT a snap (strict <, matching the old code).
    assert.equal(findActiveSnapLine(927 - SNAP_THRESHOLD_PX, lines), null);
    assert.notEqual(findActiveSnapLine(927 - SNAP_THRESHOLD_PX + 1, lines), null);
  });

  it('returns null for an empty or missing line list', () => {
    assert.equal(findActiveSnapLine(500, []), null);
    assert.equal(findActiveSnapLine(500, null), null);
  });
});

describe('clampArchiveTreeWidth', () => {
  it('documents the archive split constants (CSS mirrors them)', () => {
    assert.equal(ARCHIVE_TREE_MIN_PX, 160);
    assert.equal(ARCHIVE_TREE_DEFAULT_PX, 280);
    assert.equal(ARCHIVE_TREE_SASH_PX, 5);
    assert.equal(ARCHIVE_TREE_DETAIL_MIN_PX, 220);
    assert.equal(ARCHIVE_TREE_MAX_RATIO, 0.7);
  });

  it('is free inside the band', () => {
    assert.equal(clampArchiveTreeWidth(300, 1000), 300);
    // 960: max = min(0.7*960=672, 960-220-5=735) = 672 → 280 untouched.
    assert.equal(clampArchiveTreeWidth(ARCHIVE_TREE_DEFAULT_PX, 960), 280);
  });

  it('floors at 160px', () => {
    assert.equal(clampArchiveTreeWidth(50, 1000), 160);
    assert.equal(clampArchiveTreeWidth(-40, 1000), 160);
  });

  it('caps at 70% of wide containers', () => {
    // 1200: 70% = 840 < 1200 - 225 = 975.
    assert.equal(clampArchiveTreeWidth(1000, 1200), 840);
  });

  it('caps at container - sash - 220px detail minimum on narrow hosts', () => {
    // 480: 70% = 336 but 480 - 5 - 220 = 255.
    assert.equal(clampArchiveTreeWidth(400, 480), 255);
  });

  it('keeps the 160px floor even when the band collapses (tiny hosts)', () => {
    // 300: min(210, 75) = 75 -> floor wins.
    assert.equal(clampArchiveTreeWidth(500, 300), 160);
  });

  it('rounds fractional drag positions to whole pixels', () => {
    assert.equal(clampArchiveTreeWidth(250.4, 1000), 250);
    assert.equal(clampArchiveTreeWidth(250.6, 1000), 251);
  });

  it('collapses to the floor for a non-finite or empty container', () => {
    // Guards the CSS variable from ever receiving "NaNpx".
    assert.equal(clampArchiveTreeWidth(300, NaN), 160);
    assert.equal(clampArchiveTreeWidth(300, undefined), 160);
    assert.equal(clampArchiveTreeWidth(300, 0), 160);
    assert.equal(clampArchiveTreeWidth(300, -20), 160);
  });

  it('collapses to the floor for a non-finite width', () => {
    assert.equal(clampArchiveTreeWidth(NaN, 1000), 160);
    assert.equal(clampArchiveTreeWidth(undefined, 1000), 160);
  });

  it('treats Infinity as non-finite (a broken measurement, not "very wide")', () => {
    // Explicit policy pin: Infinity maps to the floor like NaN, not to the cap.
    assert.equal(clampArchiveTreeWidth(Infinity, 1000), 160);
    assert.equal(clampArchiveTreeWidth(300, Infinity), 160);
  });

  it('rounds the clamped result, not the input (fractional ceiling)', () => {
    // 1001: 70% = 700.7 → round happens after the cap, so 1000 → 701 (not 700).
    assert.equal(clampArchiveTreeWidth(1000, 1001), 701);
  });
});

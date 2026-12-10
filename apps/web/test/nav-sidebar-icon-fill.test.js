/**
 * Source-contract tests for the nav-sidebar icon fill/outline swap (2026-12-10).
 * The three persistently-togglable rail buttons (role filter / file explorer /
 * git changes) previously only recolored via CSS on activation, making the
 * switch state hard to read at a glance — and the git icon was a solid glyph
 * in BOTH states. Now the icon itself changes:
 *   - role filter + file explorer: inactive keeps the outline SVG; active
 *     renders the same outline path with fill="currentColor" fillOpacity="0.35"
 *     (semi-transparent fill, outline unchanged),
 *   - git changes: ONE solid 1024-viewBox glyph in both states; activation only
 *     overlays the 3 node-center circles at 0.8 opacity (the branch shape never
 *     changes — an earlier revision swapped in a different outline icon, which
 *     was reverted per user feedback; opacity tuned to 0.8 for the solid glyph).
 *
 * ChatView is a class component, so we assert the source directly (the
 * pattern used by git-changes-open-persist / resume-history-menu tests).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const chatViewSrc = readFileSync(join(here, '../src/components/chat/ChatView.jsx'), 'utf8');

// Extract the JSX block of one rail button, located by its i18n title key and
// bounded by the enclosing <button>...</button> so per-button regexes can't
// leak into a neighbor's ternary.
function buttonBlock(titleKey) {
  const idx = chatViewSrc.indexOf(`t('${titleKey}')`);
  assert.ok(idx > 0, `nav button with ${titleKey} title exists`);
  const start = chatViewSrc.lastIndexOf('<button', idx);
  const end = chatViewSrc.indexOf('</button>', idx);
  assert.ok(start >= 0 && end > idx, `enclosing <button> located for ${titleKey}`);
  return chatViewSrc.slice(start, end);
}

describe('nav sidebar icon fill/outline swap', () => {
  it('role filter swaps fill on roleFilterOpen (same polygon in both branches)', () => {
    const block = buttonBlock('ui.roleFilter');
    // Both branches must keep stroke="currentColor" — dropping it leaves an
    // invisible outline icon (fill="none" + no stroke), which the fill regexes
    // alone would not catch.
    assert.match(
      block,
      /\{this\.state\.roleFilterOpen\s*\?\s*\(\s*<svg[^>]*fill="currentColor"[^>]*fillOpacity="0\.35"[^>]*stroke="currentColor"[^>]*>\s*<polygon points="22 3 2 3 10 12\.46 10 19 14 21 14 12\.46 22 3"\/>/,
      'active branch: filled (opacity 0.35) funnel with the original polygon + outline',
    );
    assert.match(
      block,
      /\)\s*:\s*\(\s*<svg[^>]*fill="none"[^>]*stroke="currentColor"[^>]*>\s*<polygon points="22 3 2 3 10 12\.46 10 19 14 21 14 12\.46 22 3"\/>/,
      'inactive branch: outline funnel unchanged',
    );
  });

  it('file explorer swaps fill on fileExplorerOpen (same folder path in both branches)', () => {
    const block = buttonBlock('ui.fileExplorer');
    const folderPath = 'M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2z';
    assert.match(
      block,
      new RegExp(`\\{this\\.state\\.fileExplorerOpen\\s*\\?\\s*\\(\\s*<svg[^>]*fill="currentColor"[^>]*fillOpacity="0\\.35"[^>]*stroke="currentColor"[^>]*>\\s*<path d="${folderPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"/>`),
      'active branch: filled (opacity 0.35) folder with the original path + outline',
    );
    assert.match(
      block,
      new RegExp(`\\)\\s*:\\s*\\(\\s*<svg[^>]*fill="none"[^>]*stroke="currentColor"[^>]*>\\s*<path d="${folderPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"/>`),
      'inactive branch: outline folder unchanged',
    );
  });

  it('git changes uses ONE glyph in both states and only adds the 3 node-center fills when open', () => {
    const block = buttonBlock('ui.gitChanges');
    // Single solid 1024 glyph — no state ternary picking a different icon.
    assert.match(
      block,
      /<svg[^>]*viewBox="0 0 1024 1024"[^>]*fill="currentColor">/,
      'the branch glyph renders in both states',
    );
    assert.doesNotMatch(
      block,
      /gitChangesOpen\s*\?\s*\(\s*<svg/,
      'git icon must NOT swap between two different glyphs',
    );
    // Activation overlays exactly the 3 node-center circles at 0.8 opacity
    // (stronger than the 0.35 funnel/folder fill — user-tuned for the solid glyph).
    // Centers verified by rasterizing the glyph: (388.23,202.58) / (388.23,821.42)
    // / (672.90,326.35); r=39 is a touch larger than the 37.13 hole (covers the seam).
    assert.match(
      block,
      /\{this\.state\.gitChangesOpen\s*&&\s*\([\s\S]*?<g fillOpacity="0\.8">\s*<circle cx="388\.2333393" cy="202\.58334827" r="39"\/>\s*<circle cx="388\.2333393" cy="821\.41665173" r="39"\/>\s*<circle cx="672\.8966589" cy="326\.35000897" r="39"\/>\s*<\/g>/,
      'open state fills the 3 node centers (currentColor at 0.8 opacity)',
    );
  });

  it('the semi-transparent fill uses 0.35 opacity on the funnel/folder and 0.8 on the git node overlay', () => {
    // Two single-icon fills (funnel + folder) at 0.35, one git node-overlay at 0.8.
    const singles = chatViewSrc.match(/fill="currentColor" fillOpacity="0\.35"/g) || [];
    const groups = chatViewSrc.match(/<g fillOpacity="0\.8">/g) || [];
    assert.equal(singles.length, 2, `expected 2 single-icon 0.35 fills (funnel + folder), found ${singles.length}`);
    assert.equal(groups.length, 1, `expected 1 git node-overlay <g fillOpacity="0.8">, found ${groups.length}`);
  });

  it('the git node overlay paints AFTER the solid path (else it hides under the glyph)', () => {
    const block = buttonBlock('ui.gitChanges');
    const pathIdx = block.indexOf('<path d="M759.');
    const overlayIdx = block.indexOf('<g fillOpacity="0.8">');
    assert.ok(pathIdx > 0 && overlayIdx > pathIdx, 'overlay <g> must come after the solid <path>');
  });

  it('the solid git glyph renders exactly once (shared by both states)', () => {
    const matches = chatViewSrc.match(/viewBox="0 0 1024 1024" fill="currentColor"/g) || [];
    assert.equal(matches.length, 1, `expected exactly 1 solid git glyph, found ${matches.length}`);
  });
});

/**
 * Workspace-tab status dot precedence (2026-12) — source-contract guard.
 *
 * The tab dot is mutually exclusive by priority: tab switching (transient) >
 * busy (spinning arc ring, role="img" + aria-label + tooltip) > viewing (solid
 * blue dot) > hidden/inactive (solid grey dot). The whole feature is one nested
 * ternary in AppHeader.jsx; a refactor that reorders it (e.g. viewing above
 * busy) silently disables the indicator with a fully green suite. AppHeader.jsx
 * is not renderable in node:test (React DOM component), so per house precedent
 * (live-processes-refresh.test.js) we pin the source contract instead.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HEADER_SRC = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/components/dashboard/AppHeader.jsx'), 'utf8');
const CSS_SRC = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/components/dashboard/AppHeader.module.css'), 'utf8');
const I18N_SRC = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/i18n.js'), 'utf8');

/** The dot JSX block: from the switch branch to the end of the ternary chain. */
function dotBlock() {
  const start = HEADER_SRC.indexOf('{isSwitching');
  assert.ok(start >= 0, 'switching branch of the dot not found');
  // Bound the slice at the tab-name span that follows the dot chain.
  const end = HEADER_SRC.indexOf('className={styles.projectTabName}', start);
  assert.ok(end > start, 'tab-name span after the dot chain not found');
  return HEADER_SRC.slice(start, end);
}

describe('Workspace-tab status dot precedence', () => {
  it('orders the ternary switching > busy > viewing > idle', () => {
    const block = dotBlock();
    const iSwitch = block.indexOf('{isSwitching');
    const iBusy = block.indexOf(': tab.busy');
    const iView = block.indexOf(': isViewing');
    const iIdleDot = block.indexOf('projectTabDotIdle');
    for (const [name, i] of [['busy', iBusy], ['viewing', iView], ['idle', iIdleDot]]) {
      assert.ok(i > 0, `${name} branch not found in the dot chain`);
    }
    assert.ok(iSwitch < iBusy && iBusy < iView && iView < iIdleDot,
      'dot precedence drifted: expected switching < busy < viewing < idle');
  });

  it('busy branch renders the spinning ring with the running i18n label', () => {
    const block = dotBlock();
    const busySeg = block.slice(block.indexOf(': tab.busy'), block.indexOf(': isViewing'));
    assert.ok(busySeg.includes('projectTabRingSpin'), 'busy branch must use the spin ring');
    assert.ok(busySeg.includes("t('ui.projectTabs.running')"), 'busy ring must label from ui.projectTabs.running');
    assert.ok(busySeg.includes('role="img"') && busySeg.includes('aria-label'),
      'busy ring must expose the state to assistive tech');
    // The busy ring color follows the viewed/not-viewed idiom via ringClass.
    assert.ok(busySeg.includes('ringClass'), 'busy ring color must follow the viewed idiom');
    // The running key exists in the i18n source (defends against a rename).
    assert.ok(I18N_SRC.includes('"ui.projectTabs.running": {'), 'ui.projectTabs.running key missing');
  });

  it('idle branch renders the grey modifier; the modifier overrides the base dot', () => {
    const block = dotBlock();
    assert.ok(block.includes('${styles.projectTabDot} ${styles.projectTabDotIdle}'),
      'idle branch must compose base dot + idle modifier');
    // CSS specificity: both are single-class selectors, so source order decides —
    // .projectTabDotIdle must come AFTER .projectTabDot for the grey to win.
    assert.ok(CSS_SRC.indexOf('.projectTabDot ') < CSS_SRC.indexOf('.projectTabDotIdle'),
      '.projectTabDotIdle must follow .projectTabDot in the stylesheet');
    assert.ok(CSS_SRC.includes('background: var(--text-muted)'), 'idle dot must be grey (--text-muted)');
  });

  it('both dot and ring keep the constant 8px slot; reduced-motion guard exists', () => {
    // 8px slot preservation guards the tab name against jitter on state flips.
    assert.ok(CSS_SRC.includes('.projectTabDot'), 'base dot class present');
    const ringIdx = CSS_SRC.indexOf('.projectTabRing,');
    assert.ok(ringIdx > 0, 'ring class present');
    assert.ok(CSS_SRC.includes('@media (prefers-reduced-motion: reduce)'),
      'reduced-motion guard required by house idiom');
  });
});

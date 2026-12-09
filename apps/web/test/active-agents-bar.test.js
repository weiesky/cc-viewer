/**
 * active-agents-bar.test.js — source contract for the SDK active-agents card.
 *
 * The repo has no JSX transform/jsdom, so — like task-progress-hud.test.js —
 * these are readFileSync source contracts. Each assertion pins a deliberate
 * design decision (and was chosen so a specific mutation turns it red):
 *   1. drop the `if (!visible) return null` auto-hide
 *   2. subscribe to something other than taskStore
 *   3. drop the collapse toggle (or the rows gate)
 *   4. re-introduce the click-to-filter props (onSelect/onShowAll/selectedKey)
 *      or the (ALL) chip — both were deliberately removed in the card refactor
 *   5. drop a row column (identity avatar / name / doing pill / elapsed), or
 *      break the avatar rule (every row → getTeammateAvatar; the kind check +
 *      non-sdk getSvgAvatar glyph fallback are defensive, unreachable today)
 *   6. drop the 1s clock tick (or leave it running while collapsed/hidden)
 *   7. change the absolute top-right / frosted-glass positioning
 *   8. add a !important anywhere (repo-wide prohibition)
 *   9. move the `return null` above the hooks (React hooks-order crash)
 *  10. drop the mobile enlargement / pad-mode revert / reduced-motion guard
 *  11. re-add the pulse to the running row avatar (or take it off the header
 *      liveDot) — row avatars never pulse by design
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const JSX_PATH = join(__dirname, '..', 'src', 'components', 'chat', 'ActiveAgentsBar.jsx');
const CSS_PATH = join(__dirname, '..', 'src', 'components', 'chat', 'ActiveAgentsBar.module.css');

const jsx = readFileSync(JSX_PATH, 'utf-8');
const css = readFileSync(CSS_PATH, 'utf-8');

// A CSS-module rule body for an exact selector line, e.g. rule('.bar') → the body
// of the block whose selector is exactly ".bar" (not ".bar .header" or
// ".collapsed .header"). Mirrors the idiom in task-progress-hud.test.js.
function rule(sel) {
  const m = css.match(new RegExp('^' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'm'));
  return m ? m[1] : null;
}

describe('ActiveAgentsBar source contract', () => {
  it('auto-hides: returns null when there are no active agents', () => {
    assert.ok(jsx.includes('if (!visible) return null'), 'early null return present');
    assert.ok(jsx.includes('const visible = rows.length > 0'), 'visible derived from row count');
  });

  it('the early return null stays AFTER all hooks (hooks-order safety)', () => {
    const iSubscribe = jsx.indexOf('useEffect(() => subscribe(setSnapshot)');
    const iMemo = jsx.lastIndexOf('useMemo(', jsx.indexOf('if (!visible) return null')); // rows memo — a conditional hook would crash
    const iVisibleFx = jsx.indexOf('onVisibleChange(visible)');
    const iTickFx = jsx.indexOf('setInterval(() => setTick(');
    const iReturn = jsx.indexOf('if (!visible) return null');
    assert.ok(iSubscribe > -1 && iMemo > -1 && iReturn > -1, 'hooks + return all present');
    assert.ok(iVisibleFx > -1 && iTickFx > -1, 'both useEffect hooks present');
    assert.ok(iSubscribe < iReturn && iMemo < iReturn && iVisibleFx < iReturn && iTickFx < iReturn,
      'return null must come AFTER every hook (subscribe, both useMemos, visibility + tick effects)');
  });

  it('subscribes to taskStore (not some other source)', () => {
    assert.ok(jsx.includes("from '../../utils/taskStore'"), 'taskStore import');
    assert.ok(jsx.includes('subscribe(setSnapshot)'), 'taskStore subscribe');
    assert.ok(jsx.includes('getSnapshot'), 'taskStore getSnapshot for initial value');
  });

  it('derives rows from the snapshot via activeAgents helpers + joins identity via transcript', () => {
    assert.ok(jsx.includes('deriveActiveAgents(snapshot.tasks)'), 'derive from taskStore tasks');
    assert.ok(jsx.includes('buildAgentToolUseMap(requests)'), 'build tool_use map from requests');
    assert.ok(jsx.includes('resolveAgentIdentity(agent, toolUseMap)'), 'join identity');
    // The live per-task fields ride on the deriveActiveAgents entry (single
    // pass) — no second byTaskId re-join against snapshot.tasks.
    assert.ok(jsx.includes('lastToolName: agent.lastToolName'), 'doing pill sourced from the derived agent');
    assert.ok(jsx.includes('createdAt: agent.createdAt'), 'elapsed sourced from the derived agent');
    assert.ok(!jsx.includes('byTaskId'), 'no redundant taskId re-join');
  });

  it('header: live dot + title + count + collapse chevron, whole header is the toggle button', () => {
    assert.ok(jsx.includes("t('ui.activeAgents.title')"), 'title i18n (region aria-label)');
    assert.ok(jsx.includes("t('ui.activeAgents.titleShort')}"), 'short title i18n (visible text)');
    assert.ok(jsx.includes('title={t(\'ui.activeAgents.titleShort\')}'), 'title has a hover reveal (truncation)');
    assert.ok(jsx.includes('({rows.length})'), 'count stat rendered as (N)');
    assert.ok(jsx.includes('aria-expanded={!collapsed}'), 'collapse a11y state');
    assert.ok(jsx.includes("t('ui.expand')"), 'expand tooltip i18n');
    assert.ok(jsx.includes("t('ui.collapse')"), 'collapse tooltip i18n');
    assert.ok(jsx.includes('onClick={() => setCollapsed((c) => !c)}'), 'header toggles collapse');
    assert.ok(jsx.includes("collapsed ? '▸' : '▾'"), 'chevron reflects collapse');
  });

  it('rows render only when expanded; one row per task keyed by taskId', () => {
    assert.ok(jsx.includes('{!collapsed && ('), 'rows gated on expanded');
    assert.ok(jsx.includes('key={row.taskId}'), 'row keyed by taskId (no teammate name dedupe)');
  });

  it('scrollable rows region is keyboard-focusable (WCAG 2.1.1)', () => {
    assert.ok(jsx.includes('tabIndex={0}'), 'rows div is tabbable');
    assert.ok(/\.rows:focus-visible\s*\{[^}]*outline-offset:\s*-2px/.test(css),
      'inset focus ring on the scrollable rows (not clipped by .bar overflow)');
  });

  it('each row: identity avatar + name + current-tool pill + elapsed duration', () => {
    assert.ok(!jsx.includes('stateGlyph'), 'glyph status dot removed');
    // Strip comments so identity assertions can't be satisfied by the JSDoc.
    const code = jsx.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/mg, '');
    assert.ok(code.includes('getTeammateAvatar(') && code.includes('{ animated: false }'),
      'teammate-avatar pipeline (static SVG — the card re-renders on a 1s tick)');
    assert.ok(/row\.kind === 'teammate' \|\| sdkMode/.test(code),
      'teammate kind OR sdkMode → teammate avatar (card is SDK-gated → all rows portrait)');
    assert.ok(/<Row[^>]*sdkMode=\{sdkMode\}/.test(code), '<Row> receives sdkMode (else the rule never fires)');
    // Bind the call to its args, not just the import: a stray import would
    // satisfy a bare `getTeammateAvatar(` and `avatarName` must be the input.
    assert.ok(/getTeammateAvatar\(\s*avatarName\s*,\s*\{\s*animated:\s*false\s*\}\)/.test(code),
      'getTeammateAvatar(avatarName, { animated: false }) — avatarName is the hash input');
    assert.ok(code.includes('getSvgAvatar(row.avatarType)'), 'non-sdk subagent glyph fallback');
    assert.ok(code.includes('dangerouslySetInnerHTML'), 'avatar SVG injection');
    // Wire the selection ternaries (not just the helpers' presence).
    assert.ok(code.includes("tmAvatar ? tmAvatar.svg : getSvgAvatar(row.avatarType)"),
      'render picks the portrait svg over the glyph fallback');
    assert.ok(code.includes("tmAvatar ? tmAvatar.color : 'var(--bg-sub-avatar)'"),
      'render picks the portrait color over the sub-avatar bg fallback');
    assert.ok(/const avatarName = \(row\.kind === 'teammate' \? row\.name : null\) \|\| row\.key;/.test(code),
      'stable, language-independent avatar name: teammate name, else task key (never the mutable title or localized label)');
    assert.ok(code.includes('styles.label'), 'name column');
    assert.ok(code.includes('title={label}'), 'label hover reveal (truncation)');
    assert.ok(code.includes("row.status === 'pending'"), 'pending → queued mapping');
    assert.ok(code.includes('row.lastToolName'), 'current-tool pill source');
    assert.ok(code.includes('styles.doing'), 'doing pill class');
    assert.ok(code.includes('fmtDuration(Math.max(0, now - row.createdAt))'), 'elapsed from task createdAt');
    assert.ok(code.includes('styles.dur'), 'duration column class');
    assert.ok(code.includes("t('ui.workflow.status.running')"), 'running status a11y label');
    assert.ok(code.includes("t('ui.tasks.status.pending')"), 'pending status a11y label');
  });

  it('live clock: 1s tick, gated on visible && !collapsed, cleared on cleanup', () => {
    assert.ok(jsx.includes('if (!visible || collapsed) return undefined'), 'tick gated off when hidden/collapsed');
    assert.ok(/setInterval\(\(\) => setTick\(\(n\) => n \+ 1\), 1000\)/.test(jsx), '1s interval');
    assert.ok(jsx.includes('clearInterval(id)'), 'interval cleared');
    assert.ok(jsx.includes('[visible, collapsed]'), 'tick effect deps');
  });

  it('removed features are absent: no onSelect/onShowAll/selectedKey/ALL chip/antd', () => {
    for (const gone of ['onSelect', 'onShowAll', 'selectedKey', 'matchable',
      "from 'antd'", '<Tooltip',
      'ui.activeAgents.all', 'ui.activeAgents.showAll', 'isFocusActive']) {
      assert.ok(!jsx.includes(gone), `must not reference ${gone}`);
    }
  });

  it('container floats top-right (absolute, 4px/8px), frosted glass, bounded width', () => {
    const bar = rule('.bar');
    assert.ok(bar, '.bar rule exists');
    assert.match(bar, /position:\s*absolute/, 'absolutely positioned overlay');
    assert.match(bar, /top:\s*4px/, '4px from top');
    assert.match(bar, /right:\s*calc\(8px \+ var\(--chat-scrollbar-width/, '8px + scrollbar gutter from right');
    // Width cap subtracts the scrollbar gutter too, so a narrow pane doesn't
    // push the card's left edge past the split.
    assert.match(bar, /width:\s*min\(340px, calc\(100% - 16px - var\(--chat-scrollbar-width/, 'bounded width');
    assert.match(bar, /background:\s*var\(--bg-glass\)/, 'frosted glass background');
    assert.match(bar, /backdrop-filter:\s*blur\(20px\) saturate\(180%\)/, 'backdrop blur');
    assert.match(bar, /-webkit-backdrop-filter:\s*blur\(20px\) saturate\(180%\)/, 'webkit backdrop blur');
    assert.match(bar, /overflow:\s*hidden/, 'rounded corners clip content');
  });

  it('rows area scrolls vertically with a bounded max-height', () => {
    const rows = rule('.rows');
    assert.ok(rows, '.rows rule exists');
    assert.match(rows, /max-height:\s*min\(40vh, 260px\)/, 'bounded max-height');
    assert.match(rows, /overflow-y:\s*auto/, 'vertical scroll');
  });

  it('row layout: flex row, avatar circle (centered, clipped), doing pill, dur tabular-nums', () => {
    const row = rule('.row');
    assert.ok(row && /display:\s*flex/.test(row), '.row is a flex row');
    const rowAvatar = rule('.rowAvatar');
    assert.ok(rowAvatar && /width:\s*1\.5em/.test(rowAvatar) && /height:\s*1\.5em/.test(rowAvatar) && /border-radius:\s*50%/.test(rowAvatar),
      '.rowAvatar is a sized circle (em-based so it scales with the mobile/pad font)');
    assert.ok(/align-self:\s*center/.test(rowAvatar), 'avatar centered (overrides the row baseline alignment)');
    assert.ok(/overflow:\s*hidden/.test(rowAvatar), 'avatar clipped to the circle');
    const rowAvatarSvg = rule('.rowAvatar svg');
    assert.ok(rowAvatarSvg && /width:\s*78%/.test(rowAvatarSvg) && /height:\s*78%/.test(rowAvatarSvg), 'avatar SVG inset inside the circle');
    const doing = rule('.doing');
    assert.ok(doing && /background:\s*var\(--color-primary\)/.test(doing), 'doing pill uses primary bg');
    const dur = rule('.dur');
    assert.ok(dur && /text-align:\s*right/.test(dur) && /font-variant-numeric:\s*tabular-nums/.test(dur), 'dur right-aligned tabular-nums');
  });

  it('row avatars never pulse; queued rows dim (header liveDot keeps the pulse + reduced-motion guard)', () => {
    assert.ok(css.includes('@keyframes ccvHudPulse'), 'pulse keyframes (header liveDot)');
    const reduced = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([^}]*)\}/);
    assert.ok(reduced && /animation:\s*none/.test(reduced[1]), 'reduced-motion disables the pulse');
    // Anchored to the row's full className construction (closing backtick
    // included) so a trailing ` ${styles.statePulse}` can't sneak back in.
    assert.ok(/className=\{`\$\{styles\.rowAvatar\}\$\{queued \? ` \$\{styles\.rowAvatarQueued\}` : ''\}`\}/.test(jsx),
      'row avatar: queued → rowAvatarQueued, running → no extra class (no pulse)');
    assert.ok(!/rowAvatar[^`]*statePulse/.test(jsx), 'row avatar never carries statePulse');
    assert.ok(/\$\{styles\.liveDot\} \$\{styles\.statePulse\}/.test(jsx), 'header liveDot keeps the pulse');
    assert.ok(/\.rowAvatarQueued\s*\{[^}]*opacity/.test(css), 'queued avatar dimmed');
  });

  it('mobile enlargement keeps the card legible under the 0.6 zoom', () => {
    const m = css.match(/@media\s*\(max-width:\s*768px\)\s*\{/);
    assert.ok(m, 'mobile media query exists');
    assert.ok(/font-size:\s*16px/.test(css), 'mobile card font enlarged');
  });

  it('pad-mode restore rules exist (comment claims them — keep impl in sync)', () => {
    assert.ok(css.includes(':global(html.pad-mode) .bar'), 'pad-mode bar revert rule');
    const m = css.match(/:global\(html\.pad-mode\) \.bar\s*\{([^}]*)\}/);
    assert.ok(m && /font-size:\s*12px/.test(m[1]), 'pad-mode restores the desktop font size');
  });

  it('no leftover strip classes (avatarBtn/ALL/focused/status-dot all removed)', () => {
    for (const gone of ['.avatarBtn', '.allAvatar', '.barFocused', '.avatar',
      '.dot', '.stateRunning', '.stateQueued']) {
      assert.ok(!css.includes(gone), `CSS must not define ${gone}`);
    }
  });

  it('no !important anywhere in the module (excluding comments)', () => {
    const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!cssNoComments.includes('!important'), 'repo-wide prohibition');
  });
});

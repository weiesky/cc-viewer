/**
 * Immediate live-processes refresh after a project-tab close (2026-10).
 *
 * Closing a tab must remove it immediately, even when just one remains.
 * The remaining project keeps the browser-style tab and workspace.
 *
 * Fix: AppBase bumps a monotonically-increasing `liveProcessRefreshToken` on
 * every successful close; the token threads AppBase -> App.jsx -> AppHeader ->
 * HeaderProjectSwitcher and lands in the poll effect's dep array, so a bump
 * re-runs the effect and re-fetches immediately (the 5s poll stays a backstop).
 *
 * AppBase is a React class that cannot be imported into node:test directly, so
 * per house precedent we mirror the state machine and add source-anchor
 * assertions that fail if a future refactor drops any link of the chain.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const APPBASE_SRC = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/AppBase.jsx'), 'utf8');
const APP_SRC = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/App.jsx'), 'utf8');
const APP_CSS = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/App.module.css'), 'utf8');
const APPHEADER_SRC = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../src/components/dashboard/AppHeader.jsx'), 'utf8');

/** Mirror the handleCloseProject state machine relevant to the token bump. */
function mkCloseHost({ closeResult, viewedProject = null, viewedInstance = null } = {}) {
  return {
    state: { viewedProject, viewedInstance, liveProcessRefreshToken: 0 },
    _unmounted: false,
    calls: [],
    setState(patch) { Object.assign(this.state, typeof patch === 'function' ? patch(this.state) : patch); },
    handleActivateChip() { this.calls.push('activate'); },
    handleDetachView() { this.calls.push('detach'); },
    // Mirrors the fixed handleCloseProject success path (token bump placed
    // after the !r.ok guard and before the closedIsViewed early return).
    _onCloseResolved(project, r, instanceKey) {
      if (this._unmounted) return;
      if (!r || !r.ok) { this.calls.push('error'); return; }
      this.setState((prev) => ({ liveProcessRefreshToken: (prev.liveProcessRefreshToken || 0) + 1 }));
      const closedIsViewed = this.state.viewedProject === project
        && (instanceKey ? (this.state.viewedInstance || null) === instanceKey : true);
      if (!closedIsViewed) return;
      this.calls.push('repair');
    },
    run(project, instanceKey) { this._onCloseResolved(project, closeResult, instanceKey); },
  };
}

describe('handleCloseProject bumps liveProcessRefreshToken (mirror)', () => {
  it('bumps on a successful NON-viewed close (the early-return path)', () => {
    const h = mkCloseHost({ closeResult: { ok: true }, viewedProject: 'other' });
    h.run('closing-project', null);
    assert.equal(h.state.liveProcessRefreshToken, 1, 'token must bump even though we early-return');
    assert.deepEqual(h.calls, [], 'no view repair for a non-viewed close');
  });

  it('bumps on a successful VIEWED close (and still repairs the view)', () => {
    const h = mkCloseHost({ closeResult: { ok: true }, viewedProject: 'closing-project' });
    h.run('closing-project', null);
    assert.equal(h.state.liveProcessRefreshToken, 1);
    assert.deepEqual(h.calls, ['repair'], 'view repair still runs alongside the refresh');
  });

  it('bumps on a same-cwd twin close (instanceKey mismatch = non-viewed)', () => {
    const h = mkCloseHost({ closeResult: { ok: true }, viewedProject: 'p', viewedInstance: 'inst-a' });
    h.run('p', 'inst-b');
    assert.equal(h.state.liveProcessRefreshToken, 1);
    assert.deepEqual(h.calls, [], 'a twin close does not move the view');
  });

  it('does NOT bump on a failed close', () => {
    const h = mkCloseHost({ closeResult: { ok: false } });
    h.run('p', null);
    assert.equal(h.state.liveProcessRefreshToken, 0);
    assert.deepEqual(h.calls, ['error']);
  });

  it('does NOT bump on a forbidden close', () => {
    const h = mkCloseHost({ closeResult: { ok: false, reason: 'forbidden' } });
    h.run('p', null);
    assert.equal(h.state.liveProcessRefreshToken, 0);
    assert.deepEqual(h.calls, ['error']);
  });

  it('increments monotonically across rapid successive closes', () => {
    const h = mkCloseHost({ closeResult: { ok: true }, viewedProject: 'other' });
    h.run('a', null);
    h.run('b', null);
    assert.equal(h.state.liveProcessRefreshToken, 2, 'functional updater survives back-to-back closes');
  });
});

describe('AppBase.jsx source anchors (refactor guard)', () => {
  it('declares liveProcessRefreshToken in the state initializer', () => {
    assert.ok(/liveProcessRefreshToken: 0,/.test(APPBASE_SRC),
      'state init must declare liveProcessRefreshToken: 0');
  });

  it('bumps the token after the !r.ok guard and before the closedIsViewed early return', () => {
    // The bump must sit inside handleCloseProject's success branch, between the
    // failure guard and the closedIsViewed check, so it fires for viewed AND
    // non-viewed closes but never for failed/forbidden ones.
    const re = /handleCloseProject = \(project, fallbackProject, instanceKey\) => \{[\s\S]{0,1600}?liveProcessRefreshToken: \(prev\.liveProcessRefreshToken \|\| 0\) \+ 1[\s\S]{0,900}?const closedIsViewed/;
    assert.ok(re.test(APPBASE_SRC),
      'token bump must appear after the failure guard and before closedIsViewed');
    // And the failure guard must come BEFORE the bump.
    const guardFirst = /if \(!r \|\| !r\.ok\) \{[\s\S]{0,700}?liveProcessRefreshToken: \(prev/;
    assert.ok(guardFirst.test(APPBASE_SRC),
      'failure guard (!r || !r.ok) must precede the token bump');
  });

  it('uses the functional setState updater (survives rapid closes)', () => {
    assert.ok(/setState\(\(prev\) => \(\{ liveProcessRefreshToken: \(prev\.liveProcessRefreshToken \|\| 0\) \+ 1 \}\)\)/.test(APPBASE_SRC),
      'must use setState((prev) => ...) functional updater');
  });
});

describe('App.jsx source anchor (refactor guard)', () => {
  it('forwards the token from state into AppHeader (the AppBase->AppHeader link)', () => {
    // The one wiring point the other anchors can't cover: if this JSX line is
    // dropped, AppBase still bumps and AppHeader still has its SCU/forward/
    // destructure/dep entries, yet the token never reaches the Header and the
    // fix goes inert — a silent regression this anchor exists to catch.
    assert.ok(/liveProcessRefreshToken=\{this\.state\.liveProcessRefreshToken\}/.test(APP_SRC),
      'App.jsx must pass liveProcessRefreshToken from state into AppHeader');
  });
});

describe('AppBase.jsx workspace_started rebound wiring (2026-10)', () => {
  // Anchor on the handler's function boundary first, then assert within it —
  // a bare `rebound === true[\s\S]{0,N}` window is comment-length sensitive and
  // has silently punched through when the surrounding commentary grew.
  // Per-workspace channels (2026-10): the handler body is `_onWorkspaceStarted`.
  const handler = (() => {
    const start = APPBASE_SRC.indexOf('_onWorkspaceStarted(channel, event) {');
    assert.notEqual(start, -1, 'workspace_started handler present');
    const end = APPBASE_SRC.indexOf('_onWorkspaceStopped(channel, event) {', start);
    return end === -1 ? APPBASE_SRC.slice(start) : APPBASE_SRC.slice(start, end);
  })();

  it('gates the reset on the shared view-domain predicates (reboundScope.js + launch scope)', () => {
    // Closing the BOUND project makes the server re-bind to a survivor and
    // broadcast workspace_started(rebound:true, reboundFrom). WITHOUT the gate
    // every tab — including ones viewing an unrelated third project — is
    // force-detached and blanked. WITH it, only affected tabs reset. A normal
    // (non-rebound) launch resets only views whose content the server owns —
    // the bound view and a project-level view of the launched project
    // (workspace-switch crosstalk fix, 2026-12).
    assert.ok(handler.includes('reboundAffectsView({'),
      'the handler must decide via the shared reboundAffectsView predicate');
    assert.ok(/const isRebound = data\.rebound === true;/.test(handler), 'rebound marker read');
    assert.ok(/const shouldReset = isRebound \? reboundAffectsThisTab : launchAffectsView;/.test(handler),
      'a rebound resets only when it affects this tab; a normal launch resets only affected views');
    assert.ok(handler.includes('_launchAffectsRenderedView(channel, data.projectName'),
      'the launch predicate derives from the rendered channel scope + launched project');
  });

  it('re-activates the bound scope (explicit empty scope) only for an affected rebound', () => {
    // A rebound-afflicted tab's channels stay stamped with the OLD bound name,
    // so the survivor's live feed never arrives (label updates, pane stays
    // silent). The rebound closes the dead-domain channels and re-activates the
    // bound scope COLD with an explicit empty scope. forceCold:true (symmetric
    // with the launch-rebind branch): a warm re-activation would reuse the
    // still-fresh-but-stale-stamped socket, so the warm gate must be bypassed.
    const re = /if \(isRebound\) \{[\s\S]{0,300}?this\._closeReboundChannels\(data\.reboundFrom\);[\s\S]{0,600}?this\._activateScope\(\{ sid: null, project: null, instance: null \}, \{ reason: 'rebound', forceCold: true \}\);/;
    assert.ok(re.test(handler),
      'an affected rebound must close the dead-domain channels and activateScope({sid:null,project:null,instance:null}) with forceCold');
  });

  it('re-scopes the bound view cold on a normal bound-domain change; scoped views are untouched', () => {
    // The reconnect lives INSIDE the shouldReset block and is rebound/bound-view
    // guarded: a normal launch re-activates ONLY the bound view (its connection
    // stamp died with the rebind; the scope-filtered reload no longer targets
    // stale stamps) and only when the bound NAME actually changed.
    const resetAt = handler.indexOf('if (shouldReset) {');
    const reconnectAt = handler.indexOf('if (isRebound) {');
    assert.notEqual(resetAt, -1, 'shouldReset block present');
    assert.ok(reconnectAt > resetAt, 'the reconnect is inside the shouldReset block, not before it');
    assert.ok(/else if \(boundView\) \{[\s\S]{0,2000}?reason: 'launch-rebind', overlay: false, forceCold: true/.test(handler),
      'an affected BOUND view re-scopes cold via _activateScope (launch-rebind, forceCold past the warm gate)');
    assert.ok(/data\.projectName !== stampProject\)\s*\{[\s\S]{0,400}?this\._activateScope/.test(handler),
      'the cold re-scope is gated on the connection stamp (a same-name relaunch keeps the reload path)');
    // …and an UNAFFECTED tab still closes the dead-domain channels (the bound
    // stamp died for every client), without any view reset.
    assert.ok(/else if \(isRebound\) \{[\s\S]{0,200}?this\._closeReboundChannels\(data\.reboundFrom\);/.test(handler),
      'an unaffected rebound must still close the dead-domain channels');
    assert.ok(/UNAFFECTED launch viewer[\s\S]{0,900}?this\._closeReboundChannels\(prevBoundProject\);/.test(handler),
      'an unaffected launch viewer keeps its view but still tears down the dead bound domain');
  });
});

describe('AppHeader.jsx source anchors (refactor guard)', () => {
  it('lists liveProcessRefreshToken in shouldComponentUpdate (P0: non-viewed close re-render)', () => {
    const re = /shouldComponentUpdate\(nextProps, nextState\) \{[\s\S]{0,4000}?nextProps\.liveProcessRefreshToken !== this\.props\.liveProcessRefreshToken/;
    assert.ok(re.test(APPHEADER_SRC),
      'without the SCU entry AppHeader never re-renders on a non-viewed close and the fix is inert');
  });

  it('forwards the token to HeaderProjectSwitcher', () => {
    assert.ok(/liveProcessRefreshToken=\{this\.props\.liveProcessRefreshToken\}/.test(APPHEADER_SRC),
      'HeaderProjectSwitcher instantiation must forward liveProcessRefreshToken');
  });

  it('destructures the token in HeaderProjectSwitcher', () => {
    const re = /const \{[^}]*onLiveProjectsChange[^}]*liveProcessRefreshToken[^}]*\} = props;/;
    assert.ok(re.test(APPHEADER_SRC), 'HeaderProjectSwitcher must destructure liveProcessRefreshToken');
  });

  it('uses the browser strip from the first web project, keeping the loading tab non-closable', () => {
    assert.match(APPHEADER_SRC, /if \(isWebWorkspace && tabs\.length > 0\) \{\s*return \(\s*<HeaderProjectTabs/);
    assert.match(APPHEADER_SRC, /project: currentProject, closable: false/);
    assert.match(APPHEADER_SRC, /const isWebWorkspace = .*?!isLocalLog.*?window\.tabBridge/);
    assert.doesNotMatch(APPHEADER_SRC, /HeaderActiveChips/);
  });

  it('marks the workspace for the lifetime of the tab strip without scanning editor descendants', () => {
    assert.match(APP_SRC, /<Layout\s[^>]*data-workspace-root/);
    assert.match(APPHEADER_SRC, /closest\('\[data-workspace-root\]'\)/);
    assert.match(APPHEADER_SRC, /setAttribute\('data-web-tabs', ''\)/);
    assert.match(APPHEADER_SRC, /return \(\) => root\.removeAttribute\('data-web-tabs'\)/);
    assert.match(APP_CSS, /\.layout\[data-web-tabs\]/);
    assert.match(APP_CSS, /\.layout\[data-electron-tab\]/);
    // A root :has() query makes every Lexical indentation read expensive in long chats.
    assert.doesNotMatch(APP_CSS, /:has\([^{}]*\[data-project-tabs\]/);
  });

  it('includes the token in the poll useEffect dep array', () => {
    const re = /\}, \[isWebWorkspace, currentProject, onLiveProjectsChange, liveProcessRefreshToken\]\);/;
    assert.ok(re.test(APPHEADER_SRC),
      'the token must be a dep of the poll effect so a bump re-runs load() immediately');
  });
});

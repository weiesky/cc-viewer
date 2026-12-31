/**
 * Per-session proxy hot-switch — frontend source-contract test.
 *
 * Pins the contract that a proxy change defaults to the CURRENT session (scope:'session'
 * + the viewed instanceKey), a "set as global default" path exists, view/instance switches
 * reload that session's proxy view, and the SSE handler never lets another session's frame
 * clobber the one being viewed. apps/web has no renderer, so these are source greps.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const modal = readFileSync(join(__dirname, '..', 'src', 'components', 'settings', 'ProxyModal.jsx'), 'utf8');
const appBase = readFileSync(join(__dirname, '..', 'src', 'AppBase.jsx'), 'utf8');
const i18n = readFileSync(join(__dirname, '..', 'src', 'i18n.js'), 'utf8');

describe('ProxyModal — session-scoped proxy change', () => {
  it('activating a profile defaults to the current session scope', () => {
    assert.ok(modal.includes("onProxyProfileChange({ active: p.id, profiles, scope: 'session' })"), 'list radio / activate → scope:session');
    assert.ok(modal.includes("onProxyProfileChange({ active: id, profiles, scope: 'session' })"), 'main-role Select → scope:session');
  });
  it('role assignment follows the session scope', () => {
    assert.ok(modal.includes("onProxyProfileChange({ scope: 'session', profiles, roles: { [role]: value } })"), 'role change → scope:session');
  });
  it('a "set as global default" path exists (scope:global)', () => {
    assert.ok(modal.includes("scope: 'global', active: activeId"), 'global-default action present');
    assert.ok(modal.includes("t('ui.proxy.setGlobalDefault')"), 'global-default button label');
  });
  it('the global-default button stays reachable when the role section is hidden (hideRoles)', () => {
    // Regression: the button must NOT live only inside the `!hideRoles && (...)` block —
    // under the built-in Default + official endpoint (hideRoles) the whole role section hides,
    // and it is the only control emitting scope:'global'. A standalone `hideRoles && (...`
    // branch must render it.
    assert.ok(/hideRoles && \([\s\S]{0,400}setGlobalDefault/.test(modal), 'button renders in a hideRoles branch');
    // And it must still also be in the role-assignment title row when roles are shown.
    assert.ok(modal.includes('roleAssignTitleRow'), 'still in the role title row when roles visible');
  });
  it('list save / import refresh do not carry an active id (no accidental scope write)', () => {
    assert.ok(modal.includes('onProxyProfileChange({ profiles: newProfiles })'), 'save → profiles only');
    assert.ok(modal.includes('onProxyProfileChange({ profiles: pd.profiles })'), 'ccswitch refresh → profiles only');
  });
});

describe('AppBase — per-session proxy wiring', () => {
  it('resolves the viewed session instanceKey with a global fallback', () => {
    assert.ok(appBase.includes('_proxyInstanceKey = () =>'), 'instanceKey resolver exists');
    assert.ok(appBase.includes('this.state.viewedInstance'), 'viewedInstance wins');
    // Bound view falls back to the server-resolved bound instance (currentInstanceKey),
    // so a single-session bound view can still be addressed (the P0 fix).
    assert.ok(appBase.includes('this._boundInstanceKey'), 'bound view uses the server-resolved instanceKey');
  });
  it('loads proxy profiles per instance with an out-of-order guard', () => {
    assert.ok(appBase.includes('_loadProxyProfiles = (instanceKey'), 'per-instance loader');
    assert.ok(appBase.includes("`/api/proxy-profiles' + q") || appBase.includes("/api/proxy-profiles' + q") || appBase.includes("?instanceKey="), 'instanceKey query param');
    assert.ok(appBase.includes('seq !== this._proxyLoadSeq'), 'stale-response guard');
  });
  it('handleProxyProfileChange injects instanceKey for session scope and degrades without one', () => {
    assert.ok(appBase.includes("if (body.scope === 'session')"), 'session scope branch');
    assert.ok(appBase.includes("body.instanceKey = key"), 'injects the instanceKey');
    assert.ok(appBase.includes("body.scope = 'global'"), 'degrades to global without a resolvable instance');
  });
  it('reloads the proxy view on session/activation switches', () => {
    // Directly assert each hook calls the loader with the right argument — a generous
    // window avoids coupling to how long each handler happens to be.
    assert.ok(appBase.includes('this._loadProxyProfiles(chipInstance);'), 'handleActivateChip reloads for the chip instance');
    assert.ok(appBase.includes('this._loadProxyProfiles(instance || null);'), '_bootViewedWorkspace reloads the restored instance');
    assert.ok(appBase.includes('this._loadProxyProfiles(null);'), 'handleReturnToWorkspaces reloads the global view');
    // detach + attach reload via the resolver (no explicit arg).
    const detachStart = appBase.indexOf('handleDetachView = ');
    assert.ok(detachStart >= 0 && appBase.slice(detachStart, detachStart + 3000).includes('this._loadProxyProfiles('), 'handleDetachView reloads the bound view');
    const attachStart = appBase.indexOf('_applyViewAttach = ');
    const attachEnd = appBase.indexOf('\n  };', attachStart);
    assert.ok(attachStart >= 0 && attachEnd > attachStart && appBase.slice(attachStart, attachEnd).includes('this._loadProxyProfiles(scopeInstance)'), '_applyViewAttach reloads the attached view');
  });
  it('reloads the proxy view after a close rebound / launch rebind (no stale workspace residue)', () => {
    // Regression: closing the bound workspace rebinds to a survivor and broadcasts
    // workspace_started — the handler must reload the NEW workspace's proxy view, otherwise
    // the chip keeps showing the just-closed workspace's value until a manual refresh.
    const rebound = appBase.indexOf("{ reason: 'rebound', forceCold: true }");
    assert.ok(rebound >= 0 && appBase.slice(rebound, rebound + 400).includes("this._loadProxyProfiles(null, { force: true })"), 'rebound branch force-reloads the survivor workspace view');
    const launchRebind = appBase.indexOf("{ reason: 'launch-rebind', overlay: false, forceCold: true }");
    assert.ok(launchRebind >= 0 && appBase.slice(launchRebind, launchRebind + 400).includes("this._loadProxyProfiles(null, { force: true })"), 'launch-rebind branch force-reloads the newly-bound workspace view');
  });
  it('refines the boot-time global value once the bound instance is addressable', () => {
    // The componentDidMount fetch is parameterless (global); handleLiveProjectsChange must
    // re-resolve against the bound instance once the Header reports it (PTY degrades to the
    // workspace effective value), so a first entry never sticks on the global default.
    const hook = appBase.indexOf('handleLiveProjectsChange = ');
    assert.ok(hook >= 0 && appBase.slice(hook, hook + 2000).includes('this._loadProxyProfiles(this._proxyInstanceKey())'), 'handleLiveProjectsChange refines the bound view');
  });
  it('handleProxyProfileChange re-fetches the server-resolved value instead of adopting last-write', () => {
    // Regression: the POST handler must NOT conditionally adopt resp.active by scope (last-write-wins);
    // it force re-loads the current view's effective value so the chip always follows the server.
    const handler = appBase.indexOf('handleProxyProfileChange = ');
    assert.ok(handler >= 0 && appBase.slice(handler, handler + 2500).includes('this._loadProxyProfiles(undefined, { force: true })'), 'POST handler force re-loads the current view');
    assert.ok(!appBase.includes('adoptActive'), 'no last-write-wins adopt logic remains');
  });
  it('dedupes recurring loads for the same resolved key (5s poll stays cheap)', () => {
    // The live-projects poll fires handleLiveProjectsChange every 5s; the loader must skip a
    // re-fetch when the resolved key is unchanged, while explicit reloads pass force to bypass.
    assert.ok(appBase.includes('this._lastProxyViewKey'), 'tracks the last loaded view key');
    assert.ok(appBase.includes('if (!force && instanceKey === this._lastProxyViewKey) return;'), 'skips same-key loads unless forced');
  });
  it('the SSE handler ignores a frame addressed to a different session and re-fetches as truth', () => {
    assert.ok(appBase.includes('data.instanceKey && data.instanceKey !== myKey'), 'drops other-session frames');
    assert.ok(appBase.includes('this._loadProxyProfiles(myKey)'), 're-fetches the current session view');
  });
});

describe('per-session proxy i18n — all 18 locales', () => {
  const LOCALES = ['zh', 'en', 'zh-TW', 'ko', 'ja', 'de', 'es', 'fr', 'it', 'da', 'pl', 'ru', 'ar', 'no', 'pt-BR', 'th', 'tr', 'uk'];
  for (const key of ['setGlobalDefault', 'globalDefaultSet']) {
    it(`ui.proxy.${key} translated in every locale`, () => {
      const m = i18n.match(new RegExp(`"ui\\.proxy\\.${key}": \\{([\\s\\S]*?)\\n  \\}`));
      assert.ok(m, `missing ui.proxy.${key}`);
      for (const locale of LOCALES) assert.ok(m[1].includes(`"${locale}":`), `${key} missing ${locale}`);
    });
  }
});

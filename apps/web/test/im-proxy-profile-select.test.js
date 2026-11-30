/**
 * im-proxy-profile-select.test.js — source contract for the per-platform proxy-profile selector
 * in the messaging integration's advanced ("more") settings section. Each IM platform can pin its worker
 * to a proxy hot-switch profile (upstream URL / model / API key); empty follows the global default
 * and the change applies on the next worker restart.
 *
 * The repo has no JSX transform/jsdom, so — like im-save-button.test.js — these are readFileSync
 * source contracts, each paired with a mutation that must FAIL:
 *   1. drop the 'proxyProfile' field from any platform descriptor → selector disappears
 *   2. render the field via the static `select` branch (f.options) → no dynamic profile options
 *   3. use `active` instead of `globalActive` for the follow-global label → wrong workspace pin shown
 *   4. persist/log profile.apiKey → leaks a secret into component state
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLATFORMS_SRC = readFileSync(join(__dirname, '..', 'src', 'components', 'settings', 'imPlatforms.js'), 'utf-8');
const PANEL_SRC = readFileSync(join(__dirname, '..', 'src', 'components', 'settings', 'ImPlatformSettings.jsx'), 'utf-8');

describe('IM proxy-profile selector contract', () => {
  it('declares a proxyProfile field (section: more) on all four platforms', () => {
    const count = (PLATFORMS_SRC.match(/key: 'proxyProfileId', type: 'proxyProfile', section: 'more'/g) || []).length;
    assert.equal(count, 4, 'dingtalk/feishu/wecom/discord each get a proxyProfile field in the advanced section');
    for (const id of ['dingtalk', 'feishu', 'wecom', 'discord']) {
      assert.ok(PLATFORMS_SRC.includes(`id: '${id}'`), `descriptor for ${id} present`);
    }
  });

  it('renderField has a dedicated proxyProfile branch with dynamic options', () => {
    assert.ok(PANEL_SRC.includes("f.type === 'proxyProfile'"), 'proxyProfile render branch present');
    assert.ok(PANEL_SRC.includes('options={proxyProfileOptions}'), 'renders the dynamically-built proxy options, not static f.options');
    assert.ok(PANEL_SRC.includes("if (field.type === 'proxyProfile') return '';"), "defaultValue('' ) = follow the global default");
  });

  it('builds options: follow-global (globalActive) + profiles + deleted pin', () => {
    // globalActive (the global default) labels the follow-global option — NOT `active` (the main UI's workspace pin).
    assert.ok(PANEL_SRC.includes('d?.globalActive'), 'uses globalActive from /api/proxy-profiles');
    assert.ok(PANEL_SRC.includes("setProxyGlobalId("), 'tracks the global default id');
    assert.ok(PANEL_SRC.includes("ui.im.proxyProfileFollowGlobal"), 'renders the follow-global option');
    assert.ok(PANEL_SRC.includes("ui.im.proxyProfileDeleted"), 'renders a deleted-pin placeholder option');
  });

  it('only labels a pin "Deleted" once the list has loaded (null = loading/failed, not empty)', () => {
    // Regression guard: a failed fetch keeps proxyProfiles null (NOT []), and the deleted-pin label
    // is gated on `loaded` so a still-valid pin is not mislabeled while the list is unavailable.
    const optStart = PANEL_SRC.indexOf('const proxyProfileOptions');
    assert.ok(optStart >= 0, 'options builder present');
    const optBody = PANEL_SRC.slice(optStart, PANEL_SRC.indexOf('const renderField', optStart));
    assert.ok(optBody.includes('Array.isArray(proxyProfiles) ? proxyProfiles : null'), 'null proxyProfiles treated as not-loaded, not empty');
    assert.ok(/label: loaded\s*\?/.test(optBody), 'deleted-pin label gated on the loaded flag');
    // The load-failure text is rendered under the select (in the renderField branch), not in the options builder.
    assert.ok(PANEL_SRC.includes("ui.im.proxyProfileLoadFailed"), 'load failure surfaces the LoadFailed text');
  });

  it('fetches the profile list from /api/proxy-profiles (no double token append)', () => {
    assert.ok(PANEL_SRC.includes("fetch(apiUrl('/api/proxy-profiles'))"), 'fetches the shared profile list');
    assert.ok(!PANEL_SRC.includes('appendToken(apiUrl'), 'apiUrl already appends the token — no double-append');
  });

  it('never surfaces profile.apiKey in the rendered options', () => {
    // Options map only id/name into {value, label}; the secret apiKey must never be read here.
    // Match the property ACCESS `.apiKey` (not the word in the "Never surfaces profile.apiKey" comment).
    const optStart = PANEL_SRC.indexOf('const proxyProfileOptions');
    const optBody = PANEL_SRC.slice(optStart, PANEL_SRC.indexOf('const renderField', optStart));
    assert.ok(!optBody.includes('.apiKey'), 'options builder must not access profile.apiKey (secret)');
  });

  it('persists the selection and binds the stored value', () => {
    // Without these the selector renders but never saves, or never reflects the stored pin.
    const branchStart = PANEL_SRC.indexOf("f.type === 'proxyProfile'");
    const branch = PANEL_SRC.slice(branchStart, branchStart + 1600);
    assert.ok(branch.includes('setFieldAndCommit(f.key, v)'), 'selection is persisted via setFieldAndCommit');
    assert.ok(branch.includes('value={values[f.key]'), 'select is bound to the stored value');
    // The follow-global option must use value '' (empty = follow global), never 'max' (which pins Default).
    const optStart = PANEL_SRC.indexOf('const proxyProfileOptions');
    const optBody = PANEL_SRC.slice(optStart, PANEL_SRC.indexOf('const renderField', optStart));
    assert.ok(/value: '',/.test(optBody), "follow-global option uses value '' (empty follows the global default)");
  });

  it('warns to restart only when the worker is enabled (persist-only autosave)', () => {
    // Slice the proxyProfile branch so the enabledRef gate is asserted where it belongs — the bare
    // token 'enabledRef.current' also appears in unrelated pre-existing code, which would be vacuous.
    const branchStart = PANEL_SRC.indexOf("f.type === 'proxyProfile'");
    assert.ok(branchStart >= 0, 'proxyProfile branch present');
    const branch = PANEL_SRC.slice(branchStart, branchStart + 1400);
    assert.ok(branch.includes("ui.im.proxyProfileRestartHint"), 'restart hint toast present in the branch');
    assert.ok(/if \(changed && enabledRef\.current\)/.test(branch),
      'restart toast is gated on the worker currently running (changed && enabledRef.current)');
  });
});

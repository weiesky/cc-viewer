/**
 * Source-contract guard for the DetailPanel SDK-tab gate.
 *
 * The "Context Usage" (context-usage) and "MCP Status" (mcp-status) tabs are session-level
 * content (the whole SDK session, fed by /api/sdk-context-usage and
 * /api/sdk-mcp-server-status), not per-request content. In the network/raw detail view they
 * must be hidden when the selected entry is NOT the main agent — otherwise a
 * SubAgent/Teammate selection shows tabs that do not belong to it.
 *
 * The gate: both spreads are `...(this.props.sdkMode && isMain ? [...] : [])`, where
 * `isMain = isMainAgent(request)` is computed once in render() before `tabItems` is built.
 * The repo has no JSX/jsdom render harness for DetailPanel, so this pins the source shape
 * (precedent: sdk-panel-stable-dispatch.test.js) — a regression back to the bare
 * `sdkMode ?` gate fails here.
 *
 * Note: the two gated spreads are textually identical, so a lazy `[\s\S]*?` span anchored at
 * the first one would be satisfied by the OTHER tab's gate and miss a single-tab regression.
 * Each assertion below therefore binds a tab key to its OWN spread, refusing to cross a
 * following `...(` boundary.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(
  join(here, '..', 'src', 'components', 'dashboard', 'DetailPanel.jsx'),
  'utf-8'
);

/** The spread source that owns `key: '<key>'`, from its `...(` opener up to the key. */
function spreadGate(key) {
  const i = src.indexOf(`key: '${key}'`);
  assert.notStrictEqual(i, -1, `DetailPanel must render a '${key}' tab`);
  const opener = src.lastIndexOf('...(', i);
  assert.notStrictEqual(opener, -1, `'${key}' must be inside a conditional spread`);
  return src.slice(opener, i);
}

describe('DetailPanel SDK tabs — hidden for non-mainAgent selection', () => {
  it('computes isMain = isMainAgent(request) before tabItems and its first use', () => {
    const isMainIdx = src.indexOf('const isMain = isMainAgent(request)');
    const tabItemsIdx = src.indexOf('const tabItems');
    const firstUseIdx = src.indexOf('isMain ?');
    assert.ok(isMainIdx !== -1, 'render() must define `const isMain = isMainAgent(request)`');
    assert.ok(tabItemsIdx !== -1, 'render() must define `const tabItems`');
    assert.ok(firstUseIdx !== -1, 'render() must use `isMain`');
    assert.ok(isMainIdx < tabItemsIdx, 'isMain must be declared before tabItems');
    assert.ok(isMainIdx < firstUseIdx, 'isMain must be declared before its first use (no TDZ)');
  });

  it("gates 'context-usage' on sdkMode && isMain (anchored to its own spread)", () => {
    assert.match(
      spreadGate('context-usage'),
      /^\.\.\.\(this\.props\.sdkMode && isMain \? \[\{/,
      "context-usage must be gated on `sdkMode && isMain`"
    );
  });

  it("gates 'mcp-status' on sdkMode && isMain (anchored to its own spread)", () => {
    assert.match(
      spreadGate('mcp-status'),
      /^\.\.\.\(this\.props\.sdkMode && isMain \? \[\{/,
      "mcp-status must be gated on `sdkMode && isMain`"
    );
  });

  it('does NOT leave a bare `sdkMode ?` gate on either SDK tab', () => {
    for (const key of ['context-usage', 'mcp-status']) {
      assert.doesNotMatch(
        spreadGate(key),
        /^\.\.\.\(this\.props\.sdkMode \? \[\{/,
        `${key} must not be gated on bare \`sdkMode ?\` — non-mainAgent selections must hide it`
      );
    }
  });
});

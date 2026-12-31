import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../electron/tab-bar.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];

test('closing a background project preserves the active view, including during confirmation', async () => {
  const main = readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
  const close = main.match(/async function closeTab\(tabId\)[\s\S]*?\n}/)[0];
  const calls = [];
  const state = {
    tabs: new Map(['A', 'B', 'C'].map(id => [id, { projectName: id }])),
    mainWindow: {},
    activeTabId: 'C',
    dialog: { showMessageBox: async () => ({ response: 0 }) },
    clearPendingForTab() {},
    broadcastTabs() { calls.push('broadcast'); },
    switchTab(id) { calls.push(id); state.activeTabId = id; },
    showWorkspaceSelector() { calls.push('picker'); },
  };
  const closeTab = runInNewContext(close + '\ncloseTab', state);
  await closeTab('B');
  assert.deepEqual(calls, ['broadcast']);
  assert.equal(state.activeTabId, 'C');
  state.tabs.set('D', { projectName: 'D' });
  const pending = closeTab('C');
  state.activeTabId = 'D';
  await pending;
  assert.deepEqual(calls, ['broadcast', 'broadcast']);
  await closeTab('D');
  await closeTab('A');
  assert.deepEqual(calls.slice(2), ['A', 'picker']);
});

function mountBar() {
  const classes = new Set();
  const properties = new Map();
  const body = {
    classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name) },
    style: { setProperty: (name, value) => properties.set(name, value) },
  };
  const element = () => ({
    dataset: {},
    children: [],
    appendChild(el) { this.children.push(el); },
    replaceChildren() { this.children = []; },
    addEventListener() {}, setAttribute() {}, querySelector() { return null; },
  });
  const nodes = { newBtn: element(), menuSlot: element() };
  const document = {
    body, createElement: element,
    getElementById: id => nodes[id] || element(),
  };
  let update, deviceMode, header;
  const tabAPI = {
    onTabsUpdated(cb) { update = cb; },
    onDeviceModeChange(cb) { deviceMode = cb; },
    onHeaderModel(cb) { header = cb; },
    onTabActivated() {}, onThemeChanged() {},
  };
  runInNewContext(script, { document, window: { tabAPI }, ResizeObserver: class { observe() {} } });
  return { classes, properties, update, deviceMode, header, newButton: nodes.newBtn, menu: nodes.menuSlot };
}

test('desktop keeps the native tab layout from the first project until the last one closes', () => {
  const { classes, update, deviceMode, newButton } = mountBar();
  const first = { id: 1, name: 'first', status: 'loading' };
  update([first]);
  assert.ok(classes.has('multitab'));
  assert.equal(newButton.hidden, false);
  update([first, { id: 2, name: 'second' }]);
  assert.ok(classes.has('multitab'));
  update([first]);
  assert.ok(classes.has('multitab'));
  deviceMode(true);
  assert.ok(!classes.has('multitab'));
  deviceMode(false);
  assert.ok(classes.has('multitab'));
  update([]);
  assert.ok(!classes.has('multitab'));
  assert.equal(newButton.hidden, true);
});

test('menu follows the zoomed rail and remains available when navigation is hidden', () => {
  const { header, menu, properties } = mountBar();
  assert.ok(html.indexOf('id="menuSlot"') < html.indexOf('class="traffic-light-spacer"'));
  header({ railWidth: 50, displayScale: 125, menu: { title: 'Menu' } }, 1);
  assert.equal(menu.children[0].title, 'Menu');
  assert.equal(properties.get('--menu-width'), '50px');
  assert.equal(properties.get('--rail'), '50px');
  header({ railWidth: 50, displayScale: 125, viewMode: { mode: 'raw' } }, 1);
  assert.equal(properties.get('--rail'), '7.5px');
  header({ railWidth: 0, displayScale: 200 }, 1);
  assert.equal(properties.get('--rail'), '0px');
  assert.equal(properties.get('--menu-width'), '40px');
  header(null, null);
  assert.equal(menu.children.length, 0);
});

test('worker ready preserves the directory name for native tabs and approvals', () => {
  const main = readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8');
  const ready = main.match(/if \(msg.type === 'ready'\) \{([\s\S]*?)const view = new WebContentsView/)[1];
  const tab = { projectName: '中文目录' };
  const approvals = [];
  const state = {
    tabs: new Map([['A', tab], ['B', { view: { webContents: {
      isDestroyed: () => false, send: (_, payload) => approvals.push(payload),
    } } }]]),
    tabId: 'A', msg: { projectName: 'ws-1234567890abcdef' }, timeout: null, clearTimeout() {},
    pendingByTab: new Map([['A', { projectName: 'ws-1234567890abcdef', ask: new Map([['1', {}]]) }]]),
  };
  const broadcast = main.match(/function broadcastApproval\(\)[\s\S]*?\n}/)[0];
  runInNewContext('(() => {' + ready + '})();' + broadcast + ';broadcastApproval()', { ...state, _kindCount: () => 1 });
  assert.equal(tab.status, 'ready');
  assert.equal(tab.projectName, '中文目录');
  assert.equal(approvals[0].others[0].projectName, '中文目录');
});

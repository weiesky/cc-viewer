/**
 * Workspace-launch crosstalk fix (2026-12) — RUNTIME contract.
 *
 * The launch broadcast (`workspace_started` + load_start/load_chunk/load_end)
 * must never pour the launched workspace's history into a tab viewing ANOTHER
 * project / instance / attached session:
 *   1. Client identity guard: load frames carrying a mismatched `project` (or
 *      `instanceKey`) are dropped BEFORE they touch any vm state — shard cursor
 *      included — and identity-less frames (per-connection cold loads, old
 *      servers) are accepted unchanged.
 *   2. `_onWorkspaceStarted` only resets AFFECTED views (the bound view, and a
 *      project-level view of the LAUNCHED project); a foreign project/instance/
 *      sid view keeps its content and merely tracks the new bound domain. An
 *      affected BOUND view re-scopes cold on a fresh connection (its stamp died
 *      with the rebind).
 *
 * Runtime style follows channel-isolation.test.js: the REAL AppBase is bundled
 * with esbuild (`@ccv/core` real) and mounted under the minimal DOM shim.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = join(HERE, '..');
const APPBASE = join(WEB_ROOT, 'src', 'AppBase.jsx');
const BUNDLE_DIR = join(WEB_ROOT, 'node_modules', '.cache', 'ccv-launch-crosstalk');
const BUNDLE = join(BUNDLE_DIR, 'appbase.bundle.mjs');

function installDomShim() {
  class NodeBase {}
  for (const n of ['HTMLElement', 'HTMLIFrameElement', 'HTMLInputElement', 'HTMLTextAreaElement',
    'HTMLSelectElement', 'HTMLButtonElement', 'HTMLDivElement', 'HTMLSpanElement', 'HTMLAnchorElement',
    'HTMLBodyElement', 'HTMLHtmlElement', 'HTMLCanvasElement', 'HTMLImageElement', 'SVGElement', 'Element',
    'DocumentFragment', 'Text', 'Comment', 'CharacterData', 'Document', 'Window', 'Event']) {
    globalThis[n] = class extends NodeBase {};
  }
  const el = (tag = 'div') => {
    const node = Object.assign(Object.create(globalThis.HTMLElement.prototype), {
      nodeType: 1, nodeName: tag.toUpperCase(), tagName: tag.toUpperCase(), localName: tag,
      namespaceURI: 'http://www.w3.org/1999/xhtml', parentNode: null,
      style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      childNodes: [], children: [], firstChild: null, lastChild: null, textContent: '', innerHTML: '', innerText: '', value: '',
      setAttribute() {}, getAttribute: () => null, removeAttribute() {}, hasAttribute: () => false,
      appendChild(c) { return c; }, removeChild(c) { return c; }, insertBefore(c) { return c; }, replaceChild(c) { return c; },
      addEventListener() {}, removeEventListener() {}, remove() {}, focus() {}, blur() {}, click() {}, dispatchEvent() { return true; },
      querySelector: () => null, querySelectorAll: () => [], closest: () => null, contains: () => false,
      getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }),
      getRootNode() { return this; }, cloneNode() { return el(tag); },
    });
    Object.defineProperty(node, 'ownerDocument', { get: () => globalThis.document, configurable: true });
    return node;
  };
  const doc = {
    nodeType: 9, createElement: (t) => el(t), createElementNS: (ns, t) => el(t), createTextNode: () => el('#text'),
    createDocumentFragment: () => el('#fragment'), createComment: () => el('#comment'),
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    addEventListener() {}, removeEventListener() {}, body: el('body'), head: el('head'),
    documentElement: el('html'), activeElement: null,
  };
  globalThis.document = doc;
  globalThis.window = globalThis;
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node' }, configurable: true });
  globalThis.location = { search: '', pathname: '/', href: 'http://localhost/', hash: '' };
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  globalThis.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
}

function walkSource(dir) {
  const out = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkSource(abs));
    else if (/\.(jsx|js)$/.test(ent.name)) out.push(abs);
  }
  return out;
}

function collectStubExportNames(srcDir) {
  const names = new Set();
  for (const file of walkSource(srcDir)) {
    const src = readFileSync(file, 'utf8');
    const add = (inner, spec) => {
      if (spec.startsWith('.') || spec === 'react' || spec.startsWith('react-dom') || spec.startsWith('react/') || spec.startsWith('@ccv/core')) return;
      for (const raw of inner.split(',').map((x) => x.trim()).filter(Boolean)) {
        const mm = raw.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
        if (mm) { names.add(mm[1]); if (mm[2]) names.add(mm[2]); }
      }
    };
    for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/gs)) add(m[1], m[2]);
    for (const m of src.matchAll(/export\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/gs)) add(m[1], m[2]);
  }
  return [...names].filter((n) => /^[A-Za-z_$][\w$]*$/.test(n) && n !== 'default');
}

/** Bundle the real AppBase; `@ccv/core` is bundled for REAL so the ingest
 *  pipeline (reconstruct/slim/session merge) behaves like production. */
async function buildAppBaseBundle() {
  const appReq = createRequire(join(WEB_ROOT, 'package.json'));
  const esbuildPath = createRequire(appReq.resolve('vite')).resolve('esbuild');
  const esbuild = await import(pathToFileURL(esbuildPath).href);

  const names = collectStubExportNames(join(WEB_ROOT, 'src'));
  const STUB = [
    'const h = () => null;',
    'const S = new Proxy(function(){}, { apply:()=>S, construct:()=>({}), get:()=>S });',
    'export default S;',
    ...names.map((n) => `export const ${n} = S;`),
  ].join('\n');

  const stubPlugin = {
    name: 'ccv-stub-ui',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        const p = args.path;
        if (/\.(css|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|mp3|wav|ogg)$/.test(p.split('?')[0])) {
          return { path: p, namespace: 'asset' };
        }
        if (p.startsWith('.') || p.startsWith('/') || p.startsWith('node:')) return null;
        if (p === '@ccv/core' || p.startsWith('@ccv/core/')) return null; // REAL core
        if (p === 'react' || p === 'react-dom' || p === 'react-dom/client' || p.startsWith('react/')) return null;
        return { path: p, namespace: 'stub' };
      });
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: STUB, loader: 'js' }));
      build.onLoad({ filter: /.*/, namespace: 'asset' }, (args) => ({
        contents: /\.css$/.test(args.path) ? 'export default new Proxy({}, { get: () => "" });' : 'export default "";',
        loader: 'js',
      }));
    },
  };

  const result = await esbuild.build({
    entryPoints: [APPBASE], bundle: true, format: 'esm', platform: 'browser', write: false,
    jsx: 'automatic', loader: { '.jsx': 'jsx', '.js': 'jsx' },
    plugins: [stubPlugin], logLevel: 'silent',
  });
  mkdirSync(BUNDLE_DIR, { recursive: true });
  writeFileSync(BUNDLE, result.outputFiles[0].contents);
}

let React;
let ReactDOMClient;
let AppBase;

let esList = [];   // every EventSource constructed, in order

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Dispatch one named frame to a recorded EventSource. */
const fire = (es, name, data) => (es.listeners[name] || []).forEach((f) => f({ data: typeof data === 'string' ? data : JSON.stringify(data) }));

const entry = (ts, text) => JSON.stringify({ timestamp: ts, url: '/v1/messages', mainAgent: true, body: { messages: [{ role: 'user', content: text }] } });

describe('workspace-launch crosstalk: foreign loads and starts never touch the view', () => {
  before(async () => {
    installDomShim();
    globalThis.EventSource = class {
      constructor(url) {
        this.url = url;
        this.listeners = {};
        this.readyState = 1;
        this.close = () => { this.readyState = 2; };
        esList.push(this);
      }
      addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
      // Test hook: drive the manager's onopen (records vm.stampProject on the
      // bound channel, clears reconnect counters). The real EventSource fires
      // this on connect; the stub never does unless a test asks.
      simulateOpen() { if (this.onopen) this.onopen(); }
    };
    // WS-mux probe failure → the transport falls back to a native EventSource.
    globalThis.WebSocket = class { constructor() { throw new Error('ws disabled in test'); } };

    await buildAppBaseBundle();
    React = (await import('react')).default;
    ReactDOMClient = await import('react-dom/client');
    AppBase = (await import(pathToFileURL(BUNDLE).href)).default;
  });

  // R2 compliance (test/real-request-guard.test.js): permanent synthetic fetch +
  // forced exit (same sanctioned pattern as channel-isolation.test.js).
  after(() => { setTimeout(() => process.exit(0), 30).unref(); });

  async function mount() {
    const ref = React.createRef();
    class Probe extends AppBase {
      constructor(props) {
        super(props);
        this._maintainPinState = () => {};
        this._hydratePin = () => {};
        this._snapshotCurrentView = () => {};
      }
      render() { return React.createElement('div', null, 'probe'); }
    }
    const root = ReactDOMClient.createRoot(globalThis.document.createElement('div'));
    root.render(React.createElement(Probe, { ref }));
    await sleep(150); // let componentDidMount's idle-scheduled boot activate run
    assert.ok(ref.current, 'AppBase instance mounted');
    return ref.current;
  }

  /** Mount + boot the bound channel to a committed baseline, then enter (cold)
   *  project projP and commit it. Returns the handles; `mine()` lists the
   *  EventSources this mount opened. */
  async function mountTwoScopes() {
    const from = esList.length;
    const inst = await mount();
    const mine = () => esList.slice(from);
    const boundES = mine()[0];
    fire(boundES, 'load_start', { total: 1, incremental: false });
    fire(boundES, 'load_chunk', `[${entry('2026-12-08T00:00:01Z', 'bound hi')}]`);
    fire(boundES, 'load_end', {});
    await sleep(250);
    inst.handleActivateChip({ project: 'projP' });
    await sleep(30);
    const projES = mine()[1];
    fire(projES, 'load_start', { total: 1, incremental: false });
    fire(projES, 'load_chunk', `[${entry('2026-12-08T00:01:00Z', 'P hi')}]`);
    fire(projES, 'load_end', {});
    await sleep(250);
    const boundCh = inst._channels.get('bound');
    const projCh = inst._channels.get('project:projP');
    assert.equal(boundCh.vm.committed && projCh.vm.committed, true, 'both channels committed');
    return { inst, mine, boundES, projES, boundCh, projCh };
  }

  it('keeps the original name on mobile resume and follows the visible tab on a foreign launch', async () => {
    const { projectKeyForCwd } = await import('@ccv/core/project-key');
    const inst = await mount();
    const cwd = '/work/项目甲';
    const project = projectKeyForCwd(cwd);
    inst.handleActivateChip({ project, cwd, instanceKey: 'ccv-a' });
    await sleep(80);
    assert.equal(document.title, '项目甲');
    fire(esList.at(-1), 'workspace_started', { projectName: projectKeyForCwd('/work/项目乙'), path: '/work/项目乙' });
    await sleep(80);
    assert.equal(document.title, '项目甲');
    assert.equal(inst.state.projectDisplayName, '项目乙');
    inst._applyViewAttach('session-1', { project, instance: 'ccv-a' });
    await sleep(80);
    assert.equal(inst.state.viewedCwd, cwd);
    assert.equal(inst.state.viewedDisplayName, '项目甲');
    inst.handleDetachView();
    await sleep(80);
    assert.equal(document.title, '项目乙');
  });

  it('a foreign workspace_started neither blanks the rendered project view nor opens a new socket', async () => {
    const { inst, mine, projES, projCh } = await mountTwoScopes();
    const reqBefore = inst.state.requests;
    const esBefore = mine().length;

    // Another tab launched projQ: the broadcast reaches this tab's projP socket.
    fire(projES, 'workspace_started', { projectName: 'projQ', path: '/tmp/projQ' });
    await sleep(80);

    assert.equal(inst.state.requests, reqBefore, 'rendered content untouched (identity)');
    assert.equal(inst.state.viewedProject, 'projP', 'still viewing projP');
    assert.equal(inst._channels.getRendered(), projCh, 'the projP channel is still rendered');
    assert.equal(projCh.vm.committed, true, 'the rendered channel stays committed (warm)');
    assert.equal(inst.state.projectName, 'projQ', 'the new bound domain is tracked');
    assert.equal(mine().length, esBefore, 'no new EventSource opened for an unaffected view');
  });

  it('drops launch load frames tagged with a foreign project — vm and shard cursor untouched', async () => {
    const { inst, projES, projCh } = await mountTwoScopes();
    const reqBefore = inst.state.requests;
    const shardsBefore = projCh.vm.shards;

    fire(projES, 'load_start', { total: 1, incremental: false, project: 'projQ', shard: { hasMore: true, oldestSeq: 5, partIndex: 1 } });
    fire(projES, 'load_chunk', `[${entry('2026-12-08T00:02:00Z', 'Q foreign')}]`);
    fire(projES, 'load_end', { project: 'projQ' });
    await sleep(120);

    assert.equal(inst.state.requests, reqBefore, 'rendered requests untouched');
    assert.ok(!inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:02:00Z'), 'no foreign entry ingested');
    assert.equal(projCh.vm.shards, shardsBefore, 'the shard cursor was not poisoned by the foreign load_start');
    assert.equal(projCh.vm.committed, true, 'the baseline stays committed');
    assert.deepEqual(projCh.vm.chunkedEntries, [], 'no chunks buffered');
    assert.equal(projCh.vm.loadForeign, false, 'the latch is released after load_end');
  });

  it('drops a foreign load on a TAP channel too (identity check precedes the rendered check)', async () => {
    const { inst, projES, boundCh } = await mountTwoScopes();
    // Back to bound: projP becomes the background tap.
    inst.handleDetachView();
    await sleep(60);
    assert.equal(inst._channels.getRendered(), boundCh);
    const projCh = inst._channels.get('project:projP');
    const shardsBefore = projCh.vm.shards;
    const committedBefore = projCh.vm.committed;

    fire(projES, 'load_start', { total: 1, incremental: false, project: 'projQ', shard: { hasMore: true, oldestSeq: 5, partIndex: 1 } });
    fire(projES, 'load_chunk', `[${entry('2026-12-08T00:03:00Z', 'Q foreign')}]`);
    fire(projES, 'load_end', { project: 'projQ' });
    await sleep(60);

    assert.equal(projCh.vm.shards, shardsBefore, 'tap shard cursor untouched');
    assert.equal(projCh.vm.committed, committedBefore, 'tap stays warm');
    assert.deepEqual(projCh.vm.chunkedEntries, [], 'tap buffered nothing');
  });

  it('an affected BOUND view resets and re-scopes cold; identity-less load frames still land (old-server compat)', async () => {
    const from = esList.length;
    const inst = await mount();
    const mine = () => esList.slice(from);
    const boundES = mine()[0];
    fire(boundES, 'load_start', { total: 1, incremental: false });
    fire(boundES, 'load_chunk', `[${entry('2026-12-08T00:04:00Z', 'bound hi')}]`);
    fire(boundES, 'load_end', {});
    await sleep(250);
    assert.equal(inst.state.requests.length, 1, 'bound baseline committed');

    // Another tab launched projQ: the bound view's connection stamp (the old
    // bound name) died with the rebind, so it must re-scope cold.
    fire(boundES, 'workspace_started', { projectName: 'projQ', path: '/tmp/projQ' });
    await sleep(80);

    assert.equal(inst.state.projectName, 'projQ');
    const esAfter = mine();
    assert.equal(esAfter.length, 2, 'a fresh EventSource was opened for the bound scope');
    const newBoundES = esAfter[1];
    assert.ok(!newBoundES.url.includes('project='), `bound scope connects without ?project= (got ${newBoundES.url})`);
    assert.equal(boundES.readyState, 2, 'the stale-stamped socket was closed');

    // The per-connection cold load on the fresh socket carries NO identity
    // (legacy /events frames) and must be accepted unchanged.
    fire(newBoundES, 'load_start', { total: 1, incremental: false });
    fire(newBoundES, 'load_chunk', `[${entry('2026-12-08T00:05:00Z', 'Q hi')}]`);
    fire(newBoundES, 'load_end', {});
    await sleep(250);
    assert.equal(inst.state.requests.length, 1);
    assert.ok(inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:05:00Z'), 'the new project baseline landed');
  });

  it('a SAME-name relaunch keeps the connection and lets the tagged reload refill it', async () => {
    const from = esList.length;
    const inst = await mount();
    const mine = () => esList.slice(from);
    const boundES = mine()[0];
    // Drive the bound domain to projA (the name-change path re-scopes cold).
    fire(boundES, 'workspace_started', { projectName: 'projA', path: '/tmp/projA' });
    await sleep(80);
    assert.equal(inst.state.projectName, 'projA');
    assert.equal(mine().length, 2, 'the name change re-scoped the bound view onto a fresh socket');
    const projAES = mine()[1];
    assert.equal(boundES.readyState, 2, 'the old (empty-domain) socket was closed');
    fire(projAES, 'load_start', { total: 1, incremental: false });
    fire(projAES, 'load_chunk', `[${entry('2026-12-08T00:06:00Z', 'A first')}]`);
    fire(projAES, 'load_end', {});
    await sleep(250);
    assert.ok(inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:06:00Z'));

    // Same-name relaunch: no reconnect storm — the tagged reload refills on the
    // LIVE socket (its stamp still matches the bound project).
    fire(projAES, 'workspace_started', { projectName: 'projA', path: '/tmp/projA' });
    await sleep(80);
    assert.equal(mine().length, 2, 'same-name relaunch opens no new EventSource');
    assert.equal(projAES.readyState, 1, 'the live socket is kept');
    assert.equal(inst.state.requests.length, 0, 'content reset pending the reload');
    fire(projAES, 'load_start', { total: 1, incremental: false, project: 'projA' });
    fire(projAES, 'load_chunk', `[${entry('2026-12-08T00:07:00Z', 'A second')}]`);
    fire(projAES, 'load_end', { project: 'projA' });
    await sleep(250);
    assert.ok(inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:07:00Z'), 'the tagged reload committed');
    assert.ok(!inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:06:00Z'), 'baseline replaced, not merged');
  });

  it('an instance view drops another instance\'s tagged load but accepts its own', async () => {
    const from = esList.length;
    const inst = await mount();
    const mine = () => esList.slice(from);
    const boundES = mine()[0];
    fire(boundES, 'load_start', { total: 1, incremental: false });
    fire(boundES, 'load_chunk', `[${entry('2026-12-08T00:08:00Z', 'bound hi')}]`);
    fire(boundES, 'load_end', {});
    await sleep(250);
    inst.handleActivateChip({ project: 'projP', instanceKey: 'ccv-aaaa1111' });
    await sleep(30);
    const instES = mine()[1];
    fire(instES, 'load_start', { total: 1, incremental: false });
    fire(instES, 'load_chunk', `[${entry('2026-12-08T00:09:00Z', 'A instance hi')}]`);
    fire(instES, 'load_end', {});
    await sleep(250);
    const instCh = inst._channels.get('project:projP\x00ccv-aaaa1111');
    assert.ok(instCh, 'the instance channel exists under its scope key');
    assert.equal(inst._channels.getRendered(), instCh, 'instance channel rendered');
    assert.ok(inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:09:00Z'), 'own baseline committed');

    // Sibling instance B's tagged load must be dropped.
    fire(instES, 'load_start', { total: 1, incremental: false, project: 'projP', instanceKey: 'ccv-bbbb2222' });
    fire(instES, 'load_chunk', `[${entry('2026-12-08T00:10:00Z', 'B foreign')}]`);
    fire(instES, 'load_end', { project: 'projP', instanceKey: 'ccv-bbbb2222' });
    await sleep(80);
    assert.ok(!inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:10:00Z'), 'sibling instance content dropped');
    assert.equal(inst.state.requests.length, 1, 'own baseline intact');

    // The instance's OWN tagged load is accepted (defense allows the match).
    fire(instES, 'load_start', { total: 1, incremental: false, project: 'projP', instanceKey: 'ccv-aaaa1111' });
    fire(instES, 'load_chunk', `[${entry('2026-12-08T00:11:00Z', 'A refreshed')}]`);
    fire(instES, 'load_end', { project: 'projP', instanceKey: 'ccv-aaaa1111' });
    await sleep(250);
    assert.ok(inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:11:00Z'), 'own instance reload accepted');
  });

  it('a sibling workspace_started leaves the rendered view untouched', async () => {
    const { inst, projES, projCh } = await mountTwoScopes();
    const reqBefore = inst.state.requests;
    // Another tab appended a sibling instance of projP (SDK +1 / PTY New Session).
    fire(projES, 'workspace_started', { projectName: 'projP', path: '/tmp/projP', sibling: true, instanceKey: 'ccv-new9' });
    await sleep(80);
    assert.equal(inst.state.requests, reqBefore, 'content untouched');
    assert.equal(inst._channels.getRendered(), projCh, 'still rendering projP');
    assert.equal(projCh.vm.committed, true);
  });

  it('an attached-session (sid) view drops identity-tagged loads and is never reset by a launch', async () => {
    const { inst, projES } = await mountTwoScopes();
    // Attach the rendered projP view to a specific history session.
    inst.setState({ attachedSid: 'sess-attached-1' });
    inst._channels.getRendered().scope.sid = 'sess-attached-1'; // white-box: exercises the sid branch without the full attach flow
    await sleep(30);
    const reqBefore = inst.state.requests;

    fire(projES, 'workspace_started', { projectName: 'projP', path: '/tmp/projP' });
    await sleep(80);
    assert.equal(inst.state.requests, reqBefore, 'a same-project launch must not blank the attached transcript');

    fire(projES, 'load_start', { total: 1, incremental: false, project: 'projP' });
    fire(projES, 'load_chunk', `[${entry('2026-12-08T00:12:00Z', 'P latest')}]`);
    fire(projES, 'load_end', { project: 'projP' });
    await sleep(120);
    assert.equal(inst.state.requests, reqBefore, 'the project-level reload must not replace the attached session');
    assert.ok(!inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:12:00Z'));
  });

  it('a load_end with legacy `{}` data is accepted; a foreign load then a legit one recovers', async () => {
    const { inst, projES } = await mountTwoScopes();
    // Foreign cycle first (dropped + latched), then an identity-less legit one.
    fire(projES, 'load_start', { total: 1, incremental: false, project: 'projQ' });
    fire(projES, 'load_chunk', `[${entry('2026-12-08T00:13:00Z', 'Q foreign')}]`);
    fire(projES, 'load_end', { project: 'projQ' });
    await sleep(60);
    fire(projES, 'load_start', { total: 1, incremental: false });
    fire(projES, 'load_chunk', `[${entry('2026-12-08T00:14:00Z', 'P legit')}]`);
    fire(projES, 'load_end', '{}');
    await sleep(250);
    assert.ok(!inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:13:00Z'), 'foreign content never landed');
    assert.ok(inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:14:00Z'), 'the latch cleared and the legit load committed');
  });

  it('P1 launcher race: a bound view re-scopes cold even when the POST response updates projectName BEFORE the frame', async () => {
    const from = esList.length;
    const inst = await mount();
    const mine = () => esList.slice(from);
    const bootES = mine()[0];
    // Establish a projA-bound view: the '' → projA frame re-scopes the bound
    // channel onto a fresh socket (same path as the green old-server-compat
    // test), then connect + commit so the live connection is stamped projA.
    fire(bootES, 'workspace_started', { projectName: 'projA', path: '/tmp/projA' });
    await sleep(80);
    const projAES = mine()[1];
    assert.ok(projAES, 'the projA frame re-scoped the bound view onto a fresh socket');
    projAES.simulateOpen(); // connect: records vm.stampProject = 'projA' on the bound channel
    fire(projAES, 'load_start', { total: 1, incremental: false });
    fire(projAES, 'load_chunk', `[${entry('2026-12-08T00:15:00Z', 'A hi')}]`);
    fire(projAES, 'load_end', {});
    await sleep(250);
    assert.equal(inst.state.projectName, 'projA');
    assert.equal(inst.state.requests.length, 1, 'projA baseline committed');

    // The user launches projB. RESPONSE-FIRST ordering: the POST response sets
    // projectName=B before the workspace_started frame lands (the fetch stub
    // can't drive handleWorkspaceLaunch's full async path, so set the response
    // state directly). The live bound socket is still stamped projA (its server
    // stamp is frozen at connect), so the scope-filtered reload will never
    // reach it — the view must re-scope cold, not strand blank on the dead feed.
    inst.setState({ projectName: 'projB', workspaceMode: false, cliMode: true, viewedProject: null, viewedInstance: null, attachedSid: null });
    await sleep(30);
    assert.equal(inst.state.projectName, 'projB', 'the POST response already updated the bound domain');
    fire(projAES, 'workspace_started', { projectName: 'projB', path: '/tmp/projB' });
    await sleep(80);

    const esAfter = mine();
    assert.equal(esAfter.length, 3, 'a fresh bound EventSource was opened despite the response-first projectName update');
    const newBoundES = esAfter[2];
    assert.ok(!newBoundES.url.includes('project='), `re-scoped onto the bound scope (got ${newBoundES.url})`);
    fire(newBoundES, 'load_start', { total: 1, incremental: false });
    fire(newBoundES, 'load_chunk', `[${entry('2026-12-08T00:16:00Z', 'B hi')}]`);
    fire(newBoundES, 'load_end', {});
    await sleep(250);
    assert.ok(inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:16:00Z'), 'projB content landed on the re-scoped view');
  });

  it('P1 rendered-view shield: an unaffected launch must not close the rendered explicit view of the old bound project', async () => {
    const from = esList.length;
    const inst = await mount();
    const mine = () => esList.slice(from);
    const bootES = mine()[0];
    inst._recentLaunchPin = null; // clear any stale one-shot pin leaked across tests
    // Establish a projA-bound view and commit it (the '' → projA frame re-scopes
    // the bound channel onto a fresh projA-stamped socket).
    fire(bootES, 'workspace_started', { projectName: 'projA', path: '/tmp/projA' });
    await sleep(80);
    const projAES = mine()[1];
    assert.ok(projAES, 'the projA frame re-scoped the bound view onto a fresh socket');
    projAES.simulateOpen(); // connect: records vm.stampProject = 'projA' on the bound channel
    fire(projAES, 'load_start', { total: 1, incremental: false });
    fire(projAES, 'load_chunk', `[${entry('2026-12-08T00:17:00Z', 'A hi')}]`);
    fire(projAES, 'load_end', {});
    await sleep(250);
    assert.equal(inst.state.projectName, 'projA');

    // Pin a "+1"/New Session instance view of the SAME (old bound) project.
    inst.handleActivateChip({ project: 'projA', instanceKey: 'ccv-twin0001' });
    await sleep(30);
    const twinES = mine()[2];
    fire(twinES, 'load_start', { total: 1, incremental: false });
    fire(twinES, 'load_chunk', `[${entry('2026-12-08T00:18:00Z', 'A twin hi')}]`);
    fire(twinES, 'load_end', {});
    await sleep(250);
    const twinCh = inst._channels.get('project:projA\x00ccv-twin0001');
    assert.ok(twinCh, 'instance channel exists');
    assert.equal(inst._channels.getRendered(), twinCh, 'the instance view is rendered');
    assert.ok(inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:18:00Z'), 'instance baseline committed');

    // Another tab launches a DIFFERENT workspace projQ. This tab's rendered
    // view is unaffected (an instance view) — it must keep its channel, its
    // socket, and its content; only the dead bound-domain taps are torn down.
    fire(twinES, 'workspace_started', { projectName: 'projQ', path: '/tmp/projQ' });
    await sleep(80);

    assert.equal(inst.state.projectName, 'projQ', 'the new bound domain is tracked');
    assert.equal(inst._channels.getRendered(), twinCh, 'the rendered instance channel is NOT closed');
    assert.equal(twinES.readyState, 1, 'its socket stays live (no silent freeze)');
    assert.ok(inst.state.requests.some((e) => e.timestamp === '2026-12-08T00:18:00Z'), 'its content is intact');
    assert.equal(inst.state.viewedInstance, 'ccv-twin0001', 'the instance pin is preserved');
  });
});

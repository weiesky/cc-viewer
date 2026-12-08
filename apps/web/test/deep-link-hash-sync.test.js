/**
 * Deep-link hash: synchronous pre-writes + decoupling from the pin — RUNTIME contract.
 *
 * The feature under test (AppBase.jsx):
 *   - `_syncDeepLinkForView` is the single hash-writing entry point (local-log exempt,
 *     sid > activity-latest > uuid > tmp > empty, tmp aliases bound to their stableId).
 *   - Four synchronous pre-write points land the anchor the moment the view is
 *     determined: warm activate, warm-stale activate, cold activate with a view-cache
 *     hit, and the cold-ingest commit (ownership-guarded).
 *   - `_maintainDeepLinkHash` is the post-commit fallback in componentDidUpdate (AFTER
 *     pin maintenance) and only reads the RENDERED view's target — it never depends on
 *     pin advance. The old `_syncDeepLinkHash` call inside `_maintainPinState` is gone.
 *
 * Why a runtime test: same house pattern as warm-switch-instant.test.js — the REAL
 * AppBase is bundled with esbuild (`@ccv/core` resolved FOR REAL so the ingest pipeline
 * runs) and mounted under a real React root against a minimal DOM shim. A recording
 * EventSource lets the test drive load_start / load_chunk / load_end / data: frames.
 *
 * Shim notes (load-bearing — a missing piece makes assertions vacuously pass):
 *   - `history.replaceState` MUST synchronously mutate `location.hash` (deepLink.test.js
 *     mkWin pattern). Without it writeDeepLinkToken's idempotent short-circuit and
 *     clearDeepLinkToken's no-hash early return never behave like the browser.
 *   - localStorage is a real Map store: the tmp-→sessionId map must survive between
 *     calls and be inspectable.
 *   - `_snapshotCurrentView` is deliberately NOT stubbed (unlike warm-switch) — the
 *     cold cache-hit case needs `_viewCache.restore` to return a snapshot with lastTs.
 *   - Session/entry fixtures carry `_seqEpoch: 'v2:<uuid>'` (getSeqEpochUuid parseable);
 *     without it resolveDeepLinkViewTarget degrades every session to the tmp branch.
 *   - fetch is routed by URL because boot hits /api/project-name, /api/cli-mode,
 *     /api/resolve-session, /api/session-pin, pty attach POSTs, etc.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { lookupTmpDeepLink, DEEP_LINK_TMP_MAP_KEY } from '../src/utils/deepLink.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = join(HERE, '..');
const APPBASE = join(WEB_ROOT, 'src', 'AppBase.jsx');
const APPBASE_SRC = readFileSync(APPBASE, 'utf8');
const BUNDLE_DIR = join(WEB_ROOT, 'node_modules', '.cache', 'ccv-deep-link-hash-sync');
const BUNDLE = join(BUNDLE_DIR, 'appbase.bundle.mjs');

const BOUND_PROJECT = 'boundProj';

// Every fixture uuid is well-formed (8-4-4-4-12 hex) so getSeqEpochUuid/sid parsing
// takes the real branches.
const SID_BOUND = 'a1b2c3d4-1111-4aaa-8bbb-000000000001';
const SID_P = 'a1b2c3d4-2222-4aaa-8bbb-000000000002';
const SID_Q = 'a1b2c3d4-3333-4aaa-8bbb-000000000003';
const SID_X = 'a1b2c3d4-4444-4aaa-8bbb-000000000004';
const SID_LIVE = 'a1b2c3d4-5555-4aaa-8bbb-000000000005';
const SID_TMP_UUID = 'a1b2c3d4-6666-4aaa-8bbb-000000000006';
const SID_A = 'a1b2c3d4-7777-4aaa-8bbb-000000000007';
const SID_B = 'a1b2c3d4-8888-4aaa-8bbb-000000000008';
const SID_ATTACH = 'a1b2c3d4-9999-4aaa-8bbb-000000000009';
const SID_OTHER = 'a1b2c3d4-aaaa-4aaa-8bbb-00000000000a';
const SID_LINK = 'a1b2c3d4-bbbb-4aaa-8bbb-00000000000b';
const SID_LL = 'a1b2c3d4-cccc-4aaa-8bbb-00000000000c';

const stripHash = (hash) => String(hash || '').replace(/^#\/?/, '');

/** Optional /api/resolve-session reply for the boot deep-link test (null = not found). */
let bootResolveReply = null;

function jsonResponse(data, ok = true) {
  return Promise.resolve({ ok, json: () => Promise.resolve(data) });
}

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

  // Real Map-backed localStorage: the deep-link tmp map must persist across calls
  // and be inspectable (a no-op stub would make lookupTmpDeepLink assertions vacuous).
  const storageMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear(),
  };

  // history.replaceState MUST mirror into location.hash (deepLink.test.js mkWin):
  // writeDeepLinkToken short-circuits when the hash already matches, and
  // clearDeepLinkToken returns early when there is no hash — both need a real hash.
  globalThis.location = { search: '', pathname: '/', href: 'http://localhost/', hash: '' };
  globalThis.history = {
    replaceState(_state, _title, url) {
      const u = String(url);
      const at = u.indexOf('#');
      globalThis.location.hash = at === -1 ? '' : u.slice(at);
    },
  };

  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node' }, configurable: true });
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;

  // Permanent synthetic fetch, routed by URL (boot hits several /api endpoints; the
  // deep-link boot hits /api/resolve-session). R2 compliance via the forced exit below.
  globalThis.fetch = (url) => {
    const u = String(url);
    if (u.includes('/api/resolve-session')) return jsonResponse(bootResolveReply || { ok: false, reason: 'not-found' });
    if (u.includes('/api/project-name')) return jsonResponse({ projectName: BOUND_PROJECT });
    if (u.includes('/api/cli-mode')) return jsonResponse({});
    if (u.includes('/api/session-pin')) return jsonResponse({ pinnedSessionId: null });
    if (u.includes('/api/live-processes')) return jsonResponse({ processes: [], currentProject: BOUND_PROJECT, currentInstanceKey: null });
    if (u.includes('/api/retry-config')) return jsonResponse({});
    return jsonResponse({});
  };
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

/** Bundle the real AppBase; `@ccv/core` is bundled for REAL so the ingest pipeline
 *  (reconstruct/slim/session merge) behaves like production. */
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

const esList = []; // every EventSource constructed, in order
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Dispatch one named frame to a recorded EventSource. */
const fire = (es, name, data) => (es.listeners[name] || []).forEach((f) => f({ data: typeof data === 'string' ? data : JSON.stringify(data) }));

/** Dispatch one `data:` (live entry) frame — the manager wires it via onmessage. */
const fireData = (es, data) => es.onmessage && es.onmessage({ data: typeof data === 'string' ? data : JSON.stringify(data) });

const entry = (ts, text, epoch) => JSON.stringify({
  timestamp: ts,
  url: '/v1/messages',
  mainAgent: true,
  ...(epoch ? { _seqEpoch: epoch } : {}),
  body: { messages: [{ role: 'user', content: text }] },
});

/** Minimal session slice shape used by direct _syncDeepLinkForView calls. */
const sessionFixture = (firstTs, activityTs, epoch) => ({
  messages: [{ _timestamp: firstTs, role: 'user', content: 'x' }],
  entryTimestamp: activityTs,
  ...(epoch ? { _seqEpoch: epoch } : {}),
});

describe('deep-link hash sync (runtime): synchronous pre-writes, decoupled from the pin', () => {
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
    };
    // WS-mux capability probe: throwing in the constructor makes the transport fall
    // back synchronously to a native EventSource on the same url (pure-SSE tests).
    globalThis.WebSocket = class { constructor() { throw new Error('ws disabled in test'); } };

    await buildAppBaseBundle();
    React = (await import('react')).default;
    ReactDOMClient = await import('react-dom/client');
    AppBase = (await import(pathToFileURL(BUNDLE).href)).default;
  });

  // R2 compliance (test/real-request-guard.test.js): permanent synthetic fetch +
  // forced exit, the sanctioned pattern (same as warm-switch-instant.test.js).
  after(() => { setTimeout(() => process.exit(0), 30).unref(); });

  /**
   * Mount a fresh isolated AppBase probe.
   * Per-test isolation: localStorage is cleared (the viewed-workspace record and the
   * tmp map must not leak between tests), and the hash is reset to `initialHash`.
   * Pin maintenance is stubbed so no hash write can be attributed to a pin advance;
   * `_snapshotCurrentView` is NOT stubbed (cold cache-hit coverage needs it intact).
   */
  async function mount({ initialHash = '', resolveReply = null } = {}) {
    bootResolveReply = resolveReply;
    globalThis.localStorage.clear();
    globalThis.location.hash = initialHash;
    const ref = React.createRef();
    class Probe extends AppBase {
      constructor(props) {
        super(props);
        this._maintainPinState = () => { this._maintainPinCalls = (this._maintainPinCalls || 0) + 1; };
        this._hydratePin = () => {};
      }
      render() { return React.createElement('div', null, 'probe'); }
    }
    const root = ReactDOMClient.createRoot(globalThis.document.createElement('div'));
    root.render(React.createElement(Probe, { ref }));
    await sleep(200); // idle-scheduled boot activate + project-name fetch
    assert.ok(ref.current, 'AppBase instance mounted');
    return ref.current;
  }

  /** Mount and return the instance plus only the EventSources IT opened. */
  async function mountIsolated(opts) {
    const from = esList.length;
    const inst = await mount(opts);
    return { inst, mine: () => esList.slice(from) };
  }

  /** Drive the boot (bound) channel to a committed 1-entry baseline. */
  async function commitBound(mine, { ts, text, epoch, uuid }) {
    const boundES = mine()[0];
    fire(boundES, 'load_start', { total: 1, incremental: false });
    fire(boundES, 'load_chunk', `[${entry(ts, text, epoch || `v2:${uuid}`)}]`);
    fire(boundES, 'load_end', {});
    await sleep(300); // chunked ingest pipeline commit
    return boundES;
  }

  it('1. boot cold load anchors inside _commitColdIngest, with pin maintenance stubbed', async () => {
    const { inst, mine } = await mountIsolated();
    assert.equal(inst.state.projectName, BOUND_PROJECT, 'boot project name fetched');
    assert.equal(mine().length, 1, 'boot opened exactly one (bound) channel');
    const boundES = mine()[0];
    assert.ok(!boundES.url.includes('project=') && !boundES.url.includes('sid='), `bound URL: ${boundES.url}`);
    assert.equal(globalThis.location.hash, '', 'no anchor before the cold load commits');

    // Probe the commit seam: the hash must be written by _syncDeepLinkForView
    // synchronously inside _commitColdIngest — before any componentDidUpdate flush.
    let hashAtCommit = null;
    const origCommit = inst._commitColdIngest;
    inst._commitColdIngest = function wrappedCommit(...args) {
      origCommit.apply(this, args);
      hashAtCommit = globalThis.location.hash;
    };

    fire(boundES, 'load_start', { total: 1, incremental: false });
    fire(boundES, 'load_chunk', `[${entry('2026-12-01T00:00:01.000Z', 'bound hi', `v2:${SID_BOUND}`)}]`);
    fire(boundES, 'load_end', {});
    await sleep(300);

    assert.equal(inst._channels.get('bound').vm.committed, true, 'bound channel committed');
    assert.ok(inst._maintainPinCalls > 0, 'componentDidUpdate ran pin maintenance (stubbed out)');
    assert.equal(inst.state.pinnedStableId, null, 'pin maintenance is stubbed — the pin never advanced');
    assert.equal(hashAtCommit, `#/${SID_BOUND}`, 'anchor written synchronously at the ingest commit');
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`, 'flushed state keeps the same anchor');
  });

  it('2. warm switch: detach and chip activate pre-write synchronously (no flush awaited)', async () => {
    const { inst, mine } = await mountIsolated();
    await commitBound(mine, { ts: '2026-12-01T00:10:01.000Z', text: 'bound hi', uuid: SID_BOUND });
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`);

    inst.handleActivateChip({ project: 'projP' });
    await sleep(30);
    const projES = mine().find((es) => es.url.includes('project=projP'));
    assert.ok(projES, 'cold parallel enter opened a project channel');
    fire(projES, 'load_start', { total: 1, incremental: false });
    fire(projES, 'load_chunk', `[${entry('2026-12-01T00:20:01.000Z', 'P hi', `v2:${SID_P}`)}]`);
    fire(projES, 'load_end', {});
    await sleep(300);
    assert.equal(globalThis.location.hash, `#/${SID_P}`);

    // Detach to the bound channel: warm repaint -> synchronous anchor write.
    inst.handleDetachView();
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`, 'warm detach pre-writes the bound anchor synchronously');
    // Sanity: React has NOT flushed the detach setState yet — the anchor above can
    // only come from the synchronous warm pre-write, not from componentDidUpdate.
    assert.equal(inst.state.viewedProject, 'projP', 'pre-flush: state still shows the departing view');
    await sleep(60); // flush the detach state so the chip click is not a same-project no-op

    inst.handleActivateChip({ project: 'projP' });
    assert.equal(globalThis.location.hash, `#/${SID_P}`, 'warm chip activate pre-writes the target anchor synchronously');
    assert.equal(inst.state.viewedProject, null, 'pre-flush: state still shows the detached view');
  });

  it('2b. regression: detach from an ATTACHED view to warm bound anchors bound, not the departing sid', async () => {
    // P1 regression: the warm/cold-cache pre-writes must read the target scope's sid, NOT
    // this.state.attachedSid — under React 18 batching the detach setState has not flushed, so
    // state.attachedSid still holds the departing attach uuid and would mis-anchor the URL.
    const { inst, mine } = await mountIsolated();
    await commitBound(mine, { ts: '2026-12-01T00:10:01.000Z', text: 'bound hi', uuid: SID_BOUND });
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`);

    // Attach a DIFFERENT historical session (viewOnly deep-link / resume): the bound channel
    // stays committed+warm; the view is anchored at SID_ATTACH.
    inst._applyViewAttach(SID_ATTACH, null, { viewOnly: true });
    await sleep(60);
    assert.equal(globalThis.location.hash, `#/${SID_ATTACH}`, 'attach view anchors at the attached sid');
    assert.equal(inst.state.attachedSid, SID_ATTACH);

    // Detach back to the bound channel: the warm pre-write fires in the SAME synchronous stack
    // as the detach setState (attachedSid:null), which has NOT flushed yet. The anchor must be
    // the bound session — never the departing attach uuid.
    inst.handleDetachView();
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`,
      'warm detach from an attach view anchors the bound session, not the departing attach sid');
    await sleep(60);
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`, 'anchor stays on the bound session after flush');
  });

  it('3. warm-stale activate pre-writes from the committed slice', async () => {
    const { inst, mine } = await mountIsolated();
    await commitBound(mine, { ts: '2026-12-01T00:30:01.000Z', text: 'bound hi', uuid: SID_BOUND });

    inst.handleActivateChip({ project: 'projQ' });
    await sleep(30);
    const projES = mine().find((es) => es.url.includes('project=projQ'));
    assert.ok(projES, 'cold parallel enter opened a project channel');
    fire(projES, 'load_start', { total: 1, incremental: false });
    fire(projES, 'load_chunk', `[${entry('2026-12-01T00:40:01.000Z', 'Q hi', `v2:${SID_Q}`)}]`);
    fire(projES, 'load_end', {});
    await sleep(300);
    assert.equal(globalThis.location.hash, `#/${SID_Q}`);

    // Kill the socket: its committed slice is still whole, so the next activate is
    // warm-stale (instant paint + ?since resume) instead of a cold reload.
    projES.readyState = 2;
    inst.handleDetachView();
    await sleep(60);
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`);

    const before = mine().length;
    inst.handleActivateChip({ project: 'projQ' });
    assert.equal(globalThis.location.hash, `#/${SID_Q}`, 'warm-stale pre-write anchors synchronously');
    assert.equal(inst.state.viewedProject, null, 'pre-flush: state still shows the detached view');
    // Let the ?since reconnect backoff fire INSIDE this test so its late socket can
    // never pollute a later test's EventSource slice.
    await sleep(2300);
    assert.ok(mine().length > before, 'warm-stale opened a replacement connection');
  });

  it('4. cold activate with a view-cache hit anchors synchronously (no load_end yet)', async () => {
    const { inst } = await mountIsolated();
    const cacheTs = '2026-12-01T01:00:00.000Z';
    inst._viewCache.snapshot('projX', {
      requests: [{ timestamp: cacheTs, url: '/v1/messages', mainAgent: true }],
      mainAgentSessions: [sessionFixture(cacheTs, cacheTs, `v2:${SID_X}`)],
    });
    assert.ok(inst._viewCache.restore('projX'), 'view cache seeded with a resume cursor');

    inst.handleActivateChip({ project: 'projX' });
    assert.equal(globalThis.location.hash, `#/${SID_X}`, 'cache-hit pre-write anchors synchronously');
    assert.equal(inst.state.viewedProject, null, 'pre-flush: the chip click setState has not landed yet');
    await sleep(100);
    assert.equal(globalThis.location.hash, `#/${SID_X}`, 'anchor survives the flushed paint');
  });

  it('5. a committed empty view clears the anchor', async () => {
    const { inst, mine } = await mountIsolated();
    await commitBound(mine, { ts: '2026-12-01T02:00:01.000Z', text: 'bound hi', uuid: SID_BOUND });
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`);

    inst.handleActivateChip({ project: 'projEmpty' });
    await sleep(30);
    const emptyES = mine().find((es) => es.url.includes('project=projEmpty'));
    assert.ok(emptyES, 'empty project channel opened');
    fire(emptyES, 'load_start', { total: 0, incremental: false, empty: true });
    await sleep(60);
    // The empty load_start clears the visible slice, but the anchor must survive until
    // the view actually COMMITS (the channel is still uncommitted at this point).
    assert.equal(inst._channels.get('project:projEmpty').vm.committed, false);
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`, 'uncommitted empty view keeps the prior anchor');

    let hashAtCommit = null;
    const origCommit = inst._commitColdIngest;
    inst._commitColdIngest = function wrappedCommit(...args) {
      origCommit.apply(this, args);
      hashAtCommit = globalThis.location.hash;
    };
    fire(emptyES, 'load_end', {});
    await sleep(300);

    assert.equal(inst._channels.get('project:projEmpty').vm.committed, true, 'empty view committed');
    assert.equal(hashAtCommit, '', 'the empty commit clears the anchor synchronously');
    assert.equal(globalThis.location.hash, '', 'empty committed view drops the anchor');
  });

  it('6. a live new-session boundary re-anchors after the flush', async () => {
    const { inst, mine } = await mountIsolated();
    const boundES = await commitBound(mine, { ts: '2026-12-01T03:00:01.000Z', text: 'bound hi', uuid: SID_BOUND });
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`);

    fireData(boundES, entry('2026-12-01T03:10:00.000Z', 'new session', `v2:${SID_LIVE}`));
    await sleep(150);
    assert.equal(inst.state.mainAgentSessions.length, 2, 'the epoch boundary appended a new session');
    assert.equal(inst.state.mainAgentSessions[1]._seqEpoch, `v2:${SID_LIVE}`);
    assert.equal(globalThis.location.hash, `#/${SID_LIVE}`, 'the anchor follows the newest session');
  });

  it('7. an incremental empty commit without a sessions field never clears the anchor', async () => {
    const { inst, mine } = await mountIsolated();
    const boundES = await commitBound(mine, { ts: '2026-12-01T04:00:01.000Z', text: 'bound hi', uuid: SID_BOUND });
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`);
    const ch = inst._channels.get('bound');

    // Real frame path: an incremental load with no delta short-circuits before the
    // pipeline and must leave the anchor alone.
    fire(boundES, 'load_start', { total: 0, incremental: true });
    fire(boundES, 'load_end', {});
    await sleep(120);
    assert.equal(ch.vm.committed, true);
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`, 'incremental empty load keeps the anchor');

    // Pipeline seam: an incremental EMPTY commit carries no mainAgentSessions field —
    // the Array.isArray guard in _commitColdIngest must treat it as unknown, not empty.
    await inst._runSseColdIngest([], { isIncremental: true, channel: ch });
    await sleep(120);
    assert.equal(globalThis.location.hash, `#/${SID_BOUND}`, 'sessions-less incremental commit keeps the anchor');
  });

  it('8. tmp alias binds per stableId and is never re-targeted at another session', async () => {
    const { inst } = await mountIsolated();
    const s1 = '2026-12-01T05:00:00.000Z';
    const s2 = '2026-12-01T06:00:00.000Z';

    // A session with no wire uuid mints a tmp alias anchored at its stableId.
    inst._syncDeepLinkForView({ sessions: [sessionFixture(s1, s1)] });
    const tmp1 = stripHash(globalThis.location.hash);
    assert.match(tmp1, /^tmp-[0-9a-f]{16}$/, 'uuid-less session anchors at a tmp alias');
    assert.equal(inst._tmpDeepLinkId, tmp1);
    assert.equal(inst._tmpDeepLinkStableId, s1);

    // Same stableId (same session, activity moved on) reuses the same alias.
    inst._syncDeepLinkForView({ sessions: [sessionFixture(s1, '2026-12-01T05:30:00.000Z')] });
    assert.equal(globalThis.location.hash, `#/${tmp1}`, 'same stableId reuses the tmp alias');

    // A different session carrying a wire uuid: the anchor becomes the uuid, and the
    // old tmp alias (minted for ANOTHER stableId) must NOT be resolved at it.
    inst._syncDeepLinkForView({ sessions: [sessionFixture(s2, s2, `v2:${SID_TMP_UUID}`)] });
    assert.equal(globalThis.location.hash, `#/${SID_TMP_UUID}`, 'wire uuid supersedes the tmp alias');
    assert.equal(inst._tmpDeepLinkId, null, 'tmp alias dropped after the uuid write');
    assert.equal(inst._tmpDeepLinkStableId, null);
    assert.equal(lookupTmpDeepLink(tmp1), null, 'the unrelated tmp was NOT bound to this uuid');
    const rawMap = JSON.parse(globalThis.localStorage.getItem(DEEP_LINK_TMP_MAP_KEY));
    assert.equal(rawMap[tmp1].sessionId, null, 'the tmp map record is still unresolved');
  });

  it('9. ownership guard: a superseded cold pipeline never anchors its view', async () => {
    const { inst, mine } = await mountIsolated();
    inst.handleActivateChip({ project: 'projA' });
    await sleep(30);
    const aES = mine().find((es) => es.url.includes('project=projA'));
    assert.ok(aES, 'projA channel opened');

    fire(aES, 'load_start', { total: 1, incremental: false });
    fire(aES, 'load_chunk', `[${entry('2026-12-01T07:00:01.000Z', 'A hi', `v2:${SID_A}`)}]`);
    fire(aES, 'load_end', {}); // starts the async ingest pipeline
    inst.handleActivateChip({ project: 'projB' }); // same tick — supersedes A

    await sleep(400); // > the 250ms-ish pipeline window: A must never commit
    assert.notEqual(globalThis.location.hash, `#/${SID_A}`, 'superseded pipeline never anchors A');
    assert.equal(globalThis.location.hash, '', 'nothing anchored while the switch is unresolved');
    assert.equal(inst._channels.get('project:projA').vm.committed, false, 'A never passed the commit gate');

    const bES = mine().find((es) => es.url.includes('project=projB'));
    assert.ok(bES, 'projB channel opened');
    fire(bES, 'load_start', { total: 1, incremental: false });
    fire(bES, 'load_chunk', `[${entry('2026-12-01T07:10:01.000Z', 'B hi', `v2:${SID_B}`)}]`);
    fire(bES, 'load_end', {});
    await sleep(300);
    assert.equal(globalThis.location.hash, `#/${SID_B}`, 'the surviving view anchors its own session');
  });

  it('10. an attach anchor survives a commit whose latest session is another uuid', async () => {
    const { inst, mine } = await mountIsolated();
    inst._applyViewAttach(SID_ATTACH, null, { viewOnly: true });
    assert.equal(globalThis.location.hash, `#/${SID_ATTACH}`, 'attach writes its own anchor synchronously');
    await sleep(30);
    const sidES = mine().find((es) => es.url.includes(`sid=${SID_ATTACH}`));
    assert.ok(sidES, 'attach opened the sid-scoped channel');

    // Two sessions in the committed slice; the OTHER one is newer by activity.
    fire(sidES, 'load_start', { total: 2, incremental: false });
    fire(sidES, 'load_chunk', JSON.stringify([
      JSON.parse(entry('2026-12-01T08:00:01.000Z', 'attached hi', `v2:${SID_ATTACH}`)),
      JSON.parse(entry('2026-12-01T08:30:01.000Z', 'other hi', `v2:${SID_OTHER}`)),
    ]));
    fire(sidES, 'load_end', {});
    await sleep(300);

    assert.equal(inst.state.attachedSid, SID_ATTACH);
    assert.equal(inst.state.mainAgentSessions.length, 2, 'both sessions committed');
    assert.equal(globalThis.location.hash, `#/${SID_ATTACH}`, 'sid wins over the activity-latest session');
  });

  it('11. local-log mode never writes the anchor', async () => {
    const { inst } = await mountIsolated();
    inst._syncDeepLinkForView({ sessions: [sessionFixture('2026-12-01T09:00:00.000Z', '2026-12-01T09:00:00.000Z', `v2:${SID_LL}`)] });
    const anchored = globalThis.location.hash;
    assert.equal(anchored, `#/${SID_LL}`);

    inst._isLocalLog = true;
    inst._syncDeepLinkForView({ sessions: [sessionFixture('2026-12-01T09:10:00.000Z', '2026-12-01T09:10:00.000Z', `v2:${SID_BOUND}`)] });
    assert.equal(globalThis.location.hash, anchored, 'a local-log view target is a no-op');
    inst._syncDeepLinkForView({ sessions: [] });
    assert.equal(globalThis.location.hash, anchored, 'a local-log empty view does not clear the anchor');
  });

  it('boot deep link: #/<sid> resolves through /api/resolve-session and stays anchored', async () => {
    const { inst, mine } = await mountIsolated({
      initialHash: `#/${SID_LINK}`,
      resolveReply: { ok: true, sessionId: SID_LINK, project: BOUND_PROJECT },
    });
    assert.equal(inst.state.attachedSid, SID_LINK, 'boot deep link attached the resolved session');
    const sidES = mine().find((es) => es.url.includes(`sid=${SID_LINK}`));
    assert.ok(sidES, 'boot deep link activated the resolved sid scope');

    fire(sidES, 'load_start', { total: 1, incremental: false });
    fire(sidES, 'load_chunk', `[${entry('2026-12-01T09:30:01.000Z', 'linked hi', `v2:${SID_LINK}`)}]`);
    fire(sidES, 'load_end', {});
    await sleep(300);
    assert.equal(globalThis.location.hash, `#/${SID_LINK}`, 'the resolved boot anchor survives the commit');
  });
});

/** Slice a source window from a method signature up to an explicit end marker. */
function sliceMethod(src, signature, endMarker) {
  const start = src.indexOf(signature);
  assert.notEqual(start, -1, `source anchor missing signature: ${signature}`);
  const end = src.indexOf(endMarker, start + signature.length);
  assert.notEqual(end, -1, `source anchor missing end marker after: ${signature}`);
  return src.slice(start, end);
}

describe('AppBase.jsx source anchors (pin decoupling + pre-write points)', () => {
  it('_maintainPinState no longer syncs the deep-link hash (follow-latest branch intact)', () => {
    const pinBody = sliceMethod(APPBASE_SRC, '_maintainPinState(prevState) {', '_syncDeepLinkForView({ sessions');
    assert.ok(pinBody.includes('shouldFollowLatest'), 'follow-latest branch still present');
    assert.ok(!pinBody.includes('_syncDeepLinkHash'), 'follow-latest no longer calls _syncDeepLinkHash');
    assert.ok(!pinBody.includes('_syncDeepLinkForView'), 'pin maintenance no longer writes the deep-link hash');
    assert.ok(!APPBASE_SRC.includes('_syncDeepLinkHash'), 'the old pin-coupled hash sync is gone entirely');
  });

  it('componentDidUpdate runs _maintainDeepLinkHash AFTER _maintainPinState', () => {
    const cduBody = sliceMethod(APPBASE_SRC, 'componentDidUpdate(prevProps, prevState) {', '_maintainPinState(prevState) {');
    const iPin = cduBody.indexOf('this._maintainPinState(prevState)');
    const iLink = cduBody.indexOf('this._maintainDeepLinkHash(prevState)');
    assert.ok(iPin !== -1 && iLink !== -1, 'both maintenance calls present');
    assert.ok(iPin < iLink, 'deep-link maintenance runs after pin maintenance');
  });

  it('_warmActivate and _warmStaleActivate pre-write from vm.react sessions', () => {
    const warmBody = sliceMethod(APPBASE_SRC, '_warmActivate(ch) {', '/** Warm-stale');
    assert.match(warmBody, /_anchorDeepLinkForChannel\(ch, vm\.react\.mainAgentSessions\)/, 'warm activate pre-writes the anchor');
    const staleBody = sliceMethod(APPBASE_SRC, '_warmStaleActivate(ch) {', '/** Incremental resume URL');
    assert.match(staleBody, /_anchorDeepLinkForChannel\(ch, vm\.react\.mainAgentSessions\)/, 'warm-stale activate pre-writes the anchor');
  });

  it('_commitColdIngest: ownership guards first, sessions check + guard callback after', () => {
    const commitBody = sliceMethod(APPBASE_SRC, '_commitColdIngest(myToken, newState, channel, after) {', '_abortColdIngest({ drain');
    const iToken = commitBody.indexOf('this._ingestToken !== myToken');
    const iRendered = commitBody.indexOf('ch !== this._channels.getRendered()');
    const iArray = commitBody.indexOf('Array.isArray(_sessions)');
    const iGuard = commitBody.indexOf('guard:');
    assert.ok(iToken !== -1 && iRendered !== -1 && iArray !== -1 && iGuard !== -1, 'all guard pieces present');
    assert.ok(iToken < iArray, 'token guard precedes the sessions check');
    assert.ok(iRendered < iArray, 'rendered-channel guard precedes the sessions check');
    assert.ok(iArray < iGuard, 'the sessions check leads into the guarded write');
  });

  it('_syncDeepLinkForView carries local-log exemption, tmp binding and clear', () => {
    const syncBody = sliceMethod(APPBASE_SRC, '_syncDeepLinkForView({ sessions = null, sid = null, guard = null } = {}) {', '_maintainDeepLinkHash(prevState) {');
    assert.ok(syncBody.includes('this._isLocalLog'), 'local-log exemption present');
    assert.ok(syncBody.includes('_tmpDeepLinkStableId'), 'tmp alias stableId binding present');
    assert.ok(syncBody.includes('clearDeepLinkToken'), 'empty-view clear present');
  });

  it('handleActivateChip clears the tmp alias only after the already-viewing early return', () => {
    const start = APPBASE_SRC.indexOf('handleActivateChip = (chip, opts = {}) => {');
    const end = APPBASE_SRC.indexOf('// Header [+]');
    assert.ok(start !== -1 && end !== -1 && end > start, 'handleActivateChip window located');
    const chipBody = APPBASE_SRC.slice(start, end);
    const iViewOnly = chipBody.indexOf('this._viewOnlySid = null');
    const iEarly = chipBody.indexOf('if (chip.project === this.state.viewedProject && chipInstance === (this.state.viewedInstance || null)) return;');
    const iTmp = chipBody.indexOf('this._tmpDeepLinkId = null');
    assert.ok(iViewOnly !== -1 && iEarly !== -1 && iTmp !== -1, 'all three statements present');
    assert.ok(iViewOnly < iEarly, '_viewOnlySid clears before the same-chip early return');
    assert.ok(iEarly < iTmp, 'the tmp alias is dropped only after the same-chip early return');
  });
});

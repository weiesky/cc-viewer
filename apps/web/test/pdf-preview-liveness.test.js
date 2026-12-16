/**
 * PdfPreview mount-level LIVENESS contract — runtime test, not a source-anchor test.
 *
 * Regression guard for the production bug found by manual e2e: the width-measuring
 * ResizeObserver used to observe the *conditionally-rendered* scroller, which only mounts once
 * pageMetrics is non-null — and pageMetrics needs containerWidth, which only the observer can
 * produce. Result: ready state with zero page slots rendered (blank PDF), and every source
 * string-assertion stayed green (the code still "contained" ResizeObserver / scrollerRef).
 *
 * Why runtime: that deadlock is a liveness property — it depends on WHICH node gets observed
 * and WHEN, not on any literal text. This test mounts the REAL PdfPreview under a real React
 * root with pdf.js stubbed and instrumented ResizeObserver/IntersectionObserver shims, then
 * asserts the actual observable outcome: the observer observes a mounted node AND, after width
 * is reported, page slots actually mount. A source-anchor test cannot see either.
 *
 * No jsdom: the DOM shim below is the minimal surface react-dom@18 createRoot needs (house
 * style — see view-switch-sse-scope.test.js). PdfPreview is bundled once with esbuild (via
 * vite's declared dependency, so no new package) with pdfjs-dist / asset / css imports stubbed.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = join(HERE, '..');
const COMPONENT = join(WEB_ROOT, 'src', 'components', 'viewers', 'PdfPreview.jsx');
const BUNDLE_DIR = join(WEB_ROOT, 'node_modules', '.cache', 'ccv-pdf-preview-liveness');
const BUNDLE = join(BUNDLE_DIR, 'pdfpreview.bundle.mjs');

// ─── instrumented observer shims (the liveness witnesses) ───────────────────
// These record every observed element + callback so the test can (a) assert an observation
// happened and (b) drive the width/visibility that unblocks layout.
const roSeen = [];   // ResizeObserver: { el, cb }
const ioSeen = [];   // IntersectionObserver: { el, cb, options }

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
      // clientWidth is writable per-instance so the test can report a real width for the
      // observed container (and 0 for everything else, mimicking an unlaid-out box).
      clientWidth: 0, clientHeight: 0,
    });
    if (tag === 'canvas') node.getContext = () => ({ canvas: node });
    Object.defineProperty(node, 'ownerDocument', { get: () => globalThis.document, configurable: true });
    return node;
  };
  const doc = {
    nodeType: 9, createElement: (t) => el(t), createElementNS: (_ns, t) => el(t), createTextNode: () => el('#text'),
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
  // The bundled react-dom scheduler resolves `performance.now` at module scope; make it explicit
  // so the esbuild browser build always sees a working clock regardless of global resolution.
  if (typeof globalThis.performance?.now !== 'function') {
    globalThis.performance = { now: () => Date.now() };
  }
  globalThis.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
  globalThis.ResizeObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(el) { roSeen.push({ el, cb: this.cb }); }
    unobserve() {} disconnect() {}
  };
  globalThis.IntersectionObserver = class {
    constructor(cb, options) { this.cb = cb; this.options = options; }
    observe(el) { ioSeen.push({ el, cb: this.cb, options: this.options }); }
    unobserve() {} disconnect() {}
  };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  globalThis.fetch = () => Promise.resolve({
    ok: true,
    headers: { get: () => '100' },
    body: null, // drives readBytesWithProgress's arrayBuffer() fallback
    arrayBuffer: () => Promise.resolve(new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer),
  });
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
      if (spec.startsWith('.') || spec === 'react' || spec.startsWith('react-dom') || spec.startsWith('react/')) return;
      if (spec === 'pdfjs-dist') return; // handled by a dedicated stub below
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

// Stub pdf.js: a fake 2-page document whose getDocument resolves immediately.
const PDFJS_STUB = `
  export const GlobalWorkerOptions = { workerSrc: null, rendererSrc: null };
  export function getDocument() {
    const page = {
      getViewport: ({ scale }) => ({ width: 612 * scale, height: 792 * scale }),
      render: () => ({ promise: Promise.resolve(), cancel() {} }),
      cleanup() {},
    };
    const doc = { numPages: 2, getPage: () => Promise.resolve(page) };
    const loadingTask = { promise: Promise.resolve(doc), onProgress: null, destroy: () => Promise.resolve() };
    return loadingTask;
  }
`;

async function buildBundle() {
  const appReq = createRequire(join(WEB_ROOT, 'package.json'));
  const esbuildPath = createRequire(appReq.resolve('vite')).resolve('esbuild');
  const esbuild = await import(pathToFileURL(esbuildPath).href);
  const names = collectStubExportNames(join(WEB_ROOT, 'src'));
  // The stub must survive React's dev-mode warnings AND being mounted as a component. A bare
  // Proxy crashes twice over: String()-coercion in printWarning ("Cannot convert object to
  // primitive"), and React treating a construct()able Proxy as a class component whose instance
  // has no .render(). Back it by a named function, coerce to a harmless string, and make
  // construct() return an object whose render() yields null so it mounts as an empty component.
  const STUB = [
    'const base = Object.defineProperties(function Stub(){}, {',
    '  [Symbol.toPrimitive]: { value: () => "stub" },',
    "  name: { value: 'Stub' },",
    '});',
    'const inst = () => ({ render: () => null, componentDidCatch(){}, setState(){}, forceUpdate(){} });',
    'const S = new Proxy(base, {',
    '  apply: () => null,',                       // called as a function component → render nothing
    '  construct: () => inst(),',                // mounted as a class component → empty render
    '  get: (t, k) => (k===Symbol.toPrimitive||k==="name") ? t[k] : S,',
    '});',
    'export default S;',
    ...names.map((n) => `export const ${n} = S;`),
  ].join('\n');
  // React AND react-dom are both bundled in (jsx-runtime pulls react via CJS require, so a bare
  // external `import "react"` of the CJS pack fails). To avoid the double-React hazard (two
  // ReactCurrentOwner copies → hooks throw), the test ALSO uses the createRoot the bundle inlined
  // — bundle a tiny driver entry that imports the component + react-dom/client together so
  // esbuild dedupes everything into one React copy.
  const DRIVER = join(BUNDLE_DIR, 'driver.jsx');
  mkdirSync(BUNDLE_DIR, { recursive: true });
  writeFileSync(DRIVER, `
    import PdfPreview from ${JSON.stringify(COMPONENT)};
    import { createRoot } from 'react-dom/client';
    import * as React from 'react';
    export { PdfPreview, createRoot, React };
  `);
  const stubPlugin = {
    name: 'ccv-pdf-stub',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        const p = args.path.split('?')[0];
        if (args.path === 'pdfjs-dist') return { path: 'pdfjs-dist', namespace: 'pdfjs' };
        if (/\.(css|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|mp3|wav|ogg|mjs)$/.test(p)) return { path: args.path, namespace: 'asset' };
        if (args.path.startsWith('.') || args.path.startsWith('/') || args.path.startsWith('node:')) return null;
        // react-dom internally require()s `scheduler` (and react's jsx-runtime requires `react`).
        // These MUST resolve to the real packages — stubbing them turns Scheduler.unstable_now into
        // a Proxy and crashes react-dom with "now is not a function". Only stub genuine UI deps.
        if (['react', 'react-dom', 'react-dom/client', 'scheduler', 'scheduler/tracing'].includes(args.path)
            || args.path.startsWith('react/') || args.path.startsWith('scheduler/')) return null;
        return { path: args.path, namespace: 'stub' };
      });
      build.onLoad({ filter: /.*/, namespace: 'pdfjs' }, () => ({ contents: PDFJS_STUB, loader: 'js' }));
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: STUB, loader: 'js' }));
      build.onLoad({ filter: /.*/, namespace: 'asset' }, (args) => ({
        contents: /\.css(\?|$)/.test(args.path) ? 'export default new Proxy({}, { get: () => "" });' : `export default ${JSON.stringify('/assets/' + args.path.split('/').pop().split('?')[0])};`,
        loader: 'js',
      }));
    },
  };
  const result = await esbuild.build({
    entryPoints: [DRIVER], bundle: true, format: 'esm', platform: 'browser', write: false,
    jsx: 'automatic', loader: { '.jsx': 'jsx', '.js': 'jsx' }, plugins: [stubPlugin], logLevel: 'silent',
  });
  writeFileSync(BUNDLE, result.outputFiles[0].text);
}

const flush = () => new Promise((r) => setTimeout(r, 0));
// Effects + the load effect's chained awaits need several macrotasks to settle; spin generously.
const settle = async (n = 12) => { for (let i = 0; i < n; i++) await flush(); };

describe('PdfPreview mount-level liveness (runtime)', () => {
  let React, createRoot, PdfPreview, container, root;
  before(async () => {
    installDomShim();
    await buildBundle();
    // The bundle exports the SAME React + createRoot it inlined, so the tree is driven by the
    // single React copy the component's hooks are bound to (no double-React hazard).
    ({ React, createRoot, PdfPreview } = await import(pathToFileURL(BUNDLE).href));
  });
  after(() => {
    try { root?.unmount(); } catch { /* benign */ }
    rmSync(BUNDLE_DIR, { recursive: true, force: true });
  });

  // R2 (test/real-request-guard.test.js): this file assigns globalThis.fetch (a permanent synthetic
  // upstream for the whole process). The guard requires either a save/restore or an exit backstop —
  // use the sanctioned "forced exit" pattern (same as view-switch-sse-scope.test.js /
  // interceptor-instance-header.test.js) so the next test file in this process never sees our fetch.
  after(() => { setTimeout(() => process.exit(0), 30).unref(); });

  it('observes a mounted node AND mounts page slots once width is reported', async () => {
    container = globalThis.document.createElement('div');
    root = createRoot(container);
    root.render(React.createElement(PdfPreview, { filePath: '/tmp/x.pdf', onClose: () => {} }));

    // Loading state: the width observer must observe the always-rendered .viewer root, which is
    // present even before ready. The deadlocked version observed the (unmounted) scroller, so
    // roSeen would stay empty here.
    await settle();
    assert.ok(roSeen.length >= 1, 'a ResizeObserver must observe a mounted node during loading');

    // Drive the document load + report a real container width so pageMetrics becomes non-null.
    const seen = roSeen[0];
    seen.el.clientWidth = 1000;
    await settle(); // let fetch + getDocument + dims resolve
    seen.cb([{ target: seen.el, contentRect: { width: 1000 } }], {});
    await settle();

    // Liveness: once width is known and the doc is ready, each page slot mounts an
    // IntersectionObserver (one per page). The deadlocked build never reaches this — pageMetrics
    // stayed null, so no slot/IO was ever created.
    assert.equal(ioSeen.length, 2, `expected one IntersectionObserver per page slot (2 pages), got ${ioSeen.length}`);
    assert.ok(ioSeen.every((o) => o.options && o.options.root), 'each slot IO must be rooted at the scroller');
  });
});

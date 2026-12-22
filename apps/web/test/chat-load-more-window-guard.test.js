/**
 * chat-load-more-window-guard.test.js — the "load earlier history" expansion
 * amount (_mobileExtraItems) must survive streaming ticks and shard prepends,
 * and reset only on a REAL session/view switch.
 *
 * Root cause: ChatView.componentDidUpdate reset `_mobileExtraItems = 0`
 * UNGUARDED whenever the mainAgentSessions prop reference changed. But
 * mergeMainAgentSessions returns a fresh outer array on every streaming SSE
 * tick, so any "load more" expansion was thrown back to the default window on
 * the very next incoming entry. Worse, the shard-prepend block (:923-947)
 * bumps `_mobileExtraItems += added` and rebuilds — then the same commit hit
 * the unguarded reset and re-sliced at the default limit, so a shard prepend
 * looked like a no-op (the comment claims it runs "so it isn't wiped"; the
 * unguarded reset wiped it anyway).
 *
 * Fix contract under test (mirrors chat-pending-images-guard.test.js):
 *  1. Same-session streaming tick (fresh outer array, same objects) → keep expansion.
 *  2. Same-conversation rebuild (new session object, same stable ids) → keep.
 *  3. Load-earlier shard prepend (same conversation growing backwards) → keep,
 *     and the prepend's own `+= added` survives (is not wiped).
 *  4. New session appended / same-length turnover → reset to 0.
 *  5. View switch (viewProject/viewInstance/attachedSid change) → reset.
 *
 * Harness: esbuild-bundles the real ChatView (same pattern as
 * chat-pending-images-guard.test.js). See that file for the seeding discipline:
 * the first non-empty commit is a KEEP (not a switch), so tests seed a baseline
 * before expanding.
 */
import { describe, it, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const liveViews = new Set();

const here = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = join(here, '..');
const BUNDLE_DIR = join(WEB_ROOT, 'node_modules', '.cache', 'ccv-load-more-window-test');
const BUNDLE = join(BUNDLE_DIR, `ChatView-${process.pid}.mjs`);

function collectStubExportNames(root) {
  const names = new Set();
  const visit = (dir) => {
    for (const entry of readdirSync(dir)) {
      const file = join(dir, entry);
      if (statSync(file).isDirectory()) visit(file);
      else if (/\.[jt]sx?$/.test(entry)) {
        const src = readFileSync(file, 'utf8');
        const add = (body) => body.split(',').forEach((part) => {
          const name = part.trim().split(/\s+as\s+/).pop().trim();
          if (/^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
        });
        for (const match of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"][^'"]+['"]/gs)) add(match[1]);
        for (const match of src.matchAll(/export\s*\{([^}]*)\}\s*from\s*['"][^'"]+['"]/gs)) add(match[1]);
      }
    }
  };
  visit(join(root, 'src'));
  return [...names];
}

async function buildChatView() {
  const appRequire = createRequire(join(WEB_ROOT, 'package.json'));
  const esbuildPath = createRequire(appRequire.resolve('vite')).resolve('esbuild');
  const esbuild = await import(pathToFileURL(esbuildPath).href);
  const names = new Set(collectStubExportNames(WEB_ROOT));
  names.add('tags');
  const stub = [
    'const h = () => null;',
    'const S = new Proxy(function(){}, { apply:()=>S, construct:()=>({}), get:()=>S });',
    'export default S;',
    ...[...names].map((name) => `export const ${name} = S;`),
  ].join('\n');
  const plugin = {
    name: 'ccv-load-more-window-stubs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        const path = args.path;
        if (/\.(css|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|mp3|wav|ogg)$/.test(path.split('?')[0])) return { path, namespace: 'asset' };
        if (path.startsWith('.') || path.startsWith('/') || path.startsWith('node:')) return null;
        if (path === 'react' || path === 'react-dom' || path === 'react-dom/client' || path.startsWith('react/')) return null;
        if (path === './optimisticQueueMessage' && args.importer.endsWith('ChatView.jsx')) return null;
        if (path === '@ccv/core/context-compaction' || path === '@ccv/core/contentFilter' || path === '@ccv/core/queued-prompt') return null;
        return { path, namespace: 'stub' };
      });
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: stub, loader: 'js' }));
      build.onLoad({ filter: /.*/, namespace: 'asset' }, (args) => ({
        contents: /\.css$/.test(args.path) ? 'export default new Proxy({}, { get: () => "" });' : 'export default "";', loader: 'js',
      }));
    },
  };
  const result = await esbuild.build({
    entryPoints: [join(WEB_ROOT, 'src/components/chat/ChatView.jsx')], bundle: true, format: 'esm', platform: 'browser', write: false,
    jsx: 'automatic', loader: { '.jsx': 'jsx', '.js': 'jsx' }, plugins: [plugin], logLevel: 'silent',
  });
  mkdirSync(BUNDLE_DIR, { recursive: true });
  writeFileSync(BUNDLE, result.outputFiles[0].contents);
}

let ChatView;
function makeView() {
  const view = new ChatView({
    cliMode: true, sdkMode: true, mainAgentSessions: [], requests: [], thinkingRequests: [], preferences: {},
    viewProject: 'project-a', viewInstance: 'instance-a', attachedSid: 'session-a',
  });
  view.setState = (update, callback) => {
    const patch = typeof update === 'function' ? update(view.state, view.props) : update;
    view.state = { ...view.state, ...patch };
    callback?.();
  };
  view.context = {
    send: () => true,
    isOpen: () => true,
    addMessageHandler: () => () => {},
    addStateListener: () => () => {},
  };
  view.setState({ visibleCount: 100 });
  view.scrollToBottom = () => {};
  view._bindInputStackRO = () => {};
  view._bindChatScrollbarRO = () => {};
  view._attachMdCodeProbe = () => {};
  view._maybeScheduleLocalLogAutoFill = () => {};
  // buildAllItems is stubbed away from the heavy render path; the window guard
  // under test only needs _mobileExtraItems bookkeeping, not real item builds.
  view._stickyController = { bind() {}, startSmoothFollow() {}, resetUserScrollState() {}, isUserScrolling: () => false, suppressOnce() {} };
  liveViews.add(view);
  return view;
}

function updateSessions(view, sessions, extraProps = {}) {
  const previousProps = view.props;
  const previousState = view.state;
  view.props = { ...view.props, mainAgentSessions: sessions, ...extraProps };
  view.componentDidUpdate(previousProps, previousState);
}

function session(ts) {
  return { messages: [{ role: 'user', content: `prompt ${ts}`, _timestamp: ts }], response: null };
}

// A session large enough to trip the FOLD_THRESHOLD (1000) fold anchor: N user messages with
// distinct timestamps so buildAllItems yields >1000 items and revealOffset pins at len-1000.
function bigSession(n, baseTs = 't0') {
  const messages = [];
  for (let i = 0; i < n; i++) {
    messages.push({ role: i % 2 === 0 ? 'user' : 'assistant', content: `msg-${i}`, _timestamp: `${baseTs}-${String(i).padStart(4, '0')}` });
  }
  return { messages, response: null };
}

before(async () => {
  globalThis.window = globalThis;
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node' }, configurable: true });
  globalThis.location = { search: '', pathname: '/', href: 'http://localhost/', hash: '' };
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.document = { documentElement: { style: { setProperty() {}, removeProperty() {} }, getAttribute: () => null, setAttribute() {} }, querySelector: () => null, addEventListener() {}, removeEventListener() {} };
  globalThis.WebSocket = { OPEN: 1, CLOSED: 3 };
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  await buildChatView();
  ChatView = (await import(pathToFileURL(BUNDLE).href)).default;
});

afterEach(() => {
  for (const view of liveViews) {
    try { view._clearOptimisticQueueSweepTimer(); } catch {}
    liveViews.delete(view);
  }
});

describe('ChatView load-earlier expansion (_mobileExtraItems) vs conversation updates', () => {
  it('keeps expansion across a same-session streaming tick (fresh outer array, same objects)', () => {
    const view = makeView();
    const s = session('t1');
    updateSessions(view, [s]); // seed baseline
    view._mobileExtraItems = 600; // user expanded
    updateSessions(view, [s]); // same object, fresh array — streaming tick shape
    assert.equal(view._mobileExtraItems, 600, 'streaming tick must not reset the expansion');
  });

  it('keeps expansion on a same-conversation rebuild (new session object, same stable ids)', () => {
    const view = makeView();
    const s = session('t1');
    updateSessions(view, [s]);
    view._mobileExtraItems = 600;
    // applyInPlaceLastMsgReplace shape: cloned messages, same _timestamp values.
    updateSessions(view, [{ ...s, messages: [{ ...s.messages[0] }] }]);
    assert.equal(view._mobileExtraItems, 600, 'value-identical rebuild must keep the expansion');
  });

  it('shard prepend thickens the folded region via revealOffset (folded state, not _mobileExtraItems)', () => {
    // Live mode no longer consumes _mobileExtraItems — the shard-prepend bump moved to
    // st.revealOffset (ChatView: !expanded → revealOffset += added). Assert the fold anchor's
    // revealOffset grows by the prepended count, and that an expanded session is NOT re-folded.
    const view = makeView();
    const big = bigSession(1200); // > FOLD_THRESHOLD(1000) → fold anchor pins revealOffset = 200
    updateSessions(view, [big]);
    const st0 = view._foldState();
    assert.equal(st0.revealOffset, 200, 'fold anchor pins revealOffset at len-1000');
    assert.equal(st0.expanded, false);

    // Prepend a shard of 50 older entries (props.shardPrependCount = the entry count bumped).
    updateSessions(view, [big], { shardPrependCount: 50 });
    const st1 = view._foldState();
    assert.equal(st1.revealOffset, 250, 'folded shard prepend thickens the folded region by `added`');
    assert.equal(st1.expanded, false, 'shard prepend must not auto-expand or re-fold');
  });

  it('fold anchor: streaming append does NOT consume the fold budget (revealOffset stable)', () => {
    const view = makeView();
    const big = bigSession(1200);
    updateSessions(view, [big]);
    const before = view._foldState().revealOffset;
    // A streaming tick appends 10 newer messages — the anchor must NOT move (no budget consumed).
    const appended = bigSession(1210);
    updateSessions(view, [appended]);
    assert.equal(view._foldState().revealOffset, before, 'streaming append must not shift the fold anchor');
  });

  it('fold anchor: expanded session reveals everything and is NOT re-folded on append', () => {
    const view = makeView();
    const big = bigSession(1200);
    updateSessions(view, [big]);
    const st = view._foldState();
    assert.equal(st.revealOffset, 200);
    // Simulate the one-shot expand completing: revealOffset drains to 0 and expanded flips true.
    st.revealOffset = 0; st.expanded = true;
    const appended = bigSession(1250);
    updateSessions(view, [appended]);
    const st2 = view._foldState();
    assert.equal(st2.revealOffset, 0, 'expanded session keeps everything visible after append');
    assert.equal(st2.expanded, true, 'expanded session must not be re-folded');
  });

  it('resets expansion when a new session is appended', () => {
    const view = makeView();
    const s = session('t1');
    updateSessions(view, [s]);
    view._mobileExtraItems = 600;
    updateSessions(view, [s, session('t2')]);
    assert.equal(view._mobileExtraItems, 0, 'a real new session must reset the expansion');
  });

  it('resets expansion on a same-length session turnover (MAX_SESSIONS trim)', () => {
    const view = makeView();
    updateSessions(view, [session('t1'), session('t2')]);
    view._mobileExtraItems = 600;
    updateSessions(view, [session('t2'), session('t3')]);
    assert.equal(view._mobileExtraItems, 0, 'same-length turnover is still a session switch');
  });

  it('resets expansion on a real view switch', () => {
    const view = makeView();
    const s = session('t1');
    updateSessions(view, [s]);
    view._mobileExtraItems = 600;
    const previousProps = view.props;
    const previousState = view.state;
    view.props = { ...view.props, viewProject: 'project-b', viewInstance: 'instance-b', attachedSid: 'session-b' };
    view.componentDidUpdate(previousProps, previousState);
    assert.equal(view._mobileExtraItems, 0, 'switching workspace must reset the expansion');
  });
});

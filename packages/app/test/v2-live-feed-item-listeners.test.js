/**
 * V2LiveFeed per-item listener hook (external assistant-text stream seam).
 *
 * `addItemListener(fn)` registers an observer that fires for every
 * non-suppressed synthesized item in `_emitDrained`, BEFORE the JSON round-trip
 * clone that feeds the broadcast path. The hook is the minimal-invasion seam the
 * external SSE endpoint uses to observe mainAgent items without touching the
 * `/events` broadcast or `deps.clients`.
 *
 * Contract under test (no fs/PTY — _emitDrained is driven with a fake cursor):
 *   - listener receives (dir, item) for each drained item;
 *   - multiple listeners all fire; unsubscribe stops delivery;
 *   - a throwing listener never disturbs other listeners or the broadcast path;
 *   - the suppress/seed phase does NOT notify (cold history owns those bytes);
 *   - with no listener registered the feed pays only a null check (no Set alloc).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { V2LiveFeed } from '../server/lib/v2/live-feed.js';

function makeFeed() {
  return new V2LiveFeed({ clients: [], getClaudePid: () => null, runParallelHook: null, wireV3: false, project: 'proj' });
}

/** A fake cursor bundle good enough for _emitDrained: suppress flag + a synth
 *  whose drain() yields the given items, plus a no-op shared reconstructor. */
function fakeCursor(dir, items, { suppress = false } = {}) {
  return {
    dir,
    suppress,
    sessionInstance: null,
    synth: {
      sweepDeadlines() {},
      drain() { return items.splice(0, items.length); },
    },
    reconstructor: { reconstruct() {} },
  };
}

const itemOf = (seq) => ({
  ts: '2026-01-01T00:00:00Z', sessionId: 'sid-1', seq, phase: 'completed',
  entry: { timestamp: '2026-01-01T00:00:00Z', response: { body: { role: 'assistant', content: [{ type: 'text', text: `t${seq}` }] } } },
  isMain: true, kind: 'main', stateRef: null,
});

describe('V2LiveFeed item listeners', () => {
  it('notifies a registered listener with (dir, item) for each drained item', () => {
    const feed = makeFeed();
    const seen = [];
    feed.addItemListener((dir, item) => seen.push([dir, item.seq]));
    feed._emitDrained(fakeCursor('/sess/a', [itemOf(1), itemOf(2)]));
    assert.deepEqual(seen, [['/sess/a', 1], ['/sess/a', 2]]);
  });

  it('supports multiple listeners and unsubscribe stops delivery', () => {
    const feed = makeFeed();
    const a = [];
    const b = [];
    feed.addItemListener((d, i) => a.push(i.seq));
    const offB = feed.addItemListener((d, i) => b.push(i.seq));
    feed._emitDrained(fakeCursor('/sess/a', [itemOf(1)]));
    offB();
    feed._emitDrained(fakeCursor('/sess/a', [itemOf(2)]));
    assert.deepEqual(a, [1, 2], 'first listener keeps firing');
    assert.deepEqual(b, [1], 'unsubscribed listener stops after off()');
  });

  it('isolates a throwing listener: others still fire and broadcast still runs', () => {
    const feed = makeFeed();
    const seen = [];
    feed.addItemListener(() => { throw new Error('boom'); });
    feed.addItemListener((d, i) => seen.push(i.seq));
    // wireV3:false → processWatchedEntry runs the legacy broadcast; a broken
    // listener must not prevent it (nor the second listener).
    feed._emitDrained(fakeCursor('/sess/a', [itemOf(1)]));
    assert.deepEqual(seen, [1]);
  });

  it('does NOT notify during the suppress/seed phase (cold history owns it)', () => {
    const feed = makeFeed();
    const seen = [];
    feed.addItemListener((d, i) => seen.push(i.seq));
    feed._emitDrained(fakeCursor('/sess/a', [itemOf(1)], { suppress: true }));
    assert.deepEqual(seen, []);
  });

  it('is inert by default: no Set allocated until the first listener registers', () => {
    const feed = makeFeed();
    assert.equal(feed._itemListeners, null);
    // drain with no listener: must not throw and must not allocate.
    feed._emitDrained(fakeCursor('/sess/a', [itemOf(1)]));
    assert.equal(feed._itemListeners, null);
  });

  it('returns a no-op unsubscribe for non-function input', () => {
    const feed = makeFeed();
    const off = feed.addItemListener(null);
    assert.equal(typeof off, 'function');
    assert.doesNotThrow(() => off());
    assert.equal(feed._itemListeners, null, 'no Set allocated for a rejected listener');
  });
});

describe('V2LiveFeed.reattachAfterShardRotation', () => {
  it('refuses a frozen-shard path (…/parts/<N>) instead of replaying it live', () => {
    const feed = makeFeed();
    // A shard path must NOT be (re)attached — handing the feed a parts/<N> dir
    // was the rotation bug that replayed the whole shard as "live".
    assert.doesNotThrow(() => feed.reattachAfterShardRotation('/proj/sessions/sessA/parts/3'));
    assert.equal(feed._sessions.size, 0, 'no cursor attached for a shard path');
  });
});

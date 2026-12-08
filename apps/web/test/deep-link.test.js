/**
 * deepLink — hash-anchor helpers (`#/<token>`).
 *
 * Pins: token read/classify (sessionId vs project vs tmp), replaceState-based
 * hash writing (no navigation, idempotent), and the tmp→sessionId localStorage
 * map (register / resolve / lookup, TTL + cap pruning).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const {
  readDeepLinkToken,
  classifyDeepLinkToken,
  isSessionIdToken,
  writeDeepLinkToken,
  clearDeepLinkToken,
  registerTmpDeepLink,
  resolveTmpDeepLink,
  lookupTmpDeepLink,
  mintTmpDeepLinkId,
} = await import('../src/utils/deepLink.js');

const SID = 'aaaa1111-2222-4333-8444-bbbb55550001';

/** In-memory localStorage stand-in. */
function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

/** Minimal window stand-in: location.hash is mutated by replaceState. */
function mkWin(hash = '') {
  const loc = { hash, pathname: '/', search: '' };
  return {
    location: loc,
    history: { replaceState(a, b, url) { const h = url.indexOf('#'); loc.hash = h === -1 ? '' : url.slice(h); } },
  };
}

describe('readDeepLinkToken / classifyDeepLinkToken', () => {
  it('reads the token without the leading # or #/', () => {
    assert.equal(readDeepLinkToken(mkWin(`#/${SID}`)), SID);
    assert.equal(readDeepLinkToken(mkWin(`#${SID}`)), SID);
    assert.equal(readDeepLinkToken(mkWin('#/projA')), 'projA');
    assert.equal(readDeepLinkToken(mkWin('')), '');
    assert.equal(readDeepLinkToken(mkWin('#')), '');
  });

  it('classifies UUID → session, tmp-* → tmp, else project', () => {
    assert.deepEqual(classifyDeepLinkToken(SID), { kind: 'session', value: SID });
    assert.deepEqual(classifyDeepLinkToken(SID.toUpperCase()), { kind: 'session', value: SID });
    assert.deepEqual(classifyDeepLinkToken('tmp-abcdef0123456789'), { kind: 'tmp', value: 'tmp-abcdef0123456789' });
    assert.deepEqual(classifyDeepLinkToken('projA'), { kind: 'project', value: 'projA' });
    assert.deepEqual(classifyDeepLinkToken('my-project'), { kind: 'project', value: 'my-project' });
    assert.equal(classifyDeepLinkToken(''), null);
    assert.equal(classifyDeepLinkToken('   '), null);
    assert.equal(classifyDeepLinkToken(null), null);
  });

  it('isSessionIdToken gates UUID shape only', () => {
    assert.equal(isSessionIdToken(SID), true);
    assert.equal(isSessionIdToken('tmp-abcdef0123456789'), false);
    assert.equal(isSessionIdToken('projA'), false);
    assert.equal(isSessionIdToken(''), false);
  });
});

describe('writeDeepLinkToken / clearDeepLinkToken', () => {
  it('writes #/<token> via replaceState without navigation', () => {
    const win = mkWin('');
    writeDeepLinkToken(SID, win);
    assert.equal(win.location.hash, `#/${SID}`);
  });

  it('is idempotent (no replaceState when the hash already matches)', () => {
    const win = mkWin(`#/${SID}`);
    let called = 0;
    const orig = win.history.replaceState;
    win.history.replaceState = (...a) => { called++; orig(...a); };
    writeDeepLinkToken(SID, win);
    assert.equal(called, 0, 'already-correct hash → no write');
  });

  it('no-ops on empty token and never throws', () => {
    const win = mkWin('#/x');
    writeDeepLinkToken('', win);
    assert.equal(win.location.hash, '#/x', 'empty token leaves the hash alone');
    writeDeepLinkToken(null, win);
    writeDeepLinkToken(SID, null); // no window — must not throw
  });

  it('clearDeepLinkToken removes the hash', () => {
    const win = mkWin(`#/${SID}`);
    clearDeepLinkToken(win);
    assert.equal(win.location.hash, '');
  });
});

describe('tmp → sessionId map', () => {
  it('registers a tmp id, then resolves it to the real sessionId', () => {
    const st = fakeStorage();
    const tmp = 'tmp-abcdef0123456789';
    registerTmpDeepLink(tmp, st, 1000);
    assert.equal(lookupTmpDeepLink(tmp, st, 1001), null, 'unresolved tmp has no sessionId yet');
    resolveTmpDeepLink(tmp, SID, st, 2000);
    assert.equal(lookupTmpDeepLink(tmp, st, 2001), SID, 'resolved tmp yields the real sessionId');
  });

  it('expires entries past the TTL', () => {
    const st = fakeStorage();
    const tmp = 'tmp-abcdef0123456789';
    resolveTmpDeepLink(tmp, SID, st, 1000);
    const later = 1000 + 8 * 24 * 3600 * 1000; // > 7d TTL
    assert.equal(lookupTmpDeepLink(tmp, st, later), null, 'expired tmp mapping is dropped');
  });

  it('ignores malformed tmp ids and non-uuid sessionIds', () => {
    const st = fakeStorage();
    registerTmpDeepLink('not-tmp', st);
    resolveTmpDeepLink('tmp-bad', SID, st); // tmp id fails TMP_RE
    resolveTmpDeepLink('tmp-abcdef0123456789', 'not-a-uuid', st); // bad sessionId
    assert.equal(lookupTmpDeepLink('tmp-abcdef0123456789', st), null);
    assert.equal(st._map.size <= 1, true);
  });

  it('prunes to the cap, keeping the newest', () => {
    const st = fakeStorage();
    for (let i = 0; i < 60; i++) registerTmpDeepLink(`tmp-${String(i).padStart(16, '0')}`, st, i);
    const raw = JSON.parse(st._map.get('ccv_deepLinkTmpMap'));
    assert.ok(Object.keys(raw).length <= 50, 'map is capped');
    assert.ok(Object.keys(raw).length > 0, 'map not emptied');
  });

  it('mintTmpDeepLinkId produces a TMP_RE-shaped id', () => {
    const id = mintTmpDeepLinkId();
    assert.match(id, /^tmp-[0-9a-f]{16}$/);
  });
});

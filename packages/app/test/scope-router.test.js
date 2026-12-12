/**
 * Scope keys (server/lib/scope-router.js).
 *
 * Verifies: scopeKeyOf/parseScopeKey round-trip incl. the NUL-composite; the ''
 * bound sentinel; and normalizeProducerScope/scopeKeyForProducer collapsing the
 * bound project (any instance) to the legacy singleton bucket.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { BOUND_SCOPE, scopeKeyOf, parseScopeKey, normalizeProducerScope, scopeKeyForProducer } from '../server/lib/scope-router.js';

describe('scopeKeyOf', () => {
  it('no project → the bound sentinel', () => {
    assert.equal(scopeKeyOf(null, null), '');
    assert.equal(scopeKeyOf(undefined, undefined), '');
    assert.equal(scopeKeyOf('', 'ccv-aa'), '', 'instance without a project cannot escape the bound bucket');
  });

  it('project alone → project', () => {
    assert.equal(scopeKeyOf('alpha', null), 'alpha');
  });

  it('project + instance → NUL-composite', () => {
    assert.equal(scopeKeyOf('alpha', 'ccv-aa'), 'alpha\x00ccv-aa');
  });

  it('round-trips through parseScopeKey', () => {
    assert.deepEqual(parseScopeKey(scopeKeyOf('alpha', 'ccv-aa')), { project: 'alpha', instance: 'ccv-aa' });
    assert.deepEqual(parseScopeKey(scopeKeyOf('alpha', null)), { project: 'alpha', instance: null });
    assert.deepEqual(parseScopeKey(''), { project: '', instance: null });
    assert.deepEqual(parseScopeKey(null), { project: '', instance: null });
  });
});

describe('normalizeProducerScope', () => {
  it('the bound project collapses to the sentinel, instance dropped', () => {
    assert.deepEqual(normalizeProducerScope({ project: 'alpha', instance: 'ccv-aa' }, 'alpha'), { project: '', instance: null });
    assert.deepEqual(normalizeProducerScope({ project: '', instance: null }, 'alpha'), { project: '', instance: null });
    assert.deepEqual(normalizeProducerScope({}, 'alpha'), { project: '', instance: null });
  });

  it('a foreign project keeps its name and instance', () => {
    assert.deepEqual(normalizeProducerScope({ project: 'beta', instance: 'ccv-aa' }, 'alpha'), { project: 'beta', instance: 'ccv-aa' });
    assert.deepEqual(normalizeProducerScope({ project: 'beta', instance: null }, 'alpha'), { project: 'beta', instance: null });
  });

  it('case① cross-dir same-basename: cwd differs from the bound cwd → foreign, instance kept (no bound fold)', () => {
    // Bound is /a/alpha; a producer in /b/alpha (same basename "alpha", different dir).
    const scope = { project: 'alpha', instance: 'ccv-b1', cwd: '/b/alpha' };
    assert.deepEqual(normalizeProducerScope(scope, 'alpha', '/a/alpha'), { project: 'alpha', instance: 'ccv-b1' },
      'foreign same-basename keeps project+instance (separable from the bound workspace)');
    // A foreign same-basename with NO instance → project-level foreign (still separated from '').
    assert.deepEqual(normalizeProducerScope({ project: 'alpha', instance: null, cwd: '/b/alpha' }, 'alpha', '/a/alpha'), { project: 'alpha', instance: null });
  });

  it('case① requires cwd AND boundCwd — omitting either falls back to the legacy bound fold (backward-compat)', () => {
    // No boundCwd → legacy fold (existing 2-arg callers unchanged).
    assert.deepEqual(normalizeProducerScope({ project: 'alpha', instance: 'ccv-b1', cwd: '/b/alpha' }, 'alpha'), { project: '', instance: null });
    // No cwd → legacy fold too.
    assert.deepEqual(normalizeProducerScope({ project: 'alpha', instance: 'ccv-b1' }, 'alpha', '/a/alpha'), { project: '', instance: null });
  });

  it('case② bound same-cwd twin still folds to the sentinel (deferred limitation)', () => {
    // Same cwd as the bound workspace — cwd does NOT distinguish the twin.
    assert.deepEqual(normalizeProducerScope({ project: 'alpha', instance: 'ccv-twin', cwd: '/a/alpha' }, 'alpha', '/a/alpha'), { project: '', instance: null },
      'same-cwd twin still collapses to the shared bound bucket');
  });

  it('case① cwd compare is normalized (trailing slash / dot segments do not split it)', () => {
    // A bound cwd written with a trailing slash should still match (not foreign).
    assert.deepEqual(normalizeProducerScope({ project: 'alpha', instance: null, cwd: '/a/alpha/' }, 'alpha', '/a/alpha'), { project: '', instance: null },
      'same cwd with trailing slash → still bound (not foreign)');
    // Dot-segment spelling of the same dir → still bound.
    assert.deepEqual(normalizeProducerScope({ project: 'alpha', instance: null, cwd: '/a/./alpha' }, 'alpha', '/a/alpha'), { project: '', instance: null });
  });

  it('scopeKeyForProducer is normalize + key in one step', () => {
    assert.equal(scopeKeyForProducer({ project: 'alpha', instance: 'ccv-aa' }, 'alpha'), BOUND_SCOPE);
    assert.equal(scopeKeyForProducer({ project: 'beta', instance: 'ccv-aa' }, 'alpha'), 'beta\x00ccv-aa');
    assert.equal(scopeKeyForProducer({ project: 'beta', instance: null }, 'alpha'), 'beta');
  });
});

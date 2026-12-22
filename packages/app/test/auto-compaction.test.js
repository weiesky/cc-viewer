import { it } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { createAutoCompaction } from '../server/lib/auto-compaction.js';
import { createCompactInjectGuard } from '../server/lib/compact-inject-guard.js';
import { scopeKeyOf } from '../server/lib/scope-router.js';
import { isCompactContinuation } from '@ccv/core/context-compaction';

const high = {
  project: 'work', instanceKey: 'ccv-ab', cwd: '/a/work', sessionId: 'sid',
  usage: { input_tokens: 50000, cache_read_input_tokens: 800000, cache_creation: { ephemeral_5m_input_tokens: 49000 }, output_tokens: 1000 },
  stopReason: 'tool_use',
};
const low = { ...high, usage: { input_tokens: 899999 } };
const key = scopeKeyOf(high.project, high.instanceKey);

function setup(over = {}) {
  const calls = [], failures = [], injected = [];
  const guard = createCompactInjectGuard();
  const controller = createAutoCompaction({
    guard, isCurrent: () => true, readPrefs: () => ({}),
    onFailure: (_, reason) => failures.push(reason),
    onInjected: a => injected.push(a),
    start(anchor, options) {
      calls.push({ anchor, ...options });
      options.onPhase('compacting');
      return { ok: true };
    },
    ...over,
  });
  return { ...controller, guard, calls, failures, injected };
}

it('counts the full main context, schedules once, uses the disabled project default without asking', async () => {
  const c = setup({ readPrefs: () => ({
    contextCompaction: [{ builtinId: 'default', script: 'global' }],
    prefsByProject: { '/a/work': { contextCompaction: [
      { builtinId: 'default', script: '/compact /compact project', enabled: false, executionTiming: 'user' },
    ] } },
  }) });
  c.observe(low);
  await settle();
  assert.equal(c.calls.length, 0);
  c.observe(high);
  c.observe(high);
  assert.equal(c.calls.length, 0);
  await settle();
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0].command, '/compact project');
  assert.equal(c.calls[0].shouldContinue, true);
  assert.equal(isCompactContinuation(c.calls[0].continuation), true);
  assert.equal(c.injected.length, 1);
  assert.equal(c.guard.tryBegin(key).inFlight, true);
  c.calls[0].onFinish({ ok: true });
  assert.equal(c.guard.tryBegin(key).allowed, true);
  c.guard.release(key);
  c.stop();
});

it('re-arms on a fresh, real low only, ignoring stale, partial and malformed usage', async () => {
  const c = setup();
  c.observe({ ...high, order: 3 });
  await settle();
  c.calls[0].onFinish({ ok: true });
  c.observe({ ...low, order: 2 });
  for (const usage of [{}, { output_tokens: 2 }, { input_tokens: 0 }, { input_tokens: -1 }, { input_tokens: '20' }]) {
    c.observe({ ...high, usage });
  }
  c.observe({ ...high, order: 4 });
  await settle();
  assert.equal(c.calls.length, 1);
  c.observe({ ...low, order: 5 });
  c.observe({ ...high, order: 6, stopReason: 'end_turn' });
  await settle();
  assert.equal(c.calls.length, 2);
  assert.equal(c.calls[1].shouldContinue, false);
  c.stop();
});

it('drops a pending interrupt when a newer real reading falls below the threshold', async () => {
  const c = setup();
  c.observe({ ...high, order: 1 });
  c.observe({ ...low, order: 2 });
  await settle();
  assert.equal(c.calls.length, 0);
  c.observe({ ...high, order: 3 });
  await settle();
  assert.equal(c.calls.length, 1);
  c.stop();
});

it('isolates siblings, cancels even before dispatch, and ignores stale callbacks', async () => {
  const c = setup();
  c.observe(high);
  c.observe({ ...high, instanceKey: 'ccv-cd', sessionId: 'other' });
  c.cancel({ instanceKey: 'ccv-cd' }, 'stop');
  await settle();
  assert.equal(c.calls.length, 1);
  c.observe({ ...high, sessionId: 'new' });
  await settle();
  assert.equal(c.calls[0].signal.aborted, true);
  c.calls[0].onFinish({ ok: true });
  assert.equal(c.calls[1].isCurrent(), true);
  c.stop();
  assert.equal(c.calls[1].signal.aborted, true);
});

it('never interrupts after losing the target or while an ordinary injection owns the guard', async () => {
  for (const current of [false, true]) {
    const c = setup({ isCurrent: () => current });
    if (current) c.guard.commit(key);
    c.observe(high);
    await settle();
    assert.equal(c.calls.length, 0);
    c.stop();
  }
});

it('bounds pre-dispatch retries and aborts a missing completion without retrying delivery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let attempts = 0;
  const busy = setup({ start: () => { attempts++; return { ok: false, reason: 'busy' }; } });
  busy.observe(high);
  await settle();
  t.mock.timers.tick(500);
  t.mock.timers.tick(1000);
  assert.equal(attempts, 3);
  assert.deepEqual(busy.failures, ['busy']);
  busy.observe(high);
  await settle();
  assert.equal(attempts, 4);
  busy.observe(low);
  t.mock.timers.tick(500);
  assert.equal(attempts, 4);
  busy.observe(high);
  await settle();
  assert.equal(attempts, 5);
  busy.cancel({ instanceKey: high.instanceKey }, 'clear');
  t.mock.timers.tick(500);
  assert.equal(attempts, 5);
  busy.stop();
  const c = setup({ timeoutMs: 100 });
  c.observe(high);
  await settle();
  t.mock.timers.tick(100);
  assert.equal(c.calls[0].signal.aborted, true);
  assert.deepEqual(c.failures, ['timeout']);
  assert.equal(c.guard.tryBegin(key).allowed, true);
  c.observe(high);
  await settle();
  assert.equal(c.calls.length, 1);
  c.stop();
});

it('defaults to 90% of the calibrated window, comparing exact tokens rather than rounded percentages', async () => {
  for (const [model, sdkWindow, threshold] of [
    ['claude-haiku-4-5', undefined, 180000],
    ['claude-opus-4-6', undefined, 900000],
    ['custom[512k]', undefined, 460800],
    ['claude-haiku-4-5', 150000, 135000],
    ['kimi-k3', undefined, 230400],
  ]) {
    const c = setup();
    const sample = input_tokens => c.observe({ ...high, model, sdkWindow, usage: { input_tokens, output_tokens: 1000 } });
    sample(threshold - 1001);
    await settle();
    assert.equal(c.calls.length, 0, model);
    sample(threshold - 1000);
    await settle();
    assert.equal(c.calls.length, 1, model);
    c.stop();
  }
});

it('honors the project threshold even with reminders disabled and reads saved changes on the next usage', async () => {
  const prefs = {
    forceCompactionThreshold: { mode: 'percent', value: 80 },
    prefsByProject: { '/a/work': {
      forceCompactionThreshold: { mode: 'tokens', value: 950 },
      contextCompaction: [{ builtinId: 'default', enabled: false, script: 'keep changes' }],
    } },
  };
  const c = setup({ readPrefs: () => prefs });
  c.observe({ ...high, model: 'claude-opus-4-6' });
  await settle();
  assert.equal(c.calls.length, 0);
  prefs.prefsByProject['/a/work'].forceCompactionThreshold.value = 900;
  c.observe({ ...high, model: 'claude-opus-4-6' });
  await settle();
  assert.equal(c.calls[0].command, '/compact keep changes');
  c.calls[0].onFinish({ ok: true });
  c.observe({ ...high, usage: { input_tokens: 899999 } });
  delete prefs.prefsByProject['/a/work'].forceCompactionThreshold;
  c.observe({ ...high, model: 'claude-haiku-4-5', usage: { input_tokens: 160000 } });
  await settle();
  assert.equal(c.calls.length, 2);
  c.stop();
});

it('validates saved thresholds on both global and fork preference writes without overwriting rules', async () => {
  const { applyPrefsPatch } = await import('../server/lib/prefs-store.js');
  const rules = [{ builtinId: 'default', threshold: { mode: 'percent', value: 70 } }];
  const prefs = { contextCompaction: rules };
  const desired = { mode: 'tokens', value: 325 };
  applyPrefsPatch(prefs, { forceCompactionThreshold: { ...desired, extra: true } });
  for (const invalid of [null, false, {}, { mode: 'tokens', value: 0 }, { mode: 'percent', value: 101 },
    { mode: 'tokens', value: 10001 }, { mode: 'percent', value: 1.5 }, { mode: 'percent', value: '60' }]) {
    applyPrefsPatch(prefs, { forceCompactionThreshold: invalid });
    assert.deepEqual(prefs.forceCompactionThreshold, desired);
  }
  assert.equal(prefs.contextCompaction, rules);
});

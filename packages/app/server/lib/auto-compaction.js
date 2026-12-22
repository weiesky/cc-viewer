// Process-local safety net. Ordinary reminders and manual /compact never enter this path.
import { adaptContextWindow, getModelMaxTokens, sumUsageContextTokens, sumUsageInputTokens } from '@ccv/core/context-rules';
import {
  forceThresholdTokens, DEFAULT_COMPACTION_ITEM, buildCompactCommand, buildCompactContinuation,
} from '@ccv/core/context-compaction';
import { getContextSizeForModel } from './context-watcher.js';
import { scopeKeyOf } from './scope-router.js';
import { readPrefsRaw } from './prefs-store.js';
import { hasFork, resolveScoped } from './project-prefs.js';
import { reportSwallowed } from './error-report.js';

function commandFor(scoped) {
  const items = scoped?.contextCompaction;
  const script = Array.isArray(items) && items.find(item => item?.builtinId === 'default')?.script;
  return buildCompactCommand((typeof script === 'string' && script.trim().slice(0, 8000)) || DEFAULT_COMPACTION_ITEM.script);
}

function validUsage(usage) {
  if (usage?.input_tokens == null) return false;
  const fields = [usage.input_tokens, usage.output_tokens, usage.cache_read_input_tokens,
    usage.cache_creation_input_tokens, ...Object.values(usage.cache_creation || {})];
  return fields.every(n => n == null || (Number.isSafeInteger(n) && n >= 0));
}

export function createAutoCompaction({
  start, isCurrent, guard, readPrefs = readPrefsRaw, onInjected, timeoutMs = 180000,
  onFailure = (anchor, reason) => reportSwallowed('auto-compaction.' + reason, new Error(anchor.instanceKey)),
}) {
  const states = new Map();
  let nextId = 0;

  function finish(state, flow, result, cancelled = false) {
    if (state.flow !== flow) return;
    state.flow = null;
    clearImmediate(flow.immediate);
    clearTimeout(flow.timeout);
    clearTimeout(flow.backoff);
    if (flow.locked) guard.release(flow.key);
    if (!result.ok) {
      flow.controller.abort(result.reason);
      if (!cancelled) onFailure(flow.anchor, result.reason, flow.flowId);
    }
  }

  function dispatch(state, flow) {
    if (state.flow !== flow) return;
    flow.immediate = flow.backoff = null;
    const { anchor, controller, key } = flow;
    const current = () => state.flow === flow && isCurrent(anchor);
    const onFinish = result => finish(state, flow, result);
    const onPhase = phase => {
      if (state.flow !== flow) return;
      flow.phase = phase;
      if (phase === 'compacting') {
        try { onInjected?.(anchor); }
        catch (err) { reportSwallowed('auto-compaction.broadcast', err); }
      }
    };
    try {
      if (!current()) return onFinish({ ok: false, reason: 'stale-target' });
      flow.attempts++;
      const lock = guard.tryBegin(key);
      if (lock.duplicate) return onFinish({ ok: true });
      flow.locked = lock.allowed;
      const accepted = lock.allowed ? start(anchor, {
        command: flow.command, continuation: buildCompactContinuation(),
        signal: controller.signal, isCurrent: current, shouldContinue: flow.shouldContinue, onPhase, onFinish,
      }) : { ok: false, reason: 'busy' };
      if (state.flow !== flow || accepted.ok) return;
      // Only retry a busy slot BEFORE delivery. Never replay a possibly sent command.
      if (accepted.reason === 'busy' && flow.attempts < 3 && flow.phase === 'interrupting') {
        if (flow.locked) guard.release(key);
        flow.locked = false;
        flow.backoff = setTimeout(() => dispatch(state, flow), 500 * flow.attempts);
        flow.backoff.unref?.();
        return;
      }
      // A busy slot guarantees no bytes were sent. Allow the next live
      // completion to retry, even when usage has stayed above the threshold.
      if (accepted.reason === 'busy' && flow.phase === 'interrupting') state.armed = true;
      onFinish(accepted);
    } catch (err) {
      reportSwallowed('auto-compaction.dispatch', err);
      onFinish({ ok: false, reason: 'dispatch-error' });
    }
  }

  function observe({ instanceKey, sessionId, project, cwd, usage, stopReason, order, turnId, model, sdkWindow }) {
    if (!instanceKey || !sessionId || !project || !cwd || !validUsage(usage)) return;
    const total = sumUsageContextTokens(usage);
    if (!Number.isSafeInteger(total) || total <= 0) return;
    let state = states.get(instanceKey);
    if (state && (state.sessionId !== sessionId || state.cwd !== cwd)) {
      cancel({ instanceKey }, 'session-changed', true);
      state = null;
    }
    if (!state) {
      state = { sessionId, cwd, project, armed: true };
      states.set(instanceKey, state);
    }
    if (order != null && order <= state.order) return;
    state.order = order;
    // Use the same calibrated window as the context bar, without depending on a live viewer.
    const prefs = readPrefs();
    const scoped = hasFork(prefs, cwd) ? resolveScoped(prefs, prefs.prefsByProject[cwd]) : prefs;
    // V2 already resolved the authoritative model. A different project's
    // startup suffix must not override that model after a hot switch.
    const input = sumUsageInputTokens(usage);
    const window = sdkWindow || adaptContextWindow(model ? getModelMaxTokens(model) : getContextSizeForModel(null), input);
    if (total < forceThresholdTokens(scoped?.forceCompactionThreshold, window)) {
      if (input <= 0) return;
      if (state.flow?.immediate || state.flow?.backoff) {
        finish(state, state.flow, { ok: false, reason: 'usage-dropped' }, true);
      }
      if (!state.flow || state.flow.phase === 'continue-queued') state.armed = true;
      return;
    }
    if (!state.armed || state.flow) return;
    state.armed = false;
    const flow = state.flow = {
      anchor: { instanceKey, sessionId, project, cwd, turnId }, key: scopeKeyOf(project, instanceKey),
      command: commandFor(scoped), flowId: ++nextId, phase: 'interrupting', attempts: 0, controller: new AbortController(),
      shouldContinue: stopReason !== 'end_turn' && stopReason !== 'stop_sequence',
    };
    flow.timeout = setTimeout(() => finish(state, flow, { ok: false, reason: 'timeout' }), timeoutMs);
    flow.timeout.unref?.();
    flow.immediate = setImmediate(() => dispatch(state, flow));
  }

  function cancel(filter, reason, forget = false) {
    for (const [key, state] of states) {
      if (filter.instanceKey && filter.instanceKey !== key) continue;
      if (filter.sessionId && filter.sessionId !== state.sessionId) continue;
      if (filter.cwd && filter.cwd !== state.cwd) continue;
      if (filter.project && filter.project !== state.project) continue;
      if (state.flow) finish(state, state.flow, { ok: false, reason }, true);
      if (forget) states.delete(key);
    }
  }
  return { observe, cancel, stop: () => cancel({}, 'shutdown', true) };
}

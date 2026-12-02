// Pi harness for IM workers — creates and manages an in-process Pi agent session.
//
// Replaces the Claude Code SDK resident query layer (sdk-manager) on the IM path.
// Provides the deps contract expected by im-bridge-core.js:
//   sendPrompt / interrupt / isSessionAvailable / isStreaming / getReplyText / getLiveText /
//   resetLiveText / getTurnUsage
//
// Key design decisions (see plan §4.1):
// - agent_settled{aborted} is the sole terminal signal (replaces heuristic idle-poll turn_end).
// - text_delta accumulates into liveText (replaces interceptor SSE side-channel _imLiveText).
// - busy flag only flips on agent_settled (or abort watchdog), never on abort() — prevents /stop race.
// - runStarted distinguishes pre-run rejection (immediate busy=false) from mid-run failure (wait for settle).
import * as realPi from '@earendil-works/pi-coding-agent';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { reportSwallowed } from '../error-report.js';
import { createPiGuard } from './pi-guard.js';
import { createPiCompactExtension } from './pi-compact.js';
import { buildMcpPlan, createMcpExtensionFactory } from './pi-mcp.js';
import { readSecretOr } from '../credential-access.js';

const ABORT_WATCHDOG_MS = 10_000;
const SETTLE_WATCHDOG_MS = 120_000; // 2min, aligned with im-bridge-core PENDING_TIMEOUT_MS

/**
 * Create the Pi harness for one IM platform worker.
 * @param {object} opts
 * @param {string} opts.platformId - IM platform id (dingtalk/feishu/wecom/discord)
 * @param {string} opts.workDir - IM_<id> working directory (cwd for the session)
 * @param {string} opts.agentDir - Pi agentDir (models.json/auth.json/settings.json live here; MUST be outside model-writable tree)
 * @param {string} opts.appendSystemPrompt - personality text from CC_APPEND_SYSTEM.md
 * @param {string[]} opts.skillPaths - directories containing SKILL.md folders (IM_<id>/.claude/skills)
 * @param {object} opts.modelsConfig - pre-generated models.json content {providers:{...}}
 * @param {function} opts.onTurnEnd - called on agent_settled: ({resultText, aborted}) => void
 * @param {function} opts.onQueryError - called on fatal errors: (message) => void
 * @param {function} [opts.onExtensionNotice] - observability for headless extension/MCP events: ({source, level?, message?, error?}) => void
 * @param {string} [opts.mcpAllowlistPath] - absolute path to the operator MCP allowlist (im-mcp.json); undefined = MCP off
 * @returns {{sendPrompt, interrupt, isSessionAvailable, isStreaming, getReplyText, getLiveText, resetLiveText, getTurnUsage, dispose, session}}
 */
export async function createPiHarness({
  platformId: _platformId, // accepted for contract symmetry; not currently read (worker id comes via workDir/agentDir)
  workDir,
  agentDir,
  appendSystemPrompt,
  skillPaths = [],
  modelsConfig,
  onTurnEnd,
  onQueryError,
  onExtensionNotice = () => {},
  mcpAllowlistPath, // absolute path to the operator MCP allowlist (im-mcp.json); undefined = MCP off
  _pi = realPi, // test seam: inject a fake Pi module (avoids the experimental mock.module flag)
}) {
  const { createAgentSession, SessionManager, DefaultResourceLoader, SettingsManager, ModelRuntime } = _pi;
  // ── models.json / auth.json / settings.json: regenerate on every boot (overwrite, not inherit) ──
  mkdirSync(agentDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(agentDir, 'models.json'), JSON.stringify(modelsConfig), { mode: 0o600 });
  // Anti prompt-injection: Pi's resource loader auto-loads agentDir/SYSTEM.md and
  // agentDir/APPEND_SYSTEM.md WITHOUT a trust check (discoverSystemPromptFile /
  // discoverAppendSystemPromptFile). The agentDir lives next to the agent's cwd, so a model could
  // plant a persistent injected system prompt via bash across restarts. Remove both on every boot;
  // the personality comes only from the managed appendSystemPrompt override below.
  for (const f of ['SYSTEM.md', 'APPEND_SYSTEM.md']) {
    try { rmSync(join(agentDir, f), { force: true }); } catch { /* best-effort */ }
  }
  // Force-reset auth.json to an empty store. Pi's stored credential (auth.json) outranks
  // models.json's apiKey, so a stale/hand-placed real key would override the loopback placeholder
  // and re-break process isolation. Writing '{}' guarantees the placeholder is used.
  writeFileSync(join(agentDir, 'auth.json'), '{}', { mode: 0o600 });
  // settings: compaction + retry tuning (note: Pi's retry schema key is baseDelayMs, not baseDelay)
  const settingsPath = join(agentDir, 'settings.json');
  writeFileSync(settingsPath, JSON.stringify({
    compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
    retry: { enabled: true, maxRetries: 3, baseDelayMs: 2000 },
  }), { mode: 0o600 });

  const settingsManager = SettingsManager.create(workDir, agentDir, { projectTrusted: false });
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, 'auth.json'),
    modelsPath: join(agentDir, 'models.json'),
    refreshOnCreate: false,
    allowModelNetwork: false,
  });

  // Resolve the model: pick the first available model from models.json
  const providerIds = Object.keys(modelsConfig.providers || {});
  const firstProvider = providerIds[0];
  const firstModelId = modelsConfig.providers[firstProvider]?.models?.[0]?.id;
  if (!firstProvider || !firstModelId) {
    throw new Error(`[pi-harness] models.json has no providers/models — check pi-models.js generation`);
  }
  const model = modelRuntime.getModel(firstProvider, firstModelId);
  if (!model) {
    throw new Error(`[pi-harness] ModelRuntime.getModel("${firstProvider}", "${firstModelId}") returned null — models.json may be malformed`);
  }

  // ── MCP allowlist plan (operator-managed file; undefined path = MCP off) ──
  const mcpPlan = mcpAllowlistPath
    ? buildMcpPlan({
      allowlistPath: mcpAllowlistPath,
      readSecret: readSecretOr,
      onError: (src, err) => { try { onExtensionNotice({ source: src, error: err }); } catch { /* noop */ } },
    })
    : { enabled: false, servers: [], errors: [], toolAllowlist: null };

  // ── guard extension factory (with the MCP per-server tool allowlist) ──
  const guardFactory = createPiGuard({ workDir, mcpToolAllowlist: mcpPlan.toolAllowlist });

  // ── compaction extension factory (IM-aware summary template) ──
  const compactFactory = createPiCompactExtension({
    serializeConversation: _pi.serializeConversation,
    convertToLlm: _pi.convertToLlm,
    fallbackModel: model,
    onError: (src, err) => { try { onExtensionNotice({ source: src, error: err }); } catch { /* noop */ } },
  });

  // ── MCP extension factory (null when disabled / SDK lacks createMcpExtension) ──
  const mcpFactory = createMcpExtensionFactory({
    _pi,
    plan: mcpPlan,
    logPath: join(agentDir, 'pi-mcp.log'),
  });
  const extensionFactories = [guardFactory, compactFactory];
  if (mcpFactory) extensionFactories.push(mcpFactory);

  // ── resource loader: personality + skills + guard + compaction (+ MCP), disable all user/project auto-loading ──
  const loader = new DefaultResourceLoader({
    cwd: workDir,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    // Ignore the discovered base (agentDir SYSTEM.md/APPEND_SYSTEM.md are untrusted); only the
    // managed personality text is appended. Empty personality contributes nothing.
    appendSystemPromptOverride: () => (appendSystemPrompt ? [appendSystemPrompt] : []),
    additionalSkillPaths: skillPaths,
    extensionFactories,
  });
  await loader.reload({ resolveProjectTrust: () => false });

  // ── create session (in-memory: fresh per worker, resident multi-turn — same as today) ──
  // Pass settingsManager explicitly so the untrusted projectTrusted:false holds — otherwise
  // createAgentSession falls back to a default SettingsManager (projectTrusted:true) that would
  // read the model-writable <workDir>/.pi/settings.json.
  const { session, extensionsResult } = await createAgentSession({
    cwd: workDir,
    agentDir,
    modelRuntime,
    model,
    resourceLoader: loader,
    settingsManager,
    sessionManager: SessionManager.inMemory(),
  });

  // ── guard survival assertion: fail-fast if guard not loaded ──
  const guardLoaded = typeof session.hasExtensionHandlers === 'function' && session.hasExtensionHandlers('tool_call');
  if (!guardLoaded) {
    session.dispose();
    throw new Error(`[pi-harness] FATAL: guard extension failed to load (hasExtensionHandlers("tool_call")=false). Worker refuses to start without the deny layer. Errors: ${JSON.stringify(extensionsResult.errors)}`);
  }

  // ── state machine ──
  const state = {
    busy: false,
    runStarted: false,
    liveText: '',
    lastResultText: null,   // authoritative reply of the last settled turn (getLastAssistantText fallback)
    turnToken: 0,
    settleTimer: null,
    abortTimer: null,
    disposed: false,
    turnUsageBaseline: null, // cumulative usage snapshot taken at turn start (sendPrompt)
    lastTurnUsage: null,     // per-turn usage diff of the last settled turn ({inputTokens, outputTokens, costUSD})
    // liveText shaping (B): the \n\n separator between assistant messages is added LAZILY, on the
    // first text_delta of the new message, so a tool-call-only message (no text) leaves no blank gap.
    pendingBoundary: false,   // an assistant message started while liveText was non-empty; separator owed
    // NOTE (retry de-dup — known limitation): an auto-retried attempt re-streams its assistant text,
    // so a failed attempt's partial fragment can appear in liveText alongside the retry's text. We do
    // NOT truncate on retry: Pi's failure handling emits a synthetic EMPTY assistant message_start
    // between the partial text and agent_end{willRetry}, and the overflow-retry path signals via
    // compaction_end, so there is no reliable event-driven point to snapshot the pre-failure length
    // (verified against Pi 1.7.0). The authoritative fallback (getLastAssistantText) is unaffected;
    // this only shows as a transient duplicated fragment in the live card, which finalize overwrites.
  };

  function clearSettleTimer() {
    if (state.settleTimer) { clearTimeout(state.settleTimer); state.settleTimer = null; }
  }
  function clearAbortTimer() {
    if (state.abortTimer) { clearTimeout(state.abortTimer); state.abortTimer = null; }
  }

  // Read the session-cumulative usage totals. `input` folds in cacheRead+cacheWrite so the displayed
  // input reflects the real prompt size on cached turns. getSessionStats() is sync and aggregates the
  // whole session; the per-turn figure is the diff against the baseline snapshot taken in sendPrompt.
  // Returns null when unavailable so we never report lifetime totals by mistake.
  function readUsageTotals() {
    try {
      const s = session.getSessionStats?.();
      if (!s || !s.tokens) return null;
      const input = (Number(s.tokens.input) || 0) + (Number(s.tokens.cacheRead) || 0) + (Number(s.tokens.cacheWrite) || 0);
      return { input, output: Number(s.tokens.output) || 0, cost: Number(s.cost) || 0 };
    } catch (err) { reportSwallowed('pi-harness.getSessionStats', err); return null; }
  }

  function armSettleWatchdog() {
    clearSettleTimer();
    state.settleTimer = setTimeout(() => {
      reportSwallowed('pi-harness.settle-watchdog', new Error(`[pi-harness] settle watchdog fired after ${SETTLE_WATCHDOG_MS}ms — forcing busy=false`));
      settle(null, true);
    }, SETTLE_WATCHDOG_MS);
    if (state.settleTimer.unref) state.settleTimer.unref();
  }

  // Abort watchdog: after interrupt(), if Pi never emits agent_settled, force-settle so the
  // single-flight slot is not wedged until the 120s settle watchdog.
  function armAbortWatchdog() {
    clearAbortTimer();
    state.abortTimer = setTimeout(() => {
      if (!state.busy) return;
      reportSwallowed('pi-harness.abort-watchdog', new Error(`[pi-harness] abort watchdog fired after ${ABORT_WATCHDOG_MS}ms — no agent_settled after abort; forcing settle`));
      settle(null, true);
    }, ABORT_WATCHDOG_MS);
    if (state.abortTimer.unref) state.abortTimer.unref();
  }

  function settle(resultText, aborted) {
    if (!state.busy) return; // already settled (e.g. watchdog fired first)
    clearSettleTimer();
    clearAbortTimer();
    state.busy = false;
    state.runStarted = false;
    // Per-turn usage: diff the cumulative totals against the turn-start baseline. Clamp to >=0
    // (compaction/branch_summary usage inside a turn can skew the diff; we accept and floor it).
    try {
      const end = readUsageTotals();
      const base = state.turnUsageBaseline;
      state.turnUsageBaseline = null;
      if (end && base) {
        state.lastTurnUsage = {
          inputTokens: Math.max(0, end.input - base.input),
          outputTokens: Math.max(0, end.output - base.output),
          costUSD: Math.max(0, end.cost - base.cost),
        };
      }
    } catch (err) { reportSwallowed('pi-harness.turn-usage', err); state.lastTurnUsage = null; }
    let text = null;
    if (!aborted) {
      try { text = resultText ?? session.getLastAssistantText() ?? null; }
      catch (err) { reportSwallowed('pi-harness.getLastAssistantText', err); text = resultText ?? null; }
      // Keep the authoritative text as the fallback for getReplyText() when liveText is empty.
      if (text) state.lastResultText = text;
    }
    try { onTurnEnd({ resultText: text, aborted }); }
    catch (err) { reportSwallowed('pi-harness.onTurnEnd', err); }
  }

  // Subscribe to session events
  const unsub = session.subscribe(ev => {
    try {
      switch (ev.type) {
        case 'message_update': {
          const ame = ev.assistantMessageEvent;
          if (!ame) break;
          if (ame.type === 'text_delta' && typeof ame.delta === 'string') {
            // Lazy separator: a boundary was owed by the previous assistant message — emit it now,
            // only because this message actually produced text (a tool-only message never does).
            if (state.pendingBoundary && state.liveText.length > 0) state.liveText += '\n\n';
            state.pendingBoundary = false;
            state.liveText += ame.delta;
          }
          break;
        }
        case 'message_start': {
          if (ev.message?.role === 'assistant') {
            // Owe a separator if prior text exists (materialized lazily on the first text_delta).
            state.pendingBoundary = state.liveText.length > 0;
          }
          if (!state.runStarted && (ev.message?.role === 'assistant' || ev.message?.role === 'user')) {
            state.runStarted = true;
          }
          break;
        }
        case 'agent_settled': {
          settle(null, !!ev.aborted);
          break;
        }
      }
    } catch (err) {
      reportSwallowed('pi-harness.event-handler', err);
    }
  });

  // ── bind extensions (REQUIRED) ──
  // `session_start` — where the compaction + MCP extensions activate and MCP connects — fires only
  // inside bindExtensions(). Without this call the factories load but never start. The uiContext
  // stubs keep headless problem reports (ctx.ui.notify) observable via onExtensionNotice instead of
  // vanishing into a no-op; mode 'print' matches the non-interactive IM worker.
  const extensionUiContext = {
    notify: (message, level) => { try { onExtensionNotice({ source: 'pi-ui', level, message: String(message) }); } catch { /* noop */ } },
    select: async () => undefined,
    confirm: async () => false,
    input: async () => undefined,
    editor: async () => undefined,
    custom: async () => undefined,
  };
  try {
    await session.bindExtensions({
      mode: 'print',
      uiContext: extensionUiContext,
      onError: (e) => { try { onExtensionNotice({ source: 'pi-extension', error: e }); } catch { /* noop */ } },
    });
  } catch (err) {
    try { session.dispose(); } catch { /* noop */ }
    throw new Error(`[pi-harness] bindExtensions failed: ${err?.message || err}`);
  }

  // ── deps contract for im-bridge-core ──

  function sendPrompt(text, cb) {
    if (state.disposed || state.busy) { cb?.(false); return; }
    state.busy = true;
    state.turnToken++;
    state.runStarted = false;
    state.lastResultText = null; // a new turn clears the previous authoritative fallback
    state.lastTurnUsage = null;  // a new turn clears the previous per-turn usage
    state.turnUsageBaseline = readUsageTotals(); // baseline for this turn's usage diff
    armSettleWatchdog();
    let p;
    try { p = session.prompt(text, { expandPromptTemplates: false }); }
    catch (e) {
      reportSwallowed('pi-harness.prompt-sync-throw', e);
      try { onQueryError?.(`prompt threw: ${e?.message || e}`); } catch (err) { reportSwallowed('pi-harness.onQueryError', err); }
      settle(null, true);
      cb?.(false);
      return;
    }
    Promise.resolve(p).then(
      () => { cb?.(true); },
      (err) => {
        reportSwallowed('pi-harness.prompt-reject', err);
        try { onQueryError?.(`prompt rejected: ${err?.message || err}`); } catch (e2) { reportSwallowed('pi-harness.onQueryError', e2); }
        // pre-run rejection (no agent_start fired): settle immediately
        if (!state.runStarted) { settle(null, true); }
        cb?.(false);
      },
    );
  }

  function interrupt() {
    try {
      const p = session.abort();
      Promise.resolve(p).catch((err) => reportSwallowed('pi-harness.abort', err));
    } catch (err) { reportSwallowed('pi-harness.abort-throw', err); }
    // busy stays true until agent_settled — prevents /stop race. But if Pi never settles after
    // abort, the abort watchdog force-settles so the single-flight slot is not wedged.
    if (state.busy) armAbortWatchdog();
  }

  function isSessionAvailable() {
    return !state.disposed && !!session;
  }

  function isStreaming() {
    return state.busy || (typeof session.isStreaming === 'boolean' ? session.isStreaming : false);
  }

  function getReplyText() {
    // Live text is preferred; the last settled turn's authoritative text is the fallback when a
    // turn produced no text_delta (non-streaming endpoint, retry collapse, tool-only turn).
    return state.liveText || state.lastResultText || '';
  }

  function getTurnUsage() {
    return state.lastTurnUsage;
  }

  function getLiveText() {
    return state.liveText;
  }

  function resetLiveText() {
    state.liveText = '';
    state.pendingBoundary = false;
  }

  function dispose() {
    if (state.disposed) return;
    state.disposed = true;
    clearSettleTimer();
    clearAbortTimer();
    try { unsub(); } catch { /* best-effort */ }
    try { session.dispose(); } catch (err) { reportSwallowed('pi-harness.dispose', err); }
  }

  return {
    sendPrompt, interrupt, isSessionAvailable, isStreaming,
    getReplyText, getLiveText, resetLiveText, getTurnUsage,
    dispose, session,
  };
}

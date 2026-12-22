/**
 * context-compaction-wiring.test.js — source-anchor contract for the web-side compaction wiring.
 *
 * Pure-logic behaviour lives in context-compaction.test.js; this pins the JSX/WS integration seams
 * that a unit test of the utils module cannot see (a dropped prop, a removed menu row, or a missing
 * WS branch would silently disable the feature without failing any logic test).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const chatView = readFileSync(join(SRC, 'components', 'chat', 'ChatView.jsx'), 'utf8');
const chatInputBar = readFileSync(join(SRC, 'components', 'chat', 'ChatInputBar.jsx'), 'utf8');
const terminalPanel = readFileSync(join(SRC, 'components', 'terminal', 'TerminalPanel.jsx'), 'utf8');
const app = readFileSync(join(SRC, 'App.jsx'), 'utf8');
const mobile = readFileSync(join(SRC, 'Mobile.jsx'), 'utf8');
const appHeader = readFileSync(join(SRC, 'components', 'dashboard', 'AppHeader.jsx'), 'utf8');
const liveTagPopover = readFileSync(join(SRC, 'components', 'dashboard', 'LiveTagPopover.jsx'), 'utf8');

describe('menu entries open the compaction settings modal', () => {
  it('ChatInputBar (desktop cascade + mobile flat) both wire onOpenCompactionSettings', () => {
    assert.match(chatInputBar, /onOpenCompactionSettings/, 'ChatInputBar accepts the prop');
    // desktop cascade row + mobile flat row both render the menu item label
    const rows = chatInputBar.match(/ui\.contextCompaction\.menuItem/g) || [];
    assert.ok(rows.length >= 2, 'menu label rendered in desktop + mobile menu');
    assert.match(chatInputBar, /CompressIcon/, 'CompressIcon used');
  });
  it('TerminalPanel quick-settings menu has a compaction row opening its modal', () => {
    assert.match(terminalPanel, /CompactionSettingsModal/, 'TerminalPanel hosts the modal');
    assert.match(terminalPanel, /compactionModalVisible: true/, 'menu row opens the modal');
    assert.match(terminalPanel, /ui\.contextCompaction\.menuItem/, 'menu label present');
    assert.match(terminalPanel, /normalizeCompactionConfig\(data\.contextCompaction\)/, 'loads contextCompaction prefs');
  });
});

describe('compaction rules save through the scoped-aware updater (forkable per-project preference)', () => {
  it('ChatView modal onSave uses onUpdatePreferences, never the removed machine-global updater', () => {
    assert.match(chatView, /onSave=\{\(payload\) => \{ const fn = this\.props\.onUpdatePreferences;/, 'scoped-aware save');
    assert.ok(!/onUpdateGlobalPreferences/.test(chatView), 'no leftover machine-global updater in ChatView');
  });
  it('TerminalPanel modal onSave uses onUpdatePreferences, never the removed machine-global updater', () => {
    assert.match(terminalPanel, /onSave=\{\(payload\) => \{ const fn = this\.props\.onUpdatePreferences;/, 'scoped-aware save');
    assert.ok(!/onUpdateGlobalPreferences/.test(terminalPanel), 'no leftover machine-global updater in TerminalPanel');
  });
});

describe('ChatView trigger + confirm + inject wiring', () => {
  it('loads + normalizes contextCompaction prefs and resets the state machine on change', () => {
    assert.match(chatView, /normalizeCompactionConfig\(data\.contextCompaction\)/, 'config normalized');
    assert.match(chatView, /configSignature/, 'config signature tracked for reset');
  });
  it('compaction config loads even when Agent Teams is disabled (not gated by the experiment flag)', () => {
    // regression guard: the compaction read must run BEFORE the `if (!agentTeamEnabled) return;`
    // early-return, otherwise the trigger chain silently no-ops under the default config.
    const loadStart = chatView.indexOf('_loadPresets()');
    const normalizeIdx = chatView.indexOf('normalizeCompactionConfig(data.contextCompaction)', loadStart);
    const gateIdx = chatView.indexOf("if (!agentTeamEnabled)", loadStart);
    assert.ok(normalizeIdx > 0 && gateIdx > 0, 'both the normalize call and the agentTeam gate exist');
    assert.ok(normalizeIdx < gateIdx, 'compaction normalize runs before the agentTeam early-return');
  });
  it('subscribes sdk-context-usage / compact-inject-done / context-compaction-injected frames', () => {
    assert.match(chatView, /msg\.type === 'sdk-context-usage'/, 'sdk usage frame branch');
    assert.match(chatView, /msg\.type === 'compact-inject-done'/, 'ack branch');
    assert.match(chatView, /msg\.type === 'context-compaction-injected'/, 'cross-tab broadcast branch');
    // external compaction (sdk-compact) closes the bar + resets counters
    assert.match(chatView, /_onExternalCompaction\(\)/, 'external compaction handler');
  });
  it('drives checkpoints off the turnActive falling edge and resets on the rising edge', () => {
    assert.match(chatView, /prevProps\.turnActive && !this\.props\.turnActive[\s\S]{0,200}_onCompactionTurnEnd/, 'turn-end checkpoint');
    assert.match(chatView, /markTurnStart\(this\._compaction\)/, 'turn-start advances seq');
  });
  it('freshness gate: stale readings (repeated key) never re-evaluate; fresh ones stamp lastCountedKey', () => {
    // The freshness fingerprint is the only guard against acting on an already-evaluated
    // stale snapshot. With consecutiveRequired=1 it is load-bearing: applyCheckpoint is no
    // longer idempotent per reading (two calls with the same reading both pick), so the
    // dedup must live in the ChatView checkpoint path, not in the state machine.
    assert.match(chatView, /reading\.key != null && this\._compaction\.lastCountedKey != null && reading\.key === this\._compaction\.lastCountedKey/,
      'stale check: same reading.key as lastCountedKey is rejected');
    assert.match(chatView, /this\._compaction\.lastCountedKey = reading\.key/,
      'fresh evaluation stamps lastCountedKey for the next round');
    assert.match(chatView, /freshnessWaitMs/,
      'stale path polls up to freshnessWaitMs for a new reading');
  });
  it('sends compact-inject with reqId + frozen anchor + /compact command', () => {
    assert.match(chatView, /type: 'compact-inject'/, 'compact-inject frame');
    assert.match(chatView, /reqId/, 'carries reqId');
    assert.match(chatView, /buildCompactCommand\(item\.script\)/, 'builds /compact command from the item');
  });
  it('renders ContextCompactionBar with busy gating + CompactionSettingsModal', () => {
    assert.match(chatView, /<ContextCompactionBar/, 'confirm bar rendered');
    assert.match(chatView, /busy=\{this\.props\.turnActive \|\| this\.props\.isStreaming\}/, 'confirm disabled while busy');
    assert.match(chatView, /<CompactionSettingsModal/, 'settings modal rendered');
    assert.match(chatView, /onOpenCompactionSettings=\{/, 'feeds ChatInputBar the open handler');
  });
  it('clears compaction timers + pending state on unmount', () => {
    assert.match(chatView, /_clearCompactionCheckpoint\(\)/, 'checkpoint timer cleared');
    assert.match(chatView, /_clearCompactionBarTimer\(\)/, 'bar timer cleared');
    assert.match(chatView, /_clearCompactionAckTimer\(\)/, 'ack timer cleared');
  });
  it('auto execution path passes an anchor (regression: auto must not send without one)', () => {
    // review P0-1: the auto branch once called _dispatchCompaction without anchor → anchor.project
    // threw and was swallowed, so auto never sent. Anchor the call site carries an anchor now.
    assert.match(chatView, /source: 'auto'[\s\S]{0,120}anchor: this\._terminalAnchor\(\)/, 'auto dispatch passes anchor');
    // and the dispatch kernel falls back to the live anchor if any caller omits it.
    assert.match(chatView, /const a = anchor \|\| this\._terminalAnchor\(\)/, 'dispatch falls back to live anchor');
  });

  it('leaves forced compaction to the server and keeps the client idle-only', () => {
    assert.doesNotMatch(chatView, /ForceCompactWatch|_forceCompact|force: true/);
    assert.match(chatView, /_dispatchCompaction = [\s\S]{0,420}if \(this.props.turnActive \|\| this.props.isStreaming\)/);
  });
});

describe('App / Mobile feed ChatView the context usage props', () => {
  it('App.jsx passes contextWindow + contextBarLocked', () => {
    assert.match(app, /contextWindow=\{this\.state\.contextWindow\}/, 'App passes contextWindow');
    assert.match(app, /contextBarLocked=\{this\.state\.contextBarLocked\}/, 'App passes contextBarLocked');
  });
  it('Mobile.jsx passes contextWindow + contextBarLocked', () => {
    assert.match(mobile, /contextWindow=\{this\.state\.contextWindow\}/, 'Mobile passes contextWindow');
    assert.match(mobile, /contextBarLocked=\{this\.state\.contextBarLocked\}/, 'Mobile passes contextBarLocked');
  });
});

describe('compaction watermark shares the blood bar calibrated window (early-show fix)', () => {
  it('AppHeader derives the calibrated window via computeContextUsage and passes it down as contextMaxTokens', () => {
    assert.match(appHeader, /computeContextUsage\(/, 'AppHeader uses the detail variant that returns the denominator');
    assert.ok(!/computeContextPercent\(\{[\s\S]{0,200}lastInputTokens/.test(appHeader), 'no leftover percent-only call in AppHeader');
    assert.match(appHeader, /contextMaxTokens=\{contextUsage\.maxTokens\}/, 'the calibrated window is passed to LiveTagPopover');
  });
  it('LiveTagPopover resolves the line via resolveWatermarkLine against bar.maxTokens / contextMaxTokens', () => {
    assert.match(liveTagPopover, /resolveWatermarkLine\(/, 'single-resolution helper used');
    assert.match(liveTagPopover, /calibratedMaxTokens: contextMaxTokens/, 'fallback denominator is the calibrated window');
    assert.match(liveTagPopover, /barMaxTokens: merged\.bar \? merged\.bar\.maxTokens : null/, 'SDK bar maxTokens takes precedence');
    // Regression pin: the server-reported window must never re-enter the watermark path — that
    // smaller denominator is exactly what showed the line early at ~23% real usage.
    assert.doesNotMatch(liveTagPopover, /context_window_size/, 'server context_window_size no longer feeds the watermark');
  });
});

describe('automatic compaction threshold', () => {
  it('is available in both hosts and persists separately from reminders', () => {
    for (const source of [chatView, terminalPanel]) {
      assert.match(source, /viewProject=\{this\.props\.viewProject\} viewInstance=\{this\.props\.viewInstance\}/);
    }
    const modal = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/components/common/CompactionSettingsModal.jsx'), 'utf8');
    assert.match(modal, /<SettingOutlined/);
    assert.match(modal, /aria-haspopup="dialog"/);
    assert.match(modal, /<Modal title=\{thresholdLabel\} open=\{open && !!editor\}/);
    assert.match(modal, /onOk=\{saveThreshold\}/);
    assert.match(modal, /JSON.stringify\(\{ forceCompactionThreshold: thresholdDraft, projectScoped: editor.projectScoped \}\)/);
    assert.match(modal, /setThresholdDraft\(DEFAULT_FORCE_COMPACTION_THRESHOLD\)/);
  });
});

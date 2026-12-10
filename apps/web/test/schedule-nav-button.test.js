/**
 * schedule-nav-button.test.js — pure-function tests for the scheduleNav helpers plus
 * source anchors for the scheduled-task countdown entry wiring (composer toolbar,
 * terminal toolbar, nav-rail fallback). The hosts are React class components /
 * JSX that can't mount in node:test (no JSX transform in this repo), so wiring is
 * verified by reading the source and asserting the chain is intact.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { pendingTasks, taskPreview, serverClockOffset } from '../src/utils/scheduleNav.js';

const read = (rel) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', rel), 'utf8');
const CHAT_VIEW = read('src/components/chat/ChatView.jsx');
const CHAT_INPUT_BAR = read('src/components/chat/ChatInputBar.jsx');
const MODAL = read('src/components/common/ScheduleTaskModal.jsx');
const NAV_BUTTON = read('src/components/dashboard/ScheduleNavButton.jsx');
const NAV_CSS = read('src/components/dashboard/ScheduleNavButton.module.css');
const QUICK_MENU_ICONS = read('src/components/common/quickMenuIcons.jsx');
const TERMINAL_PANEL = read('src/components/terminal/TerminalPanel.jsx');

// ── pure helpers ────────────────────────────────────────────────────────────

describe('pendingTasks', () => {
  it('keeps only enabled, non-running tasks with a finite nextRunAt', () => {
    const tasks = [
      { id: 'a', enabled: true, nextRunAt: 5000, running: false },   // kept
      { id: 'b', enabled: false, nextRunAt: 1000 },                   // paused — dropped
      { id: 'c', enabled: true, nextRunAt: null },                    // no nextRunAt — dropped
      { id: 'd', enabled: true, nextRunAt: 2000, running: true },     // running — dropped
      { id: 'e', enabled: true, nextRunAt: 3000 },                    // kept
      { id: 'f', enabled: true },                                     // missing nextRunAt — dropped
      { id: 'g', enabled: true, nextRunAt: NaN },                     // non-finite — dropped
    ];
    const out = pendingTasks(tasks);
    assert.deepEqual(out.map((t2) => t2.id), ['e', 'a']);
  });

  it('sorts by nextRunAt ascending', () => {
    const out = pendingTasks([
      { id: 'late', enabled: true, nextRunAt: 9000 },
      { id: 'soon', enabled: true, nextRunAt: 1000 },
      { id: 'mid', enabled: true, nextRunAt: 5000 },
    ]);
    assert.deepEqual(out.map((t2) => t2.id), ['soon', 'mid', 'late']);
  });

  it('returns an empty array for null/undefined/garbage input', () => {
    assert.deepEqual(pendingTasks(null), []);
    assert.deepEqual(pendingTasks(undefined), []);
    assert.deepEqual(pendingTasks('nope'), []);
    assert.deepEqual(pendingTasks([null, undefined, {}]), []);
  });

  it('treats missing enabled as enabled (legacy tasks)', () => {
    const out = pendingTasks([{ id: 'x', nextRunAt: 5000 }]);
    assert.equal(out.length, 1);
  });

  it('does not mutate the input array', () => {
    const input = [
      { id: 'b', enabled: true, nextRunAt: 2000 },
      { id: 'a', enabled: true, nextRunAt: 1000 },
    ];
    const original = [...input];
    pendingTasks(input);
    assert.deepEqual(input, original);
  });

  it('excludes Infinity nextRunAt', () => {
    assert.deepEqual(pendingTasks([{ id: 'x', enabled: true, nextRunAt: Infinity }]), []);
  });
});

describe('taskPreview', () => {
  it('uses promptSummary when present, falls back to prompt', () => {
    assert.equal(taskPreview({ promptSummary: 'sum', prompt: 'full' }), 'sum');
    assert.equal(taskPreview({ prompt: 'full text' }), 'full text');
    assert.equal(taskPreview({ promptSummary: '', prompt: 'full' }), 'full');
  });

  it('takes the first line and truncates to 60 chars', () => {
    assert.equal(taskPreview({ prompt: 'line1\nline2' }), 'line1');
    const long = 'x'.repeat(100);
    assert.equal(taskPreview({ prompt: long }).length, 60);
  });

  it('truncates promptSummary the same way', () => {
    const long = 'y'.repeat(100);
    assert.equal(taskPreview({ promptSummary: long }).length, 60);
    assert.equal(taskPreview({ promptSummary: 'first\nsecond' }), 'first');
  });

  it('falls back to an em dash for empty input', () => {
    assert.equal(taskPreview({}), '—');
    assert.equal(taskPreview(null), '—');
    assert.equal(taskPreview({ prompt: '' }), '—');
  });
});

describe('serverClockOffset', () => {
  it('computes serverTime minus clientNow', () => {
    assert.equal(serverClockOffset(15000, 10000), 5000);
    assert.equal(serverClockOffset(5000, 10000), -5000);
  });

  it('returns 0 when serverTime is missing or non-finite', () => {
    assert.equal(serverClockOffset(undefined), 0);
    assert.equal(serverClockOffset(null), 0);
    assert.equal(serverClockOffset(NaN), 0);
    assert.equal(serverClockOffset('nope'), 0);
  });
});

// ── source anchors ──────────────────────────────────────────────────────────

describe('ScheduleNavButton wiring', () => {
  it('ChatInputBar imports ScheduleNavButton and renders it between prompt-nav and clear-context', () => {
    assert.ok(/import ScheduleNavButton from '\.\.\/dashboard\/ScheduleNavButton'/.test(CHAT_INPUT_BAR), 'imported');
    // Positioned between the prompt-nav Popover and the clear-context Popconfirm — compare
    // index positions of real JSX anchors (a regex over the whole file would false-pass on
    // the `promptNavPopover` token in the function-signature destructuring).
    const promptNavIdx = CHAT_INPUT_BAR.indexOf('{micOnRight && promptNavPopover && (');
    const scheduleIdx = CHAT_INPUT_BAR.indexOf('<ScheduleNavButton');
    const clearIdx = CHAT_INPUT_BAR.indexOf('{!isMobile && onClearContextNow && (');
    assert.ok(promptNavIdx >= 0, 'prompt-nav JSX anchor present');
    assert.ok(scheduleIdx >= 0, 'schedule button rendered');
    assert.ok(clearIdx >= 0, 'clear-context JSX anchor present');
    assert.ok(promptNavIdx < scheduleIdx && scheduleIdx < clearIdx, 'rendered between prompt-nav and clear-context');
  });

  it('ChatInputBar gates the button on scheduleNavProps (project binding), bound to the element', () => {
    // Bound to <ScheduleNavButton so the assertion fails if the gate is removed.
    const gate = CHAT_INPUT_BAR.match(/scheduleNavProps && \(\s*<ScheduleNavButton/);
    assert.ok(gate, 'gate predicate bound to ScheduleNavButton element');
  });

  it('ChatInputBar passes the composer button class and topLeft placement', () => {
    const block = CHAT_INPUT_BAR.slice(CHAT_INPUT_BAR.indexOf('<ScheduleNavButton'));
    assert.ok(/navBtnClass=\{styles\.plusBtn\}/.test(block), 'composer round-button class');
    assert.ok(/popoverPlacement="topLeft"/.test(block), 'topLeft placement (matches prompt-nav neighbour)');
  });

  it('ChatView passes scheduleNavProps (project + instance + onOpenTask) to ChatInputBar, gated on composer hosting', () => {
    const gate = CHAT_VIEW.match(/scheduleNavProps=\{\(this\._useComposerScheduleNav\(\) && this\.props\.cliMode && !this\.props\.isLocalLog && \(this\.props\.viewProject \|\| this\.props\.projectName\)\) \? \{([\s\S]*?)\} : null\}/);
    assert.ok(gate, 'scheduleNavProps gated on composer-host predicate + cliMode + !isLocalLog + project');
    const body = gate[1];
    assert.ok(/project: this\.props\.viewProject \|\| this\.props\.projectName \|\| null/.test(body), 'project passed');
    assert.ok(/instance: this\.props\.viewInstance \|\| null/.test(body), 'instance passed');
    assert.ok(/onOpenTask: \(taskId\) => this\.setState\(\{ scheduleModalVisible: true, scheduleModalTaskId: taskId \}\)/.test(body), 'onOpenTask opens the modal focused on the task');
  });

  it('ChatView keeps a nav-rail fallback when the composer cannot host the entry', () => {
    // Anchor from the opening gate through the end of the element (greedy to the closing
    // `)}` — the element body contains its own `)}` in onOpenTask, so capture generously).
    const gate = CHAT_VIEW.match(/\{!this\._useComposerScheduleNav\(\) && !isMobile && this\.props\.cliMode && !this\.props\.isLocalLog && \(this\.props\.viewProject \|\| this\.props\.projectName\) && \([\s\S]*?<ScheduleNavButton[\s\S]*?navBtnClass=\{styles\.navBtn\}[\s\S]*?\)\}/);
    assert.ok(gate, 'rail fallback with rail button class, gated on !composer-host + desktop + cliMode + !isLocalLog + project');
  });

  it('TerminalPanel hosts the countdown entry in its toolbar while the PTY is shown', () => {
    assert.ok(/import ScheduleNavButton from '\.\.\/dashboard\/ScheduleNavButton'/.test(TERMINAL_PANEL), 'imported');
    const gate = TERMINAL_PANEL.match(/\{this\.props\.viewProject && \([\s\S]*?<ScheduleNavButton[\s\S]*?navBtnClass=\{styles\.toolbarBtn\}[\s\S]*?popoverPlacement="top"[\s\S]*?\)\}/);
    assert.ok(gate, 'terminal toolbar copy with toolbar button class + upward popover, gated on viewProject');
    const body = gate[0];
    assert.ok(/onOpenTask=\{\(taskId\) => this\.setState\(\{ scheduleModalVisible: true, scheduleModalTaskId: taskId \}\)\}/.test(body), 'row click focuses the modal');
  });

  it('TerminalPanel passes initialTaskId to its ScheduleTaskModal and clears it on close', () => {
    assert.ok(/initialTaskId=\{this\.state\.scheduleModalTaskId\}/.test(TERMINAL_PANEL), 'initialTaskId prop passed');
    assert.ok(/scheduleModalVisible: false, scheduleModalTaskId: null/.test(TERMINAL_PANEL), 'onClose clears both');
  });

  it('ChatView passes initialTaskId to ScheduleTaskModal and clears it on close', () => {
    assert.ok(/initialTaskId=\{this\.state\.scheduleModalTaskId\}/.test(CHAT_VIEW), 'initialTaskId prop passed');
    assert.ok(/scheduleModalVisible: false, scheduleModalTaskId: null/.test(CHAT_VIEW), 'onClose clears both');
    // Anchor the state initializer specifically (not just the onClose line).
    assert.ok(/scheduleModalVisible: false,\s*\n\s*scheduleModalTaskId: null/.test(CHAT_VIEW), 'state initialized');
  });

  it('the composer-host predicate is single-sourced in utils/scheduleComposerNav', () => {
    const helper = read('src/utils/scheduleComposerNav.js');
    assert.ok(/export function shouldUseComposerScheduleNav/.test(helper), 'exported predicate');
    assert.ok(/if \(isMobile\) return false/.test(helper), 'mobile excluded');
    assert.ok(/return sdkMode \|\| !terminalVisible/.test(helper), 'composer only when SDK or PTY hidden');
    assert.ok(/import \{ shouldUseComposerScheduleNav \} from '\.\.\/\.\.\/utils\/scheduleComposerNav'/.test(CHAT_VIEW), 'ChatView consumes the shared predicate');
  });
});

describe('ScheduleTaskModal initialTaskId handling', () => {
  it('accepts initialTaskId prop with a null default', () => {
    assert.ok(/initialTaskId = null/.test(MODAL), 'prop default');
  });

  it('has a live initialTaskIdRef so loadTasks never sees a stale value', () => {
    assert.ok(/initialTaskIdRef = useRef\(initialTaskId\)/.test(MODAL), 'ref declared');
    assert.ok(/initialTaskIdRef\.current = initialTaskId/.test(MODAL), 'ref updated per render');
    assert.ok(/initialTaskIdRef\.current/.test(MODAL), 'ref read in loadTasks');
  });

  it('has a one-shot handledInitialIdRef guard against SSE re-runs', () => {
    assert.ok(/handledInitialIdRef = useRef\(null\)/.test(MODAL), 'ref declared');
    assert.ok(/handledInitialIdRef\.current = initialTaskId/.test(MODAL), 'marked after locate');
    assert.ok(/handledInitialIdRef\.current === initialTaskId/.test(MODAL), 'checked before locate');
  });

  it('resets the guard when the modal closes', () => {
    assert.ok(/!open\) \{ handledInitialIdRef\.current = null/.test(MODAL), 'reset on close');
  });

  it('calls handleSelect(target) after marking the guard', () => {
    assert.ok(/handledInitialIdRef\.current = initialTaskId;\s*\n\s*handleSelect\(target\)/.test(MODAL), 'guard then select');
  });

  it('has a rowRefs Map for scrollIntoView', () => {
    assert.ok(/rowRefs = useRef\(new Map\(\)\)/.test(MODAL), 'ref map declared');
    assert.ok(/rowRefs\.current\.set\(task\.id, el\)/.test(MODAL), 'row ref registered');
    assert.ok(/rowRefs\.current\.delete\(task\.id\)/.test(MODAL), 'row ref cleaned up on unmount');
    assert.ok(/rowRefs\.current\.get\(initialTaskId\)\?\.scrollIntoView/.test(MODAL), 'scrolls to located row');
  });

  it('loadTasks prioritizes initialTaskId over tasks[0] via the ref', () => {
    assert.ok(/initialTaskIdRef\.current/.test(MODAL), 'reads ref not prop');
    assert.ok(/tid && \(data\.tasks \|\| \[\]\)\.some\(t2 => t2\.id === tid\)\) return tid/.test(MODAL), 'ref-based priority branch');
  });

  it('locate effect has eslint-disable for handleSelect dep omission', () => {
    assert.ok(/eslint-disable-next-line react-hooks\/exhaustive-deps/.test(MODAL), 'disable comment present');
  });
});

describe('ScheduleNavButton internals', () => {
  it('fetches and subscribes to scheduled task events', () => {
    assert.ok(/api\/scheduled-tasks/.test(NAV_BUTTON), 'fetches list API');
    assert.ok(/subscribeScheduledTasks/.test(NAV_BUTTON), 'subscribes to SSE');
  });

  it('has a stale-project guard on the response', () => {
    assert.ok(/if \(loadProject !== projectRef\.current\) return/.test(NAV_BUTTON), 'project guard');
  });

  it('returns unsubscribe from the SSE effect', () => {
    assert.ok(/return unsub/.test(NAV_BUTTON), 'cleanup returned');
  });

  it('uses destroyOnHidden (not deprecated destroyTooltipOnHide)', () => {
    assert.ok(/destroyOnHidden/.test(NAV_BUTTON), 'destroy on hidden');
    assert.ok(!/destroyTooltipOnHide/.test(NAV_BUTTON), 'no deprecated prop');
  });

  it('drives countdowns via formatCountdownClock + remainingSeconds', () => {
    assert.ok(/formatCountdownClock/.test(NAV_BUTTON), 'format imported');
    assert.ok(/remainingSeconds/.test(NAV_BUTTON), 'remaining imported');
  });

  it('corrects for server clock skew via serverClockOffset', () => {
    assert.ok(/serverClockOffset/.test(NAV_BUTTON), 'offset helper used');
  });

  it('closes the popover when a row is clicked', () => {
    assert.ok(/setOpen\(false\); onOpenTask/.test(NAV_BUTTON), 'closes before opening modal');
  });

  it('renders nothing when there are no pending tasks', () => {
    assert.ok(/if \(pending\.length === 0\) return null/.test(NAV_BUTTON), 'null render guard');
  });

  it('closes popover when the last pending task disappears', () => {
    assert.ok(/pending\.length === 0 && open\) setOpen\(false\)/.test(NAV_BUTTON), 'auto-close on empty');
  });

  it('uses a time-based cooldown for overdue reloads (not a boolean loop)', () => {
    assert.ok(/lastOverdueReloadRef/.test(NAV_BUTTON), 'timestamp ref');
    assert.ok(/OVERDUE_RELOAD_COOLDOWN_MS/.test(NAV_BUTTON), 'cooldown constant');
    // Must NOT have the old boolean pattern that caused the reload storm.
    assert.ok(!/expiredRef/.test(NAV_BUTTON), 'no boolean expiredRef');
  });

  it('tick is gated on open AND pending.length', () => {
    assert.ok(/!open \|\| pending\.length === 0\) return undefined/.test(NAV_BUTTON), 'tick gate');
  });

  it('reports JSON parse failures via reportSwallowed', () => {
    assert.ok(/reportSwallowed\('schedule-nav\.parse'/.test(NAV_BUTTON), 'parse error reported');
  });

  it('has status dot title for accessibility', () => {
    assert.ok(/title=\{t\(`ui\.schedule\.status\.\$\{st\}`\)\}/.test(NAV_BUTTON), 'status dot title');
  });

  it('has aria-haspopup and aria-expanded on the trigger', () => {
    assert.ok(/aria-haspopup="dialog"/.test(NAV_BUTTON), 'haspopup dialog');
    assert.ok(/aria-expanded=\{open\}/.test(NAV_BUTTON), 'expanded');
  });

  it('opens on click as well as hover (keyboard accessible)', () => {
    assert.ok(/trigger=\{\['hover', 'click'\]\}/.test(NAV_BUTTON), 'click trigger');
  });
});

describe('ScheduleNavButton CSS', () => {
  it('has no !important', () => {
    const stripped = NAV_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/!important/.test(stripped), 'no !important outside comments');
  });

  it('has all required classes', () => {
    for (const cls of ['.stPopover', '.stPopoverItem', '.stPopoverTitle', '.stTaskName', '.stCountdown']) {
      assert.ok(NAV_CSS.includes(cls), `${cls} present`);
    }
  });

  it('trigger renders only the host-supplied class (no dead CSS-module lookup)', () => {
    // A styles.<missing> reference would resolve to undefined and land in the DOM as the
    // literal class token "undefined".
    assert.ok(/className=\{navBtnClass \|\| ''\}/.test(NAV_BUTTON), 'only navBtnClass applied');
    assert.ok(!/styles\.stNavBtn/.test(NAV_BUTTON), 'no dead stNavBtn reference');
    assert.ok(!/\.stNavBtn/.test(NAV_CSS), 'no orphaned stNavBtn rule');
  });

  it('has status dot classes for every deriveTaskUiStatus value', () => {
    for (const st of ['active', 'running', 'paused', 'completed', 'error']) {
      assert.ok(NAV_CSS.includes(`.stStatus_${st}`), `.stStatus_${st} present`);
    }
  });

  it('uses --bg-surface for hover (visible against --bg-elevated body)', () => {
    assert.ok(/\.stPopoverItem:hover\s*\{\s*background:\s*var\(--bg-surface\)/.test(NAV_CSS), 'visible hover bg');
  });

  it('lets the host control ScheduleIcon size (no local override)', () => {
    // ScheduleIcon ships its own width/height and the host's button rule (e.g.
    // ChatInputBar's .plusBtn svg) scales it — a local sizing rule would double-specify.
    assert.ok(!/\.stNavBtn svg/.test(NAV_CSS), 'no local icon sizing rule');
    assert.ok(/<svg viewBox="0 0 1024 1024" width="14" height="14"/.test(QUICK_MENU_ICONS), 'ScheduleIcon ships 14x14');
  });

  it('has tabular-nums and min-width for countdown stability', () => {
    assert.ok(/font-variant-numeric:\s*tabular-nums/.test(NAV_CSS), 'tabular-nums');
    assert.ok(/min-width:\s*56px/.test(NAV_CSS), 'countdown min-width');
  });
});

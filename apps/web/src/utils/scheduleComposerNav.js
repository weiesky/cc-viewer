import { isMobile } from '../env.js';

// Whether the scheduled-tasks entry should live inside the chat composer (as a
// round button + hover/click Popover) instead of the left nav rail. Single
// source of truth shared by ChatView (rail fallback gate + composer prop
// wiring) and ChatInputBar (button render) — same split as prompt-nav's
// shouldUseComposerPromptNav, minus the cliMode clause (the schedule gate adds
// cliMode/isLocalLog/project checks of its own at both call sites).
//
// False whenever the composer toolbar cannot render: mobile/pad (the (+) flat
// menu keeps the modal entry there) and --terminal with the PTY shown (the
// composer yields to the terminal, so the rail keeps the alarm entry).
//
// @param {{ sdkMode: boolean, terminalVisible: boolean }} p
// @returns {boolean}
export function shouldUseComposerScheduleNav({ sdkMode, terminalVisible }) {
  if (isMobile) return false;
  return sdkMode || !terminalVisible;
}

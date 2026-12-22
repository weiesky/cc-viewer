// Built-in default compaction rule (non-deletable, but fully editable). normalizeCompactionConfig merges by builtinId after normalization —
// whenever 'default' is missing from the list, it is inserted at the front (so brand-new users and users who deleted it
// both get it), guaranteeing "context compaction" works out of the box and forced compaction always has a usable script.
export const DEFAULT_COMPACTION_ITEM = Object.freeze({
  builtinId: 'default',
  // title is intentionally left empty: the display layer uses t('ui.contextCompaction.builtinDefaultTitle') for i18n on built-in items,
  // so Chinese text is not persisted to preferences.json (otherwise non-Chinese-locale users would see a Chinese rule name).
  title: '',
  script: 'Hand off the current work:\n' +
    '- Keep the latest 20 original user prompts in full at the top; index any earlier prompts.\n' +
    '- Preserve key findings and reports.\n' +
    '- Omit unimportant intermediate queries.\n' +
    '- For lengthy content, include a summary and a local file reference to the full text.\n' +
    '- Prioritize the active task. If unfinished, clearly state its progress and next steps.',
  threshold: Object.freeze({ mode: 'percent', value: 70 }),
  enabled: true,
  executionTiming: 'user',
});

// Independent of the reminder list, including the default rule's enabled flag.
// Absolute thresholds are stored in thousands of tokens, as in reminder rules.
export const DEFAULT_FORCE_COMPACTION_THRESHOLD = Object.freeze({ mode: 'percent', value: 90 });
export const MAX_COMPACTION_TOKENS_K = 10000;

export function isValidForceThreshold(threshold) {
  const { mode, value } = threshold || {};
  return (mode === 'percent' || mode === 'tokens') && Number.isInteger(value) &&
    value >= 1 && value <= (mode === 'tokens' ? MAX_COMPACTION_TOKENS_K : 100);
}

export function normalizeForceThreshold(threshold) {
  if (!isValidForceThreshold(threshold)) return DEFAULT_FORCE_COMPACTION_THRESHOLD;
  return { mode: threshold.mode, value: threshold.value };
}

export function forceThresholdTokens(threshold, contextSize) {
  const { mode, value } = normalizeForceThreshold(threshold);
  return mode === 'tokens' ? value * 1000 : Math.ceil(contextSize * value / 100);
}

/**
 * Assemble the /compact command. Any leading `/compact` tokens already present in the script are stripped first, avoiding `/compact /compact`.
 * Returns a single command starting with `/compact` (newlines inside the script are preserved and injected as a whole via bracketed-paste).
 */
export function buildCompactCommand(script) {
  let s = typeof script === 'string' ? script.trim() : '';
  // Strip leading `/compact` (repeatable, optional whitespace).
  s = s.replace(/^(\s*\/compact\b)+/, '').replace(/^\s+/, '');
  return s ? `/compact ${s}` : '/compact';
}

const CONTINUATION_MARKER = '[cc-viewer:compact-continue]';

export function buildCompactContinuation() {
  return CONTINUATION_MARKER + ' Continue the unfinished task interrupted by context compaction. ' +
    'Follow the latest user instructions. Check existing tool results and current state before acting. ' +
    'Do not repeat completed work or side effects. If the task is already finished, stop.';
}

export function isCompactContinuation(text) {
  return typeof text === 'string' && text.trimStart().startsWith(CONTINUATION_MARKER);
}

/**
 * Final-reply block selection for the IM conversation-record modal.
 *
 * The modal (ImConversationModal.renderSessions) previously rendered only
 * `session.messages` (the per-request wire history). The assistant's final reply
 * text (terminal turn, `stop_reason: 'end_turn'`) does not enter the v2
 * conversation store — the store ingests request wire messages, and the TERMINAL
 * reply is typically not echoed by a later request (the turn already ended), so
 * for the newest turn it lives solely on `session.response.body.content`
 * (carried through by mergeMainAgentSessions). This module picks which of those
 * response blocks need rendering, mirroring ChatView's Last-Response filter
 * (ChatView.jsx:3073-3140) but simplified for a read-only history surface (no
 * interactive Ask/ExitPlanMode cards, all tool_use hidden).
 *
 * No dedup against `session.messages`: in this data path the response is never
 * part of the same session's `messages` (it is the reply to the LAST recorded
 * request, whose wire ends at that request's prompt/tool step), and an in-flight
 * next request carries `response: null`, so the reply cannot already be visible.
 * Always rendering avoids `lrDuplicatesLastAssistant`'s pure-text false positive,
 * which would hide a legitimate reply when two turns produce identical text
 * ("好的" / "Done.") — and here the modal is the ONLY rendering of that reply.
 *
 * Pure functions over plain data — no React/antd/i18n/node imports, statically
 * loadable under node:test.
 */
import { isMergeBlockedEntry } from './sessionMerge.js';

/**
 * Merge-block predicate for the IM conversation-record modal's batch rebuild.
 *
 * Wraps AppBase's `isMergeBlockedEntry(entry, { batch: true })` with one
 * adapter-aware relaxation: the v2 adapter (the modal's only data source) emits
 * in-flight CHECKPOINT placeholders (`_isCheckpoint: true`) whose `body.messages`
 * is the FULL replayed conversation state (adapter.js:515), not a bare delta
 * slice — yet it never stamps `_v3Assembled`/`_syntheticV2`, so the stock
 * predicate would block them anyway. Admitting these known-full carriers keeps a
 * brand-new session's first turn visible mid-turn (instead of an Empty record)
 * and lets the transcript recover after an aborted request (whose orphan delta
 * would otherwise freeze the view); `reconstructEntries` already treats such
 * orphan checkpoints as the authoritative baseline. Delta placeholders (bare
 * slices) stay blocked — those are what collapsed the transcript before.
 *
 * @param {object} entry
 * @returns {boolean} true = skip this entry when merging into sessions.
 */
export function isMergeBlockedForImHistory(entry) {
  if (!entry) return true;
  if (!isMergeBlockedEntry(entry, { batch: true })) return false; // healthy / completed
  // Blocked by the stock predicate — relax only for a known-full checkpoint
  // placeholder with a non-empty full state.
  if (entry.inProgress === true && entry._isCheckpoint === true
    && Array.isArray(entry.body?.messages) && entry.body.messages.length > 0) {
    return false;
  }
  return true;
}

/**
 * Blocks of the LAST session's final reply (`session.response.body.content`)
 * to append after the messages loop, or `[]` when nothing should be added.
 *
 * Filter (mirrors ChatView's Last-Response path):
 *  - hide every tool_use (a read-only history has no interactive cards);
 *  - keep non-empty text (NO isSystemText filter — the LR path deliberately
 *    skips it so a reply that happens to start with a tag is not swallowed);
 *  - keep non-empty thinking only. An empty thinking block ({type:'thinking',
 *    thinking:''}) would be counted by mergeThinkingBlocks as isEmpty and make
 *    ChatMessage render the interactive "enable thinking summaries" button
 *    (ChatMessage.jsx:1250-1273) inside a read-only modal — must be dropped.
 *
 * @param {object} session - a merged session ({ messages, response, ... })
 * @returns {Array} content blocks to render, or [] to render nothing.
 */
export function lastReplyBlocks(session) {
  // body can be null (v3 assembler emits response:{body:null} for a missing resp).
  const respContent = session?.response?.body?.content;
  if (!Array.isArray(respContent)) return [];
  return respContent.filter((b) =>
    (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) ||
    (b?.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()));
}

/**
 * Map an inject error code (server machine code) to the composer toast i18n key.
 * Pure, extracted so the mapping is behavior-testable (source-grep can't pin it).
 * @param {string} code - body.error from POST /api/im/:platform/inject
 * @returns {string} an i18n key under ui.imRecord.*
 */
export function injectErrorKey(code) {
  if (code === 'no_target') return 'ui.imRecord.injectNoTarget';
  if (code === 'not_running' || code === 'worker_not_ready' || code === 'worker_unreachable' || code === 'worker_timeout') {
    return 'ui.imRecord.injectOffline';
  }
  return 'ui.imRecord.injectFailed';
}

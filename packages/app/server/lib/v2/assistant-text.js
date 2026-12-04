/**
 * Pure assistant-text extraction for the external SSE stream.
 *
 * Single rule shared by the live item path and the cold history scanner: keep
 * ONLY the `{"type":"text","text":...}` blocks of an assistant message body —
 * thinking / tool_use / tool_result / redacted_thinking are all dropped. The
 * source of truth is always the per-turn API response body
 * (`responses.jsonl`'s `body`, surfaced live as `item.entry.response.body`),
 * never the request-wire `conversations/**` echo — reading responses only is
 * what makes the text appear exactly once per completed turn.
 */

/** One assistant message `body` → the concatenation of its text blocks.
 *  Multiple text blocks join with a blank line; a single block is byte-exact.
 *  Returns '' for non-assistant bodies, string content, or no usable text. */
export function extractAssistantText(body) {
  if (!body || body.role !== 'assistant' || !Array.isArray(body.content)) return '';
  const parts = [];
  for (const block of body.content) {
    if (block && block.type === 'text' && typeof block.text === 'string' && block.text) {
      parts.push(block.text);
    }
  }
  return parts.join('\n\n');
}

/** A synthesized live item (SessionSynthesizer output) → mainAgent text, or ''.
 *  Gates on the AUTHORITATIVE main-agent flag (`item.isMain` =
 *  journal kind==='main' && !meta.leader, adapter.js:405) — never on the
 *  heuristic `entry.mainAgent`. Placeholder items carry `entry.response ===
 *  null` and yield '' (their text arrives with the completed item). */
export function assistantTextFromItem(item) {
  if (!item || item.isMain !== true) return '';
  const entry = item.entry;
  if (!entry || !entry.response) return '';
  return extractAssistantText(entry.response.body);
}

/** Session identity for BOTH the history scanner's and the live item's dedupe
 *  key. Mirrors the synthesizer's fallback: prefer meta.sessionId, else the
 *  session-dir basename (legacy dirs ARE the bare uuid). Keeping cold and live
 *  on the same fallback rule is what lets (sessionId, seq) dedupe the replay/
 *  live seam without leaking or dropping a turn. */
export function sessionIdentity(meta, basename) {
  return (meta && meta.sessionId) || basename;
}

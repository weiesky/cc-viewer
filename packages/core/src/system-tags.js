/**
 * system-tags.js — shared primitives for stripping strictly paired tag blocks
 * from a piece of text, keeping only the text OUTSIDE the tags. Pure, zero
 * dependency, zero builtin (R8) — usable from both the server bundle and the
 * web bundle via `@ccv/core/system-tags`.
 *
 * Semantics (locked by packages/core/test/system-tags.test.js):
 *
 *   stripPairedTags('<system-reminder>aaa</system-reminder>bbb')  → 'bbb'
 *   stripPairedTags('aaa<foo bar="1">bbb</foo>ccc')              → 'aaaccc'
 *   stripPairedTags('<system-reminder>aaa')                       → '<system-reminder>aaa'  (unclosed → kept)
 *   stripPairedTags('<syst')                                      → '<syst'                  (incomplete → kept)
 *   stripPairedTags('<foo/>')                                     → '<foo/>'                 (self-closing → kept)
 *   stripPairedTags('<a>x<b>y</b>z</a>w')                         → 'w'                      (nested → outer swallows inner)
 *   stripPairedTags('<a>x<a>y</a>z</a>w')                         → 'w'                      (same-name nested → outer wins)
 *   stripPairedTags('<a>x</a>')                                   → ''                       (empty result → caller skips)
 *   stripPairedTags('a < b and c > d')                            → 'a < b and c > d'        (unpaired angle brackets → kept)
 *
 * Rules:
 *  - Tag names are limited to [A-Za-z][A-Za-z0-9_-]* and matched case-insensitively
 *    (consistent with every prior regex implementation in the repo).
 *  - Only STRICTLY PAIRED <tag>…</tag> blocks are removed. An opening tag with no
 *    matching close (truncated / user-typed fragment) and a close tag with no
 *    matching open are both treated as literal text — never deleted. Self-closing
 *    <tag/> is not a pair and is kept verbatim.
 *  - Removed ranges are excised in place (no space is inserted); the caller trims.
 *  - Mis-nested input (<a><b>x</a></b>) pairs each close tag with the nearest
 *    same-name open above it on the stack; deeper unclosed opens in between are
 *    swallowed by that range, so every removed range still has an explicit close.
 *  - Attribute values containing '>' are NOT supported (same limitation as the
 *    regex implementations this replaces; harness chrome tags never take that form).
 */

// group1 '/' → close tag, group2 → tag name, group3 → attributes, group4 '/' → self-closing
const TAG_RE = /<(\/?)([A-Za-z][A-Za-z0-9_-]*)((?:\s[^<>]*?)?)(\/?)>/g;

/**
 * Collect the [start, end) ranges of all strictly paired tag blocks in `text`.
 * When `names` (a Set of lowercase tag names) is given, only pairs of those tags
 * are recorded — every other tag (open/close/self-closing) is treated as literal
 * text and never produces a range. Returns ranges in close-tag order (caller
 * sorts + merges). Internal — not exported.
 */
function pairedTagRanges(text, names) {
  const ranges = [];
  const stack = []; // [{ name, start }] of unmatched open tags (tracked tags only)
  TAG_RE.lastIndex = 0;
  let m;
  while ((m = TAG_RE.exec(text)) !== null) {
    const isClose = m[1] === '/';
    const isSelfClose = m[4] === '/';
    const name = m[2].toLowerCase();
    if (names && !names.has(name)) continue; // untracked tag → literal text
    if (isClose) {
      // Pair with the nearest unmatched open of the same name; deeper unmatched
      // opens above it are swallowed into the range (mis-nesting recovery).
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].name === name) {
          ranges.push([stack[k].start, TAG_RE.lastIndex]);
          stack.length = k; // pop k and everything above it
          break;
        }
      }
      // No matching open → stray close tag, kept as literal text.
    } else if (!isSelfClose) {
      stack.push({ name, start: m.index });
    }
    // Self-closing tags are not pairs — ignored entirely (kept as text).
  }
  return ranges;
}

/**
 * Remove every strictly paired <tag>…</tag> block from `text`, keeping the text
 * outside the tags. Unclosed / incomplete / self-closing tags are kept verbatim.
 * Returns '' for non-string input. The result is NOT trimmed (callers decide).
 *
 * `onlyNames` (optional iterable of tag names) restricts removal to that set —
 * paired blocks of any other tag are kept verbatim (used to strip only harness
 * chrome while preserving user-authored markup, see stripHarnessTags).
 */
export function stripPairedTags(text, onlyNames) {
  if (typeof text !== 'string' || text === '') return '';
  const names = onlyNames ? new Set(Array.from(onlyNames, (n) => String(n).toLowerCase())) : null;
  const ranges = pairedTagRanges(text, names);
  if (ranges.length === 0) return text;
  // Ranges are collected in close-tag order, not start order — sort then merge.
  ranges.sort((a, b) => a[0] - b[0]);
  let out = '';
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start < cursor) continue; // nested inside an already-emitted range — swallowed
    out += text.slice(cursor, start);
    cursor = end;
  }
  out += text.slice(cursor);
  return out;
}

/**
 * Strip only the LEADING paired tag blocks from `text` (plus the whitespace
 * between them and before the remaining body). Mirrors the "strip the harness
 * preamble, keep the prompt body" behavior the spawn-fingerprint join relies on:
 * a tag block that appears after real body text is NOT touched. Returns the
 * remaining text (head-trimmed; tail untouched). Returns '' for non-string input.
 *
 * No-progress contract: if the head of the trimmed text is an opening tag that
 * never closes (or any non-tag text), the input is returned unchanged (head-trimmed)
 * — callers that require a stripped preamble detect "no progress" and handle it.
 *
 * `onlyNames` (optional iterable of tag names) restricts stripping to that set —
 * used to remove only harness-injected chrome while preserving a user-authored
 * leading tag (see stripLeadingHarnessTags).
 */
export function stripLeadingPairedTags(text, onlyNames) {
  if (typeof text !== 'string') return '';
  const names = onlyNames ? new Set(Array.from(onlyNames, (n) => String(n).toLowerCase())) : null;
  let rest = text;
  for (;;) {
    const s = rest.trimStart();
    // Fast path: the head must be a '<' for any opening tag to follow.
    if (s.charCodeAt(0) !== 60 /* '<' */) return s;
    const head = /^<([A-Za-z][A-Za-z0-9_-]*)((?:\s[^<>]*?)?)>/.exec(s);
    if (!head) return s; // close tag / self-closing / not a tag → no progress
    const name = head[1].toLowerCase();
    if (names && !names.has(name)) return s; // head tag not in the allowed chrome set
    // Single forward scan for THIS opening tag's matching close (same-name
    // nesting aware). Total cost across the loop is O(n), not O(K·n).
    const end = scanLeadingBlockEnd(s, name, head[0].length);
    if (end < 0) return s; // unclosed head → no progress, keep verbatim
    rest = s.slice(end);
  }
}

/**
 * Given `s` whose head is an opening tag for `name` whose opening tag ends at
 * offset `from`, return the offset just past its matching close tag, or -1 when
 * unclosed. Self-closing same-name tags do not count toward the depth. One pass.
 */
function scanLeadingBlockEnd(s, name, from) {
  const re = new RegExp(`<(\\/?)${name}((?:\\s[^<>]*?)?)(\\/?)>`, 'gi');
  re.lastIndex = from;
  let depth = 1;
  let m;
  while ((m = re.exec(s)) !== null) {
    const isClose = m[1] === '/';
    const isSelfClose = m[3] === '/';
    if (isClose) {
      depth--;
      if (depth === 0) return re.lastIndex;
    } else if (!isSelfClose) {
      depth++;
    }
  }
  return -1;
}

// Harness-injected chrome tags. These wrap system-generated content (reminders,
// command wrappers, teammate/task notifications, hook output, environment info,
// deferred-tool listings, compaction summaries) — never user-authored prose — so
// they are safe to strip from a preview while a user-authored paired tag (e.g.
// `<task>…</task>`, `<context>…</context>`, `<div>…</div>`) is preserved. Matches
// the union of the prior server whitelist, the web leading-strip whitelist, and
// the tags actually injected into user messages today (available-deferred-tools
// for ToolSearch, previous-summary/custom-instructions/conversation for compaction).
const HARNESS_CHROME_TAGS = [
  'system-reminder', 'local-command-caveat', 'project-reminder',
  'important-instruction-reminders', 'file-modified-reminder', 'todo-reminder',
  'user-prompt-submit-hook', 'local-command-stdout', 'command-name',
  'command-message', 'command-args', 'task-notification', 'environment_details',
  'context', 'teammate-message',
  'available-deferred-tools', 'previous-summary', 'custom-instructions',
  'conversation',
];

/**
 * Strip every strictly paired HARNESS-CHROME tag block from anywhere in `text`,
 * keeping the text outside them — including user-authored markup (`<div>x</div>`)
 * and any non-chrome tag. The overview/extract path uses this so a prompt that
 * shows an HTML/JSX example keeps it, while injected chrome still drops out.
 */
export function stripHarnessTags(text) {
  return stripPairedTags(text, HARNESS_CHROME_TAGS);
}

/**
 * Strip only leading paired HARNESS-CHROME tag blocks. Identical scan to
 * stripLeadingPairedTags but restricted to the chrome whitelist, so a
 * user-authored leading tag is preserved and the prompt prefix/fingerprint stays
 * symmetric with the raw spawn prompt used as the join key.
 */
export function stripLeadingHarnessTags(text) {
  return stripLeadingPairedTags(text, HARNESS_CHROME_TAGS);
}

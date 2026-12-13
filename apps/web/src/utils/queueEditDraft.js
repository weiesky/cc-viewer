// queueEditDraft.js — parse/serialize helpers for re-editing a queued prompt, plus a
// display-only projection (summarizeQueuedPromptForDisplay) for the floating queue bubbles.
//
// A queued item stores ONLY the flattened text the composer produced at enqueue time
// (ChatView.handleInputSend): any staged attachments were injected as quoted absolute-path
// tokens (`"…"`) into that text, and an UltraPlan prompt was assembled as
// `template + "\n\n" + userInput` (buildLocalUltraplan). There is no attachment field and no
// UltraPlan metadata anywhere in the queue pipeline, so re-editing has to recover structure
// from the text alone, then re-flatten on save. This module is that symmetric transform.
//
// Pure module (no React / antd / DOM) so it runs under node:test.
//
// ── Parsing contract (and its documented limits) ──
// Enqueue layout (ChatView.handleInputSend):
//   ordinary : buildQuotePrefix(quotes) + composeOutgoingText(userText, imagePaths)
//              → `> quote…\n\n"img1" "img2" user text`   (paths BEFORE text)
//   slash    : composeOutgoingText keeps the command first → `/cmd … "img1" "img2"`
//   ultraplan: template + "\n\n" + userInput, where userInput itself is
//              `"f1" "f2" prompt` (files first, ultraplanTemplates.js).
// Attachment tokens are therefore an EDGE run of double-quoted absolute paths — a leading run
// for ordinary/ultraplan text, a trailing run for slash commands. We only parse those edges:
// a quoted absolute path buried mid-text is treated as prose, never detached. A leading
// `> …\n\n` block (buildQuotePrefix) is peeled off first and kept as its own field so the save
// path can re-emit it before the body instead of letting the tokens jump ahead of it.
//
// Known limits (accepted, never crash, byte-lossless when chips are left in place):
//   - `isDir` is unrecoverable (the queue text has no type info) → attachments are files.
//   - A lone quoted token is accepted as an attachment only when isAttachmentPath() agrees
//     (upload dir / image ext / persisted cc-viewer images) — a lone quoted absolute path the
//     user typed by hand stays text. A run of ≥2 is accepted wholesale (enqueue never emits a
//     single-token run for prose, and multiple consecutive quoted paths are overwhelmingly
//     attachments).
//   - UltraPlan `none` produces no wrapper → indistinguishable from a plain prompt → plain
//     mode (byte-lossless). A wrapper with no recognizable template prefix (hand-written,
//     seedPlan-prefixed, or a deleted custom expert) falls back to plain mode with the full
//     raw text preserved.

import { ULTRAPLAN_VARIANTS, buildCustomTemplate, buildLocalUltraplan } from './ultraplanTemplates.js';
import { isUltraplanText } from '@ccv/core/contentFilter';
import { composeOutgoingText } from './slashCommandMenu.js';
import { IMAGE_EXTS } from './userImageRefs.js';
import { reportSwallowed } from './errorReport.js';

export const QUEUE_EDIT_MAX_LEN = 20000; // mirrors queue-store MAX_PERSIST_TEXT_LEN

const isAbsPath = (p) => /^(\/|[A-Za-z]:[\\/])/.test(p);
// Enqueue quoting: `"…"` with inner quotes stripped (ChatView.jsx:5192).
const quotePath = (p) => `"${String(p == null ? '' : p).replace(/"/g, '')}"`;

/**
 * Heuristic: is this absolute path one the composer would have staged as an attachment?
 * Covers the cc-viewer upload dirs (incl. the macOS /private realpath and the Windows
 * %TEMP%\cc-viewer-uploads form), the durable per-project images copy, and any image file.
 * Anything else (arbitrary workspace file/dir) only survives as an attachment when it sits
 * inside a multi-token run — a lone one is ambiguous with prose and is left as text.
 */
export function isAttachmentPath(p) {
  if (!p || typeof p !== 'string') return false;
  if (!isAbsPath(p)) return false;
  if (/(?:^|[\\/])cc-viewer-uploads[\\/]/i.test(p)) return true;
  if (/(?:^|[\\/])cc-viewer[\\/].*[\\/]images[\\/]/i.test(p)) return true;
  return IMAGE_EXTS.test(p);
}

/**
 * Split an edge run of double-quoted absolute-path tokens off `body`.
 * @param {string} body
 * @param {'leading'|'trailing'} edge
 * @returns {{ attachments: Array<{path:string,isDir:false}>, text: string }}
 */
export function extractEdgePathTokens(body, edge = 'leading') {
  const out = { attachments: [], text: body == null ? '' : String(body) };
  if (!out.text) return out;
  const tokenRe = /"([^"]*)"/g;
  const matches = [];
  let m;
  while ((m = tokenRe.exec(out.text)) !== null) {
    matches.push({ raw: m[0], inner: m[1], index: m.index, end: m.index + m[0].length });
  }
  if (matches.length === 0) return out;

  const isSep = (s) => s === '' || /^[ \t]+$/.test(s); // enqueue joins tokens with single spaces
  let run = [];
  if (edge === 'leading') {
    for (const tk of matches) {
      const before = out.text.slice(run.length ? run[run.length - 1].end : 0, tk.index);
      if (!isSep(before)) break;
      if (!isAbsPath(tk.inner)) break;
      run.push(tk);
      if (tk.end >= out.text.length || out.text[tk.end] === '\n') break;
    }
  } else {
    for (let i = matches.length - 1; i >= 0; i--) {
      const tk = matches[i];
      const after = out.text.slice(tk.end, run.length ? run[0].index : out.text.length);
      if (!isSep(after)) break;
      if (!isAbsPath(tk.inner)) break;
      run.unshift(tk);
      if (tk.index === 0 || out.text[tk.index - 1] === '\n') break;
    }
  }
  if (run.length === 0) return out;
  // Precision guard: a lone token must additionally look like an attachment; a run of ≥2 is
  // accepted wholesale (consecutive quoted absolute paths are not something prose produces).
  if (run.length === 1 && !isAttachmentPath(run[0].inner)) return out;

  out.attachments = run.map((tk) => ({ path: tk.inner, isDir: false }));
  out.text = edge === 'leading'
    ? out.text.slice(run[run.length - 1].end).replace(/^[ \t]+/, '')
    : out.text.slice(0, run[0].index).replace(/[ \t]+$/, '');
  return out;
}

/** Split off a leading quote block produced by buildQuotePrefix (`> …` lines + `\n\n`). */
function extractLeadingQuoteBlock(body) {
  if (!body || body[0] !== '>') return { quote: '', rest: body || '' };
  const lines = body.split('\n');
  let i = 0;
  // A quote block is `> …` lines; consecutive blocks are joined by a bare `>` divider line
  // (buildQuotePrefix joins blocks with `\n>\n`), which is part of the quote, not a blank line.
  while (i < lines.length && (lines[i] === '>' || lines[i].startsWith('> '))) i++;
  // The quote prefix ends with exactly one blank line before the body. Slice (not join) so the
  // quote keeps its original trailing newline and quote + rest reproduces the input bytes
  // exactly; only `rest` is scanned for attachment tokens.
  if (i < lines.length && lines[i] === '') {
    const nlAfter = (n) => { let idx = -1; for (let k = 0; k <= n; k++) idx = body.indexOf('\n', idx + 1); return idx; };
    const nl = nlAfter(i);
    if (nl < 0) return { quote: '', rest: body }; // quote run trailing the text with no body — treat as text
    const cut = nl + 1; // start of the body, right after the blank line's newline
    return { quote: body.slice(0, cut), rest: body.slice(cut) };
  }
  // A `> ` line NOT followed by a blank line is not an enqueue quote block (those always end
  // `\n\n`) — it is the user's own Markdown prose. Keep the whole text intact (return it all as
  // rest) so quote + rest reproduces the input bytes exactly instead of dropping the newline.
  return { quote: '', rest: body };
}

/** Longest-first so a built-in never shadow-matches a longer custom wrapper. */
function _sortedTemplates(customExperts) {
  const list = [];
  for (const key of Object.keys(ULTRAPLAN_VARIANTS)) {
    list.push({ variant: key, template: ULTRAPLAN_VARIANTS[key], customContent: null });
  }
  for (const e of customExperts || []) {
    const tpl = e && e.content ? buildCustomTemplate(e.content) : '';
    if (tpl) list.push({ variant: 'custom:' + (e.id || ''), template: tpl, customContent: e.content });
  }
  return list.filter((t) => t.template).sort((a, b) => b.template.length - a.template.length);
}

/**
 * Match the leading UltraPlan template wrapper (buildLocalUltraplan output layout:
 * `template + "\n\n" + userInput`). Returns the matched template entry plus the text
 * after the wrapper (join separator already stripped), or null when no known template
 * (built-in or live custom expert) prefixes the text.
 */
function _matchUltraplanTemplate(text, customExperts) {
  for (const t of _sortedTemplates(customExperts)) {
    if (!text.startsWith(t.template)) continue;
    let rest = text.slice(t.template.length);
    if (rest.startsWith('\n\n')) rest = rest.slice(2); // buildLocalUltraplan join separator
    return { template: t, rest };
  }
  return null;
}

/**
 * Parse a queued prompt back into an editable draft.
 * @param {string} rawText the queued item's flattened text
 * @param {{ customExperts?: Array<{id:string,title:string,content:string}> }} [opts]
 * @returns {{
 *   mode: 'plain'|'ultraplan',
 *   text: string,                                  // plain-mode editable text
 *   attachments: Array<{path:string,isDir:false}>, // plain-mode chips
 *   variant?: string,                              // ultraplan tab key
 *   prompt?: string,                               // ultraplan user input
 *   files?: Array<{name:string,path:string}>,      // ultraplan file chips
 *   templateContent?: string,                      // custom snapshot (byte-preserved on save)
 *   quote?: string,                                // leading `> …\n\n` quote block (plain only)
 * }}
 */
export function parseQueuedPromptForEdit(rawText, opts = {}) {
  const customExperts = Array.isArray(opts.customExperts) ? opts.customExperts : [];
  const plain = { mode: 'plain', text: '', attachments: [] };
  if (typeof rawText !== 'string' || !rawText) return plain;
  const text = rawText;

  // UltraPlan: a recognizable template wrapper at index 0.
  if (isUltraplanText(text)) {
    const match = _matchUltraplanTemplate(text, customExperts);
    if (match) {
      const { attachments, text: prompt } = extractEdgePathTokens(match.rest, 'leading');
      return {
        mode: 'ultraplan',
        variant: match.template.variant,
        prompt,
        files: attachments.map((a) => ({ name: _basename(a.path), path: a.path })),
        templateContent: match.template.customContent != null ? match.template.customContent : undefined,
      };
    }
    // Unrecognizable wrapper → plain mode with the raw text intact (lossless).
    return { mode: 'plain', text, attachments: [] };
  }

  // Plain: an optional leading quote block, then an edge run of attachment tokens. The quote
  // block stays in the textarea text so the user can edit or delete it; the save path re-derives
  // it live (see buildEditedQueueText) so an edited/removed quote is never resurrected from a
  // stale snapshot.
  const { quote, rest } = extractLeadingQuoteBlock(text);
  const isSlash = /^\s*\//.test(rest);
  const { attachments, text: bodyRest } = extractEdgePathTokens(rest, isSlash ? 'trailing' : 'leading');
  const combined = quote + bodyRest;
  return { mode: 'plain', text: combined, attachments };
}

/**
 * Display-only projection of a queued prompt for the floating bubble: strips the
 * attachment path tokens and the UltraPlan template wrapper so the bubble can render
 * `[UltraPlan]? [thumb|chip]… cleaned text` instead of the flattened raw string.
 * Pure and byte-safe: never throws, and falls back to the raw text whenever the layout
 * is not recognized (worst case the bubble shows exactly what it shows without this).
 * The edit path (parseQueuedPromptForEdit / buildEditedQueueText) is untouched and
 * stays byte-lossless — this projection only affects what the bubble paints.
 *
 * @param {string} rawText the queued item's flattened text
 * @param {{ customExperts?: Array<{id:string,content:string}> }} [opts]
 * @returns {{ isUltraplan: boolean, body: string,
 *             attachments: Array<{path:string, name:string, isImage:boolean}> }}
 */
export function summarizeQueuedPromptForDisplay(rawText, opts = {}) {
  const asPlain = (body) => ({ isUltraplan: false, body, attachments: [] });
  if (typeof rawText !== 'string' || !rawText) return asPlain('');
  try {
    const customExperts = Array.isArray(opts.customExperts) ? opts.customExperts : [];
    const toDisplay = (atts) => atts.map((a) => {
      const name = _basename(a.path);
      return { path: a.path, name, isImage: IMAGE_EXTS.test(name) };
    });

    // An UltraPlan prompt is produced by buildLocalUltraplan, so its wrapper starts at
    // index 0. isUltraplanText alone also matches the marker mid-text (e.g. quoted
    // prose) — those stay plain and untagged.
    if (/^<system-reminder>/i.test(rawText) && isUltraplanText(rawText)) {
      const match = _matchUltraplanTemplate(rawText, customExperts);
      if (match) {
        const { attachments, text } = extractEdgePathTokens(match.rest, 'leading');
        return { isUltraplan: true, body: text, attachments: toDisplay(attachments) };
      }
      // Unrecognized wrapper (the custom expert was deleted after enqueueing, or a
      // hand-written one): keep the tag and cut at the wrapper's closing tag when the
      // enqueue layout (wrapper + "\n\n" + input) holds; otherwise keep the raw text.
      const close = /<\/system-reminder>(?:\r?\n){2}/i.exec(rawText);
      if (close) {
        const { attachments, text } = extractEdgePathTokens(rawText.slice(close.index + close[0].length), 'leading');
        return { isUltraplan: true, body: text, attachments: toDisplay(attachments) };
      }
      return { isUltraplan: true, body: rawText, attachments: [] };
    }

    // Plain: a leading quote block is preserved verbatim; attachment tokens are a
    // leading run for ordinary prompts and a trailing run for slash commands.
    const { quote, rest } = extractLeadingQuoteBlock(rawText);
    const isSlash = /^\s*\//.test(rest);
    const { attachments, text } = extractEdgePathTokens(rest, isSlash ? 'trailing' : 'leading');
    return { isUltraplan: false, body: quote + text, attachments: toDisplay(attachments) };
  } catch (err) {
    reportSwallowed('queue-summary.display', err);
    return asPlain(rawText);
  }
}

/**
 * Re-flatten an edited draft back into queue text (the symmetric transform).
 * @param {object} draft same shape the modal holds on save:
 *   plain:     { mode:'plain', text, attachments:[{path}] }
 *   ultraplan: { mode:'ultraplan', variant, prompt, files:[{path}], templateContent? }
 * @returns {string} '' when there is nothing to queue (caller blocks save with a toast)
 */
export function buildEditedQueueText(draft) {
  if (!draft || typeof draft !== 'object') return '';
  if (draft.mode === 'ultraplan') {
    const files = Array.isArray(draft.files) ? draft.files : [];
    const filePaths = files.map((f) => quotePath(f && f.path)).filter((q) => q !== '""').join(' ');
    const raw = typeof draft.prompt === 'string' ? draft.prompt.trim() : '';
    const userInput = filePaths ? (raw ? `${filePaths} ${raw}` : filePaths) : raw;
    const variant = typeof draft.variant === 'string' ? draft.variant : 'none';
    if (variant.startsWith('custom:')) {
      // Custom: re-wrap the byte-preserved snapshot (assembleScheduledPrompt parity) so a
      // deleted/edited expert never silently changes — or empties — the queued prompt.
      const wrapped = buildCustomTemplate(draft.templateContent);
      if (!wrapped) return '';
      return userInput ? `${wrapped}\n\n${userInput}` : wrapped;
    }
    if (variant === 'none') return userInput;
    return buildLocalUltraplan(userInput, variant);
  }
  // plain
  const text = typeof draft.text === 'string' ? draft.text : '';
  const attachments = Array.isArray(draft.attachments) ? draft.attachments : [];
  const tokenStr = attachments.map((a) => quotePath(a && a.path)).filter((q) => q !== '""').join(' ');
  // Derive the leading quote block LIVE from the edited text (not a parse-time snapshot), so a
  // user-edited or deleted quote block is honored and never resurrected. The attachment tokens
  // are composed against the body only, keeping the quote ahead of them (enqueue layout).
  const { quote, rest } = extractLeadingQuoteBlock(text);
  const body = rest.trim();
  return quote + composeOutgoingText(body, tokenStr);
}

/**
 * Resolve the template content for a custom UltraPlan variant at save time.
 * The byte-preserved snapshot only applies while the tab is unchanged AND the expert is
 * untouched (deleted, or byte-identical to the snapshot). Switching to a different custom expert
 * wraps with THAT expert's current body, and editing the parsed expert itself wins over the
 * stale snapshot — so a queued prompt is never silently re-wrapped with out-of-date or wrong
 * instructions. Non-custom variants (and a switch to an expert that no longer exists) → undefined.
 *
 * @param {string} variant            e.g. 'custom:<id>' (or a builtin key)
 * @param {object} [opts]
 * @param {string} [opts.parsedVariant]      the variant the draft was parsed from
 * @param {string} [opts.parsedTemplateContent] snapshot captured at parse time
 * @param {Array<{id:string,content:string}>} [opts.customExperts] current experts
 * @returns {string|undefined}
 */
export function resolveCustomTemplateContent(variant, { parsedVariant, parsedTemplateContent, customExperts } = {}) {
  if (typeof variant !== 'string' || !variant.startsWith('custom:')) return undefined;
  const id = variant.slice('custom:'.length);
  const found = (Array.isArray(customExperts) ? customExperts : []).find((e) => e && e.id === id);
  if (variant === parsedVariant && (!found || found.content === parsedTemplateContent)) {
    return parsedTemplateContent; // unchanged tab, expert untouched (or deleted) → snapshot
  }
  return found ? found.content : undefined;
}

function _basename(p) {
  const s = String(p || '');
  const parts = s.split(/[\\/]/);
  return parts[parts.length - 1] || s;
}

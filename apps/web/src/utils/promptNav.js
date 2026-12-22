import { getSlashCommandLabel } from './slashCommandLabels.js';
import { isCcvControlPrompt } from './ccvMarkers.js';
import { classifyUserContent, extractDisplayText, isUltraplanText } from '@ccv/core/contentFilter';
import { extractQueuedPromptWireMessage, queuedPromptDisplayText } from '@ccv/core/queued-prompt';
import { IMAGE_REF_PLACEHOLDER, replaceUserImageRefs } from './userImageRefs.js';

// Whether the "User Prompt Nav" entry should live inside the chat composer (as a button +
// click Popover) instead of the left sidebar avatar. Single source of truth shared by
// ChatView (sidebar gate + composer prop wiring) and ChatInputBar (button render).
//
// True only on desktop-class clients (isMobile=false) in --sdk mode (composer always
// mounted; terminalVisible is the scratch toggle) or in --terminal mode while the PTY
// terminal is hidden (chat-only layout aligned with --sdk). False on mobile/pad
// (Mobile shell has its own prompt-list entry) and false in --terminal with the PTY
// shown (composer yields to the terminal, sidebar keeps the avatar entry).
//
// Note: similar to but NOT identical to ProxyChip's showProxyChip — that predicate also
// excludes isPad and isElectronTab. Do not unify them blindly.
//
// @param {{ isMobile: boolean, sdkMode: boolean, terminalVisible: boolean, cliMode: boolean }} p
// @returns {boolean}
export function shouldUseComposerPromptNav({ isMobile, sdkMode, terminalVisible, cliMode }) {
  // cliMode=false is the read-only log viewer: ChatView early-returns the non-cli branch
  // and never mounts ChatInputBar, so the composer entry cannot render there.
  if (!cliMode) return false;
  if (isMobile) return false;
  return sdkMode || !terminalVisible;
}

// buildPromptNavItems：从「当前可见项」与权威的 mainAgentSessions 计算用户 Prompt 导航的数据项。
// 纯函数（无 React/DOM），渲染留在 ChatView——便于单测覆盖会话边界标记、去重与无 ts 容错。
//
// Besides plain user prompts (role==='user', kind:'prompt'), it also scans each assistant
// bubble's content blocks and surfaces ExitPlanMode (kind:'plan') and AskUserQuestion
// (kind:'ask') cards, interleaved in document (= chronological) order. Both are full-display
// tools, so their bubble is never folded by mergeToolRuns in minimal-chat and always keeps a
// stable top-level visibleIdx that can be scrolled to directly. A user prompt ChatView flagged
// with props.isUltraplan is tagged kind:'ultraplan' so the nav can badge it like the Plan/Ask cards.
//
// @param {Array<{props?:{role?:string,text?:string,content?:Array,timestamp?:string|null}}>} visible 当前渲染项
// @param {Array<{messages?:Array<{_timestamp?:string}>}>} mainAgentSessions 权威会话数组
// @returns {Array<{display:string, visibleIdx:number, timestamp:string|null, sessionIdx:number|null, newSession?:boolean, kind:'prompt'|'plan'|'ask'|'ultraplan'}>}

// Interactive card tools the nav locates (EnterPlanMode is only a mode-entry marker with no
// content, so it is not collected).
const NAV_TOOL_KIND = { ExitPlanMode: 'plan', AskUserQuestion: 'ask' };

// Truncate display text: same 80-char + ellipsis rule as plain prompts.
function truncateDisplay(text) {
  return text.length > 80 ? text.substring(0, 80) + '...' : text;
}

// Image references are kept as a single-char sentinel (swapped for an inline
// SVG icon at render time in the nav list) instead of being stripped outright:
// the nav previously hid the fact that a prompt carried an image. The shared
// replaceUserImageRefs handles image-extension refs (quoted/bare/[Image …]);
// the two inline regexes below are legacy replacements that ALSO catch refs
// whose extension findUserImageRefs rejects (e.g. .heic/.zip), preserving the
// old "remove the marker" behavior for non-decodable uploads so they don't
// leak raw paths. NOTE: non-image uploads therefore show the image glyph in
// the nav but raw text in the log cell / prompts modal — a known, low-impact
// inconsistency kept from the previous strip-first behavior.
function cleanPromptText(raw) {
  return replaceUserImageRefs(raw, IMAGE_REF_PLACEHOLDER)
    .replace(/\[Image(?:\s*#\d+)?(?::?\s*source)?:\s*[^\]]+\]/gi, IMAGE_REF_PLACEHOLDER)
    .replace(/"\/tmp\/cc-viewer-uploads\/[^"]+"/g, IMAGE_REF_PLACEHOLDER)
    .trim();
}

// Shared user-prompt text policy for the nav: clean markers, localize built-in slash commands
// (falling back to the raw text), dedup on the first 100 chars, truncate the display to 80.
// Returns null when the prompt should be skipped (empty after cleaning / duplicate).
function acceptPromptText(raw, seen) {
  const cleaned = cleanPromptText(raw);
  if (!cleaned || isCcvControlPrompt(cleaned)) return null;
  const text = getSlashCommandLabel(cleaned) || cleaned;
  const key = text.substring(0, 100);
  if (seen.has(key)) return null;
  seen.add(key);
  return truncateDisplay(text);
}

// Resolve the session index for an item. An assistant bubble's carrier `props.timestamp` is the
// NEXT request's ts, so a Plan/Ask card sitting at the end of session A would otherwise be filed
// under session B; `props.displayTs` (= _generatedTs, the producer request's ts) is the right key
// (sessionManager.js:56-58). Other roles use the carrier `props.timestamp` (= their own request ts).
function sessionIdxOf(props, tsToSession) {
  const ts = props.role === 'assistant' ? (props.displayTs || props.timestamp) : props.timestamp;
  return (ts != null && tsToSession.has(ts)) ? tsToSession.get(ts) : null;
}

// Extract the nav title for an ExitPlanMode card: the first markdown heading / first non-empty
// line of input.plan. Returns '' when absent — the renderer falls back to a localized label.
function planDisplayOf(input) {
  if (!input || typeof input.plan !== 'string') return '';
  const lines = input.plan.split('\n');
  for (const line of lines) {
    const t = line.replace(/^#+\s*/, '').trim();
    if (t) return truncateDisplay(t);
  }
  return '';
}

// Extract the nav title for an AskUserQuestion card: the first non-empty question text (during
// streaming questions can still be a hollow shell, in which case '' is returned and the
// renderer falls back to a localized label).
function askDisplayOf(input) {
  const qs = input && Array.isArray(input.questions) ? input.questions : [];
  for (const q of qs) {
    const t = q && typeof q.question === 'string' ? q.question.trim() : '';
    if (t) return truncateDisplay(t);
  }
  return '';
}

export function buildPromptNavItems(visible, mainAgentSessions) {
  if (!Array.isArray(visible) || visible.length === 0) return [];

  // 会话分界：用权威的 mainAgentSessions 把每条 prompt 的 _timestamp 映射到所属 session 序号。
  // 不依赖主视图的 <Divider>（其在角色过滤时会被滤掉），保证导航里始终能标出会话边界。
  const sessions = mainAgentSessions || [];
  const tsToSession = new Map();
  for (let si = 0; si < sessions.length; si++) {
    const msgs = sessions[si] && sessions[si].messages;
    if (!Array.isArray(msgs)) continue;
    for (const m of msgs) {
      const ts = m && m._timestamp;
      if (ts != null && !tsToSession.has(ts)) tsToSession.set(ts, si);
    }
  }

  const prompts = [];
  const seen = new Set();
  for (let i = 0; i < visible.length; i++) {
    const props = visible[i] && visible[i].props;
    if (!props) continue;

    // Assistant bubble: scan content for ExitPlanMode / AskUserQuestion card blocks. Each block
    // yields one nav entry (visibleIdx points at the owning bubble, so scrolling lands on it).
    // No dedup here — one entry per block; the render key disambiguates same-bubble duplicates.
    if (props.role === 'assistant') {
      const content = Array.isArray(props.content) ? props.content : null;
      if (!content) continue;
      const sessionIdx = sessionIdxOf(props, tsToSession);
      // displayTs (producer request ts) is the accurate time for the card; carrier timestamp is
      // the next request's ts and can read minutes late (or tip into the next session).
      const cardTs = props.displayTs || props.timestamp || null;
      for (const block of content) {
        if (!block || block.type !== 'tool_use') continue;
        // Object.hasOwn guards against prototype members (block.name = 'constructor'/'toString').
        const kind = Object.hasOwn(NAV_TOOL_KIND, block.name) ? NAV_TOOL_KIND[block.name] : undefined;
        if (!kind) continue;
        const display = kind === 'plan' ? planDisplayOf(block.input) : askDisplayOf(block.input);
        prompts.push({ display, visibleIdx: i, timestamp: cardTs, sessionIdx, kind });
      }
      continue;
    }

    if (props.role !== 'user') continue;
    const raw = props.text || '';
    if (!raw) continue;
    // UltraPlan prompt: ChatView already computed isUltraplan and attached it to the element at
    // render time (the text itself has been stripped of the system-reminder template, so a
    // text-based isUltraplanText check would not match here) — read the prop directly. props.text
    // is the clean task blurb, used as-is for the nav title.
    const isUltra = props.isUltraplan === true;
    // Image-marker cleaning / localized slash-command labels / 100-char dedup / 80-char display.
    const display = acceptPromptText(raw, seen);
    if (display == null) continue;
    // 使用 visible 索引作为定位标识（兼容无 timestamp 的遗留消息）
    const sessionIdx = sessionIdxOf(props, tsToSession);
    prompts.push({ display, visibleIdx: i, timestamp: props.timestamp || null, sessionIdx, kind: isUltra ? 'ultraplan' : 'prompt' });
  }

  // 标记跨 session 的 prompt（其前插入会话分隔线）。session 未知（无 ts）的 prompt 不打断链路。
  let lastSessionIdx = null;
  for (const p of prompts) {
    if (p.sessionIdx == null) continue;
    if (lastSessionIdx != null && p.sessionIdx !== lastSessionIdx) p.newSession = true;
    lastSessionIdx = p.sessionIdx;
  }

  return prompts;
}

// Extract the user-prompt texts a session message renders as bubbles, mirroring ChatView's
// renderSessionMessages branch order. Returns [] when the message contributes no user bubble:
//   - AskUserQuestion replies (SUGGESTION MODE text + tool_result blocks) are skipped entirely;
//   - array content: classifyUserContent splits slash commands and plain text blocks; retry
//     prompts are hidden and "Implement the following plan:" blocks render as plan-prompt
//     (neither is a navigable user prompt). Every non-plan text block of an UltraPlan round
//     keeps the round-level ultraplan tag (ChatView attaches it per bubble);
//   - string content: extractDisplayText recovers the displayable body; retry / plan-prompt
//     strings are skipped; isUltraplanText runs on the raw string (the stripped body would
//     no longer match the marker).
function extractUserPromptTexts(content) {
  const out = [];
  if (Array.isArray(content)) {
    // Tolerate malformed blocks; classifyUserContent assumes block objects.
    const blocks = content.filter((b) => b && typeof b === 'object');
    // AskUserQuestion user reply: suggestion text + tool_result → no user bubble is rendered.
    const suggestionText = blocks.find((b) => b.type === 'text' && /^\[SUGGESTION MODE:/i.test((b.text || '').trim()));
    const toolResults = blocks.filter((b) => b.type === 'tool_result');
    if (suggestionText && toolResults.length > 0) return out;

    const { commands, textBlocks, ultraplan } = classifyUserContent(blocks);
    // Slash commands render as their own user bubbles before the text blocks.
    for (const cmd of commands) out.push({ text: cmd, ultraplan: false });
    for (const block of textBlocks) {
      const text = (block && block.text) || '';
      // Synthetic continue prompt — hidden by ChatView, not a user bubble.
      if (isCcvControlPrompt(text)) continue;
      // Plan-approval prompt renders with role 'plan-prompt', which the nav never collects.
      if (/Implement the following plan:/i.test(text)) continue;
      out.push({ text, ultraplan: ultraplan === true });
    }
    return out;
  }
  if (typeof content === 'string') {
    const text = extractDisplayText(content);
    if (!text || isCcvControlPrompt(text)) return out;
    if (/Implement the following plan:/i.test(text)) return out;
    out.push({ text, ultraplan: isUltraplanText(content) });
  }
  return out;
}

// Build the complete user-prompt navigation index from the authoritative session data rather
// than the rendered (windowed / folded) item list, so prompts outside the visible slice stay
// navigable. Pure data only — no React, no visibleIdx.
//
// Scanning scope mirrors ChatView.buildAllItems:
//   - onlyCurrentSession=true processes only the LAST session (live "current session" mode);
//   - upperBoundTs (session pin, = the start ts of the next hidden session) drops records
//     whose ts is past the bound.
//
// Extraction mirrors the bubbles ChatView renders (renderSessionMessages):
//   - user messages via extractUserPromptTexts (classifyUserContent / extractDisplayText /
//     isCcvControlPrompt / isUltraplanText);
//   - system messages carrying the queued-prompt wire envelope (rendered as user bubbles);
//   - assistant content blocks yielding ExitPlanMode / AskUserQuestion cards (NAV_TOOL_KIND);
//   - session._ccvQueuedPrompts display records, interleaved at their afterIndex positions
//     (same placement ChatView uses).
//
// Timestamps are the ChatView _tsItemMap keys: user/queued prompts use the message
// _timestamp; plan/ask cards use the producer ts (_generatedTs) falling back to the carrier
// _timestamp. Records without a usable ts cannot be scrolled to and are skipped; malformed
// sessions/messages are tolerated and never throw.
//
// @param {Array<{messages?:Array, _ccvQueuedPrompts?:Array}>} mainAgentSessions
// @param {{ onlyCurrentSession?: boolean, upperBoundTs?: string|null }} [options]
// @returns {Array<{ts:string, display:string, sessionIdx:number, newSession:boolean, kind:'prompt'|'plan'|'ask'|'ultraplan'}>}
export function buildFullPromptIndex(mainAgentSessions, { onlyCurrentSession = false, upperBoundTs = null } = {}) {
  const sessions = Array.isArray(mainAgentSessions) ? mainAgentSessions : [];
  if (sessions.length === 0) return [];
  const startSi = onlyCurrentSession ? sessions.length - 1 : 0;
  const bound = (typeof upperBoundTs === 'string' && upperBoundTs) ? upperBoundTs : null;
  // A record is only included when its ts is usable and not past the pin bound.
  const inScope = (ts) => ts != null && ts !== '' && (bound == null || !(ts > bound));

  const out = [];
  const seen = new Set();
  const pushPrompt = (ts, sessionIdx, rawText, kind) => {
    if (typeof rawText !== 'string' || !rawText) return;
    const display = acceptPromptText(rawText, seen);
    if (display == null) return;
    out.push({ ts, display, sessionIdx, newSession: false, kind });
  };

  for (let si = startSi; si < sessions.length; si++) {
    const session = sessions[si];
    if (!session || typeof session !== 'object') continue;
    const messages = Array.isArray(session.messages) ? session.messages : [];
    const queuedPrompts = Array.isArray(session._ccvQueuedPrompts) ? session._ccvQueuedPrompts : [];

    // Queued display records sit after a message index (-1 = before the first message), the
    // same placement renderSessionMessages uses via appendQueuedPrompts.
    const appendQueuedPrompts = (afterIndex) => {
      for (const prompt of queuedPrompts) {
        if (!prompt || prompt.afterIndex !== afterIndex) continue;
        const ts = prompt._timestamp || null;
        if (!inScope(ts)) continue;
        pushPrompt(ts, si, queuedPromptDisplayText(prompt.content), 'prompt');
      }
    };

    appendQueuedPrompts(-1);
    for (let mi = 0; mi < messages.length; mi++) {
      const msg = messages[mi];
      const ts = msg && msg._timestamp;
      // No ts → no _tsItemMap key to scroll to; skip tolerantly. Past the pin bound → hidden.
      // Queued prompts after this index are independent records and still get a chance below.
      if (inScope(ts)) {
        if (msg.role === 'user') {
          for (const { text, ultraplan } of extractUserPromptTexts(msg.content)) {
            pushPrompt(ts, si, text, ultraplan ? 'ultraplan' : 'prompt');
          }
        } else if (msg.role === 'assistant') {
          // Plan/Ask cards keep the producer ts (_generatedTs) so the time label and session
          // attribution match the bubble (the carrier _timestamp is the NEXT request's ts).
          const cardTs = msg._generatedTs || ts;
          const content = Array.isArray(msg.content) ? msg.content : [];
          for (const block of content) {
            if (!block || block.type !== 'tool_use') continue;
            const kind = Object.hasOwn(NAV_TOOL_KIND, block.name) ? NAV_TOOL_KIND[block.name] : undefined;
            if (!kind) continue;
            const display = kind === 'plan' ? planDisplayOf(block.input) : askDisplayOf(block.input);
            out.push({ ts: cardTs, display, sessionIdx: si, newSession: false, kind });
          }
        } else if (msg.role === 'system') {
          // Mid-conversation-system queued prompts render as user bubbles in ChatView.
          const queued = extractQueuedPromptWireMessage(msg);
          if (queued && queued.content) pushPrompt(ts, si, queued.content, 'prompt');
        }
      }
      appendQueuedPrompts(mi);
    }
  }

  // Session boundary flags — same rule as buildPromptNavItems: the first entry of a later
  // session gets newSession; entries are session-scoped so the index is always non-null.
  let lastSessionIdx = null;
  for (const p of out) {
    if (lastSessionIdx != null && p.sessionIdx !== lastSessionIdx) p.newSession = true;
    lastSessionIdx = p.sessionIdx;
  }

  return out;
}

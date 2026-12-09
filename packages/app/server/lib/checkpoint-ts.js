// Positional timestamp seeds for legacy cold-window checkpoints.
//
// A legacy v1 checkpoint carries the whole conversation prefix in body.messages (potentially
// thousands of messages), but those messages are only { role, content } on disk — no per-message
// timestamp. When the client cold-loads a window that starts on such a checkpoint,
// applyBatchEntryTimestamps would stamp every position with the checkpoint's own entry.timestamp,
// collapsing the folded region to one ts (the first user prompt's) — so the prompt nav anchored
// every folded click to the first prompt.
//
// We cannot stamp the messages themselves: client cold-ingest runs _batchSlimChunked BEFORE
// _processEntriesChunked, and slimming empties the first checkpoint's body.messages (keeping only
// _messageCount), so any message-level _timestamp is discarded before reaching the render layer.
// Instead the server replays the entries BEFORE the window, computes the position→ts timeline
// (which entry first carried each message), and splices it onto the window's first mainAgent
// checkpoint as entry-level _tsSeed / _generatedTsSeed. The client's applyBatchEntryTimestamps
// pours these into its positional accumulators — the load-bearing fix.
//
// Boundary conditions (/clear, /compact, _seqEpoch) mirror the client. A prefix predating the log
// (resumed/continued head) has no entry to attribute to → falls back to the first checkpoint's ts
// (same as today, no worse).

import { isPostClearCheckpoint, isCompactContinuation } from '@ccv/core/session-boundary';
import { reportSwallowed } from './error-report.js';

function _regexTs(raw) { const m = raw.match(/"timestamp"\s*:\s*"([^"]+)"/); return m ? m[1] : null; }
function _regexNum(raw, key) { const m = raw.match(new RegExp(`"${key}"\\s*:\\s*(\\d+)`)); return m ? parseInt(m[1], 10) : null; }
function _regexStr(raw, key) { const m = raw.match(new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`)); return m ? m[1] : null; }
function _isCheckpointRawLine(raw) {
  if (/"_isCheckpoint"\s*:\s*true/.test(raw)) return true;
  return !raw.includes('"_deltaFormat"'); // legacy full entry
}
// Mirror the client's isMainAgent exclusions (contentFilter.js) at the raw level: an old log may
// carry mainAgent:true on a sub-agent / teammate request, and the client drops those before they
// reach the accumulator. Counting them here would shift (or, past the big-drop threshold, flatten)
// the whole seed — so a main-looking line carrying any sub/teammate marker is excluded, matching
// the client. KEEP IN SYNC: packages/core/src/contentFilter.js SUBAGENT_*/TEAMMATE_SYSTEM_RE.
const _SUBAGENT_MARK_RE = /cc_is_subagent=true\b|command execution specialist|file search specialist|planning specialist|general-purpose agent|security monitor|performing a web search/i;
const _TEAMMATE_MARK_RE = /"teammate"|running as an agent in a team|Agent Teammate Communication/i;
function _isMainAgentRawLine(raw) {
  if (!(raw.includes('"mainAgent":true') || raw.includes('"mainAgent": true'))) return false;
  if (_TEAMMATE_MARK_RE.test(raw) || _SUBAGENT_MARK_RE.test(raw)) return false;
  return true;
}

/**
 * Summarize one raw line into the fields the timeline needs. Delta entries are regex-only; a
 * full/checkpoint entry is parsed once (its message count + boundary flags need the body).
 *
 * Returns null when the line has no timestamp (nothing to attribute). A mainAgent line whose
 * position count cannot be determined (unparseable body, or a delta missing _totalMessageCount)
 * returns { unusable: true } instead — the caller must ABANDON the whole seed rather than replay
 * a misaligned timeline (better no seed than a wrong one).
 */
function _summarize(raw) {
  const timestamp = _regexTs(raw);
  if (timestamp == null) return null;
  const epoch = _regexStr(raw, '_seqEpoch');
  const userId = _regexStr(raw, 'user_id');
  const mainAgent = _isMainAgentRawLine(raw);
  if (_isCheckpointRawLine(raw)) {
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch (err) {
      // An unparseable main checkpoint's count is unknown — flag it so the seed is abandoned.
      if (mainAgent) reportSwallowed('checkpoint-ts.parse', err);
      return mainAgent ? { unusable: true } : null;
    }
    const messages = parsed && parsed.body && parsed.body.messages;
    const count = Array.isArray(messages) ? messages.length : _regexNum(raw, '_totalMessageCount');
    if (mainAgent && (typeof count !== 'number' || !Number.isInteger(count))) return { unusable: true };
    return {
      timestamp,
      count,
      userId: (parsed && parsed.body && parsed.body.metadata && parsed.body.metadata.user_id) || userId || null,
      _seqEpoch: epoch,
      mainAgent,
      // Pre-computed boundary flags (the content checks need the parsed body). postClear carries
      // only the CONTENT marker here — the "and it got shorter" condition is applied during replay
      // against the live position count (mirroring the client's isPostClearCheckpoint(entry, prevCount)).
      clearMarked: isPostClearCheckpoint(parsed),
      compact: isCompactContinuation(parsed),
    };
  }
  // Delta line: count comes from _totalMessageCount; a main delta missing it is unusable.
  const count = _regexNum(raw, '_totalMessageCount');
  if (mainAgent && (typeof count !== 'number' || !Number.isInteger(count))) return { unusable: true };
  return {
    timestamp,
    count,
    userId,
    _seqEpoch: epoch,
    mainAgent,
    postClear: false,
    compact: false,
  };
}

/**
 * Replay the positional timeline over entry summaries (oldest → newest), mirroring the client's
 * applyBatchEntryTimestamps. Boundary flags must be pre-computed on each summary (postClear /
 * compact) — the summary has no parsed body for the shared predicate to re-derive them.
 * @returns {{ timestamps: (string|null)[], generatedTimestamps: (string|null)[] }}
 */
export function replayPositionalTimeline(entries) {
  let timestamps = [];
  let generatedTimestamps = [];
  let prevMainAgentTs = null;
  let prevUserId = null;
  let prevEpoch = null;
  let currentStableId = null;

  for (const entry of entries) {
    // Only mainAgent entries drive the positional timeline: the client feeds
    // applyBatchEntryTimestamps exclusively with entries whose body recomputes to
    // mainAgent (AppBase gates on isMainAgent), so teammate / sub / misc records must not
    // contribute positions, boundaries, or generatedTs — including them would shift every
    // later position (or, via a big drop / user-id switch, flatten the whole window).
    if (entry.mainAgent !== true) continue;
    if (entry.unusable === true) continue; // flagged by the caller — must not reach here (see inferCheckpointTsSeed)
    const count = entry.count;
    const timestamp = entry.timestamp || null;
    const userId = entry.userId || null;
    const epoch = entry._seqEpoch || null;
    const prevCount = timestamps.length;

    // Post-/clear has two sources: v2/v3 summaries carry `postClear` already adjudicated by the
    // writer (conversation-store, shrink condition included) — trust it directly. v1 summaries
    // carry only the `clearMarked` content marker, which mirrors the client's
    // isPostClearCheckpoint(entry, prevCount): it is a boundary only at the conversation start
    // (prevCount===0) or when the list shrank — a later organic checkpoint still carrying the
    // /clear marker in messages[0] must NOT reset.
    const postClear = entry.postClear === true
      || (entry.clearMarked === true && (prevCount === 0 || count < prevCount));
    const epochChanged = !!(epoch && prevEpoch && epoch !== prevEpoch);
    const bigDrop = prevCount > 0 && count < prevCount * 0.5 && (prevCount - count) > 4;
    const boundary = postClear || epochChanged || (bigDrop && !entry.compact)
      || (prevCount > 0 && prevUserId && userId && userId !== prevUserId);
    const isTransient = boundary && !postClear && !epochChanged && count <= 4 && prevCount > 4 && count < prevCount * 0.5;

    if (boundary && !isTransient) {
      currentStableId = timestamp;
      timestamps = [];
      generatedTimestamps = [];
      prevMainAgentTs = null;
    } else if (currentStableId === null) {
      currentStableId = timestamp;
    } else if (entry.compact && count < timestamps.length) {
      timestamps.length = count;
      generatedTimestamps.length = count;
    }

    for (let j = timestamps.length; j < count; j++) {
      timestamps.push(timestamp);
      generatedTimestamps.push(prevMainAgentTs || null);
    }

    prevUserId = userId;
    prevEpoch = epoch;
    prevMainAgentTs = timestamp;
  }

  return { timestamps, generatedTimestamps };
}

/**
 * Compute the positional seed for a window. `raws` are the dedup-ordered raw lines BEFORE the
 * window plus the window's entries (oldest → newest); the target is the FIRST mainAgent
 * checkpoint at-or-after `startIdx` (the window start). Returns { tsSeed, genTsSeed, targetIdx }
 * or null when there is nothing to seed (no trim / no mainAgent checkpoint target).
 *
 * @param {string[]} raws - all dedup-ordered raw lines (the full Pass-1 map values)
 * @param {number} startIdx - window start index into raws
 */
export function inferCheckpointTsSeed(raws, startIdx) {
  // Find the seed target: the first mainAgent checkpoint within the window.
  let targetIdx = -1;
  for (let i = startIdx; i < raws.length; i++) {
    if (_isMainAgentRawLine(raws[i]) && _isCheckpointRawLine(raws[i])) { targetIdx = i; break; }
  }
  if (targetIdx < 0) return null;

  // Replay the timeline over everything up to and including the target so the target's own tail
  // positions get the previous mainAgent ts as their generatedTs. Abandon the whole seed when any
  // main entry is unusable (unparseable / missing count) — replaying a timeline with a hole would
  // shift every later position, producing a WRONG seed (worse than none).
  const summaries = [];
  for (let i = 0; i <= targetIdx; i++) {
    const s = _summarize(raws[i]);
    if (s && s.unusable === true) return null;
    if (s) summaries.push(s);
  }
  const { timestamps, generatedTimestamps } = replayPositionalTimeline(summaries);
  return { tsSeed: timestamps, genTsSeed: generatedTimestamps, targetIdx };
}

/**
 * Splice the seed arrays into a raw checkpoint line WITHOUT parsing/re-serializing the whole
 * (potentially tens-of-MB) body. Inserts `"_tsSeed":[...],"_generatedTsSeed":[...],` right after
 * the opening brace. Values are ISO strings or null, so no escaping is needed.
 * @param {string} raw
 * @param {(string|null)[]} tsSeed
 * @param {(string|null)[]} genTsSeed
 */
export function spliceSeedIntoRaw(raw, tsSeed, genTsSeed) {
  const encode = (arr) => `[${arr.map((v) => (v == null ? 'null' : JSON.stringify(v))).join(',')}]`;
  const brace = raw.indexOf('{');
  if (brace < 0) return raw;
  return `${raw.slice(0, brace + 1)}"_tsSeed":${encode(tsSeed)},"_generatedTsSeed":${encode(genTsSeed)},${raw.slice(brace + 1)}`;
}

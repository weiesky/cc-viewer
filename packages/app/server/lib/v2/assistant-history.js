/**
 * Cold history scanner for the external assistant-text SSE stream.
 *
 * Replays the mainAgent assistant text of one session / one project from disk,
 * cheaply: it reads ONLY `journal.jsonl` (for the authoritative main-agent
 * gate) and `responses.jsonl` (for the text) — never `conversations/**` or
 * blobs. That is what the cold side of the replay/live seam needs: the live
 * side (V2LiveFeed item listener) gates on `item.isMain`, which is the same
 * rule as `kind==='main' && !meta.leader` used here (adapter.js:405).
 *
 * Frozen shards (`parts/<N>/`) are scanned oldest→newest before the active dir
 * so a rotated session still replays its full history. Torn tail lines are
 * tolerated (a live append that has not flushed its newline yet is simply not
 * a complete record yet — the live listener will emit it once it is).
 */
import { readFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { reportSwallowed } from '../error-report.js';
import { listShards, isSupportedWireFormat } from './layout.js';
import { listSessionDirNames } from './replay.js';
import { iterateJsonlLines } from './jsonl-read.js';
import { extractAssistantText, sessionIdentity } from './assistant-text.js';

const YIELD_EVERY_LINES = 500; // let the event loop breathe on huge histories

function readMeta(sessionDir) {
  try {
    return JSON.parse(readFileSync(join(sessionDir, 'meta.json'), 'utf-8'));
  } catch (err) {
    // A missing/corrupt meta.json is not fatal to the scan (the dir basename is
    // the identity fallback) — but it is never an expected state, so report it.
    if (err && err.code !== 'ENOENT') reportSwallowed('ext-assistant.meta-read', err);
    return null;
  }
}

// iterateJsonlLines (./jsonl-read.js) is the repo-hardened line reader: it never
// builds a whole-file string (issue #129), skips lines at the ~512MiB string cap
// with one reportSwallowed per file, and treats ENOENT as benign. We wrap it in
// an async generator to periodically yield the event loop on huge histories.
async function* iterateLines(filePath) {
  let n = 0;
  for (const line of iterateJsonlLines(filePath)) {
    yield line;
    if (++n % YIELD_EVERY_LINES === 0) await new Promise((r) => setImmediate(r));
  }
}

/** journal.jsonl of one root → Map<seq, ts> for main-agent requests only.
 *  Returns null when the root's wire format is unsupported (caller skips it). */
async function readMainSeqs(journalPath) {
  const mainSeqs = new Map();
  for await (const line of iterateLines(journalPath)) {
    let j;
    try { j = JSON.parse(line); } catch { continue; } // torn tail line — not complete yet
    if (j.ph === 'meta') {
      if (!isSupportedWireFormat(j.wireFormat)) return null;
      continue;
    }
    if (j.ph === 'req' && j.kind === 'main') mainSeqs.set(j.seq, j.ts || '');
  }
  return mainSeqs;
}

/**
 * @param {string} projectDir  LOG_DIR/<project>
 * @returns {Array<{ dir: string, sessionId: string, startTs: string }>}
 * Sessions that can host mainAgent text, oldest first. Teammate sessions
 * (meta.leader) and unsupported/empty dirs are excluded.
 */
export function listProjectSessions(projectDir) {
  const out = [];
  for (const dirName of listSessionDirNames(projectDir)) {
    const dir = join(projectDir, 'sessions', dirName);
    const meta = readMeta(dir);
    if (meta && meta.leader) continue; // teammate session — never a mainAgent host
    if (meta && !isSupportedWireFormat(meta.wireFormat)) continue;
    let journalMtime = '';
    try { journalMtime = statSync(join(dir, 'journal.jsonl')).mtimeMs; } catch { /* no journal yet */ }
    out.push({
      dir,
      sessionId: sessionIdentity(meta, dirName),
      startTs: (meta && meta.startTs) || (journalMtime ? new Date(journalMtime).toISOString() : ''),
    });
  }
  out.sort((a, b) => (a.startTs < b.startTs ? -1 : a.startTs > b.startTs ? 1 : a.dir < b.dir ? -1 : 1));
  return out;
}

/**
 * Async generator over ONE session dir's mainAgent assistant text, in turn
 * order. Yields `{ sessionDir, sessionId, seq, ts, text }`.
 */
export async function* iterateSessionAssistantTexts(sessionDir) {
  const dirName = basename(sessionDir);
  const meta = readMeta(sessionDir);
  if (meta && meta.leader) return; // teammate session
  if (meta && !isSupportedWireFormat(meta.wireFormat)) {
    reportSwallowed('ext-assistant.unsupported-format', new Error(`${dirName}: wireFormat ${meta.wireFormat}`));
    return;
  }
  const sessionId = sessionIdentity(meta, dirName);
  // Frozen shards oldest→newest, then the active dir last. The snapshot is
  // re-taken after the active dir (below) so a shard rotation DURING the scan
  // is caught; re-scanned shards are harmless (the route dedupes by (sid,seq)).
  const roots = [...listShards(sessionDir).map((s) => s.dir), sessionDir];
  for (const root of roots) {
    yield* scanRoot(root, sessionDir, sessionId);
  }
  // Rotation-during-scan catch-up: any shard frozen after the initial snapshot.
  const seen = new Set(roots);
  for (const s of listShards(sessionDir)) {
    if (seen.has(s.dir)) continue;
    yield* scanRoot(s.dir, sessionDir, sessionId);
  }
}

async function* scanRoot(root, sessionDir, sessionId) {
  const mainSeqs = await readMainSeqs(join(root, 'journal.jsonl'));
  if (mainSeqs === null) return; // unsupported wire format in this root
  for await (const line of iterateLines(join(root, 'responses.jsonl'))) {
    const m = /"seq":\s*(\d+)/.exec(line);
    if (!m) continue;
    const seq = Number(m[1]);
    if (!mainSeqs.has(seq)) continue; // not a main-agent turn
    let r;
    try { r = JSON.parse(line); } catch { continue; } // torn tail line
    const text = extractAssistantText(r && r.body);
    if (text) yield { sessionDir, sessionId, seq, ts: mainSeqs.get(seq) || '', text };
  }
}

/**
 * Async generator over a whole project's mainAgent assistant text, ordered by
 * session start time then by turn. (No cross-session global ts merge — that
 * would require holding every turn in memory; per-session ranges are the
 * documented project-level ordering.)
 */
export async function* iterateProjectAssistantTexts(projectDir) {
  for (const s of listProjectSessions(projectDir)) {
    yield* iterateSessionAssistantTexts(s.dir);
  }
}

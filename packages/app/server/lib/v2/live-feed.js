// Wire Format v2 — live feed (S6b): streams v2 session-dir appends to the SSE
// clients, replacing the v1 log-file tail as the live channel.
//
// Architecture (plan 1.2):
// - One incremental cursor per live session dir, built on SessionSynthesizer —
//   the SAME synthesis engine cold reads use, so live emission is
//   byte-identical to a later cold read by construction.
// - Two-level watcher topology: a watcher on `sessions/` sees new session dirs
//   appear (cross-process producers: teammates, IM workers); a per-session-dir
//   watcher sees journal.jsonl / responses.jsonl appends (direct children).
//   Conversation event files live two levels deeper where non-recursive
//   fs.watch cannot see them — but the writer appends the conv line BEFORE the
//   journal line, so the journal append is the tick; the synthesizer's
//   defer/retry covers the rare flush inversion, and a safety poll covers
//   missed events entirely (fs.watch is lossy under load).
// - The leader process's own writer nudges the feed in-process (`tick()`)
//   for zero-latency delivery — the nudge only schedules a cursor read; the
//   DATA always comes from the files, keeping one synthesis path.
//
// Emission: every synthesized item is round-tripped through JSON (protecting
// the synthesizer's internal objects from downstream mutation) and pushed
// through log-watcher's processWatchedEntry pipeline — the same enrichment,
// reconstruction and side-events the v1 tail produced.

import { watch, existsSync, readdirSync, readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { reportSwallowed } from '../../lib/error-report.js';
import { createIncrementalReconstructor } from '@ccv/core/delta-reconstructor';
import { processWatchedEntry, sendEventToClients, sendEventRawToClients } from '../log-watcher.js';
import { filterClientsByInstance } from './view-router.js';
import { SessionSynthesizer } from './adapter.js';
import { isDiscardableSession } from './session-select.js';
import { isForeignLiveOwned } from './session-owner.js';
import { isConvertRunning } from './convert-manager.js';
import { computeCacheLoss } from './meta-rows.js';
import { classifyRequest, withAgentNameSubType } from '@ccv/core/requestType';

const FSWATCH_DEBOUNCE_MS = 80;
const SAFETY_POLL_MS = 5000;
const DEFER_MS = 3000;          // synthesizer park deadline (lagging lines)
const ATTACH_RECENT_MS = 5 * 60 * 1000; // pre-existing dirs considered "live"
const TICK_RETRY_MS = 250;      // in-process tick raced the first queue drain
const TICK_RETRY_MAX = 8;
// Idle cursor eviction: a followed dir whose journal hasn't moved for this
// long is detached, freeing its synthesizer/reconstructor state (a migration
// can promote hundreds of dirs at once — holding all of them pins ~the whole
// project in heap). Re-attach self-heals via the safety poll's mtime-bump
// scan or the leader's tick() (both suppress history on a seen dir).
const IDLE_EVICT_MS = 10 * 60 * 1000;

const READ_CHUNK_BYTES = 8 * 1024 * 1024;
// Node's max string length (~512MiB) — a longer line can never be decoded.
const MAX_LINE_BYTES = 0x1fffffe8;

/** Read newly appended complete lines from a file cursor {path, offset}
 *  (partial-line carry lives on lazily-initialized _pendBufs/_pendBytes/
 *  _skipLine cursor fields). Returns an array of raw line strings (possibly
 *  empty). A file
 *  that shrank (should never happen — v2 files are append-only) returns null
 *  so the caller can rebuild the cursor.
 *
 *  Chunked + byte-level newline split (issue #129 twin): the first attach to
 *  a session seeds from offset 0, so one whole-file read + decode would throw
 *  ERR_STRING_TOO_LONG on an oversized journal and crash-loop the boot path
 *  exactly like the cold-scan crash the streaming reader fixed. The partial
 *  tail line is carried on the cursor as Buffer fragments (never decoded
 *  until its newline lands); a single line past the string cap is skipped
 *  with a report instead of thrown. Exported for tests (chunkBytes seam).
 */
export function readNewLines(cursor, chunkBytes = READ_CHUNK_BYTES, maxLineBytes = MAX_LINE_BYTES) {
  let size;
  try {
    size = statSync(cursor.path).size;
  } catch {
    return []; // not created yet
  }
  // Suppressed-seed cap: while seeding history, read only up to the byte size
  // the feed last observed (cursor._limit). Bytes past it are read live on the
  // follow-up pass. The cap compares BEFORE the shrink check so a file that
  // grew past the cap reads exactly to it (offset === capped size ⇒ no-op);
  // the partial-line carry already tolerates a cap landing mid-line.
  if (cursor._limit != null) size = Math.min(size, cursor._limit);
  if (size < cursor.offset) return null;
  if (size === cursor.offset) return [];
  if (cursor._pendBufs === undefined) {
    cursor._pendBufs = [];
    cursor._pendBytes = 0;
    cursor._skipLine = false;
  }
  const out = [];
  let fd;
  try {
    fd = openSync(cursor.path, 'r');
    const chunk = Buffer.alloc(Math.min(chunkBytes, size - cursor.offset));
    while (cursor.offset < size) {
      const toRead = Math.min(chunk.length, size - cursor.offset);
      const n = readSync(fd, chunk, 0, toRead, cursor.offset);
      if (n === 0) break;
      cursor.offset += n;
      const view = chunk.subarray(0, n);
      let from = 0;
      while (from < n) {
        const nl = view.indexOf(10, from);
        if (nl === -1) {
          if (!cursor._skipLine) {
            const restLen = n - from;
            if (cursor._pendBytes + restLen > maxLineBytes) {
              cursor._skipLine = true;
              cursor._pendBufs = [];
              cursor._pendBytes = 0;
              reportSwallowed('v2-live.read-line-too-long', new Error(`${cursor.path}: line exceeds ${maxLineBytes} bytes — skipped`));
            } else {
              // chunk is reused next readSync — the carried slice must own its bytes
              cursor._pendBufs.push(Buffer.from(view.subarray(from)));
              cursor._pendBytes += restLen;
            }
          }
          break;
        }
        if (cursor._skipLine) {
          cursor._skipLine = false; // the oversized line ends at this newline
        } else {
          const seg = view.subarray(from, nl);
          let text = null;
          try {
            if (cursor._pendBufs.length > 0) {
              cursor._pendBufs.push(seg);
              text = Buffer.concat(cursor._pendBufs).toString('utf-8');
            } else {
              text = seg.toString('utf-8');
            }
          } catch (err) {
            reportSwallowed('v2-live.read-line-too-long', err);
          }
          cursor._pendBufs = [];
          cursor._pendBytes = 0;
          if (text !== null) {
            const t = text.trim();
            if (t) out.push(t);
          }
        }
        from = nl + 1;
      }
    }
  } catch (err) {
    // Deliver what was already parsed; offset only advanced past read bytes,
    // so the next poll resumes from the failure point.
    reportSwallowed('v2-live.read', err);
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* already closed */ } }
  }
  return out;
}

export class V2LiveFeed {
  /**
   * @param {object} opts
   * @param {Array} opts.clients - shared SSE client array (server.js)
   * @param {Function} opts.getClaudePid
   * @param {Function} opts.runParallelHook
   * @param {Function} [opts.notifyStatsWorker] - called with the session dir
   *   after a batch of entries was emitted from it
   * @param {Function} [opts.watchImpl] - fs.watch injection (tests)
   * @param {number} [opts.safetyPollMs] - 0 disables the timer (tests drive
   *   _safetyTick manually)
   * @param {number} [opts.deferMs]
   * @param {number} [opts.idleEvictMs] - 0 disables idle cursor eviction (tests)
   * @param {Function} [opts.now]
   * @param {Function} [opts.isConvertRunningFn] - injection seam (tests)
   * @param {Function} [opts.isForeignLiveOwnedFn] - injection seam (tests):
   *   (dir) => boolean, defaults to session-owner's isForeignLiveOwned
   */
  constructor(opts = {}) {
    this._clients = opts.clients || [];
    this._getClaudePid = opts.getClaudePid || (() => null);
    this._runParallelHook = opts.runParallelHook || (() => Promise.resolve());
    this._notifyStatsWorker = opts.notifyStatsWorker || null;
    this._watchImpl = opts.watchImpl || watch;
    this._safetyPollMs = typeof opts.safetyPollMs === 'number' ? opts.safetyPollMs : SAFETY_POLL_MS;
    this._deferMs = typeof opts.deferMs === 'number' ? opts.deferMs : DEFER_MS;
    this._idleEvictMs = typeof opts.idleEvictMs === 'number' ? opts.idleEvictMs : IDLE_EVICT_MS;
    this._now = opts.now || Date.now;
    this._isConvertRunning = opts.isConvertRunningFn || isConvertRunning;
    // Claim owners are compared against THIS process's pid: the feed must
    // co-reside with its V2Writer in one process (worker_threads would still
    // share the pid; moving the feed into a forked CHILD process would make
    // every own dir look foreign and break single-window live-follow).
    this._isForeignLiveOwned = opts.isForeignLiveOwnedFn || isForeignLiveOwned;
    // Wire v3 (V3.S2): when on, every emitted item ALSO broadcasts a metadata
    // row (v2_requests_delta). Explicit ctor param — this module has no access
    // to the server deps object.
    this._wireV3 = !!opts.wireV3;
    // Per-project view layer (2026-10): this feed's project name + an optional
    // client filter. The server runs ONE feed per project (bound + any viewed);
    // each broadcast must reach only the clients whose viewed project matches
    // THIS feed's project. `clientFilter(clients, project)` returns the subset;
    // the default (no filter) is the legacy broadcast-to-all behavior, so the
    // single-project case is byte-identical.
    this._project = typeof opts.project === 'string' ? opts.project : '';
    this._clientFilter = typeof opts.clientFilter === 'function' ? opts.clientFilter : null;
    this._sessions = new Map(); // dir → cursor bundle
    this._seenDirs = new Map(); // dir → last observed journal mtimeMs (attached or not)
    // dir → { journal, responses, conv: Map<path,size> } — per-file byte sizes
    // captured at the feed's last observation of the dir (initial scan, attach,
    // eviction, safety scan). A suppressed re-attach seeds only UP TO these
    // offsets and reads everything past them live: bytes appended after the
    // last observation (a resumed history session's new turn) are genuinely
    // new, not history the cold-load channel owns. Without this the suppressed
    // seed swallowed them (offset advanced past, never re-read → the new
    // message only reappeared on a cold reload).
    this._seenSizes = new Map();
    this._discardGated = new Set(); // dirs refused by the discard gate — first real attach must NOT suppress history
    this._sessionsRoot = null;
    this._rootWatcher = null;
    this._safetyTimer = null;
    this._startedAt = 0;
    this._active = false;
    // Optional per-item observers (e.g. the external assistant-text stream).
    // Lazily allocated: with no listener the feed only pays one null check in
    // _emitDrained — zero allocation, zero behavior change.
    this._itemListeners = null;
  }

  /** Observe every non-suppressed synthesized item as (sessionDir, item).
   *  Fired in _emitDrained AFTER the suppress/seed early-return, BEFORE the
   *  JSON round-trip clone — listeners receive the synthesizer's pristine item
   *  (same shape as SessionSynthesizer output: {ts, sessionId, seq, phase,
   *  entry, isMain, kind, conv?, evt?, stateRef}). Listener errors are reported
   *  and never disturb the feed or other listeners.
   *  @param {(dir: string, item: object) => void} fn
   *  @returns {() => void} unsubscribe */
  addItemListener(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!this._itemListeners) this._itemListeners = new Set();
    this._itemListeners.add(fn);
    return () => { this._itemListeners?.delete(fn); };
  }

  _notifyItemListeners(dir, item) {
    for (const fn of [...this._itemListeners]) {
      try { fn(dir, item); } catch (err) { reportSwallowed('v2-live.item-listener', err); }
    }
  }

  /** Clients this feed's broadcasts should reach right now: the full list, or
   *  the per-project filtered subset when a filter is installed. */
  _clientsFor() {
    return this._clientFilter ? this._clientFilter(this._clients, this._project) : this._clients;
  }

  /**
   * Instance-scoped variant (multi-instance, 2026-10-06): narrow the per-project clients to
   * those viewing the SAME instance as this session. Two concurrent same-cwd instances share
   * one project feed, so this keeps instance A's entries out of instance B's viewers.
   * Backward compatible: a client with NO `_ccvViewInstance` stamp (the default / legacy /
   * single-instance view) sees every session regardless of `sessionInstance`; a session with
   * no stamped instance (legacy/external) is likewise visible to all.
   *
   * The project half keeps going through `_clientsFor()` (the server's filter
   * closure — not necessarily the pure predicate); only the instance narrowing
   * is delegated to the shared rule (view-router.filterClientsByInstance) so it
   * can never drift from the server-side scoped broadcasts.
   */
  _clientsForInstance(sessionInstance) {
    return filterClientsByInstance(this._clientsFor(), sessionInstance || null);
  }

  /** Begin (or switch to) live-following a project's sessions/ root. */
  start(projectDir) {
    this.stop();
    this._active = true;
    this._startedAt = this._now();
    this._sessionsRoot = join(projectDir, 'sessions');
    this._armRootWatcher();
    this._initialScan();
    if (this._safetyPollMs > 0) {
      this._safetyTimer = setInterval(() => this._safetyTick(), this._safetyPollMs);
    }
  }

  stop() {
    this._active = false;
    if (this._safetyTimer) { clearInterval(this._safetyTimer); this._safetyTimer = null; }
    if (this._rootWatcher) { try { this._rootWatcher.close(); } catch { /* already closed */ } this._rootWatcher = null; }
    for (const cur of this._sessions.values()) this._closeCursor(cur);
    this._sessions.clear();
    this._seenDirs.clear();
    this._seenSizes.clear();
    this._discardGated.clear();
    this._sessionsRoot = null;
  }

  /** In-process nudge from the local V2Writer after an ingest: attach the
   *  session on first sight and schedule a cursor read. Zero-latency path for
   *  the leader's own traffic. The write queue drains asynchronously, so the
   *  very first tick can race the journal's creation — retry briefly (the
   *  per-dir watcher and safety poll are the durable fallbacks). */
  tick(sessionDir, _retries = 0) {
    if (!this._active || !sessionDir) return;
    let cur = this._sessions.get(sessionDir);
    if (!cur) {
      // A dir we have ALREADY seen re-attaching through tick() is an idle
      // eviction (or a watcher loss) resuming — its backlog is history and
      // must be seeded suppressed, or the re-attach replays the whole session
      // through the broadcast path (the exact OOM this module was fixed for).
      // Only a genuinely never-seen dir emits from byte 0.
      cur = this._attach(sessionDir, {
        suppressExisting: this._seenDirs.has(sessionDir),
        suppressUpTo: this._seenSizes.get(sessionDir) || null,
      });
      if (!cur) {
        if (_retries < TICK_RETRY_MAX) {
          setTimeout(() => this.tick(sessionDir, _retries + 1), TICK_RETRY_MS);
        }
        return;
      }
    }
    this._scheduleRead(cur);
  }

  /** True when a session dir is being followed (tests / diagnostics). */
  isFollowing(sessionDir) {
    return this._sessions.has(sessionDir);
  }

  // ── watcher topology ───────────────────────────────────────────────────────

  _armRootWatcher() {
    if (this._rootWatcher || !this._sessionsRoot) return;
    if (!existsSync(this._sessionsRoot)) return; // re-tried by the safety tick
    try {
      const watcher = this._watchImpl(this._sessionsRoot, (eventType, filename) => {
        // A new (or renamed) direct child is potentially a fresh session dir.
        if (!this._active) return;
        if (filename) {
          const dir = join(this._sessionsRoot, filename);
          this._maybeAttachNew(dir);
        } else {
          this._scanRoot();
        }
      });
      watcher.on('error', (err) => {
        reportSwallowed('v2-live.root-watch', err);
        try { watcher.close(); } catch { /* already closed */ }
        if (this._rootWatcher === watcher) this._rootWatcher = null; // safety poll re-arms
      });
      this._rootWatcher = watcher;
    } catch (err) {
      reportSwallowed('v2-live.root-watch', err);
    }
  }

  _initialScan() {
    if (!existsSync(this._sessionsRoot)) return;
    let names = [];
    try {
      names = readdirSync(this._sessionsRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch (err) {
      reportSwallowed('v2-live.scan', err);
      return;
    }
    for (const name of names) {
      const dir = join(this._sessionsRoot, name);
      const mtime = this._journalMtime(dir);
      this._seenDirs.set(dir, mtime);
      // Record the byte watermark NOW (before any attach) so a later suppressed
      // re-attach of this pre-existing dir seeds only up to here and reads any
      // post-observation append live.
      this._seenSizes.set(dir, this._snapshotSizes(dir));
      // Pre-existing dirs with recent activity are live producers that predate
      // this feed (mid-run server start / workspace switch): follow them but
      // suppress their history — the cold reload channel covers it.
      if (mtime > 0 && this._now() - mtime <= ATTACH_RECENT_MS) {
        this._attach(dir, { suppressExisting: true, suppressUpTo: this._seenSizes.get(dir) });
      }
    }
  }

  _scanRoot() {
    if (!existsSync(this._sessionsRoot)) return;
    let names = [];
    try {
      names = readdirSync(this._sessionsRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return;
    }
    for (const name of names) this._maybeAttachNew(join(this._sessionsRoot, name));
  }

  /** Attach a dir first seen after feed start (root watcher / safety scan). */
  _maybeAttachNew(dir) {
    if (this._sessions.has(dir)) return;
    const mtime = this._journalMtime(dir);
    if (mtime === 0) return; // no journal yet — the next event/tick retries
    const seenBefore = this._seenDirs.has(dir);
    this._seenDirs.set(dir, mtime);
    const suppressUpTo = this._seenSizes.get(dir) || this._snapshotSizes(dir);
    this._seenSizes.set(dir, suppressUpTo);
    if (!seenBefore) {
      // Genuinely new session dir: everything in it is new — emit from byte 0
      // when it was born after the feed started, otherwise treat as history.
      // birthtime ≤ 0 (Linux filesystems without btime) must count as new:
      // suppressing would swallow a cross-process session's first entries
      // (review P2).
      const bornAfterStart = (() => {
        try {
          const bt = statSync(dir).birthtimeMs;
          return !(bt > 0) || bt >= this._startedAt - 1000;
        } catch { return true; }
      })();
      this._attach(dir, { suppressExisting: !bornAfterStart, suppressUpTo });
    }
  }

  _journalMtime(dir) {
    try { return statSync(join(dir, 'journal.jsonl')).mtimeMs; } catch { return 0; }
  }

  /** Snapshot the current byte size of every file a cursor reads (journal,
   *  responses, and every conv epoch file) — the watermark a later suppressed
   *  re-attach seeds up to. A missing file (ENOENT) sizes 0 (all of it is new);
   *  any OTHER stat error sizes MAX_SAFE_INTEGER so a transient failure
   *  (Windows AV/EBUSY/EPERM) never zeroes the watermark and re-arms a
   *  full-history replay on the next attach (same error direction as
   *  _seekCursorsToEof). */
  _snapshotSizes(dir) {
    const sizeOf = (p) => {
      try { return statSync(p).size; } catch (err) {
        if (err && err.code === 'ENOENT') return 0;
        reportSwallowed('v2-live.snapshot-stat', err);
        return Number.MAX_SAFE_INTEGER;
      }
    };
    const conv = new Map();
    for (const { path } of this._enumerateConvFiles(dir)) conv.set(path, sizeOf(path));
    return {
      journal: sizeOf(join(dir, 'journal.jsonl')),
      responses: sizeOf(join(dir, 'responses.jsonl')),
      conv,
    };
  }

  // ── per-session cursors ────────────────────────────────────────────────────

  _attach(dir, { suppressExisting, suppressUpTo = null }) {
    if (this._sessions.has(dir)) return this._sessions.get(dir);
    if (!existsSync(join(dir, 'journal.jsonl'))) return null;
    // Multi-window isolation: a dir exclusively claimed by ANOTHER live ccv
    // window (owner.lock, pid-liveness validity) never enters this feed — its
    // traffic belongs to that window. Checked BEFORE the discard gate so a
    // foreign dir never lands in _discardGated (whose delete side-effect would
    // flip suppressExisting to false on a later attach and flood clients with
    // the whole foreign history). Re-evaluated on every attach attempt — no
    // persistent gate set — so a dead owner's claim stops mattering the
    // moment its pid dies. Own dirs (tick path) and unclaimed teammate/IM
    // dirs pass through untouched.
    if (this._isForeignLiveOwned(dir)) return null;
    // Discardable sessions (quota-probe orphans — no main/teammate req, no
    // meta.leader) are never followed: single choke point, every attach path
    // (_initialScan / _maybeAttachNew / tick / _safetyTick / _rebuildCursor)
    // funnels here and handles null. Self-healing when a dir later gains its
    // first main: the leader's own dir re-attaches via tick's retry chain
    // (sub-second); cross-process dirs via the 5s safety poll's mtime-bump
    // scan (_seenDirs bookkeeping stays in the callers, so the bump fires).
    if (isDiscardableSession(dir)) {
      this._discardGated.add(dir);
      return null;
    }
    // A dir previously refused by the discard gate is attaching for the FIRST
    // time — its first renderable turn was never broadcast, so the safety
    // poll's suppressExisting:true (meant for "old stale dir resumed") must
    // not swallow it: cross-process producers (IM worker, second ccv) have no
    // cold-load fallback for a connected client.
    if (this._discardGated.delete(dir)) suppressExisting = false;
    // Migration output is dead history: converted sessions (meta origin:
    // 'convert') have no producer and never append again, yet a promote
    // renames dozens of them into sessions/ at once with fresh birthtimes —
    // full-history seeding synthesized + JSON-round-tripped every entry of
    // every promoted session inside the safety-poll/debounce timers (the
    // 4GB main-thread OOM). Seek their cursors to EOF instead: nothing is
    // read, cloned, or broadcast; the cold-load channel owns their history.
    let convertOrigin = false;
    let sessionInstance = null;
    try {
      const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf-8'));
      convertOrigin = !!meta && meta.origin === 'convert';
      // Multi-instance (2026-10-06): the owning PTY instanceKey stamped on meta.json (by the
      // writer) lets this feed route the session's entries to exactly the clients viewing
      // THAT instance of a same-cwd project. Absent for legacy/convert/external sessions.
      sessionInstance = (meta && typeof meta.instance === 'string' && meta.instance) ? meta.instance : null;
    } catch (err) {
      // meta.json is written synchronously BEFORE the journal's first async
      // drain (ensureSessionDirSync), so journal-present + meta-ABSENT is
      // abnormal. Never fall through to a broadcast replay: mid-conversion
      // (same-process check — the converter worker runs inside the server
      // process) the dir is almost certainly a promote in flight — treat as
      // convert output; a truly missing meta otherwise seeds suppressed (cold
      // load covers the history). Any OTHER errno is a transient lock on an
      // EXISTING meta (Windows AV/EBUSY) — keep the caller's suppress verdict:
      // flipping a fresh live session to suppressed would silently drop its
      // first turn (review finding).
      reportSwallowed('v2-live.meta-read', err);
      if (this._isConvertRunning()) convertOrigin = true;
      else if (err && err.code === 'ENOENT') suppressExisting = true;
    }
    const cur = {
      dir,
      synth: new SessionSynthesizer(dir, { deferMs: this._deferMs, now: this._now }),
      // Per-session reconstructor (review P2): two concurrently-followed main
      // producers in one project (a second ccv process, IM worker) must not
      // rebase each other's accumulated baseline — v1's tail followed exactly
      // one file, so a single shared reconstructor was a new interleave surface.
      reconstructor: createIncrementalReconstructor(),
      journal: { path: join(dir, 'journal.jsonl'), offset: 0 },
      responses: { path: join(dir, 'responses.jsonl'), offset: 0 },
      convFiles: new Map(), // path → {key, offset} (+ lazy _pendBufs carry)
      watcher: null,
      debounce: null,
      reading: false,
      dirty: false,
      suppress: !!suppressExisting,
      convertOrigin,
      sessionInstance,
      // Journal req seqs with no done yet. The journal is only touched at
      // request start and completion, so a single >10min request would look
      // "idle" to the mtime-based eviction and get detached mid-flight — its
      // completion would then re-attach suppressed and never resolve the
      // already-broadcast placeholder (review finding). Eviction skips
      // cursors with an open request. A crash orphan (req, no done ever)
      // pins its one session un-evicted — acceptable: eviction is a memory
      // optimization, a stuck live card is a correctness bug.
      openReqs: new Set(),
    };
    this._sessions.set(dir, cur);
    this._seenDirs.set(dir, this._journalMtime(dir));
    if (!convertOrigin) {
      try {
        cur.watcher = this._watchImpl(dir, () => this._scheduleRead(cur));
        cur.watcher.on('error', (err) => {
          reportSwallowed('v2-live.session-watch', err);
          try { cur.watcher.close(); } catch { /* already closed */ }
          cur.watcher = null; // safety poll keeps the cursor alive
        });
      } catch (err) {
        reportSwallowed('v2-live.session-watch', err);
      }
      // Seed read. When suppressing with a known watermark, cap each cursor at
      // the last-observed size so the seed swallows ONLY bytes that predate the
      // feed's last look; anything past it was appended after and is genuinely
      // new (a resumed history session's fresh turn), not cold-load history.
      const cappedSeed = cur.suppress && suppressUpTo;
      if (cappedSeed) {
        cur.journal._limit = suppressUpTo.journal;
        cur.responses._limit = suppressUpTo.responses;
        for (const { path } of this._enumerateConvFiles(dir)) {
          const fc = { key: null, path, offset: 0 };
          // A conv file in the watermark caps at its observed size. A conv file
          // NOT in the watermark did not exist at the last look (a new conv key
          // or a post-/clear epoch minted by the resumed turn), so its content
          // is entirely new — cap at 0 so the suppressed seed reads NONE of it
          // and the follow-up (suppress=false) reads + forwards it live. Leaving
          // it uncapped here would let the suppressed seed consume it silently:
          // the follow-up would then find the offset at EOF and the wire-v3
          // client would assemble the new turn with empty messages.
          fc._limit = (suppressUpTo.conv && suppressUpTo.conv.has(path)) ? suppressUpTo.conv.get(path) : 0;
          cur.convFiles.set(path, fc);
        }
      }
      try {
        this._readCursor(cur); // seed (suppressed history or brand-new content)
      } finally {
        // Always drop the caps: a leaked _limit clamps every later read to
        // size===offset, permanently freezing the cursor.
        if (cappedSeed) {
          delete cur.journal._limit;
          delete cur.responses._limit;
          for (const fc of cur.convFiles.values()) delete fc._limit;
        }
      }
    } else {
      // No per-dir watcher either: a promote can bring hundreds of dead dirs
      // at once and each fs.watch costs an fd. The safety poll's unconditional
      // _readCursor still picks up any (theoretical) append past the seeked
      // offsets until idle eviction reclaims the cursor.
      this._seekCursorsToEof(cur);
    }
    cur.suppress = false;
    // Follow-up live read: bytes appended after the watermark but before the
    // per-dir watcher was armed (a resumed history session whose first new turn
    // raced this attach) sit past the capped offsets with no watcher event to
    // deliver them — read them now so the new turn broadcasts instead of
    // waiting for the next append / safety poll (and never arriving if the
    // conversation goes quiet). No-op when nothing new is on disk.
    if (!convertOrigin && suppressUpTo) this._readCursor(cur);
    // Refresh the watermark to the post-attach state for any later re-attach.
    this._seenSizes.set(dir, this._snapshotSizes(dir));
    return cur;
  }

  /** Position every cursor of a session at the current end of its file —
   *  attach without reading: nothing existing is synthesized or emitted, only
   *  bytes appended AFTER this point would flow. Enumerates ALL conv epoch
   *  files up front so pre-existing epochs can't be replayed from 0 later. */
  _seekCursorsToEof(cur) {
    const sizeOf = (p) => {
      try { return statSync(p).size; } catch (err) {
        if (err && err.code === 'ENOENT') return 0; // missing file: offset 0 IS its EOF
        // Any other stat failure must never seed offset 0 — that re-arms the
        // full replay this seek exists to prevent. Park the cursor past any
        // real size; a later successful read sees size < offset and rebuilds.
        reportSwallowed('v2-live.seek-stat', err);
        return Number.MAX_SAFE_INTEGER;
      }
    };
    cur.journal.offset = sizeOf(cur.journal.path);
    cur.responses.offset = sizeOf(cur.responses.path);
    for (const { key, path } of this._enumerateConvFiles(cur.dir)) {
      cur.convFiles.set(path, { key, path, offset: sizeOf(path) });
    }
  }

  /** Enumerate a session's conversation epoch files as [{key, path}], epochs
   *  numerically ordered within each conv key — the single home of the
   *  two-level conversations/<key>/e<N>.jsonl walk (shared by the EOF-seek
   *  attach and the incremental reader; review dedup). NB: file order is NOT
   *  guaranteed to be globally seq-ordered (a pre-fix writer restart appended
   *  newer seqs into an older epoch file) — the synthesizer's ingestConvLine
   *  keeps its event window seq-sorted on insert, so consumers only need a
   *  stable feed order. */
  _enumerateConvFiles(dir) {
    const convRoot = join(dir, 'conversations');
    const out = [];
    let keys = [];
    try {
      keys = readdirSync(convRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return out; // no conversations dir yet
    }
    for (const key of keys) {
      let files = [];
      try {
        files = readdirSync(join(convRoot, key)).filter((f) => /^e\d+\.jsonl$/.test(f));
      } catch { continue; }
      files.sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
      for (const f of files) out.push({ key, path: join(convRoot, key, f) });
    }
    return out;
  }

  _closeCursor(cur) {
    if (cur.debounce) { clearTimeout(cur.debounce); cur.debounce = null; }
    if (cur.watcher) { try { cur.watcher.close(); } catch { /* already closed */ } cur.watcher = null; }
  }

  _scheduleRead(cur) {
    if (!this._active) return;
    if (cur.debounce) return;
    cur.debounce = setTimeout(() => {
      cur.debounce = null;
      this._readCursor(cur);
    }, FSWATCH_DEBOUNCE_MS);
  }

  /** Read all new bytes of one session (conv events → responses → journal —
   *  the order that maximizes gate success), feed the synthesizer, emit. */
  _readCursor(cur) {
    if (cur.reading) { cur.dirty = true; return; }
    cur.reading = true;
    try {
      do {
        cur.dirty = false;
        this._feedConvFiles(cur);
        const respLines = readNewLines(cur.responses);
        if (respLines === null) { this._rebuildCursor(cur); return; }
        for (const raw of respLines) {
          cur.synth.ingestResponseLine(raw);
          // Wire v3 (V3.S4): forward the raw stored line — the flagged client
          // assembles v1-shape entries from native lines locally. Suppressed
          // during seed (history is covered by the cold-load channel).
          if (this._wireV3 && !cur.suppress) this._forwardNative(cur, 'resp', null, raw);
        }
        const journalLines = readNewLines(cur.journal);
        if (journalLines === null) { this._rebuildCursor(cur); return; }
        for (const raw of journalLines) {
          let line = null;
          try { line = JSON.parse(raw); } catch (err) {
            reportSwallowed('v2-live.journal-parse', new Error(`${cur.dir}: ${err.message}`));
          }
          if (line) {
            if (line.ph === 'req') cur.openReqs.add(line.seq);
            else if (line.ph === 'done') cur.openReqs.delete(line.seq);
            cur.synth.ingestJournalLine(line);
          }
        }
        this._emitDrained(cur);
      } while (cur.dirty);
    } finally {
      cur.reading = false;
    }
  }

  _feedConvFiles(cur) {
    for (const { key, path } of this._enumerateConvFiles(cur.dir)) {
      let fc = cur.convFiles.get(path);
      if (!fc) {
        fc = { key, path, offset: 0 };
        cur.convFiles.set(path, fc);
      }
      const lines = readNewLines(fc);
      if (lines === null) { this._rebuildCursor(cur); return; }
      for (const raw of lines) {
        let ev = null;
        try { ev = JSON.parse(raw); } catch (err) {
          reportSwallowed('v2-live.conv-parse', new Error(`${cur.dir}/${key}: ${err.message}`));
        }
        if (ev) {
          cur.synth.ingestConvLine(key, ev);
          if (this._wireV3 && !cur.suppress) this._forwardNative(cur, 'conv', key, raw);
        }
      }
    }
  }

  /** Append-only invariant broke (shrunk file): rebuild the whole cursor with
   *  a fresh synthesizer, replaying silently to the current state. */
  _rebuildCursor(cur) {
    reportSwallowed('v2-live.cursor-rebuild', new Error(`${cur.dir}: file shrank — rebuilding cursor`));
    this._closeCursor(cur);
    this._sessions.delete(cur.dir);
    const fresh = this._attach(cur.dir, { suppressExisting: true });
    if (fresh) this._scheduleRead(fresh);
  }

  /** Shard rotation (2026-11): the writer archived the dir's live files into
   *  `parts/<N>/` and rebuilt a fresh skeleton at the SAME path. The shrink→
   *  rebuild heuristic would re-attach with suppressExisting:true and swallow
   *  the fresh shard's first post-cut entries as "history". Rebuild WITHOUT
   *  suppression: the fresh skeleton is brand-new content to broadcast. */
  reattachAfterShardRotation(dir) {
    // Defensive guard: only an ACTIVE session dir may be (re)attached here — a
    // frozen shard (…/parts/<N>) would be replayed wholesale as "live" and the
    // real active dir would never be re-attached (the partDir-vs-sessionDir
    // callback bug this guards against).
    if (basename(dirname(dir)) === 'parts') {
      reportSwallowed('v2-live.shard-reattach', new Error(`refusing shard path: ${dir}`));
      return;
    }
    const cur = this._sessions.get(dir);
    if (cur) {
      this._closeCursor(cur);
      this._sessions.delete(dir);
    }
    const fresh = this._attach(dir, { suppressExisting: false });
    if (fresh) this._scheduleRead(fresh);
  }

  _emitDrained(cur) {
    cur.synth.sweepDeadlines();
    const items = cur.synth.drain();
    if (items.length === 0) return;
    if (cur.suppress) {
      // Seed phase: history is already covered by the cold-load channel, so
      // nothing is broadcast — but the shared reconstructor still consumes it,
      // giving later deltas a baseline (v1's tail restarted with no baseline
      // and passed bare slices through; the cold reload had to cover them).
      for (const item of items) {
        try {
          cur.reconstructor.reconstruct(JSON.parse(JSON.stringify(item.entry)));
        } catch (err) {
          reportSwallowed('v2-live.seed', err);
        }
      }
      return;
    }
    let emitted = 0;
    for (const item of items) {
      if (this._itemListeners) this._notifyItemListeners(cur.dir, item);
      let parsed = null;
      try {
        // JSON round-trip: downstream (reconstructor/enrichers) mutate entries
        // in place — the synthesizer's own objects must stay pristine so the
        // placeholder→completed mutation stays byte-true.
        parsed = JSON.parse(JSON.stringify(item.entry));
      } catch (err) {
        reportSwallowed('v2-live.emit', err);
        continue;
      }
      try {
        processWatchedEntry(parsed, {
          reconstructor: cur.reconstructor,
          clients: this._clientsForInstance(cur.sessionInstance),
          getClaudePid: this._getClaudePid,
          runParallelHook: this._runParallelHook,
          suppressEntryBroadcast: this._wireV3,
        });
        emitted++;
      } catch (err) {
        reportSwallowed('v2-live.emit', err);
      }
      // Wire v3: derive the metadata row from the post-reconstruction entry
      // (main deltas carry full messages here — classification/cacheLoss get
      // the same inputs the legacy list sees). Row-level errors must not
      // disturb the legacy broadcast above.
      if (this._wireV3) {
        try {
          this._emitRow(cur, item, parsed);
        } catch (err) {
          reportSwallowed('v2-live.row', err);
        }
      }
    }
    if (emitted > 0 && this._notifyStatsWorker) {
      try { this._notifyStatsWorker(cur.dir); } catch (err) { reportSwallowed('v2-live.stats-notify', err); }
    }
  }

  /** Wire v3 (V3.S4): broadcast one raw native line (conv event or responses
   *  line) — the flagged client's assembler replays these into v1-shape
   *  entries. `raw` is forwarded verbatim inside a JSON envelope carrying the
   *  session identity + channel. sessionId comes from the synthesizer (the
   *  UUID, matching the rows' sessionId and the entries' _seqEpoch). */
  _forwardNative(cur, kind, channel, raw) {
    try {
      const payload = kind === 'conv'
        ? `{"sessionId":${JSON.stringify(cur.synth.sessionId)},"channel":${JSON.stringify(channel)},"line":${raw}}`
        : `{"sessionId":${JSON.stringify(cur.synth.sessionId)},"line":${raw}}`;
      const eventName = kind === 'conv' ? 'v3_conv' : 'v3_resp';
      sendEventRawToClients(this._clientsForInstance(cur.sessionInstance), eventName, payload);
    } catch (err) {
      reportSwallowed('v2-live.native-forward', err);
    }
  }

  /** Wire v3 (V3.S2): one metadata row per emitted item, derived from the
   *  post-reconstruction entry. Rows upsert client-side by (sessionId, seq):
   *  a placeholder row precedes its completed row, and a correction re-send
   *  follows when the NEXT request's arrival changes the previous row's
   *  classification (classifyRequest's Preflight/Plan cases read nextReq). */
  _rowFrom(item, parsed) {
    const usage = parsed.response?.body?.usage || null;
    return {
      seq: item.seq,
      sessionId: item.sessionId,
      timestamp: parsed.timestamp || '',
      url: parsed.url || '',
      method: parsed.method || 'POST',
      // conv/evt/kind/mainAgent mirror the cold fold (meta-rows.js foldDir) —
      // journal truth, NOT re-derivation. conv is load-bearing: the client
      // assembler's buildEntry is `if (row.conv)`-gated, so a conv-less live
      // row rebuilt every entry with EMPTY messages (chat vanished at stream
      // end). mainAgent must be kind-derived like cold: parsed.mainAgent
      // re-derives from the body and mis-tags countTokens (main system/tools
      // aboard) as true, which would merge its turn into the chat live-only.
      conv: item.conv,
      evt: item.evt,
      kind: item.kind || (item.isMain ? 'main' : (parsed.teammate ? 'teammate' : 'sub')),
      mainAgent: item.isMain === true,
      teammate: parsed.teammate || undefined,
      // Wire agent identity (x-claude-code-agent-id) — display name for native
      // teammates (see agent-id.js).
      agent: parsed.agent,
      model: parsed.body?.model,
      proxyUrl: parsed.proxyUrl || undefined,
      // proxyRole rides the adapter-synthesized entry (same spread-gate as proxyUrl).
      proxyRole: parsed.proxyRole || undefined,
      status: parsed.response?.status,
      duration: parsed.duration,
      usage: usage ? {
        input_tokens: usage.input_tokens || 0,
        output_tokens: usage.output_tokens || 0,
        cache_read_input_tokens: usage.cache_read_input_tokens || 0,
        cache_creation_input_tokens: usage.cache_creation_input_tokens || 0,
      } : null,
      inProgress: !!parsed.inProgress,
      typeTag: null,
      cacheLoss: null,
    };
  }

  _emitRow(cur, item, parsed) {
    const row = this._rowFrom(item, parsed);
    try {
      row.typeTag = withAgentNameSubType(classifyRequest(parsed, null), parsed);
    } catch (err) { reportSwallowed('v2-live.row-classify', err); }
    if (row.mainAgent && !row.inProgress) {
      const u = parsed.response?.body?.usage;
      const cw = (u && u.cache_creation_input_tokens) || 0;
      const cr = (u && u.cache_read_input_tokens) || 0;
      if (cur._v3PrevMain && cw > 0 && cw > cr) {
        try { row.cacheLoss = computeCacheLoss(cur._v3PrevMain, parsed); } catch (err) { reportSwallowed('v2-live.row-cacheloss', err); }
      }
      cur._v3PrevMain = parsed; // one full entry retained per cursor (bounded)
    }
    // Lookahead correction: this entry is the previous row's nextReq.
    const prev = cur._v3Last;
    if (prev && (prev.row.sessionId !== row.sessionId || prev.row.seq !== row.seq)) {
      try {
        const corrected = withAgentNameSubType(classifyRequest(prev.entry, parsed), prev.entry);
        if (JSON.stringify(corrected) !== JSON.stringify(prev.row.typeTag)) {
          prev.row.typeTag = corrected;
          sendEventToClients(this._clientsForInstance(cur.sessionInstance), 'v2_requests_delta', prev.row);
        }
      } catch (err) { reportSwallowed('v2-live.row-classify', err); }
    }
    cur._v3Last = { row, entry: parsed };
    sendEventToClients(this._clientsForInstance(cur.sessionInstance), 'v2_requests_delta', row);
  }

  // ── safety poll ────────────────────────────────────────────────────────────

  _safetyTick() {
    if (!this._active) return;
    this._armRootWatcher(); // re-arm after errors / late directory creation
    // Attached sessions: unconditional slow re-read (fs.watch is lossy).
    // Idle eviction first: a cursor whose journal has not moved for
    // _idleEvictMs is detached, releasing its synthesizer/reconstructor/
    // _v3PrevMain retained state (post-migration this is ~the whole project).
    // _seenDirs keeps the mtime, so the existing mtime-bump scan below (or the
    // leader's tick(), now suppress-on-seen) re-attaches on real new activity.
    for (const cur of [...this._sessions.values()]) {
      // Multi-window isolation: an ATTACHED dir can turn foreign-owned after
      // the fact — an unowned (dead-owner) dir followed since startup gets
      // adopted by another window's `ccv -c`. The attach-time gate can't see
      // that, so re-check here and detach before the unconditional re-read
      // would stream the adopter's traffic into this window (bounded to one
      // safety-poll period). _seenDirs keeps the current mtime so a later
      // ownership release (owner exits) plus new activity re-attaches through
      // the normal mtime-bump path below.
      if (this._isForeignLiveOwned(cur.dir)) {
        this._seenSizes.set(cur.dir, this._snapshotSizes(cur.dir)); // watermark before detach
        this._closeCursor(cur);
        this._sessions.delete(cur.dir);
        this._seenDirs.set(cur.dir, this._journalMtime(cur.dir));
        continue;
      }
      // openReqs guard: never evict mid-flight — a long request keeps the
      // journal mtime frozen between its req and done lines, and evicting
      // then would strand its already-broadcast placeholder (see openReqs).
      if (this._idleEvictMs > 0 && cur.openReqs.size === 0) {
        const mtime = this._journalMtime(cur.dir);
        if (mtime > 0 && this._now() - mtime > this._idleEvictMs) {
          this._seenSizes.set(cur.dir, this._snapshotSizes(cur.dir)); // watermark before eviction
          this._closeCursor(cur);
          this._sessions.delete(cur.dir);
          this._seenDirs.set(cur.dir, mtime);
          continue;
        }
      }
      this._readCursor(cur);
    }
    // Unattached dirs: attach brand-new ones (missed root events) and
    // re-attach previously idle ones whose journal moved again.
    if (!existsSync(this._sessionsRoot)) return;
    let names = [];
    try {
      names = readdirSync(this._sessionsRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return;
    }
    for (const name of names) {
      const dir = join(this._sessionsRoot, name);
      if (this._sessions.has(dir)) continue;
      const mtime = this._journalMtime(dir);
      if (mtime === 0) continue;
      const seen = this._seenDirs.get(dir);
      if (seen === undefined) {
        this._maybeAttachNew(dir);
      } else if (mtime > seen) {
        // A dir skipped at the initial scan (stale then) has resumed activity:
        // follow it now. Seed suppressed ONLY up to the last-observed byte
        // watermark (captured at scan/eviction — the mtime bump proves new
        // bytes landed past it); the resumed turn itself is read live, not
        // swallowed with the history it predates this feed alongside. A missing
        // watermark means the feed never observed this dir's pre-activity state,
        // so there is no safe boundary — fall back to suppress-to-EOF (null)
        // rather than snapshotting NOW (which would cap ABOVE the new bytes and
        // re-introduce the swallow).
        const suppressUpTo = this._seenSizes.get(dir) || null;
        this._seenDirs.set(dir, mtime);
        if (suppressUpTo) this._seenSizes.set(dir, suppressUpTo);
        this._attach(dir, { suppressExisting: true, suppressUpTo });
      }
    }
  }
}

// /resume feature routes (2026-10).
//
//   GET  /api/resume-sessions?limit=5
//       Recent-session list for the CURRENT project only (ccv's own v2 store).
//       Powers the header's current-project hover dropdown. Read-only; no
//       loopback gate (view state).
//
//   GET  /api/live-processes
//       Live main claude PTYs this server owns (one per activated project), for
//       the Header's parallel-project chips. Read-only. Each row carries a
//       `busy` boolean — an abstract per-workspace "unfinished request in
//       flight" flag that drives the tab bar's status dot (running ring).
//
//   POST /api/live-processes/attach  { project }
//       Attach the main view's PTY stream to that project's record (multi-PTY
//       view switch, 2026-10). Idempotent; never spawns/kills. 404 when the
//       project has no live record (caller degrades silently).
//
//   POST /api/live-processes/close  { project }
//       Kill that project's main PTY (the web header tab's × button). Admin-only
//       (loopback or authenticated remote admin); 403 otherwise, 404 when the
//       project has no record. The record is kept for a later re-launch. When the
//       killed project WAS the bound one and a survivor is still live, the server
//       re-binds its workspace identity (_projectName + CCV_PROJECT_DIR) to that
//       survivor (a same-name/same-cwd twin degrades this to a dir-only rebind),
//       broadcasts workspace_started(rebound:true) so every client lands on the
//       survivor, and the response carries `rebound: { project, cwd }`.
//
//   POST /api/resume-session  { sessionUuid, project?, instanceKey? }
//       TRUE /resume (2026-10-06): inject `/resume <uuid>` into the target
//       project's running claude PTY so the process switches INTO that session
//       in place (Claude Code's native SessionStart hook then re-binds the v2
//       writer). Destructive-ish (re-points a live conversation), so admin +
//       same-origin gated like /close. 409 busy when the TUI isn't observably
//       idle, 409 ambiguous when a project-only target has 2+ live instances,
//       404 when the target isn't a live claude PTY, 400 on a bad uuid.
//
// Boundary note (verify:boundaries): routes (L3) may import lib/ (L1) and
// interceptor (L2) per the existing house pattern (session-pin.js / logs.js).
// The aggregation itself lives in lib/v2/resume-list.js (pure, unit-tested);
// this handler is a thin HTTP wrapper.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { LOG_DIR } from '../../findcc.js';
import { _projectName, _v2Writer, activeStreamingScopes, activeTurnScopes } from '../interceptor.js';
// Static import (not the route-local dynamic import) so the twin-ownership guard
// can call listLivePtys synchronously — a static import keeps the single shared
// module instance, and module state is shared either way.
import { listLivePtys } from '../pty-manager.js';
import { listResumeSessions } from '../lib/v2/resume-list.js';
import { sanitizePathComponent, normalizeSessionCwd } from '../lib/v2/layout.js';
import { resolveSessionDirName } from '../lib/v2/session-select.js';
import { projectKeyForCwd } from '../lib/system-prompt-snapshots.js';
import { normalizeProducerScope, scopeKeyOf } from '../lib/scope-router.js';
import { isAdminReq } from '../lib/is-admin.js';
import { isSameOriginBrowserRequest } from '../lib/same-origin.js';
import { reportSwallowed } from '../lib/error-report.js';
import { findSdkSessionByInstance, listSdkSessionInstances } from '../lib/sdk-session-index.js';
// The targeted close + rebound + active-owner registry now live in
// routes/workspace-close.js (shared with /api/workspaces/stop). Import the
// shared _activeOwners Map so the twin-resume guard below reads the SAME
// instance the close path mutates — two copies would break the guard.
import { closeWorkspaceInstance, _activeOwners } from './workspace-close.js';

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

// In-flight resume reservations (concurrency): two concurrent resumes of the SAME session
// must not both pass the liveness guard before either binds its writer (a TOCTOU that would
// let two same-cwd instances share one journal). A sessionUuid is reserved synchronously at
// the guard and released in a finally; a second resume of an already-reserved uuid is refused.
const _inflightResumes = new Set();

// The set of LIVE claude-owned instance keys: live claude PTYs UNION live SDK sessions
// (2026-11 — SDK sessions are not PTYs, so listLivePtys alone can never see them; without
// this the guard fails OPEN for every SDK-owned conversation and two same-cwd SDK siblings
// could resume one journal). Best-effort: a probe failure just narrows the set.
function _liveClaudeInstanceKeys() {
  const set = new Set(listLivePtys().filter(p => p.ptyKind === 'claude').map(p => p.instanceKey));
  try {
    for (const s of listSdkSessionInstances()) { if (s && s.instanceKey) set.add(s.instanceKey); }
  } catch (err) { reportSwallowed('resume-route.twin-guard.sdk-live', err); }
  return set;
}

// Same-cwd twin ownership guard (R7a): does the target conversation belong to a
// DIFFERENT live claude instance? The pid-level owner.lock cannot arbitrate two
// same-cwd twins (they share this process's pid), so liveness is judged by the live
// claude instance set (PTY ∪ SDK), keyed off the session dir's meta.instance. Returns
// {ownedByOther, ownerInstance} — fails OPEN (not owned) on any read error, so a
// torn meta never blocks a legitimate resume (the writer-side guard is the
// authoritative last line against journal sharing).
//
// Caller identity (H1): a caller with NO declared instanceKey is legitimately resuming
// its OWN conversation whenever the target project has exactly ONE live instance — that
// instance IS the caller (SDK single-session + Mobile never stamp an instanceKey). With
// 2+ live instances a bare caller is ambiguous → refused (must re-issue with an instanceKey).
async function twinOwnershipGuard({ sessionUuid, targetProject, callerInstanceKey }) {
  try {
    const san = targetProject ? sanitizePathComponent(targetProject) : '';
    if (!san) return { ownedByOther: false };
    const live = _liveClaudeInstanceKeys();
    // A bare caller (no instanceKey — SDK single-session / Mobile) is the owner whenever it is
    // the ONLY live instance for this project. Resolve this FIRST so the active-owner step below
    // can compare against the RESOLVED caller (a bare caller that is the sole live instance must
    // be allowed to re-resume its own conversation — review H1).
    const projectKeys = [..._liveClaudeInstancesForProject(targetProject)];
    let caller = callerInstanceKey;
    if (!caller) {
      if (projectKeys.length === 1) caller = projectKeys[0];
      else if (projectKeys.length >= 2) {
        // Ambiguous bare caller — but only refuse when the conversation is actually claimed
        // (below); a fresh/unowned resume must not be blocked by ambiguity. We still need the
        // meta, so continue and let the ownership checks decide.
      }
    }
    // 1) Active-owner registry (live truth): a conversation a sibling resumed is owned by THAT
    //    instance. An entry stays authoritative while the owner is live AND still on this
    //    conversation (checked against the SDK session's own sessionId — generation-scoped,
    //    cleared on teardown/rebuild). A dead or moved-on owner entry is dropped so a later
    //    resume isn't wrongly blocked.
    const activeOwner = _activeOwners.get(sessionUuid) || null;
    if (activeOwner) {
      if (!live.has(activeOwner)) {
        _activeOwners.delete(sessionUuid); // owner is gone (closed / stopped) — release the hold
      } else if (activeOwner === caller) {
        return { ownedByOther: false }; // the caller IS the holder
      } else {
        let ownerSid = null;
        try {
          if (process.env.CCV_SDK_MODE === '1') {
            const sdk = await import('../lib/sdk-manager.js');
            ownerSid = sdk.getSessionIdForInstance(activeOwner);
          }
        } catch (err) { reportSwallowed('resume-route.twin-guard.sid', err); }
        if (ownerSid === sessionUuid) {
          return { ownedByOther: true, ownerInstance: activeOwner }; // actively held by a sibling
        }
        _activeOwners.delete(sessionUuid); // stale — owner no longer on this conversation
      }
    }
    const projectDir = join(LOG_DIR, san);
    // Resolve via the single-owner layout helper (exact-name, then meta.sessionId,
    // then newest startTs) so the dir checked here is the SAME one the writer
    // would adopt into — a bare readdir suffix-match could read the wrong meta
    // when several dirs share one uuid.
    const dirName = resolveSessionDirName(projectDir, sessionUuid, 'sessions');
    if (!dirName) return { ownedByOther: false }; // never recorded — fresh resume
    const metaPath = join(projectDir, 'sessions', dirName, 'meta.json');
    if (!existsSync(metaPath)) return { ownedByOther: false };
    const meta = JSON.parse(readFileSync(metaPath, 'utf-8'));
    const owner = meta && typeof meta.instance === 'string' && meta.instance ? meta.instance : null;
    if (!owner) return { ownedByOther: false }; // legacy / pre-multi-instance dir

    // `caller` was resolved above (bare caller → sole live instance, or left null when
    // ambiguous). An ambiguous bare caller reaching here means the conversation IS owned by a
    // live instance — refuse with ambiguity so the client re-issues with an instanceKey.
    if (!callerInstanceKey && !caller) {
      return { ownedByOther: false, ambiguous: true, ownerInstance: owner };
    }
    if (caller && owner === caller) return { ownedByOther: false }; // own conversation
    // The caller already holds this exact conversation (writer routing pointer) → safe.
    if (caller) {
      let holderSid = null;
      try { holderSid = _v2Writer && typeof _v2Writer.currentSidForInstance === 'function' ? _v2Writer.currentSidForInstance(caller) : null; } catch (err) { reportSwallowed('resume-route.twin-guard.sid', err); }
      if (holderSid === sessionUuid) return { ownedByOther: false };
    }
    // The caller does NOT hold it. A live owner puts the conversation off-limits to anyone
    // else; a dead owner's dir is resumable.
    if (!live.has(owner)) return { ownedByOther: false };
    return { ownedByOther: true, ownerInstance: owner };
  } catch (err) {
    reportSwallowed('resume-route.twin-guard', err);
    return { ownedByOther: false };
  }
}

// Live claude instance keys belonging to ONE project (its sanitized name), PTY ∪ SDK.
// Used to resolve a bare caller's identity (sole live instance = the caller).
function _liveClaudeInstancesForProject(targetProject) {
  // Normalize the incoming project (a raw basename may carry spaces/CJK) so it matches the
  // sanitized form projectKeyForCwd produces — otherwise a raw-basename target yields an
  // empty set and the "sole live = caller" fallback misfires into a false session-owned.
  const target = sanitizePathComponent(targetProject || '');
  const keys = new Set();
  for (const p of listLivePtys()) {
    if (p.ptyKind === 'claude' && projectKeyForCwd(p.cwd) === target && p.instanceKey) keys.add(p.instanceKey);
  }
  try {
    for (const s of listSdkSessionInstances()) {
      if (s && s.instanceKey && projectKeyForCwd(s.cwd) === target) keys.add(s.instanceKey);
    }
  } catch (err) { reportSwallowed('resume-route.twin-guard.proj', err); }
  return keys;
}

async function getSessionsHandler(req, res, parsedUrl) {
  // parsedUrl is a URL object (server.js handleRequest) — read via searchParams.
  const limitRaw = Number(parsedUrl.searchParams.get('limit'));
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 50) : 10;
  try {
    // Multi-project (2026-10): the viewed tab's hover dropdown may ask for the
    // VIEWED project's sessions via ?project= (name-sanitized by
    // listResumeSessions itself); absent ⇒ the bound project (the header's
    // current-project dropdown, the pre-multi-project behavior).
    const projectParam = parsedUrl.searchParams.get('project');
    const project = (typeof projectParam === 'string' && projectParam) ? projectParam : (_projectName || '');
    const { items, total } = listResumeSessions(LOG_DIR, { project, limit });
    // currentSessionUuid: the single live session the main process is running.
    // The client marks exactly ONE row "current" (its sessionUuid === this).
    // Null before the first sid-bearing request.
    let currentSessionUuid = null;
    try { currentSessionUuid = _v2Writer && typeof _v2Writer.currentSessionId === 'function' ? _v2Writer.currentSessionId() : null; } catch (err) { reportSwallowed('resume-route.current-sid', err); }
    sendJson(res, 200, { items, total, currentSessionUuid });
  } catch (err) {
    reportSwallowed('resume-route.list', err);
    sendJson(res, 500, { error: 'list failed' });
  }
}

/**
 * Read-only busy probe for one live-process row: does this workspace have an
 * unfinished request in flight? Derived from server.js's isStreamingFor/isTurnActiveFor
 * scope logic with one deliberate EXTENSION: server.js's probes check only the
 * exact scope key for an instance anchor, while this probe additionally reads the
 * PROJECT-LEVEL bucket for an instance-keyed anchor (see below) — the same-cwd-twin
 * hook scope collapses there. READ-ONLY — it only consults the already-active scope
 * lists (activeTurnScopes/activeStreamingScopes), never turnStateFor/streamingStateFor,
 * which would lazily CREATE a bucket on read (a GET handler must not mutate state).
 * The bound project normalizes to the '' bucket.
 *
 * Bucket producers key under BOTH shapes — `_resolveScopeForHookPayload`
 * (server.js) writes a PROJECT-ONLY key (`project`, instance=null) when the
 * hook carries no usable instanceKey (e.g. two same-cwd twins with no validated
 * hook key, or a resolver that found no unique live instance), and an
 * instance-keyed `project\0instance` bucket otherwise — so the probe must cover
 * both: an anchor WITH an instanceKey checks its exact bucket AND the
 * project-level bucket; an anchor WITHOUT one checks the project-level bucket
 * and the `project\0*` prefix scan (any instance under it); and a BOUND anchor
 * additionally checks the `boundProject\0*` keys in the `boundResidueKeys` set —
 * ONLY the bound workspace's own live instances (cwd == boundCwd), so a foreign
 * same-basename bucket cannot cross-light it. A pre-rebind PROJECT-LEVEL bucket
 * keyed under the bare bound name is NOT in that set and is intentionally
 * skipped — including it would make a live FOREIGN project-level bucket
 * indistinguishable and re-create the cross-light (under-report trade-off:
 * a rebound workspace's own bare-name residue reads idle until its turn ends).
 *
 * KNOWN LIMITATION — case② + live broadcast (deferred): the bound project still
 * folds to the shared '' bucket BY NAME for the bound SAME-CWD twin (cwd equal,
 * only the instanceKey differs) — distinguishing it would move the bound MAIN
 * out of the '' singleton (breaking the legacy readers that depend on it), and
 * there is no PTY primary resolver to keep the MAIN at ''. Live broadcast also
 * still cross-lights between same-basename viewers: bound viewers carry no
 * instance stamp (unstamped viewers receive every foreign frame) and bound
 * frames carry no instance (foreign viewers receive bound frames). Additional
 * cross-light sources: producer-side — SDK broadcast helpers (broadcastTurnEnd /
 * broadcastAgentLoopStart/End) still fold foreign same-basename producers to ''
 * (2-arg normalize, no cwd), so a foreign SDK workspace's turn_end/agent_loop
 * frames still reach the bound viewer (and a pending '' turn_end debounce is not
 * cancelled by that workspace's next rising edge — a bounded 10s window, then
 * self-heals). cwd spelling: every case① compare is lexical (path.resolve +
 * trailing-slash strip) — a symlinked/aliased bound cwd (e.g. macOS /tmp vs
 * /private/tmp) can misclassify the bound MAIN as foreign for its first turn
 * (self-heals at Stop once the sid pins). The queue-suppress web Stop and the
 * chat-queue inject probes resolve the anchor cwd — via the bound record's
 * instanceKey when hydrated, else a project-name fallback that picks the FIRST
 * live same-basename record and may hit a foreign workspace. For the MUTATING
 * consumer (queue-suppress clear) that ambiguity is unacceptable, so the clear
 * uses the exact-only cwd hint (_anchorCwdExact: anchor.cwd or a live record via
 * instanceKey) and otherwise keeps the legacy name-fold; the read-only probes
 * keep the lenient fallback (deferred with the bound-primary question). The SSE
 * connect replay resolves the foreign view's cwd from its live record (fixed),
 * so that read path is correct. Still deferred: the SDK broadcast helpers, the
 * live instance-stamp gaps, and the probes' lenient anchor fallback above.
 * Fixing the remaining pieces needs a broadcast-core bound-primary stamp +
 * narrowing, deferred for later.
 *
 * case① FIXED (2026-12): two same-basename workspaces in DIFFERENT directories
 * (/a/work bound + /b/work foreign) no longer share the '' bucket — producers
 * are distinguished by cwd (normalizeProducerScope / scopeKeyForEntry /
 * _resolveScopeForHookPayload compare the producer cwd to the bound cwd; a
 * foreign producer keeps project+instance instead of folding to ''), so the
 * busy probe separates them and the foreign workspace's tab dot no longer
 * cross-lights with the bound workspace's. The busy probe's rebind-residue scan
 * only matches the bound workspace's OWN live instances (cwd == boundCwd), so a
 * busy foreign workspace cannot cross-light the idle bound tab either. The
 * close-reaper also passes cwd so a foreign close reaps `work\0inst` instead of
 * wiping the bound '' bucket, and captures the pre-rebind bound cwd so a bound
 * close with a same-basename survivor still reaps its '' bucket.
 *
 * bug② FIXED (2026-12): the START/STOP key mismatch (a same-cwd twin's first
 * turn wrote a project-level bucket that the instance-scoped Stop never
 * cleared, leaving it stuck `active` forever) is now handled server-side —
 * the Stop route tag-scans `_turnSessionIdByScope` for the sessionId and
 * clears every bucket that turn lit (Plan A), hooks forward their PTY
 * instanceKey so first turns resolve instance-level (Plan C), and the
 * workspace close-reaper reaps the killed instance's bucket. This probe is
 * unchanged; it just no longer sees those stuck buckets.
 *
 * RESIDUAL stuck-bucket source (still true): a SILENTLY-KILLED process — a PTY
 * that dies without firing a Stop hook (crash / OOM / kill) and is NOT closed
 * through /api/live-processes/close or /api/workspaces/stop — still leaves its
 * bucket `active` (only those explicit close/stop paths reap scope runtime; a
 * natural exit fires no Stop and has no reaper). Its tab busy indicator stays
 * lit until that workspace's next completed turn or an explicit close.
 */
function _scopeBusy(project, instanceKey, turnScopes, streamScopes, boundProject, cwd = '', boundCwd = '', boundResidueKeys = null) {
  // case①: a row whose cwd differs from the bound cwd is a FOREIGN same-basename
  // workspace — normalizeProducerScope keeps its instance (no '' fold), so this
  // row's busy probe reads its OWN bucket, never the bound '' bucket (which would
  // cross-light). cwd/boundCwd omitted → legacy behavior (unchanged callers).
  const sc = normalizeProducerScope({ project, instance: instanceKey || null, cwd }, boundProject || '', boundCwd);
  const direct = scopeKeyOf(sc.project, sc.instance);
  if (turnScopes.includes(direct) || streamScopes.includes(direct)) return true;
  if (sc.instance) {
    // Instance-keyed anchor: the producer may have written the PROJECT-LEVEL
    // bucket (instance=null) — e.g. a same-cwd twin launch where the hook's
    // cwd scope upgrade found no unique owner.
    const projOnly = scopeKeyOf(sc.project, null);
    if (turnScopes.includes(projOnly) || streamScopes.includes(projOnly)) return true;
    return false;
  }
  if (sc.project) {
    const prefix = `${sc.project}\0`;
    for (const k of turnScopes) if (k.startsWith(prefix)) return true;
    for (const k of streamScopes) if (k.startsWith(prefix)) return true;
  }
  // Rebind window (correctness review): the bound anchor normalizes to '' above,
  // but a workspace REBOUND to this project may still have in-flight buckets keyed
  // under its NAME from before the rebind (producers keyed by name while it was
  // foreign). Check bare `boundProject` and prefix `boundProject\0*` too, so a
  // running rebound workspace doesn't read idle until its buckets migrate.
  // case① guard: bare `bound` and the `bound\0*` prefix scan must only match
  // buckets that belong to THIS bound workspace's own live instances (their cwd
  // == boundCwd — the `boundResidueKeys` set the handler built). A FOREIGN
  // same-basename workspace's `bound\0<foreignInst>` bucket (different cwd) is
  // NOT in the set, so a busy foreign workspace can no longer cross-light the
  // bound tab (review P1). Without the set, keep the legacy prefix scan.
  const bound = boundProject || '';
  if (bound && sc.project === '') {
    if (boundResidueKeys) {
      const own = (k) => boundResidueKeys.has(k);
      for (const k of turnScopes) if (own(k)) return true;
      for (const k of streamScopes) if (own(k)) return true;
    } else {
      if (turnScopes.includes(bound) || streamScopes.includes(bound)) return true;
      const prefix = `${bound}\0`;
      for (const k of turnScopes) if (k.startsWith(prefix)) return true;
      for (const k of streamScopes) if (k.startsWith(prefix)) return true;
    }
  }
  return false;
}

/**
 * Busy probe for an SDK workspace row. The sdk-manager's turn gate is PER-INSTANCE
 * and exact (its anchor resolver refuses ambiguous/unknown instances), so a
 * non-null gate answer is authoritative — return it as-is. We key off
 * `gate.state === 'running'` (a turn in flight: _queryBusy/_pendingTurns), NOT
 * `!gate.idle` — idle is the stricter "can inject immediately" judgment that is
 * also false for parked queues/pending approvals, which must NOT light the ring.
 * Only when the gate is null (dropped/closed session, or the gate fn is
 * unbound) or THROWS do we fall back to the shared bucket probe (the catch
 * reports via reportSwallowed and degrades to the probe) — which is broader
 * (SDK streaming stamps `_ccvInstance`, and the bound project collapses into
 * the instance-less '' bucket), but never less accurate than reporting idle on
 * a dropped session. The gate fn is passed in per request (no module-level
 * mutation).
 */
function _sdkBusy(entry, turnScopes, streamScopes, getTurnGate, boundProject = '', boundCwd = '', boundResidueKeys = null) {
  try {
    const gate = entry && typeof getTurnGate === 'function'
      ? getTurnGate({ instanceKey: entry.instanceKey })
      : null;
    if (gate) return gate.state === 'running';
  } catch (err) {
    reportSwallowed('resume-route.live-sdk-busy', err);
  }
  return _scopeBusy(projectKeyForCwd(entry && entry.cwd || ''), entry && entry.instanceKey || null, turnScopes, streamScopes, boundProject, entry && entry.cwd || '', boundCwd, boundResidueKeys);
}

// Test seams: drive either probe directly (the handler itself binds the gate fn
// and reads the interceptor's live `_projectName` binding — a test cannot inject
// those without going through initForWorkspace's full workspace reset).
export function __scopeBusyForTests(project, instanceKey, boundProject = '', cwd = '', boundCwd = '', boundResidueKeys = null) {
  return _scopeBusy(project, instanceKey, activeTurnScopes(), activeStreamingScopes(), boundProject, cwd, boundCwd, boundResidueKeys);
}
export function __sdkBusyForTests(entry, turnScopes, streamScopes, getTurnGate = null, boundProject = '', boundCwd = '', boundResidueKeys = null) {
  return _sdkBusy(entry, turnScopes, streamScopes, getTurnGate, boundProject, boundCwd, boundResidueKeys);
}

// GET /api/live-processes — enumerate the LIVE main claude PTYs this server owns
// (one per activated project, kept alive across project switches), for the Header's
// parallel-project chips. Each entry: { kind:'main', project, cwd, pid, active,
// busy, instanceKey }. `project` is derived from cwd via projectKeyForCwd (same
// mapping the interceptor uses for write routing). `busy` abstracts "an unfinished
// request is in flight for this workspace" (turn active or streaming), letting the
// tab bar show a per-workspace spinner WITHOUT a per-workspace subscription —
// the client already polls this route every 5s. Read-only: the probe below only
// enumerates the already-active scope buckets, never instantiating one (a GET
// must stay side-effect free — reads must not mutate in-memory or on-disk state).
async function getLiveProcessesHandler(req, res, parsedUrl) {
  const processes = [];
  let currentInstanceKey = null;
  // Snapshot the active scopes ONCE per request. The maps are small (the eviction
  // target is 16 buckets, and bound/active buckets are never evicted, so the list
  // stays within a handful of live scopes) — a few dozen comparisons per poll.
  const turnScopes = activeTurnScopes();
  const streamScopes = activeStreamingScopes();
  // case① rebind-residue keys: buckets of the bound workspace's OWN live
  // instances (cwd == boundCwd), built from the live PTY records below. The
  // probe's rebind scan only matches these — a foreign same-basename workspace's
  // bucket is never in this set, so it cannot cross-light the bound tab. Built at
  // handler scope so BOTH the PTY rows and the SDK branch share it.
  const boundResidueKeys = new Set();
  try {
    const { listLivePtys } = await import('../pty-manager.js');
    const live = listLivePtys();
    // Bound project's own instanceKey (pure-client viewing, 2026-10-07): the identity of
    // the BOUND project — the live record whose cwd equals the server's bound root. This
    // is per-server and single-valued, deliberately NOT the shared `active` pointer (that
    // is the terminal attachment, which lags and differs per client). The header uses it
    // to single out THE bound tab among same-basename tabs without reading `active`.
    const boundCwd = process.env.CCV_PROJECT_DIR || process.cwd();
    // Normalized bound cwd, hoisted once — the residue-set build and the
    // currentInstanceKey pick below both compare per live record (review P3).
    const boundCwdNorm = normalizeSessionCwd(boundCwd);
    for (const p of live) {
      if (p && p.instanceKey && p.ptyKind === 'claude' && normalizeSessionCwd(p.cwd || '') === boundCwdNorm) {
        const bp = projectKeyForCwd(p.cwd);
        if (bp) boundResidueKeys.add(`${bp}\0${p.instanceKey}`);
      }
    }
    // session-index helper the rest of the server uses (a dynamic sdk-manager
    // import here would eagerly load the Agent SDK in PTY mode — see
    // lib/sdk-session-index.js's note). This mirrors the SDK rows the handler
    // lists below, so it is NOT gated on CCV_SDK_MODE (SDK sessions can exist
    // with the env off — e.g. a test shell pins it off).
    try {
      for (const inst of listSdkSessionInstances()) {
        const cwd = inst && typeof inst.cwd === 'string' ? inst.cwd : '';
        const key = inst && typeof inst.instanceKey === 'string' ? inst.instanceKey : '';
        if (cwd && key && normalizeSessionCwd(cwd) === boundCwdNorm) {
          const bp = projectKeyForCwd(cwd);
          if (bp) boundResidueKeys.add(`${bp}\0${key}`);
        }
      }
    } catch (err) { reportSwallowed('resume-route.residue-sdk', err); }
    for (const p of live) {
      // Multi-project (2026-10, review P1): only CLAUDE main PTYs become project
      // tabs. A scratch/$EDITOR shell (ptyKind 'shell') in a differently-named
      // cwd would otherwise surface as a closable "project" tab and flip the
      // Header into the multi-project tab-bar form on its own — violating the
      // single-project parity contract.
      if (p.ptyKind && p.ptyKind !== 'claude') continue;
      if (!currentInstanceKey && p.instanceKey && normalizeSessionCwd(p.cwd || '') === boundCwdNorm) {
        currentInstanceKey = p.instanceKey;
      }
      const proj = projectKeyForCwd(p.cwd);
      processes.push({
        kind: 'main',
        project: proj,
        cwd: p.cwd,
        pid: p.pid,
        active: p.isActive === true,
        busy: _scopeBusy(proj, p.instanceKey || null, turnScopes, streamScopes, _projectName || '', p.cwd || '', boundCwd, boundResidueKeys),
        // Multi-instance (2026-10-06): surface the per-process instanceKey so the web tab bar
        // can tell two concurrent same-cwd instances apart and target attach/close precisely.
        instanceKey: p.instanceKey || null,
      });
    }
  } catch (err) { reportSwallowed('resume-route.live-main', err); }
  // SDK mode (2026-10-12): SDK sessions are NOT PTYs, so listLivePtys() never contains them —
  // without an entry the header's tab/chip source has no anchor for an SDK workspace, and the
  // first launch's PTY-less list collapsed to just the new project. Enumerate the per-cwd SDK
  // session registry (multi-session) as `kind:'main'` entries so each launched workspace shows
  // up exactly like a PTY project. `active` marks the session the SDK composer is bound to;
  // a cwd-stable instanceKey drives exact view routing and the per-session × close path.
  if (process.env.CCV_SDK_MODE === '1') {
    try {
      const sdk = await import('../lib/sdk-manager.js');
      const sdkRows = sdk.listSdkSessions();
      const boundCwd = process.env.CCV_PROJECT_DIR || process.cwd();
      for (const e of sdkRows) {
        if (!e || !e.cwd) continue;
        // Multi-instance (2026-11): dedupe only against a real PTY covering this cwd
        // (a PTY owns the terminal surface). Do NOT dedupe against an already-pushed SDK
        // row — a same-cwd sibling must surface as its own tab, so compare PTY rows only.
        if (processes.some((p) => p && p.pid != null && p.cwd === e.cwd)) continue;
        processes.push({
          kind: 'main',
          project: projectKeyForCwd(e.cwd),
          cwd: e.cwd,
          pid: null,
          active: e.active === true,
          busy: _sdkBusy(e, turnScopes, streamScopes, sdk.getTurnGate, _projectName || '', boundCwd, boundResidueKeys),
          instanceKey: e.instanceKey || null,
        });
      }
      // Bound identity = the cwd's STABLE primary (deterministic boot key), NOT the shared
      // `active` pointer: active flips on every send/attach/switch, so keying the bound tab
      // to it would yank every bound-view client to whatever instance spoke last. Delegate to
      // the sdk-manager resolver so this HTTP identity and the WS `_ccvViewInstance` coherence
      // (server.js `_cohereAttachInstance`) resolve the SAME instance for the same cwd —
      // a duplicated inline derivation here would drift from it (normalization + pick order).
      if (!currentInstanceKey) {
        currentInstanceKey = sdk.resolveBoundPrimaryInstanceKey(boundCwd) || null;
      }
    } catch (err) { reportSwallowed('resume-route.live-sdk', err); }
  }
  sendJson(res, 200, { processes, currentProject: _projectName || '', currentInstanceKey });
}

// POST /api/live-processes/attach { project } — move the main view's PTY
// attachment to the given project's record. Powers the terminal panel after a
// chip view-switch / [+] launch: without it the shared /ws/terminal stream
// stays pinned to the last-spawned project and the viewed project's terminal
// shows the wrong screen (or never starts). Idempotent: re-attaching the
// already-active project is a no-op; unknown projects get 404 and nothing
// changes. Body capped via deps.MAX_POST_BODY like the other POST routes.
function postLiveProcessAttachHandler(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', (chunk) => { body += chunk; if (deps && body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    let project = '';
    let instanceKey = '';
    try {
      const parsed = JSON.parse(body || '{}');
      project = typeof parsed.project === 'string' ? parsed.project : '';
      instanceKey = typeof parsed.instanceKey === 'string' ? parsed.instanceKey : '';
    } catch {
      sendJson(res, 400, { ok: false, reason: 'bad-json' });
      return;
    }
    if (!project && !instanceKey) {
      sendJson(res, 400, { ok: false, reason: 'missing-project' });
      return;
    }
    try {
      const sdkAnchor = instanceKey && findSdkSessionByInstance(instanceKey)
        ? { instanceKey }
        : (!instanceKey && listSdkSessionInstances().length ? { project: project || undefined } : null);
      if (sdkAnchor) {
        const sdk = await import('../lib/sdk-manager.js');
        const r = sdk.attachSdkSession(sdkAnchor);
        if (r.ok) {
          sendJson(res, 200, { ok: true, project, instanceKey: r.instanceKey, running: true, ptyKind: 'sdk', switched: r.switched });
          return;
        }
        if (r.reason === 'ambiguous') {
          sendJson(res, 409, { ok: false, reason: 'ambiguous', candidates: r.candidates || [] });
          return;
        }
        if (instanceKey) {
          sendJson(res, 404, { ok: false, reason: 'not-found' });
          return;
        }
      }
      const { attachPtyFor } = await import('../pty-manager.js');
      const r = attachPtyFor({ project: project || undefined, instanceKey: instanceKey || undefined });
      if (!r.ok) {
        // Multi-instance: an ambiguous project-name-only attach (2+ live same-basename
        // instances) is a 409 with the live candidates, so the client re-issues with an
        // instanceKey instead of silently pinning an arbitrary process.
        if (r.reason === 'ambiguous') {
          sendJson(res, 409, { ok: false, reason: 'ambiguous', candidates: r.candidates || [] });
          return;
        }
        sendJson(res, 404, { ok: false, reason: r.reason || 'not-found' });
        return;
      }
      sendJson(res, 200, { ok: true, project, instanceKey: r.key || instanceKey || null, running: r.running, ptyKind: r.ptyKind, exitCode: r.exitCode, switched: r.switched });
    } catch (err) {
      reportSwallowed('resume-route.attach', err);
      sendJson(res, 500, { ok: false, reason: 'attach-failed' });
    }
  });
}

// POST /api/live-processes/close { project } — kill that project's main PTY
// (the web multi-project tab bar's × button, 2026-10). Destructive, so unlike
// the read-only routes above this is admin-gated: loopback or an authenticated
// remote admin (isAdminReq; killing another user's process over LAN must not be
// possible with a mere view token). 404 when the project has no record. When
// the killed PTY was the terminal's active attachment, the server re-anchors
// the attachment to another live record internally (killedActive in the
// response). When the killed project WAS the bound one and a survivor is still
// live, the server ALSO re-binds its workspace identity (_projectName +
// CCV_PROJECT_DIR) to that survivor and broadcasts workspace_started(rebound:true)
// so every client lands on the survivor (the "当前项目" label would otherwise
// stay on the just-closed project); the response then carries `rebound`.
function postLiveProcessCloseHandler(req, res, parsedUrl, isLocal, deps) {
  // Two gates, both required: admin identity (loopback or authenticated remote
  // admin) AND same-origin browser context. The server intentionally answers
  // CORS preflight permissively for legacy APIs, so without the second gate a
  // cross-site page could kill a project's process through the user's browser
  // (their token/cookie rides along). Same guard the executable-selection
  // endpoints in routes/preferences.js stack on top of isAdminReq.
  if (!isAdminReq(req, isLocal) || !isSameOriginBrowserRequest(req, parsedUrl)) {
    sendJson(res, 403, { ok: false, reason: 'forbidden' });
    return;
  }
  let body = '';
  req.on('data', (chunk) => { body += chunk; if (deps && body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    let project = '';
    let instanceKey = '';
    try {
      const parsed = JSON.parse(body || '{}');
      project = typeof parsed.project === 'string' ? parsed.project : '';
      instanceKey = typeof parsed.instanceKey === 'string' ? parsed.instanceKey : '';
    } catch {
      sendJson(res, 400, { ok: false, reason: 'bad-json' });
      return;
    }
    if (!project && !instanceKey) {
      sendJson(res, 400, { ok: false, reason: 'missing-project' });
      return;
    }
    try {
      const r = await closeWorkspaceInstance({ project, instanceKey, deps });
      if (!r.ok) {
        // Multi-instance: an ambiguous project-name-only close (2+ live same-basename
        // instances) is a 409 with the live candidates, so the client re-issues with an
        // instanceKey instead of killing an arbitrary process.
        if (r.reason === 'ambiguous') {
          sendJson(res, 409, { ok: false, reason: 'ambiguous', candidates: r.candidates || [] });
          return;
        }
        sendJson(res, 404, { ok: false, reason: r.reason || 'not-found' });
        return;
      }
      sendJson(res, 200, { ok: true, project, instanceKey: r.instanceKey || instanceKey || null, killedActive: r.killedActive === true, rebound: r.rebound });
    } catch (err) {
      reportSwallowed('resume-route.close', err);
      sendJson(res, 500, { ok: false, reason: 'close-failed' });
    }
  });
}

const RESUME_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// POST /api/resume-session { sessionUuid, project?, instanceKey? } — TRUE /resume:
// inject `/resume <uuid>` into the target project's live claude PTY so the running
// process switches INTO that session in place. Admin + same-origin gated (it re-points
// a live conversation). See the header comment for the status/reason mapping.
function postResumeSessionHandler(req, res, parsedUrl, isLocal, deps) {
  if (!isAdminReq(req, isLocal) || !isSameOriginBrowserRequest(req, parsedUrl)) {
    sendJson(res, 403, { ok: false, reason: 'forbidden' });
    return;
  }
  let body = '';
  req.on('data', (chunk) => { body += chunk; if (deps && body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    let sessionUuid = '';
    let project = '';
    let instanceKey = '';
    try {
      const parsed = JSON.parse(body || '{}');
      sessionUuid = typeof parsed.sessionUuid === 'string' ? parsed.sessionUuid.trim() : '';
      project = typeof parsed.project === 'string' ? parsed.project : '';
      instanceKey = typeof parsed.instanceKey === 'string' ? parsed.instanceKey : '';
    } catch {
      sendJson(res, 400, { ok: false, reason: 'bad-json' });
      return;
    }
    if (!sessionUuid) {
      sendJson(res, 400, { ok: false, reason: 'missing-session' });
      return;
    }
    // Shape-validate BEFORE it ever reaches the TUI paste buffer (defense-in-depth;
    // sanitizeInbound alone would still let `;`, quotes, `$()` through).
    if (!RESUME_UUID_RE.test(sessionUuid)) {
      sendJson(res, 400, { ok: false, reason: 'bad-uuid' });
      return;
    }
    try {
      // SDK mode: there is no claude PTY to inject `/resume` into — the sdk-manager
      // switches the session identity directly (next user message resumes it).
      // Read the env at request time (not module top) so tests can flip it per case.
      if (process.env.CCV_SDK_MODE === '1') {
        // Concurrency reservation (TOCTOU): two concurrent resumes of the SAME session must
        // not both pass the ownership guard before either binds its writer — that would let
        // two same-cwd instances share one journal. Reserve the uuid synchronously; a second
        // resume of an already-reserved uuid is refused. Released in a finally below.
        if (_inflightResumes.has(sessionUuid)) {
          sendJson(res, 409, { ok: false, reason: 'busy' });
          return;
        }
        _inflightResumes.add(sessionUuid);
        try {
          // Same-cwd twin ownership guard (R7a): same journal-sharing risk as PTY. The guard
          // now sees SDK liveness AND resolves a bare caller (sole live instance = the caller).
          const sdkGuard = await twinOwnershipGuard({
            sessionUuid,
            targetProject: project || (_projectName || ''),
            callerInstanceKey: instanceKey || null,
          });
          if (sdkGuard.ambiguous) {
            sendJson(res, 409, { ok: false, reason: 'ambiguous', owner: { instanceKey: sdkGuard.ownerInstance } });
            return;
          }
          if (sdkGuard.ownedByOther) {
            sendJson(res, 409, { ok: false, reason: 'session-owned', owner: { instanceKey: sdkGuard.ownerInstance } });
            return;
          }
          const sdk = await import('../lib/sdk-manager.js');
          // Multi-session (2026-10-12): honor the requested workspace — resume the VIEWED
          // session, not always the active one. project is the workspace name from the client.
          const anchor = (project || instanceKey)
            ? { project: project || undefined, instanceKey: instanceKey || undefined }
            : undefined;
          const r = sdk.switchToSession(sessionUuid, anchor);
          // Record the live owner so a LATER resume of this same conversation from a sibling
          // is refused (the meta.instance author may be a dead prior owner). The SDK session's
          // own sessionId now reflects the switch (switchToSession set it synchronously), so
          // the guard's holder check reads generation-safe truth.
          if (r.ok) {
            const ownerKey = instanceKey || (sdk.listSdkSessions().find((s) => s.active) || {}).instanceKey || null;
            if (ownerKey) _activeOwners.set(sessionUuid, ownerKey);
            sendJson(res, 200, { ok: true });
            return;
          }
          if (r.reason === 'busy') { sendJson(res, 409, { ok: false, reason: 'busy' }); return; }
          if (r.reason === 'unavailable') { sendJson(res, 409, { ok: false, reason: 'unavailable' }); return; }
          sendJson(res, 400, { ok: false, reason: r.reason || 'bad-uuid' });
          return;
        } finally {
          _inflightResumes.delete(sessionUuid);
        }
      }
      const pm = await import('../pty-manager.js');
      const targetProject = project || (_projectName || '');
      // Multi-instance: a project-name-only resume that matches 2+ live same-basename
      // instances is ambiguous — refuse with the candidates so the client re-issues
      // with an instanceKey (mirror of attach/close).
      let resolvedCallerInstance = instanceKey || null;
      if (targetProject) {
        const live = pm.liveInstancesForProject(targetProject);
        if (!instanceKey && live.length > 1) {
          sendJson(res, 409, { ok: false, reason: 'ambiguous', candidates: live });
          return;
        }
        // Caller-identity fallback (review P0): when the client sends no instanceKey
        // (single-instance bound view, Electron tabs, older bundles) and the project
        // has exactly ONE live claude instance, that instance IS the caller. Without
        // this the twin guard below would misread "no declared identity" as "another
        // instance" and 409 a legitimate self-resume of the live instance's own
        // conversation. Only a single live instance is unambiguous; 0 or 2+ leave it
        // null (2+ already returned above).
        if (!resolvedCallerInstance && live.length === 1) {
          resolvedCallerInstance = live[0].instanceKey || null;
        }
      }
      // Strict target-kind gate (no active-PTY fallback): never inject into the wrong
      // project's conversation when the anchor doesn't resolve, and never into a shell.
      if (pm.getPtyKindFor({ project: targetProject || undefined, instanceKey: instanceKey || undefined }) !== 'claude') {
        sendJson(res, 404, { ok: false, reason: 'not-found' });
        return;
      }
      // Same-cwd twin ownership guard (R7a): refuse to resume a conversation that a
      // DIFFERENT live claude instance is actively writing — two claude processes on
      // one journal is certain corruption. Dead/legacy/own conversations pass.
      const guard = await twinOwnershipGuard({ sessionUuid, targetProject, callerInstanceKey: resolvedCallerInstance });
      if (guard.ownedByOther) {
        sendJson(res, 409, { ok: false, reason: 'session-owned', owner: { instanceKey: guard.ownerInstance } });
        return;
      }
      const chatQueue = await import('../lib/chat-queue.js');
      const r = await chatQueue.injectResumeCommand(sessionUuid, { project: targetProject || undefined, instanceKey: instanceKey || undefined });
      if (r.ok) {
        // Session identity just changed — drop any still-queued composer messages so a
        // message typed for the OLD conversation never drains into the resumed one.
        try { chatQueue.clear({ project: targetProject || undefined, instanceKey: instanceKey || undefined }); } catch (err) { reportSwallowed('resume-route.clear-queue', err); }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (r.reason === 'busy') { sendJson(res, 409, { ok: false, reason: 'busy' }); return; }
      if (r.reason === 'bad-uuid') { sendJson(res, 400, { ok: false, reason: 'bad-uuid' }); return; }
      if (r.reason === 'no-deps') { sendJson(res, 409, { ok: false, reason: 'unavailable' }); return; }
      sendJson(res, 500, { ok: false, reason: r.reason || 'inject-failed' });
    } catch (err) {
      reportSwallowed('resume-route.resume', err);
      sendJson(res, 500, { ok: false, reason: 'resume-failed' });
    }
  });
}

export const resumeRoutes = [
  { method: 'GET', match: 'exact', path: '/api/resume-sessions', handler: getSessionsHandler },
  { method: 'GET', match: 'exact', path: '/api/live-processes', handler: getLiveProcessesHandler },
  { method: 'POST', match: 'exact', path: '/api/live-processes/attach', handler: postLiveProcessAttachHandler },
  { method: 'POST', match: 'exact', path: '/api/live-processes/close', handler: postLiveProcessCloseHandler },
  { method: 'POST', match: 'exact', path: '/api/resume-session', handler: postResumeSessionHandler },
];

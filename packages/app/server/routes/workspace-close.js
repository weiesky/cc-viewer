// Shared targeted workspace close + rebound logic (2026-12).
//
// This is the single source of truth for "close ONE live workspace instance"
// (by project name and/or instanceKey), extracted from routes/resume.js's
// /api/live-processes/close handler so it can also power the targeted branch of
// POST /api/workspaces/stop (routes/workspaces.js). Extracting verbatim keeps
// the subtle survivor-cwd / rebound ordering invariants in one place — never
// duplicate them per route.
//
// Boundary note (verify:boundaries): routes (L3) may import lib/ (L1) and
// interceptor / pty-manager (L2) per the existing house pattern (resume.js,
// session-pin.js, logs.js). This module deliberately performs NO HTTP shaping:
// it returns a result object and each caller maps it to its own status codes.

import { realpathSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { initForWorkspace, retireInstance, releaseInstance } from '../interceptor.js';
// Static import (not the route-local dynamic import) so the close-rebind helper
// can call listLivePtys synchronously — a static import keeps the single shared
// module instance, and module state is shared either way.
import { listLivePtys } from '../pty-manager.js';
import { projectKeyForCwd } from '../lib/system-prompt-snapshots.js';
import { readClaudeProjectModel } from '../lib/context-watcher.js';
import { bumpWorkspacesVersion } from '../lib/file-access-policy.js';
import { sseWrite } from '../lib/wire-compress.js';
import { reportSwallowed } from '../lib/error-report.js';
import { findSdkSessionByInstance, listSdkSessionInstances } from '../lib/sdk-session-index.js';

// Active ownership registry (2026-11, in-memory): uuid → instanceKey of the instance that
// most recently resumed/bound that conversation. meta.json's `meta.instance` is
// first-write-wins (never rewritten on resume), so after a resume it names a possibly-DEAD
// prior owner — not the live writer. This registry is the live source of truth for "who is
// writing this uuid NOW"; it lets the guard (a) refuse a SECOND resume of a conversation a
// live sibling already holds (journal sharing), and (b) allow resuming a session whose
// recorded owner is alive but NOT currently writing it (the deterministic boot key is
// re-created every launch, so "owner live" alone would wrongly block every history resume).
// Populated on successful resume (route). An entry is authoritative while its owner instance
// is live AND still on this conversation (checked against the SDK session's own sessionId —
// generation-scoped, cleared on teardown/rebuild); a dead-owner or moved-on entry is dropped.
// Entries are also dropped on the owning instance's close.
//
// Owned here (moved out of resume.js) and re-exported so resume.js's twin-resume
// guard shares the SAME Map instance — two copies would break the twin guard.
export const _activeOwners = new Map(); // uuid → instanceKey

// Does any LIVE claude instance (PTY or SDK) still share this cwd after a close? The
// killed record is already out of the registry by the time this runs, so a cwd match here
// is a SURVIVING sibling. Guards the scratch-reap AND the project-scope cleanup below:
// reaping either while a same-cwd sibling lives would kill the sibling's shells / reset
// its spinner+turn state (it shares the project scope bucket).
function _hasSurvivorSharingCwd(cwd) {
  if (!cwd) return false;
  // Claude instances only: a scratch/shell PTY sharing the cwd must NOT count as a sibling
  // (it would suppress the scope cleanup and re-introduce the permanent-spinner leak).
  if (listLivePtys().some((p) => p && p.ptyKind === 'claude' && p.cwd === cwd)) return true;
  try {
    for (const s of listSdkSessionInstances()) { if (s && s.cwd === cwd) return true; }
  } catch (err) { reportSwallowed('workspace-close.survivor', err); }
  return false;
}

/**
 * Close ONE live workspace instance (its main claude PTY and/or resident SDK
 * session), then rebind the server's bound workspace identity to a survivor
 * when the closed instance WAS the bound one. This is the exact logic that
 * powered /api/live-processes/close, now shared with /api/workspaces/stop.
 *
 * Admin identity + same-origin gating are the CALLER's responsibility (each
 * route enforces its own gate before invoking this).
 *
 * @param {object} opts
 * @param {string} [opts.project] - the workspace/project NAME (projectKeyForCwd form).
 * @param {string} [opts.instanceKey] - the minted `ccv-[0-9a-f]+` instance key.
 * @param {object} opts.deps - the server deps bag (clients, startLogWatch,
 *   statsWorker, startStatsWorker, startStreamingStatusTimer, projectName,
 *   clearScopeRuntimeFor, …).
 * @returns {Promise<{ok:true, project:string, instanceKey:string|null,
 *   killedActive:boolean, rebound:object|null}
 *   | {ok:false, reason:'ambiguous', candidates:Array}
 *   | {ok:false, reason:string}>}
 */
export async function closeWorkspaceInstance({ project, instanceKey, deps }) {
  const sdkByInstance = instanceKey ? findSdkSessionByInstance(instanceKey) : null;
  let r;
  let survivorRecords = null;
  if (sdkByInstance) {
    const sdk = await import('../lib/sdk-manager.js');
    r = sdk.closeSdkSession({ instanceKey });
    survivorRecords = listSdkSessionInstances().map((s) => ({ key: s.instanceKey, cwd: s.cwd, isActive: s.active === true }));
  } else {
    const { killPtyFor } = await import('../pty-manager.js');
    r = killPtyFor({ project: project || undefined, instanceKey: instanceKey || undefined });
    if (!r.ok && r.reason === 'not-found' && listSdkSessionInstances().length) {
      const sdk = await import('../lib/sdk-manager.js');
      r = sdk.closeSdkSession({ project: project || undefined, instanceKey: instanceKey || undefined });
      if (r.ok) survivorRecords = listSdkSessionInstances().map((s) => ({ key: s.instanceKey, cwd: s.cwd, isActive: s.active === true }));
    }
  }
  if (!r.ok) {
    // Multi-instance: an ambiguous project-name-only close (2+ live same-basename
    // instances) surfaces the live candidates so the caller re-issues with an
    // instanceKey instead of killing an arbitrary process.
    if (r.reason === 'ambiguous') {
      return { ok: false, reason: 'ambiguous', candidates: r.candidates || [] };
    }
    return { ok: false, reason: r.reason || 'not-found' };
  }
  // Bound-project rebound (2026-10): when the closed PTY WAS the server's bound
  // project, the binding (projectName / CCV_PROJECT_DIR / log dir) would otherwise
  // keep pointing at a dead project — the "当前项目" label stays on the just-closed
  // name while the survivor is left as a mere chip. Rebind to a survivor and
  // broadcast workspace_started so every client (including the closing tab) lands
  // on the survivor. Judgment is by the killed record's ORIGINAL cwd vs
  // CCV_PROJECT_DIR — never by basename, or a same-name twin close would false-hit.
  // case① reap correctness: capture the PRE-REBIND bound cwd NOW. _maybeRebindAfterClose
  // moves CCV_PROJECT_DIR to the survivor (dir-only rebind for a same-basename survivor),
  // so reading it at reap time would misclassify the killed BOUND workspace as foreign
  // and miss its '' bucket — a permanent spinner on the rebound survivor (review P1-2).
  const preRebindBoundCwd = process.env.CCV_PROJECT_DIR || process.cwd();
  let rebound = null;
  try {
    rebound = _maybeRebindAfterClose(r, deps, survivorRecords);
  } catch (err) { reportSwallowed('workspace-close.rebind', err); }
  // Retire/release the closed SDK session's writer routing (M4): a closed RANDOM
  // (fresh) key is retired so its draining traffic can't move the live pointers back;
  // a DETERMINISTIC cwd key is only RELEASED (cleared), never retired — a later normal
  // relaunch re-creates that key, and retiring it would permanently freeze the
  // legitimate rebuilt session. SDK close only (r.wasFreshKey is set by closeSdkSession;
  // PTY kills carry no wasFreshKey and are never retired here).
  if (r.wasFreshKey === true && r.instanceKey) {
    try { retireInstance(r.instanceKey); } catch (err) { reportSwallowed('workspace-close.retire', err); }
  } else if (r.wasFreshKey === false && r.instanceKey) {
    try { releaseInstance(r.instanceKey); } catch (err) { reportSwallowed('workspace-close.release', err); }
  }
  // Drop the closed instance's active-owner entries so a conversation it held becomes
  // resumable by the survivor (the owner is no longer live).
  if (r.instanceKey) {
    deps.onCompactionTargetClosed?.(r.instanceKey);
    for (const [uuid, owner] of _activeOwners) { if (owner === r.instanceKey) _activeOwners.delete(uuid); }
  }
  // A same-cwd SURVIVOR (PTY or SDK) still owns this project's project-level scope
  // bucket + scratch shells — do NOT reap them, or the surviving sibling loses its
  // spinner/turn state and its mini-terminals. Compute once, guard the project-level
  // cleanup below.
  const survivorSharesCwd = _hasSurvivorSharingCwd(r.cwd);
  // A PTY killed here fires no Stop POST, so its scope's streaming/turn
  // bucket would stay `active:true` forever — the heartbeat/streaming timer
  // keeps re-broadcasting it and the client's 30s staleness escape is
  // perpetually reset by those same frames (the permanent-spinner leak).
  // Reap the scope(s) it owned. Project-level buckets (the legacy shape, and
  // the first-turn twin bucket before Plan C) are keyed `projectKeyForCwd(cwd)`
  // with instance=null; Plan C (2026-12) makes the twin START instance-keyed,
  // so we must ALSO reap the killed instance's own bucket — it is instance-keyed,
  // the survivor has its OWN instance bucket, and no Stop hook fires on a kill.
  try {
    if (r.cwd && deps.clearScopeRuntimeFor) {
      const { normalizeProducerScope, scopeKeyOf } = await import('../lib/scope-router.js');
      const proj = projectKeyForCwd(r.cwd);
      // Project-level bucket: only reap when no same-cwd survivor still owns it.
      if (!survivorSharesCwd) {
        // case①: a FOREIGN same-basename close (r.cwd differs from the bound cwd)
        // keeps its instance — it must NOT fold to '' and wipe the bound workspace.
        const n = normalizeProducerScope({ project: proj, instance: null, cwd: r.cwd }, deps.projectName || '', preRebindBoundCwd);
        deps.clearScopeRuntimeFor(scopeKeyOf(n.project, n.instance));
      }
      // Instance-keyed bucket (Plan C): reap the killed instance's own bucket —
      // but ONLY when the normalization keeps an instance. For the BOUND project
      // the scope folds to the shared '' bucket, which the survivor lights too —
      // clearing it would kill the survivor's spinner/turn state (the exact harm
      // the survivorSharesCwd guard above exists to prevent). A non-bound twin's
      // bucket stays `proj\0instance` — its own key, unaffected by the survivor's.
      // PTY kills report the instanceKey as `key`; SDK closes report it as
      // `instanceKey`/`key`.
      const killedInstance = r.instanceKey || r.key || null;
      if (killedInstance) {
        const n = normalizeProducerScope({ project: proj, instance: killedInstance, cwd: r.cwd }, deps.projectName || '', preRebindBoundCwd);
        if (n.instance) deps.clearScopeRuntimeFor(scopeKeyOf(n.project, n.instance));
      }
    }
  } catch (err) { reportSwallowed('workspace-close.clear-scope', err); }
  // Closing a project/instance must also reap its scratch (mini-terminal) shells, or
  // the viewed-then-switched-away workspace's shells stay alive as orphans until a
  // full workspacesStop/process exit. The killed record's original spawn cwd keys
  // the scratch buckets; scratch cwds were realpathSync-normalized at the upgrade,
  // so match BOTH path spaces — when the workspace dir was later deleted,
  // realpathSync(raw) throws and the raw spawn cwd is the only way to still hit the
  // (realpath-keyed) bucket. Skip the reap when a surviving live claude record shares
  // the cwd (a deliberate same-cwd second instance): its viewers still use those
  // shared scratch shells.
  try {
    if (r.cwd && !survivorSharesCwd) {
      // Build the candidate set in BOTH path spaces (raw spawn cwd + realpath).
      // A deleted workspace dir makes realpathSync(raw) throw — then fall back to
      // realpath(dirname)+basename, which still resolves a deleted LEAF dir through
      // macOS's /tmp→/private/tmp and /var→/private/var symlinks (the exact case
      // where the realpath-keyed bucket would otherwise be missed and leak).
      const cands = [r.cwd];
      const add = (p) => { if (p && !cands.includes(p)) cands.push(p); };
      try {
        add(realpathSync(r.cwd));
      } catch {
        try { add(join(realpathSync(dirname(r.cwd)), basename(r.cwd))); } catch { /* give up */ }
      }
      const { killScratchForCwd } = await import('../scratch-pty-manager.js');
      killScratchForCwd(cands);
    }
  } catch (err) { reportSwallowed('workspace-close.kill-scratch', err); }
  return { ok: true, project, instanceKey: r.instanceKey || r.key || instanceKey || null, killedActive: r.killedActive === true, rebound };
}

// Bound-project rebound helper (2026-10). After killPtyFor removed the BOUND
// project's PTY, pick a surviving live claude record and re-bind the server's
// workspace identity to it. A full rebind additionally broadcasts
// workspace_started (with `rebound:true` / `reboundFrom`) so the affected SSE
// clients re-scope to the survivor; a DIR-ONLY rebind (a same-name twin owns
// the name's session space) moves CCV_PROJECT_DIR without broadcasting.
// Returns { project, cwd } when a rebind happened, else null (closed project
// was not the bound one / no survivor / a same-cwd twin still lives / Electron
// multi-tab).
// May throw only BEFORE the rebind is applied (a pre-state-change failure →
// the caller wraps it into a 200 with rebound:null, which is accurate then);
// after the state change it never throws (the restart side-effects are each
// wrapped), so a returned rebound always matches reality.
//
// ORDERING INVARIANT: the broadcast (full rebind only) is emitted BEFORE the
// best-effort feed/timer restarts, and the whole kill→rebind→broadcast block
// is synchronous (no await) — under Node's single thread no interleaved
// request can observe a half-applied rebind, and a throwing side-effect can no
// longer strand the "binding moved but nobody was told" state (the broadcast
// has already gone out by then).
function _maybeRebindAfterClose(killResult, deps, survivorRecords = null) {
  // Electron multi-tab: the manager process does NOT own log init (the tab
  // workers do); mirroring workspaces.js:56, skip rebind entirely there.
  if (process.env.CCV_ELECTRON_MULTITAB === '1') return null;
  const killedCwd = typeof killResult.cwd === 'string' ? killResult.cwd : '';
  const boundCwd = process.env.CCV_PROJECT_DIR || process.cwd();
  // Exact-cwd equality, no realpath — both sides stay in the same path space
  // (a realpath would split /tmp vs /private/tmp and miss the hit).
  if (!killedCwd || killedCwd !== boundCwd) return null;

  // Pick the survivor: a still-live CLAUDE record (listLivePtys also returns
  // 'shell' scratch PTYs, which /api/live-processes itself filters out of its
  // own processes[]), preferring the record killPtyFor just re-anchored the
  // terminal attachment to (reattachedTo), then the terminal's live attachment
  // (isActive — preserves the launch-time invariant bound == attached), else
  // the first live claude record in Map order.
  //
  // An SDK close passes survivorRecords built from listSdkSessionInstances() (SDK
  // sessions ONLY); when that list is empty after the close, the survivor may
  // still be a claude PTY. Fall back to the PTY registry in that case, or the
  // bound identity would stay pointing at the just-closed SDK project even
  // though a live PTY survivor exists (P2 — survivor-rebind missed on a
  // cross-backend close). A PTY close passes survivorRecords=null and already
  // takes this fallback.
  const livePtySurvivors = () => listLivePtys().filter((p) => p && p.cwd && (!p.ptyKind || p.ptyKind === 'claude'));
  const live = (survivorRecords && survivorRecords.length) ? survivorRecords : livePtySurvivors();
  if (!live.length) return null;
  // A same-cwd TWIN of the closed bound project still lives → the bound
  // identity (same project name, same log dir) is already correct for it;
  // rebinding away would only wipe that twin's session bindings for nothing.
  if (live.some((p) => p.cwd === killedCwd)) return null;
  const survivor = live.find((p) => p.key === killResult.reattachedTo)
    || live.find((p) => p.isActive)
    || live[0];
  if (!survivor || !survivor.cwd) return null;

  const killedName = projectKeyForCwd(killedCwd);
  const survivorProject = projectKeyForCwd(survivor.cwd);
  // initForWorkspace's scoped resetSessions keys on the SANITIZED project name
  // (v2-writer.js). So any time the CLOSED project's name still has a live
  // record (a same-name twin in another dir, or the survivor itself is a
  // same-name twin), running initForWorkspace would wipe that LIVE project's
  // session bindings. In every such case the project NAME (and thus the log
  // dir) does not change — so do a DIR-ONLY rebind instead: point
  // CCV_PROJECT_DIR at the survivor (file-tree/git/skills/allowlist roots follow
  // the live project) while skipping initForWorkspace entirely.
  const closedNameStillLive = live.some((p) => projectKeyForCwd(p.cwd) === killedName);
  const survivorIsSameName = survivorProject === killedName;
  const dirOnly = closedNameStillLive || survivorIsSameName;

  let result;
  if (dirOnly) {
    // _projectName / _logDir stay (same sanitized name — already correct);
    // only the bound ROOT moves to the surviving twin's directory. No broadcast
    // either (see below): the name — and with it every client's SSE scope stamp
    // — is unchanged, so there is nothing to re-scope.
    result = { projectName: killedName };
  } else {
    result = initForWorkspace(survivor.cwd);
  }
  process.env.CCV_PROJECT_DIR = survivor.cwd;
  // The file-access allowlist caches its roots (including the bound project
  // dir) and is only invalidated on register/remove or LOG_DIR change — none of
  // which fire on a close-rebind. Bump it so the survivor's dir is an allowed
  // root even when it never went through this server's registerWorkspace.
  try { bumpWorkspacesVersion(); } catch (err) { reportSwallowed('workspace-close.rebind.roots', err); }

  // Broadcast workspace_started to EVERY SSE client (same fan-out as launch,
  // workspaces.js:101-107) BEFORE the throwable side-effects below, so a
  // failure there can't leave "binding moved but clients untold" — but ONLY for
  // a full rebind. A dir-only rebind keeps the project NAME — and with it every
  // client's SSE scope stamp — moving only the bound ROOT to the survivor's dir,
  // so there is nothing for any client to re-scope: a broadcast would needlessly
  // hard-reset every same-name viewer mid-stream for a root-only change.
  // Deliberately NO load_start/load_chunk/load_end replay: a global replay
  // would pour the survivor's transcript into a tab that is viewing a THIRD
  // project (the launch path has the same hazard and is why its fan-out is
  // scope-filtered + identity-tagged; see workspace-launch.js). Each AFFECTED
  // client re-scopes and cold-loads its own view on receipt (the `rebound:true`
  // marker + its own local view state decide; see the workspace_started
  // handler in AppBase.jsx).
  if (!dirOnly) {
    const payload = `event: workspace_started\ndata: ${JSON.stringify({
      projectName: result.projectName,
      path: survivor.cwd,
      claudeProjectModel: readClaudeProjectModel(survivor.cwd),
      rebound: true,
      // The project name this client's SSE scope was stamped with before the
      // rebind. Clients whose SSE (or an attach/parallel view) is still pinned
      // to it are the affected domain and must reset + reconnect; a tab viewing
      // an unrelated project must keep its view and its live feed.
      reboundFrom: killedName,
    })}\n\n`;
    const clients = (deps && deps.clients) || [];
    clients.forEach((client) => {
      try { sseWrite(client, payload); } catch (err) { reportSwallowed('workspace-close.rebind.write', err); }
    });
  }

  // Best-effort feed/timer restarts for the new bound project. Without
  // startLogWatch the survivor's writer activity hits "no feed → drop" and the
  // real-time pane never updates until a manual refresh; statsWorker/
  // streamingStatusTimer mirror workspaces.js:71-75. All deps.* are
  // optional-chained so unit tests need only stub what they assert on. Each is
  // individually wrapped AND runs AFTER the broadcast: if one throws it is
  // reported and swallowed, never turning the (already-applied) rebind into a
  // misleading rebound:null on the 200 response.
  if (deps && typeof deps.startLogWatch === 'function') {
    try { deps.startLogWatch(); } catch (err) { reportSwallowed('workspace-close.rebind.logwatch', err); }
  }
  if (deps && !deps.statsWorker && typeof deps.startStatsWorker === 'function') {
    try { deps.startStatsWorker(); } catch (err) { reportSwallowed('workspace-close.rebind.stats', err); }
  }
  if (deps && typeof deps.startStreamingStatusTimer === 'function') {
    try { deps.startStreamingStatusTimer(); } catch (err) { reportSwallowed('workspace-close.rebind.stream', err); }
  }
  return { project: result.projectName, cwd: survivor.cwd };
}

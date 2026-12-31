// Shared workspace-launch orchestration, extracted from routes/workspaces.js so the
// existing `POST /api/workspaces/launch` handler and the new `POST /api/workspaces/create`
// handler drive the SAME bind/spawn/broadcast path (single source of truth, no drift).
//
// This module deliberately does NOT read the request or write the response: it returns a
// payload describing what happened, and each caller shapes its own HTTP response. That
// keeps the create endpoint free to append its idempotency fields (created/reused/attached)
// on top of the launch result without re-implementing any of the bind/spawn logic.
//
// Boundary: L3 routes module. Imports L2 (interceptor, pty-manager, workspace-registry)
// and L1 (lib/*). sdk-manager is a gated dynamic import so PTY-mode processes never load
// the (optional) Agent SDK — precedent: routes/resume.js.

import {
  initForWorkspace, markContinuedLaunch, markForkSession, markResumeSession,
  getLiveLogSource, isContinuedLaunch,
} from '../interceptor.js';
import { LOG_DIR } from '../../findcc.js';
import { migrationStatus } from '../lib/v2/migrate-prompt.js';
import { reportSwallowed } from '../lib/error-report.js';
import { stripContinuationArgs } from '../lib/continuation-args.js';
import { readClaudeProjectModel } from '../lib/context-watcher.js';
import { countLogEntries, streamRawEntriesAsync } from '../lib/log-stream.js';
import { sseWrite } from '../lib/wire-compress.js';
import { filterClientsByViewProject, filterClientsToProjectViewers } from '../lib/v2/view-router.js';

// P2: claude continuation flags — the workspace launcher injects `-c` itself
// (WorkspaceList's logCount heuristic), so argv scanning in cli.js never sees
// it; this is detection channel ② of interceptor.isContinuedLaunch().
const CONTINUE_FLAGS = new Set(['-c', '--continue', '-r', '--resume']);
// Explicit resume flags — continued for the migrate prompt, but `-c` folder
// adoption must NOT fire (it targets the latest main session, not the user's
// chosen one). Mirrors cli.js's CCV_RESUME channel.
const RESUME_FLAGS = new Set(['-r', '--resume']);

/**
 * Register + bind + spawn + broadcast a workspace at an EXISTING directory.
 * The caller is responsible for validating/creating `wsPath` and for the auth gate.
 *
 * @param {object} opts
 * @param {string} opts.wsPath - absolute, canonical path of the workspace cwd (must exist).
 * @param {string[]} [opts.extraArgs=[]] - extra claude flags forwarded to the spawn.
 * @param {boolean} [opts.forceNew=false] - spawn a brand-new instance on the same cwd
 *   instead of re-attaching to the live one, and never continue its conversation.
 * @param {object} opts.deps - the server deps bag (clients, startLogWatch, statsWorker,
 *   startStatsWorker, startStreamingStatusTimer, launchCallback, setWorkspaceLaunched,
 *   isSdkMode, workspaceClaudeArgs/Path/IsNpmVersion, actualPort, protocol, INTERNAL_TOKEN,
 *   wireV3, …).
 * @returns {Promise<{projectName: string, instanceKey: string|null,
 *   pty: {spawned: boolean, attached: boolean}|null, sdkAttached: boolean|null,
 *   electron: boolean}>}
 */
export async function launchRegisteredWorkspace({ wsPath, extraArgs = [], forceNew = false, deps }) {
  const { registerWorkspace } = await import('../workspace-registry.js');
  const entry = await registerWorkspace(wsPath);

  // Electron multi-tab mode: the management server only fires the callback,
  // all log-related work (initForWorkspace, watchLogFile, spawnClaude) is done by the tab-worker child process.
  if (process.env.CCV_ELECTRON_MULTITAB === '1') {
    if (deps.launchCallback) {
      // Forward forceNew so main's createTab skips its same-realpath dedupe
      // (a second tab on the current directory is the intended outcome). Strip
      // continuation flags here too — the IPC handler is not the only entry
      // (a non-Electron browser can POST the mgmt server directly).
      const forwardedArgs = Array.isArray(extraArgs) ? extraArgs : [];
      deps.launchCallback(wsPath, forceNew ? stripContinuationArgs(forwardedArgs) : forwardedArgs, forceNew);
    }
    deps.setWorkspaceLaunched(true);
    return { projectName: entry.projectName, instanceKey: null, pty: null, sdkAttached: null, electron: true };
  }

  // Non-Electron mode (web / CLI): full logic
  // forceNew is forwarded: when spawning a second same-cwd instance,
  // initForWorkspace must keep the live twin's session bindings/owner.lock and
  // clear only launch-boundary state (see interceptor).
  // SDK +1 keeps the same-cwd sibling LIVE (and the new child always carries
  // x-ccv-instance), so initForWorkspace must NOT run resetForLiveRelaunch's
  // project-level clear — that would drain the surviving sibling's in-flight
  // `_pendingNoSidByInstance`/`_lateHandles`. preserveLiveTwin skips the writer reset.
  // Gate on the EXACT cwd (not the sanitized basename): a same-named DIFFERENT directory
  // is a different project and must still reset.
  let launchedInstanceKey = null;
  const prevCwd = process.env.CCV_PROJECT_DIR || '';
  // Same-cwd forceNew adds a sibling instance to the CURRENT project (SDK "+1" and
  // PTY "New Session" alike); a forceNew into a DIFFERENT directory is a plain
  // switch. Gate on the EXACT cwd, not the sanitized basename.
  const isSameCwdForceNew = !!forceNew && prevCwd === wsPath;
  const isSameCwdSdkForceNew = !!(deps.isSdkMode && isSameCwdForceNew);
  const result = initForWorkspace(wsPath, { forceNew, preserveLiveTwin: isSameCwdSdkForceNew });
  process.env.CCV_PROJECT_DIR = wsPath;

  // Start log watch (S6b: v2 live feed when the v2 writer is active)
  deps.startLogWatch();

  // Start the stats worker (if not already running)
  if (!deps.statsWorker) deps.startStatsWorker();
  deps.startStreamingStatusTimer();

  // P2 detection channel ②: the workspace launcher injects -c/--continue/-r/--resume (whether
  // or not it goes through the PTY branch, it must be marked — the migrate prompt's "continued" semantics depend only on the args themselves).
  const mergedArgs = [...deps.workspaceClaudeArgs, ...(Array.isArray(extraArgs) ? extraArgs : [])];
  // forceNew: a clean conversation in a folder that already has logs — never continue.
  // Strip the continuation family from the merged args too (defense in depth:
  // process-wide workspaceClaudeArgs could carry one, e.g. `ccv -r <uuid>`) and
  // skip the continuation markers so the migrate prompt is not told this launch
  // continued.
  const effectiveArgs = forceNew ? stripContinuationArgs(mergedArgs) : mergedArgs;
  if (!forceNew) {
    if (mergedArgs.some((a) => CONTINUE_FLAGS.has(a))) markContinuedLaunch();
    // `--fork-session`: a continuation that mints a NEW session id on purpose —
    // `-c` folder adoption must NOT fire for it.
    if (mergedArgs.includes('--fork-session')) markForkSession();
    // `-r`/`--resume`: user-chosen target session — adoption must not redirect
    // it to the latest main session.
    if (mergedArgs.some((a) => RESUME_FLAGS.has(a))) markResumeSession();
  }

  // SDK mode (2026-10-12, per-cwd multi-session): launch = register/activate this cwd's
  // resident SDK session — NOT a phantom claude PTY the SDK UI never consumes. PTY mode is
  // untouched (the proxyPort branch below stays PTY-only).
  // forceNew (2026-11): APPEND a same-cwd sibling session with a fresh random instanceKey
  // (createSdkSession) — the existing session(s) stay LIVE (no teardown, no retire). The
  // returned instanceKey lets the client pin the new sibling's empty view.
  // Tracks whether the launch ATTACHED to an already-live SDK session (true) versus
  // creating/initializing a new one (false), so the caller's idempotency `attached` field
  // is accurate — `attached` means "reused a live process/session", not merely "a session
  // is now active". A forceNew sibling and a brand-new cwd init are NOT attaches.
  let sdkAttached = null;
  if (deps.isSdkMode) {
    try {
      const sdk = await import('../lib/sdk-manager.js');
      if (forceNew) {
        // +1 SIBLING (2026-11): append a fresh same-cwd session, leaving the existing
        // one(s) alive. The old sibling stays live, so it must NOT be retired —
        // retirement would freeze a live session's writer routing (cold-load, the
        // "current" pointer, fresh-launch clearing). retireInstance only ever runs on
        // an EXPLICIT close (routes/resume.js), and only for a random fresh key.
        const r = sdk.createSdkSession(wsPath, sdk.getSdkLaunchConfig() || undefined);
        launchedInstanceKey = (r && r.instanceKey) || null;
        // A forceNew sibling is a NEW session, not a re-attach — sdkAttached stays false.
        sdkAttached = false;
      } else if (!sdk.setActiveSdkSession(wsPath)) {
        // New cwd: register a session carrying the PROCESS-LEVEL launch config template
        // (registered by cli.js at boot) so its query gets the proxy env / model /
        // permission / executable — without it the child would bypass the ccv proxy
        // (no transcript) and skip the per-cwd routing header. Process-global callbacks
        // (broadcast/turn-end) are reused via initSdkSession's only-if-provided guard.
        sdk.initSdkSession(wsPath, result.projectName, sdk.getSdkLaunchConfig() || undefined);
        // A brand-new session is initialized here — not an attach.
        sdkAttached = false;
      } else {
        // setActiveSdkSession succeeded: an already-live session was re-activated (reuse).
        sdkAttached = true;
      }
    } catch (err) { reportSwallowed('workspaces.sdk-launch', err); }
  }

  // Start the PTY
  let pty = null;
  const proxyPort = process.env.CCV_PROXY_PORT;
  if (proxyPort && !deps.isSdkMode) {
    // Multi-instance (2026-10-06): spawnClaude now mints a fresh instanceKey per call and
    // no longer kills an existing same-cwd record, so re-launching an ALREADY-LIVE cwd
    // here would silently start a duplicate claude. ensurePtyForCwd restores the intended
    // "re-open = reuse" semantics: attach to the live record instead of re-spawning.
    // forceNew skips the reuse scan on purpose (fresh session on the current root).
    const { ensurePtyForCwd } = await import('../pty-manager.js');
    const launched = await ensurePtyForCwd({ cwd: wsPath, proxyPort: parseInt(proxyPort), extraArgs: effectiveArgs, claudePath: deps.workspaceClaudePath, isNpmVersion: deps.workspaceIsNpmVersion, serverPort: deps.actualPort, serverProtocol: deps.protocol, internalToken: deps.INTERNAL_TOKEN, forceNew });
    // Only a forceNew launch may pin the client to the spawned instance —
    // ordinary launches keep the legacy bound-channel replay (attaching to a
    // reused record returns its key too, but pinning there would bypass the
    // workspace_started reset path for no benefit).
    launchedInstanceKey = forceNew ? (launched.key || null) : null;
    // Mirror ensurePtyForCwd's verdict verbatim: spawned = a fresh process was
    // minted, attached = we re-used the live same-cwd record. Both false means
    // nothing spawned (cwd blank / spawn skipped) — the caller maps this to its
    // idempotency fields.
    pty = { spawned: launched.spawned === true, attached: launched.attached === true };
  }

  deps.setWorkspaceLaunched(true);

  // Notify all SSE clients.
  // Sibling launch (ANY same-cwd forceNew — SDK "+1" and PTY "New Session" alike):
  // the workspace_started carries `sibling:true` + the new instanceKey so a
  // NON-launching client does NOT hard-reset the live sibling it is currently
  // viewing. Only a SAME-cwd forceNew is a sibling — a forceNew into a DIFFERENT
  // directory changes the bound project and keeps the normal reset+reload.
  const isSiblingLaunch = isSameCwdForceNew && !!launchedInstanceKey;
  const startedPayload = `event: workspace_started\ndata: ${JSON.stringify({ projectName: result.projectName, path: wsPath, ...(entry.profileNeedsReview ? { profileNeedsReview: true } : {}), claudeProjectModel: readClaudeProjectModel(wsPath), ...(isSiblingLaunch ? { sibling: true, instanceKey: launchedInstanceKey } : {}) })}\n\n`;
  deps.clients.forEach(client => {
    try {
      sseWrite(client, startedPayload);
    } catch {}
  });

  // Scope-filtered reload (workspace-switch crosstalk fix, 2026-12):
  //  - recipients: PROJECT-LEVEL viewers of the launched project only — stamped
  //    with the target OR unstamped (followers of the bound domain). Foreign
  //    projects, instance-stamped sibling views, and attached-session (sid)
  //    views are excluded: their baselines are owned by their own cold loads +
  //    the scoped live feed, and a project-level reload would pour the wrong
  //    (or another instance's) history over them. Old-bound-name tabs are
  //    indistinguishable from explicit old-project viewers (both carry the
  //    connect-time stamp), so they re-scope themselves client-side on the
  //    workspace_started frame — the close-rebind contract.
  //  - snapshot ONCE, synchronously after the workspace_started fan-out and
  //    BEFORE the first await: a connection that joins mid-broadcast must never
  //    receive load chunks without their load_start/load_end.
  //  - identity: load_start/load_end carry `project` so the client can drop a
  //    mis-routed frame defensively; load_chunk stays a bare array (shape compat
  //    with the per-connection cold-load frames emitted by /events).
  // Sibling: no reload at all — the other clients are still viewing the LIVE
  // sibling's conversation, and a global empty reload would blank it. The
  // launcher's own empty view is delivered by its ?instance= cold-load.
  // `[...]` matters: the filters return the SAME array reference on their fast
  // paths, which would alias the live deps.clients and let a mid-broadcast
  // joiner receive chunks without their load_start/load_end.
  const reloadTargets = isSiblingLaunch
    ? []
    : [...filterClientsToProjectViewers(
        filterClientsByViewProject(deps.clients, result.projectName, result.projectName)
      )];
  if (reloadTargets.length > 0) {
    // S6b: the live source is the v2 session dir when the v2 writer is active (a
    // fresh workspace has no session yet → empty stream, the live feed picks up
    // from the first request). serveInFlight follows the wire flag, same as /events.
    const wsReloadSource = getLiveLogSource({ serveInFlight: !!deps.wireV3 });
    const wsReloadTotal = await countLogEntries(wsReloadSource);
    const startFrame = `event: load_start\ndata: ${JSON.stringify({ total: wsReloadTotal, incremental: false, project: result.projectName })}\n\n`;
    for (const client of reloadTargets) {
      try { sseWrite(client, startFrame); } catch {}
    }
    await streamRawEntriesAsync(wsReloadSource, (raw) => {
      for (const client of reloadTargets) {
        try { sseWrite(client, 'event: load_chunk\ndata: ['); sseWrite(client, raw.replace(/\n/g, '')); sseWrite(client, ']\n\n'); } catch {}
      }
    });
    const endFrame = `event: load_end\ndata: ${JSON.stringify({ project: result.projectName })}\n\n`;
    for (const client of reloadTargets) {
      try { sseWrite(client, endFrame); } catch {}
    }
  }

  // 1.7.0 迁移引导（P2）：切进的项目仍有未转换 v1 日志 → 对存量连接广播
  // migrate_prompt（新连接由 /events 的连接帧覆盖）。
  try {
    const mig = migrationStatus(LOG_DIR, result.projectName || '');
    if (mig.pending) {
      const frame = `event: migrate_prompt\ndata: ${JSON.stringify({ ...mig, continued: isContinuedLaunch() })}\n\n`;
      deps.clients.forEach(client => { try { sseWrite(client, frame); } catch {} });
    }
  } catch (e) { reportSwallowed('sse.migrate_prompt', e); }

  return {
    projectName: result.projectName,
    instanceKey: launchedInstanceKey,
    pty,
    sdkAttached,
    electron: false,
  };
}

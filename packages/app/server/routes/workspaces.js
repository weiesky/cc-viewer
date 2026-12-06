// Workspace routes (moved verbatim from server.js handleRequest).
import { existsSync, statSync } from 'node:fs';
import { resetWorkspace, clearScopeState } from '../interceptor.js';
import { reportSwallowed } from '../lib/error-report.js';
import { stripContinuationArgs } from '../lib/continuation-args.js';
import { isAdminReq } from '../lib/is-admin.js';
import { isSameOriginBrowserRequest } from '../lib/same-origin.js';
import { unwatchAllWorkflows } from '../lib/workflow-watcher.js';
import { sseWrite } from '../lib/wire-compress.js';
import { launchRegisteredWorkspace } from './workspace-launch.js';
import { closeWorkspaceInstance } from './workspace-close.js';
import { prepareExistingWorkspaceDir, ERR as WS_ERR } from '../lib/workspace-create.js';

// Re-exported for the existing test import surface; the implementation lives in
// lib/continuation-args.js (shared with the Electron main process).
export { stripContinuationArgs };

// Map a registerWorkspace typed error to an HTTP status: the registry cap
// (MAX_WORKSPACES) throws err.code === 'workspace_limit', which is a client-facing
// conflict, not a 500 — mirror the create route's mapping so launch/add/create all
// surface it consistently.
function _workspaceErrorStatus(err) {
  return err && err.code === 'workspace_limit' ? 409 : 500;
}

// Sensitive-dir rejection → 403 (an admin caller asked to register a protected path);
// everything else from prepareExistingWorkspaceDir is a client bad-request. This mirrors
// the create route's mapping so launch/add/create all answer consistently.
function _dirCheckError(res, check) {
  const status = check.code === WS_ERR.SENSITIVE_REJECTED || check.code === WS_ERR.ROOT_REJECTED ? 403 : 400;
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: check.code, detail: check.error }));
}

function workspacesList(req, res, parsedUrl, isLocal, deps) {
  import('../workspace-registry.js').then(async ({ getWorkspaces }) => {
    // ?limit=N(2026-10-08):parsedUrl 是 WHATWG URL,只有 .searchParams 没有 .query。
    // 先排序后富化,只算前 N 个的 dirSize/isDiscardable。默认 0(全部),上限 50
    // 与 resume.js 的对齐。total 是富化前总数,预留给将来「按需加载」的前端。
    const rawLimit = parsedUrl?.searchParams?.get('limit');
    const parsedLimit = rawLimit != null ? Number(rawLimit) : 0;
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(Math.floor(parsedLimit), 50) : 0;
    const { workspaces, total } = await getWorkspaces({ limit });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ workspaces, total, workspaceMode: deps.isWorkspaceMode && !deps.workspaceLaunched }));
  }).catch(err => {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  });
}

function workspacesLaunch(req, res, parsedUrl, isLocal, deps) {
  // Two gates, both required (same as live-processes/close, routes/resume.js):
  // admin identity AND same-origin browser context. The server answers CORS
  // preflight permissively (ACAO: *) and loopback is auth-exempt, so without
  // this a cross-site page could spawn claude processes in arbitrary host
  // directories through the user's browser — and forceNew makes every accepted
  // request a NEW process (no dedupe throttle).
  if (!isAdminReq(req, isLocal) || !isSameOriginBrowserRequest(req, parsedUrl)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'forbidden' }));
    return;
  }
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    try {
      const { path: wsPath, extraArgs: launchExtraArgs, forceNew: rawForceNew } = JSON.parse(body);
      // forceNew (file explorer "New Workspace (Session)" on the CURRENT root): spawn a
      // brand-new claude instance in the same cwd instead of re-attaching to the live
      // one — and never continue its conversation.
      const forceNew = rawForceNew === true;
      if (!wsPath || !existsSync(wsPath) || !statSync(wsPath).isDirectory()) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid directory path' }));
        return;
      }

      // Refuse registering a sensitive dir ("~", "~/.ssh", a symlink to "/", …): a registered
      // workspace becomes a file-API allowlist root whose project exemption would otherwise
      // expose secrets the denylist blocks. Same guard as /api/workspaces/create.
      const dirCheck = prepareExistingWorkspaceDir(wsPath);
      if (!dirCheck.ok) { _dirCheckError(res, dirCheck); return; }

      // Bind/spawn/broadcast is shared with /api/workspaces/create via
      // launchRegisteredWorkspace (routes/workspace-launch.js); this handler only
      // validates the path and shapes the HTTP response.
      const result = await launchRegisteredWorkspace({ wsPath: dirCheck.real, extraArgs: Array.isArray(launchExtraArgs) ? launchExtraArgs : [], forceNew, deps });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, projectName: result.projectName, ...(result.instanceKey ? { instanceKey: result.instanceKey } : {}) }));
    } catch (err) {
      res.writeHead(_workspaceErrorStatus(err), { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.code === 'workspace_limit' ? 'workspace_limit' : err.message }));
    }
  });
}

function workspacesAdd(req, res, parsedUrl, isLocal, deps) {
  // Same gate as workspacesLaunch (it registers arbitrary host directories into the
  // picker history): admin + same-origin browser, or a cross-site page could add them.
  if (!isAdminReq(req, isLocal) || !isSameOriginBrowserRequest(req, parsedUrl)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'forbidden' }));
    return;
  }
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    try {
      const { path: wsPath } = JSON.parse(body);
      if (!wsPath || !existsSync(wsPath) || !statSync(wsPath).isDirectory()) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid directory path' }));
        return;
      }
      // Same sensitive-dir guard as launch: registering a protected path would expose it
      // through the file-API project exemption.
      const dirCheck = prepareExistingWorkspaceDir(wsPath);
      if (!dirCheck.ok) { _dirCheckError(res, dirCheck); return; }
      const { registerWorkspace } = await import('../workspace-registry.js');
      const entry = await registerWorkspace(dirCheck.real);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, workspace: entry }));
    } catch (err) {
      res.writeHead(_workspaceErrorStatus(err), { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.code === 'workspace_limit' ? 'workspace_limit' : err.message }));
    }
  });
}

function workspacesDelete(req, res, parsedUrl) {
  const url = parsedUrl.pathname;
  const id = url.split('/').pop();
  import('../workspace-registry.js').then(async ({ removeWorkspace }) => {
    const removed = await removeWorkspace(id);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: removed }));
  }).catch(err => {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  });
}

function workspacesStop(req, res, parsedUrl, isLocal, deps) {
  // Destructive (it kills host processes), so it takes the SAME two gates the other
  // destructive routes stack (admin identity + same-origin browser context) — before
  // this it was ungated, so any cross-site page / unauthenticated LAN client could
  // kill every workspace through the user's browser. Headerless curl passes the
  // same-origin check (no Origin header), so local scripting is unaffected.
  if (!isAdminReq(req, isLocal) || !isSameOriginBrowserRequest(req, parsedUrl)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'forbidden' }));
    return;
  }
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    let project = '';
    let instanceKey = '';
    try {
      const parsed = JSON.parse(body || '{}');
      project = typeof parsed.project === 'string' ? parsed.project : '';
      instanceKey = typeof parsed.instanceKey === 'string' ? parsed.instanceKey : '';
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad-json' }));
      return;
    }
    try {
      // Targeted close (2026-12): a body carrying `project` and/or `instanceKey` closes
      // ONLY that matching workspace's process — NOT every workspace. This fixes the bug
      // where POSTing to /api/workspaces/stop to end one workspace instead killed all of
      // them. It reuses the exact close + rebound machinery shared with
      // /api/live-processes/close (routes/workspace-close.js), including the survivor
      // rebind, scope/scratch cleanup, and the multi-instance ambiguity guard. No
      // workspace_stopped broadcast here — that frame means "return to the workspace
      // list" (close-all) and a targeted close leaves the other workspaces running.
      if (project || instanceKey) {
        const r = await closeWorkspaceInstance({ project, instanceKey, deps });
        if (!r.ok) {
          if (r.reason === 'ambiguous') {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'ambiguous', candidates: r.candidates || [] }));
            return;
          }
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: r.reason || 'not-found' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, project, instanceKey: r.instanceKey || instanceKey || null, killedActive: r.killedActive === true, rebound: r.rebound }));
        return;
      }

      // Close-all (back-compat): no project/instanceKey → the web frontend's "return to
      // workspace list" posts an EMPTY body and must still reap EVERY workspace, exactly
      // as before this change.
      await Promise.all([
        // killAllMain (not killPty): a cross-project /resume takeover can leave a background
        // project's PTY alive; stop must reap every main PTY, not just the active one, or the
        // old project's claude leaks past the workspace session.
        import('../pty-manager.js').then(({ killAllMain }) => killAllMain()),
        import('../scratch-pty-manager.js').then(({ killAllScratch }) => killAllScratch()).catch(() => {}),
        // SDK multi-session (2026-10-12): returning to the workspace list must also stop every
        // resident SDK session, or they (and their child claude processes) accumulate for the
        // whole process lifetime.
        deps.isSdkMode
          ? import('../lib/sdk-manager.js').then((m) => m.stopSession()).catch((err) => reportSwallowed('workspaces.sdk-stop', err))
          : Promise.resolve(),
      ]);

      // 接续原有清理流程

      // 停止日志监听（v1 tail + v2 live feed）
      deps.stopLogWatch();
      unwatchAllWorkflows();

      // 重置 interceptor 状态
      resetWorkspace();
      deps.setWorkspaceLaunched(false);
      // Per-workspace: tear down every scope's streaming/turn buckets AND the
      // server-side per-scope maps (session tags, streaming edges) — a PTY
      // killed here fires no Stop POST, so without this the killed workspaces'
      // buckets stay `active` forever and a stale session tag rejects the fresh
      // session's first UserPromptSubmit on a same-name relaunch.
      try { (deps.resetScopeRuntime ? deps.resetScopeRuntime() : clearScopeState()); } catch { /* best-effort */ }

      // 通知所有 SSE 客户端
      deps.clients.forEach(client => {
        try {
          sseWrite(client, `event: workspace_stopped\ndata: {}\n\n`);
        } catch {}
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

export const workspacesRoutes = [
  { method: 'GET', match: 'exact', path: '/api/workspaces', handler: workspacesList },
  { method: 'POST', match: 'exact', path: '/api/workspaces/launch', handler: workspacesLaunch },
  { method: 'POST', match: 'exact', path: '/api/workspaces/add', handler: workspacesAdd },
  { method: 'DELETE', match: 'prefix', path: '/api/workspaces/', handler: workspacesDelete },
  { method: 'POST', match: 'exact', path: '/api/workspaces/stop', handler: workspacesStop },
];

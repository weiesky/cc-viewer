// Create-workspace route (mkdir + register + spawn as a new workspace, "create+open").
//
//   POST /api/workspaces/create  { projectName, forceNew? }
//
// HTTP mirror of the CLI `--cwd` feature: create a folder named ${projectName} under the
// workspace base, register it as a workspace, and launch a claude/SDK child with that folder
// as its cwd — the server itself never chdir's (global, unsafe); "cd" is the per-child spawn
// cwd plus the CCV_PROJECT_DIR env, exactly as /api/workspaces/launch does for an existing dir.
//
// Trust: creation + spawn is remote control over the host filesystem and processes — same
// guard as the scheduled-task writers and workspacesLaunch (admin + same-origin). Headerless
// CLI/curl callers pass the same-origin check (no Origin header); cross-site browser pages
// get 403. The server binds 0.0.0.0 with permissive CORS and loopback auth exemption, so any
// holder of the ACCESS_TOKEN (or any local process) is a full admin — treat every request as
// attacker-controlled and validate accordingly (see lib/workspace-create.js for the P0
// rationale: a malicious projectName could otherwise register ~/.ssh or a symlink to "/" and
// exempt secrets from the file-API denylist).
//
// Idempotency: a repeated create is create-if-missing + reuse/attach (not a duplicate
// process). `forceNew` opts into the sibling semantics of /api/workspaces/launch (a fresh
// instance on the same cwd).
//
// Boundary: L3 route module. The validation/assembly helpers live in L1
// (lib/workspace-create.js, no L2 imports); L2 capabilities (workspace-registry,
// pty-manager) are reached here and via routes/workspace-launch.js.

import { validateProjectName, resolveWorkspacesBase, prepareWorkspaceTarget, ERR } from '../lib/workspace-create.js';
import { isAdminReq } from '../lib/is-admin.js';
import { isSameOriginBrowserRequest } from '../lib/same-origin.js';
import { reportSwallowed } from '../lib/error-report.js';
import { launchRegisteredWorkspace } from './workspace-launch.js';

// Hard cap on the request body (a name is a few dozen bytes; the generic MAX_POST_BODY is
// 10 MB, far too generous for this endpoint).
const MAX_BODY = 4096;

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

// Map a typed validation error code to (status, error). Mirrors the errno/status vocabulary
// used by the file-API routes (reasonToStatus) and the machine-code contract of
// /api/remote-prompt. No localized strings — this is a machine contract, not an interactive
// control (CLAUDE.md i18n rule targets interactive controls).
function _statusFor(code) {
  switch (code) {
    case ERR.INVALID_NAME: return 400;
    case ERR.INVALID_BASE: return 400;
    case ERR.NOT_A_DIRECTORY: return 409;
    case ERR.ROOT_REJECTED: return 400;
    case ERR.SENSITIVE_REJECTED: return 400;
    case ERR.WORKSPACE_LIMIT: return 409;
    case ERR.MKDIR_FAILED: return 500;
    default: return 500;
  }
}

// Per-name in-flight serialization for validate→mkdir→register→bind→spawn. Two concurrent
// creates of the SAME name would otherwise interleave the mkdir/register/spawn and could
// mint duplicate registry entries or processes. (Cross-name serialization with the existing
// /api/workspaces/launch|stop routes is a separate, pre-existing concern — those routes hold
// no lock and are out of scope here.)
const _inflight = new Map();

function _readBody(req, res, deps, cb) {
  // Collect Buffers and decode once — `body += chunk` would corrupt a multi-byte UTF-8 char
  // split across chunks into U+FFFD. Byte cap mirrors the other writers. Precedent:
  // routes/remote-prompt.js.
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    // Normalize to Buffer: a real HTTP request emits Buffer chunks, but a test EventEmitter
    // (and any non-stream caller) may emit strings — Buffer.concat requires Buffer/Uint8Array.
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    chunks.push(buf);
    size += buf.length;
    if (size > MAX_BODY) req.destroy();
  });
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    let parsed;
    try { parsed = body ? JSON.parse(body) : {}; }
    catch { sendJson(res, 400, { ok: false, error: 'invalid_json' }); return; }
    // cb may be async: an unhandled rejection here kills the process (Node ≥15). Fail closed.
    Promise.resolve()
      .then(() => cb(parsed))
      .catch((err) => {
        reportSwallowed('workspace-create.handler', err);
        try { sendJson(res, 500, { ok: false, error: 'internal' }); } catch {}
      });
  });
  req.on('error', (err) => {
    reportSwallowed('workspace-create.body-read', err);
    try { sendJson(res, 400, { ok: false, error: 'invalid_json' }); } catch {}
  });
}

async function _createWorkspace(req, res, deps, body) {
  const { projectName: rawName, forceNew: rawForceNew } = body;
  const forceNew = rawForceNew === true;

  const nameCheck = validateProjectName(rawName);
  if (!nameCheck.ok) {
    return sendJson(res, _statusFor(nameCheck.code), { ok: false, error: nameCheck.code });
  }
  const name = nameCheck.name;

  const baseRes = resolveWorkspacesBase();
  if (!baseRes.ok) {
    return sendJson(res, _statusFor(baseRes.code), { ok: false, error: baseRes.code, detail: baseRes.error });
  }

  // Serialize concurrent creates of the same name (see _inflight note above).
  while (_inflight.has(name)) { try { await _inflight.get(name); } catch {} }
  let release;
  const slot = new Promise((res2) => { release = res2; });
  _inflight.set(name, slot);
  try {
    // Build + canonicalize the target under the validated base (mkdir + containment +
    // sensitive checks). `real` is the canonical path used everywhere below — never the raw
    // join(base, name) — so registerWorkspace, CCV_PROJECT_DIR, and ensurePtyForCwd's
    // exact-string dedupe all agree on one spelling.
    const prep = prepareWorkspaceTarget({ base: baseRes.base, name });
    if (!prep.ok) {
      return sendJson(res, _statusFor(prep.code), { ok: false, error: prep.code, ...(prep.error ? { detail: prep.error } : {}) });
    }

    // Register (idempotent; reuses an existing entry and bumps lastUsed). The cap is enforced
    // inside registerWorkspace (MAX_WORKSPACES); map the typed error to 409.
    let entry;
    try {
      const { registerWorkspace } = await import('../workspace-registry.js');
      entry = await registerWorkspace(prep.real);
    } catch (err) {
      if (err && err.code === ERR.WORKSPACE_LIMIT) {
        return sendJson(res, _statusFor(ERR.WORKSPACE_LIMIT), { ok: false, error: ERR.WORKSPACE_LIMIT });
      }
      throw err;
    }

    // Bind + spawn + broadcast via the shared launcher. The launcher reports what happened
    // (spawned vs attached vs reused) without writing the response, so we can append the
    // idempotency fields on top.
    const launch = await launchRegisteredWorkspace({ wsPath: prep.real, extraArgs: [], forceNew, deps });

    const reused = entry.createdAt !== entry.lastUsed; // existing entry was re-activated
    const attached = launch.pty ? launch.pty.attached : (launch.sdkAttached === true);
    sendJson(res, 200, {
      ok: true,
      created: prep.created,
      reused: reused && !prep.created,
      attached,
      path: prep.real,
      projectName: launch.projectName,
      ...(launch.instanceKey ? { instanceKey: launch.instanceKey } : {}),
    });
  } finally {
    if (_inflight.get(name) === slot) _inflight.delete(name);
    release();
  }
}

async function workspaceCreateHandler(req, res, parsedUrl, isLocal, deps) {
  if (!isAdminReq(req, isLocal) || !isSameOriginBrowserRequest(req, parsedUrl)) {
    return sendJson(res, 403, { ok: false, error: 'forbidden' });
  }
  _readBody(req, res, deps, (body) => _createWorkspace(req, res, deps, body));
}

export const workspaceCreateRoutes = [
  { method: 'POST', match: 'exact', path: '/api/workspaces/create', handler: workspaceCreateHandler },
];

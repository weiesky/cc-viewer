// Deep-link session resolver (read-only). Backs the client's `#/<token>`
// anchor: a bare token is a sessionId when UUID-shaped, else a project name.
//
//   GET /api/resolve-session?sid=<uuid>      → { ok, project, sessionId, instanceKey } — the session's owning project
//   GET /api/resolve-session?project=<name>  → { ok, project, sessionId, instanceKey } — the project's latest session
//
// Exactly one of `sid` / `project` is required. A project resolves to its
// newest MAIN-bearing session by meta.startTs (latestMainSession). Read-only:
// pure directory listing + meta.json reads, no writes and no server re-bind.
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { LOG_DIR } from '../../findcc.js';
import { reportSwallowed } from '../lib/error-report.js';
import { isSameOriginBrowserRequest } from '../lib/same-origin.js';
import { sanitizePathComponent } from '../lib/v2/layout.js';
import { findSessionAnywhere, latestMainSession } from '../lib/v2/session-select.js';

const SID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function resolveSession(req, res, parsedUrl) {
  // Read-only view resolution — same-origin guard (not admin): a shared deep
  // link must work for a non-admin viewer. The peer view-state GETs
  // (session-pin / resume-sessions) carry NO gate; this one is stricter, and
  // discloses only project↔sessionId/instanceKey.
  if (!isSameOriginBrowserRequest(req, parsedUrl)) {
    sendJson(res, 403, { ok: false, error: 'forbidden' });
    return;
  }
  const sid = (parsedUrl.searchParams.get('sid') || '').trim();
  const project = (parsedUrl.searchParams.get('project') || '').trim();
  if ((sid === '') === (project === '')) {
    sendJson(res, 400, { ok: false, error: 'exactly one of sid= or project= is required' });
    return;
  }

  try {
    if (sid) {
      if (!SID_RE.test(sid)) { sendJson(res, 400, { ok: false, error: 'invalid session id' }); return; }
      const found = findSessionAnywhere(LOG_DIR, sid);
      if (!found) { sendJson(res, 404, { ok: false, error: 'session not found' }); return; }
      if (found.meta && found.meta.leader) { sendJson(res, 400, { ok: false, error: 'session is not a main-agent session' }); return; }
      sendJson(res, 200, { ok: true, project: found.projectName, sessionId: sid, instanceKey: (found.meta && found.meta.instance) || null });
      return;
    }
    // project → newest main-bearing session (meta.startTs DESC)
    if (project !== sanitizePathComponent(project)) {
      sendJson(res, 400, { ok: false, error: 'Invalid project name' });
      return;
    }
    const cand = latestMainSession(join(LOG_DIR, project), { skipForeignLive: true });
    if (!cand) { sendJson(res, 404, { ok: false, error: 'no session for project' }); return; }
    // latestMainSession's candidate carries no meta; re-read the chosen dir's
    // meta.json once to surface the owning instance (cheap, single read).
    let meta = null;
    try { meta = JSON.parse(readFileSync(join(cand.dir, 'meta.json'), 'utf-8')); } catch { /* tolerate */ }
    sendJson(res, 200, { ok: true, project, sessionId: cand.sessionId || null, instanceKey: (meta && meta.instance) || null });
  } catch (err) {
    reportSwallowed('resolve-session', err);
    sendJson(res, 500, { ok: false, error: 'resolve failed' });
  }
}

export const resolveSessionRoutes = [
  { method: 'GET', match: 'exact', path: '/api/resolve-session', handler: resolveSession },
];

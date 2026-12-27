// Proxy retry stats routes — HTTP endpoints for proxy retry statistics.
//
// The stats-worker scans proxy_*.jsonl detail logs and aggregates them into the
// proxyStats field of <project>/<project>.json (same file as token stats). These
// routes only read that data and trigger refreshes.
//
// Route shape follows the _dispatch.js descriptor convention:
//   { method, match: 'exact'|'prefix', path, handler(req, res, parsedUrl, isLocal, deps) }
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { requestStatsRefresh } from './_stats-refresh.js';
import { LOG_DIR } from '../../findcc.js';
import { _projectName } from '../interceptor.js';
import { sanitizePathComponent } from '../lib/v2/layout.js';
import { resolveViewRoot } from '../lib/view-root.js';
import { loadWorkspaces } from '../workspace-registry.js';
import { listLivePtys } from '../pty-manager.js';

// Multi-project (2026-10, review P2-6): stats reads for a VIEWED project must
// not become a presence oracle over LOG_DIR — `?project=` is accepted ONLY
// when it resolves to a registered workspace / live PTY (or the bound
// project), never an arbitrary sanitized name.
function _resolveStatsName(projectParam, instanceParam, res) {
  if (!projectParam && !instanceParam) return _projectName || '';
  const r = resolveViewRoot({
    projectParam,
    instanceParam,
    boundCwd: process.env.CCV_PROJECT_DIR || process.cwd(),
    loadWorkspaces,
    listLivePtys,
  });
  if (!r.ok) {
    res.writeHead(r.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: r.error }));
    return null;
  }
  // Same contract as project-meta: the store name derives from the resolver's
  // RAW matched path, never the raw request name nor the realpath'd root.
  return sanitizePathComponent(r.projectName);
}

// GET /api/proxy-stats — returns the VIEWED project's proxy retry stats
// (?project=, registered/live only; the log store is name-keyed, not fs-dir).
// Response body: { proxyStats: {...} }; null when there is no data.
function getProxyStats(req, res, parsedUrl) {
  try {
    const projectParam = parsedUrl && parsedUrl.searchParams ? parsedUrl.searchParams.get('project') : null;
    const instanceParam = parsedUrl && parsedUrl.searchParams ? parsedUrl.searchParams.get('instance') : null;
    const name = _resolveStatsName(projectParam, instanceParam, res);
    if (name === null) return; // error already replied
    if (!name) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'No project name', proxyStats: null }));
      return;
    }
    const statsFile = join(LOG_DIR, name, `${name}.json`);
    if (!existsSync(statsFile)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ proxyStats: null }));
      return;
    }
    const stats = JSON.parse(readFileSync(statsFile, 'utf-8'));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ proxyStats: stats.proxyStats || null }));
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message, proxyStats: null }));
  }
}

function refreshProxyStats(req, res, parsedUrl, isLocal, deps) {
  requestStatsRefresh(res, deps, LOG_DIR);
}

export const proxyStatsRoutes = [
  { method: 'GET', match: 'exact', path: '/api/proxy-stats', handler: getProxyStats },
  { method: 'POST', match: 'exact', path: '/api/refresh-proxy-stats', handler: refreshProxyStats },
];

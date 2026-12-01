// Agent-Loop timeline precise timing: serve per-tool start/end timestamps read
// from the Claude Code transcript (main + subagents/agent-*.jsonl). Read-only;
// returns 200 + available:false when the transcript isn't found so the client
// silently falls back to estimated timing (imported/foreign histories).
import { lookupSessionToolTimings } from '../lib/session-transcript-reader.js';

// sessionId is interpolated into a transcript path — validate as UUID to block
// traversal (same convention as workflow-journal.js SESSION_RE).
const SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/agent-loop-timings?session=<uuid>[&project=<name>]
 * Response: { ok:true, available:true, timings:{id:{startMs,endMs}}, truncated }
 *           { ok:true, available:false, timings:{} }  (transcript not found)
 *           400 { ok:false, error }                    (bad/missing session)
 */
function agentLoopTimings(req, res, parsedUrl) {
  const session = parsedUrl.searchParams.get('session') || '';
  const project = parsedUrl.searchParams.get('project') || undefined;
  if (!SESSION_RE.test(session)) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'expected session=<uuid>' }));
    return;
  }
  try {
    const result = lookupSessionToolTimings(session, project);
    // Serialize BEFORE writeHead: a payload approaching the string-length ceiling
    // throws RangeError here, and writeHead(500) below must not run after a 200
    // head was already sent (that double-head throw escapes the dispatcher and
    // kills the process — see server.js handleRequest note).
    const body = JSON.stringify({ ok: true, ...result });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(body);
  } catch (err) {
    // Never echo the raw message — it can carry ~/.claude/projects/... paths.
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Internal error' }));
    } else {
      res.end();
    }
  }
}

export const agentLoopTimingsRoutes = [
  { method: 'GET', match: 'exact', path: '/api/agent-loop-timings', handler: agentLoopTimings },
];

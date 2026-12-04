// External prompt-injection route (L3).
//
//   POST /api/remote-prompt  { text, mode?: 'btw'|'force', project?|sessionId?|instanceKey? }
//
// Lets an external caller write a prompt into a session THIS server process manages.
// `btw` (default) queues the prompt for the next turn boundary; `force` interrupts the
// running turn and injects immediately (best-effort — a PTY force can degrade back to
// queued when the idle poll times out).
//
// Trust: a prompt injection is remote control of the session — same guard as the
// scheduled-task writers (admin + same-origin). Headerless CLI/curl callers pass the
// same-origin check (no Origin header); cross-site browser pages get 403.
//
// Scope: PTY (default CLI) and SDK (CCV_SDK_MODE=1) sessions only. Detached IM/Pi worker
// sessions are not reachable here (no worker-side injection surface) — docs/remote-prompt.md.
//
// Boundary: L3 may import L1 (lib/*) and L2 (pty-manager). sdk-manager is a gated dynamic
// import so PTY-mode processes never load the (optional) Agent SDK — precedent: resume.js.

import { listLivePtys, resolvePtyForSession, getPtyKindFor } from '../pty-manager.js';
import * as chatQueue from '../lib/chat-queue.js';
import { projectKeyForCwd } from '../lib/system-prompt-snapshots.js';
import { isAdminReq } from '../lib/is-admin.js';
import { isSameOriginBrowserRequest } from '../lib/same-origin.js';
import { reportSwallowed } from '../lib/error-report.js';
import {
  parseRemotePromptRequest, resolveRemotePromptTarget, dispatchRemotePrompt,
} from '../lib/remote-prompt.js';

const MAX_BODY = 1 << 20;

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function _readBody(req, res, deps, cb) {
  // Collect Buffers and decode once — `body += chunk` would decode each TCP chunk on its own
  // and corrupt a multi-byte UTF-8 char split across chunks into U+FFFD (the prompt text is
  // free-form, CJK likely). Byte-length cap mirrors the other writers.
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    chunks.push(chunk);
    size += chunk.length;
    if (size > (deps?.MAX_POST_BODY || MAX_BODY)) req.destroy();
  });
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    let parsed;
    try { parsed = body ? JSON.parse(body) : {}; }
    catch { sendJson(res, 400, { ok: false, error: 'invalid_json' }); return; }
    // cb may be async: an unhandled rejection here kills the process (Node ≥15), and the
    // client would hang with no response. Fail closed with a 500 instead.
    Promise.resolve()
      .then(() => cb(parsed))
      .catch((err) => {
        reportSwallowed('remote-prompt.handler', err);
        try { sendJson(res, 500, { ok: false, error: 'internal' }); } catch {}
      });
  });
  req.on('error', (err) => {
    reportSwallowed('remote-prompt.body-read', err);
    try { sendJson(res, 400, { ok: false, error: 'invalid_json' }); } catch {}
  });
}

/** PTY rows for the resolver: claude records only (a shell must never be a target). */
function _ptyRows() {
  return listLivePtys()
    .filter((p) => p.ptyKind === 'claude')
    .map((p) => ({
      instanceKey: p.instanceKey,
      cwd: p.cwd,
      sessionId: p.sessionId || null,
      active: p.isActive === true,
    }));
}

async function remotePromptHandler(req, res, parsedUrl, isLocal, deps) {
  if (!isAdminReq(req, isLocal) || !isSameOriginBrowserRequest(req, parsedUrl)) {
    return sendJson(res, 403, { ok: false, error: 'forbidden' });
  }
  _readBody(req, res, deps, async (body) => {
    const parsed = parseRemotePromptRequest(body);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const engine = deps.isSdkMode ? 'sdk' : 'pty';
    const io = {
      engine,
      projectKeyOf: projectKeyForCwd,
      report: (tag, err) => reportSwallowed(tag, err),
      rows: [],
    };

    if (engine === 'sdk') {
      let sdk;
      try { sdk = await import('../lib/sdk-manager.js'); }
      catch (err) {
        reportSwallowed('remote-prompt.sdk-import', err);
        return sendJson(res, 503, { ok: false, error: 'sdk_unavailable' });
      }
      io.rows = sdk.listSdkSessions().map((s) => ({
        instanceKey: s.instanceKey, cwd: s.cwd, sessionId: s.sessionId || null, active: s.active === true,
      }));
      io.sdk = {
        isSdkAvailable: sdk.isSdkAvailable,
        hasSession: sdk.hasSession,
        getQueueSnapshot: sdk.getQueueSnapshot,
        sendUserMessage: sdk.sendUserMessage,
        forceSendUserMessage: sdk.forceSendUserMessage,
      };
    } else {
      io.rows = _ptyRows();
      io.resolveSession = (sid) => {
        const hit = resolvePtyForSession(sid);
        return hit ? { instanceKey: hit.instanceKey, cwd: hit.cwd } : null;
      };
      io.chatQueue = {
        initialized: chatQueue.isInitialized(),
        enqueue: chatQueue.enqueue,
        sendNow: chatQueue.sendNow,
        remove: chatQueue.remove,
        getSnapshot: chatQueue.getSnapshot,
      };
    }

    const r = resolveRemotePromptTarget(parsed.target, io);
    if (!r.ok) {
      return sendJson(res, r.status, {
        ok: false, error: r.error,
        ...(r.candidates ? { candidates: r.candidates } : {}),
      });
    }

    // Defense in depth: the resolver only sees claude rows, but a stale instanceKey could
    // resolve to a record whose kind flipped — never inject into a non-claude PTY.
    if (engine === 'pty' && getPtyKindFor({ instanceKey: r.target.instanceKey }) !== 'claude') {
      return sendJson(res, 409, { ok: false, error: 'target_gone' });
    }

    const d = await dispatchRemotePrompt(r.target, parsed.text, parsed.mode, io);
    if (!d.ok) {
      return sendJson(res, d.status, {
        ok: false, error: d.error,
        ...(d.detail ? { detail: d.detail } : {}),
      });
    }

    // SDK force cancels pending approvals without emitting the close frames — broadcast them
    // or the web approval modals hang open forever (mirrors the WS force path in server.js).
    if (d.cancelled && d.cancelled.length && typeof deps.broadcastApprovalCloses === 'function') {
      try { deps.broadcastApprovalCloses(d.cancelled, 'Remote prompt (force)'); }
      catch (err) { reportSwallowed('remote-prompt.approval-close', err); }
    }

    sendJson(res, parsed.mode === 'btw' ? 202 : 200, {
      ok: true,
      mode: parsed.mode,
      delivery: d.delivery,
      ...(d.queueId ? { queueId: d.queueId } : {}),
      ...(d.cancelled ? { cancelledApprovals: d.cancelled.length } : {}),
      target: r.target,
    });
  });
}

export const remotePromptRoutes = [
  { method: 'POST', match: 'exact', path: '/api/remote-prompt', handler: remotePromptHandler },
];

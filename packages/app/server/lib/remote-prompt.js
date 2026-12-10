// Pure parse/resolve/dispatch logic for POST /api/remote-prompt (L1).
//
// No imports — the route injects live rows + manager accessors (the
// scheduled-task-executor.js pattern), which keeps this module testable with fakes and
// keeps the Agent SDK out of PTY-mode processes (the route dynamic-imports sdk-manager).
//
// Contract (docs/remote-prompt.md):
//   - Target precedence instanceKey > sessionId > project; every supplied field must agree
//     with the resolved row (else 409 target_mismatch); an unknown explicit key NEVER falls
//     back to a weaker anchor (mirrors scheduled-tasks' _resolveProjectToCwd).
//   - The ACK means "accepted into the delivery pipeline", never "the model saw it":
//     SDK sendUserMessage settles only at turn end (must not be awaited) and PTY force is
//     a best-effort interrupt+idle-poll that can degrade back to queued.

export const MAX_TEXT_LEN = 20_000; // parity: scheduled-task-store MAX_PROMPT_LEN
export const QUEUE_LIMIT = 50;      // parity: chat-queue MAX_ITEMS / sdk-manager MAX_QUEUE_ITEMS
const MAX_FIELD_LEN = 256;

/** Validate the parsed JSON body. Returns { ok:true, text, mode, target } | { ok:false, status, error }. */
export function parseRemotePromptRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, error: 'invalid_body' };
  }
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return { ok: false, status: 400, error: 'missing_text' };
  if (text.length > MAX_TEXT_LEN) return { ok: false, status: 400, error: 'text_too_large' };
  const mode = body.mode == null ? 'btw' : body.mode;
  if (mode !== 'btw' && mode !== 'force') return { ok: false, status: 400, error: 'bad_mode' };
  const target = {};
  for (const field of ['project', 'sessionId', 'instanceKey']) {
    const v = body[field];
    if (v == null) continue;
    if (typeof v !== 'string' || !v.trim() || v.length > MAX_FIELD_LEN) {
      return { ok: false, status: 400, error: 'bad_target' };
    }
    target[field] = v.trim();
  }
  if (!target.project && !target.sessionId && !target.instanceKey) {
    return { ok: false, status: 400, error: 'missing_target' };
  }
  return { ok: true, text, mode, target };
}

function _rowOf(io, instanceKey) {
  return io.rows.find((r) => r.instanceKey === instanceKey) || null;
}

function _targetOf(row, engine, projectKeyOf) {
  return {
    engine,
    instanceKey: row.instanceKey,
    sessionId: row.sessionId || null,
    project: row.project || (row.cwd && projectKeyOf ? projectKeyOf(row.cwd) : null),
    cwd: row.cwd || null,
    active: row.active === true,
  };
}

function _candidateOf(row, engine, projectKeyOf) {
  return {
    engine,
    instanceKey: row.instanceKey,
    sessionId: row.sessionId || null,
    project: row.project || (row.cwd ? projectKeyOf(row.cwd) : null),
    cwd: row.cwd || null,
    active: row.active === true,
  };
}

/** True when the candidate row contradicts a supplied target field. */
function _mismatch(target, row, projectKeyOf) {
  if (target.instanceKey && row.instanceKey !== target.instanceKey) return true;
  if (target.sessionId && (row.sessionId || null) !== target.sessionId) return true;
  if (target.project) {
    const proj = row.project || (row.cwd ? projectKeyOf(row.cwd) : '');
    if (proj !== target.project && row.cwd !== target.project) return true;
  }
  return false;
}

/**
 * Resolve { project?, sessionId?, instanceKey? } to one live row.
 * io: { engine:'pty'|'sdk', rows:[{instanceKey,cwd,sessionId,project?,active}] (claude-only,
 *       pre-filtered by the route), projectKeyOf:(cwd)=>string,
 *       resolveSession?:(sid)=>({instanceKey,cwd})|null }   // PTY sidToKey lookup
 * Returns { ok:true, target } | { ok:false, status, error, candidates? }.
 */
export function resolveRemotePromptTarget(target, io) {
  const { engine, rows, projectKeyOf } = io;
  let row = null;

  if (target.instanceKey) {
    // Explicit instance: exact hit or 404 — never fall back to a weaker anchor.
    row = _rowOf(io, target.instanceKey);
    if (!row) return { ok: false, status: 404, error: 'target_not_found' };
  } else if (target.sessionId) {
    if (typeof io.resolveSession === 'function') {
      // PTY: the sidToKey index is live-only and already project-consistent.
      const hit = io.resolveSession(target.sessionId);
      row = hit ? _rowOf(io, hit.instanceKey) : null;
    } else {
      const matches = rows.filter((r) => r.sessionId === target.sessionId);
      if (matches.length > 1) {
        return { ok: false, status: 409, error: 'target_ambiguous', candidates: matches.map((r) => _candidateOf(r, engine, projectKeyOf)) };
      }
      row = matches[0] || null;
    }
    if (!row) return { ok: false, status: 404, error: 'target_not_found' };
  } else {
    const matches = rows.filter((r) => {
      const proj = r.project || (r.cwd ? projectKeyOf(r.cwd) : '');
      return proj === target.project || r.cwd === target.project;
    });
    if (matches.length === 0) return { ok: false, status: 404, error: 'target_not_found' };
    if (matches.length > 1) {
      return { ok: false, status: 409, error: 'target_ambiguous', candidates: matches.map((r) => _candidateOf(r, engine, projectKeyOf)) };
    }
    row = matches[0];
  }

  // Cross-check: every other supplied field must agree with the resolved row (a forged or
  // stale project+instance pair must fail loudly instead of routing to the wrong session).
  if (_mismatch(target, row, projectKeyOf)) return { ok: false, status: 409, error: 'target_mismatch' };
  return { ok: true, target: _targetOf(row, engine, projectKeyOf) };
}

function _ptyAnchor(t) {
  // instanceKey is always present post-resolution: it pins the exact PTY so a project-named
  // target can never be pasted into a same-project shell record (review P1-2).
  return {
    project: t.project || undefined,
    sessionId: t.sessionId || undefined,
    instanceKey: t.instanceKey,
    strictAnchor: true,
  };
}

function _mapSdkThrow(err, io) {
  if (err && err.code === 'busy') return { ok: false, status: 409, error: 'busy' };
  if (err && err.code === 'not-delivered') return { ok: false, status: 409, error: 'target_gone' };
  return { ok: false, status: 503, error: 'sdk_unavailable', detail: String((err && err.message) || err) };
}

function _dispatchPty(t, text, mode, io) {
  const q = io.chatQueue;
  // The route tells us whether initChatQueue has run (its `_deps` is module-private), so an
  // uninitialized queue never has to be inferred from an enqueue null.
  if (!q || q.initialized !== true || typeof q.enqueue !== 'function') {
    return { ok: false, status: 503, error: 'queue_unavailable' };
  }
  let depth = 0;
  // Live-only depth: parked restart-survivor (restored) items never auto-drain, so they must not
  // count toward the admission cap — otherwise a restored backlog would spuriously 429.
  try { depth = q.getSnapshot().filter((i) => !i || !i.restored).length; } catch (err) { io.report && io.report('remote-prompt.pty.snapshot', err); }
  if (depth >= QUEUE_LIMIT) return { ok: false, status: 429, error: 'queue_full' };
  const anchor = _ptyAnchor(t);
  // enqueue() returns null for three different reasons (deps unwired / text sanitizes to
  // empty / queue full) — the two prechecks above rule out unwired and full, so a null here
  // means the text sanitized to empty (control bytes).
  const item = q.enqueue(text, anchor);
  if (!item) return { ok: false, status: 400, error: 'text_empty' };
  if (mode === 'btw') return { ok: true, delivery: 'queued', queueId: item.id };
  // Force: interrupt + idle-poll + paste (the server.js force-compaction pattern). sendNow
  // false means the dispatch slot is owned — roll the item back so it can never auto-inject
  // later as a ghost.
  let started = false;
  try { started = q.sendNow(item.id, anchor) === true; }
  catch (err) { io.report && io.report('remote-prompt.pty.send-now', err); started = false; }
  if (!started) {
    try { q.remove(item.id, anchor); } catch (err) { io.report && io.report('remote-prompt.pty.rollback', err); }
    return { ok: false, status: 409, error: 'busy' };
  }
  return { ok: true, delivery: 'interrupting', queueId: item.id };
}

async function _dispatchSdk(t, text, mode, io) {
  const sdk = io.sdk;
  if (!sdk || !sdk.isSdkAvailable()) return { ok: false, status: 503, error: 'sdk_unavailable' };
  const anchor = { instanceKey: t.instanceKey }; // exact instance only (resolution already ran)
  if (!sdk.hasSession(anchor)) return { ok: false, status: 409, error: 'target_gone' };
  if (mode === 'btw') {
    // Queue-full is a SILENT drop inside sdk-manager (broadcast-only) — precheck the depth.
    // Live-only: parked restored (restart-survivor) items never auto-drain and must not count.
    let depth = 0;
    try { depth = (sdk.getQueueSnapshot(anchor) || []).filter((i) => !i || !i.restored).length; } catch (err) { io.report && io.report('remote-prompt.sdk.snapshot', err); }
    if (depth >= QUEUE_LIMIT) return { ok: false, status: 429, error: 'queue_full' };
    let p;
    try { p = sdk.sendUserMessage(text, anchor); } catch (err) { return _mapSdkThrow(err, io); }
    // NEVER await: the promise settles at turn end (minutes). It is async, so a bare
    // try/catch cannot see the rejection — an unhandled one kills the process (review P1-1).
    if (p && typeof p.catch === 'function') p.catch((err) => { io.report && io.report('remote-prompt.sdk.async', err); });
    return { ok: true, delivery: 'queued' };
  }
  try {
    const r = await sdk.forceSendUserMessage(text, anchor);
    return { ok: true, delivery: 'interrupting', cancelled: Array.isArray(r && r.cancelled) ? r.cancelled : [] };
  } catch (err) {
    return _mapSdkThrow(err, io);
  }
}

/**
 * Dispatch one validated prompt to the resolved target.
 * io: { engine:'pty'|'sdk', chatQueue?, sdk?, report?(tag, err) }
 * Returns { ok:true, delivery:'queued'|'interrupting', queueId?, cancelled? } |
 *         { ok:false, status, error, detail? }.
 */
export async function dispatchRemotePrompt(target, text, mode, io) {
  if (io.engine === 'sdk') return _dispatchSdk(target, text, mode, io);
  return _dispatchPty(target, text, mode, io);
}

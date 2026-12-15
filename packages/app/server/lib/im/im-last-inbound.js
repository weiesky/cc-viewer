// IM last-inbound target persistence —— each IM worker writes the routing of the most recent
// AUTHORIZED inbound ({ senderId, conversationId, target }) to
// ~/.claude/cc-viewer/IM_<id>/im-last-inbound.json, so the conversation-record manual inject can reuse that
// target after a worker restart with no real inbound yet (e.g. when the platform — like DingTalk
// server-side not delivering — hasn't pushed anything). The reply is really sent to the original
// conversation, and later real inbounds land in the SAME conversation (not a side channel).
//
// Design (same style as im-senders.js):
// - Atomic write: temp + renameSyncWithRetry; readers never see a half-written JSON.
// - Tolerant read: corrupt / missing / non-object → null, never throws.
// - Overwrite semantics: only a NEWER real authorized inbound overwrites (im-bridge-core
//   handleInboundInner calls writeLastInbound after access control); rejected senders/conversations
//   never overwrite.
// - Local data only (NOT preferences — im-config's decodeStored/encodeForDisk strip undeclared
//   fields; never sent anywhere), same level as the existing local logs.
import { readFileSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { imDir } from './im-lock.js';
import { renameSyncWithRetry } from '../file-api.js';

function lastInboundPath(id) { return join(imDir(id), 'im-last-inbound.json'); }

/** Read the persisted lastInbound; missing / corrupt JSON / wrong shape → null. */
export function readLastInbound(id) {
  try {
    const o = JSON.parse(readFileSync(lastInboundPath(id), 'utf-8'));
    if (o && typeof o === 'object' && !Array.isArray(o) && o.target && typeof o.target === 'object') {
      return { senderId: o.senderId ?? null, conversationId: o.conversationId ?? null, target: o.target };
    }
    return null;
  } catch { return null; }
}

/** Atomically persist lastInbound (temp + rename). Failures are swallowed (persistence is best-effort). */
export function writeLastInbound(id, last) {
  if (!last || typeof last !== 'object' || !last.target) return false;
  try {
    const dir = imDir(id);
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `im-last-inbound.json.tmp-${process.pid}-${randomBytes(4).toString('hex')}`);
    try {
      writeFileSync(tmp, JSON.stringify(last), { mode: 0o600 });
      renameSyncWithRetry(tmp, lastInboundPath(id));
    } catch (err) {
      try { unlinkSync(tmp); } catch { /* best-effort */ }
      throw err;
    }
    return true;
  } catch {
    return false; // persistence failure must not affect the message flow
  }
}

/** Delete the persisted file (best-effort; test isolation and explicit clearing). */
export function clearLastInbound(id) {
  try { unlinkSync(lastInboundPath(id)); return true; } catch { return false; }
}

// A request-local manifest. Capture this BEFORE joining work or queuing a
// worker. File offsets, not a highest request seq, also bound late completions.
import { fstatSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LIVE_SESSION_MTIME_MS } from '../log-file-utils.js';
import { shardReadRoot } from './layout.js';

export function changed() {
  return Object.assign(new Error('Session files changed during replay'), { code: 'CCV_SOURCE_CHANGED' });
}

function stamp(st) {
  return {
    id: String(st.dev) + '/' + String(st.ino), size: Number(st.size), mtimeMs: Number(st.mtimeMs),
    version: String(st.mtimeNs) + '/' + String(st.ctimeNs),
  };
}

function file(path, { skipNonFile = false } = {}) {
  const st = statSync(path, { bigint: true, throwIfNoEntry: false });
  if (st && !st.isFile()) {
    if (skipNonFile) return null;
    throw changed();
  }
  return st ? { path, ...stamp(st) } : null;
}

export { file as captureFile };

function check(before, after, canGrow) {
  if (!before && !after) return;
  if (!before || !after || before.id !== after.id) throw changed();
  if (canGrow && after.size > before.size) return;
  if (before.size !== after.size || before.version !== after.version) throw changed();
}

export function checkHandle(fd, before) {
  check(before, stamp(fstatSync(fd, { bigint: true })), true);
}

function list(path, opts) {
  try { return readdirSync(path, opts); }
  catch (err) { if (err.code === 'ENOENT') return []; throw err; }
}

function mode(dir, meta, journal, cut) {
  if (meta?.frozen === true && cut && journal && /^[1-9]\d*$/.test(shardReadRoot(dir)?.sessionId)) return 'frozen';
  if (!journal || !meta || meta.pid === process.pid) return 'active';
  if (meta.pid > 0) {
    try { process.kill(meta.pid, 0); return 'active'; }
    catch (err) { if (err.code !== 'ESRCH') return 'active'; }
  }
  return Date.now() - journal.mtimeMs >= LIVE_SESSION_MTIME_MS
    ? 'inactive' : 'active';
}

export function captureSource(dir, meta) {
  const marker = file(join(dir, 'meta.json'));
  const journal = file(join(dir, 'journal.jsonl'));
  const responses = file(join(dir, 'responses.jsonl'));
  const cut = file(join(dir, 'cut.json'));
  const root = join(dir, 'conversations');
  const channels = [];
  for (const entry of list(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folder = join(root, entry.name);
    const epochs = [];
    for (const name of list(folder)) {
      if (!/^e\d+\.jsonl$/.test(name)) continue;
      const info = file(join(folder, name));
      if (!info) throw changed();
      epochs.push({ ...info, epoch: Number(name.slice(1, -6)) });
    }
    epochs.sort((a, b) => a.epoch - b.epoch);
    channels.push({ key: entry.name, epochs });
  }
  return { dir, marker, journal, responses, channels, cut, mode: mode(dir, meta, journal, cut) };
}

// Growth past an already captured prefix is handled by the live feed.
// A rename, replacement, truncation or same-length rewrite invalidates a read.
export function validateSource(source) {
  check(source.marker, file(join(source.dir, 'meta.json')), false);
  check(source.cut, file(join(source.dir, 'cut.json')), false);
  const allowAppend = source.mode !== 'frozen';
  if (!allowAppend) {
    const current = captureSource(source.dir, { frozen: true });
    if (JSON.stringify(current.channels) !== JSON.stringify(source.channels)) throw changed();
    check(source.responses, current.responses, false);
  }
  for (const f of [source.journal, source.responses, ...source.channels.flatMap(c => c.epochs)]) {
    if (f) check(f, file(f.path), allowAppend);
  }
}

// Orphan lines may already be visible beyond the captured journal prefix.
// Classification and forwarding must agree about which requests own them.
export function matchesRequest(req, event, key, epoch) {
  return !!req && req.conv === key && (req.epoch == null || req.epoch === epoch) &&
    (!req.rid || !event.rid || req.rid === event.rid);
}

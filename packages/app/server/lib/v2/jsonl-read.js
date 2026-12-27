// Wire Format v2 — streaming JSONL line reader (issue #129).
//
// `readFileSync(path, 'utf-8')` materializes the WHOLE file as one JS string
// and throws ERR_STRING_TOO_LONG past Node's ~512MiB string cap — a single
// oversized session file (giant conv epoch / journal / responses.jsonl, seen
// in the wild after migrating very large v1 logs) crash-looped the server on
// every startup scan. This reader never builds a whole-file string: it reads
// fixed-size chunks and splits lines at the BYTE level (scanning for 0x0A
// before decoding), so multi-byte UTF-8 characters straddling a chunk
// boundary are never torn, and only one line at a time ever becomes a string.
//
// A single line at/above the string cap can never be decoded at all — it is
// skipped (reported once per file via reportSwallowed) instead of throwing,
// mirroring readJsonlTolerant's torn-tail tolerance (spec §14).

import { changed, checkHandle } from './read-boundary.js';
import { channel } from 'node:diagnostics_channel';
import { existsSync, openSync, readSync, closeSync, fstatSync } from 'node:fs';
import { reportSwallowed } from '../../lib/error-report.js';

const ioMetrics = channel('ccv.jsonl');
const DEFAULT_CHUNK_BYTES = 8 * 1024 * 1024;
// Node's max string length is 0x1fffffe8 (~512MiB) — a line this long can
// never become a JS string, so it is unreadable by construction.
const DEFAULT_MAX_LINE_BYTES = 0x1fffffe8;

/**
 * Iterate a JSONL file's lines as trimmed strings (blank lines skipped),
 * without ever holding the whole file in one string.
 *
 * @param {string} path
 * @param {{maxLineBytes?: number, chunkBytes?: number, fd?: number, source?: object|null, endOffset?: number, startOffset?: number, onChunk?: (chunk: Buffer) => void, onLine?: (offset: number, bytes: number) => void}} [opts] - test seams;
 *   production callers use the defaults.
 * @yields {string} one trimmed non-empty line
 */
export function* iterateJsonlLines(path, opts = {}) {
  const maxLineBytes = opts.maxLineBytes || DEFAULT_MAX_LINE_BYTES;
  const chunkBytes = opts.chunkBytes || DEFAULT_CHUNK_BYTES;
  if (opts.source === null) return; // absent at the captured boundary
  if (opts.fd == null && !opts.source && !existsSync(path)) return;
  let fd;
  try {
    fd = opts.fd ?? openSync(path, 'r');
  } catch (err) {
    if (opts.source) throw err.code === 'ENOENT' ? changed() : err;
    // ENOENT = vanished mid-scan (benign TOCTOU); anything else (EBUSY/EPERM
    // Windows locks, EMFILE) silently rendering a session empty is
    // diagnostic-worthy — CLAUDE.md swallow rule.
    if (err && err.code !== 'ENOENT') reportSwallowed('v2-read.open-failed', err);
    return;
  }
  let pos = opts.startOffset ?? 0;
  try {
    // Cap the chunk to the file's actual size (like the sibling readers):
    // a fixed 8MB zero-filled alloc per call is a ~2600x regression over the
    // old readFileSync for the KB-scale journals startup scans walk.
    if (opts.source) checkHandle(fd, opts.source);
    const end = Math.min(opts.endOffset ?? Infinity, opts.source?.size ?? fstatSync(fd).size);
    const chunk = Buffer.alloc(Math.min(chunkBytes, Math.max(end - pos, 1)));
    let carry = [];       // Buffer fragments of the current (incomplete) line
    let carryBytes = 0;
    let skipping = false; // inside an oversized line — drop bytes until \n
    let reported = false; // one report per file, not per oversized line
    const reportOnce = (err) => {
      if (reported) return;
      reported = true;
      reportSwallowed('v2-read.jsonl-line-too-long', err);
    };
    while (pos < end) {
      const n = readSync(fd, chunk, 0, Math.min(chunk.length, end - pos), pos);
      if (n === 0) {
        if (opts.source) throw changed();
        break;
      }
      pos += n;
      const view = chunk.subarray(0, n);
      opts.onChunk?.(view); // borrowed until the next read
      let from = 0;
      while (from < n) {
        const nl = view.indexOf(10, from);
        if (nl === -1) {
          // no newline in the rest of this chunk — carry (or keep skipping)
          if (!skipping) {
            const restLen = n - from;
            if (carryBytes + restLen > maxLineBytes) {
              skipping = true;
              carry = [];
              carryBytes = 0;
              reportOnce(new Error(`${path}: line exceeds ${maxLineBytes} bytes — skipped`));
            } else {
              // chunk is reused by the next readSync — the carried slice must own its bytes
              carry.push(Buffer.from(view.subarray(from)));
              carryBytes += restLen;
            }
          }
          break;
        }
        if (skipping) {
          skipping = false; // the oversized line ends at this newline
        } else {
          const lineStart = pos - n + from - carryBytes;
          const seg = view.subarray(from, nl);
          let text = null;
          try {
            if (carry.length > 0) {
              carry.push(seg);
              text = Buffer.concat(carry).toString('utf-8');
            } else {
              text = seg.toString('utf-8');
            }
          } catch (err) {
            reportOnce(err); // decode failed (line at the string cap) — skip it
          }
          carry = [];
          carryBytes = 0;
          if (text !== null) {
            const t = text.trim();
            if (t) { opts.onLine?.(lineStart, pos - n + nl - lineStart); yield t; }
          }
        }
        from = nl + 1;
      }
    }
    // trailing line without a final newline (torn tail is the caller's concern)
    if (!skipping && carry.length > 0) {
      let text = null;
      try { text = Buffer.concat(carry).toString('utf-8'); } catch (err) { reportOnce(err); }
      if (text !== null) {
        const t = text.trim();
        if (t) { opts.onLine?.(pos - carryBytes, carryBytes); yield t; }
      }
    }
  } finally {
    if (opts.fd == null) closeSync(fd);
    if (ioMetrics.hasSubscribers) ioMetrics.publish({ bytes: pos - (opts.startOffset ?? 0) });
  }
}

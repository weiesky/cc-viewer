// Safe .zip extraction for the "Extract here" file-browser action.
//
// Two passes over the central directory:
//   pass 1 (no disk writes): sanitize every entry path, reject symlinks /
//     encrypted entries, pre-check declared sizes (zip-bomb), detect in-archive
//     duplicates (both directions) and disk conflicts, and lstat every existing
//     ancestor so a pre-planted symlink directory inside destDir cannot redirect
//     a write.
//   pass 2 (writes): stream each planned file entry through yauzl, re-resolve
//     the real parent directory after mkdir to narrow the symlink race, and
//     create files with 'wx' so an existing file is never overwritten. If a
//     write fails mid-pass, the files this call already created are removed in
//     reverse order (best-effort) so no half-extracted tree is left behind.
import {
  existsSync, lstatSync, mkdirSync, realpathSync, statSync, createWriteStream, rmSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { insidePath } from './target-scope.js';

// Kept in the same ballpark as the web vendor archive reader
// (apps/web/src/vendor/archive/index.js DEFAULT_LIMITS: 5000 entries / 8MB per
// entry / 32MB total) so preview and extraction agree on limits.
export const MAX_ZIP_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_ENTRIES = 5000;
export const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_SEGMENT_BYTES = 255;
const MAX_RELPATH_BYTES = 4096;
const MAX_DEPTH = 32;
const MAX_REPORTED_CONFLICTS = 50;

// Same protected-dir set as delete-file (files-fs.js): a zip must not create
// or write into these directories.
const PROTECTED_DIRS = new Set(['node_modules', '.git', '.svn', '.hg']);

// Windows device names: rejected for any segment (basename before the first
// dot), so archives stay portable and cannot smuggle ADS/device targets.
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function extractError(status, code, message, extra = {}) {
  return Object.assign(new Error(message), { status, code, ...extra });
}

function isSymlinkEntry(entry) {
  // Unix mode bits live in the high 16 bits of externalFileAttributes.
  const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
  return (unixMode & 0o170000) === 0o120000;
}

// An entry is a directory when its name ends in '/' (the canonical zip marker)
// OR when its attributes say so without the trailing slash: Unix S_IFDIR in the
// high mode bits, or the DOS directory bit (0x10) some tools set instead.
function isDirEntry(entry, nameEndsWithSlash) {
  if (nameEndsWithSlash) return true;
  const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
  if ((unixMode & 0o170000) === 0o040000) return true; // S_IFDIR
  return (entry.externalFileAttributes & 0x10) !== 0;  // DOS directory attribute
}

// Decode the raw file name: UTF-8 when the language-encoding flag is set,
// otherwise strict UTF-8 with a GBK fallback (Windows' built-in zipper writes
// GBK without setting the flag). Never throws on full-icu Node/Electron builds
// (the project's supported runtime).
export function decodeEntryName(entry) {
  const raw = entry.fileNameRaw;
  if ((entry.generalPurposeBitFlag & 0x800) !== 0) return new TextDecoder('utf-8').decode(raw);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return new TextDecoder('gbk').decode(raw);
  }
}

// Normalize + validate one entry name into a safe relative path.
// Returns { rel, dir } or throws UNSAFE_ENTRY. Mirrors the skills.js upload
// hygiene (NFKC, control chars, zero-width/bidi marks) plus Windows-specific
// escapes (trailing dot/space segments, drive letters, ADS characters).
export function sanitizeEntryPath(rawName, dirAttr = false) {
  let name = String(rawName).normalize('NFKC');
  const isDir = dirAttr || /[\\/]$/.test(name);
  if (/[\\/]$/.test(name)) name = name.replace(/[\\/]+$/, '');
  name = name.replace(/[\x00-\x1f]/g, '').replace(/[​-‏‪-‮⁠﻿]/g, '');
  if (!name) return null; // directory-of-root or empty: nothing to write
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) {
    throw extractError(400, 'UNSAFE_ENTRY', `Absolute path entry not allowed: ${name.slice(0, 200)}`);
  }
  const segments = name.split('/');
  if (segments.length > MAX_DEPTH) {
    throw extractError(400, 'UNSAFE_ENTRY', `Entry path too deep: ${name.slice(0, 200)}`);
  }
  for (const seg of segments) {
    // Backslash is a Windows path separator: a zip entry must never carry it,
    // even inside a segment (defense in depth — yauzl strictFileNames also
    // rejects these, but only when decodeStrings is on; we run with it off).
    if (!seg || seg === '.' || seg === '..' || seg.includes('\\')) {
      throw extractError(400, 'UNSAFE_ENTRY', `Invalid path segment in entry: ${name.slice(0, 200)}`);
    }
    // Win32 strips trailing dots/spaces per segment, so "a. ", "a..", and even
    // ".. " all alias a name without that suffix (".. " resolves to the parent
    // dir). Reject every segment whose stripped form is empty or a dot-segment,
    // and any trailing dot/space at all so in-archive de-dup matches on-disk
    // reality on Windows.
    if (/[. ]$/.test(seg)) {
      throw extractError(400, 'UNSAFE_ENTRY', `Invalid trailing characters in entry: ${name.slice(0, 200)}`);
    }
    if (/[:<>"|?*]/.test(seg)) {
      throw extractError(400, 'UNSAFE_ENTRY', `Illegal character in entry: ${name.slice(0, 200)}`);
    }
    if (Buffer.byteLength(seg, 'utf8') > MAX_SEGMENT_BYTES) {
      throw extractError(400, 'UNSAFE_ENTRY', `Path segment too long in entry: ${name.slice(0, 200)}`);
    }
    if (WINDOWS_RESERVED.test(seg.split('.')[0])) {
      throw extractError(400, 'UNSAFE_ENTRY', `Reserved device name in entry: ${name.slice(0, 200)}`);
    }
    if (PROTECTED_DIRS.has(seg.toLowerCase())) {
      throw extractError(400, 'UNSAFE_ENTRY', `Protected directory in entry: ${name.slice(0, 200)}`);
    }
  }
  const rel = segments.join('/');
  if (Buffer.byteLength(rel, 'utf8') > MAX_RELPATH_BYTES) {
    throw extractError(400, 'UNSAFE_ENTRY', `Entry path too long: ${rel.slice(0, 200)}`);
  }
  return { rel, dir: isDir };
}

// lstat every existing ancestor of target between destDir and the entry itself:
// a symlink or non-directory ancestor means the write would escape destDir.
// rootReal must be realpathSync(destDir) resolved by the caller.
function assertAncestorsSafe(destDir, rootReal, rel) {
  const segments = rel.split('/');
  let cursor = destDir;
  for (let i = 0; i < segments.length - 1; i++) {
    cursor = join(cursor, segments[i]);
    if (!existsSync(cursor)) return; // first missing ancestor: rest will be created
    const lst = lstatSync(cursor);
    if (lst.isSymbolicLink() || !lst.isDirectory()) {
      throw extractError(400, 'UNSAFE_ENTRY', `Unsafe existing ancestor for entry: ${rel.slice(0, 200)}`);
    }
    const real = realpathSync(cursor);
    if (!insidePath(real, rootReal)) {
      throw extractError(400, 'UNSAFE_ENTRY', `Ancestor escapes destination for entry: ${rel.slice(0, 200)}`);
    }
  }
}

export async function extractZipToDir(zipPath, destDir) {
  if (!existsSync(zipPath) || !statSync(zipPath).isFile()) {
    throw extractError(404, 'NOT_FOUND', 'Archive not found');
  }
  const zipSize = statSync(zipPath).size;
  if (zipSize > MAX_ZIP_FILE_BYTES) {
    throw extractError(413, 'TOO_LARGE', `Archive too large (max ${MAX_ZIP_FILE_BYTES} bytes)`);
  }

  const { openPromise } = await import('yauzl');
  const openOpts = { lazyEntries: true, decodeStrings: false, validateEntrySizes: true };
  let zip;
  try {
    zip = await openPromise(zipPath, openOpts);
  } catch {
    // openPromise failures (bad EOCD, EACCES, ...) carry the absolute path in
    // err.message; never forward it — the client localizes by code.
    throw extractError(400, 'INVALID_ZIP', 'Invalid zip archive');
  }

  // Pass 1 — central directory only, zero disk writes.
  const planned = [];
  const seen = new Set();        // cleaned rel paths, case-folded (files + dirs)
  const fileRels = new Set();    // cleaned rel paths of file entries
  const dirPaths = new Set();    // case-folded ancestor dirs every planned write needs
  const conflicts = [];
  let totalConflicts = 0;
  let declaredTotal = 0;
  let iterated = 0;
  let rootReal;
  const noteConflict = (rel) => {
    totalConflicts++;
    if (conflicts.length < MAX_REPORTED_CONFLICTS) conflicts.push(rel);
  };
  try {
    rootReal = realpathSync(destDir);
    for await (const entry of zip.eachEntry()) {
      // Count EVERY iterated entry toward the cap (not just the cleanly planned
      // ones) so a flood of duplicate/invalid names can't bypass MAX_ENTRIES.
      if (++iterated > MAX_ENTRIES) {
        throw extractError(413, 'ZIP_BOMB', `Too many entries (max ${MAX_ENTRIES})`);
      }
      if (entry.isEncrypted()) {
        throw extractError(400, 'ENCRYPTED', 'Encrypted archives are not supported');
      }
      if (isSymlinkEntry(entry)) {
        throw extractError(400, 'UNSAFE_ENTRY', 'Symlink entries are not allowed');
      }
      const cleaned = sanitizeEntryPath(decodeEntryName(entry), isDirEntry(entry, false));
      if (!cleaned) continue;
      const { rel, dir } = cleaned;
      if (!dir) {
        if (entry.uncompressedSize > MAX_ENTRY_BYTES) {
          throw extractError(413, 'ZIP_BOMB', `Entry too large (max ${MAX_ENTRY_BYTES} bytes): ${rel.slice(0, 200)}`);
        }
        declaredTotal += entry.uncompressedSize;
        if (declaredTotal > MAX_TOTAL_BYTES) {
          throw extractError(413, 'ZIP_BOMB', `Archive expands too large (max ${MAX_TOTAL_BYTES} bytes)`);
        }
      }
      const folded = rel.toLowerCase();
      // Duplicates, and file-vs-dir collisions in BOTH directions: a file "a"
      // collides with the entry "a/b" (its ancestor), and a file "a" collides
      // with an earlier "a/b" (a is then in dirPaths). Catch both in pass 1.
      if (seen.has(folded) || dirPaths.has(folded)) { noteConflict(rel); continue; }
      let prefix = '';
      let clash = false;
      for (const seg of rel.split('/').slice(0, -1)) {
        prefix = prefix ? `${prefix}/${seg}` : seg;
        if (fileRels.has(prefix.toLowerCase())) { clash = true; break; }
      }
      if (clash) { noteConflict(rel); continue; }
      seen.add(folded);
      if (!dir) {
        fileRels.add(folded);
        // Register every ancestor this file needs so a later "a" file is caught.
        let p = '';
        for (const seg of rel.split('/').slice(0, -1)) {
          p = p ? `${p}/${seg}` : seg;
          dirPaths.add(p.toLowerCase());
        }
      } else {
        let p = '';
        for (const seg of rel.split('/')) { p = p ? `${p}/${seg}` : seg; dirPaths.add(p.toLowerCase()); }
      }
      assertAncestorsSafe(destDir, rootReal, rel);
      if (!dir && existsSync(join(destDir, rel))) noteConflict(rel);
      planned.push({ entry, rel, dir });
    }
  } finally {
    zip.close();
  }

  if (totalConflicts) {
    throw extractError(409, 'CONFLICT', `Destination has ${totalConflicts} conflicting path(s)`, {
      conflicts, totalConflicts,
    });
  }

  // Pass 2 — write to disk, re-checking real parents after mkdir. We reopen the
  // zip because eachEntry() is single-use per ZipFile, and the planned yauzl
  // entries stay valid on the reopened file (they are plain data objects).
  const zip2 = await openPromise(zipPath, openOpts);
  // Files this call created, in creation order, for reverse-order rollback on
  // a mid-pass failure (so we never leave a half-extracted tree behind).
  const writtenFiles = [];
  const rollback = () => {
    for (let i = writtenFiles.length - 1; i >= 0; i--) {
      try { rmSync(writtenFiles[i], { force: true }); } catch { /* best-effort */ }
    }
  };
  try {
    let files = 0;
    let dirs = 0;
    let bytes = 0;
    for (const p of planned) {
      if (!p.dir) continue;
      // Explicit directory entries only ensure presence; file entries below
      // mkdir their own parents, so empty directories are the unique case.
      const target = join(destDir, p.rel);
      if (!existsSync(target)) { mkdirSync(target, { recursive: true }); dirs++; }
    }
    for (const p of planned) {
      if (p.dir) continue;
      const target = join(destDir, p.rel);
      const parent = dirname(target);
      mkdirSync(parent, { recursive: true });
      const realParent = realpathSync(parent);
      if (!insidePath(realParent, rootReal)) {
        rollback();
        throw extractError(400, 'UNSAFE_ENTRY', `Entry would escape destination: ${p.rel.slice(0, 200)}`);
      }
      const rs = await zip2.openReadStreamPromise(p.entry);
      // Register the target BEFORE writing: createWriteStream(flags:'wx') creates
      // the file as soon as it opens, so a lying-size abort (or any mid-write
      // error) would otherwise leave a truncated partial behind.
      writtenFiles.push(target);
      try {
        await pipeline(rs, createWriteStream(target, { flags: 'wx' }));
      } catch (err) {
        rollback();
        if (err?.code === 'EEXIST') {
          // Lost a TOCTOU race after pass 1 — still refuse to overwrite.
          throw extractError(409, 'CONFLICT', `Destination already exists: ${p.rel.slice(0, 200)}`, {
            conflicts: [p.rel], totalConflicts: 1,
          });
        }
        // yauzl validateEntrySizes aborts the stream when the actual byte count
        // disagrees with the (attacker-controlled) declared size — a lying-size
        // zip bomb. Map it to a client-localizable 413 instead of a bare 500.
        if (/too many bytes|not enough bytes|size mismatch|unexpected end/i.test(err?.message || '')) {
          throw extractError(413, 'ZIP_BOMB', 'Archive expands beyond its declared size');
        }
        throw extractError(500, 'EXTRACT_FAILED', 'Failed to write entry');
      }
      files++;
      bytes += p.entry.uncompressedSize;
    }
    return { files, dirs, bytes };
  } finally {
    zip2.close();
  }
}

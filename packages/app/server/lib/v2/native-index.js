// Optional read-only snapshot locator. The executable is resolved relative
// to the package, never from PATH, a workspace, or a client-supplied path.
import { spawn } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { reportSwallowed } from '../error-report.js';

export const indexBinary = fileURLToPath(new URL(
  `../../../native/${process.platform}-${process.arch}/ccv-index${process.platform === 'win32' ? '.exe' : ''}`,
  import.meta.url,
));
const metrics = channel('ccv.cold');
let disabledUntil = 0;

function locate(fd, minimum) {
  return new Promise((resolve, reject) => {
    const child = spawn(indexBinary, [String(minimum)], {
      stdio: [fd, 'pipe', 'ignore'], windowsHide: true,
      env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
      timeout: 10000, killSignal: 'SIGKILL',
    });
    let reply = '';
    child.once('error', reject);
    child.stdout.once('error', reject);
    child.stdout.on('data', bytes => {
      if (reply.length + bytes.length > 64) {
        child.kill('SIGKILL');
        reject(new Error('Oversize native index reply'));
      } else reply += bytes.toString('utf8');
    });
    child.once('close', code => {
      if (code === 1) return resolve(null); // unsupported input
      if (code !== 0 || !/^CCV1 [0-9]+\n$/.test(reply)) return reject(new Error('Invalid native index reply'));
      resolve(Number(reply.slice(5)));
    });
  });
}

function unchanged(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

// The caller owns the returned descriptor. Explicit-position reads also
// work on systems where the child advanced the shared file offset.
export async function openIndexedEpoch(path, minimum) {
  const mode = process.env.CCV_NATIVE_INDEX;
  if (!['auto', 'force', 'shadow'].includes(mode) || Date.now() < disabledUntil ||
      !Number.isSafeInteger(minimum) || minimum <= 1) return null;
  let fd;
  try {
    const before = statSync(path);
    if (!before.isFile() || (mode === 'auto' && before.size < (32 << 20))) return null;
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    if (!unchanged(before, fstatSync(fd))) return null;
    const offset = await locate(fd, minimum);
    if (!unchanged(before, fstatSync(fd)) || !unchanged(before, statSync(path))) return null;
    if (offset === null) {
      metrics.publish({ nativeDeclined: true });
      return null;
    }
    if (mode === 'shadow') {
      const result = { fd, startOffset: 0, shadowOffset: offset };
      fd = undefined;
      return result;
    }
    if (offset === 0) return null;
    const prev = Buffer.alloc(1);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= before.size ||
        readSync(fd, prev, 0, 1, offset - 1) !== 1 || prev[0] !== 10) {
      throw new Error('Invalid snapshot boundary');
    }
    metrics.publish({ nativeSkippedBytes: offset });
    const result = { fd, startOffset: offset };
    fd = undefined;
    return result;
  } catch (err) {
    disabledUntil = Date.now() + 30000;
    metrics.publish({ nativeFallback: true });
    reportSwallowed('v2.native-index', err);
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

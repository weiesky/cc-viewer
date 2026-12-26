// Preserve Wire v3 progress in UTF-16 code units. Large reads only keep
// locations until each subscriber is ready for its next frame.
import { openSync, closeSync, readSync } from 'node:fs';
import { channel } from 'node:diagnostics_channel';
import { changed, checkHandle } from './read-boundary.js';

const io = channel('ccv.jsonl');
const budget = 512 * 1024;

export function frameBuilder(header, deferred) {
  const prefix = JSON.stringify(header).slice(0, -1) + ',"lines":[';
  let lines = [], units = 0;
  const frames = [];
  function flush() {
    if (!lines.length) return;
    if (deferred) frames.push({ prefix, lines, length: prefix.length + units + 1 });
    else frames.push(prefix + lines.join(',') + ']}');
    lines = [];
    units = 0;
  }
  return {
    reset() { frames.length = 0; lines = []; units = 0; },
    add(raw, source, start, bytes) {
      lines.push(deferred ? { source, start, bytes } : raw);
      units += raw.length + 1;
      if (units >= budget) flush();
    },
    async drain(kind, out, send) {
      flush();
      for (const frame of frames) {
        if (send && !deferred) await send(kind, frame);
        else out.push(frame);
      }
      frames.length = 0;
    },
  };
}

export function* framePayloads(frames) {
  let fd, current;
  try {
    for (const frame of frames) {
      if (typeof frame === 'string') { yield frame; continue; }
      const lines = [];
      for (const { source, start, bytes } of frame.lines) {
        if (current !== source) {
          if (fd != null) { closeSync(fd); fd = undefined; }
          fd = openSync(source.path, 'r');
          checkHandle(fd, source);
          current = source;
        }
        if (start + bytes > source.size) throw changed();
        const buf = Buffer.allocUnsafe(bytes);
        let n = 0;
        while (n < bytes) {
          const count = readSync(fd, buf, n, bytes - n, start + n);
          if (!count) throw changed();
          n += count;
        }
        if (io.hasSubscribers) io.publish({ bytes });
        lines.push(buf.toString('utf8').trim());
      }
      checkHandle(fd, current);
      const text = frame.prefix + lines.join(',') + ']}';
      if (text.length !== frame.length) throw changed();
      yield text;
    }
  } finally {
    if (fd != null) closeSync(fd);
  }
}

// Per-worker LRU for folded JSONL files. Never store conversation events,
// raw journal lines, or partial records. Eviction only costs a full replay.
import { createHash } from 'node:crypto';
import { openSync, readSync, closeSync } from 'node:fs';
import { captureFile, changed, checkHandle } from './v2/read-boundary.js';
import { iterateJsonlTolerant } from './v2/replay.js';

export function sameFile(a, b) {
  return a?.id === b?.id && a?.size === b?.size && a?.version === b?.version;
}

// Growth alone doesn't establish an append: an editor can rewrite the prefix
// in place and add rows in one operation. Validate the bytes without decoding
// them. Unchanged files don't need this pass.
function matchesPrefix(source, previous) {
  const fd = openSync(source.path, 'r');
  try {
    checkHandle(fd, source);
    const hash = createHash('sha256');
    const end = previous.source.size;
    const buf = Buffer.allocUnsafe(Math.min(end, 256 * 1024));
    for (let pos = 0; pos < end;) {
      const n = readSync(fd, buf, 0, Math.min(buf.length, end - pos), pos);
      if (!n) throw changed();
      hash.update(buf.subarray(0, n));
      pos += n;
    }
    return hash.digest().equals(previous.hash.copy().digest());
  } finally {
    closeSync(fd);
  }
}

export class StatsSourceCache {
  #entries = new Map();
  #used = 0;
  #budget;

  constructor(budget) {
    this.#budget = budget;
  }

  #remove(path) {
    const entry = this.#entries.get(path);
    if (entry) {
      this.#used -= entry.weight;
      this.#entries.delete(path);
    }
    return entry;
  }

  prune(stale) {
    for (const path of this.#entries.keys()) {
      if (stale(path)) this.#remove(path);
    }
  }

  // Mutate only an entry removed from the LRU. A failed read or changed
  // source cannot leave a half-applied suffix available for the next update.
  fold(source, create, consume, weightOf) {
    const { path } = source;
    const old = this.#remove(path);
    if (old && sameFile(old.source, source)) {
      this.#entries.set(path, old);
      this.#used += old.weight;
      return old.state;
    }
    const append = old && old.complete && old.source.id === source.id &&
      old.source.size < source.size && matchesPrefix(source, old);
    const hash = append ? old.hash : createHash('sha256');
    const state = append ? old.state : create();
    let complete = source.size === 0;
    const options = {
      source,
      startOffset: append ? old.source.size : 0,
      chunkBytes: 1024 * 1024,
      onChunk(bytes) {
        hash.update(bytes);
        complete = bytes[bytes.length - 1] === 10;
      },
    };
    consume(state, iterateJsonlTolerant(path, options), options);
    if (!sameFile(source, captureFile(path))) throw changed();
    // Include per-file overhead even for empty sources. A valid final JSON
    // value without LF counts now, but must be reconsidered on growth.
    const weight = 1024 + path.length * 2 + weightOf(state);
    if (weight <= this.#budget) {
      while (this.#used + weight > this.#budget) this.#remove(this.#entries.keys().next().value);
      this.#entries.set(path, { state, source, hash, complete, weight });
      this.#used += weight;
    }
    return state;
  }
}

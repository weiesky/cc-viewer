// A conservative subset of v2 permits feeding the existing synthesizer
// directly from the file. Fail closed on any shape that needs lookahead,
// reordering or cross-channel state. Nothing is published until EOF.
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { iterateJsonlLines } from './jsonl-read.js';
import { matchesRequest } from './read-boundary.js';

export class UnorderedReplay extends Error {}

export function orderedEpoch(source) {
  const [channel] = source.channels;
  if (source.channels.length !== 1 || channel.key !== 'main' ||
      channel.epochs.length !== 1 || channel.epochs[0].epoch !== 0) return null;
  return channel.epochs[0];
}

function parse(raw) {
  try { return JSON.parse(raw); }
  catch { throw new UnorderedReplay(); }
}

export async function* orderedLines(file) {
  let start, bytes, deadline = performance.now() + 6;
  const onLine = (offset, size) => { start = offset; bytes = size; };
  for (const raw of iterateJsonlLines(file.path, { source: file, onLine, chunkBytes: 1 << 20 })) {
    yield { raw, start, bytes, value: parse(raw) };
    if (performance.now() >= deadline) {
      await yieldTurn();
      deadline = performance.now() + 6;
    }
  }
}

// Require a one-to-one mapping and an independent initial snapshot. In
// particular a compact marker plus snapshot at one seq needs full replay.
export async function* orderedEvents(file, reqs, descriptor) {
  const pending = reqs.values();
  let prev;
  for await (const line of orderedLines(file)) {
    const ev = line.value;
    const req = pending.next().value;
    if (!req || req.kind !== 'main' || typeof req.ts !== 'string' ||
        !Number.isSafeInteger(req.seq) || req.seq <= 0 ||
        req.seq !== ev?.seq || req.evt !== ev.t || !matchesRequest(req, ev, 'main', file.epoch) ||
        !Array.isArray(ev.msgs) || !['append', 'snapshot'].includes(ev.t) ||
        (!prev ? ev.t !== 'snapshot' : req.seq !== prev.seq + 1 || req.ts < prev.ts)) {
      throw new UnorderedReplay();
    }
    descriptor.ingestConvLine('main', ev);
    descriptor.ingestJournalLine(req);
    const [record] = descriptor.drain();
    if (!record?.isMain || record.count !== req.msgTo) throw new UnorderedReplay();
    yield { ...line, req, record };
    prev = req;
  }
  if (!prev || !pending.next().done) throw new UnorderedReplay();
}

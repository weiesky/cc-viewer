// Shadow only. Never write to a session or cache messages, responses, URLs
// or journal bodies. Only complete, independently replayable shards qualify.
import { readFileSync } from 'node:fs';
import { channel } from 'node:diagnostics_channel';
import { SingleFlight } from './singleflight.js';
import { orderedEpoch, orderedEvents, orderedLines, UnorderedReplay } from './ordered-replay.js';
import { validateSource } from './read-boundary.js';

const metrics = channel('ccv.cold');
const indexes = new SingleFlight({
  ttlMs: 60_000, maxBytes: 8 << 20, maxItemBytes: 2 << 20,
  weight: value => value.bytes,
});

async function build(source, cutSeq, makeDescriptor) {
  const file = orderedEpoch(source);
  const marker = JSON.parse(readFileSync(source.marker.path, 'utf8'));
  const cut = JSON.parse(readFileSync(source.cut.path, 'utf8'));
  if (!file || !source.responses || !marker.sessionId || marker.leader ||
      marker.wireFormat !== 2 || marker.frozen !== true || cut.cutSeq !== cutSeq) throw new UnorderedReplay();

  const reqs = new Map(), done = new Set(), keys = new Set();
  let sentinel = false;
  for await (const { value: line } of orderedLines(source.journal)) {
    if (line?.ph === 'meta' && !sentinel && !reqs.size && line.wireFormat === 2) {
      sentinel = true;
    } else if (line?.ph === 'req' && sentinel && !reqs.has(line.seq)) {
      const key = line.ts + '|' + line.url;
      if (!line.ts || !line.url || keys.has(key)) throw new UnorderedReplay();
      keys.add(key);
      reqs.set(line.seq, line);
    } else if (line?.ph === 'done' && reqs.has(line.seq) && !done.has(line.seq) &&
               reqs.get(line.seq).rid === line.rid) {
      done.add(line.seq);
    } else throw new UnorderedReplay();
  }
  if (reqs.size !== done.size) throw new UnorderedReplay();
  const positions = [];
  for await (const { value, start } of orderedLines(source.responses)) {
    const req = reqs.get(value?.seq);
    if (!req || req.rid !== value.rid || value.seq <= positions.at(-1)?.seq) throw new UnorderedReplay();
    positions.push({ seq: value.seq, start });
  }
  if (positions.length !== reqs.size) throw new UnorderedReplay();
  const entries = [];
  let snapshot;
  for await (const { record, start, value } of orderedEvents(file, reqs, makeDescriptor())) {
    if (record.seq !== positions[entries.length]?.seq) throw new UnorderedReplay();
    if (value.t === 'snapshot') snapshot = entries.length;
    // Shard prepends need only the already deduplicated request identity.
    const { seq, ts, sessionId } = record;
    entries.push({ record: { seq, ts, sessionId, isMain: true },
      snapshot, start, response: positions[entries.length].start });
  }
  if (entries.at(-1)?.record.seq !== cutSeq) throw new UnorderedReplay();
  validateSource(source);
  return { entries, bytes: JSON.stringify(entries).length * 2 };
}

// Keep the ring even when the requested page has only one or two members.
// The journal is still read through the normal v2 reader on every lookup.
export async function frozenPlan(source, cutSeq, beforeSeq, limit, makeDescriptor) {
  if (source.mode !== 'frozen' || !orderedEpoch(source)) throw new UnorderedReplay();
  const { entries } = await indexes.run(JSON.stringify([source, cutSeq]), () => {
    metrics.publish({ frozenBuild: true });
    return build(source, cutSeq, makeDescriptor);
  });
  const end = Math.min(entries.length, beforeSeq - entries[0].record.seq);
  if (end <= 0 || !Number.isSafeInteger(end)) throw new UnorderedReplay();
  const first = limit > 0 ? Math.max(0, end - Math.max(3, limit)) : 0;
  const base = entries[entries[first].snapshot];
  const range = {
    firstSeq: base.record.seq,
    conv: { startOffset: base.start, endOffset: entries[end]?.start ?? orderedEpoch(source).size },
    responses: { startOffset: entries[first].response, endOffset: entries[end]?.response ?? source.responses.size },
  };
  const recs = entries.slice(0, end).map(e => e.record);
  return { range, scan: { recs, ring: recs.slice(-3) } };
}

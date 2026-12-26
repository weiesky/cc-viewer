import { parentPort, workerData } from 'node:worker_threads';
import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { computeColdBundle } from './meta-rows.js';

const chunkSize = 1024 * 1024;
const encoder = new TextEncoder();

// Only one transferred chunk may be outstanding. The parent still needs the
// full set before load_start for the existing progress contract.
async function send(kind, frame) {
  const bytes = encoder.encode(frame);
  for (let pos = 0; pos < bytes.length; pos += chunkSize) {
    const part = bytes.length <= chunkSize ? bytes : bytes.slice(pos, pos + chunkSize);
    const ack = once(parentPort, 'message');
    parentPort.postMessage({ kind, part, last: pos + part.length === bytes.length }, [part.buffer]);
    await ack;
  }
}

if (parentPort && workerData?.ccvColdRead) {
  const stages = [];
  let readBytes = 0;
  channel('ccv.jsonl').subscribe(sample => { readBytes += sample.bytes; });
  channel('ccv.cold').subscribe(sample => stages.push(sample));
  const { meta, native, mainAgentRing } = await computeColdBundle(workerData.dir, workerData.options, send);
  for (const raw of mainAgentRing) await send('mainAgentRing', raw);
  // Deferred frames are cloneable source ranges, never their payloads.
  const { convPayloads, respPayloads } = native;
  stages.push({ readBytes });
  parentPort.postMessage({ kind: 'done', meta, convSeqs: native.convSeqs, convPayloads, respPayloads, stages });
}

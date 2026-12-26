// Run in a fresh process for each sample. Never read existing user sessions.
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { channel } from 'node:diagnostics_channel';

const sizes = { S: [16, 6, 1], M: [1200, 15, 3], L: [1600, 24, 5], XL: [1800, 105, 6] };
const size = process.argv[2] || 'M';
const limit = Number(process.argv[3] ?? 1000);
if (!Object.hasOwn(sizes, size) || !Number.isSafeInteger(limit) || limit < 0) throw Error('Expected S|M|L|XL and a non-negative limit');
const clients = Number(process.argv[4] ?? 1);
if (!Number.isSafeInteger(clients) || clients < 1 || clients > 32) throw Error('Expected 1 to 32 subscribers');
const root = fs.mkdtempSync(join(tmpdir(), 'ccv-cold-'));
process.env.CCV_LOG_DIR = process.env.CLAUDE_CONFIG_DIR = root;
process.env.CCV_WORKSPACE_MODE = '1';
const stream = process.env.CCV_BENCH_STREAM === '1';
const sid = stream ? '60000000-0000-4000-8000-000000000001' : 'demo';
const dir = join(root, 'fixture/sessions', sid);
function generate([n, k, b]) {
  fs.mkdirSync(join(dir, 'conversations/main'), { recursive: true });
  fs.writeFileSync(join(dir, 'meta.json'), JSON.stringify({ sessionId: sid, wireFormat: 2 }));
  const files = ['journal.jsonl', 'conversations/main/e0.jsonl', 'responses.jsonl'].map(name => fs.openSync(join(dir, name), 'wx'));
  const [journal, conv, responses] = files;
  const put = (fd, obj) => fs.writeFileSync(fd, JSON.stringify(obj) + '\n');
  try {
    put(journal, { ph: 'meta', wireFormat: 2 });
    for (let seq = 1; seq <= n; seq++) {
      const rid = 'r' + seq;
      const ts = new Date(1770000000000 + seq * 1500).toISOString();
      const evt = seq % 50 === 1 ? 'snapshot' : 'append';
      const msgs = [
        { role: 'assistant', content: [{ type: 'text', text: 'segment ' + seq + ' ' + '历史\\/test data.\n'.repeat(Math.ceil(k * 1024 / 18)) }] },
        { role: 'user', content: 'question ' + seq },
      ];
      put(conv, { seq, rid, t: evt, msgs });
      put(journal, { ph: 'req', seq, rid, ts, url: 'https://example.invalid/v1/messages', method: 'POST',
        model: 'fixture', kind: 'main', conv: 'main', evt, epoch: 0, msgFrom: 2 * ((seq - 1) % 50), msgTo: 2 * ((seq - 1) % 50 + 1) });
      put(responses, { seq, rid, body: { content: [{ type: 'text', text: 'answer ' + seq + ' ' + 'r'.repeat(b * 1024) }], usage: { input_tokens: 100, output_tokens: 20 } } });
      put(journal, { ph: 'done', seq, rid, ts, status: 'ok', http: 200, dur: 100, usage: { in: 100, out: 20 } });
    }
    return files.reduce((sum, fd) => sum + fs.fstatSync(fd).size, 0);
  } finally { files.forEach(fd => fs.closeSync(fd)); }
}

// Exercise the actual server-side v3 route, with an in-memory sink. Include
// payload hashing in the route measurement and exclude browser/network costs.
async function streamReaders(events, start) {
  const params = events.paramsFromParsedUrl({ searchParams: new URLSearchParams({
    project: 'fixture', sid, limit: String(limit),
  }) });
  const delay = Number(process.env.CCV_BENCH_DRAIN_MS || 0);
  const deps = { clients: [], wireV3: true, DEFAULT_EVENTS_LIMIT: 1000, turnEndDebounceMs: 1000 };
  const samples = await Promise.all(Array.from({ length: clients }, async () => {
    let first, end, count = 0;
    const hash = createHash('sha256');
    const sink = {
      registrable: {}, alive: () => true, needsDrain: () => delay > 0, awaitDrain: () => sleep(delay),
      write(text) {
        if (text.startsWith('event: load_start\n')) first = performance.now() - start;
        if (first != null && end == null) {
          hash.update(text);
          if (text.startsWith('event: v3_conv\n')) count++;
          if (text.startsWith('event: load_end\n')) end = performance.now() - start;
        }
        return true;
      },
    };
    const { dispose } = await events.serveEventStream(sink, params, deps);
    dispose();
    if (!count || !end) throw Error('Missing v3 conversation frames');
    return { first, end, hash: hash.digest('hex') };
  }));
  if (deps.clients.length || samples.some(x => x.hash !== samples[0].hash)) throw Error('Stream mismatch or leaked client');
  return { firstMs: Math.max(...samples.map(x => x.first)), loadEndMs: Math.max(...samples.map(x => x.end)),
    hash: samples[0].hash, delay };
}

try {
  const bytes = generate(sizes[size]);
  const { readV2ColdBundle } = await import('../packages/app/server/lib/v2/meta-rows.js');
  const { readV2SingleEntry } = await import('../packages/app/server/lib/v2/adapter.js');
  const events = stream ? await import('../packages/app/server/routes/events.js') : null;
  const stages = [];
  let readBytes = 0;
  channel('ccv.jsonl').subscribe(sample => { readBytes += sample.bytes; });
  channel('ccv.cold').subscribe(sample => { stages.push(sample); readBytes += sample.readBytes || 0; });
  global.gc?.();
  await sleep(10);
  const before = process.memoryUsage();
  const cpu = process.cpuUsage();
  const start = performance.now();
  let last = start, gap = 0;
  function tick() {
    const now = performance.now();
    gap = Math.max(gap, now - last);
    last = now;
  }
  const timer = setInterval(tick, 2).unref();
  if (stream) {
    const wire = await streamReaders(events, start);
    tick();
    clearInterval(timer);
    console.log(JSON.stringify({ size, bytes, limit, clients, readBytes, ...wire, gap,
      peakMiB: process.resourceUsage().maxRSS / 1024, stages }));
  } else {
    const results = await Promise.all(Array.from({ length: clients },
      () => readV2ColdBundle(dir, { limit, stampCheckpointTs: true })));
    if (results.some(result => result !== results[0])) throw Error('duplicate cold computations');
    const { meta, native, mainAgentRing } = results[0];
    const ring = mainAgentRing ?? [];
    if (!mainAgentRing) {
      for (const r of meta.rows.filter(r => r.mainAgent && !r.inProgress).slice(-3)) {
        ring.push((await readV2SingleEntry(dir, { seq: r.seq, sessionId: r.sessionId })).entry);
      }
    }
    tick();
    clearInterval(timer);
    const used = process.cpuUsage(cpu);
    const peakMiB = process.resourceUsage().maxRSS / 1024;
    const after = process.memoryUsage();
    const hash = createHash('sha256');
    for (const part of [JSON.stringify(meta), ...native.convPayloads, ...native.respPayloads,
      JSON.stringify([...native.convSeqs].map(([key, v]) => [key, v.baseSeq, [...v.seqs]])), ...ring]) hash.update(part);
    console.log(JSON.stringify({ size, bytes, limit, clients, readBytes, ms: last - start, gap, peakMiB, before, after,
      cpuMs: (used.user + used.system) / 1000, hash: hash.digest('hex'), stages }));
  }
} finally { fs.rmSync(root, { recursive: true, force: true }); }
// The server imports background timers. This benchmark always owns the process.
if (stream) {
  await new Promise(resolve => process.stdout.write('', resolve));
  process.exit(0);
}

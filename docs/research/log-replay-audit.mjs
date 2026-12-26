// Standalone diagnostic for CC Viewer. Run from the checkout, in a fresh Node process.
// Optional argument selects a second checkout's server code. All I/O fixtures are synthetic.
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, appendFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setImmediate as turn } from 'node:timers/promises';
import { channel } from 'node:diagnostics_channel';
import assert from 'node:assert/strict';

const checkout = process.cwd();
const server = resolve(process.argv[2] || '.', 'packages/app/server');
const load = rel => import(pathToFileURL(join(server, rel)));
const root = mkdtempSync(join(tmpdir(), 'ccv-log-audit-'));
const project = 'logAudit';
const projectDir = join(root, project);
mkdirSync(projectDir);
Object.assign(process.env, { CCV_LOG_DIR: root, CLAUDE_CONFIG_DIR: root, CCV_INSTANCE_ID: '',
  CCV_WORKSPACE_MODE: '1', CCV_CLI_MODE: '0', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
const jsonl = p => readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const result = {};
const check = (name, ok, data) => { result[name] = { ok, ...data }; };
const parse = raw => { try { return JSON.parse(raw); } catch { return null; } };
const msg = (role, content) => ({ role, content });
const arr = lines => lines.map(x => JSON.stringify(x)).join('\n') + '\n';
const opts = { stampCheckpointTs: true };
async function run() {
  const { createV3Assembler } = await import(pathToFileURL(join(checkout, 'apps/web/src/utils/v3Assembler.js')));
  const { V2Writer } = await load('lib/v2/v2-writer.js');
  const { readV2ColdBundle, readV2NativeCold } = await load('lib/v2/meta-rows.js');
  const { readV2SingleEntry, scanV2Descriptors, buildDescriptorTsSeed } = await load('lib/v2/adapter.js');
  const { readSession } = await load('lib/v2/replay.js');
  const { serveEventStream, paramsFromParsedUrl } = await load('routes/events.js');
  const { createAttachBufferClient, flushAttachBuffer } = await load('lib/attach-buffer.js');
  const metrics = [];
  channel('ccv.cold').subscribe(s => metrics.push(s));
  let serial = 0;
  async function seed(n, shardPrompts = 100) {
    const sid = '60000000-0000-4000-8000-' + String(++serial).padStart(12, '0');
    const writer = new V2Writer({ logDir: root, project, enabled: true, minFreeBytes: 0, shardPrompts });
    const messages = [];
    const fire = async (i) => {
      if (i > 1) messages.push(msg('assistant', 'a' + (i - 1)));
      messages.push(msg('user', 'u' + i));
      const input = { project, requestId: 'r' + i, mainAgent: true,
        timestamp: new Date(1770000000000 + i * 1000).toISOString(),
        url: 'https://api.anthropic.com/v1/messages', method: 'POST', headers: {},
        body: { model: 'fixture', system: [{ type: 'text', text: 'sys' }], tools: [{ name: 'Bash' }],
          metadata: { user_id: JSON.stringify({ session_id: sid, device_id: 'd', account_uuid: 'a' }) },
          messages: messages.slice() } };
      const h = writer.ingestRequest(input, input.body.messages);
      assert.ok(h);
      writer.ingestCompletion(h, { ...input, response: { status: 200, body: { content: ['a' + i] } }, duration: 1 });
      await writer.flush();
      await turn();
    }
    for (let i = 1; i <= n; i++) await fire(i);
    const dir = join(projectDir, 'sessions', readdirSync(join(projectDir, 'sessions')).find(d => d.endsWith(sid)));
    const conv = join(dir, 'conversations/main/e0.jsonl');
    const journal = join(dir, 'journal.jsonl');
    return { dir, sid, conv, journal, messages, writer, fire };
  }
  async function route(sid, query = {}, during) {
    const frames = [];
    const clients = [];
    let close;
    const sink = { registrable: {}, alive: () => true, needsDrain: () => false, onClose: fn => { close = fn; },
      write: text => { frames.push(text); return true; } };
    const params = paramsFromParsedUrl({ searchParams: new URLSearchParams({ sid, project, ...query }) });
    try {
      const p = serveEventStream(sink, params, { clients, wireV3: true, DEFAULT_EVENTS_LIMIT: 1000, turnEndDebounceMs: 100 });
      if (during) during(clients.find(c => c._ccvAttachBuffer));
      await p;
    } finally { close?.(); }
    return frames.join('').split('\n\n').filter(Boolean).map(block => {
      const [event, data] = block.split('\n');
      return { name: event.slice(7), value: parse(data?.slice(6)) };
    });
  }
  const fixture = await seed(3);
  const { sid, dir, conv, messages } = fixture;
  const lines = jsonl(conv);
  assert.deepEqual(lines.map(l => l.t), ['snapshot', 'append', 'append']);
  const cold = await readV2ColdBundle(dir, opts);
  const details = await Promise.all(cold.meta.rows.map(row => readV2SingleEntry(dir, row)));
  if (cold.mainAgentRing) assert.deepEqual(cold.mainAgentRing, details.map(d => d.entry));
  const asm = createV3Assembler();
  const live = (line, sessionId = sid) => 'event: v3_conv\ndata: ' + JSON.stringify({ sessionId, channel: 'main', line }) + '\n\n';
  const wire = await route(sid, {}, proxy => proxy.write(live(lines[1])));
  let coldMessages;
  const rows = wire.find(f => f.name === 'v2_requests').value.rows;
  for (const {name, value} of wire) {
    if (name === 'v3_conv') asm.addConvLines(sid, value.channel, value.lines ?? value.line);
    if (name === 'load_end') coldMessages = asm.buildColdEntries(rows).at(-1).body.messages;
  }
  assert.deepEqual(coldMessages, messages);
  asm.addConvLines(sid, 'main', { seq: 4, t: 'append', msgs: [msg('user','u4')] });
  const next = asm.buildEntry({ sessionId: sid, conv: 'main', seq: 4 });
  const delivered = wire.filter(f => f.name === 'v3_conv' && f.value.lines).flatMap(f => f.value.lines.map(l => l.seq));
  check('overlap', next.body.messages.length === messages.length + 1, {
    delivered, covered: [...cold.native.convSeqs.get(sid + '\0main').seqs],
    actual: next.body.messages.map(m => m.content), expected: [...messages.map(m => m.content),'u4'] });

  const sh = await seed(7, 4);
  const archived = jsonl(join(sh.dir, 'parts/1/journal.jsonl')).filter(l => l.ph === 'req').map(l => l.seq);
  const active = jsonl(sh.journal).filter(l => l.ph === 'req').map(l => l.seq);
  const page = await route(sh.sid, { limit: '1' });
  const first = page.find(f => f.name === 'v2_requests').value.rows.map(r => r.seq);
  let cursor = page.find(f => f.name === 'load_start').value.shard;
  const cursors = [cursor.oldestSeq], prev = [];
  while (cursor.hasMore && cursor.oldestSeq > 0) {
    const more = await route(sh.sid, { limit: '400', shardBefore: String(cursor.oldestSeq) });
    prev.push(...more.filter(f => f.name === 'load_chunk').flatMap(f => f.value.map(e => e._seq)));
    const next = more.find(f => f.name === 'load_start').value.shard;
    assert.ok(next.oldestSeq < cursor.oldestSeq);
    cursors.push(next.oldestSeq);
    cursor = next;
  }
  const seen = new Set([...first, ...prev]);
  const missing = [...archived,...active].filter(i => !seen.has(i));
  check('pagination', missing.length === 0 && seen.size === first.length + prev.length,
    { archived, active, first, cursors, prev, missing });

  const torn = await seed(3);
  appendFileSync(torn.conv, '{"seq":4,"t":"app');
  const respFile = join(torn.dir, 'responses.jsonl');
  writeFileSync(respFile, arr(jsonl(respFile).slice(0, 2)) + '{"seq":3,"body":');
  writeFileSync(torn.journal, arr(jsonl(torn.journal).filter(r => r.ph !== 'done' || r.seq !== 3)));
  const bad = await readV2ColdBundle(torn.dir, opts);
  const validConv = bad.native.convPayloads.every(parse);
  const validResp = bad.native.respPayloads.every(parse);
  check('tornTail', validConv && validResp, { validConv, validResp, rowCount: bad.meta.rows.length });

  const future = await seed(3);
  const journal = jsonl(future.journal);
  assert.equal(journal[0].ph, 'meta');
  journal[0].wireFormat = 99;
  writeFileSync(future.journal, arr(journal));
  const refused = !!readSession(projectDir, basename(future.dir)).unsupported;
  const unknown = await route(future.sid);
  const leakedRows = unknown.find(f => f.name === 'v2_requests')?.value?.rows?.length ?? 0;
  check('unsupported', refused && !leakedRows, { refused, rowsOnWire: leakedRows });

  // A conv line with a missing journal request must not inject messages into later requests.
  const orphan = await seed(3);
  writeFileSync(orphan.journal, arr(jsonl(orphan.journal).filter(l => l.seq !== 2)));
  const filtered = await readV2ColdBundle(orphan.dir, opts);
  const reducer = createV3Assembler();
  for (const raw of filtered.native.convPayloads) reducer.addConvLines(orphan.sid, 'main', JSON.parse(raw).lines);
  const fromWire = reducer.buildColdEntries(filtered.meta.rows).at(-1).body.messages;
  const fromDetail = JSON.parse((await readV2SingleEntry(orphan.dir, { seq: 3, sessionId: orphan.sid })).entry);
  check('orphan', fromWire.length === fromDetail.body.messages.length,
    { rows: filtered.meta.rows.map(r => r.seq), wireMessages: fromWire.length, detailMessages: fromDetail.body.messages.length });

  // Timestamps are not a strictly monotonic replay clock.
  const skew = await seed(3);
  const altered = jsonl(skew.journal);
  const reqs = altered.filter(l => l.ph === 'req');
  [reqs[2].ts, reqs[1].ts] = [reqs[1].ts, reqs[2].ts];
  writeFileSync(skew.journal, arr(altered));
  const ordered = await readV2ColdBundle(skew.dir, opts);
  const assembled = createV3Assembler();
  for (const raw of ordered.native.convPayloads) assembled.addConvLines(skew.sid, 'main', JSON.parse(raw).lines);
  const second = assembled.buildColdEntries(ordered.meta.rows).find(e => e._seq === 2);
  check('clockSkew', second.body.messages.length === reqs[1].msgTo, {
    rows: ordered.meta.rows.map(r => r.seq), expectedAt2: reqs[1].msgTo, observedAt2: second.body.messages.length });

  // Force a genuine positive nonzero native seek when testing the optional backend.
  const native = await seed(3);
  const epoch = jsonl(native.conv);
  epoch[1] = { ...epoch[1], t: 'snapshot', msgs: native.messages.slice(0, 3) };
  writeFileSync(native.conv, arr(epoch));
  const log = jsonl(native.journal);
  Object.assign(log.find(r => r.ph === 'req' && r.seq === 2), { evt: 'snapshot', msgFrom: 0 });
  writeFileSync(native.journal, arr(log));
  const window = await readV2ColdBundle(native.dir, { limit: 1, ...opts });
  const seqs = window.native.convPayloads.flatMap(raw => JSON.parse(raw).lines.map(l => l.seq));
  const nativeSkip = metrics.some(s => s.nativeSkippedBytes > 0);
  const expectedNative = process.env.CCV_NATIVE_INDEX === 'force';
  check('control', seqs.join(',') === '2,3' && (!expectedNative || nativeSkip), { seqs, nativeSkip });

  // Counterexample to rebuilding timestamps solely from the nearest snapshot.
  // This simulates a proposed optimization, not the production algorithm.
  const { recs } = await scanV2Descriptors(native.dir);
  const target = [native.sid, '3'].join('\0');
  const fullSeed = buildDescriptorTsSeed(recs, target);
  const suffixSeed = buildDescriptorTsSeed(recs.filter(r => r.seq >= 2), target);
  assert.deepEqual(window.meta.rows[0].tsSeed, fullSeed.tsSeed);
  result.snapshotOnlyHypothesis = {
    messages: fullSeed.tsSeed.length, suffixMessages: suffixSeed.tsSeed.length,
    firstTime: fullSeed.tsSeed[0], suffixFirstTime: suffixSeed.tsSeed[0],
    identical: JSON.stringify(fullSeed) === JSON.stringify(suffixSeed),
  };

  const overflow = createAttachBufferClient({ maxBytes: 64 });
  overflow.write(live(lines[1]));
  let registered = false;
  await flushAttachBuffer({ write: () => true }, overflow, null, () => { registered = true; });
  check('overflow', !registered, { overflowed: overflow.overflowed, registered });

  // Inject a partial append after the first synchronous read, before the next event-loop turn.
  const growing = await seed(2);
  const input = jsonl(growing.conv);
  input[0].msgs[0].content = 'a'.repeat(2 ** 20);
  writeFileSync(growing.conv, arr(input));
  const change = turn().then(() => appendFileSync(growing.conv, '{"seq":3,"t":"app'));
  const raced = await readV2NativeCold(growing.dir, [1,2].map(seq => ({ sessionId: growing.sid, seq })));
  await change;
  const validSeqs = raced.convPayloads.flatMap(raw => parse(raw)?.lines.map(l => l.seq) || []);
  check('appendDuringRead', validSeqs.join(',') === '1,2' && raced.convPayloads.every(parse), {
    validSeqs, invalidFrames: raced.convPayloads.filter(raw => !parse(raw)).length });

  // Send a complete append through both the growing file and the live channel.
  // Test the in-process frame reader directly, even in the worker configuration.
  writeFileSync(growing.conv, arr(input));
  const buffer = createAttachBufferClient();
  const addition = { seq: 3, t: 'append', rid: 'r3', msgs: [msg('assistant','a2'), msg('user','u3')] };
  const complete = turn().then(() => {
    appendFileSync(growing.conv, arr([addition]));
    buffer.write(live(addition, growing.sid));
  });
  const keys = [1,2].map(seq => ({ sessionId: growing.sid, seq, conv: 'main' }));
  const prepared = await readV2NativeCold(growing.dir, keys);
  await complete;
  const client = createV3Assembler();
  const inCold = [];
  for (const raw of prepared.convPayloads) {
    const data = JSON.parse(raw);
    client.addConvLines(growing.sid, data.channel, data.lines);
    inCold.push(...data.lines.map(l => l.seq));
  }
  client.buildColdEntries(keys);
  const replay = await flushAttachBuffer({ write(text) {
    const data = JSON.parse(text.split('data: ')[1]);
    client.addConvLines(growing.sid, data.channel, data.line);
    return true;
  } }, buffer, prepared.convSeqs);
  const final = client.buildEntry({ sessionId: growing.sid, conv: 'main', seq: 3 });
  const last = final.body.messages.slice(1).map(m => m.content);
  check('completeAppendDuringRead', last.join(',') === 'a1,u2,a2,u3', { inCold, replayed: replay.replayed, afterFirst: last });

  // Time a real writer rotation between row selection and reading the epoch.
  // This schedule is deterministic only in the in-process JS path.
  if (process.env.CCV_COLD_WORKER !== 'force') {
    const rotating = await seed(20, 20);
    const rotation = turn().then(() => rotating.fire(21));
    const mixed = await readV2ColdBundle(rotating.dir, opts);
    await rotation;
    const oldRows = mixed.meta.rows.map(r => r.seq);
    const sent = mixed.native.convPayloads.flatMap(raw => JSON.parse(raw).lines.map(l => l.seq));
    check('rotation', oldRows.length > 0 && oldRows.every(n => sent.includes(n)), {
      rowRange: [oldRows[0],oldRows.at(-1)], sent,
      actualCut: JSON.parse(readFileSync(join(rotating.dir, 'parts/1/cut.json'))).cutSeq });
  }
  if (process.env.CCV_FROZEN_INDEX === 'shadow') {
    const matches = metrics.filter(s => s.frozenShadowMatch === true).length;
    const mismatches = metrics.filter(s => s.frozenShadowMatch === false).length;
    check('frozenShadow', matches > 0 && mismatches === 0, { matches, mismatches });
  }
  result.mode = { worker: metrics.some(s => s.worker), fallback: metrics.some(s => s.fallback) };
  if (process.env.CCV_COLD_WORKER === 'force') {
    assert.ok(result.mode.worker && !result.mode.fallback, 'worker coverage required');
  }
}
try { await run(); } finally { rmSync(root, { recursive: true, force: true }); }
await new Promise(done => process.stdout.write(JSON.stringify(result) + '\n', done));
// A diagnostic run reports observations even when the proposed invariants fail.
// CI-style mode is explicit, since several probes also fail on the original checkout.
const violations = Object.values(result).some(s => s.ok === false);
process.exit(violations && process.env.CCV_AUDIT_STRICT === '1' ? 1 : 0);

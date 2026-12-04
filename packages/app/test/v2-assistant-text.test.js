/**
 * Assistant-text extraction (pure) + the cold history scanner.
 *
 * Covers the contract the external SSE stream relies on:
 *   - extractAssistantText keeps ONLY type:'text' blocks;
 *   - assistantTextFromItem gates on item.isMain (never entry.mainAgent);
 *   - the scanner reads journal (main gate) + responses (text), skips
 *     teammate sessions, walks frozen shards oldest→newest, and tolerates torn
 *     tail lines.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { extractAssistantText, assistantTextFromItem, sessionIdentity } from '../server/lib/v2/assistant-text.js';
import { listProjectSessions, iterateSessionAssistantTexts, iterateProjectAssistantTexts } from '../server/lib/v2/assistant-history.js';

describe('extractAssistantText', () => {
  it('keeps only type:text blocks; drops thinking/tool_use/tool_result', () => {
    const body = {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'hmm' },
        { type: 'text', text: 'hello' },
        { type: 'tool_use', id: 't1', name: 'Bash' },
        { type: 'text', text: 'world' },
      ],
    };
    assert.equal(extractAssistantText(body), 'hello\n\nworld');
  });

  it('returns a single text block byte-exact (no join artifact)', () => {
    assert.equal(extractAssistantText({ role: 'assistant', content: [{ type: 'text', text: 'a\nb' }] }), 'a\nb');
  });

  it('returns empty for non-assistant / string content / no text', () => {
    assert.equal(extractAssistantText({ role: 'user', content: [{ type: 'text', text: 'x' }] }), '');
    assert.equal(extractAssistantText({ role: 'assistant', content: 'plain string' }), '');
    assert.equal(extractAssistantText({ role: 'assistant', content: [{ type: 'tool_use' }] }), '');
    assert.equal(extractAssistantText(null), '');
    assert.equal(extractAssistantText({ role: 'assistant', content: [{ type: 'text', text: '' }] }), '');
  });
});

describe('assistantTextFromItem', () => {
  const mainItem = (text) => ({
    isMain: true,
    entry: { response: { body: { role: 'assistant', content: [{ type: 'text', text }] } } },
  });

  it('extracts text from a completed main item', () => {
    assert.equal(assistantTextFromItem(mainItem('hi')), 'hi');
  });

  it('rejects non-main items (sub/teammate/misc)', () => {
    const item = mainItem('hi');
    item.isMain = false;
    assert.equal(assistantTextFromItem(item), '');
  });

  it('returns empty for a placeholder item (response === null)', () => {
    assert.equal(assistantTextFromItem({ isMain: true, entry: { response: null } }), '');
    assert.equal(assistantTextFromItem(null), '');
  });

  it('ignores the heuristic entry.mainAgent flag entirely', () => {
    // entry.mainAgent true but isMain false → '' (authoritative gate is isMain).
    const item = { isMain: false, entry: { mainAgent: true, response: { body: { role: 'assistant', content: [{ type: 'text', text: 'x' }] } } } };
    assert.equal(assistantTextFromItem(item), '');
  });
});

describe('sessionIdentity', () => {
  it('prefers meta.sessionId, falls back to the dir basename', () => {
    assert.equal(sessionIdentity({ sessionId: 'uuid-1' }, 'dir'), 'uuid-1');
    assert.equal(sessionIdentity(null, '20260101_uuid-2'), '20260101_uuid-2');
  });
});

// --- history scanner over a hand-built v2 fixture ---------------------------

const SID = '11111111-2222-3333-4444-555555555555';
const SID2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

function writeSession(projectDir, dirName, { meta = {}, journal = [], responses = [] }) {
  const dir = join(projectDir, 'sessions', dirName);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ wireFormat: 2, sessionId: SID, ...meta }));
  writeFileSync(join(dir, 'journal.jsonl'), journal.map((j) => JSON.stringify(j)).join('\n') + (journal.length ? '\n' : ''));
  if (responses.length) writeFileSync(join(dir, 'responses.jsonl'), responses.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return dir;
}

const reqMain = (seq, ts) => ({ ph: 'req', seq, kind: 'main', ts, url: 'https://api/v1/messages' });
const reqSub = (seq) => ({ ph: 'req', seq, kind: 'sub', url: 'https://api/v1/messages' });
const respText = (seq, text) => ({ seq, body: { type: 'message', role: 'assistant', content: [{ type: 'text', text }] } });

describe('assistant-history scanner', () => {
  let root;
  let projectDir;
  before(() => {
    root = mkdtempSync(join(tmpdir(), 'ccv-asstext-'));
    projectDir = join(root, 'proj');
    mkdirSync(projectDir, { recursive: true });
  });
  after(() => { rmSync(root, { recursive: true, force: true }); });

  it('yields main-agent text in turn order, skipping sub turns and non-text', async () => {
    const dir = writeSession(projectDir, `20260101120000_${SID}`, {
      meta: { sessionId: SID, startTs: '2026-01-01T12:00:00Z' },
      journal: [
        { ph: 'meta', wireFormat: 2, sessionId: SID },
        reqMain(1, '2026-01-01T12:00:01Z'),
        reqSub(2),
        reqMain(3, '2026-01-01T12:00:03Z'),
      ],
      responses: [
        respText(1, 'first'),
        respText(2, 'SHOULD-NOT-APPEAR-sub'),
        { seq: 3, body: { type: 'message', role: 'assistant', content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'third' }] } },
      ],
    });
    const got = [];
    for await (const t of iterateSessionAssistantTexts(dir)) got.push(t);
    assert.deepEqual(got.map((t) => [t.seq, t.text]), [[1, 'first'], [3, 'third']]);
    assert.deepEqual(got.map((t) => t.sessionId), [SID, SID]);
    assert.equal(got[0].ts, '2026-01-01T12:00:01Z');
  });

  it('skips a teammate session (meta.leader) entirely', async () => {
    const dir = writeSession(projectDir, `20260101130000_${SID2}`, {
      meta: { sessionId: SID2, leader: { parentSessionId: SID, agentName: 'mate', teamName: 't' } },
      journal: [{ ph: 'meta', wireFormat: 2 }, reqMain(1, '2026-01-01T13:00:01Z')],
      responses: [respText(1, 'teammate-text')],
    });
    const got = [];
    for await (const t of iterateSessionAssistantTexts(dir)) got.push(t);
    assert.deepEqual(got, []);
    assert.ok(!listProjectSessions(projectDir).some((s) => s.sessionId === SID2), 'teammate excluded from project list');
  });

  it('walks frozen shards oldest→newest before the active dir', async () => {
    const dirName = `20260101140000_${SID2}`;
    const dir = writeSession(projectDir, dirName, {
      meta: { sessionId: SID2, startTs: '2026-01-01T14:00:00Z' },
      journal: [{ ph: 'meta', wireFormat: 2 }, reqMain(10, '2026-01-01T14:00:10Z')],
      responses: [respText(10, 'active-turn')],
    });
    // frozen shard parts/1 with an earlier turn
    const part = join(dir, 'parts', '1');
    mkdirSync(part, { recursive: true });
    writeFileSync(join(part, 'journal.jsonl'), JSON.stringify({ ph: 'meta', wireFormat: 2 }) + '\n' + JSON.stringify(reqMain(1, '2026-01-01T14:00:01Z')) + '\n');
    writeFileSync(join(part, 'responses.jsonl'), JSON.stringify(respText(1, 'shard-turn')) + '\n');
    const got = [];
    for await (const t of iterateSessionAssistantTexts(dir)) got.push([t.seq, t.text]);
    assert.deepEqual(got, [[1, 'shard-turn'], [10, 'active-turn']]);
  });

  it('tolerates a torn tail line in responses.jsonl (ignores the partial record)', async () => {
    const dirName = `20260101150000_${SID2}`;
    const dir = join(projectDir, 'sessions', dirName);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ wireFormat: 2, sessionId: SID2 }));
    writeFileSync(join(dir, 'journal.jsonl'), JSON.stringify({ ph: 'meta', wireFormat: 2 }) + '\n' + JSON.stringify(reqMain(1, '2026-01-01T15:00:01Z')) + '\n');
    // one complete line + one truncated line (no closing brace/newline)
    writeFileSync(join(dir, 'responses.jsonl'), JSON.stringify(respText(1, 'complete')) + '\n' + '{"seq":2,"body":{"role":"assis');
    const got = [];
    for await (const t of iterateSessionAssistantTexts(dir)) got.push(t.text);
    assert.deepEqual(got, ['complete']);
  });

  it('iterateProjectAssistantTexts spans sessions ordered by startTs', async () => {
    // fresh project so only controlled sessions are present
    const proj2 = join(root, 'proj2');
    mkdirSync(proj2, { recursive: true });
    writeSession(proj2, `20260102120000_${SID2}`, {
      meta: { sessionId: SID2, startTs: '2026-01-02T12:00:00Z' },
      journal: [{ ph: 'meta', wireFormat: 2 }, reqMain(1, '2026-01-02T12:00:01Z')],
      responses: [respText(1, 'later-session')],
    });
    writeSession(proj2, `20260101120000_${SID}`, {
      meta: { sessionId: SID, startTs: '2026-01-01T12:00:00Z' },
      journal: [{ ph: 'meta', wireFormat: 2 }, reqMain(1, '2026-01-01T12:00:01Z')],
      responses: [respText(1, 'earlier-session')],
    });
    const got = [];
    for await (const t of iterateProjectAssistantTexts(proj2)) got.push(t.text);
    assert.deepEqual(got, ['earlier-session', 'later-session']);
  });
});

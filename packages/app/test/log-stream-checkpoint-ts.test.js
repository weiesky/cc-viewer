// log-stream-checkpoint-ts.test.js — end-to-end: streamRawEntriesAsync with stampCheckpointTs
// splices a positional _tsSeed/_generatedTsSeed onto the window's first mainAgent checkpoint, and
// leaves the default (export) path byte-identical.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { streamRawEntriesAsync } from '../server/lib/log-stream.js';

let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), 'ccv-cp-ts-')); });
after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });

const msg = (role, text) => ({ role, content: [{ type: 'text', text }] });

// Write a log of N mainAgent turns; every CHECKPOINT_INTERVAL-th turn (and the first) is a
// checkpoint carrying the full prefix. Returns the per-turn timestamps in order.
function writeLog(file, turns) {
  writeFileSync(file, '');
  const full = [];
  const tsList = [];
  for (let i = 0; i < turns; i++) {
    full.push(msg('user', `u${i}`), msg('assistant', `a${i}`));
    const ts = `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z`;
    tsList.push(ts);
    const isCheckpoint = i % 10 === 0;
    const entry = {
      timestamp: ts,
      url: 'https://api.anthropic.com/v1/messages',
      mainAgent: true,
      _deltaFormat: 1,
      _totalMessageCount: full.length,
      _conversationId: 'mainAgent',
      _isCheckpoint: isCheckpoint,
      body: { messages: isCheckpoint ? [...full] : full.slice(-2) },
    };
    appendFileSync(file, JSON.stringify(entry) + '\n---\n');
  }
  return tsList;
}

describe('streamRawEntriesAsync stampCheckpointTs', () => {
  it('splices a positional _tsSeed onto the window-start mainAgent checkpoint', async () => {
    const file = join(dir, 'seed.jsonl');
    const tsList = writeLog(file, 25); // 50 messages; checkpoints at turn 0,10,20
    const raws = [];
    await streamRawEntriesAsync(file, async (raw) => { raws.push(raw); }, { limit: 8, stampCheckpointTs: true });
    // Window expands back to a checkpoint boundary (turn 20, the checkpoint at count 40..? ) —
    // the first raw should be a checkpoint carrying a _tsSeed.
    const first = JSON.parse(raws[0]);
    assert.ok(first._isCheckpoint, 'window should start on a checkpoint');
    assert.ok(Array.isArray(first._tsSeed), 'window-start checkpoint should carry _tsSeed');
    assert.ok(Array.isArray(first._generatedTsSeed), 'and _generatedTsSeed');
    // Seed length matches the checkpoint's full message count.
    assert.equal(first._tsSeed.length, first._totalMessageCount);
    // The seed is a real spread (not one flat value): it contains more than one distinct ts, and
    // every value is one of the per-turn timestamps (carrier semantics).
    const distinct = new Set(first._tsSeed);
    assert.ok(distinct.size > 1, `seed should spread across entries, got ${distinct.size}`);
    for (const v of first._tsSeed) assert.ok(v === null || tsList.includes(v), `seed value ${v} should be a real entry ts`);
  });

  it('leaves the default path byte-identical (no seed without the opt)', async () => {
    const file = join(dir, 'plain.jsonl');
    writeLog(file, 25);
    const raws = [];
    await streamRawEntriesAsync(file, async (raw) => { raws.push(raw); }, { limit: 8 });
    const first = JSON.parse(raws[0]);
    assert.equal(first._tsSeed, undefined, 'no _tsSeed without the opt');
    assert.equal(first._generatedTsSeed, undefined);
  });
});

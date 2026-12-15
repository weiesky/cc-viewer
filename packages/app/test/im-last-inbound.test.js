import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-imlastinbound-test-'));
process.env.CCV_LOG_DIR = tmpDir;

const { readLastInbound, writeLastInbound, clearLastInbound } = await import('../server/lib/im/im-last-inbound.js');
const { imDir } = await import('../server/lib/im/im-lock.js');

const ID = 'imLastInj';
const TARGET = { conversationId: 'c1', conversationType: '1', robotCode: 'rc', senderStaffId: 'u1' };
const SAMPLE = { senderId: 'u1', conversationId: 'c1', target: TARGET };

beforeEach(() => { try { rmSync(imDir(ID), { recursive: true, force: true }); } catch { /* noop */ } });
after(() => { try { rmSync(imDir(ID), { recursive: true, force: true }); } catch { /* noop */ } rmSync(tmpDir, { recursive: true, force: true }); });

describe('im-last-inbound persistence', () => {
  it('read returns null when the file does not exist', () => {
    assert.equal(readLastInbound(ID), null);
  });

  it('write/read round-trips the full shape', () => {
    assert.equal(writeLastInbound(ID, SAMPLE), true);
    assert.deepEqual(readLastInbound(ID), SAMPLE);
  });

  it('corrupt JSON → null (tolerant read, never throws)', () => {
    writeLastInbound(ID, SAMPLE);
    writeFileSync(join(imDir(ID), 'im-last-inbound.json'), '{not json');
    assert.equal(readLastInbound(ID), null);
  });

  it('non-object / missing target → null', () => {
    mkdirSync(imDir(ID), { recursive: true });
    writeFileSync(join(imDir(ID), 'im-last-inbound.json'), JSON.stringify(['array']));
    assert.equal(readLastInbound(ID), null);
    writeFileSync(join(imDir(ID), 'im-last-inbound.json'), JSON.stringify({ senderId: 'u1' }));
    assert.equal(readLastInbound(ID), null);
  });

  it('overwrite replaces the previous routing (newer real inbound wins)', () => {
    writeLastInbound(ID, SAMPLE);
    const newer = { senderId: 'u2', conversationId: 'c2', target: { ...TARGET, conversationId: 'c2', senderStaffId: 'u2' } };
    writeLastInbound(ID, newer);
    assert.deepEqual(readLastInbound(ID), newer);
  });

  it('write rejects a malformed value (no target) and returns false', () => {
    assert.equal(writeLastInbound(ID, { senderId: 'u1' }), false);
    assert.equal(readLastInbound(ID), null);
  });

  it('clear removes the file; read afterwards → null', () => {
    writeLastInbound(ID, SAMPLE);
    assert.ok(existsSync(join(imDir(ID), 'im-last-inbound.json')));
    clearLastInbound(ID);
    assert.equal(readLastInbound(ID), null);
  });
});

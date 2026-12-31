/**
 * queue-store.test.js — unit tests for server/lib/queue-store.js (queue disk persistence).
 *
 * Conventions: node:test + assert/strict; CCV_LOG_DIR/CLAUDE_CONFIG_DIR pinned to a private
 * mkdtemp BEFORE the dynamic import (findcc.js resolves LOG_DIR at import time). The store
 * resolves its path lazily per call, so setLogDir() is used to re-point LOG_DIR at a fresh
 * dir per suite. No node-pty, no network.
 *
 * Contract under test: in-memory queue is authoritative; the file is a best-effort atomic
 * mirror. load/adopt are read-only (never mkdir). Persisted items are validated, re-sanitized,
 * TTL/cap-evicted; strictAnchor items are never persisted; restored items keep `project` but
 * drop the dead `instanceKey`.
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let tmpDir;
let qs;
let findcc;

before(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'ccv-queue-store-'));
  process.env.CCV_LOG_DIR = tmpDir;
  process.env.CLAUDE_CONFIG_DIR = tmpDir;
  qs = await import('../server/lib/queue-store.js');
  findcc = await import('../findcc.js');
});

after(() => {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  // Per-owner files embed process.pid, so this whole test process shares one LOG_DIR
  // (CCV_LOG_DIR, set in before()). Isolate cases by deleting this process's own queue files
  // and any orphans a case wrote. (setLogDir can't be used here: its home//tmp safety check
  // rejects the macOS tmpdir.)
  for (const mode of ['pty', 'sdk']) qs.deleteQueueStore(mode, null);
  qs.deleteQueueStore('sdk', 'ccv-key-1');
  qs.deleteQueueStore('sdk', 'ccv-other');
  qs.deleteQueueStore('sdk', 'k');
});

const item = (id, text, ts, anchor) => ({ id, text, ts, ...(anchor ? { anchor } : {}) });
const now = () => Date.now();

describe('queue-store save/load roundtrip (pty)', () => {
  it('persists and restores queued items with sanitized anchors (instanceKey dropped)', () => {
    const items = [
      item('q_a', 'hello world', now(), { project: 'proj', sessionId: 's1', instanceKey: 'ccv-deadbeef' }),
      item('q_b', 'second', now(), { project: 'proj' }),
    ];
    qs.saveQueueStore('pty', null, { items });
    const { items: loaded, dispatch } = qs.loadQueueStore('pty', null);
    assert.equal(loaded.length, 2);
    assert.equal(loaded[0].id, 'q_a');
    assert.equal(loaded[0].text, 'hello world');
    // instanceKey is stripped (dead after restart); project/sessionId survive.
    assert.deepEqual(loaded[0].anchor, { project: 'proj', sessionId: 's1' });
    assert.deepEqual(loaded[1].anchor, { project: 'proj' });
    assert.equal(dispatch, null);
  });

  it('persists the dispatch slot with its phase', () => {
    const items = [item('q_1', 'queued one', now(), { project: 'p' })];
    const dispatch = { item: item('q_2', 'in flight', now(), { project: 'p' }), phase: 'writing' };
    qs.saveQueueStore('pty', null, { items, dispatch });
    const { items: loaded, dispatch: d } = qs.loadQueueStore('pty', null);
    assert.equal(loaded.length, 1);
    assert.equal(d.phase, 'writing');
    assert.equal(d.item.id, 'q_2');
  });

  it('re-sanitizes restored text (strips bracketed-paste breakout)', () => {
    const evil = 'before\x1b[201~\x1b[200~after';
    qs.saveQueueStore('pty', null, { items: [item('q_x', evil, now(), { project: 'p' })] });
    const { items } = qs.loadQueueStore('pty', null);
    assert.equal(items.length, 1);
    assert.ok(!items[0].text.includes('\x1b'), 'escape bytes stripped on load');
  });

  it('drops strictAnchor (machine-originated) items — never persisted', () => {
    // A strictAnchor item would arrive already in the file only if a producer wrote it; the
    // store refuses to LOAD it. Save path also strips it via _cleanItem on the next save.
    qs.saveQueueStore('pty', null, { items: [item('q_s', 'scheduled', now(), { project: 'p', strictAnchor: true })] });
    const { items } = qs.loadQueueStore('pty', null);
    assert.equal(items.length, 0, 'strictAnchor item dropped on load');
  });

  it('drops items with no project anchor (unscopeable)', () => {
    qs.saveQueueStore('pty', null, { items: [item('q_n', 'no project', now(), { instanceKey: 'ccv-x' })] });
    const { items } = qs.loadQueueStore('pty', null);
    assert.equal(items.length, 0);
  });

  it('drops stale (>24h) and corrupt (non-finite ts) items', () => {
    const stale = now() - 25 * 60 * 60 * 1000;
    qs.saveQueueStore('pty', null, {
      items: [
        item('q_old', 'stale', stale, { project: 'p' }),
        item('q_new', 'fresh', now(), { project: 'p' }),
      ],
    });
    const { items } = qs.loadQueueStore('pty', null);
    assert.deepEqual(items.map((i) => i.id), ['q_new']);
  });

  it('caps at 50 items keeping the newest (tail)', () => {
    const items = [];
    for (let i = 0; i < 60; i++) items.push(item(`q_${i}`, `m${i}`, now() + i, { project: 'p' }));
    qs.saveQueueStore('pty', null, { items });
    const { items: loaded } = qs.loadQueueStore('pty', null);
    assert.equal(loaded.length, 50);
    assert.equal(loaded[0].id, 'q_10', 'oldest 10 dropped, FIFO order preserved');
    assert.equal(loaded[49].id, 'q_59');
  });

  it('returns empty for a corrupt JSON file and does not throw', () => {
    const file = qs.queueStoreFile('pty', null);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, '{ not json', 'utf-8');
    const { items, dispatch } = qs.loadQueueStore('pty', null);
    assert.deepEqual(items, []);
    assert.equal(dispatch, null);
  });

  it('returns empty when the file is missing (read leaves fs untouched)', () => {
    // A scope that was never written: load returns empty and does NOT create the file.
    const { items } = qs.loadQueueStore('pty', 'ccv-never-written');
    assert.deepEqual(items, []);
    assert.equal(existsSync(qs.queueStoreFile('pty', 'ccv-never-written')), false);
  });
});

describe('queue-store delete', () => {
  it('deletes the persisted file and tolerates its absence', () => {
    qs.saveQueueStore('pty', null, { items: [item('q_1', 'x', now(), { project: 'p' })] });
    assert.equal(existsSync(qs.queueStoreFile('pty', null)), true);
    qs.deleteQueueStore('pty', null);
    assert.equal(existsSync(qs.queueStoreFile('pty', null)), false);
    // Idempotent: deleting again does not throw.
    qs.deleteQueueStore('pty', null);
  });
});

describe('queue-store adoptOrphanedQueues (multi-process)', () => {
  it('adopts a dead-owner file and leaves a live-owner file alone', () => {
    // A "dead" owner: use a pid that is not alive. pid 2**22 is far above typical pid_max.
    const deadPid = 4194304;
    const livePid = process.pid;
    const deadFile = join(findcc.LOG_DIR, `chat-queue-pty.${deadPid}.json`);
    const liveFile = join(findcc.LOG_DIR, `chat-queue-pty.${livePid}.json`);
    const payload = (pid) => JSON.stringify({
      v: 1, mode: 'pty', savedAt: now(), owner: { pid, startedAt: now() },
      items: [{ id: 'q_k', text: 'kept', ts: now(), anchor: { project: 'p' } }],
      dispatch: null,
    });
    writeFileSync(deadFile, payload(deadPid));
    writeFileSync(liveFile, payload(livePid));

    const adopted = qs.adoptOrphanedQueues('pty');
    // Dead owner's items are adopted; the live (self) file is untouched.
    assert.equal(adopted.length, 1);
    assert.equal(adopted[0].items[0].id, 'q_k');
    // The adopted file was consumed (renamed away then deleted).
    assert.equal(existsSync(deadFile), false);
    // The live file still exists (we are its owner; not an orphan).
    assert.equal(existsSync(liveFile), true);
  });

  it('adopts nothing when only the live (self) file exists, and leaves it untouched', () => {
    // Write this process's own queue file; adoption must skip it (live owner) and NOT delete it.
    qs.saveQueueStore('pty', null, { items: [item('q_self', 'own', now(), { project: 'p' })] });
    const selfFile = qs.queueStoreFile('pty', null);
    assert.equal(existsSync(selfFile), true);
    const adopted = qs.adoptOrphanedQueues('pty');
    assert.deepEqual(adopted, [], 'own live file is not an orphan');
    assert.equal(existsSync(selfFile), true, 'adoption never deletes the live file');
  });

  it('sweeps a dead pid\'s tmp litter and leaves a live pid\'s tmp alone', () => {
    const deadTmp = join(findcc.LOG_DIR, 'chat-queue-pty.4194304.json.tmp-4194304-abcdef'); // dead writer pid
    const liveTmp = join(findcc.LOG_DIR, `chat-queue-pty.${process.pid}.json.tmp-${process.pid}-abcdef`); // our own live tmp
    writeFileSync(deadTmp, 'x');
    writeFileSync(liveTmp, 'x');
    writeFileSync(join(findcc.LOG_DIR, 'unrelated.json'), '{}');
    const adopted = qs.adoptOrphanedQueues('pty');
    assert.deepEqual(adopted, []);
    assert.equal(existsSync(deadTmp), false, 'dead-pid tmp litter cleaned');
    assert.equal(existsSync(liveTmp), true, 'live-pid in-flight tmp untouched');
    assert.equal(existsSync(join(findcc.LOG_DIR, 'unrelated.json')), true, 'unrelated file untouched');
  });

  it('scope-filtered adoption consumes only the caller\'s scope and leaves other scopes on disk', () => {
    // SDK multi-workspace: one process hosts many sessions; hydrating scope A must NOT delete B.
    const deadPid = 4194304;
    const payload = (pid, text) => JSON.stringify({
      v: 1, mode: 'sdk', savedAt: now(), owner: { pid, startedAt: now() },
      items: [{ id: 'q_' + text, text, ts: now() }], dispatch: null,
    });
    const fileA = join(findcc.LOG_DIR, `chat-queue-sdk.ccv-aaa.${deadPid}.json`);
    const fileB = join(findcc.LOG_DIR, `chat-queue-sdk.ccv-bbb.${deadPid}.json`);
    writeFileSync(fileA, payload(deadPid, 'alpha'));
    writeFileSync(fileB, payload(deadPid, 'beta'));
    const adopted = qs.adoptOrphanedQueues('sdk', 'ccv-aaa');
    assert.equal(adopted.length, 1);
    assert.equal(adopted[0].scopeKey, 'ccv-aaa');
    assert.equal(adopted[0].items[0].text, 'alpha');
    assert.equal(existsSync(fileA), false, 'adopted scope A file consumed');
    assert.equal(existsSync(fileB), true, 'other scope B file left on disk for its own hydrate');
    // A later hydrate of B still finds it.
    const adoptedB = qs.adoptOrphanedQueues('sdk', 'ccv-bbb');
    assert.equal(adoptedB.length, 1);
    assert.equal(adoptedB[0].items[0].text, 'beta');
    assert.equal(existsSync(fileB), false);
  });

  it('adopts the queue from a crashed adopter\'s leftover `.restoring-` claim (dead pid)', () => {
    // A process claimed a file (rename) then crashed before reading — the queue's only copy is
    // the `.restoring-<deadpid>` file; it must be ADOPTED, not swept as litter.
    const deadPid = 4194304;
    const claim = join(findcc.LOG_DIR, `chat-queue-pty.${deadPid}.json.restoring-${deadPid}`);
    writeFileSync(claim, JSON.stringify({
      v: 1, mode: 'pty', savedAt: now(), owner: { pid: deadPid, startedAt: now() },
      items: [{ id: 'q_c', text: 'rescued from crashed adopter', ts: now(), anchor: { project: 'p' } }], dispatch: null,
    }));
    const adopted = qs.adoptOrphanedQueues('pty');
    assert.equal(adopted.length, 1);
    assert.equal(adopted[0].items[0].text, 'rescued from crashed adopter');
    assert.equal(existsSync(claim), false);
  });
});

describe('queue-store sdk mode', () => {
  it('roundtrips per-session items keyed by scope', () => {
    qs.saveQueueStore('sdk', 'ccv-key-1', { items: [item('q_a', 'sdk msg', now())] });
    const { items } = qs.loadQueueStore('sdk', 'ccv-key-1');
    assert.equal(items.length, 1);
    assert.equal(items[0].text, 'sdk msg');
    // SDK items carry no anchor; the scope key is the routing identity.
    assert.equal(items[0].anchor, undefined);
    // A different scope has its own file.
    assert.deepEqual(qs.loadQueueStore('sdk', 'ccv-other').items, []);
  });

  it('pty and sdk modes use distinct files', () => {
    qs.saveQueueStore('pty', null, { items: [item('q_p', 'pty', now(), { project: 'p' })] });
    qs.saveQueueStore('sdk', 'k', { items: [item('q_s', 'sdk', now())] });
    assert.equal(qs.loadQueueStore('pty', null).items[0].text, 'pty');
    assert.equal(qs.loadQueueStore('sdk', 'k').items[0].text, 'sdk');
  });
});

it('rekeys parked PTY prompts only with a matching absolute legacy cwd', async () => {
  const { projectKeyForCwd } = await import('@ccv/core/project-key');
  const cwd = '/work/项目甲';
  const anchors = [{ cwd, project: '___' }, { cwd, project: 'alias' }, { project: '___' }, { cwd: '/work/___', project: '___' }];
  qs.saveQueueStore('pty', null, { items: anchors.map((a, i) => item('q' + i, 'text', now(), a)) });
  const { items } = qs.loadQueueStore('pty', null);
  assert.deepEqual(items.map(i => i.anchor.project), [projectKeyForCwd(cwd), 'alias', '___', '___']);
});

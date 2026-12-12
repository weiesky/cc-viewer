/**
 * Plan A (2026-12): Stop-hook tag-scan clears the turn bucket(s) a session lit,
 * fixing the START/STOP key mismatch (bug②).
 *
 * bug②: a same-cwd twin's FIRST turn wrote a PROJECT-LEVEL turn bucket (the cwd
 * had no unique live instance and sidToKey was not yet pinned), while the Stop
 * hook resolved instance-level (`project\0instance`) after the first request —
 * `_setTurnActive(false, …)` early-returned on the never-active instance bucket,
 * leaving the project-level bucket stuck `active` forever (permanent spinner).
 *
 * The fix: the Stop route passes the payload's sessionId to onTurnActiveClear,
 * which — after the unchanged resolver-scope clear — runs a TAG SCAN over
 * `_turnSessionIdByScope` (scopeKey → sid, written at turn START) and clears
 * every bucket whose tag equals that sessionId. This covers the misaligned
 * project-level bucket AND any second bucket the same sid lit mid-turn.
 *
 * Coverage:
 *   - the exact bug② sequence (project-level START + instance-level STOP);
 *   - one sid lighting TWO buckets (tag scan clears both);
 *   - a no-tag sid (/resume, no forward entry) → only the resolver-scope clear,
 *     no error;
 *   - a BOUND ('') START key cleared by the tag scan (the '' key is a valid tag
 *     map key — the truthiness trap in `parseScopeKey('')` does not arise);
 *   - the resolver-scope clear still runs when nothing is tagged (fallback);
 *   - tag lifecycle: an inactive bucket's tag does not resurrect; clearing a
 *     foreign sid's bucket is impossible (tag gate).
 *
 * Limitation (test env): `_ptyManagerForScope` is only warmed in _doStart, so
 * the resolver's sid branch / resolveInstanceForCwd are inert here — these tests
 * drive START via notifyTaskEvent and STOP via the onTurnActiveClearForTests
 * seam (mirrors the production dep) and assert bucket state through
 * getPtyTurnActive / getTurnSessionId. They cover the clear semantics, not the
 * full live resolver chain (covered by pty-session-resolve.test.js).
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
delete process.env.CCV_BASE_URL;

const server = await import('../server/server.js');
const T = server.__testing;

beforeEach(() => { T.reset(); });

function startTurn(payload, sid) {
  // Drive START exactly as the production UserPromptSubmit handler does: resolve
  // + tag + _setTurnActive(true). notifyTaskEvent mirrors deps.onTaskEvent. The
  // payload may carry cwd and instanceKey (Plan C: the hook forwards it).
  T.notifyTaskEvent({ hookEventName: 'UserPromptSubmit', sessionId: sid, cwd: payload.cwd, instanceKey: payload.instanceKey || null });
}

describe('Plan A — Stop-hook tag-scan clear (bug②)', () => {
  it('reproduces bug②: project-level START + instance-level STOP → tag scan clears the stuck bucket', () => {
    // START on a same-cwd twin's first turn: cwd-only payload, resolver (pm inert
    // in tests) yields the project-level scope {project:'proj', instance:null}.
    startTurn({ cwd: '/x/proj' }, 'sid-1');
    assert.equal(T.getPtyTurnActive('proj'), true, 'project-level bucket lit by START');
    assert.equal(T.getPtyTurnActive('proj\0ccv-x1'), false, 'instance bucket untouched');

    // Old behavior (the bug): the Stop resolver returned {project:'proj',
    // instance:'ccv-x1'}; clearing only THAT scope early-returned and the
    // project-level bucket stayed active forever.
    T.clearPtyTurnActive({ project: 'proj', instance: 'ccv-x1' });
    assert.equal(T.getPtyTurnActive('proj'), true, 'without tag-scan the project bucket stays stuck');

    // New behavior: the Stop route passes the sessionId, the tag scan clears it.
    T.clearTurnActiveForSession('sid-1');
    assert.equal(T.getPtyTurnActive('proj'), false, 'tag scan clears the misaligned project bucket');
  });

  it('the full production dep path (onTurnActiveClearForTests) clears both resolver scope AND the tagged bucket', () => {
    // A sid lit TWO buckets: the instance bucket (second turn, sid pinned) and a
    // MISALIGNED project-level bucket (the queued first prompt that resolved
    // project-level before the pin). Drive both via setPtyTurnActive — in the
    // test env the pty-manager namespace is not warmed, so the resolver's
    // instance resolution is inert; setPtyTurnActive is the direct bucket+tag
    // writer and exercises the same _setTurnActive(true) path production uses.
    T.setPtyTurnActive(true, 'sid-2', { project: 'proj', instance: 'ccv-x1' });
    T.setPtyTurnActive(true, 'sid-2', { project: 'proj', instance: null });
    assert.equal(T.getPtyTurnActive('proj'), true, 'misaligned project bucket lit');
    assert.equal(T.getPtyTurnActive('proj\0ccv-x1'), true, 'instance bucket lit too');

    // The production dep: resolver-scope clear (instance) + tag scan (both tags).
    T.onTurnActiveClearForTests({ project: 'proj', instance: 'ccv-x1' }, 'sid-2');
    assert.equal(T.getPtyTurnActive('proj\0ccv-x1'), false, 'resolver scope cleared');
    assert.equal(T.getPtyTurnActive('proj'), false, 'tag scan cleared the misaligned bucket');
  });

  it('one sid lighting TWO buckets — tag scan clears every bucket it lit', () => {
    // A queued second prompt resolved to a different key for the same sid.
    T.setPtyTurnActive(true, 'sid-3', { project: 'proj', instance: null });
    T.setPtyTurnActive(true, 'sid-3', { project: 'proj', instance: 'ccv-x1' });
    assert.equal(T.getPtyTurnActive('proj'), true);
    assert.equal(T.getPtyTurnActive('proj\0ccv-x1'), true);
    T.clearTurnActiveForSession('sid-3');
    assert.equal(T.getPtyTurnActive('proj'), false);
    assert.equal(T.getPtyTurnActive('proj\0ccv-x1'), false, 'both buckets cleared');
  });

  it('a sid with NO forward entry falls back to the resolver-scope clear without error', () => {
    // The Stop payload's sid has no tag anywhere (a /resume changed the conversation
    // to a NEW sid; the only tagged bucket belongs to the OLD sid). The scan must
    // leave the old bucket alone — only the resolver-scope clear may take effect.
    T.setPtyTurnActive(true, 'sid-4-old', { project: 'proj', instance: null });
    assert.equal(T.getTurnSessionId('proj'), 'sid-4-old', 'the old sid is tagged');
    // STOP arrives carrying a NEW sid (post-/resume) with no forward entry.
    T.clearTurnActiveForSession('sid-5-new');
    assert.equal(T.getPtyTurnActive('proj'), true, 'a tag-less sid must NOT clear the old bucket');
    // The resolver-scope clear (production first step) still handles it.
    T.onTurnActiveClearForTests({ project: 'proj', instance: null }, 'sid-5-new');
    assert.equal(T.getPtyTurnActive('proj'), false, 'resolver-scope clear handles it');
  });

  it('the BOUND ("") START key clears correctly through the tag scan', () => {
    // A bound turn tags the '' bucket; the scan must map parseScopeKey('') →
    // {project:'', instance:null} and clear the bound bucket (no truthiness drop).
    T.setPtyTurnActive(true, 'sid-bound', { project: '', instance: null });
    assert.equal(T.getPtyTurnActive(''), true, 'bound bucket lit');
    T.clearTurnActiveForSession('sid-bound');
    assert.equal(T.getPtyTurnActive(''), false, 'bound bucket cleared via tag scan');
  });

  it('a cleared bucket does not resurrect on a stale tag; foreign sid never clears', () => {
    T.setPtyTurnActive(true, 'sid-6', { project: 'proj', instance: null });
    T.clearTurnActiveForSession('sid-6');
    assert.equal(T.getPtyTurnActive('proj'), false);
    // A second, stale STOP for the same sid is a no-op (bucket already inactive).
    T.clearTurnActiveForSession('sid-6');
    assert.equal(T.getPtyTurnActive('proj'), false, 'idempotent — no spurious re-light');
    // A DIFFERENT sid's tag does not touch this bucket.
    T.setPtyTurnActive(true, 'sid-7', { project: 'proj', instance: null });
    T.clearTurnActiveForSession('sid-8-foreign');
    assert.equal(T.getPtyTurnActive('proj'), true, 'foreign sid never clears');
  });
});

describe('Plan A — web-interrupt (queue-suppress) follow-through', () => {
  it('the interrupt tag scan clears an instance-keyed START bucket the view scope missed', () => {
    // Plan C made the twin's START instance-keyed; the web Stop's qScope can be
    // PROJECT-LEVEL (viewing the project without an instance stamp). qScope clear
    // alone would early-return on the never-active project bucket and leave the
    // instance bucket stuck. The queue-suppress frame now carries the turn's sid
    // so the tag scan clears it. Drive the same two-step the handler runs.
    T.setPtyTurnActive(true, 'sid-int', { project: 'proj', instance: 'ccv-x1' });
    assert.equal(T.getPtyTurnActive('proj\0ccv-x1'), true, 'instance-keyed START lit');
    // qScope (project-level) clear misses the instance bucket.
    T.clearPtyTurnActive({ project: 'proj', instance: null });
    assert.equal(T.getPtyTurnActive('proj\0ccv-x1'), true, 'project-level interrupt misses the instance bucket');
    // ...then the sid-bearing tag scan (the queue-suppress sessionId) clears it.
    T.clearTurnActiveForSession('sid-int');
    assert.equal(T.getPtyTurnActive('proj\0ccv-x1'), false, 'interrupt tag scan clears it');
  });

  it('a null sessionId on queue-suppress falls back to the qScope clear only (no crash)', () => {
    // Older clients / a view switch with no turn_active frame → no sid. The
    // handler guards `msg.sessionId` truthiness and only runs the qScope clear.
    T.setPtyTurnActive(true, 'sid-int2', { project: 'proj', instance: null });
    T.onTurnActiveClearForTests({ project: 'proj', instance: null }, null);
    assert.equal(T.getPtyTurnActive('proj'), false, 'qScope clear still works without a sid');
  });
});

describe('Plan A — tag lifecycle with the turn gate (existing semantics preserved)', () => {
  it('the turn gate still rejects a foreign session while a tag is set', () => {
    // Existing behavior from turn-active.test.js must hold: the tag rejects a
    // DIFFERENT live session on the same scope.
    startTurn({ cwd: '/x/proj' }, 'sid-main');
    assert.equal(T.getPtyTurnActive('proj'), true);
    // A teammate prompt (different sid) must be rejected by the gate.
    T.notifyTaskEvent({ hookEventName: 'UserPromptSubmit', sessionId: 'sid-teammate', agentId: 'agent-1', cwd: '/x/proj' });
    assert.equal(T.getTurnSessionId('proj'), 'sid-main', 'tag unchanged by foreign prompt');
    assert.equal(T.getPtyTurnActive('proj'), true, 'main turn still lit, not overwritten');
    // Clearing the main sid still works after the foreign rejection.
    T.clearTurnActiveForSession('sid-main');
    assert.equal(T.getPtyTurnActive('proj'), false);
  });

  it('clearScopeRuntimeFor-style reaps also drop the tag (no stale redirect)', () => {
    // After a bucket reap, its tag must be gone so a later Stop for that sid
    // cannot redirect to a reaped scope.
    T.setPtyTurnActive(true, 'sid-9', { project: 'proj', instance: null });
    assert.equal(T.getTurnSessionId('proj'), 'sid-9');
    // reset() mirrors resetScopeRuntime's tag clear (both maps cleared together).
    T.reset();
    assert.equal(T.getTurnSessionId('proj'), null, 'tag cleared with the bucket');
    assert.equal(T.getPtyTurnActive('proj'), false);
  });
});

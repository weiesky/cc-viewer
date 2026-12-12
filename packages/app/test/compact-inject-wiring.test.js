/**
 * compact-inject-wiring.test.js — source-anchor contract for the context-compaction inject path.
 *
 * No unit test of chat-queue/sdk-manager can see the server.js WS wiring itself; this pins the
 * structural seams the feature depends on:
 *   - cli.js wires sdkManager.getTurnGate into server (both SDK boot paths);
 *   - server.js has a `compact-inject` WS branch that validates reqId + the `/compact` prefix,
 *     consults the per-scope guard, uses the SDK turn-gate (idle) / PTY injectCommand, replies
 *     directed (compact-inject-done) and broadcasts context-compaction-injected on success;
 *   - chatQueue.initChatQueue is wired with the target-scoped probes (isStreamingFor /
 *     isTurnActiveFor / getPtyKindFor / getQueueSnapshot).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_SRC = readFileSync(join(ROOT, 'server', 'server.js'), 'utf8');
const CLI_SRC = readFileSync(join(ROOT, 'cli.js'), 'utf8');

describe('cli.js wires getTurnGate into server', () => {
  it('registers setSdkGetTurnGate on the SDK boot path (runSdkMode)', () => {
    // The IM path (runImSdkMode) now uses Pi (in-process createAgentSession) and does NOT
    // register setSdk* callbacks — only runSdkMode (non-IM) still wires the Claude SDK.
    const matches = CLI_SRC.match(/serverMod\.setSdkGetTurnGate\(sdkManager\.getTurnGate\)/g) || [];
    assert.equal(matches.length, 1, 'expected setSdkGetTurnGate on runSdkMode only (IM path uses Pi, no setSdk* callbacks)');
  });
});

describe('server.js compact-inject WS branch', () => {
  it('has a compact-inject branch with reqId + /compact-prefix + length validation', () => {
    assert.match(SERVER_SRC, /msg\.type === 'compact-inject'/, 'compact-inject branch exists');
    assert.match(SERVER_SRC, /reqId.*\[A-Za-z0-9_-\]/, 'reqId charset validated');
    assert.match(SERVER_SRC, /\/\^\\\/compact\(/, '/compact prefix enforced');
    assert.match(SERVER_SRC, /text\.length > 20000/, 'length capped');
  });

  it('consults the per-scope guard and dedupes', () => {
    assert.match(SERVER_SRC, /createCompactInjectGuard\(\)/, 'guard instantiated');
    assert.match(SERVER_SRC, /compactInjectGuard\.tryBegin\(scopeKey\)/, 'tryBegin consulted');
    assert.match(SERVER_SRC, /duplicate: true/, 'duplicate short-circuits without sending');
    assert.match(SERVER_SRC, /compactInjectGuard\.commit\(scopeKey\)/, 'commit on success');
    assert.match(SERVER_SRC, /compactInjectGuard\.release\(scopeKey\)/, 'release on failure/busy');
  });

  it('SDK path uses the turn-gate (idle) and acks on send acceptance (not on turn settle)', () => {
    assert.match(SERVER_SRC, /_sdkGetTurnGate\(anchor\)/, 'turn-gate consulted');
    // Non-force requests are rejected as busy (force skips the idle gate; see the force test case).
    assert.match(SERVER_SRC, /if \(!isForce && !gate\.idle\)/, 'busy gate returns before send (non-force)');
    // ack-on-acceptance: sendUserMessage's promise resolves on turn SETTLE, so the ack must NOT
    // be chained behind it. finishOk fires synchronously; the rejection is only observed via
    // .catch (an early `not-delivered` rolls the ack back), never awaited.
    assert.match(SERVER_SRC, /_sdkSendUserMessage\(text,/, 'sendUserMessage called');
    assert.match(SERVER_SRC, /p\.catch\(\(err\) =>/, 'rejection observed via .catch, not awaited');
    assert.match(SERVER_SRC, /err\.code === 'not-delivered'/, 'early routing failure rolls back the optimistic ack');
    assert.doesNotMatch(SERVER_SRC, /\.then\(\(\) => finishOk/, 'ack must not wait for turn settle');
  });

  it('PTY path routes through chatQueue.injectCommand', () => {
    assert.match(SERVER_SRC, /chatQueue\.injectCommand\(text,/, 'injectCommand used for PTY');
  });

  it('900K force path: SDK skips idle gate via forceSendUserMessage; PTY uses enqueue+sendNow', () => {
    // Frontend force frame parsing
    assert.match(SERVER_SRC, /isForce = msg\.force === true/, 'force flag parsed');
    // SDK: force skips the idle gate (busy rejection applies only to non-force)
    assert.match(SERVER_SRC, /!isForce && !gate\.idle/, 'idle gate skipped for force');
    // SDK: force goes through forceSendUserMessage (enqueue + send-now interrupt), still keeping the guard rollback
    assert.match(SERVER_SRC, /_sdkForceSendUserMessage\(text,/, 'SDK force uses forceSendUserMessage');
    // PTY: force goes through enqueue + sendNow (ESC interrupt + poll + bracketed paste), never a blind write
    assert.match(SERVER_SRC, /chatQueue\.enqueue\(text,/, 'PTY force enqueues');
    assert.match(SERVER_SRC, /chatQueue\.sendNow\(item\.id,/, 'PTY force sendNow interrupts');
  });

  it('cli.js wires forceSendUserMessage on runSdkMode only', () => {
    // The IM path (runImSdkMode) now uses Pi (in-process createAgentSession) and does NOT
    // register setSdk* callbacks — only runSdkMode (non-IM) still wires the Claude SDK.
    const matches = CLI_SRC.match(/serverMod\.setSdkForceSendUserMessage\(sdkManager\.forceSendUserMessage\)/g) || [];
    assert.equal(matches.length, 1, 'expected setSdkForceSendUserMessage on runSdkMode only (IM path uses Pi, no setSdk* callbacks)');
  });

  it('replies directed (compact-inject-done) and broadcasts context-compaction-injected on success', () => {
    assert.match(SERVER_SRC, /type: 'compact-inject-done'/, 'directed ack frame');
    assert.match(SERVER_SRC, /type: 'context-compaction-injected'/, 'success broadcast frame');
    // broadcast carries the RESOLVED identity (project + instanceKey), not the raw request
    assert.match(SERVER_SRC, /project: resolvedProject/, 'broadcast uses resolved project');
    assert.match(SERVER_SRC, /instanceKey: resolvedInstance/, 'broadcast uses resolved instanceKey');
  });
});

describe('server.js initChatQueue target-scoped probes', () => {
  it('wires isStreamingFor / isTurnActiveFor / getPtyKindFor / hasLivePtyFor / cwdForAnchor', () => {
    const idx = SERVER_SRC.indexOf('chatQueue.initChatQueue({');
    assert.ok(idx >= 0, 'initChatQueue wiring present');
    // Assert each probe key individually rather than a fixed-size window — the
    // deps object grows as probes/comments are added, so a fixed window silently
    // truncates and drops trailing keys (a false red, not a real deletion).
    // NOTE: getQueueSnapshot was removed (the /compact fairness probe now reads
    // the live-only snapshot directly inside chat-queue), so it is no longer
    // asserted here. The deps object closes with a bare `\n      });` line (the
    // `initChatQueue({ ... })` call end); a plain '}));' would over-match a nested
    // `ws.send(JSON.stringify(...))` further down and over-span the block.
    const depsEnd = SERVER_SRC.indexOf('\n      });', idx);
    assert.ok(depsEnd > idx, 'initChatQueue deps object is closed');
    const depsBlock = SERVER_SRC.slice(idx, depsEnd);
    for (const key of ['isStreamingFor', 'isTurnActiveFor', 'getPtyKindFor', 'hasLivePtyFor', 'cwdForAnchor']) {
      assert.ok(depsBlock.includes(key), `initChatQueue carries ${key}`);
    }
  });

  it('case①: the target probes resolve the anchor cwd (via _anchorCwd) so a FOREIGN same-basename anchor keeps its instance', () => {
    // Review P1-2: without the cwd, normalizeProducerScope folds a foreign anchor
    // to '' and the probe reads the BOUND bucket — missing the foreign workspace's
    // own `work\0inst` bucket and letting an inject (e.g. /compact, sendNow) land
    // in a busy target. Slice each probe END-AT-the-next-probe (a fixed +N window
    // would over-span into the next probe's identical body and pass even when the
    // first probe reverted — the exact flaw the comment below guards against).
    const streamingStart = SERVER_SRC.indexOf('isStreamingFor: (anchor)');
    const turnActiveStart = SERVER_SRC.indexOf('isTurnActiveFor: (anchor)');
    assert.ok(streamingStart >= 0 && turnActiveStart > streamingStart, 'both probes present and ordered');
    const streamingProbe = SERVER_SRC.slice(streamingStart, turnActiveStart);
    const turnActiveProbe = SERVER_SRC.slice(turnActiveStart, SERVER_SRC.indexOf('getPtyKindFor:', turnActiveStart));
    for (const [label, probeSrc] of [['isStreamingFor', streamingProbe], ['isTurnActiveFor', turnActiveProbe]]) {
      assert.ok(/_anchorCwd\(anchor\)/.test(probeSrc), `${label} resolves the anchor cwd via _anchorCwd`);
      assert.ok(/normalizeProducerScope\(\{ project: p, instance: inst, cwd: _anchorCwd\(anchor\) \|\| null \}, _projectName \|\| '', boundCwd\)/.test(probeSrc),
        `${label} passes the resolved cwd to normalizeProducerScope (foreign keeps instance)`);
      assert.ok(/const boundCwd = process\.env\.CCV_PROJECT_DIR \|\| process\.cwd\(\);/.test(probeSrc), `${label} computes boundCwd`);
    }
    // cwdForAnchor delegates to the same helper (no divergent copy).
    assert.ok(/cwdForAnchor: \(anchor\) => _anchorCwd\(anchor\),/.test(SERVER_SRC), 'cwdForAnchor delegates to _anchorCwd');
  });
});

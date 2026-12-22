// Exercise the real completion -> server -> resident query path without a viewer,
// a log feed, a Claude process, or upstream requests.
import { after, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, unwatchFile, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as settle } from 'node:timers/promises';
import { isCompactContinuation } from '@ccv/core/context-compaction';

const config = mkdtempSync(join(tmpdir(), 'ccv-window-'));
process.env.CLAUDE_CONFIG_DIR = config;
after(() => rmSync(config, { recursive: true, force: true }));

it('a live main completion triggers only the owning SDK session, without a connected client', async t => {
  Object.assign(process.env, {
    CCV_LOG_DIR: 'tmp', CCV_PROXY_MODE: '1', CCV_WORKSPACE_MODE: '1', CCV_SDK_MODE: '1', NODE_ENV: 'test',
  });
  delete process.env.CCV_IM_PLATFORM;
  const interceptor = await import('../server/interceptor.js');
  const server = await import('../server/server.js');
  const sdk = await import('../server/lib/sdk-manager.js');
  const writer = interceptor._v2Writer;
  unwatchFile(interceptor.PROFILE_PATH);
  unwatchFile(interceptor.RETRY_CONFIG_PATH);
  t.after(async () => {
    sdk.stopSession();
    server.resetScopeRuntime();
    await writer.flush();
  });
  const sid = '166bf73d-9ce3-4528-a66b-d978598e30ff';
  const project = 'compact-integration';
  const cwd = '/tmp/' + project;
  const pushed = [];
  let release;
  let interrupts = 0;
  const interrupted = new Promise(resolve => { release = resolve; });
  sdk.__setQueryForTests(({ prompt }) => ({
    async *[Symbol.asyncIterator]() {
      yield { type: 'system', subtype: 'init', session_id: sid };
      for await (const msg of prompt) {
        const text = msg.message.content[0].text;
        pushed.push(text);
        if (text === 'work') await interrupted;
        if (text.startsWith('/compact')) yield { type: 'system', subtype: 'compact_boundary', session_id: sid };
        yield { type: 'result', subtype: 'success', session_id: sid };
      }
    },
    async interrupt() { interrupts++; release(); },
    close() { release(); },
  }));
  sdk.initSdkSession(cwd, project, {});
  server.setSdkStartAutoCompaction(sdk.startAutoCompaction);
  server.setSdkGetTurnGate(sdk.getTurnGate);
  const { instanceKey } = sdk.listSdkSessions()[0];
  const work = sdk.sendUserMessage('work');
  await settle();
  assert.deepEqual(pushed, ['work']);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  function record(requestId, text, count) {
    const entry = {
      timestamp: new Date().toISOString(), method: 'POST', url: 'https://example.org/v1/messages',
      requestId, mainAgent: true, isStream: true, _ccvInstance: instanceKey,
      _resumeProjectCwd: cwd, _resumeProject: project,
      body: {
        model: 'test', metadata: { user_id: JSON.stringify({ session_id: sid, device_id: 'd', account_uuid: 'a' }) },
        system: [{ type: 'text', text: 'You are Claude Code' }], tools: [{ name: 'Bash' }],
        messages: [{ role: 'user', content: [{ type: 'text', text }] }],
      },
    };
    const handle = writer.ingestRequest(entry);
    assert.equal(handle?.sid, sid);
    entry.response = { status: 200, body: { usage: { input_tokens: count, output_tokens: 1 }, stop_reason: 'tool_use' } };
    writer.ingestCompletion(handle, entry);
  }
  record('manual', 'Your task is to create a detailed summary of the conversation so far.', 950000);
  record('low', 'work', 899998);
  await settle();
  assert.equal(interrupts, 0);
  record('high', 'work', 899999);
  assert.equal(interrupts, 0);
  await settle();
  assert.equal(interrupts, 1);
  await work;
  assert.match(pushed[1], /^\/compact /);
  t.mock.timers.tick(500);
  await settle();
  assert.equal(isCompactContinuation(pushed[2]), true);
  record('still-high', 'more', 920000);
  await settle();
  assert.equal(pushed.length, 3);
});

it('uses the calibrated live window even when the startup model had a different suffix', async t => {
  const { readModelContextSize } = await import('../server/lib/context-watcher.js');
  const { createAutoCompaction } = await import('../server/lib/auto-compaction.js');
  const { createCompactInjectGuard } = await import('../server/lib/compact-inject-guard.js');
  writeFileSync(join(config, 'context-window.json'), JSON.stringify({ model: { id: 'claude-sonnet-4-6[1m]' } }));
  assert.equal(readModelContextSize().contextSize, 1000000);
  let calls = 0;
  const c = createAutoCompaction({
    readPrefs: () => ({}), guard: createCompactInjectGuard(), isCurrent: () => true,
    start: () => { calls++; return { ok: true }; },
  });
  t.after(() => c.stop());
  c.observe({ project: 'project', cwd: '/tmp/project', instanceKey: 'ccv-ab', sessionId: 'sid',
    model: 'claude-sonnet-4-6', usage: { input_tokens: 180000 } });
  await settle();
  assert.equal(calls, 1);
});

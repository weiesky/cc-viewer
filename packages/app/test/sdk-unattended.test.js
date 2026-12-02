/**
 * sdk-unattended.test.js — resultText 透传测试（文件名为历史遗留：原 runImSdkMode /
 * IM SDK worker 已删除，unattended 审批逻辑不复存在）。
 *
 * 覆盖 result 消息把权威 resultText 透传给 onTurnEnd（IM worker 无 transcript 的出站兜底）。
 *
 * 约定同 sdk-manager-auto-approve.test.js：node:test + assert/strict；私有 mkdtemp 作
 * CCV_LOG_DIR/CLAUDE_CONFIG_DIR（import 前设好）；__setQueryForTests 注入假 query；每个用例后
 * stopSession 硬清理。
 */

import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let tmpDir;
let sdk;
let realQuery;

before(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'ccv-sdkunattended-'));
  process.env.CCV_LOG_DIR = tmpDir;
  process.env.CLAUDE_CONFIG_DIR = tmpDir;
  sdk = await import('../server/lib/sdk-manager.js');
  try {
    const real = await import('@anthropic-ai/claude-agent-sdk');
    realQuery = real.query;
  } catch { realQuery = undefined; }
});

after(() => {
  if (sdk) {
    sdk.__setQueryForTests(realQuery);
    sdk.stopSession();
  }
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

afterEach(() => {
  if (sdk) sdk.stopSession();
});

function sysInit(sessionId = 'sess-u') {
  return { type: 'system', subtype: 'init', session_id: sessionId, model: 'm', tools: [] };
}

async function waitMicro(cond, max = 200) {
  for (let i = 0; i < max; i++) {
    if (cond()) return true;
    await Promise.resolve();
  }
  return false;
}

describe('sdk _onTurnEnd — resultText passthrough', () => {
  it('result 消息的 result 文本经 onTurnEnd 透出（IM 出站兜底）', async () => {
    const turnEnds = [];
    sdk.__setQueryForTests(function fakeQuery({ prompt }) {
      let closed = false;
      return {
        async *[Symbol.asyncIterator]() {
          yield sysInit();
          await Promise.resolve();
          for await (const msg of prompt) {
            void msg;
            if (closed) return;
            yield { type: 'result', subtype: 'success', result: 'FINAL ANSWER', session_id: 'sess-u' };
            return;
          }
        },
        interrupt() { return Promise.resolve(); },
        close() { closed = true; },
      };
    });
    sdk.initSdkSession(join(tmpDir, 'ws2'), 'proj', {
      broadcastWs: () => {},
      permissionMode: 'bypassPermissions',
      onTurnEnd: (p) => turnEnds.push(p),
    });
    const sendP = sdk.sendUserMessage('go', { cwd: join(tmpDir, 'ws2') });
    sendP.catch(() => {});
    const ok = await waitMicro(() => turnEnds.length > 0);
    assert.ok(ok, 'onTurnEnd should fire after the result message');
    assert.equal(turnEnds[0].resultText, 'FINAL ANSWER', 'resultText must carry the SDK result text');
  });

  it('错误/无 result 的回合 resultText 为 null（调用方据此清空，不重发上一轮旧文本）', async () => {
    const turnEnds = [];
    sdk.__setQueryForTests(function fakeQuery({ prompt }) {
      let closed = false;
      return {
        async *[Symbol.asyncIterator]() {
          yield sysInit();
          await Promise.resolve();
          for await (const msg of prompt) {
            void msg;
            if (closed) return;
            yield { type: 'result', subtype: 'error_during_execution', is_error: true, session_id: 'sess-u' };
            return;
          }
        },
        interrupt() { return Promise.resolve(); },
        close() { closed = true; },
      };
    });
    sdk.initSdkSession(join(tmpDir, 'ws3'), 'proj', {
      broadcastWs: () => {},
      permissionMode: 'bypassPermissions',
      onTurnEnd: (p) => turnEnds.push(p),
    });
    const sendP = sdk.sendUserMessage('go', { cwd: join(tmpDir, 'ws3') });
    sendP.catch(() => {});
    const ok = await waitMicro(() => turnEnds.length > 0);
    assert.ok(ok, 'onTurnEnd should fire even for an error result');
    assert.equal(turnEnds[0].resultText, null, 'error result must carry resultText=null so the caller clears the fallback');
  });
});

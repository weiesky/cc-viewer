/**
 * Source-contract tests for the 对话记录 (ImConversationModal) manual-inject composer.
 * This repo has no JSX transform in node --test, so we assert on the component source text —
 * the same convention as im-quit-button.test.js (which these assertions also protect).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'components', 'settings', 'ImConversationModal.jsx'), 'utf-8');
const CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'components', 'settings', 'ImConversationModal.module.css'), 'utf-8');

describe('ImConversationModal composer (manual inject)', () => {
  it('imports Input from antd and keeps the Popconfirm + imTr import lines intact (im-quit-button contract)', () => {
    const line2 = SRC.split('\n')[1];
    assert.ok(/Popconfirm/.test(line2), 'antd import line must still contain Popconfirm');
    assert.ok(/Input/.test(line2), 'antd import must include Input for the composer');
    assert.ok(SRC.includes("import { imTr } from '../../utils/imTr';"), 'the imTr import line is byte-identical');
  });

  it('renders a composer with Input.TextArea + a Send button inside the Drawer after the scroll body', () => {
    assert.ok(SRC.includes('className={styles.composer}'), 'composer container rendered');
    assert.ok(SRC.includes('<Input.TextArea'), 'TextArea present');
    assert.ok(SRC.includes('styles.composerInput'), 'TextArea styled');
    assert.ok(/imProc \? \([\s\S]*composer/.test(SRC), 'composer gated on imProc (local client only, like the stop button)');
    assert.ok(SRC.indexOf('styles.composer') > SRC.indexOf('styles.scrollBody'), 'composer is after the scroll body');
  });

  it('sendInject POSTs /api/im/:platform/inject with { text } and maps error codes via injectErrorKey', () => {
    assert.ok(SRC.includes('/inject'), 'posts to the inject endpoint');
    assert.ok(/body: JSON\.stringify\(\{ text \}\)/.test(SRC), 'posts { text }');
    // The code→key mapping lives in the behavior-tested injectErrorKey helper (im-conversation-lastreply.test.js).
    assert.ok(/import \{[^}]*injectErrorKey[^}]*\} from '\.\.\/\.\.\/utils\/imLastReply';/.test(SRC), 'imports injectErrorKey');
    assert.ok(SRC.includes('injectErrorKey(body?.error'), 'maps the server error code via injectErrorKey');
    assert.ok(SRC.includes('ui.imRecord.injectSent'), 'success toast key');
    assert.ok(SRC.includes("reportSwallowed('fetch.im-inject'"), 'fetch errors reported via reportSwallowed');
  });

  it('clears the draft and bumps reloadKey on success (optimistic refresh)', () => {
    const sendIdx = SRC.indexOf('const sendInject');
    const body = SRC.slice(sendIdx, sendIdx + 2400);
    assert.ok(body.includes('setDraft('), 'clears draft');
    assert.ok(body.includes('setReloadKey((k) => k + 1)'), 'bumps reloadKey for refresh');
  });

  it('Enter sends, Shift+Enter newline, IME composition guarded', () => {
    assert.ok(/e\.key === 'Enter' && !e\.shiftKey && !e\.isComposing && e\.keyCode !== 229/.test(SRC), 'Enter/IME guard present');
  });

  it('disabled states: offline input, send disabled unless canInject', () => {
    assert.ok(SRC.includes('disabled={!online || injecting}'), 'input disabled when offline or in flight');
    assert.ok(SRC.includes('disabled={!canInject}'), 'send disabled unless canInject');
    assert.ok(SRC.includes('const online = imConn?.connected === true'), 'online derived from the connection status');
  });

  it('Drawer body becomes a flex column; scrollBody uses flex:1 + min-height:0 (no height:100%)', () => {
    assert.ok(SRC.includes("display: 'flex'"), 'Drawer body display flex');
    assert.ok(SRC.includes("flexDirection: 'column'"), 'Drawer body flex column');
    // Strip comments before scanning declarations so the comment text can't trip the assertions.
    const cssNoComments = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    const scrollDecl = (cssNoComments.match(/\.scrollBody\s*\{([^}]*)\}/) || [])[1] || '';
    assert.ok(/flex:\s*1 1 auto/.test(scrollDecl), 'scrollBody flex:1');
    assert.ok(/min-height:\s*0/.test(scrollDecl), 'scrollBody min-height:0');
    assert.ok(!/height:\s*100%/.test(scrollDecl), 'scrollBody no longer height:100% (would overflow with the composer)');
    assert.ok(CSS.includes('.composer'), 'composer CSS exists');
    assert.ok(!cssNoComments.includes('!important'), 'no !important anywhere (CLAUDE.md)');
  });

  it('placeholder states the reply is really sent (safety) and offline text exists', () => {
    assert.ok(SRC.includes('ui.imRecord.injectPlaceholder'), 'placeholder key used');
    assert.ok(SRC.includes('ui.imRecord.injectOffline'), 'offline placeholder fallback');
  });

  it('renders the final assistant reply (session.response.body.content) for the last session via lastReplyBlocks', () => {
    assert.ok(/import \{[^}]*lastReplyBlocks[^}]*\} from '\.\.\/\.\.\/utils\/imLastReply';/.test(SRC), 'imports lastReplyBlocks');
    assert.ok(/si === sessions\.length - 1/.test(SRC), 'gated on the last session');
    assert.ok(SRC.includes('lastReplyBlocks(session)'), 'calls lastReplyBlocks(session)');
    // The reply block must not be skipped when the last session has zero messages:
    // the messages loop is guarded (not an early `return` ahead of the reply block).
    assert.ok(!/if \(messages\.length === 0\) return;/.test(SRC), 'no early return that would skip the reply block');
  });

  it('applies a batch merge guard so in-flight placeholders cannot collapse the transcript', () => {
    assert.ok(/import \{[^}]*isMergeBlockedForImHistory[^}]*\} from '\.\.\/\.\.\/utils\/imLastReply';/.test(SRC), 'imports isMergeBlockedForImHistory from imLastReply');
    assert.ok(SRC.includes('isMergeBlockedForImHistory(entry)'), 'buildSessionsFromEntries guards via isMergeBlockedForImHistory');
  });

  it('renders role:system notes and makes thinking read-only (no interactive enable-summaries button)', () => {
    assert.ok(/msg\.role === 'system'/.test(SRC), 'has a role:system branch');
    assert.ok(SRC.includes('role="system"'), 'renders a ChatMessage role="system"');
    // Both assistant ChatMessage sites (messages loop + last-reply) must pass the
    // read-only thinking props — assert each appears at least twice.
    const sts = (SRC.match(/showThinkingSummaries/g) || []).length;
    const et = (SRC.match(/expandThinking/g) || []).length;
    assert.ok(sts >= 2, `showThinkingSummaries on both assistant bubbles (found ${sts})`);
    assert.ok(et >= 2, `expandThinking on both assistant bubbles (found ${et})`);
  });
});

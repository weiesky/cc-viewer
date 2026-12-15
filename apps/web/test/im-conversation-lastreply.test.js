/**
 * Behavior tests for the IM conversation-record modal's final-reply selection
 * (apps/web/src/utils/imLastReply.js → lastReplyBlocks).
 *
 * The IM modal renders only session.messages; the assistant's TERMINAL reply
 * (stop_reason 'end_turn') lives solely on session.response.body.content (the
 * v2 conversation store never records it). These tests pin which response
 * blocks must be appended (text + non-empty thinking, tool_use hidden, always
 * rendered — no dedup against messages) — no JSX transform needed (pure fn).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lastReplyBlocks, injectErrorKey } from '../src/utils/imLastReply.js';

const REPLY_TEXT = '你好！👋\n\n我是这台服务器上的 ccv 项目助手，可以帮你：…';

// The core bug shape (real 2026-12-15 18:50 IM session): messages carry only
// the intermediate think+tool step; the terminal reply is only in the response.
function bugShapeSession() {
  return {
    entryTimestamp: '2026-12-15T10:50:17.560Z',
    messages: [
      { role: 'user', content: [{ type: 'text', text: '⟦im:dingtalk:054207⟧hi' }] },
      { role: 'assistant', content: [
        { type: 'thinking', thinking: 'The user just says "hi". …', signature: 'sig' },
        { type: 'tool_use', id: 'toolu_read_1', name: 'read', input: { path: '/x' } },
      ] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_read_1', content: 'ok' }] },
    ],
    response: { body: { content: [
      { type: 'thinking', thinking: '', signature: 'sig2' }, // empty — must be dropped
      { type: 'text', text: REPLY_TEXT },
    ], stop_reason: 'end_turn' } },
  };
}

describe('imLastReply.lastReplyBlocks', () => {
  it('returns the terminal reply text when it is only in the response (core bug shape)', () => {
    const blocks = lastReplyBlocks(bugShapeSession());
    assert.equal(blocks.length, 1, 'only the text block (empty thinking dropped)');
    assert.equal(blocks[0].type, 'text');
    assert.equal(blocks[0].text, REPLY_TEXT);
  });

  it('drops an empty thinking block instead of rendering the interactive "enable summaries" button', () => {
    const session = bugShapeSession();
    const blocks = lastReplyBlocks(session);
    assert.ok(!blocks.some((b) => b.type === 'thinking'), 'no thinking block survives');
  });

  it('keeps a non-empty thinking block alongside the text', () => {
    const session = bugShapeSession();
    session.response.body.content[0].thinking = 'real reasoning';
    const blocks = lastReplyBlocks(session);
    assert.deepEqual(blocks.map((b) => b.type), ['thinking', 'text']);
  });

  it('always renders even when the same text appears in messages (no dedup — the reply is never already visible)', () => {
    // Two consecutive turns produce the identical pure-text reply ("好的"). The old
    // lrDuplicatesLastAssistant-based version would hide the newest reply here (its
    // only rendering); with no dedup it must always be appended.
    const session = {
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'u1' }] },
        { role: 'assistant', content: [{ type: 'text', text: '好的' }] },
        { role: 'user', content: [{ type: 'text', text: 'u2' }] },
      ],
      response: { body: { content: [{ type: 'text', text: '好的' }] } },
    };
    const blocks = lastReplyBlocks(session);
    assert.deepEqual(blocks.map((b) => b.type), ['text'], 'repeated pure-text reply still renders');
    assert.equal(blocks[0].text, '好的');
  });

  it('returns [] when the response has only tool_use / empty thinking / blank text', () => {
    assert.deepEqual(lastReplyBlocks({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      response: { body: { content: [{ type: 'tool_use', id: 't1', name: 'read', input: {} }] } },
    }), []);
    assert.deepEqual(lastReplyBlocks({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      response: { body: { content: [{ type: 'thinking', thinking: '   ' }] } },
    }), []);
    assert.deepEqual(lastReplyBlocks({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      response: { body: { content: [{ type: 'text', text: '  \n ' }] } },
    }), []);
  });

  it('returns [] (never throws) on null body / missing response / non-array content', () => {
    assert.deepEqual(lastReplyBlocks({ messages: [], response: { body: null } }), []);
    assert.deepEqual(lastReplyBlocks({ messages: [] }), []);
    assert.deepEqual(lastReplyBlocks(null), []);
    assert.deepEqual(lastReplyBlocks({ response: { body: { content: 'not-an-array' } } }), []);
    // messages is NOT required: with no dedup, a present reply renders regardless.
    assert.deepEqual(lastReplyBlocks({ response: { body: { content: [{ type: 'text', text: 'x' }] } } }),
      [{ type: 'text', text: 'x' }]);
  });

  it('does not swallow a reply that starts with a tag (no isSystemText filter on the LR side)', () => {
    const session = {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      response: { body: { content: [{ type: 'text', text: '<div class="x">hello</div>' }] } },
    };
    const blocks = lastReplyBlocks(session);
    assert.equal(blocks.length, 1, 'tag-leading reply must still render (LR path skips isSystemText)');
    assert.equal(blocks[0].text, '<div class="x">hello</div>');
  });

  it('returns the reply even when the last session has ZERO messages (the early-return refactor target)', () => {
    const blocks = lastReplyBlocks({
      messages: [],
      response: { body: { content: [{ type: 'text', text: REPLY_TEXT }] } },
    });
    assert.deepEqual(blocks.map((b) => b.type), ['text']);
  });

  it('still renders when text matches the last echoed message but the tool_use ids differ (fresh turn)', () => {
    // No dedup at all now — this simply confirms a fresh turn's reply is appended
    // regardless of any text/id overlap with an older echoed message.
    const session = {
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'hi' }] },
        { role: 'assistant', content: [
          { type: 'text', text: 'Done.' },
          { type: 'tool_use', id: 'toolu_old', name: 'read', input: {} },
        ] },
        { role: 'user', content: [{ type: 'text', text: 'again' }] },
      ],
      response: { body: { content: [
        { type: 'text', text: 'Done.' },
        { type: 'tool_use', id: 'toolu_new', name: 'read', input: {} },
      ] } },
    };
    const blocks = lastReplyBlocks(session);
    assert.ok(blocks.some((b) => b.type === 'text' && b.text === 'Done.'), 'fresh turn must render');
  });
});

describe('injectErrorKey (composer error-code → i18n mapping)', () => {
  it('maps no_target → injectNoTarget', () => {
    assert.equal(injectErrorKey('no_target'), 'ui.imRecord.injectNoTarget');
  });
  it('maps offline codes → injectOffline', () => {
    for (const c of ['not_running', 'worker_not_ready', 'worker_unreachable', 'worker_timeout']) {
      assert.equal(injectErrorKey(c), 'ui.imRecord.injectOffline', c);
    }
  });
  it('maps everything else (incl. empty/unknown/queue_full/rejected) → injectFailed', () => {
    for (const c of ['', 'queue_full', 'rejected', 'error', 'worker_bad_response', 'bad_override', undefined]) {
      assert.equal(injectErrorKey(c), 'ui.imRecord.injectFailed', String(c));
    }
  });
});

/**
 * Behavior test for the IM conversation-record modal's batch merge guard (fix ①).
 *
 * The modal feeds `reconstructEntries` output into `mergeMainAgentSessions` from
 * `buildSessionsFromEntries` (ImConversationModal.jsx). The batch reconstructor
 * leaves a trailing v2 in-flight PLACEHOLDER as a bare delta slice (it does not
 * expand body.messages), so it must be paired with the same guard AppBase applies:
 * `isMergeBlockedEntry(entry, { batch: true })`. Without it, the placeholder's slice
 * replaces session.messages and its `response:null` wipes session.response — the
 * whole transcript collapses on every mid-turn im_log_update reload.
 *
 * These tests pin the guard semantics directly (the JSX builder can't be imported
 * under node --test). They mirror ImConversationModal's data path.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mergeMainAgentSessions } from '../src/utils/sessionMerge.js';
import { isMergeBlockedForImHistory } from '../src/utils/imLastReply.js';

const REPLY = '你好！👋\n\n我是这台服务器上的 ccv 项目助手…';

// A completed session: user prompt + assistant think/tool step + tool_result,
// with the terminal reply living only on the last entry's response.body.content.
function completedEntry() {
  return {
    mainAgent: true,
    _deltaFormat: 1,
    _isCheckpoint: true,
    body: {
      messages: [
        { role: 'user', content: [{ type: 'text', text: '⟦im:dingtalk:054207⟧hi' }] },
        { role: 'assistant', content: [
          { type: 'thinking', thinking: '…', signature: 's' },
          { type: 'tool_use', id: 'toolu_1', name: 'read', input: {} },
        ] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] },
      ],
      metadata: { user_id: '{"device_id":"ccv-im-dingtalk"}' },
    },
    response: { body: { content: [{ type: 'text', text: REPLY }], stop_reason: 'end_turn' } },
  };
}

// The trailing v2 placeholder for the NEXT in-flight request: a bare append slice
// (the prior assistant reply echoed + the new user prompt), response:null.
function inFlightPlaceholder() {
  return {
    mainAgent: true,
    _deltaFormat: 1,
    _isCheckpoint: false,
    inProgress: true,
    response: null,
    body: {
      messages: [
        { role: 'assistant', content: [{ type: 'text', text: REPLY }] },
        { role: 'user', content: [{ type: 'text', text: '⟦im:dingtalk:054207⟧在吗' }] },
      ],
      metadata: { user_id: '{"device_id":"ccv-im-dingtalk"}' },
    },
  };
}

describe('IM conversation merge guard (fix ①) — isMergeBlockedForImHistory', () => {
  it('WITHOUT any guard, a trailing in-flight delta placeholder collapses messages (the original bug)', () => {
    let sessions = [];
    sessions = mergeMainAgentSessions(sessions, completedEntry());
    const before = sessions[0].messages.length;
    assert.equal(before, 3);
    assert.ok(sessions[0].response?.body?.content, 'response present before placeholder');

    // Feed the placeholder UNGUARDED (the old buildSessionsFromEntries behavior).
    sessions = mergeMainAgentSessions(sessions, inFlightPlaceholder());
    // The slice (2 msgs) is shorter than the accumulated state (3) and replaces it — the
    // transcript collapse (the message-side of the original bug).
    assert.ok(sessions[0].messages.length < before, 'messages collapsed by the unguarded placeholder');
    // The response side is separately fixed (sessionMerge skips a null response from an
    // in-flight entry), so response now survives even unguarded; messages still collapse.
    assert.equal(sessions[0].response?.body?.content?.[0]?.text, REPLY,
      'response survives (separate in-progress-null fix); only messages collapse unguarded');
  });

  it('blocks an in-flight DELTA placeholder (bare slice), so the transcript + reply survive', () => {
    let sessions = [];
    sessions = mergeMainAgentSessions(sessions, completedEntry());
    const placeholder = inFlightPlaceholder(); // inProgress + _isCheckpoint:false + 2-msg slice

    const blocked = isMergeBlockedForImHistory(placeholder);
    assert.equal(blocked, true, 'in-flight delta placeholder (bare slice) must be blocked');

    if (!blocked) sessions = mergeMainAgentSessions(sessions, placeholder);
    assert.equal(sessions[0].messages.length, 3, 'messages unchanged');
    assert.equal(sessions[0].response?.body?.content?.[0]?.text, REPLY, 'reply still present');
  });

  it('admits an in-flight CHECKPOINT placeholder (known-full state) so a new session stays visible mid-turn', () => {
    // The v2 adapter's first-request / snapshot / replace-tail placeholder carries the
    // FULL replayed state in body.messages with _isCheckpoint:true — known-full, not a slice.
    const checkpointPlaceholder = {
      mainAgent: true,
      inProgress: true,
      _isCheckpoint: true,
      response: null,
      body: {
        messages: [{ role: 'user', content: [{ type: 'text', text: '⟦im:dingtalk:054207⟧hi' }] }],
        metadata: { user_id: '{"device_id":"ccv-im-dingtalk"}' },
      },
    };
    assert.equal(isMergeBlockedForImHistory(checkpointPlaceholder), false, 'known-full checkpoint placeholder is admitted');

    // Merging it (into an empty session list) creates a session instead of an Empty record.
    let sessions = [];
    if (!isMergeBlockedForImHistory(checkpointPlaceholder)) {
      sessions = mergeMainAgentSessions(sessions, checkpointPlaceholder);
    }
    assert.equal(sessions.length, 1, 'first turn visible mid-turn (not Empty)');
    assert.equal(sessions[0].messages.length, 1);
  });

  it('an aborted turn (checkpoint placeholder) merges on top of prior state instead of freezing', () => {
    // Prior completed turn, then an aborted next request surfaces as a checkpoint
    // placeholder carrying the FULL prior state (no new content, no done line).
    const prior = completedEntry();
    const abortCheckpoint = {
      mainAgent: true,
      inProgress: true,
      _isCheckpoint: true,
      response: null,
      body: {
        messages: [
          ...prior.body.messages,
          { role: 'user', content: [{ type: 'text', text: '⟦im:dingtalk:054207⟧在吗' }] },
        ],
        metadata: { user_id: '{"device_id":"ccv-im-dingtalk"}' },
      },
    };
    let sessions = [];
    sessions = mergeMainAgentSessions(sessions, prior);
    if (!isMergeBlockedForImHistory(abortCheckpoint)) {
      sessions = mergeMainAgentSessions(sessions, abortCheckpoint);
    }
    assert.equal(sessions[0].messages.length, 4, 'full state (prior + new prompt) visible, not frozen');
    // Response-wipe regression: the in-flight checkpoint placeholder carries response:null,
    // which must NOT overwrite the prior turn's completed response.
    assert.equal(sessions[0].response?.body?.content?.[0]?.text, REPLY,
      'prior reply survives an in-flight checkpoint placeholder (response:null not applied)');
  });

  it('still blocks stale / broken / non-checkpoint placeholders and admits completed entries', () => {
    assert.equal(isMergeBlockedForImHistory({ _staleReorder: true, body: { messages: [] } }), true);
    assert.equal(isMergeBlockedForImHistory({ _reconstructBroken: true, body: { messages: [] } }), true);
    // An in-progress checkpoint placeholder with an EMPTY state is still blocked (nothing to show).
    assert.equal(isMergeBlockedForImHistory({ inProgress: true, _isCheckpoint: true, body: { messages: [] } }), true);
    // A normal completed entry is never blocked.
    assert.equal(isMergeBlockedForImHistory(completedEntry()), false, 'completed entry passes');
  });
});

// Unit tests for buildFullPromptIndex in src/utils/promptNav.js — the data-layer prompt
// index that mirrors ChatView's bubble extraction over the authoritative session messages,
// so user prompts outside the rendered (windowed / folded) item list stay navigable.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildFullPromptIndex } from '../src/utils/promptNav.js';
import { IMAGE_REF_PLACEHOLDER } from '../src/utils/userImageRefs.js';

const user = (text, ts) => ({ role: 'user', content: text, _timestamp: ts });
const userBlocks = (blocks, ts) => ({ role: 'user', content: blocks, _timestamp: ts });
// displayTs = producer request ts (_generatedTs); timestamp = carrier (next request's ts).
const asst = (blocks, ts, generatedTs) => ({ role: 'assistant', content: blocks, _timestamp: ts, _generatedTs: generatedTs });
const system = (text, ts) => ({ role: 'system', content: text, _timestamp: ts });
const session = (...messages) => ({ messages });
const text = (value) => ({ type: 'text', text: value });
const tu = (name, input, id) => ({ type: 'tool_use', name, input, id: id || `tu-${name}` });

// Real UltraPlan shape: the scoped-instruction preamble wraps the user blurb in one block.
const ULTRA_A = '<system-reminder>\n[SCOPED INSTRUCTION] scope rules for this round\n</system-reminder>\nRefactor the login flow to OAuth';
const ULTRA_B = '<system-reminder>\n[SCOPED INSTRUCTION] second scoped round\n</system-reminder>\nMake the dashboard faster';
const WIRE_QUEUED = 'The user sent a new message while you were working:\nsteer now\n\nIMPORTANT: After completing your current task, you MUST address the user\'s message above. Do not ignore it.';

describe('buildFullPromptIndex', () => {
  it('hides compact continuations in user and queued history, including messages outside the render window', () => {
    const marker = '[cc-viewer:compact-continue]';
    const data = session(user('task', 't1'), user(marker + ' resume', 't2'),
      userBlocks([text(marker + ' continue')], 't3'), system(WIRE_QUEUED.replace('steer now', marker + ' next'), 't4'));
    data._ccvQueuedPrompts = [{ content: marker + ' restored', afterIndex: 0, _timestamp: 't5' }];
    assert.deepEqual(buildFullPromptIndex([data]).map(item => item.display), ['task']);
  });


  it('returns [] for missing/empty sessions (and tolerates non-array input)', () => {
    assert.deepEqual(buildFullPromptIndex(), []);
    assert.deepEqual(buildFullPromptIndex(null), []);
    assert.deepEqual(buildFullPromptIndex([]), []);
    assert.deepEqual(buildFullPromptIndex([{}, { messages: null }]), []);
  });

  it('lists every user prompt of a session — including early ones outside any render window', () => {
    const sessions = [session(user('first', 't1'), user('second', 't2'), user('third', 't3'))];
    const out = buildFullPromptIndex(sessions);
    assert.deepEqual(out, [
      { ts: 't1', display: 'first', sessionIdx: 0, newSession: false, kind: 'prompt' },
      { ts: 't2', display: 'second', sessionIdx: 0, newSession: false, kind: 'prompt' },
      { ts: 't3', display: 'third', sessionIdx: 0, newSession: false, kind: 'prompt' },
    ]);
    // The full index is not a rendered-item list: no visibleIdx to scroll by.
    assert.ok(out.every((p) => !('visibleIdx' in p)));
  });

  it('onlyCurrentSession scans the LAST session only (sessionIdx keeps the input-array index)', () => {
    const sessions = [
      session(user('old A', 'a1'), user('old B', 'a2')),
      session(user('current', 'b1')),
    ];
    assert.deepEqual(buildFullPromptIndex(sessions).map((p) => p.display), ['old A', 'old B', 'current']);

    const out = buildFullPromptIndex(sessions, { onlyCurrentSession: true });
    assert.deepEqual(out.map((p) => p.display), ['current']);
    assert.equal(out[0].sessionIdx, 1);
  });

  it('upperBoundTs drops records past the pinned timestamp (bound itself is inclusive)', () => {
    const sessions = [
      session(user('p1', 't1'), user('p2', 't2')),
      session(user('p3', 't3')),
    ];
    const out = buildFullPromptIndex(sessions, { upperBoundTs: 't2' });
    assert.deepEqual(out.map((p) => p.display), ['p1', 'p2']);

    // Queued records honor the same bound.
    const withQueue = [{
      messages: [user('m0', 't1')],
      _ccvQueuedPrompts: [
        { content: 'in bound', afterIndex: 0, _timestamp: 't2' },
        { content: 'past bound', afterIndex: 0, _timestamp: 't3' },
      ],
    }];
    assert.deepEqual(buildFullPromptIndex(withQueue, { upperBoundTs: 't2' }).map((p) => p.display), ['m0', 'in bound']);
  });

  it('marks newSession on the first entry of a later session, never on the first overall', () => {
    const sessions = [
      session(user('p0', 't1')),
      session(), // an empty intermediate session must not create a ghost boundary
      session(user('p1', 't2'), user('p2', 't3')),
    ];
    const out = buildFullPromptIndex(sessions);
    assert.deepEqual(out.map((p) => [p.display, p.sessionIdx, p.newSession]), [
      ['p0', 0, false],
      ['p1', 2, true],
      ['p2', 2, false],
    ]);
  });

  it('dedups by the first 100 chars of the display text, across sessions too', () => {
    const longA = 'x'.repeat(150) + 'A';
    const longB = 'x'.repeat(150) + 'B'; // same 100-char prefix → duplicate
    const sessions = [session(user('dup', 't1'), user('dup', 't2'), user(longA, 't3'), user(longB, 't4'))];
    assert.deepEqual(buildFullPromptIndex(sessions).map((p) => p.display), ['dup', 'x'.repeat(80) + '...']);

    const acrossSessions = [session(user('same text', 't1')), session(user('same text', 't2'))];
    assert.deepEqual(buildFullPromptIndex(acrossSessions).map((p) => p.display), ['same text']);
  });

  it('skips messages without a ts (no anchor) but never crashes on malformed input', () => {
    const sessions = [
      {
        messages: [
          null,
          user('no ts prompt', null),
          { role: 'user', content: 'missing ts entirely' },
          user('kept', 't1'),
          // Assistant card without a ts is skipped too (cardTs falls back to the null carrier).
          { role: 'assistant', content: [tu('AskUserQuestion', { questions: [{ question: 'Q?' }] })] },
        ],
      },
      null,
      { messages: 'not an array' },
      session(user('last', 't2')),
    ];
    const out = buildFullPromptIndex(sessions);
    assert.deepEqual(out.map((p) => p.display), ['kept', 'last']);
    assert.deepEqual(out.map((p) => p.sessionIdx), [0, 3]);
  });

  it('tags ultraplan / plan / ask entries with their kinds and producer timestamps', () => {
    const sessions = [session(
      userBlocks([text(ULTRA_A)], 't1'),
      asst([tu('ExitPlanMode', { plan: '# My Plan Title\nbody' })], 't2', 't1'),
      asst([tu('AskUserQuestion', { questions: [{ question: 'Which approach?' }] })], 't3', 't2'),
      user(ULTRA_B, 't4'),
    )];
    const out = buildFullPromptIndex(sessions);
    assert.deepEqual(out.map((p) => p.kind), ['ultraplan', 'plan', 'ask', 'ultraplan']);
    assert.deepEqual(out.map((p) => p.display), [
      'Refactor the login flow to OAuth',
      'My Plan Title',
      'Which approach?',
      'Make the dashboard faster',
    ]);
    // Cards use the producer ts (_generatedTs), user prompts use their own _timestamp.
    assert.deepEqual(out.map((p) => p.ts), ['t1', 't1', 't2', 't4']);
  });

  it('collects one entry per card block, guarding prototype member names', () => {
    const sessions = [session(
      asst([
        tu('AskUserQuestion', { questions: [{ question: 'Q1' }] }, 'a'),
        { type: 'tool_use', name: 'constructor', input: {} },
        { type: 'text', text: 'plain text' },
        tu('AskUserQuestion', { questions: [{ question: 'Q2' }] }, 'b'),
      ], 't1', 't0'),
    )];
    const out = buildFullPromptIndex(sessions);
    assert.deepEqual(out.map((p) => [p.kind, p.display, p.ts]), [
      ['ask', 'Q1', 't0'],
      ['ask', 'Q2', 't0'],
    ]);
  });

  it('skips retry prompts, plan-prompts and AskUserQuestion replies like ChatView does', () => {
    const sessions = [session(
      user('[cc-viewer:retry] continue the turn', 't1'),
      userBlocks([text('[cc-viewer:retry] continue the turn')], 't2'),
      user('Implement the following plan:\n1. do it', 't3'),
      userBlocks([text('Implement the following plan:\n1. do it')], 't4'),
      userBlocks([text('[SUGGESTION MODE: choose an option]'), { type: 'tool_result', content: 'A' }], 't5'),
      user('kept', 't6'),
    )];
    assert.deepEqual(buildFullPromptIndex(sessions).map((p) => p.display), ['kept']);
  });

  it('emits one entry per prompt inside a single message (commands first, image-only kept as icon sentinel)', () => {
    const sessions = [session(userBlocks([
      text('first text block'),
      text('<command-message>my-cmd</command-message>\n<command-name>/my-cmd</command-name>'),
      text('second text block'),
      text('[Image #1: source: /tmp/x.png]'), // cleaned to the sentinel → kept (renders as icon)
      { type: 'image', source: { type: 'base64' } },
    ], 't1'))];
    const out = buildFullPromptIndex(sessions);
    // ChatView renders slash commands as their own bubbles before the text blocks; unknown
    // commands keep their raw text (no localization whitelist hit).
    assert.deepEqual(out.map((p) => p.display), ['/my-cmd', 'first text block', 'second text block', IMAGE_REF_PLACEHOLDER]);
    assert.ok(out.every((p) => p.ts === 't1' && p.kind === 'prompt'));
  });

  it('interleaves _ccvQueuedPrompts at their afterIndex positions (array content is display-extracted)', () => {
    const sessions = [{
      messages: [user('m0', 't0'), user('m1', 't1')],
      _ccvQueuedPrompts: [
        { content: 'before all', afterIndex: -1, _timestamp: 't-1' },
        { content: [text('array queued body')], afterIndex: 0, _timestamp: 't0b' },
        { content: 'after m1', afterIndex: 1, _timestamp: 't1b' },
        { content: 'never placed', afterIndex: 5, _timestamp: 't9' }, // no matching message index
        { content: 'no ts queued', afterIndex: 1 },                  // no anchor → skipped
      ],
    }];
    const out = buildFullPromptIndex(sessions);
    assert.deepEqual(out.map((p) => p.display), ['before all', 'm0', 'array queued body', 'm1', 'after m1']);
    assert.deepEqual(out.map((p) => p.ts), ['t-1', 't0', 't0b', 't1', 't1b']);
    assert.ok(out.every((p) => p.sessionIdx === 0 && p.kind === 'prompt'));
  });

  it('treats the mid-conversation-system queued envelope as a user prompt', () => {
    const sessions = [session(user('hello', 't1'), system(WIRE_QUEUED, 't2'))];
    const out = buildFullPromptIndex(sessions);
    assert.deepEqual(out.map((p) => [p.display, p.ts, p.kind]), [
      ['hello', 't1', 'prompt'],
      ['steer now', 't2', 'prompt'],
    ]);
  });

  it('keeps queued prompts scoped to their owning session under onlyCurrentSession', () => {
    const sessions = [
      { messages: [user('old', 'a1')], _ccvQueuedPrompts: [{ content: 'old queued', afterIndex: 0, _timestamp: 'a2' }] },
      { messages: [user('current', 'b1')], _ccvQueuedPrompts: [{ content: 'current queued', afterIndex: 0, _timestamp: 'b2' }] },
    ];
    const out = buildFullPromptIndex(sessions, { onlyCurrentSession: true });
    assert.deepEqual(out.map((p) => [p.display, p.sessionIdx]), [['current', 1], ['current queued', 1]]);
  });
});

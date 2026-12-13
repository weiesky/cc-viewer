import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  QUEUE_EDIT_MAX_LEN,
  isAttachmentPath,
  extractEdgePathTokens,
  parseQueuedPromptForEdit,
  buildEditedQueueText,
  resolveCustomTemplateContent,
  summarizeQueuedPromptForDisplay,
} from '../src/utils/queueEditDraft.js';
import { ULTRAPLAN_VARIANTS, buildLocalUltraplan } from '../src/utils/ultraplanTemplates.js';
import { composeOutgoingText } from '../src/utils/slashCommandMenu.js';
import { buildQuotePrefix } from '../src/components/chat/selectionQuote.js';

const IMG = '/tmp/cc-viewer-uploads/pic-123.png';
const IMG2 = '/tmp/cc-viewer-uploads/pic-456.png';
const DOC = '/tmp/cc-viewer-uploads/notes.pdf';
const WORK = '/Users/me/project/file.txt';

// Mirror ChatView.handleInputSend's flattening (quotePath strips inner quotes).
const q = (p) => `"${String(p).replace(/"/g, '')}"`;
const enqueuePaths = (paths) => paths.map(q).join(' ');

describe('isAttachmentPath', () => {
  it('accepts upload-dir, persisted images, and image extensions', () => {
    assert.equal(isAttachmentPath('/tmp/cc-viewer-uploads/a.png'), true);
    assert.equal(isAttachmentPath('/private/tmp/cc-viewer-uploads/a.png'), true);
    assert.equal(isAttachmentPath('C:\\Users\\x\\AppData\\Local\\Temp\\cc-viewer-uploads\\a.png'), true);
    assert.equal(isAttachmentPath('/home/u/.claude/cc-viewer/proj/images/a.png'), true);
    assert.equal(isAttachmentPath('/any/abs/photo.jpeg'), true);
  });
  it('rejects non-absolute and arbitrary non-image paths', () => {
    assert.equal(isAttachmentPath('relative/path.png'), false);
    assert.equal(isAttachmentPath(WORK), false);
    assert.equal(isAttachmentPath(''), false);
    assert.equal(isAttachmentPath(null), false);
  });
});

describe('extractEdgePathTokens', () => {
  it('splits a leading run of quoted absolute paths', () => {
    const { attachments, text } = extractEdgePathTokens(`${q(IMG)} ${q(IMG2)} hello world`, 'leading');
    assert.deepEqual(attachments.map((a) => a.path), [IMG, IMG2]);
    assert.equal(text, 'hello world');
  });
  it('accepts a lone token only when it looks like an attachment', () => {
    const yes = extractEdgePathTokens(`${q(IMG)} describe this`, 'leading');
    assert.deepEqual(yes.attachments.map((a) => a.path), [IMG]);
    assert.equal(yes.text, 'describe this');
    // A lone hand-typed quoted absolute path stays text.
    const no = extractEdgePathTokens(`${q(WORK)} 是什么`, 'leading');
    assert.deepEqual(no.attachments, []);
    assert.equal(no.text, `${q(WORK)} 是什么`);
  });
  it('splits a trailing run (slash command layout)', () => {
    const { attachments, text } = extractEdgePathTokens(`/review ${q(IMG)}`, 'trailing');
    assert.deepEqual(attachments.map((a) => a.path), [IMG]);
    assert.equal(text, '/review');
  });
  it('ignores quoted prose buried mid-text', () => {
    const { attachments, text } = extractEdgePathTokens(`he said "${IMG}" loudly`, 'leading');
    assert.deepEqual(attachments, []);
    assert.equal(text, `he said "${IMG}" loudly`);
  });
});

describe('parseQueuedPromptForEdit — plain mode round-trips', () => {
  it('ordinary text with leading image paths', () => {
    const original = composeOutgoingText('hello', enqueuePaths([IMG, IMG2]));
    const parsed = parseQueuedPromptForEdit(original);
    assert.equal(parsed.mode, 'plain');
    assert.equal(parsed.text, 'hello');
    assert.deepEqual(parsed.attachments.map((a) => a.path), [IMG, IMG2]);
    // byte-exact round-trip
    assert.equal(buildEditedQueueText(parsed), original);
  });

  it('slash command keeps the command first and paths after', () => {
    const original = composeOutgoingText('/review code', enqueuePaths([IMG]));
    const parsed = parseQueuedPromptForEdit(original);
    assert.equal(parsed.mode, 'plain');
    assert.equal(parsed.text, '/review code');
    assert.deepEqual(parsed.attachments.map((a) => a.path), [IMG]);
    assert.equal(buildEditedQueueText(parsed), original);
  });

  it('keeps a leading quote block in the text and still restores the images', () => {
    // Use the real enqueue-time quote builder so the test exercises the genuine layout.
    const quoteBlock = buildQuotePrefix([{ text: 'quoted line one' }, { text: 'quoted line two' }]);
    const original = quoteBlock + composeOutgoingText('my question', enqueuePaths([IMG]));
    const parsed = parseQueuedPromptForEdit(original);
    assert.equal(parsed.mode, 'plain');
    assert.deepEqual(parsed.attachments.map((a) => a.path), [IMG]);
    assert.equal(parsed.text, quoteBlock + 'my question', 'quote block stays in the textarea');
    // byte-exact round-trip: the quote stays ahead of the attachment tokens on save.
    assert.equal(buildEditedQueueText(parsed), original);
  });

  it('re-emits the quote block BEFORE the attachment tokens on save (no hoisting)', () => {
    const quoteBlock = buildQuotePrefix([{ text: 'sel' }]);
    const original = quoteBlock + composeOutgoingText('hello', enqueuePaths([IMG]));
    const parsed = parseQueuedPromptForEdit(original);
    // The quote is re-derived live from the edited text, so a body-only edit keeps the layout.
    const edited = { ...parsed, text: quoteBlock + 'hello again' };
    assert.equal(buildEditedQueueText(edited), quoteBlock + `${q(IMG)} hello again`);
  });

  it('editing the quote line does NOT duplicate or resurrect the stale snapshot', () => {
    const quoteBlock = buildQuotePrefix([{ text: 'line one' }]);
    const original = quoteBlock + composeOutgoingText('hello', enqueuePaths([IMG]));
    const parsed = parseQueuedPromptForEdit(original);
    // User edits the quote text: the edited block is used, the original is not re-prepended.
    const editedQuote = buildQuotePrefix([{ text: 'edited one' }]);
    const afterEdit = buildEditedQueueText({ ...parsed, text: editedQuote + 'hello' });
    assert.equal(afterEdit, editedQuote + `${q(IMG)} hello`);
    assert.ok(!afterEdit.includes('line one'), 'stale quote not resurrected');
    // User deletes the quote block entirely: it must NOT come back on save.
    const afterDelete = buildEditedQueueText({ ...parsed, text: 'hello' });
    assert.equal(afterDelete, `${q(IMG)} hello`);
  });

  it('quote-only and quote+chip-only drafts do not duplicate the quote', () => {
    const quoteOnly = buildQuotePrefix([{ text: 'quoted reply' }]);
    const p1 = parseQueuedPromptForEdit(quoteOnly);
    assert.equal(buildEditedQueueText(p1), quoteOnly, 'quote-only round-trips without duplication');
    const quoteChip = buildQuotePrefix([{ text: 'look' }]) + enqueuePaths([IMG]);
    const p2 = parseQueuedPromptForEdit(quoteChip);
    assert.equal(buildEditedQueueText(p2), quoteChip, 'quote+chip round-trips without duplication');
    // Deleting the only chip from a quote+chip draft leaves just the quote (no duplication).
    assert.equal(buildEditedQueueText({ ...p2, attachments: [] }), buildQuotePrefix([{ text: 'look' }]));
  });

  it('a user-typed leading "> " line is NOT treated as a quote block (newline preserved)', () => {
    const original = '> see this error\nwhy does this happen?';
    const parsed = parseQueuedPromptForEdit(original);
    assert.equal(parsed.mode, 'plain');
    assert.equal(parsed.text, original, 'the newline after the quote line is preserved');
    assert.equal(buildEditedQueueText(parsed), original);
  });

  it('non-image attachments (multi-token run) restore; a lone non-image stays text', () => {
    const original = composeOutgoingText('docs', enqueuePaths([IMG, DOC]));
    const parsed = parseQueuedPromptForEdit(original);
    assert.deepEqual(parsed.attachments.map((a) => a.path), [IMG, DOC]);
    assert.equal(buildEditedQueueText(parsed), original);
  });

  it('never throws on garbage input', () => {
    for (const bad of [null, undefined, 42, {}, '', '"unclosed', '\x1b[201~']) {
      const parsed = parseQueuedPromptForEdit(bad);
      assert.equal(parsed.mode, 'plain');
      assert.equal(typeof parsed.text, 'string');
    }
  });
});

describe('parseQueuedPromptForEdit — ultraplan mode', () => {
  it('detects a built-in variant and splits files + prompt', () => {
    const userInput = `${enqueuePaths([IMG])} do the thing`;
    const original = buildLocalUltraplan(userInput, 'codeExpert');
    const parsed = parseQueuedPromptForEdit(original);
    assert.equal(parsed.mode, 'ultraplan');
    assert.equal(parsed.variant, 'codeExpert');
    assert.equal(parsed.prompt, 'do the thing');
    assert.deepEqual(parsed.files.map((f) => f.path), [IMG]);
    assert.equal(parsed.files[0].name, 'pic-123.png');
    assert.equal(buildEditedQueueText(parsed), original);
  });

  it('detects a custom expert and preserves the template snapshot on save', () => {
    const expert = { id: 'cue-1', title: 'My Expert', content: 'You are a meticulous reviewer.' };
    const userInput = 'check this';
    const original = buildLocalUltraplan(userInput, 'custom', undefined, expert.content);
    const parsed = parseQueuedPromptForEdit(original, { customExperts: [expert] });
    assert.equal(parsed.mode, 'ultraplan');
    assert.equal(parsed.variant, 'custom:cue-1');
    assert.equal(parsed.prompt, 'check this');
    assert.equal(parsed.templateContent, expert.content);
    // Save must reproduce the ORIGINAL wrapper even if the expert has since been deleted
    // (buildEditedQueueText uses the preserved snapshot, not a live preference lookup).
    assert.equal(buildEditedQueueText(parsed), original);
  });

  it('custom save returns empty when the snapshot is empty (caller blocks save)', () => {
    const out = buildEditedQueueText({ mode: 'ultraplan', variant: 'custom:gone', prompt: 'x', files: [], templateContent: '' });
    assert.equal(out, '');
  });

  it('none-variant text is indistinguishable → plain, byte-lossless', () => {
    const original = buildLocalUltraplan('just do it', 'none'); // returns verbatim
    const parsed = parseQueuedPromptForEdit(original);
    assert.equal(parsed.mode, 'plain');
    assert.equal(parsed.text, 'just do it');
    assert.equal(buildEditedQueueText(parsed), original);
  });

  it('a hand-written / unrecognized wrapper falls back to plain losslessly', () => {
    const hand = `<system-reminder>\n[SCOPED INSTRUCTION] custom hand-written\n</system-reminder>\n\nbody here`;
    const parsed = parseQueuedPromptForEdit(hand, { customExperts: [] });
    assert.equal(parsed.mode, 'plain');
    assert.equal(parsed.text, hand);
  });

  it('switching variant on save re-wraps with the new template', () => {
    const original = buildLocalUltraplan('the task', 'codeExpert');
    const parsed = parseQueuedPromptForEdit(original);
    const edited = { ...parsed, variant: 'researchExpert' };
    const out = buildEditedQueueText(edited);
    assert.ok(out.startsWith(ULTRAPLAN_VARIANTS.researchExpert), 're-wrapped with researchExpert');
    assert.ok(out.endsWith('the task'), 'prompt preserved');
  });
});

describe('buildEditedQueueText — caps + flatten', () => {
  it('plain flatten uses composeOutgoingText ordering', () => {
    const out = buildEditedQueueText({ mode: 'plain', text: 'note', attachments: [{ path: IMG }] });
    assert.equal(out, `${q(IMG)} note`);
    const slash = buildEditedQueueText({ mode: 'plain', text: '/go', attachments: [{ path: IMG }] });
    assert.equal(slash, `/go ${q(IMG)}`);
  });
  it('returns empty string for empty drafts', () => {
    assert.equal(buildEditedQueueText({ mode: 'plain', text: '', attachments: [] }), '');
    assert.equal(buildEditedQueueText({ mode: 'ultraplan', variant: 'none', prompt: '', files: [] }), '');
    assert.equal(buildEditedQueueText(null), '');
  });
  it('exposes the length cap constant', () => {
    assert.equal(QUEUE_EDIT_MAX_LEN, 20000);
  });
});

describe('resolveCustomTemplateContent', () => {
  const A = { id: 'a', title: 'A', content: 'AAA body' };
  const B = { id: 'b', title: 'B', content: 'BBB body' };
  const experts = [A, B];

  it('unchanged tab + untouched expert → the parse-time snapshot (byte-preserved)', () => {
    assert.equal(resolveCustomTemplateContent('custom:a', {
      parsedVariant: 'custom:a', parsedTemplateContent: 'AAA body', customExperts: experts,
    }), 'AAA body');
  });

  it('unchanged tab + expert edited in-modal → the LIVE content wins over the snapshot', () => {
    const edited = [{ id: 'a', title: 'A', content: 'AAA new' }, B];
    assert.equal(resolveCustomTemplateContent('custom:a', {
      parsedVariant: 'custom:a', parsedTemplateContent: 'AAA body', customExperts: edited,
    }), 'AAA new');
  });

  it('unchanged tab + expert deleted → the snapshot (so the queued prompt is unchanged)', () => {
    assert.equal(resolveCustomTemplateContent('custom:a', {
      parsedVariant: 'custom:a', parsedTemplateContent: 'AAA body', customExperts: [B],
    }), 'AAA body');
  });

  it('customA → customB switch → B live content, never A snapshot', () => {
    assert.equal(resolveCustomTemplateContent('custom:b', {
      parsedVariant: 'custom:a', parsedTemplateContent: 'AAA body', customExperts: experts,
    }), 'BBB body');
  });

  it('builtin → custom switch → that expert live content (no dead-end)', () => {
    assert.equal(resolveCustomTemplateContent('custom:b', {
      parsedVariant: 'codeExpert', parsedTemplateContent: undefined, customExperts: experts,
    }), 'BBB body');
  });

  it('switch to a non-existent custom expert → undefined (caller blocks save)', () => {
    assert.equal(resolveCustomTemplateContent('custom:gone', {
      parsedVariant: 'custom:a', parsedTemplateContent: 'AAA body', customExperts: experts,
    }), undefined);
  });

  it('non-custom variants → undefined', () => {
    for (const v of ['codeExpert', 'researchExpert', 'none', undefined]) {
      assert.equal(resolveCustomTemplateContent(v, { customExperts: experts }), undefined);
    }
  });
});

describe('summarizeQueuedPromptForDisplay — plain prompts', () => {
  it('strips a leading attachment run and classifies image vs file', () => {
    const raw = composeOutgoingText('hello', enqueuePaths([IMG, DOC]));
    const s = summarizeQueuedPromptForDisplay(raw);
    assert.equal(s.isUltraplan, false);
    assert.equal(s.body, 'hello');
    assert.deepEqual(s.attachments, [
      { path: IMG, name: 'pic-123.png', isImage: true },
      { path: DOC, name: 'notes.pdf', isImage: false },
    ]);
  });

  it('strips a trailing run after a slash command', () => {
    const raw = composeOutgoingText('/review code', enqueuePaths([IMG]));
    const s = summarizeQueuedPromptForDisplay(raw);
    assert.equal(s.isUltraplan, false);
    assert.equal(s.body, '/review code');
    assert.deepEqual(s.attachments.map((a) => a.path), [IMG]);
    assert.equal(s.attachments[0].isImage, true);
  });

  it('keeps a leading quote block verbatim while stripping tokens', () => {
    const quoteBlock = buildQuotePrefix([{ text: 'quoted line one' }]);
    const raw = quoteBlock + composeOutgoingText('hello', enqueuePaths([IMG]));
    const s = summarizeQueuedPromptForDisplay(raw);
    assert.equal(s.isUltraplan, false);
    assert.equal(s.body, `${quoteBlock}hello`);
    assert.deepEqual(s.attachments.map((a) => a.path), [IMG]);
  });

  it('returns an empty body when the prompt is attachments only', () => {
    const s = summarizeQueuedPromptForDisplay(enqueuePaths([IMG]));
    assert.equal(s.isUltraplan, false);
    assert.equal(s.body, '');
    assert.deepEqual(s.attachments.map((a) => a.path), [IMG]);
  });

  it('handles Windows drive-letter attachment paths (basename + image split)', () => {
    const winImg = 'C:\\Users\\x\\AppData\\Local\\Temp\\cc-viewer-uploads\\a.png';
    const winDoc = 'C:\\Users\\x\\notes.md';
    const s = summarizeQueuedPromptForDisplay(composeOutgoingText('do it', enqueuePaths([winImg, winDoc])));
    assert.equal(s.isUltraplan, false);
    assert.equal(s.body, 'do it');
    assert.deepEqual(s.attachments, [
      { path: winImg, name: 'a.png', isImage: true },
      { path: winDoc, name: 'notes.md', isImage: false },
    ]);
  });

  it('strips a mixed image + file run through a slash command', () => {
    const s = summarizeQueuedPromptForDisplay(composeOutgoingText('/review', enqueuePaths([IMG, DOC])));
    assert.equal(s.body, '/review');
    assert.deepEqual(s.attachments.map((a) => a.name), ['pic-123.png', 'notes.pdf']);
    assert.deepEqual(s.attachments.map((a) => a.isImage), [true, false]);
  });
});

describe('summarizeQueuedPromptForDisplay — ultraplan prompts', () => {
  it('tags a built-in variant and strips wrapper + file tokens', () => {
    const raw = buildLocalUltraplan(`${enqueuePaths([IMG])} do the thing`, 'codeExpert');
    const s = summarizeQueuedPromptForDisplay(raw);
    assert.equal(s.isUltraplan, true);
    assert.equal(s.body, 'do the thing');
    assert.deepEqual(s.attachments, [{ path: IMG, name: 'pic-123.png', isImage: true }]);
  });

  it('tags a built-in variant without attachments (template never leaks into the body)', () => {
    const raw = buildLocalUltraplan('just the task', 'codeExpert');
    const s = summarizeQueuedPromptForDisplay(raw);
    assert.equal(s.isUltraplan, true);
    assert.equal(s.body, 'just the task');
    assert.deepEqual(s.attachments, []);
  });

  it('tags a custom expert matched through live customExperts', () => {
    const expert = { id: 'cue-1', title: 'My Expert', content: 'You are a meticulous reviewer.' };
    const raw = buildLocalUltraplan('check this', 'custom', undefined, expert.content);
    const s = summarizeQueuedPromptForDisplay(raw, { customExperts: [expert] });
    assert.equal(s.isUltraplan, true);
    assert.equal(s.body, 'check this');
    assert.deepEqual(s.attachments, []);
  });

  it('still tags and cuts the wrapper after the custom expert was deleted', () => {
    const expert = { id: 'cue-1', title: 'My Expert', content: 'You are a meticulous reviewer.' };
    const raw = buildLocalUltraplan('check this', 'custom', undefined, expert.content);
    const s = summarizeQueuedPromptForDisplay(raw, { customExperts: [] });
    assert.equal(s.isUltraplan, true);
    assert.equal(s.body, 'check this');
    assert.deepEqual(s.attachments, []);
  });

  it('tags a hand-written wrapper and cuts at the closing tag', () => {
    const hand = `<system-reminder>\n[SCOPED INSTRUCTION] custom hand-written\n</system-reminder>\n\nbody here`;
    const s = summarizeQueuedPromptForDisplay(hand, { customExperts: [] });
    assert.equal(s.isUltraplan, true);
    assert.equal(s.body, 'body here');
    assert.deepEqual(s.attachments, []);
  });

  it('accepts CRLF line endings around the hand-written closing tag', () => {
    const hand = `<system-reminder>\r\n[SCOPED INSTRUCTION] custom hand-written\r\n</system-reminder>\r\n\r\nbody here`;
    const s = summarizeQueuedPromptForDisplay(hand, { customExperts: [] });
    assert.equal(s.isUltraplan, true);
    assert.equal(s.body, 'body here');
  });

  it('keeps the raw text when the wrapper has no blank line after the closing tag', () => {
    const hand = `<system-reminder>\n[SCOPED INSTRUCTION] custom hand-written\n</system-reminder>\nbody here`;
    const s = summarizeQueuedPromptForDisplay(hand, { customExperts: [] });
    assert.equal(s.isUltraplan, true);
    assert.equal(s.body, hand);
  });

  it('does not tag the none variant (no wrapper → plain)', () => {
    const s = summarizeQueuedPromptForDisplay(buildLocalUltraplan('just do it', 'none'));
    assert.equal(s.isUltraplan, false);
    assert.equal(s.body, 'just do it');
  });

  it('does not tag a marker quoted mid-text', () => {
    const raw = 'please read <system-reminder>\n[SCOPED INSTRUCTION] x\n</system-reminder> carefully';
    const s = summarizeQueuedPromptForDisplay(raw);
    assert.equal(s.isUltraplan, false);
    assert.equal(s.body, raw);
  });
});

describe('summarizeQueuedPromptForDisplay — robustness', () => {
  it('never throws on garbage input and always returns a string body', () => {
    for (const bad of [null, undefined, 42, {}, '', '"unclosed', '\x1b[201~']) {
      const s = summarizeQueuedPromptForDisplay(bad);
      assert.equal(s.isUltraplan, false);
      assert.equal(typeof s.body, 'string');
      assert.ok(Array.isArray(s.attachments));
    }
  });
});

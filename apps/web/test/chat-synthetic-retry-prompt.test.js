/**
 * chat-synthetic-retry-prompt.test.js — the `[cc-viewer:retry] ...` continue instruction
 * is session history the model reads, NOT a user chat bubble: renderSessionMessages must
 * skip it in BOTH the user-text-block branch and the string-content branch, via the
 * shared isCcvControlPrompt util. Transcript/request-panel views keep it (chat-bubble-only
 * hiding).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const jsx = readFileSync(join(root, 'src', 'components', 'chat', 'ChatView.jsx'), 'utf-8');
const markers = readFileSync(join(root, 'src', 'utils', 'ccvMarkers.js'), 'utf-8');
const { isCcvControlPrompt } = await import(join(root, 'src', 'utils', 'ccvMarkers.js'));

describe('synthetic [cc-viewer:retry] prompt hiding', () => {
  it('isCcvControlPrompt matches the sentinel prefix (and trims leading whitespace)', () => {
    assert.equal(isCcvControlPrompt('[cc-viewer:retry] The previous response was interrupted…'), true);
    assert.equal(isCcvControlPrompt('  [cc-viewer:retry] …'), true);
    assert.equal(isCcvControlPrompt('please continue'), false);
    assert.equal(isCcvControlPrompt(null), false);
    assert.equal(isCcvControlPrompt(undefined), false);
  });

  it('also hides the server continuation, without hiding ordinary mentions', async () => {
    const { buildCompactContinuation } = await import('@ccv/core/context-compaction');
    const prompt = buildCompactContinuation();
    assert.match(prompt, /^\[cc-viewer:compact-continue\]/);
    assert.equal(isCcvControlPrompt('  ' + prompt), true);
    assert.equal(isCcvControlPrompt('Explain ' + prompt), false);
  });

  it('the util defines exactly the ccv sentinel the server emits', () => {
    assert.ok(markers.includes("'[cc-viewer:retry]'"), 'sentinel literal present');
  });

  it('ChatView skips the retry prompt in both the text-block and string-content branches', () => {
    const uses = jsx.match(/isCcvControlPrompt\(/g) || [];
    assert.ok(uses.length >= 2, `isCcvControlPrompt applied in both branches (${uses.length} sites)`);
    // Text-block branch skips before rendering the user bubble.
    assert.ok(jsx.includes('if (isCcvControlPrompt(textBlocks[ti].text)) continue;'), 'text-block branch skips');
    // String-content branch gates the bubble render on NOT being a retry prompt.
    assert.ok(jsx.includes('!isCcvControlPrompt(dispText)'), 'string-content branch skips');
  });
});

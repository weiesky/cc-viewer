import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { buildCompactContinuation } from '@ccv/core/context-compaction';
import { classifyUserContent, isMainAgent, extractDisplayText } from '@ccv/core/contentFilter';
import { isCcvControlPrompt } from '../src/utils/ccvMarkers.js';
import { parseImOrigin } from '../src/utils/imOrigin.js';
import { parsePromptSegments } from '../src/utils/promptSegments.js';

// Exercise the modal's actual aggregation helpers without mounting its JSX.
const source = readFileSync(new URL('../src/components/chat/UserPromptsModal.jsx', import.meta.url), 'utf8');
const helpers = source.slice(source.indexOf('function extractUserTexts('), source.indexOf('function PromptTextWithImages('));
const { extractUserPrompts, buildTextModeContent } = runInNewContext(
  helpers + '\n({ extractUserPrompts, buildTextModeContent })',
  { classifyUserContent, isMainAgent, extractDisplayText, parseImOrigin, parsePromptSegments, isCcvControlPrompt },
);
const continuation = buildCompactContinuation();
const block = text => ({ type: 'text', text });
const request = (...contents) => ({
  mainAgent: true,
  body: { messages: contents.map(content => ({ role: 'user', content })) },
});

test('synthetic continuations do not create prompt cards or text exports', () => {
  const prompts = extractUserPrompts([request(continuation, [block(continuation)], '  [cc-viewer:retry] retry')]);
  assert.equal(prompts.length, 0);
  assert.equal(buildTextModeContent(prompts), '');
});

test('mixed prompts keep user text, quotes and system context without modifying the transcript', () => {
  const quote = 'Explain ' + continuation;
  const requests = [request([
    block('<system-reminder>context</system-reminder>'),
    block('First'),
    block('  ' + continuation),
    block('<system-reminder>note</system-reminder>' + continuation),
    block('Second'),
  ], 'First\nSecond', quote)];
  const original = structuredClone(requests);
  const prompts = extractUserPrompts(requests);
  assert.deepEqual(requests, original);
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0].segments[0].type, 'system');
  assert.equal(prompts[0].segments[0].content, 'context');
  assert.doesNotMatch(JSON.stringify(prompts[0]), /compact-continue/);
  assert.equal(buildTextModeContent(prompts), 'First\nSecond\n\n\n' + quote);
});

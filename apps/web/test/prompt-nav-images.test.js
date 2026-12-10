/**
 * prompt-nav-images.test.js — source-contract guards for the User Prompt Nav
 * image-ref rendering: recognized uploaded-image refs are kept as a single-char
 * sentinel by the data layer (promptNav) and swapped for the bare inline SVG
 * icon (no "[图片]" text) by the render layer (ChatView nav list). JSX cannot
 * run under node:test, so this pins the wiring that would silently regress
 * the feature back to hiding image refs.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = (...p) => readFileSync(join(__dirname, '..', 'src', ...p), 'utf-8');

const promptNav = src('utils', 'promptNav.js');
const chatView = src('components', 'chat', 'ChatView.jsx');
const chatViewCss = src('components', 'chat', 'ChatView.module.css');
const refs = src('utils', 'userImageRefs.js');

describe('user prompt nav — image refs kept as icon sentinel (not hidden)', () => {
  it('data layer imports the shared sentinel + replaceUserImageRefs and no longer strips refs to empty', () => {
    assert.ok(promptNav.includes("from './userImageRefs.js'"));
    assert.ok(promptNav.includes('IMAGE_REF_PLACEHOLDER'));
    assert.match(promptNav, /replaceUserImageRefs\(raw, IMAGE_REF_PLACEHOLDER\)/);
    // The old behavior replaced refs with '' — make sure that is gone.
    // (Literal source-text check; the previous regex was over-escaped and
    // could never match real code, giving false confidence.)
    assert.ok(!promptNav.includes("/gi, '')"), 'refs must not be stripped to empty');
    assert.ok(!promptNav.includes("/g, '')"), 'refs must not be stripped to empty');
  });

  it('the sentinel is a shared single-char constant both layers reference', () => {
    assert.match(refs, /export const IMAGE_REF_PLACEHOLDER = '◻︎';/);
    assert.ok(chatView.includes("import { IMAGE_REF_PLACEHOLDER } from '../../utils/userImageRefs';"));
    assert.match(chatView, /text\.includes\(IMAGE_REF_PLACEHOLDER\)/);
    assert.match(chatView, /text\.split\(IMAGE_REF_PLACEHOLDER\)/);
  });

  it('render layer swaps the sentinel for the bare SVG icon (no "[图片]" label)', () => {
    assert.ok(chatView.includes("import { ImagePlaceholderIcon } from '../common/ImagePlaceholder';"));
    assert.match(chatView, /<ImagePlaceholderIcon key=\{`img-\$\{i\}`\} className=\{styles\.userPromptNavImageIcon\} \/>/);
    assert.match(chatView, /<span className=\{styles\.userPromptNavText\}>\{textNodes\}<\/span>/);
    // The nav shows the glyph only — it must NOT render the "[图片]" text label.
    const navSlice = chatView.slice(chatView.indexOf('userPromptNavList'), chatView.indexOf('userPromptNavList') + 4000);
    assert.ok(!navSlice.includes('ui.logPreviewImagePlaceholder'), 'nav icon must not carry the "[图片]" label');
  });

  it('nav icon CSS is self-contained (1em sizing + inherit color) because the component swaps className wholesale', () => {
    // Anchor on ".cls {" (with the brace) so comment references to the class
    // name don't mislead the slice.
    const anchor = '.userPromptNavImageIcon {';
    const at = chatViewCss.indexOf(anchor);
    assert.ok(at > 0, 'nav icon rule exists');
    const rule = chatViewCss.slice(at, chatViewCss.indexOf('}', at) + 1);
    assert.ok(rule.includes('width: 1em') && rule.includes('height: 1em'), 'nav icon carries its own 1em dimensions (className is replaced, not merged)');
    assert.ok(rule.includes('color: inherit'), 'icon follows the skin / hover color');
    assert.ok(!rule.includes('!important'));
  });
});

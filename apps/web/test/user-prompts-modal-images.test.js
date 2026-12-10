/**
 * user-prompts-modal-images.test.js — source-contract guards for the 「用户
 * Prompt」modal image rendering: in 原文模式 and 上下文模式, uploaded-image
 * refs render as click-to-zoom thumbnails (shared ChatImage), while Text模式
 * keeps the plain-text textarea. JSX cannot run under node:test, so this pins
 * the wiring that would silently regress the feature (style follows
 * log-preview-images.test.js / user-markdown.test.js).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = (...p) => readFileSync(join(__dirname, '..', 'src', ...p), 'utf-8');

const modal = src('components', 'chat', 'UserPromptsModal.jsx');
const modalCss = src('components', 'chat', 'UserPromptsModal.module.css');

describe('user-prompts modal — image refs as thumbnails (original + context modes)', () => {
  it('imports the shared ChatImage, ImagePlaceholder, and userImageRefs helpers', () => {
    assert.ok(modal.includes("import ChatImage from '../common/ChatImage';"));
    assert.ok(modal.includes("import ImagePlaceholder from '../common/ImagePlaceholder';"));
    assert.ok(modal.includes("import { segmentUserTextWithImages } from '../../utils/userImageRefs';"));
    assert.ok(modal.includes("from '../../utils/apiUrl'"));
  });

  it('renders refs via ChatImage with an encoded /api/file-raw src and lightbox above the modal', () => {
    assert.match(modal, /<ChatImage[\s\S]{0,400}?\/api\/file-raw\?path=\$\{encodeURIComponent\(seg\.path\)\}/);
    assert.match(modal, /lightboxZIndex=\{1300\}/, 'lightbox zIndex above the antd overlay stack');
    assert.match(modal, /imgClassName=\{styles\.promptImageThumb\}/);
    assert.match(modal, /fallbackText=\{<ImagePlaceholder \/>\}/, 'missing file degrades to the icon placeholder');
  });

  it('both original and context (renderTextPrompt) text blocks route through PromptTextWithImages', () => {
    // original mode: renderOriginalPrompt maps text segments through it
    assert.match(modal, /<PromptTextWithImages key=\{j\} content=\{seg\.content\} \/>/);
    // at least two call sites (renderOriginalPrompt + renderTextPrompt)
    const calls = modal.match(/<PromptTextWithImages/g) || [];
    assert.ok(calls.length >= 2, 'PromptTextWithImages used in both modes');
    // old plain <pre> render for text segments is gone from both renderers
    assert.ok(!/return \(\s*<pre key=\{j\} className=\{styles\.preText\}>\{seg\.content\}<\/pre>\s*\);/.test(modal));
  });

  it('text mode stays a plain textarea (images ignored there)', () => {
    const ta = modal.indexOf('className={styles.promptTextarea}');
    assert.ok(ta > 0, 'textarea still exists');
    // Text-mode value is built by buildTextModeContent from text segments only
    assert.match(modal, /buildTextModeContent\(promptData\)/);
    assert.ok(modal.slice(0, ta).includes('viewMode === \'text\''), 'textarea is the text-mode branch');
  });

  it('thumbnail CSS is scoped under .textPromptCard and has no !important', () => {
    const at = modalCss.indexOf('.textPromptCard .promptImageThumb');
    assert.ok(at > 0, 'scoped thumbnail rule exists');
    const rule = modalCss.slice(at, modalCss.indexOf('}', at) + 1);
    assert.ok(rule.includes('max-height'), 'thumbnail max-height capped below the shared base 300px');
    assert.ok(!rule.includes('!important'));
  });
});

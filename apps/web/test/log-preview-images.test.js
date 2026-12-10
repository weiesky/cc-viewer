/**
 * log-preview-images.test.js — source-contract guards for the log-overview
 * image-ref rendering: the list cell swaps uploaded-image refs for the bare
 * SVG icon glyph (no "[图片]" text), and the hover popover renders the images
 * inline (click → hoisted lightbox). JSX cannot run under node:test, so this
 * pins the wiring that would silently regress the feature (style follows
 * logs-modal.test.js / user-markdown.test.js).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = (...p) => readFileSync(join(__dirname, '..', 'src', ...p), 'utf-8');

const logTable = src('components', 'viewers', 'LogTable.jsx');
const appCss = src('App.module.css');
const imagePlaceholder = src('components', 'common', 'ImagePlaceholder.jsx');

describe('log overview — image refs as bare SVG icon + inline thumbnails', () => {
  it('imports the userImageRefs helpers and apiUrl', () => {
    assert.ok(logTable.includes("from '../../utils/userImageRefs'"));
    assert.ok(logTable.includes('findUserImageRefs'));
    assert.ok(logTable.includes('segmentUserTextWithImages'));
    assert.ok(logTable.includes("from '../../utils/apiUrl'"));
  });

  it('cell renders image refs as the bare icon glyph, ref-free rows stay plain text', () => {
    assert.match(logTable, /const displayContent = renderCellDisplay\(rawDisplay\);/);
    assert.match(logTable, /out\.push\(<ImagePlaceholderIcon key=\{`img-\$\{i\}`\} className=\{styles\.imagePlaceholderIcon\} \/>\)/);
    assert.match(logTable, /<span className=\{styles\.tablePreviewText\}>\{displayContent\}<\/span>/);
    assert.match(logTable, />\{displayContent\}<\/span>/);
    // No "[图片]" text label in the list cell — glyph only.
    assert.ok(!logTable.includes('logPreviewImagePlaceholder'), 'list cell must not render the "[图片]" label');
    // Raw concat gate survives (measuring substituted text would expand the
    // "first | second" concat to image rows).
    assert.match(logTable, /first\.length <= 30 && arr\.length > 1 && typeof arr\[1\] === 'string'/);
  });

  it('the icon glyph is an inline currentColor SVG (follows the skin)', () => {
    assert.ok(imagePlaceholder.includes("import styles from '../../App.module.css';"));
    // Inline SVG (not <img src>) — only inline SVG inherits CSS currentColor,
    // so the icon tracks the skin's text color in both light and dark themes.
    assert.ok(imagePlaceholder.includes('<svg viewBox="0 0 1024 1024"'), 'icon must be inline SVG');
    assert.ok((imagePlaceholder.match(/fill="currentColor"/g) || []).length >= 2, 'both paths use currentColor');
    assert.ok(imagePlaceholder.includes('export function ImagePlaceholderIcon'), 'bare icon glyph is exported');
    const iconAnchor = '.imagePlaceholderIcon {';
    const iconAt = appCss.indexOf(iconAnchor);
    assert.ok(iconAt > 0, 'shared glyph rule exists');
    const iconRule = appCss.slice(iconAt, appCss.indexOf('}', iconAt) + 1);
    assert.ok(iconRule.includes('width: 1em') && iconRule.includes('height: 1em'), 'icon is em-sized to track the font size');
    assert.ok(iconRule.includes('color: inherit'), 'icon follows the surrounding text color');
    assert.ok(!iconRule.includes('!important'));
  });

  it('image load failure degrades to the bare icon glyph (no "[图片]" text)', () => {
    assert.match(logTable, /onError=\{\(\) => setFailed\(true\)\}/);
    assert.match(logTable, /if \(failed\) \{\s*return <ImagePlaceholderIcon className=\{styles\.previewImageFallbackIcon\} \/>;/);
    // The fallback class REPLACES the default className wholesale, so it must
    // carry its own dimensions (a color-only override would render a 200px SVG).
    // Anchor on ".cls {" (with the brace) so the comment reference to the class
    // name doesn't mislead the slice.
    const fbAnchor = '.previewImageFallbackIcon {';
    const fbAt = appCss.indexOf(fbAnchor);
    assert.ok(fbAt > 0, 'fallback icon rule exists');
    const fb = appCss.slice(fbAt, appCss.indexOf('}', fbAt) + 1);
    assert.ok(fb.includes('color: var(--text-tertiary)'), 'fallback icon uses a theme token');
    assert.ok(fb.includes('width: 1em') && fb.includes('height: 1em'), 'fallback icon is sized (className replaced, not merged)');
  });

  it('single-prompt rows with an image ref still open a Popover', () => {
    assert.match(logTable, /arr\.length <= 1 && !hasImageRef/);
    assert.match(logTable, /findUserImageRefs\(first\)\.length > 0/);
  });

  it('popover content is function-form (lazy) and never destroyOnHidden', () => {
    assert.match(logTable, /content=\{\(\) => \(/);
    // Match actual JSX props only — the file carries a comment mentioning the
    // constraint, so a bare includes() would false-positive.
    assert.ok(!/\bdestroyOnHidden\s*[={]/.test(logTable), 'destroyOnHidden prop must not be set');
    assert.ok(!/\bdestroyTooltipOnHide\s*[={]/.test(logTable), 'destroyTooltipOnHide prop must not be set');
  });

  it('image segments render via /api/file-raw with an encoded path', () => {
    assert.match(logTable, /apiUrl\(`\/api\/file-raw\?path=\$\{encodeURIComponent\((?:path|seg\.path)\)\}`\)/);
  });

  it('thumbnails hoist a single ImageLightbox with zIndex 1300 (above the antd overlay stack)', () => {
    assert.ok(logTable.includes("import ImageLightbox from '../common/ImageLightbox';"));
    assert.match(logTable, /<ImageLightbox[\s\S]{0,200}?zIndex=\{1300\}/);
  });

  it('lightbox ESC stops propagation so it does not also close the host antd Modal', () => {
    const lightbox = src('components', 'common', 'ImageLightbox.jsx');
    assert.match(lightbox, /if \(e\.key === 'Escape'\) \{\s*e\.stopPropagation\(\);/);
  });

  it('mobile tap on the trigger must not toggle row selection; desktop keeps the row toggle', () => {
    // Anchor to the trigger span specifically — the same stopPropagation
    // pattern exists on the row Checkbox, so an unanchored match would not
    // catch a deleted trigger handler. The guard must be mobile-only so the
    // desktop row-click toggle still works on the preview cell.
    assert.match(logTable, /className=\{styles\.tablePreviewTextClickable\}[\s\S]{0,400}?onClick=\{mobile \? \(e\) => e\.stopPropagation\(\) : undefined\}/);
  });

  it('thumbnail click stops propagation so zoom does not toggle the row', () => {
    assert.match(logTable, /onClick=\{\(e\) => \{ e\.stopPropagation\(\); onPreview\(path\); \}\}/);
  });

  it('ref-free popover items keep the byte-identical <pre> fast path', () => {
    assert.match(logTable, /if \(!segments\.some\(\(seg\) => seg\.type === 'image'\)\) \{\s*return <pre className=\{styles\.previewText\}>\{text\}<\/pre>;/);
  });

  it('non-string popover items are skipped instead of rendering garbage', () => {
    assert.match(logTable, /typeof text === 'string' \? \(/);
  });

  it('thumbnail CSS is scoped under .previewPopover and has no !important', () => {
    const anchor = '.previewPopover .previewThumb {';
    const at = appCss.indexOf(anchor);
    assert.ok(at > 0, 'scoped thumbnail rule exists');
    const rule = appCss.slice(at, appCss.indexOf('}', at) + 1);
    assert.ok(rule.includes('max-height'));
    assert.ok(!rule.includes('!important'));
  });
});

describe('shared ChatImage extraction', () => {
  const chatImage = src('components', 'common', 'ChatImage.jsx');
  const chatMessage = src('components', 'chat', 'ChatMessage.jsx');

  it('ChatImage lives in components/common and ChatMessage imports it', () => {
    assert.ok(chatMessage.includes("import ChatImage from '../common/ChatImage';"));
    assert.ok(!chatMessage.includes('function ChatImage'), 'local ChatImage definition removed');
    assert.ok(!chatMessage.includes("import ImageLightbox from '../common/ImageLightbox';"), 'stale ImageLightbox import removed');
  });

  it('ChatImage forwards an optional lightbox zIndex to ImageLightbox', () => {
    assert.match(chatImage, /zIndex=\{lightboxZIndex\}/);
    assert.match(chatImage, /imgClassName/);
  });
});

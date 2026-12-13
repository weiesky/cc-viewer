/**
 * queue-bubble-display.test.js — source-contract test for the display-only adornments on
 * the busy-queue bubbles: the [UltraPlan]/[对话] type tag pill, image-attachment
 * thumbnails with a hover popover preview, and paperclip file chips. The projection
 * itself (summarizeQueuedPromptForDisplay) is unit-tested in queue-edit-draft.test.js.
 *
 * Source-string contract style follows queue-bubbles.test.js: render-level tests cannot
 * run under node:test, so we assert the JSX/CSS wiring directly.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const JSX_PATH = join(__dirname, '..', 'src', 'components', 'chat', 'ChatView.jsx');
const CSS_PATH = join(__dirname, '..', 'src', 'components', 'chat', 'ChatView.module.css');
const DRAFT_PATH = join(__dirname, '..', 'src', 'utils', 'queueEditDraft.js');

const jsx = readFileSync(JSX_PATH, 'utf-8');
const css = readFileSync(CSS_PATH, 'utf-8');
const draft = readFileSync(DRAFT_PATH, 'utf-8');

// The render block under test: the bubble stack up to the composer.
const block = jsx.slice(jsx.indexOf('styles.queueBubbleStack'), jsx.indexOf('<ChatInputBar'));

describe('queue bubble display — summary projection wiring', () => {
  it('queueEditDraft exports summarizeQueuedPromptForDisplay', () => {
    assert.ok(draft.includes('export function summarizeQueuedPromptForDisplay'), 'helper is exported');
  });

  it('ChatView imports the helper and calls it per queued item with custom experts', () => {
    assert.ok(
      jsx.includes("summarizeQueuedPromptForDisplay } from '../../utils/queueEditDraft'"),
      'import extended',
    );
    assert.ok(
      block.includes('summarizeQueuedPromptForDisplay(item.text, { customExperts: this.state.customUltraplanExperts })'),
      'per-item projection inside the bubble map',
    );
  });

  it('the raw text tooltip moved off the row onto the cleaned text span', () => {
    assert.ok(!block.includes('title={item.text}'), 'row no longer carries the raw-text tooltip');
    assert.ok(
      block.includes('className={styles.queueBubbleText} title={summary.body || undefined}>{summary.body}</span>'),
      'text span renders the cleaned body with its own tooltip',
    );
  });
});

describe('queue bubble display — type tag pill', () => {
  it('every bubble renders a bracketed tag, UltraPlan vs chat variant', () => {
    assert.ok(block.includes('styles.queueBubbleTypeTagUltraplan'), 'ultraplan tag class used');
    assert.ok(block.includes('styles.queueBubbleTypeTagChat'), 'chat tag class used');
    assert.ok(
      block.includes("[{summary.isUltraplan ? t('ui.ultraplan') : t('ui.chatInput.queueTypeChat')}]"),
      'bracketed label reuses ui.ultraplan and the new ui.chatInput.queueTypeChat',
    );
  });

  it('tag styles: shared pill base + solid primary ultraplan + outlined chat, no !important', () => {
    const base = css.match(/\.queueBubbleTypeTag\s*\{[\s\S]*?\}/);
    assert.ok(base, '.queueBubbleTypeTag rule exists');
    assert.ok(base[0].includes('border-radius: 8px'), 'pill radius matches the restored chip');
    assert.ok(base[0].includes('border: 1px solid transparent'), 'base border keeps both variants the same height');
    assert.ok(base[0].includes('overflow: hidden'), 'tag may clip on crowded narrow rows');
    assert.ok(base[0].includes('text-overflow: ellipsis'), 'tag ellipsizes when squeezed');
    assert.ok(base[0].includes('white-space: nowrap'), 'tag stays single-line');
    const ultra = css.match(/\.queueBubbleTypeTagUltraplan\s*\{[\s\S]*?\}/);
    assert.ok(ultra && ultra[0].includes('var(--color-primary)'), 'ultraplan pill uses the primary palette');
    // --text-white resolves to a dark color in the light theme; the badge it mirrors
    // hard-codes white for the same fixed blue background.
    assert.ok(ultra[0].includes('color: #fff'), 'ultraplan text is hard-coded white (light-theme contrast)');
    assert.ok(!ultra[0].includes('var(--text-white)'), 'never the theme-dependent --text-white');
    const chat = css.match(/\.queueBubbleTypeTagChat\s*\{[\s\S]*?\}/);
    // --border-secondary is nearly invisible on the light-theme composer; the readable
    // outline uses --border-light with --text-tertiary text.
    assert.ok(chat && chat[0].includes('border-color: var(--border-light)'), 'chat pill outline stays visible in light theme');
    assert.ok(chat[0].includes('color: var(--text-tertiary)'), 'chat pill text meets contrast on both themes');
    const section = css.slice(css.indexOf('.queueBubbleTypeTag'));
    assert.ok(!section.includes('!important'), 'no !important in the new CSS');
  });
});

describe('queue bubble display — attachments', () => {
  it('image attachments render QueueBubbleThumb inside the render-capped attachments strip', () => {
    assert.ok(block.includes('styles.queueBubbleAttachments'), 'attachments strip class used');
    assert.ok(block.includes('summary.attachments.slice(0, QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS).map'), 'one node per visible attachment, render-capped');
    assert.ok(block.includes('att.isImage'), 'image vs file classification drives the node type');
    assert.ok(block.includes('<QueueBubbleThumb'), 'image attachments use the thumb component');
  });

  it('the +k overflow chip is a row-level sibling (never clipped) with a names tooltip', () => {
    // The chip must sit AFTER the attachments strip closes — inside the strip it would
    // be clipped by overflow:hidden exactly when it matters (narrow rows).
    assert.ok(
      block.includes('</span>\n                        {/* The +k chip is a row-level sibling'),
      '+k chip is outside the clipped strip',
    );
    assert.ok(
      block.includes('+{summary.attachments.length - QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS}</span>'),
      'overflow count derives from the cap constant, not a hard-coded number',
    );
    assert.ok(jsx.includes('QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS = 6'), 'render cap is 6');
    assert.ok(
      block.includes("title={summary.attachments.slice(QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS).map((a) => a.name).join('\\n')}"),
      'chip tooltip lists the hidden basenames',
    );
    assert.ok(css.includes('.queueBubbleMoreChip'), '+k chip has a style hook');
  });

  it('thumb URLs are view-scoped /api/file-raw URLs', () => {
    assert.ok(block.includes('apiUrl(withViewParams('), 'URL built via apiUrl + withViewParams');
    assert.ok(block.includes('`/api/file-raw?path=${encodeURIComponent(path)}`'), 'file-raw route with encoded path');
    assert.ok(block.includes('this.props.viewProject || this.props.projectName'), 'project scoping');
    assert.ok(block.includes('instance: this.props.viewInstance'), 'instance scoping');
  });

  it('hover (click on touch) popover shows the enlarged preview; thumbs are lazy and memoized', () => {
    assert.ok(jsx.includes('const QueueBubbleThumb = React.memo(function QueueBubbleThumb({ src, name, path })'), 'memoized thumb component');
    assert.ok(jsx.includes("trigger={isMobile && !isPad ? 'click' : 'hover'}"), 'touch devices get the click trigger (repo convention)');
    assert.ok(jsx.includes('styles.queueBubbleThumbPreview'), 'enlarged preview class used');
    assert.ok(jsx.includes('overlayInnerStyle={QUEUE_THUMB_POPOVER_INNER}'), 'popover chrome wired');
    assert.ok(jsx.includes("background: 'var(--bg-elevated)'"), 'popover uses the elevated surface token');
    assert.ok(jsx.includes('loading="lazy" decoding="async"'), 'thumbnail defers fetch/decode (ChatImage parity)');
  });

  it('load failure swaps to the placeholder icon, drops the popover, and resets on src change', () => {
    assert.ok(jsx.includes('styles.queueBubbleThumbFallback'), 'failed-thumb fallback class used');
    assert.ok(jsx.includes('<ImagePlaceholderIcon className={styles.queueBubbleThumbFallbackIcon} />'), 'fallback uses the shared placeholder glyph');
    assert.ok(jsx.includes('<span className={styles.queueBubbleThumbFallback} title={path}>'), 'fallback keeps the full-path tooltip');
    assert.ok(jsx.includes('QUEUE_THUMB_FALLBACK_SRC'), 'enlarged preview has its own data-URI fallback');
    assert.ok(jsx.includes('onError={() => setFailed(true)}'), 'thumb error marks the component failed');
    assert.ok(jsx.includes('if (failed) {'), 'failed state actually gates the fallback render');
    assert.ok(jsx.includes('React.useEffect(() => { setFailed(false); }, [src]);'), 'failed state resets when the image src changes');
    // The thumb deliberately carries no native title (it would race the hover popover),
    // and it preventDefaults mousedown so a tap never steals the composer focus.
    const thumbImg = jsx.match(/<img className=\{styles\.queueBubbleThumb\}[^/]*\/>/);
    assert.ok(thumbImg, 'thumb <img> found');
    assert.ok(!thumbImg[0].includes('title='), 'thumb has no native tooltip');
    assert.ok(thumbImg[0].includes('onMouseDown={(e) => e.preventDefault()}'), 'thumb never steals composer focus');
  });

  it('file attachments render a paperclip chip with the basename and full-path title', () => {
    assert.ok(block.includes('styles.queueBubbleFileChip'), 'file chip class used');
    assert.ok(block.includes('title={att.path}'), 'chip tooltip shows the full path');
    assert.ok(block.includes('className={styles.queueBubbleFileName}>{att.name}</span>'), 'basename rendered');
    const chip = block.slice(block.indexOf('styles.queueBubbleFileChip'), block.indexOf('styles.queueBubbleText'));
    assert.ok(chip.includes('<path d="M21.44 11.05'), 'paperclip svg path inside the chip');
  });

  it('attachment CSS exists: 22px thumbs, ellipsis file names, viewport-capped preview', () => {
    const thumb = css.match(/\.queueBubbleThumb\s*\{[\s\S]*?\}/);
    assert.ok(thumb && thumb[0].includes('width: 22px'), 'thumb is 22px wide');
    assert.ok(css.includes('.queueBubbleThumbFallback'), 'fallback rule exists');
    assert.ok(css.includes('.queueBubbleThumbFallbackIcon'), 'fallback icon rule exists');
    const name = css.match(/\.queueBubbleFileName\s*\{[\s\S]*?\}/);
    assert.ok(name && name[0].includes('text-overflow: ellipsis'), 'file name ellipsizes');
    const preview = css.match(/\.queueBubbleThumbPreview\s*\{[\s\S]*?\}/);
    assert.ok(preview && preview[0].includes('min(400px, 80vw)'), 'preview capped to the viewport');
    assert.ok(preview[0].includes('50dvh'), 'preview height uses the dynamic viewport (mobile keyboard)');
    const strip = css.match(/\.queueBubbleAttachments\s*\{[\s\S]*?\}/);
    assert.ok(strip && strip[0].includes('overflow: hidden'), 'strip clips instead of pushing buttons');
    const mobile = css.match(/@media \(max-width: 768px\) \{\s*\.queueBubbleAttachments\s*\{[^}]*\}\s*\}/);
    assert.ok(mobile && /max-width:\s*76px/.test(mobile[0]), 'mobile strip capped to ~3 thumbs');
  });
});

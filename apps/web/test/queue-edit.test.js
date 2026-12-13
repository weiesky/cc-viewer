/**
 * queue-edit.test.js — source-contract test for the queued-prompt "re-edit" feature
 * (hover pencil button on each busy-queue bubble → QueueEditModal popup → queue-edit WS frame
 * → server in-place update). Render-level tests cannot run under node:test, so we assert the
 * JSX/CSS/module wiring directly, mirroring queue-bubbles.test.js conventions.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const JSX_PATH = join(__dirname, '..', 'src', 'components', 'chat', 'ChatView.jsx');
const CSS_PATH = join(__dirname, '..', 'src', 'components', 'chat', 'ChatView.module.css');
const MODAL_PATH = join(__dirname, '..', 'src', 'components', 'chat', 'QueueEditModal.jsx');
const DRAFT_PATH = join(__dirname, '..', 'src', 'utils', 'queueEditDraft.js');

const jsx = readFileSync(JSX_PATH, 'utf-8');
const css = readFileSync(CSS_PATH, 'utf-8');
const modal = readFileSync(MODAL_PATH, 'utf-8');
const draft = readFileSync(DRAFT_PATH, 'utf-8');

describe('queue re-edit — bubble button', () => {
  it('renders a re-edit pencil button before the remove button', () => {
    const editIdx = jsx.indexOf('styles.queueBubbleEdit');
    const removeIdx = jsx.indexOf('styles.queueBubbleRemove');
    assert.ok(editIdx >= 0, 'queueBubbleEdit button exists');
    assert.ok(removeIdx > editIdx, 'edit button sits before the remove (×) button');
    assert.ok(jsx.includes("t('ui.chatInput.queueEdit')"), 'edit button label is i18n');
  });

  it('is disabled while dispatching and does not steal composer focus', () => {
    const block = jsx.slice(jsx.indexOf('styles.queueBubbleEdit'), jsx.indexOf('styles.queueBubbleSendNow'));
    assert.ok(block.includes("disabled={item.status === 'dispatching'}"), 'disabled mirrors the remove button');
    assert.ok(block.includes('onMouseDown={(e) => e.preventDefault()}'), 'mousedown preventDefault keeps composer focus');
    assert.ok(block.includes('this._openQueueEdit(item)'), 'click opens the editor');
  });

  it('_openQueueEdit guards dispatching items and in-flight send-now placeholders', () => {
    const m = jsx.match(/_openQueueEdit = \(item\) => \{[\s\S]{0,700}?\}\;/);
    assert.ok(m, '_openQueueEdit handler exists');
    assert.ok(m[0].includes("item.status === 'dispatching'"), 'skips dispatching items');
    assert.ok(m[0].includes('optimisticQueueMessages'), 'skips items with a send-now placeholder in flight');
    assert.ok(m[0].includes('parseQueuedPromptForEdit'), 'parses the flattened text into a draft');
  });
});

describe('queue re-edit — WS wiring', () => {
  it('sends a queue-edit frame with id/project/instanceKey', () => {
    const m = jsx.match(/_handleQueueEditSave = \(draft\) => \{[\s\S]{0,1200}?'queue-edit'/);
    assert.ok(m, '_handleQueueEditSave builds a queue-edit frame');
    assert.ok(m[0].includes('buildEditedQueueText'), 're-flattens the draft before sending');
    const frame = jsx.match(/\{[\s]*type: 'queue-edit'[\s\S]*?\}/);
    assert.ok(frame, 'queue-edit frame literal exists');
    assert.ok(frame[0].includes('id'), 'frame carries the item id');
    assert.ok(frame[0].includes('project'), 'frame carries the project scope');
    assert.ok(frame[0].includes('instanceKey'), 'frame carries the instance scope');
  });

  it('enforces empty / length-cap guards before sending', () => {
    const m = jsx.match(/_handleQueueEditSave = \(draft\) => \{[\s\S]{0,1200}?'queue-edit'/);
    assert.ok(m[0].includes("t('ui.chatInput.queueEditEmpty')"), 'empty guard toast');
    assert.ok(m[0].includes('QUEUE_EDIT_MAX_LEN'), 'length cap enforced');
    assert.ok(m[0].includes("t('ui.chatInput.queueEditTooLong'"), 'over-cap guard toast');
  });

  it('handles the directed queue-edit-rejected ack', () => {
    assert.ok(jsx.includes("msg.type === 'queue-edit-rejected'"), 'queue-edit-rejected branch exists');
    assert.ok(jsx.includes("t('ui.chatInput.queueEditFailed')"), 'rejection surfaces a toast');
  });

  it('closes the popup when its item vanishes from queue-state (vanish-guard)', () => {
    // Anchor on the queue-state branch, then the guard that clears the editor when the item id
    // is no longer present in the snapshot.
    const branch = jsx.slice(jsx.indexOf("msg.type === 'queue-state'"), jsx.indexOf("msg.type === 'queue-rejected'"));
    const guard = branch.match(/prev\.queueEditId && !items\.some\(\(it\) => it\.id === prev\.queueEditId\)[\s\S]{0,120}?queueEditId: null, queueEditParsed: null/);
    assert.ok(guard, 'queue-state branch clears the editor when the item disappears');
  });

  it('mounts the QueueEditModal wired to parse + save', () => {
    assert.ok(jsx.includes('<QueueEditModal'), 'modal is mounted');
    const m = jsx.match(/<QueueEditModal[\s\S]{0,700}?\/>/);
    assert.ok(m, 'QueueEditModal element found');
    for (const prop of ['parsed=', 'customExperts=', 'uploadFile=', 'onSave=', 'onClose=']) {
      assert.ok(m[0].includes(prop), `modal receives ${prop}`);
    }
    assert.ok(jsx.includes("from '../../utils/queueEditDraft'"), 'ChatView imports the draft helpers');
  });
});

describe('queue re-edit — CSS (hover reveal)', () => {
  it('pencil is hidden by default and revealed on bubble hover', () => {
    const base = css.match(/\.queueBubbleEdit\s*\{[\s\S]*?\}/);
    assert.ok(base, '.queueBubbleEdit base rule exists');
    assert.ok(base[0].includes('opacity: 0'), 'hidden by default');
    assert.ok(css.includes('.queueBubble:hover .queueBubbleEdit'), 'reveal on parent hover');
    const reveal = css.match(/\.queueBubble:hover \.queueBubbleEdit\s*\{[\s\S]*?\}/);
    assert.ok(reveal && reveal[0].includes('opacity: 1'), 'hover reveals the pencil');
  });

  it('stays visible on touch (hover: none) and keyboard focus', () => {
    const touch = css.match(/@media \(hover: none\)[\s\S]*?\.queueBubbleEdit\s*\{[\s\S]*?\}/);
    assert.ok(touch, 'touch media-query block exists');
    assert.ok(touch[0].includes('opacity: 1'), 'always visible on touch');
    assert.ok(css.includes('.queueBubbleEdit:focus-visible'), 'keyboard focus reveals it');
  });

  it('keeps its layout slot while hidden and uses no !important', () => {
    const block = css.match(/\.queueBubbleEdit\s*\{[\s\S]*?\}/);
    assert.ok(block[0].includes('flex-shrink: 0'), 'fixed-size in-flow slot');
    const section = css.slice(css.indexOf('.queueBubbleEdit'), css.indexOf('@media (hover: none)') + 200);
    assert.ok(!section.includes('!important'), 'no !important in the re-edit block (CLAUDE.md)');
  });
});

describe('queue re-edit — QueueEditModal wiring', () => {
  it('hosts the tabbed UltraplanPanel for ultraplan drafts', () => {
    assert.ok(modal.includes('<UltraplanPanel'), 'ultraplan mode hosts the shared panel');
    for (const prop of ['embedded', 'hideHeader', 'hideSend', 'templates=', 'variant=', 'prompt=', 'files=']) {
      assert.ok(modal.includes(prop), `panel receives ${prop}`);
    }
    // Every callback the panel invokes must be wired (it calls them unguarded).
    for (const cb of ['onVariantChange', 'onPromptChange', 'onSend', 'onUpload', 'onPaste', 'onRemoveFile', 'onPreviewImage', 'onOpenCustomEditor']) {
      assert.ok(modal.includes(cb + '='), `panel callback ${cb} is wired`);
    }
  });

  it('renders a plain textarea + removable attachment chips for plain drafts', () => {
    assert.ok(modal.includes('<textarea'), 'plain mode has a textarea');
    assert.ok(modal.includes('inputStyles.imagePreviewStrip'), 'attachment strip reuses the composer chip classes');
    assert.ok(modal.includes('ConfirmRemoveButton'), 'chips are removable');
    assert.ok(modal.includes('ImageLightbox'), 'image preview lightbox available');
  });

  it('lifts the desktop remove confirmation above the 1100 modal (Popconfirm zIndex)', () => {
    // The modal sits at zIndex 1100; antd Popconfirm defaults to 1060 and would render BEHIND
    // it, silently dead-ending desktop chip removal. The fix threads an explicit zIndex (1200,
    // matching the mobile Modal.confirm) through ConfirmRemoveButton — and the embedded
    // UltraplanPanel's remove buttons — so the confirm bubble stays clickable.
    assert.ok(modal.includes('zIndex={1100}'), 'modal is at zIndex 1100');
    const buttons = modal.match(/<ConfirmRemoveButton[\s\S]*?zIndex=\{1200\}/g) || [];
    assert.ok(buttons.length >= 2, 'plain-mode remove confirmations are lifted above the modal');
    assert.ok(modal.includes('removeConfirmZIndex={1200}'), 'embedded UltraplanPanel removes are lifted too');
    const panel = readFileSync(join(__dirname, '..', 'src', 'components', 'terminal', 'UltraplanPanel.jsx'), 'utf-8');
    assert.ok(panel.includes('zIndex={removeConfirmZIndex}'), 'UltraplanPanel forwards the z-index to its remove buttons');
    const crb = readFileSync(join(__dirname, '..', 'src', 'components', 'common', 'ConfirmRemoveButton.jsx'), 'utf-8');
    assert.ok(/zIndex/.test(crb) && /zIndex={zIndex}|zIndex,\s*$/.test(crb) || crb.includes('zIndex={zIndex}'), 'ConfirmRemoveButton passes zIndex to Popconfirm');
  });

  it('applies the shared blur mask and re-flattens via buildEditedQueueText', () => {
    assert.ok(modal.includes('BLUR_MASK_STYLE'), 'shared blur mask applied');
    assert.ok(modal.includes('buildEditedQueueText'), 'save path re-flattens the draft');
    assert.ok(modal.includes("t('ui.chatInput.queueEditTitle')"), 'modal title is i18n');
    assert.ok(modal.includes("t('ui.chatInput.queueEditPlaceholder')"), 'textarea placeholder is i18n');
    assert.ok(modal.includes("t('ui.save')") && modal.includes("t('ui.cancel')"), 'footer reuses existing save/cancel labels');
  });
});

describe('queue re-edit — draft module contract', () => {
  it('exposes the parser/serializer API and the length cap', () => {
    for (const fn of ['parseQueuedPromptForEdit', 'buildEditedQueueText', 'extractEdgePathTokens', 'isAttachmentPath']) {
      assert.ok(draft.includes(`export function ${fn}`) || draft.includes(`export const ${fn}`), `${fn} is exported`);
    }
    assert.ok(draft.includes('QUEUE_EDIT_MAX_LEN = 20000'), 'length cap constant matches the server persistence limit');
  });

  it('reuses the enqueue-time flatten + ultraplan builders for byte-exact round-trips', () => {
    assert.ok(draft.includes('composeOutgoingText'), 'plain flatten reuses the enqueue helper');
    assert.ok(draft.includes('buildLocalUltraplan'), 'ultraplan save reuses the assembler');
    assert.ok(draft.includes('isUltraplanText'), 'ultraplan detection reuses the core marker');
  });
});

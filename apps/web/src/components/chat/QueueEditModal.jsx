// QueueEditModal.jsx — popup editor for a queued (Enter-while-busy) prompt's "re-edit" button.
//
// Hosted by an antd Modal in two modes, seeded once from parseQueuedPromptForEdit() output:
//   - plain:     a large textarea plus a removable attachment chip strip (add via upload/paste).
//   - ultraplan: the shared tabbed UltraplanPanel (expert tab switcher) embedded in the modal.
// Save re-flattens via buildEditedQueueText() and hands the draft back to ChatView, which sends
// the queue-edit WS frame. The draft is local state — it is initialized on open and never
// re-synced from queue-state, so an unrelated enqueue can't wipe the textarea mid-edit.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Button, message } from 'antd';
import { t } from '../../i18n';
import { apiUrl, withViewParams } from '../../utils/apiUrl';
import { BLUR_MASK_STYLE } from '../../utils/modalMask';
import { reportSwallowed } from '../../utils/errorReport';
import { buildExpertList } from '../../utils/ultraplanExperts';
import { buildEditedQueueText, resolveCustomTemplateContent } from '../../utils/queueEditDraft';
import UltraplanPanel from '../terminal/UltraplanPanel';
import CustomUltraplanEditModal from '../terminal/CustomUltraplanEditModal';
import ImageLightbox from '../common/ImageLightbox';
import ConfirmRemoveButton from '../common/ConfirmRemoveButton';
import inputStyles from './ChatInputBar.module.css';
import styles from './QueueEditModal.module.css';

const IMAGE_EXTS = /\.(png|jpe?g|gif|svg|bmp|webp|avif|ico|apng|jfif)$/i;
const MAX_ATTACHMENTS = 20; // mirrors the composer pendingImages cap

export default function QueueEditModal({
  open,
  parsed,          // parseQueuedPromptForEdit() output; mode is fixed for the life of this open
  customExperts = [],
  expertOrder = [],
  expertHidden = [],
  viewProject,
  viewInstance,
  uploadFile,      // injected uploadFileAndGetPath (returns the tmp path the composer embeds)
  onSave,          // (draft) => void — draft shaped for buildEditedQueueText()
  onClose,
  onUpdatePreferences, // persists a new/edited custom expert from the tab pencil
}) {
  // Remember the last non-null parsed so the content does not flash back to an empty plain
  // editor during antd's close animation (ChatView nulls queueEditParsed immediately on close,
  // which would otherwise re-derive `mode` to 'plain' while the modal is still fading out).
  const lastParsedRef = useRef(null);
  if (parsed) lastParsedRef.current = parsed;
  const effectiveParsed = parsed || lastParsedRef.current;
  const mode = effectiveParsed?.mode === 'ultraplan' ? 'ultraplan' : 'plain';

  // ── draft state (initialized on open, never re-synced from the live queue) ──
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState([]); // [{ path, isDir:false }]
  const [variant, setVariant] = useState('none');
  const [prompt, setPrompt] = useState('');
  const [files, setFiles] = useState([]);             // [{ name, path }]
  const [lightbox, setLightbox] = useState(null);
  const [customEditor, setCustomEditor] = useState({ open: false, item: null });
  const [experts, setExperts] = useState(Array.isArray(customExperts) ? customExperts : []);
  const textareaRef = useRef(null);

  // Seed the draft once per open; reset the nested lightbox/editor when it closes.
  useEffect(() => {
    if (!open) { setLightbox(null); setCustomEditor({ open: false, item: null }); return; }
    setExperts(Array.isArray(customExperts) ? customExperts : []);
    if (parsed?.mode === 'ultraplan') {
      setVariant(typeof parsed.variant === 'string' ? parsed.variant : 'none');
      setPrompt(typeof parsed.prompt === 'string' ? parsed.prompt : '');
      setFiles(Array.isArray(parsed.files) ? parsed.files : []);
      setText('');
      setAttachments([]);
    } else {
      setText(typeof parsed?.text === 'string' ? parsed.text : '');
      setAttachments(Array.isArray(parsed?.attachments) ? parsed.attachments : []);
      setVariant('none');
      setPrompt('');
      setFiles([]);
    }
    // antd Modal moves focus to the dialog container — refocus the textarea explicitly
    // (SystemTextModal precedent).
    if (parsed?.mode !== 'ultraplan') {
      const id = setTimeout(() => { try { textareaRef.current?.focus?.(); } catch (err) { reportSwallowed('queue-edit.focus', err); } }, 0);
      return () => clearTimeout(id);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const templates = useMemo(
    () => [{ key: 'none', kind: 'none' }, ...buildExpertList(experts, expertOrder, expertHidden).filter((d) => !d.hidden)],
    [experts, expertOrder, expertHidden],
  );

  // ── attachment mutations (shared shape for both modes) ──
  const addAttachments = (list) => {
    const items = (Array.isArray(list) ? list : [list]).filter((x) => x && x.path);
    if (!items.length) return;
    if (mode === 'ultraplan') {
      setFiles((prev) => {
        const next = [...prev];
        for (const it of items) {
          if (next.length >= MAX_ATTACHMENTS) break;
          if (next.some((f) => f.path === it.path)) continue;
          next.push({ name: it.name || it.path.split('/').pop() || it.path, path: it.path });
        }
        return next;
      });
    } else {
      setAttachments((prev) => {
        const next = [...prev];
        for (const it of items) {
          if (next.length >= MAX_ATTACHMENTS) break;
          if (next.some((a) => a.path === it.path)) continue;
          next.push({ path: it.path, isDir: false });
        }
        return next;
      });
    }
  };
  const removeAt = (idx) => {
    if (mode === 'ultraplan') setFiles((prev) => prev.filter((_, i) => i !== idx));
    else setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const doUpload = async (file) => {
    if (!file || typeof uploadFile !== 'function') return;
    try {
      const path = await uploadFile(file);
      const name = file.name || `paste-${Date.now()}.png`;
      addAttachments([{ name, path }]);
    } catch (err) {
      reportSwallowed('queue-edit.upload', err);
      message.error(err?.message || t('ui.ultraplan.uploadFailed'));
    }
  };
  const handleUploadPick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = (e) => { const f = e.target.files?.[0]; if (f) doUpload(f); };
    input.click();
  };
  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) doUpload(file);
        return;
      }
    }
  };

  // ── save ──
  // For a custom variant, resolve the template content from the CURRENTLY selected expert (the
  // shared resolver): the byte-preserved snapshot only applies while the tab is unchanged AND
  // the expert is untouched. Switching experts wraps with THAT expert's body; editing the parsed
  // expert wins over the stale snapshot — never silently queue out-of-date/wrong instructions.
  const resolveTemplateContent = (v) =>
    resolveCustomTemplateContent(v, {
      parsedVariant: parsed?.variant,
      parsedTemplateContent: parsed?.templateContent,
      customExperts: experts,
    });
  const draft = mode === 'ultraplan'
    ? { mode: 'ultraplan', variant, prompt, files, templateContent: resolveTemplateContent(variant) }
    : { mode: 'plain', text, attachments };
  const flattened = buildEditedQueueText(draft);
  const originalFlattened = useMemo(() => buildEditedQueueText(parsed && parsed.mode ? { ...parsed } : null), [parsed]);
  const unchanged = flattened === originalFlattened;
  // An UltraPlan draft with no prompt and no files would queue a bare instruction-less wrapper;
  // the composer blocks empty UltraPlan sends, so the editor mirrors that here.
  const emptyUltraplan = mode === 'ultraplan' && !prompt.trim() && files.length === 0;
  const saveDisabled = !flattened || unchanged || emptyUltraplan;

  const handleSave = () => { if (!saveDisabled) onSave?.(draft); };

  // Custom expert pencil / "+ expert": persist through preferences, then re-open the panel tab.
  const handleSaveExpert = (item) => {
    const next = (() => {
      const idx = experts.findIndex((e) => e.id === item.id);
      return idx >= 0 ? experts.map((e) => (e.id === item.id ? item : e)) : [...experts, item];
    })();
    setExperts(next);
    try { onUpdatePreferences?.({ customUltraplanExperts: next }); } catch (err) { reportSwallowed('queue-edit.save-expert', err); }
    setCustomEditor({ open: false, item: null });
  };
  const handleDeleteExpert = (id) => {
    const next = experts.filter((e) => e.id !== id);
    setExperts(next);
    try { onUpdatePreferences?.({ customUltraplanExperts: next }); } catch (err) { reportSwallowed('queue-edit.delete-expert', err); }
    if (variant === 'custom:' + id) setVariant('none');
    setCustomEditor({ open: false, item: null });
  };

  const fileThumb = (path) => apiUrl(withViewParams(`/api/file-raw?path=${encodeURIComponent(path)}`, { project: viewProject, instance: viewInstance }));

  return (
    <Modal
      title={t('ui.chatInput.queueEditTitle')}
      open={open}
      onCancel={onClose}
      footer={null}
      width="min(860px, 94vw)"
      zIndex={1100}
      destroyOnHidden
      // ESC is handled on the body (below) instead of rc-dialog's keyboard prop, whose handler
      // has no IME-composition guard: a CJK user pressing ESC to dismiss the IME candidate window
      // would otherwise close the modal and discard the whole draft.
      keyboard={false}
      // A stray mask click must not throw away a long edited prompt without confirmation.
      maskClosable={false}
      styles={{
        mask: BLUR_MASK_STYLE,
        content: { background: 'var(--bg-elevated)', border: '1px solid var(--border-light)' },
        header: { background: 'var(--bg-elevated)', borderBottom: 'none' },
      }}
    >
      <div
        className={styles.body}
        onKeyDown={(e) => {
          // Mirror the composer's IME guard: ignore ESC while composing (keyCode 229).
          if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229 && !lightbox && !customEditor.open) {
            e.stopPropagation();
            onClose?.();
          }
        }}
      >
        {mode === 'ultraplan' ? (
          <UltraplanPanel
            embedded
            hideHeader
            hideSend
            templates={templates}
            variant={variant}
            prompt={prompt}
            files={files}
            customExperts={experts}
            expertOrder={expertOrder}
            expertHidden={expertHidden}
            placeholder={t('ui.chatInput.queueEditPlaceholder')}
            maxFiles={MAX_ATTACHMENTS}
            onVariantChange={setVariant}
            onPromptChange={setPrompt}
            onSend={handleSave}
            onUpload={handleUploadPick}
            onPaste={handlePaste}
            onRemoveFile={removeAt}
            onPreviewImage={(img) => setLightbox(img)}
            onOpenCustomEditor={(item) => setCustomEditor({ open: true, item })}
            removeConfirmZIndex={1200}
          />
        ) : (
          <>
            {attachments.length > 0 && (
              <div className={inputStyles.imagePreviewStrip}>
                {attachments.map((a, i) => {
                  const fileName = a.path.split('/').pop() || a.path;
                  const isImage = IMAGE_EXTS.test(fileName);
                  const src = fileThumb(a.path);
                  return isImage ? (
                    <div key={a.path} className={inputStyles.imagePreviewItem}>
                      <img
                        src={src}
                        className={inputStyles.imagePreviewThumb}
                        alt={fileName}
                        role="button"
                        tabIndex={0}
                        onClick={() => setLightbox({ src, alt: fileName })}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setLightbox({ src, alt: fileName }); } }}
                      />
                      <ConfirmRemoveButton
                        title={t('ui.chatInput.confirmRemoveImage')}
                        onConfirm={() => removeAt(i)}
                        className={inputStyles.imagePreviewRemove}
                        ariaLabel={t('ui.chatInput.removeImage')}
                        zIndex={1200}
                      >&times;</ConfirmRemoveButton>
                    </div>
                  ) : (
                    <div key={a.path} className={inputStyles.filePreviewChip} title={a.path}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                      </svg>
                      <span className={inputStyles.filePreviewName}>{fileName}</span>
                      <ConfirmRemoveButton
                        title={t('ui.chatInput.confirmRemoveFile')}
                        onConfirm={() => removeAt(i)}
                        className={inputStyles.filePreviewClose}
                        ariaLabel={t('ui.chatInput.removeImage')}
                        zIndex={1200}
                      >&times;</ConfirmRemoveButton>
                    </div>
                  );
                })}
              </div>
            )}
            <textarea
              ref={textareaRef}
              className={styles.textarea}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={handlePaste}
              placeholder={t('ui.chatInput.queueEditPlaceholder')}
              rows={10}
            />
          </>
        )}
      </div>

      <div className={styles.footer}>
        {mode === 'plain' && (
          <Button onClick={handleUploadPick} disabled={attachments.length >= MAX_ATTACHMENTS}>
            {t('ui.ultraplan.upload')}
          </Button>
        )}
        <span className={styles.footerSpacer} />
        <Button onClick={onClose}>{t('ui.cancel')}</Button>
        <Button type="primary" onClick={handleSave} disabled={saveDisabled}>{t('ui.save')}</Button>
      </div>

      <CustomUltraplanEditModal
        open={customEditor.open}
        initial={customEditor.item}
        onSave={handleSaveExpert}
        onDelete={handleDeleteExpert}
        onClose={() => setCustomEditor({ open: false, item: null })}
      />
      {lightbox && <ImageLightbox src={lightbox.src} alt={lightbox.alt} zIndex={1300} onClose={() => setLightbox(null)} />}
    </Modal>
  );
}

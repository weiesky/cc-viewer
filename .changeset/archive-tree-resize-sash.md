---
"cc-viewer": patch
---

feat(web): add a draggable divider between the entry tree and the detail pane in the archive preview. The tree column defaults to a fixed 280px with the rest going to the detail; a dragged width is persisted in localStorage (`cc-viewer-archive-tree-width`) and shared by every archive. Drag-time updates write only the `--archive-tree-w` CSS variable (no 2000-row re-render) and commit on release; the applied width is clamped live (160px floor, at most min(70%, container - 225px)) so narrow hosts shrink the tree before the detail. The ≤640px stacked layout is unchanged and hides the sash. New i18n key `ui.archive.resizeTree` (18 locales); geometry is unit-tested via `clampArchiveTreeWidth` in utils/splitDragCalc.js.

fix(web): keep the chat drag-mask from getting stuck when a file is dropped on a control that swallows the drop to refuse an upload (like the new sash). AppBase's document-level `drop` reset listener now runs in the capture phase so a target's `stopPropagation()` can no longer block it.

// Pure helpers for the PDF inline preview (PdfPreview.jsx). Kept DOM-free so they can be
// unit-tested directly with node:test (see apps/web/test/pdf-preview.test.js).

// Server-side /api/file-raw caps inline reads at 10 MiB (files-content.js); mirror that here
// so the client can short-circuit oversized PDFs before/without relying on the 413 body shape.
export const PDF_MAX_BYTES = 10 * 1024 * 1024;
// Cap effective devicePixelRatio: canvas bitmap memory grows with DPR² (A4 @ DPR2 ≈ 14 MB/page).
export const PDF_MAX_DPR = 2;
// Safari silently fails canvas allocation beyond ~16.7M pixels per canvas; stay under it.
export const PDF_MAX_CANVAS_PIXELS = 16 * 1024 * 1024;
// Hard ceiling on a single canvas dimension (browsers refuse/garbage beyond ~16k).
export const PDF_MAX_CANVAS_DIM = 16384;

export const PDF_ZOOM_MIN = 0.5;
export const PDF_ZOOM_MAX = 4;
export const PDF_ZOOM_STEP = 1.25;

// Compute the canvas backing-store size + render ratio for a CSS-sized page, clamped so the
// bitmap never exceeds the per-canvas pixel / dimension ceilings (quality degrades, never OOM).
export function computeCanvasRender({ cssWidth, cssHeight, devicePixelRatio = 1 }) {
  const w = Math.max(1, cssWidth);
  const h = Math.max(1, cssHeight);
  let ratio = Math.min(Math.max(devicePixelRatio || 1, 1), PDF_MAX_DPR);
  const area = w * h;
  if (area * ratio * ratio > PDF_MAX_CANVAS_PIXELS) ratio = Math.sqrt(PDF_MAX_CANVAS_PIXELS / area);
  const longest = Math.max(w, h);
  if (longest * ratio > PDF_MAX_CANVAS_DIM) ratio = PDF_MAX_CANVAS_DIM / longest;
  return {
    ratio,
    pixelWidth: Math.max(1, Math.floor(w * ratio)),
    pixelHeight: Math.max(1, Math.floor(h * ratio)),
  };
}

// Step zoom multiplicatively, clamped to [PDF_ZOOM_MIN, PDF_ZOOM_MAX], rounded to avoid float drift.
export function stepPdfZoom(zoom, direction) {
  const next = direction > 0 ? zoom * PDF_ZOOM_STEP : zoom / PDF_ZOOM_STEP;
  return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, Math.round(next * 100) / 100));
}

// Map a pdf.js rejection to a localized message key. Without an onPassword callback pdf.js
// rejects with PasswordException; a malformed/non-PDF payload rejects with InvalidPDFException.
export function pdfErrorMessageKey(name) {
  if (name === 'PasswordException') return 'ui.filePreview.pdf.encrypted';
  if (name === 'InvalidPDFException') return 'ui.filePreview.pdf.corrupt';
  return 'ui.filePreview.pdf.error';
}

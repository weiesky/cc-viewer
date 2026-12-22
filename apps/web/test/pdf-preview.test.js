import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PDF_MAX_BYTES,
  PDF_MAX_DPR,
  PDF_MAX_CANVAS_PIXELS,
  PDF_MAX_CANVAS_DIM,
  PDF_ZOOM_MIN,
  PDF_ZOOM_MAX,
  computeCanvasRender,
  stepPdfZoom,
  pdfErrorMessageKey,
} from '../src/utils/pdfPreview.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf-8');
const viewer = read('src/components/viewers/PdfPreview.jsx');
const css = read('src/components/viewers/PdfPreview.module.css');
const wrapper = read('src/components/files/FileContentView.jsx');
const viteConfig = read('vite.config.js');
const i18n = read('src/i18n.js');
const LOCALES = ['zh', 'en', 'zh-TW', 'ko', 'ja', 'de', 'es', 'fr', 'it', 'da', 'pl', 'ru', 'ar', 'no', 'pt-BR', 'th', 'tr', 'uk'];

describe('pdfPreview pure helpers', () => {
  it('clamps devicePixelRatio to PDF_MAX_DPR', () => {
    const r = computeCanvasRender({ cssWidth: 800, cssHeight: 1130, devicePixelRatio: 3 });
    assert.equal(r.ratio, PDF_MAX_DPR);
    assert.equal(r.pixelWidth, Math.floor(800 * PDF_MAX_DPR));
    assert.equal(r.pixelHeight, Math.floor(1130 * PDF_MAX_DPR));
  });

  it('treats a missing/sub-1 dpr as 1', () => {
    const r = computeCanvasRender({ cssWidth: 100, cssHeight: 100, devicePixelRatio: 0 });
    assert.equal(r.ratio, 1);
    assert.equal(r.pixelWidth, 100);
  });

  it('clamps by total canvas pixels so the bitmap never exceeds the Safari ceiling', () => {
    const r = computeCanvasRender({ cssWidth: 8000, cssHeight: 8000, devicePixelRatio: 2 });
    assert.ok(r.pixelWidth * r.pixelHeight <= PDF_MAX_CANVAS_PIXELS,
      `expected <= ${PDF_MAX_CANVAS_PIXELS} px, got ${r.pixelWidth * r.pixelHeight}`);
    assert.ok(r.ratio <= PDF_MAX_DPR);
  });

  it('clamps by the single-dimension ceiling', () => {
    const r = computeCanvasRender({ cssWidth: 100, cssHeight: 60000, devicePixelRatio: 2 });
    assert.ok(Math.max(r.pixelWidth, r.pixelHeight) <= PDF_MAX_CANVAS_DIM);
  });

  it('never produces a zero-size canvas', () => {
    const r = computeCanvasRender({ cssWidth: 0.2, cssHeight: 0.2, devicePixelRatio: 0.5 });
    assert.ok(r.pixelWidth >= 1 && r.pixelHeight >= 1);
  });

  it('steps zoom multiplicatively and clamps to [MIN, MAX]', () => {
    assert.ok(stepPdfZoom(1, 1) > 1);
    assert.ok(stepPdfZoom(1, -1) < 1);
    assert.equal(stepPdfZoom(100, 1), PDF_ZOOM_MAX);
    assert.equal(stepPdfZoom(0.01, -1), PDF_ZOOM_MIN);
  });

  it('maps pdf.js exceptions to localized keys', () => {
    assert.equal(pdfErrorMessageKey('PasswordException'), 'ui.filePreview.pdf.encrypted');
    assert.equal(pdfErrorMessageKey('InvalidPDFException'), 'ui.filePreview.pdf.corrupt');
    assert.equal(pdfErrorMessageKey('WhateverElse'), 'ui.filePreview.pdf.error');
    assert.equal(pdfErrorMessageKey(undefined), 'ui.filePreview.pdf.error');
  });

  it('mirrors the server 10 MiB inline cap', () => {
    assert.equal(PDF_MAX_BYTES, 10 * 1024 * 1024);
  });
});

describe('PdfPreview wiring', () => {
  it('is lazy-loaded and dispatched for pdf before the download-only fallback', () => {
    assert.ok(wrapper.includes("import('../viewers/PdfPreview')"));
    assert.ok(wrapper.includes("handleStaleChunk('PdfPreview'"));
    assert.ok(wrapper.includes('<PdfPreview'));
    const dispatcher = wrapper.slice(wrapper.lastIndexOf('export default function FileContentView'));
    assert.ok(dispatcher.includes("kind === 'pdf'"));
    assert.ok(!dispatcher.includes('useState'), 'dispatcher must stay hook-free');
    assert.ok(
      dispatcher.indexOf("kind === 'pdf'") < dispatcher.indexOf('isDownloadOnlyPreview(kind)'),
      'pdf branch must precede the download-only fallback',
    );
  });

  it('keeps pdfjs out of the entry bundle (no manualChunks entry)', () => {
    assert.ok(!viteConfig.includes('pdfjs'), 'pdfjs must stay in its lazy chunk, not manualChunks');
  });

  it('configures both v6 module workers and a singleton initializer', () => {
    assert.ok(viewer.includes('pdfjs-dist/build/pdf.worker.min.mjs?url'));
    assert.ok(viewer.includes('pdfjs-dist/build/pdf.renderer.min.mjs?url'));
    assert.ok(viewer.includes('GlobalWorkerOptions.workerSrc'));
    assert.ok(viewer.includes('GlobalWorkerOptions.rendererSrc'));
    assert.ok(viewer.includes('let pdfjsPromise'), 'worker config must be a module-level singleton');
  });

  it('loads bytes from /api/file-raw with a download fallback to /api/download-file', () => {
    assert.ok(viewer.includes('`/api/file-raw?path=${encodeURIComponent(filePath)}`'));
    assert.ok(viewer.includes('`/api/download-file?path=${encodeURIComponent(filePath)}`'));
    assert.ok(viewer.includes('apiUrl(withViewParams('));
    assert.ok(viewer.includes('getDocument({'));
    assert.ok(viewer.includes('data: bytes'));
  });

  it('configures pdf.js auxiliary resources (CJK CMaps, standard fonts, wasm decoders)', () => {
    // Without these, non-embedded CJK fonts render blank and CCITT/JBIG2/JPEG2000 scanned pages
    // come out empty. pdf.js joins "<dirUrl><originalFilename>" so these must be verbatim
    // public/ assets (not hashed ?url), served from /assets/pdfjs/.
    assert.ok(viewer.includes("cMapUrl:"));
    assert.ok(viewer.includes("standardFontDataUrl:"));
    assert.ok(viewer.includes("wasmUrl:"));
    assert.ok(viewer.includes("iccUrl:"));
    assert.ok(viewer.includes("new URL('pdfjs/', import.meta.url)"));
  });

  it('governs worker/canvas lifecycle (abort, cancel, cleanup, release)', () => {
    assert.ok(viewer.includes('new AbortController()'));
    assert.ok(viewer.includes('controller.abort()'));
    assert.ok(viewer.includes('controller.signal.aborted'));
    assert.ok(viewer.includes('loadingTask?.destroy()'));
    assert.ok(viewer.includes('renderTask?.cancel()'));
    assert.ok(viewer.includes('page?.cleanup?.()'));
    assert.ok(viewer.includes('canvas.width = 0'));
    assert.ok(viewer.includes('IntersectionObserver'));
    assert.ok(viewer.includes('io.disconnect()'));
    assert.ok(viewer.includes("'RenderingCancelledException'"));
  });

  it('cancels the render task synchronously (pdf.js v6 cancel() returns void)', () => {
    // v6 RenderTask.cancel(): void — chaining .catch()/.then() on it throws a TypeError from the
    // effect cleanup, which (no ErrorBoundary over the file viewer) unmounts the whole React root.
    assert.ok(!viewer.includes('.cancel().catch'), 'must not chain .catch() off renderTask.cancel()');
    assert.ok(!viewer.includes('.cancel().then'), 'must not chain .then() off renderTask.cancel()');
  });

  it('re-checks abort after the ensurePdfjs() await to avoid leaking the worker', () => {
    const idx = viewer.indexOf('await ensurePdfjs()');
    assert.ok(idx !== -1, 'ensurePdfjs await present');
    const after = viewer.slice(idx, idx + 400);
    assert.ok(
      after.indexOf('controller.signal.aborted') < after.indexOf('getDocument'),
      'an abort check must sit between ensurePdfjs() and getDocument()',
    );
  });

  it('measures width on the always-rendered viewer root, not the conditionally-rendered scroller', () => {
    // Regression: gating pageMetrics on containerWidth while observing the scroller (which only
    // mounts once pageMetrics is non-null) deadlocked the first layout — ready with no pages.
    assert.ok(viewer.includes('const viewerRef = useRef(null)'));
    assert.ok(viewer.includes('ref={viewerRef}'), 'viewer root must carry viewerRef');
    // Scope to the measurement effect only: from its comment to the closing of that useEffect.
    const start = viewer.indexOf('container width drives fit-width');
    const measureBlock = viewer.slice(start, start + 900);
    assert.ok(measureBlock.includes('const el = viewerRef.current'), 'ResizeObserver must observe the viewer root');
    // The primary measurement reads the viewer root; the scroller's clientWidth (which excludes
    // the classic vertical scrollbar) is only preferred as a fallback refinement, so the primary
    // effect must not depend on the conditionally-rendered scroller being mounted.
    assert.ok(measureBlock.includes('scrollerRef.current?.clientWidth ?? el.clientWidth'), 'fit-width must prefer the scroller content width once mounted');
  });

  it('renders canvas-only with no DOM injection or scripting surface', () => {
    for (const forbidden of [
      'dangerouslySetInnerHTML',
      'pdf_viewer.mjs',
      'pdf.sandbox.mjs',
      'pdfjs-dist/webpack',
      'TextLayer',
      'AnnotationLayer',
      'XfaLayer',
      'linkService',
      'enableScripting: true',
    ]) {
      assert.ok(!viewer.includes(forbidden), `forbidden in canvas-only viewer: ${forbidden}`);
    }
  });

  it('reports swallowed errors with diagnostic tags', () => {
    for (const tag of ['pdfPreview.fetch', 'pdfPreview.errorBody', 'pdfPreview.readBytes', 'pdfPreview.load', 'pdfPreview.renderPage']) {
      assert.ok(viewer.includes(`'${tag}'`), tag);
    }
  });

  it('CSS follows theme variables, no !important, focus + mobile rules', () => {
    assert.ok(!css.includes('!important'));
    assert.ok(css.includes(':focus-visible'));
    assert.ok(css.includes('@media (max-width: 640px)'));
    assert.ok(css.includes('var(--bg-base-alt)'));
  });

  it('defines every ui.filePreview.pdf.* key used by the component in all 18 locales', () => {
    // Collect keys from t('…') literals AND from setState({ key: '…' }) state keys (tooLarge never
    // appears as a t() literal), AND the keys returned by pdfErrorMessageKey (encrypted/corrupt/error).
    const keys = new Set([...viewer.matchAll(/(?:t\(|key:\s*)'(ui\.filePreview\.pdf\.[^']+)'/g)].map((m) => m[1]));
    for (const name of ['PasswordException', 'InvalidPDFException', 'Other']) keys.add(pdfErrorMessageKey(name));
    assert.ok(keys.size >= 15, `expected >=15 pdf i18n keys, found ${keys.size}: ${[...keys].sort()}`);
    for (const key of keys) {
      const match = i18n.match(new RegExp(`^  "${key.replace(/\./g, '\\.')}": \\{\\n([\\s\\S]*?)^  \\},`, 'm'));
      assert.ok(match, `missing i18n entry: ${key}`);
      for (const locale of LOCALES) {
        const localeMatch = match[1].match(new RegExp(`"${locale.replace('-', '\\-')}": "((?:[^"\\\\]|\\\\.)*)"`));
        assert.ok(localeMatch, `${key} missing locale ${locale}`);
        assert.ok(localeMatch[1].trim().length > 0, `${key} ${locale} must be non-empty`);
      }
    }
  });

  it('keeps interpolation placeholders consistent across all 18 locales', () => {
    const PLACEHOLDER = { 'ui.filePreview.pdf.progress': ['percent'], 'ui.filePreview.pdf.pageInfo': ['current', 'total'], 'ui.filePreview.pdf.pageLabel': ['page'] };
    for (const [key, vars] of Object.entries(PLACEHOLDER)) {
      const match = i18n.match(new RegExp(`^  "${key.replace(/\./g, '\\.')}": \\{\\n([\\s\\S]*?)^  \\},`, 'm'));
      assert.ok(match, `missing i18n entry: ${key}`);
      for (const locale of LOCALES) {
        const localeMatch = match[1].match(new RegExp(`"${locale.replace('-', '\\-')}": "((?:[^"\\\\]|\\\\.)*)"`));
        assert.ok(localeMatch, `${key} missing locale ${locale}`);
        for (const v of vars) assert.ok(localeMatch[1].includes(`{{${v}}}`), `${key} ${locale} lost placeholder {{${v}}}`);
      }
    }
  });
});

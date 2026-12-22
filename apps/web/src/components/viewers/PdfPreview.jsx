import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DownloadOutlined,
  FileOutlined,
  LeftOutlined,
  RightOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
  ColumnWidthOutlined,
} from '@ant-design/icons';
import { t } from '../../i18n';
import { apiUrl, withViewParams } from '../../utils/apiUrl';
import { reportSwallowed } from '../../utils/errorReport';
import Loading from '../common/Loading';
import {
  PDF_MAX_BYTES,
  computeCanvasRender,
  stepPdfZoom,
  pdfErrorMessageKey,
} from '../../utils/pdfPreview';
import styles from './PdfPreview.module.css';

// Inline PDF preview. pdfjs-dist is imported ONLY from this lazily-loaded viewer chunk
// (React.lazy in FileContentView), so the entry bundle pays nothing until a PDF is opened.
import * as pdfjsLib from 'pdfjs-dist';
// Vite emits the v6 module workers as hashed static assets (.mjs); the server's MIME_TYPES
// must serve .mjs as JavaScript or the browser's strict module-worker MIME check rejects them.
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import pdfRendererUrl from 'pdfjs-dist/build/pdf.renderer.min.mjs?url';

// pdf.js auxiliary resources (CMaps for non-embedded CJK fonts, standard-14 font metrics,
// wasm decoders for CCITT/JBIG2/JPEG2000/ICC). pdf.js resolves these by string-concatenating
// "<dirUrl><originalFilename>" (getFactoryUrlProp requires a trailing slash), so they cannot
// use Vite's hashed ?url assets — they are copied verbatim to public/assets/pdfjs/ and served
// from /assets/pdfjs/ (the /assets/ prefix is the auth-exempt static route). Build the base URL
// off import.meta.url so it stays correct under a reverse-proxy sub-path.
const PDFJS_ASSETS_BASE = new URL('pdfjs/', import.meta.url).href;

// One-time, idempotent worker configuration cached at module scope. React StrictMode's double
// effect invocation (and every later mount) awaits the SAME promise instead of re-configuring.
// rendererSrc enables v6 offscreen rendering in a second worker so page rasterization does not
// block the main thread; when OffscreenCanvas is unavailable RendererWorker stays disabled and
// pdf.js falls back to main-thread rendering on its own.
let pdfjsPromise = null;
function ensurePdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.resolve().then(() => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      pdfjsLib.GlobalWorkerOptions.rendererSrc = pdfRendererUrl;
      return pdfjsLib;
    });
  }
  return pdfjsPromise;
}

const PAGE_GAP = 16;          // css px between page slots
const H_PADDING = 32;         // total horizontal padding inside the scroller
const MIN_FIT_WIDTH = 120;    // lower bound for fit-width before the container is measured
const CURRENT_PAGE_PROBE_RATIO = 0.4; // the viewport line at 40% height defines "current page"
const IO_ROOT_MARGIN = '600px 0px'; // render ~1 screen ahead/behind; leaving releases the canvas

export default function PdfPreview({ filePath, displayPath, onClose, project, instance }) {
  const params = { project, instance };
  const rawUrl = apiUrl(withViewParams(`/api/file-raw?path=${encodeURIComponent(filePath)}`, params));
  const downloadUrl = apiUrl(withViewParams(`/api/download-file?path=${encodeURIComponent(filePath)}`, params));
  const downloadName = filePath.split(/[\\/]/).pop() || 'download';

  const [state, setState] = useState({ status: 'loading' }); // {status, message?, key?, retryable?}
  const [progress, setProgress] = useState(null);            // { loaded, total } | null
  const [retry, setRetry] = useState(0);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [dims, setDims] = useState(null);                    // [{ w, h }] at scale 1
  const [zoom, setZoom] = useState(1);                       // 1 = fit width
  const [containerWidth, setContainerWidth] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const viewerRef = useRef(null);
  const scrollerRef = useRef(null);
  const anchorPageRef = useRef(1);

  // ---- load: fetch bytes → getDocument → page dims. fetch and getDocument share ONE effect
  // closure because getDocument({data}) TRANSFERS the ArrayBuffer to the worker (the main-thread
  // buffer is detached), so it can never be reused/retried from state — retry re-fetches.
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let loadingTask = null;
    setState({ status: 'loading' });
    setProgress(null);
    setPdfDoc(null);
    setDims(null);
    setCurrentPage(1);
    anchorPageRef.current = 1;
    (async () => {
      let res;
      try {
        res = await fetch(rawUrl, { signal: controller.signal });
      } catch (err) {
        if (!controller.signal.aborted && active) {
          reportSwallowed('pdfPreview.fetch', err);
          setState({ status: 'error', key: 'ui.filePreview.pdf.error', retryable: true });
        }
        return;
      }
      // A 403/404/413 from /api/file-raw carries a JSON body, not PDF bytes; read the reason
      // before touching the payload so it is never fed to the parser.
      if (!res.ok) {
        // res.json() can resolve to null (e.g. an empty 200-shaped error body); default to {} so
        // the reason lookup below never dereferences null.
        const err = (await res.json().catch((e) => {
          if (e.name !== 'AbortError' && !controller.signal.aborted) reportSwallowed('pdfPreview.errorBody', e);
          return {};
        })) || {};
        if (controller.signal.aborted || !active) return;
        if (res.status === 413) {
          setState({ status: 'error', key: 'ui.filePreview.pdf.tooLarge' });
          return;
        }
        // t() returns the key verbatim when untranslated; fall back to the server message then.
        const reasonKey = `ui.fileLoadError.reason.${err.reason}`;
        const reasonText = err.reason ? t(reasonKey) : '';
        const message = err.reason
          ? (reasonText === reasonKey ? (err.error || t('ui.filePreview.pdf.error')) : reasonText)
          : (err.error || t('ui.filePreview.pdf.error'));
        setState({ status: 'error', message });
        return;
      }
      let bytes;
      try {
        const total = Number(res.headers.get('Content-Length')) || 0;
        bytes = await readBytesWithProgress(res, (loaded) => {
          if (active) setProgress({ loaded, total });
        });
      } catch (err) {
        if (!controller.signal.aborted && active) {
          reportSwallowed('pdfPreview.readBytes', err);
          setState({ status: 'error', key: 'ui.filePreview.pdf.error', retryable: true });
        }
        return;
      }
      if (controller.signal.aborted || !active) return;
      if (bytes.byteLength === 0 || bytes.byteLength > PDF_MAX_BYTES) {
        setState({ status: 'error', key: bytes.byteLength === 0 ? 'ui.filePreview.pdf.corrupt' : 'ui.filePreview.pdf.tooLarge' });
        return;
      }
      try {
        const lib = await ensurePdfjs();
        // Re-check after the (microtask) await: if the viewer was torn down while pdf.js was
        // resolving, do not open a document — its worker would leak (cleanup already ran).
        if (controller.signal.aborted || !active) return;
        loadingTask = lib.getDocument({
          data: bytes,
          cMapUrl: `${PDFJS_ASSETS_BASE}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${PDFJS_ASSETS_BASE}standard_fonts/`,
          wasmUrl: `${PDFJS_ASSETS_BASE}wasm/`,
          iccUrl: `${PDFJS_ASSETS_BASE}iccs/`,
        });
        loadingTask.onProgress = ({ loaded, total: t2 }) => {
          if (active && t2) setProgress({ loaded, total: t2 });
        };
        const doc = await loadingTask.promise;
        if (controller.signal.aborted || !active) return;
        const pageDims = await Promise.all(
          Array.from({ length: doc.numPages }, (_, i) =>
            doc.getPage(i + 1).then((p) => {
              const v = p.getViewport({ scale: 1 });
              // Clamp degenerate page boxes so a corrupt page never yields NaN/Infinity layout.
              return { w: Math.max(1, v.width), h: Math.max(1, v.height) };
            }),
          ),
        );
        if (controller.signal.aborted || !active) return;
        if (pageDims.length === 0) {
          setState({ status: 'error', key: 'ui.filePreview.pdf.corrupt' });
          return;
        }
        setPdfDoc(doc);
        setDims(pageDims);
        setState({ status: 'ready' });
      } catch (err) {
        if (controller.signal.aborted || !active) return;
        reportSwallowed('pdfPreview.load', err);
        // Encrypted/corrupt PDFs fail deterministically — retrying re-fetches the same bytes and
        // re-fails, so only offer retry for transient/unknown errors.
        const key = pdfErrorMessageKey(err?.name);
        setState({ status: 'error', key, retryable: key === 'ui.filePreview.pdf.error' });
      }
    })();
    return () => {
      active = false;
      controller.abort();
      // destroy() terminates the worker and releases the document; it is async — never await in
      // cleanup, and swallow the rejection so it cannot surface as an unhandled promise error.
      loadingTask?.destroy().catch(() => {});
    };
  }, [rawUrl, retry]);

  // ---- container width drives fit-width layout; recompute on resize ----
  // Observe the always-rendered .viewer root (present in loading/ready/error alike), NOT the
  // scroller — the scroller only mounts once pageMetrics is non-null, and pageMetrics needs
  // containerWidth, so observing the scroller would deadlock the first layout at width 0.
  // But the .viewer width includes the scroller's vertical scrollbar, which the .scroller's
  // content box does not — so once the scroller exists, prefer its clientWidth (excludes the
  // classic scrollbar) and re-measure when it mounts (state → 'ready') so fit-width doesn't
  // overflow horizontally on Windows/Linux classic scrollbars.
  useEffect(() => {
    const el = viewerRef.current;
    if (!el) return undefined;
    const measure = () => setContainerWidth(scrollerRef.current?.clientWidth ?? el.clientWidth);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  // Re-measure once the scroller mounts (status → ready): its clientWidth excludes the vertical
  // scrollbar that the .viewer measurement still included.
  useEffect(() => {
    if (state.status !== 'ready') return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    setContainerWidth(scroller.clientWidth);
    const ro = new ResizeObserver(() => setContainerWidth(scroller.clientWidth));
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [state.status]);

  const fitWidth = Math.max(MIN_FIT_WIDTH, containerWidth - H_PADDING);

  // Precompute each page's CSS box + vertical offset; zoom changes reflow cheaply from dims.
  // containerWidth is 0 until the ResizeObserver measures the .viewer root, so gating on it
  // prevents a first paint laid out at the MIN_FIT_WIDTH placeholder width.
  const pageMetrics = useMemo(() => {
    if (!dims || !containerWidth) return null;
    const items = [];
    let top = 0;
    for (let i = 0; i < dims.length; i++) {
      const { w, h } = dims[i];
      const cssW = fitWidth * zoom;
      const cssH = (h / w) * cssW;
      items.push({ pageNumber: i + 1, top, cssW, cssH, cssScale: cssW / w });
      top += cssH + PAGE_GAP;
    }
    return { items, totalHeight: top };
  }, [dims, fitWidth, zoom]);

  // ---- current page from scroll position (rAF-throttled, binary search over offsets) ----
  // scrollRafRef doubles as the latest-metrics inbox: null = idle, otherwise a rAF is pending
  // and .metrics holds the freshest pageMetrics for when it fires (avoids stale-closure reads).
  const scrollRafRef = useRef(null);
  const handleScroll = () => {
    scrollRafRef.current = { id: scrollRafRef.current?.id, metrics: pageMetrics };
    if (scrollRafRef.current.id != null) return; // a frame is already pending with the latest metrics
    const id = requestAnimationFrame(() => {
      const pending = scrollRafRef.current;
      scrollRafRef.current = null;
      const metrics = pending?.metrics;
      const el = scrollerRef.current;
      if (!el || !metrics) return;
      const probe = el.scrollTop + el.clientHeight * CURRENT_PAGE_PROBE_RATIO;
      const items = metrics.items;
      let lo = 0;
      let hi = items.length - 1;
      let page = 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (items[mid].top <= probe) { page = mid + 1; lo = mid + 1; } else { hi = mid - 1; }
      }
      setCurrentPage(page);
      // Keep the zoom anchor tracking the live scroll position, so a container resize
      // re-anchoring to the current page instead of jumping back to the last zoomed page.
      anchorPageRef.current = page;
    });
    scrollRafRef.current = { id, metrics: pageMetrics };
  };
  useEffect(() => () => {
    const pending = scrollRafRef.current;
    if (pending?.id != null) cancelAnimationFrame(pending.id);
  }, []);

  const scrollToPage = (n) => {
    const el = scrollerRef.current;
    if (!el || !pageMetrics) return;
    const item = pageMetrics.items[n - 1];
    if (item) el.scrollTo({ top: item.top, behavior: 'smooth' });
  };

  const applyZoom = (next) => {
    anchorPageRef.current = currentPage;
    setZoom(next);
  };
  // After a zoom change, keep the anchored page in view (scrollTop, not scrollIntoView, so the
  // outer chat container is never scrolled).
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !pageMetrics) return;
    const item = pageMetrics.items[anchorPageRef.current - 1];
    if (item) el.scrollTop = item.top;
  }, [pageMetrics]);

  const percent = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.loaded / progress.total) * 100))
    : null;
  const numPages = dims?.length || 0;
  const statusKey = state.key || null;

  return (
    <div ref={viewerRef} className={styles.viewer}>
      <header className={styles.header}>
        <button type="button" className={styles.backBtn} onClick={onClose} title={t('ui.backToChat')} aria-label={t('ui.backToChat')}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6"/>
          </svg>
        </button>
        <span className={styles.filePath} title={displayPath || filePath} dir="ltr">{displayPath || filePath}</span>
        {state.status === 'ready' && numPages > 0 && (
          <div className={styles.toolbar}>
            <button type="button" className={styles.iconButton} onClick={() => scrollToPage(currentPage - 1)} disabled={currentPage <= 1} title={t('ui.filePreview.pdf.prevPage')} aria-label={t('ui.filePreview.pdf.prevPage')}><LeftOutlined /></button>
            <span className={styles.pageInfo}>{t('ui.filePreview.pdf.pageInfo', { current: currentPage, total: numPages })}</span>
            <button type="button" className={styles.iconButton} onClick={() => scrollToPage(currentPage + 1)} disabled={currentPage >= numPages} title={t('ui.filePreview.pdf.nextPage')} aria-label={t('ui.filePreview.pdf.nextPage')}><RightOutlined /></button>
            <button type="button" className={styles.iconButton} onClick={() => applyZoom(stepPdfZoom(zoom, -1))} title={t('ui.filePreview.pdf.zoomOut')} aria-label={t('ui.filePreview.pdf.zoomOut')}><ZoomOutOutlined /></button>
            <button type="button" className={styles.iconButton} onClick={() => applyZoom(1)} title={t('ui.filePreview.pdf.fitWidth')} aria-label={t('ui.filePreview.pdf.fitWidth')}><ColumnWidthOutlined /></button>
            <button type="button" className={styles.iconButton} onClick={() => applyZoom(stepPdfZoom(zoom, 1))} title={t('ui.filePreview.pdf.zoomIn')} aria-label={t('ui.filePreview.pdf.zoomIn')}><ZoomInOutlined /></button>
          </div>
        )}
        <a className={styles.download} href={downloadUrl} download={downloadName} title={t('ui.filePreview.download')} aria-label={t('ui.filePreview.download')}><DownloadOutlined /></a>
        <button type="button" className={styles.closeBtn} onClick={onClose} title={t('ui.backToChat')} aria-label={t('ui.backToChat')}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </header>

      {state.status === 'loading' && (
        <div className={styles.state} role="status">
          <Loading size="large" />
          <p className={styles.stateText}>{t('ui.filePreview.pdf.loading')}</p>
          {percent != null && <span className={styles.progress}>{t('ui.filePreview.pdf.progress', { percent })}</span>}
        </div>
      )}

      {state.status === 'error' && (
        <div className={styles.state} role="alert">
          <FileOutlined className={styles.fileIcon} aria-hidden="true" />
          <p className={styles.errorText}>{state.message || t(statusKey || 'ui.filePreview.pdf.error')}</p>
          <div className={styles.errorActions}>
            {state.retryable && (
              <button type="button" className={styles.downloadButton} onClick={() => setRetry((r) => r + 1)}>{t('ui.filePreview.pdf.retry')}</button>
            )}
            <a className={styles.downloadButton} href={downloadUrl} download={downloadName}><DownloadOutlined />{t('ui.filePreview.download')}</a>
          </div>
        </div>
      )}

      {state.status === 'ready' && pageMetrics && (
        <div className={styles.scroller} ref={scrollerRef} onScroll={handleScroll}>
          <div className={styles.pages} style={{ minHeight: pageMetrics.totalHeight }}>
            {pageMetrics.items.map((item) => (
              <PdfPageSlot
                key={item.pageNumber}
                pdf={pdfDoc}
                scrollRootRef={scrollerRef}
                label={t('ui.filePreview.pdf.pageLabel', { page: item.pageNumber })}
                {...item}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// One page slot: a sized placeholder that only mounts a canvas while near the viewport, and
// releases the bitmap + pdf.js page resources the moment it scrolls out (memory governance).
function PdfPageSlot({ pdf, pageNumber, cssW, cssH, cssScale, scrollRootRef, label }) {
  const slotRef = useRef(null);
  const canvasRef = useRef(null);
  const [near, setNear] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = slotRef.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries[0].isIntersecting;
        // Reset a failed page when it scrolls out so scrolling back re-attempts the render
        // (otherwise a transient failure pins the page to the error state until full remount).
        if (!visible) setFailed(false);
        setNear(visible);
      },
      { root: scrollRootRef.current, rootMargin: IO_ROOT_MARGIN },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [scrollRootRef]);

  useEffect(() => {
    if (!near) return undefined;
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let cancelled = false;
    let renderTask = null;
    let page = null;
    setFailed(false);
    (async () => {
      try {
        page = await pdf.getPage(pageNumber);
        // If we were cancelled while getPage was in flight, the cleanup already ran with
        // page===null — release this page proxy now so its resources don't linger until destroy().
        if (cancelled) { page?.cleanup?.(); return; }
        const { ratio, pixelWidth, pixelHeight } = computeCanvasRender({
          cssWidth: cssW,
          cssHeight: cssH,
          devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
        });
        const viewport = page.getViewport({ scale: cssScale });
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        renderTask = page.render({
          canvas,
          viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null,
        });
        await renderTask.promise;
        // Success: drop the handle so cleanup never cancels an already-finished task.
        renderTask = null;
      } catch (err) {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          reportSwallowed('pdfPreview.renderPage', err);
          setFailed(true);
        }
      }
    })();
    return () => {
      cancelled = true;
      // cancel() is synchronous and returns void (pdfjs api.d.ts) — never chain it. Do the
      // release synchronously too: an async release could zero the canvas AFTER a fast re-render
      // (zoom) already painted the next frame on the same element.
      try { renderTask?.cancel(); } catch { /* benign */ }
      try { canvas.width = 0; canvas.height = 0; } catch { /* benign */ }
      page?.cleanup?.();
    };
  }, [near, pdf, pageNumber, cssScale, cssW, cssH]);

  return (
    <div ref={slotRef} className={styles.pageSlot} style={{ width: cssW, height: cssH }} role="img" aria-label={label}>
      {near && !failed && <canvas ref={canvasRef} className={styles.pageCanvas} />}
      {failed && <div className={styles.pageError}>{t('ui.filePreview.pdf.pageError')}</div>}
    </div>
  );
}

// Read a fetch Response body to a single Uint8Array while reporting download progress.
// Falls back to res.arrayBuffer() when the streamed reader is unavailable.
async function readBytesWithProgress(res, onProgress) {
  const body = res.body;
  if (!body || typeof body.getReader !== 'function') {
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    onProgress(bytes.byteLength);
    return bytes;
  }
  const reader = body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress(loaded);
  }
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

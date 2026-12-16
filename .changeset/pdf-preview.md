---
"cc-viewer": patch
---

feat(web+server): inline PDF preview in the file viewer — clicking a .pdf now opens a lazily-loaded pdf.js canvas viewer (offscreen renderer worker, viewport-lazy page rendering via IntersectionObserver, zoom/fit-width/page navigation, loading progress) instead of a download placeholder; CJK CMaps, standard-14 fonts and wasm image decoders (CCITT/JBIG2/JPEG2000/ICC) are bundled so CJK text and scanned documents render. Encrypted/corrupt/oversized PDFs fall back to a clear message plus download. Server serves .mjs/.wasm/.bcmap/.pfb assets with correct MIME types so the pdf.js module worker and decoders load. Requires Chrome 145+ / Safari 26.2+ (pdf.js v6 modern build); older browsers get the download fallback.

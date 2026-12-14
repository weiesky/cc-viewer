---
"cc-viewer": patch
---

feat(web+server): add an "Extract Here" context-menu item for .zip files in the file explorer (sidebar + file-browser modal). The new `POST /api/extract-archive` route streams the archive next to itself with yauzl and refuses to overwrite: any disk or in-archive conflict aborts before a single byte is written (409 + zip-relative conflict list). Extraction is hardened against zip-slip (NFKC + per-segment rules incl. Windows trailing dot/space and drive letters), symlink entries, symlinked ancestors inside the destination, encrypted entries, and zip bombs (declared-size precheck + streamed byte counting; 5000 entries / 8MB per entry / 32MB total / 100MB archive caps). Non-UTF-8 (GBK) entry names are decoded correctly. The menu item renders for .zip files only (hidden in target mode); the server replies with machine codes that the client maps to localized toasts.

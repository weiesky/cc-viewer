---
"cc-viewer": patch
---

feat(web): opening an archive from the Git Changes panel now shows the archive preview instead of a meaningless git text diff. A single click on a `.zip`/`.tar.gz`/etc. previously landed in the diff view, which could only render the binary as "binary file (no diff available)". Desktop routes it through the `opensInFileViewer` whitelist (now including `archive`) to `FileContentView` → `ArchivePreview` (entry tree + draggable detail split); the mobile Git diff screen short-circuits its `/api/git-diff` fetch for archives and renders the same `FileContentView`.

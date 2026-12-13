---
"cc-viewer": patch
---

feat(web): re-home Project Stats from the hamburger menu to a bottom-right [历史累计] entry in the token-stats (ring) hover popover, and replace the 400px side drawer with a near-fullscreen modal (1100px capped content column, responsive summary grid, centered loading/empty states). The hamburger item is removed (persisted pins become inert); the footer is appended by AppHeader's renderTokenStats and closes the popover before opening the modal.

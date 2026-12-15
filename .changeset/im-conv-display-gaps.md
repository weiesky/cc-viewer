---
"cc-viewer": patch
---

fix(web): IM conversation-record display gaps — stop in-flight placeholder entries from collapsing the transcript on every mid-turn reload (a batch merge guard that blocks bare delta placeholders but still admits known-full checkpoint placeholders so a new session's first turn stays visible), render role:system notes, and make empty thinking read-only (no interactive "enable thinking summaries" button inside the read-only drawer)

---
"cc-viewer": patch
---

fix(web): render the IM conversation-record modal's final assistant reply — the terminal reply (stop_reason end_turn) lives only on `session.response.body.content` (the v2 conversation store never records it), so the modal showed thinking + tool chips but no text; the last session now always appends it (text + non-empty thinking, tool_use hidden)

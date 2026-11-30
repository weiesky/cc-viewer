---
"cc-viewer": patch
---

feat(web): SDK-mode chat bubbles give subagents the teammate portrait, matching the active-agents card

In `--sdk` mode a sub-agent chat row now renders the same teammate portrait (role SVG + hash color) as the floating active-agents card instead of the classic sub glyph. Both sides hash the very same identity — the spawn block's `sa:<toolUseId>` (the immutable Agent/Task `tool_use` id), not the volatile task id — so the bubble and the card stay identical and the bubble never depends on the task store: the portrait is derived purely from the transcript and persists after the task completes or the store batch-resets. Teammate rows are unchanged, and SDK sub-agent rows join the avatar animation post-pass (only the newest animates, the rest stay static). Merged tool-runs no longer cross sub-agent task boundaries, so a merged bubble never shows one agent's portrait over another's content. Non-sdk rows keep the glyph fallback. Known limitation: when one turn spawns several subagents in parallel (multiple Agent blocks in one response), they resolve to that turn's first spawn block and share one portrait.

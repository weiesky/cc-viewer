---
"cc-viewer": patch
---

feat(web+server): Agent-Loop analysis timeline

- New left-sidebar entry opens a fullscreen DevTools-style timeline of the current session: the main agent on top split into "thinking" and "tool call" lanes, then one lane per sub-agent/teammate with enter/exit marked. Entry lives at the network-mode request-list title or the local-log nav sidebar (hidden in regular chat); the modal is lazy-rendered only when opened and closes only via ESC or (x), not the backdrop.
- A top overview minimap zooms/pans the main timeline; clicking a segment shows its details (tool input/result, thinking text); turn breadcrumbs zoom to a turn; double-click zooms to a segment; an idle-gap "compress" toggle (on by default) collapses idle spans into fixed-width bands; a "Follow" pill pins the view to the latest activity in a live session.
- Each sub-agent lane stacks its own thinking track on top and its tool track below, and every sub-agent/teammate gets its own lane keyed by spawn — teammates merge into their spawn lane via the prompt prefix, orphan rows (spawn outside the loaded window) key by session+conv/name, and internal `sub-fp-*` helpers render no phantom lane. Lanes with no work in the selected interval are hidden.
- Tool spans carry an `endSource` tag (transcript / carrier-upper-bound / slice / running) with no fabricated end; a new read-only `GET /api/agent-loop-timings` endpoint reads true per-tool start/end times from the Claude Code transcript (main + `subagents/agent-*.jsonl`) and the modal merges them as overrides, falling back to estimated timing otherwise.
- Imported-history (`?logfile=`) sessions derive lanes from assistant `body.messages` blocks when an entry has no `response.body.content`, so they no longer render an empty timeline. Opening the modal auto-loads the full conversation history (the cold load reconnects with `limit=0`, reconnecting back to the windowed limit when the modal closes).

Coverage: `agent-loop-model.test.js`, `agent-loop-timings.test.js`, `agent-loop-i18n.test.js`.

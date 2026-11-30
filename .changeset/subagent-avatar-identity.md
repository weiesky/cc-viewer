---
"cc-viewer": patch
---

fix(web): align SDK sub-agent chat avatar with the card and add task-description labels

The SDK sub-agent chat bubble resolved its avatar key by a positional backward-scan of the transcript, which fails on real transcripts (interleaved tool_use rows) and left bubbles showing the generic glyph while the floating card showed the correct portrait. The bubble now resolves its spawn identity via the row's conv channel (`sub-<suffix>`, byte-exact vs the spawn block id) or its own prompt prefix — the same robust join the card uses — so bubble and card hash the identical `sa:<toolUseId>` portrait across every turn, parallel siblings, and background spawns. Sub-agent bubble labels now show the task description (`SubAgent: <description>`, all modes) instead of the bare subtype when a description is resolvable, matching the card's title.
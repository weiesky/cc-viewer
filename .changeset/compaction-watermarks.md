---
"cc-viewer": patch
---

feat(web+server): lower context-compaction watermarks (reminder 70%, forced 900K)

- The built-in default compaction rule now reminds at 70% of the context window (was 75%).
- The hard-coded streaming forced-compaction threshold now interrupts and injects the default script at 900K tokens (was 960K).

Coverage: `context-compaction.test.js`, `context-compaction-wiring.test.js`, `compact-inject-wiring.test.js`.

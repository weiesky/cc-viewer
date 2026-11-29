---
"cc-viewer": patch
---

feat(web+server): archive-box icon for the compaction menu entry, and compaction rules become a per-project preference

- The "Context compaction" menu row icon changes from the inward-converging "shrink" arrows to an archive/box glyph so users understand the feature packs the context into a compressed bundle.
- Compaction rules change from machine-global to a normal user preference (themeColor parity) that a project fork can override. Backward/forward compatible: prefs without the key still hydrate the built-in default rule, and a fork without its own copy inherits the global list.

Coverage: `api-preferences.test.js`, `project-prefs.test.js`, `context-compaction-wiring.test.js`.

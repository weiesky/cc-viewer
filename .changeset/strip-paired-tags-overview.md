---
"cc-viewer": patch
---

Log-manager "概览" (overview) prompt extraction now strips paired harness-chrome tag blocks (system-reminder, command wrappers, teammate/task notifications, compaction summaries, deferred-tool listings, etc.) and keeps the text outside them — a user prompt followed by a trailing `<system-reminder>…</system-reminder>` no longer leaks the tag into the 100-char preview truncation. User-authored markup (e.g. `<div>x</div>`) is preserved. Shared new `@ccv/core/system-tags` primitives (`stripPairedTags` / `stripHarnessTags` / `stripLeadingHarnessTags`); the frontend classifier, the server preview extractor, and both leading-tag strippers converge on them. Known limitation: prompts.jsonl rows already truncated mid-tag by the 100-char cap cannot be repaired (pairing info lost); only rows whose full tag survived the cap are cleaned, and newly-written rows are stripped before truncation.

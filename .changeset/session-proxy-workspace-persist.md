---
"cc-viewer": patch
---

fix(server): persist the SDK proxy hot-switch so a restart no longer resurrects a stale proxy. Session-scope hot-switching used to write only the in-memory binding ("IN-MEMORY ONLY"), while the read side (startup/seed) prefers the workspace `active-profile.json` — so an SDK switch never reached disk and the next launch restored the stale value ("I picked kimi, why is it kimi2 now?").

A session POST now writes the choice to a dedicated per-workspace slot `<LOG_DIR>/<projectKey>/session-pick.json` — NOT the workspace default file. Only fresh sessions read it at seed time (pick > workspace default > global default), so the switch persists across restart WITHOUT re-aligning the running seed-origin sibling sessions (which the workspace default file's reconcile would otherwise hot-switch, breaking live-session isolation). A main-only switch omits `roles` so the stored role assignments are kept. The response gains a `persisted` boolean; the frontend shows a light notice when the switch is in-memory-only (disk full / IM mode / no resolvable instance). IM workers skip (their workspace file is a boot projection of the platform config). The owning workspace resolves from the registry's `workspace` tag, falling back to a new `sdk-manager.getSessionProjectKey(instanceKey)` lookup.

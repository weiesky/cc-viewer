---
"cc-viewer": patch
---

feat(web+server): per-platform "Select model" (proxy hot-switch) for messaging integrations

Each IM platform (DingTalk / Feishu / WeCom / Discord) gains a "Select model" selector in its advanced settings that pins the platform to the large model behind a chosen proxy hot-switch profile (upstream URL / model / API key). Leaving it empty follows the global default; options come from the shared `/api/proxy-profiles` list. The choice is persisted to that platform's `preferences.json.<platform>.proxyProfileId`; on worker boot — before importing proxy/interceptor — the pin is written to `IM_<id>/active-profile.json`, taking effect on the next worker restart. Both the SDK and the legacy PTY workers apply the pin. Changing it while the worker runs shows a "restart to apply" hint; a deleted pinned profile falls back to Default at runtime and is flagged "Deleted" in the UI. Upgrade-safe: when the config pin is empty but the workspace already has a runtime-set pin (e.g. set via the worker's own proxy UI), the first boot adopts it into the config rather than discarding it, after which the config is authoritative; full config saves from older clients that omit the field keep the stored pin. A `process.chdir(IM_<id>)` at worker startup keeps the workspace binding correct when the worker is hand-started from another directory.

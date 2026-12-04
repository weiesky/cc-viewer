---
"cc-viewer": patch
---

feat(server): add `GET /api/external/assistant-stream` — a standalone SSE endpoint for third-party consumers to subscribe to mainAgent assistant **text** of one session (`?session=<uuid>`) or one project (`?project=<name>`). It replays the target's existing text first (including frozen `parts/<N>/` shards), then follows live; each completed assistant response yields one `event: text` frame with payload `{"text":"..."}`, plus `ready` / `ping` / `error` control frames. Only `type:"text"` blocks are surfaced (thinking/tool_use/tool_result dropped); teammate and subagent turns are excluded by the `kind==='main' && !meta.leader` gate. The endpoint is deliberately independent of `/events` and `deps.clients`: history is read straight from disk (`assistant-history`), live turns are observed through a new optional per-item listener on the shared `V2LiveFeed` (zero overhead when unused, listener errors isolated). Auth reuses the global decideAuth, and cross-origin browser requests must present a valid token. Bounded queues, backpressure, and a workspace-switch self-heal guard the connection. Documented in `docs/assistant-stream.md` (+ `.zh.md`).

fix(server): shard rotation now hands the live feed the ACTIVE session dir, not the frozen `parts/<N>` shard — previously each rotation replayed the whole frozen shard as "live" and the real session dir was never re-attached without suppression (its first post-cut turns could be swallowed). `reattachAfterShardRotation` also defensively rejects shard paths.

Coverage: `v2-assistant-text.test.js`, `v2-live-feed-item-listeners.test.js`, `external-assistant-stream.test.js`, `external-assistant-stream-e2e.test.js`.

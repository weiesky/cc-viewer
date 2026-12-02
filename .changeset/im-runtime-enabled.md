---
"cc-viewer": patch
---

fix(server): move the IM start state out of preferences into in-memory runtime state

The IM platform `enabled` flag is no longer persisted in preferences.json. Starting/stopping an IM is now a runtime decision that follows the main ccv process (an in-memory map in im-process-manager), so a second terminal launching ccv can no longer respawn an IM you stopped elsewhere.

- Startup no longer auto-spawns IM workers from a stored `enabled` flag: `reconcileImProcesses` is now adopt-only — it adopts already-alive detached workers into the runtime state (so status stays truthful across a main restart) but never spawns.
- The status route synthesizes `enabled` from the runtime/liveness state, so the settings toggle, header chip, and tab bar keep working unchanged.
- The worker's bridge no longer gates on `cfg.enabled` — being spawned IS the start signal.
- Other config fields (credentials, allowlist, proxy profile, usage footer, etc.) are unaffected and stay in preferences.

Coverage: im-process-manager.test.js, im-routes-gap.test.js, api-im.test.js, branch-lib-im-process-manager.test.js, {dingtalk,feishu,wecom,discord}-config.test.js, dingtalk-bridge.test.js, branch-lib-im-bridge-core.test.js.

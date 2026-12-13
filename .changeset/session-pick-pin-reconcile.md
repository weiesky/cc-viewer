---
"cc-viewer": patch
---

fix(server): keep a workspace's session-pick (session proxy hot-switch) from being silently reverted to the workspace default on restart. The pick is seeded into the live session as a 'seed'-origin binding, so the next `_loadProxyProfile` → reconcile (fired by the boot-time profile.json vault-migration rewrite ~1.5s after start) re-aligned it back to the workspace default file (active-profile.json), resurrecting the stale choice. The pick is now pinned (origin 'user') onto the active session right after each reconcile, so reconcile can never overwrite it again; workspaces without a pick keep the existing seed self-heal semantics.

---
"cc-viewer": patch
---

- Global Settings gains a machine-global "Workspace launch directory" override (`workspacesRoot` pref) for `POST /api/workspaces/create`; precedence is `CCV_WORKSPACES_ROOT` env > pref > default, the override must already exist and passes the same safety validation, and it is admin-gated.
- `POST /api/workspaces/stop` now accepts an optional `{ project, instanceKey }` body to close a single workspace (targeted close, reusing the live-process close + rebound logic) instead of always closing every workspace; an empty body keeps the close-all behavior. The route is now admin + same-origin gated.

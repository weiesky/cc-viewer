---
"cc-viewer": patch
---

feat(server): add POST /api/workspaces/create to create + open a workspace via HTTP(S) — the
HTTP mirror of `ccv --cwd <dir>`. Given `{ projectName }`, the endpoint creates the folder
under the workspace base, registers it, and spawns a claude/SDK child with that folder as its
cwd (create+open: binds the project and broadcasts `workspace_started`, exactly like
`POST /api/workspaces/launch` on an existing dir).

- The base is a dedicated `CCV_WORKSPACES_ROOT` (default `~/cc-viewer-workspaces`), snapshotted
  and validated at first use — never the drifting `CCV_PROJECT_DIR`, never `LOG_DIR` or the
  home dir. The base must not be a filesystem root or overlap a sensitive path / log dir.
- `projectName` is a strict single-segment name (no path, separators, traversal, leading `.`,
  `~`, or Windows reserved names), and the canonicalized target must stay inside the base and
  must not touch a sensitive prefix (`~/.ssh`, `~/Library/Keychains`, `/etc`, …) inside OR as
  an ancestor — otherwise a registered workspace would exempt secrets from the file-API
  denylist. This hardens ONLY the new route; the same bypass is pre-existing in
  `/api/workspaces/launch` and `/api/workspaces/add` and is out of scope here.
- Idempotent: a repeated create reuses/attaches instead of spawning a duplicate; `forceNew`
  opts into the sibling semantics of `/api/workspaces/launch`. `registerWorkspace` now caps at
  50 workspaces (409 `workspace_limit`).
- Shared bind/spawn/broadcast extracted to `routes/workspace-launch.js` so `/api/workspaces/launch`
  and `/api/workspaces/create` drive the same path; the registry cap and the new route are
  covered by machine error codes, and `server/i18n.js` is unchanged (HTTP route contract).
- Docs: `docs/workspace-create.md` + `docs/workspace-create.zh.md`, README (+17 translations),
  history.md.

Coverage: packages/app/test/workspace-create-lib.test.js, packages/app/test/api-workspace-create.test.js,
packages/app/test/api-workspace-create-http.test.js.

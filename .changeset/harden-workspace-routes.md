---
"cc-viewer": patch
---

fix(server): close the sensitive-dir registration bypass on the legacy workspace routes, and
harden the assistant-stream SSE lifecycle.

- `POST /api/workspaces/launch` and `POST /api/workspaces/add` now refuse to register a
  sensitive directory (`~`, `~/.ssh`, a symlink to `/`, an ancestor of a protected path, …) —
  the same guard the new `/api/workspaces/create` already applied. A registered workspace
  becomes a file-API allowlist root whose project exemption would otherwise expose secrets the
  denylist blocks; the new `prepareExistingWorkspaceDir()` in `lib/workspace-create.js` is the
  shared base-independent check. Rejections surface as `403 sensitive_rejected`/`root_rejected`.
- `GET /api/external/assistant-stream`: the history replay loop now has a total byte budget
  (`HISTORY_REPLAY_MAX_BYTES`, 64 MB) — over budget it stops and tells the caller to narrow to
  `?session=`, so a stalled client can no longer hold a connection + disk-read loop open
  indefinitely. The feed listener detach is made defensive (a `null`-safe `unsub` plus an
  immediate post-attach re-check) so a future `await` in the synchronous attach window cannot
  leak a listener onto the shared feed.
- `workspace-registry`: `MAX_WORKSPACES` gains a `_setMaxWorkspacesForTests()` seam (the comment
  previously claimed test-overridability that did not exist).
- Docs: `docs/remote-prompt.md` (+`.zh.md`) — clarify the auth-prelude error shapes
  (`host-not-allowed` keeps `ok:false`+`host`) and document that a transient PTY write failure
  drops the prompt (strict-anchor, no in-queue retry). Translated READMEs: align the
  assistant-stream / create-workspace advanced-link lines to the section's plain-paragraph
  style (drop the stray `* ` list markers).

Coverage: packages/app/test/workspace-create-lib.test.js, packages/app/test/api-workspace-create.test.js,
packages/app/test/external-assistant-stream.test.js.

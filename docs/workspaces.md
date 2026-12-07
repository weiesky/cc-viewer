# Remote workspace management (`POST /api/workspaces/create`, `POST /api/workspaces/stop`)

> 中文文档：[workspaces.zh.md](./workspaces.zh.md)

---

This document covers the HTTP(S) management endpoints for the workspaces owned by this cc-viewer server: creating (§1–§8) and stopping (§9) them.

## 1. Purpose

`POST /api/workspaces/create` is the **HTTP(S) mirror of the CLI `--cwd` feature** (`ccv --cwd <dir>`). Given a `projectName`, the endpoint:

1. creates the folder `${projectName}` under the workspace base,
2. registers it as a workspace, and
3. spawns a `claude` (PTY mode) or Agent-SDK (SDK mode) child with that folder as its **cwd** — a brand-new workspace, opened.

This is **create+open**: the server binds the new project (`CCV_PROJECT_DIR`) and broadcasts `workspace_started` to every connected client, exactly like `POST /api/workspaces/launch` on an existing directory. The server process itself never `chdir`s — "cd" is the per-child spawn cwd plus the `CCV_PROJECT_DIR` env, never a process-wide change.

Use it when an external script / service / agent needs to provision and open a project workspace without going through the web UI's file explorer.

## 2. Scope

The endpoint manages workspaces owned by **this** cc-viewer server process:

- **PTY mode** (default CLI) — spawns a `claude` TUI in a pty whose cwd is the new folder.
- **SDK mode** (`ccv --sdk`) — registers/activates a resident SDK session for the new cwd.
- **Electron multi-tab** — forwards to the management server's `launchCallback` (opens a new tab); no spawn in the management process.

**Not supported:** detached IM worker processes (no injection surface from this server).

## 3. Authentication

A management / remote-control surface, guarded exactly like `/api/workspaces/launch` and `/api/remote-prompt`:

- **Loopback is implicitly admin** — `curl http://127.0.0.1:PORT/...` needs no credential.
- **Remote callers** authenticate as the web UI does: `?token=<ACCESS_TOKEN>` or the `ccv_auth` cookie (after `POST /api/auth/login`).
- The request `Host` must be in the allowlist (see [base-url.md](./base-url.md)).
- **Same-origin guard:** cross-site browser pages are rejected (`403`); CLI / curl / native clients that send **no `Origin` header** pass.

> ⚠️ The server binds `0.0.0.0` by default with permissive CORS and loopback auth exemption, so **any holder of the ACCESS_TOKEN (or any local process) is a full admin**. Prefer the cookie over `?token=` (a URL token can leak into proxy logs / shell history), and keep the token secret. Treat every request as attacker-controlled.

## 4. Configuration

The workspace **base** is the directory new folders are created under.

| Source | Default | Rules |
|---|---|---|
| `CCV_WORKSPACES_ROOT` env | `~/cc-viewer-workspaces` | Absolute path. The default is created `0700` on first use; an explicit override must already exist (it is **not** auto-created, to avoid masking typos). `~` is **not** expanded. |
| `workspacesRoot` preference (Global Settings) | _(unset)_ | Machine-global override persisted to `preferences.json`, editable from the web UI's **Global Settings → Workspace launch directory**. Validated identically to the env override (existing absolute dir, never a filesystem root or a sensitive directory); the override must already exist. |

Precedence is **`CCV_WORKSPACES_ROOT` env > `workspacesRoot` pref > `~/cc-viewer-workspaces`**: when the env var is set it wins outright and the pref is ignored. Clearing the pref restores the env-or-default resolution. A changed pref takes effect on the next create (the memoized base is invalidated on write).

The base is **snapshotted and validated at first use** (memoized), never re-read per request. It must **not**:

- be a filesystem root,
- be inside / an ancestor of a sensitive path (`~/.ssh`, `~/.aws`, `~/Library/Keychains`, `/etc`, …),
- be the log dir (`LOG_DIR`), the Claude config dir, or the config-backup root,
- (POSIX) be non-user-owned or group/world-writable.

If any check fails the endpoint returns `400 invalid_base`.

## 5. Request

`POST /api/workspaces/create` — JSON body (≤ 4 KB), `Content-Type: application/json`.

| Field | Type | Required | Rules |
|---|---|---|---|
| `projectName` | string | yes | A **name**, not a path. Strict charset `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`; no separators, traversal (`..`/`.`), all-dots, leading `.`, `~`, control chars, trailing `.`/` `, or Windows reserved names (case-insensitive, extension-stripped, win32 only). |
| `forceNew` | boolean | no | Default `false`. When `true`, spawn a fresh instance on the same cwd (sibling semantics of `/api/workspaces/launch`) instead of re-attaching to the live one. |

Unknown extra fields are ignored. `extraArgs` is **not** accepted.

## 6. Response

`200 OK` — JSON:

| Field | Type | Meaning |
|---|---|---|
| `ok` | `true` | Success. |
| `created` | boolean | `true` if the folder was created this call, `false` if it already existed. |
| `reused` | boolean | `true` if an existing workspace was re-activated (not a duplicate). |
| `attached` | boolean | `true` if the launcher attached to a live process/session rather than spawning a new one. |
| `path` | string | The **canonical** (realpath'd) workspace cwd. Use this — never the raw name — for any follow-up call. |
| `projectName` | string | The sanitized workspace name (registry `projectName`). |
| `instanceKey` | string | Present only for a `forceNew` launch (the new sibling's key). |

### Idempotency

A repeated create is **create-if-missing + reuse/attach**, never a duplicate process. Concurrent creates of the same name are serialized (per-name mutex): exactly one of them creates and spawns, the other reuses and attaches. `forceNew` opts into a fresh sibling instance.

### Errors

Machine error codes (no localized strings — this is a machine contract):

| Status | `error` | Cause |
|---|---|---|
| `400` | `invalid_json` | Malformed JSON body. |
| `400` | `invalid_name` | `projectName` failed the charset / reserved / traversal checks. |
| `400` | `invalid_base` | `CCV_WORKSPACES_ROOT` is unusable (root / sensitive overlap / bad mode / missing). |
| `400` | `root_rejected` | The canonical target is a filesystem root. |
| `400` | `sensitive_rejected` | The target is a symlink or overlaps a sensitive prefix. |
| `403` | `forbidden` | Failed the admin + same-origin gate. |
| `409` | `not_a_directory` | The name exists but is not a directory. |
| `409` | `workspace_limit` | The registry cap (50) is reached. |
| `500` | `mkdir_failed` | mkdir / stat failed (EACCES, ENOSPC, …). |
| `500` | `internal` | Unhandled error. |

### Rollback semantics

If launch fails after the folder was created and registered, the folder and the registry entry are **left in place** (matching the existing `/api/workspaces/launch` behavior); a dead registry entry is pruned on the next same-name register. There is no automatic rollback.

## 7. Security scope note

The strict validation in this endpoint hardens **only** `POST /api/workspaces/create`. The same sensitive-path-denylist bypass (registering an arbitrary cwd like `~` or `~/.ssh` so the project exemption exempts secrets from the file-API denylist) is **pre-existing** and still reachable through `POST /api/workspaces/launch` and `POST /api/workspaces/add`, which accept any admin-supplied existing directory. Closing that is a separate, deliberate decision and is intentionally out of scope for this change.

## 8. Example

```bash
TOKEN=f514fbb5f64e948be739fad9042a79ee   # from the startup URL
curl -X POST "http://127.0.0.1:7008/api/workspaces/create?token=$TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"projectName":"my-project"}'
# → {"ok":true,"created":true,"reused":false,"attached":false,
#    "path":"/Users/you/cc-viewer-workspaces/my-project","projectName":"my-project"}
```

## 9. Stop workspace (`POST /api/workspaces/stop`)

The counterpart to create: closes workspace processes owned by this server. Two modes, selected by the request body:

| Body | Behavior |
|---|---|
| `{}` (empty) | **Close-all.** Reaps every main PTY, every scratch PTY, and (SDK mode) every resident SDK session, then resets workspace state and broadcasts `workspace_stopped` to all SSE clients. This is what the web frontend's "return to workspace list" posts. |
| `{ "project": "...", "instanceKey": "..." }` | **Targeted close.** Closes only the matching workspace's process, leaving the others running. Reuses the live-process close machinery shared with `/api/live-processes/close` (survivor rebind, scope/scratch cleanup). At least one of `project` / `instanceKey` must be present to select targeted mode. |

The route is guarded by the same **admin + same-origin** gate as create (§3).

### Targeted close request

`POST /api/workspaces/stop` — JSON body (≤ 4 KB), `Content-Type: application/json`.

| Field | Type | Required | Rules |
|---|---|---|---|
| `project` | string | one of the two | The workspace's project name / canonical path. |
| `instanceKey` | string | one of the two | A specific instance key (distinguishes siblings sharing a cwd). |

Supplying **both** narrows the match to that exact instance. Supplying only `project` matches every live instance of that project — if that is more than one sibling, the close is refused as ambiguous (below). `instanceKey` alone is always unambiguous.

### Targeted close response

`200 OK` — JSON:

| Field | Type | Meaning |
|---|---|---|
| `ok` | `true` | Success. |
| `project` | string | Echo of the requested project. |
| `instanceKey` | string \| null | The instance actually closed. |
| `killedActive` | boolean | `true` if the closed instance was the currently-bound (active) workspace. |
| `rebound` | object \| null | The survivor instance the server re-bound to after killing the active one (`null` if the closed instance was not active). |

No `workspace_stopped` frame is broadcast for a targeted close — that frame means "return to the workspace list" (close-all), and a targeted close leaves the other workspaces running.

### Targeted close errors

Machine error codes (no localized strings):

| Status | `error` | Cause |
|---|---|---|
| `400` | `bad-json` | Malformed JSON body. |
| `403` | `forbidden` | Failed the admin + same-origin gate. |
| `404` | `not-found` | No live workspace matches the selector. |
| `409` | `ambiguous` | `project` (without `instanceKey`) matched more than one live sibling; the response carries `candidates` with the matching instance keys — retry with an explicit `instanceKey`. |
| `500` | _(message)_ | Unhandled error during close. |

```bash
# close a specific sibling
curl -X POST "http://127.0.0.1:7008/api/workspaces/stop?token=$TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"project":"my-project","instanceKey":"my-project#a1b2c3"}'

# close ALL workspaces (web UI "return to workspace list")
curl -X POST "http://127.0.0.1:7008/api/workspaces/stop?token=$TOKEN" \
  -H 'Content-Type: application/json' -d '{}'
```


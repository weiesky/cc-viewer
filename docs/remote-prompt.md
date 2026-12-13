# Remote prompt injection (`POST /api/remote-prompt`)

> 中文文档：[remote-prompt.zh.md](./remote-prompt.zh.md)

---

## 1. Purpose

`POST /api/remote-prompt` lets an **external** script, service, or agent write a Prompt into a session that this cc-viewer process manages — without going through the web UI's WebSocket.

Two delivery modes:

- **`btw`** (default) — queue the prompt; it is delivered at the next turn boundary (after the current turn finishes). Non-interrupting side note.
- **`force`** — interrupt the currently-running turn immediately and inject the prompt now (best-effort, see §6).

## 2. Scope

The endpoint reaches sessions owned by **this** cc-viewer server process:

- **PTY mode** (default CLI, plain `ccv` without `--sdk`) — sessions backed by a `claude` TUI in a pty.
- **SDK mode** (`ccv --sdk`, `CCV_SDK_MODE=1`) — sessions backed by a resident Agent-SDK query.

**Not supported:** sessions run by detached IM worker processes (DingTalk / Feishu / WeCom / Discord on the Pi harness). Those expose no injection surface from this server; drive them through the IM platform itself.

## 3. Authentication

The endpoint is a **management / remote-control** surface, guarded exactly like the scheduled-task writers:

- **Loopback is implicitly admin.** `curl http://127.0.0.1:7008/...` from the host needs no credential.
- **Remote callers** must authenticate the same way the web UI does:
  - `?token=<ACCESS_TOKEN>` (the token printed in the startup URL), or
  - the `ccv_auth` cookie set after password login (`POST /api/auth/login`).
- The request `Host` must be in the allowlist (loopback, LAN IPs, `CCV_ALLOWED_HOSTS`, or the `CCV_BASE_URL` host) — see [base-url.md](./base-url.md).
- **Same-origin guard:** cross-site browser pages are rejected (`403`). CLI / curl / native clients that send **no `Origin` header** pass — do not add a foreign `Origin` header from scripts.

> Prefer the cookie over `?token=` on a remote call: a URL token can leak into proxy/access logs and shell history.

## 4. Request

`POST /api/remote-prompt` — JSON body (≤ 10 MB), `Content-Type: application/json`.

| Field | Type | Required | Rules |
|---|---|---|---|
| `text` | string | yes | Non-empty after trim; ≤ 20,000 chars. |
| `mode` | `"btw"` \| `"force"` | no | Default `"btw"`. |
| `project` | string | one of the three | Project name (sanitized cwd basename) or an absolute cwd. ≤ 256 chars. |
| `sessionId` | string | one of the three | The Claude conversation UUID. ≤ 256 chars. |
| `instanceKey` | string | one of the three | Exact live registry key (`ccv-<hex>`). ≤ 256 chars. |

At least one of `project` / `sessionId` / `instanceKey` is required. Unknown extra fields are ignored.

## 5. Target selection

Precedence when several fields are supplied: **`instanceKey` → `sessionId` → `project`**. Every supplied field must agree with the resolved session — a contradiction returns `409 target_mismatch` rather than routing to the wrong session.

- `instanceKey` — exact, unambiguous. Unknown → `404`. Never falls back to a weaker anchor.
- `sessionId` — resolved to its owning live instance.
- `project` — must match exactly one live session (by project name or absolute cwd). Zero → `404`; two or more → `409 target_ambiguous` with a `candidates` list you can disambiguate from.

**Discovery:** list live targets with `GET /api/live-processes` (returns `project`, `cwd`, `instanceKey`, `active`, plus a per-row `busy` boolean — true while that workspace has an unfinished request in flight). A `sessionId` is the transcript UUID of a session that has produced at least one turn.

```json
{
  "ok": false,
  "error": "target_ambiguous",
  "candidates": [
    { "engine": "pty", "instanceKey": "ccv-aaa", "sessionId": null, "project": "cc-viewer", "cwd": "/a/cc-viewer", "active": false },
    { "engine": "pty", "instanceKey": "ccv-bbb", "sessionId": "a988…", "project": "cc-viewer", "cwd": "/b/cc-viewer", "active": true }
  ]
}
```

## 6. Mode semantics

| | `btw` | `force` |
|---|---|---|
| Interrupts the running turn | no | yes (best-effort) |
| Delivery | next turn boundary | immediately after interrupt |
| HTTP success | `202` | `200` |
| `delivery` field | `"queued"` | `"interrupting"` |

- **`btw`** goes onto the session's busy queue and is injected when the current turn ends. If the queue was parked by a Stop, a `btw` message waits until a new turn; a `force` send injects ahead of the parked queue but does not un-park it (the queue re-arms only on a new turn).
- **`force`** interrupts the current turn, waits briefly for the session to become idle, then injects. On the PTY engine this idle window is short (~2 s); if it times out, the prompt is restored to the queue and delivered at the next turn boundary — i.e. force **degrades to btw** rather than failing. On the SDK engine, `force` also cancels any pending approval modals (the web UI is notified); PTY `force` instead waits through an open approval, again only up to the ~2 s idle window before degrading to queued.
- **Transient PTY write failure drops the prompt (no retry).** Both `btw` and `force` inject through the chat queue with a strict anchor, so a momentary PTY write error (EAGAIN, a write race) is treated as target-gone and the item is discarded rather than re-queued — the same strict semantics as the scheduled-task writers (it guards against writing into the wrong session). The rejection is surfaced via the `target-gone` broadcast, not silently. For best-effort delivery, have the caller retry on a `target-gone`/failure signal rather than relying on in-queue retry.

## 7. Responses & acknowledgement

The HTTP response is an **acknowledgement of acceptance into the delivery pipeline — not confirmation that the model received or answered the prompt.**

`btw` → `202 Accepted`; `force` → `200 OK`.

```json
{
  "ok": true,
  "mode": "btw",
  "delivery": "queued",
  "queueId": "q_m1k2j3_ab12cd",
  "target": {
    "engine": "pty",
    "instanceKey": "ccv-a1b2c3d4e5f6",
    "sessionId": "a9883ab8-0ab7-459a-bcfd-4c8950a14384",
    "project": "cc-viewer",
    "cwd": "/Users/me/code/cc-viewer",
    "active": true
  }
}
```

- `delivery`: `"queued"` (accepted into the turn-boundary path) or `"interrupting"` (force accepted; interrupt + idle-poll + inject started, best-effort).
- `queueId`: present for PTY injects (the chat-queue item id).
- `cancelledApprovals`: present for SDK `force` only — how many approval modals were cancelled.

## 8. Error codes

Error body: `{ "ok": false, "error": "<code>", "detail"?: "...", "candidates"?: [...] }`. (Of the auth-prelude rejections returned before routing, `401 Unauthorized` and `403 Forbidden: invalid token` use a bare `{ "error": "..." }` shape with no `ok` field; `403 host-not-allowed` still carries `ok: false` and a `host` field.)

| HTTP | `error` | When |
|---|---|---|
| 400 | `invalid_json` | Body is not JSON. |
| 400 | `invalid_body` | JSON is not an object. |
| 400 | `missing_text` | `text` missing / not a string / blank. |
| 400 | `text_too_large` | `text` longer than 20,000 chars. |
| 400 | `text_empty` | Text is empty after control-byte sanitization (PTY). |
| 400 | `bad_mode` | `mode` not `btw` / `force`. |
| 400 | `bad_target` | A target field is not a string, is blank, or > 256 chars. |
| 400 | `missing_target` | None of `project` / `sessionId` / `instanceKey`. |
| 401 | `Unauthorized` | Password auth on, remote, no valid credential. |
| 403 | `Forbidden: invalid token` | Token mode, remote, bad token. |
| 403 | `host-not-allowed` | `Host` not in the allowlist. |
| 403 | `forbidden` | Not admin, or a cross-site browser page. |
| 404 | `target_not_found` | No live session matches. |
| 409 | `target_ambiguous` | 2+ live sessions match (see `candidates`). |
| 409 | `target_mismatch` | Supplied fields contradict the resolved session. |
| 409 | `busy` | `force`: the interrupt/dispatch slot is occupied (retryable). |
| 409 | `target_gone` | The resolved session vanished before dispatch (race). |
| 429 | `queue_full` | The queue is at its 50-message cap (process-wide for the PTY engine, per-session for the SDK engine). |
| 503 | `queue_unavailable` | PTY chat queue not initialized. |
| 503 | `sdk_unavailable` | The Agent SDK is not loaded / another SDK failure. |

## 9. Examples

Queue a side note into the `cc-viewer` project (loopback, no token needed):

```bash
curl -s -X POST http://127.0.0.1:7008/api/remote-prompt \
  -H 'Content-Type: application/json' \
  -d '{"text":"Also add a test for the empty state","project":"cc-viewer"}'
```

Force-interrupt a specific session by `sessionId`:

```bash
curl -s -X POST http://127.0.0.1:7008/api/remote-prompt \
  -H 'Content-Type: application/json' \
  -d '{"text":"Stop and summarize what you have so far","mode":"force","sessionId":"a9883ab8-0ab7-459a-bcfd-4c8950a14384"}'
```

Remote call with a cookie (password deployment), pinning the exact instance:

```bash
curl -s -X POST "https://viewer.example.com/api/remote-prompt" \
  -H 'Content-Type: application/json' \
  -H 'Cookie: ccv_auth=<token>' \
  -d '{"text":"Ping","instanceKey":"ccv-a1b2c3d4e5f6"}'
```

Behind a path-prefixed reverse proxy, prefix the path with your `CCV_BASE_URL` path.

## 10. Limitations

- **ACK ≠ delivery.** A `2xx` means accepted, not seen by the model.
- **`force` is best-effort** and can degrade to queued on the PTY engine (see §6).
- **SDK queue-full is pre-checked, not enforced synchronously by the SDK layer.** The endpoint checks the queue depth before dispatch; if the cap is nonetheless reached (e.g. a concurrent web-UI send), the SDK layer drops the message silently (broadcast-only) after the endpoint already returned 202. Re-check `GET /api/live-processes` / the queue if delivery matters.
- **Anchored sends move the active pointer** on the SDK engine — an external send can change which session the web composer is bound to.
- **Only this server's sessions** are reachable; other cc-viewer instances and IM workers are not.
- **Loopback = admin.** Anything that can reach `127.0.0.1:<port>` on the host can inject. This includes requests arriving through a same-host reverse proxy, `kubectl port-forward`, or an SSH `-L` tunnel — from cc-viewer's perspective those peers are loopback, so they are implicitly admin with no credential. If you front cc-viewer with a same-host proxy/tunnel, this endpoint (and every admin route) becomes unauthenticated to whoever can reach that proxy; restrict access at the proxy, or bind/listen so admin peers are real remote IPs authenticated by token/cookie.
- **Admin-equivalent input.** The text is delivered as-is; it may include slash commands (`/clear`, …). Treat callers of this endpoint as fully trusted.
- **Prompt text is visible** to web viewers of the session and stored in the transcript. Do not send secrets through this endpoint.
- **Body cap:** over the 10 MB body limit the connection is reset without a JSON error.

Coverage: `remote-prompt.test.js`, `api-remote-prompt.test.js`, `api-remote-prompt-sdk.test.js`, `api-remote-prompt-http.test.js`.

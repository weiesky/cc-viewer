# External Assistant-Text Stream (SSE)

[中文](./assistant-stream.zh.md)

A standalone Server-Sent Events endpoint that lets a **third-party** system
subscribe to the **mainAgent assistant text** of a single session or a whole
project — in real time. It is independent of the web UI's `/events` channel:
you open your own connection and receive only plain assistant text.

```
GET /api/external/assistant-stream?session=<uuid>
GET /api/external/assistant-stream?project=<name>
```

Exactly one of `session` or `project` is required.

## What you receive

Each **completed assistant API response** produces one frame (a user turn that
involves tool calls spans several assistant responses, hence several frames):

```
event: text
data: {"text":"..."}
```

- Only `{"type":"text","text":...}` blocks are surfaced. `thinking`, `tool_use`
  and `tool_result` blocks are **not** included.
- The payload is JSON-wrapped, so multi-line text survives SSE framing — parse
  `data` as JSON and read `.text`.
- There is no token-level streaming: a response's text is sent once, when the
  assistant's API response completes.

Control frames:

| event | data | meaning |
|---|---|---|
| `ready` | `{"count":N}` | the replay phase finished; N = total `text` frames sent so far (history + any live items buffered during the replay). Everything after this is live |
| `ping`  | `{}` | 30s heartbeat — safe to ignore |
| `error` | `{"error":"..."}` | terminal failure; the connection is then closed. Payloads include `client too slow` (bounded queue overflow), `live feed replaced` (workspace switched — reconnect), `internal stream error` |

## Connection lifecycle

1. **Replay** — the target's existing mainAgent text is replayed first, oldest
   turn to newest. Session scope covers the session's frozen shards
   (`parts/<N>/`) as well; project scope walks every session ordered by start
   time.
2. **`ready`** — marks the replay/live boundary.
3. **Live** — new completed turns stream as they happen.

The replay and live phases are stitched so that a turn arriving **during** the
replay is neither lost nor sent twice (deduped by request sequence). A reconnect
replays the full history again — treat the stream as at-least-once and key on
your own cursor if you need exactly-once.

## Scope semantics

- **`?session=<uuid>`** — text of that one session's main agent. The UUID is
  located across all projects. A teammate session is rejected (it has no
  mainAgent). A session that exists but has produced no main turn yet connects
  with an empty replay and waits.
- **`?project=<name>`** — text of **every** session in the project (merged, each
  session's turns in order). `<name>` is the **on-disk project key** (the cwd
  basename sanitized to `[a-zA-Z0-9._-]`, e.g. `/work/app` → `app`) — passing a
  raw cwd path will not match. Note that two different cwds sharing a basename
  map to the same project and are merged. New sessions created later are picked
  up automatically.

Teammate sessions and subagent turns are always excluded.

## Auth

The endpoint inherits the server's global auth (`decideAuth`):

- **Loopback** (`127.0.0.1` / `::1`) — no credential needed **from a non-browser
  client** (curl / your own backend, which send no `Origin` header).
- **`?token=<ACCESS_TOKEN>`** — required for any **cross-origin browser page**
  (a malicious page riding the user's browser otherwise enjoys loopback trust,
  so this endpoint refuses cross-site browser requests without a valid token).
  Browser `EventSource` cannot set headers, so the token goes in the URL; it is
  printed at startup / available via `GET /api/local-url`.
- **`ccv_auth` cookie** — also accepted (same-origin UI flows).
- Unauthenticated requests are rejected by the dispatcher (`401`/`403`) before
  reaching this endpoint.

> Treat the access token as an admin credential: it unlocks the full API, not
> just this stream. Share it with third parties accordingly.

CORS is permissive (`Access-Control-Allow-Origin: *`) and the Host allowlist
applies as usual.

## Errors (before the stream opens)

Lookup failures answer with a non-2xx JSON body, not an SSE stream:

| status | body | cause |
|---|---|---|
| 400 | `{"error":"exactly one of session= or project= is required"}` | missing / both params |
| 400 | `{"error":"invalid session id"}` | session is not a UUID |
| 400 | `{"error":"session is not a main-agent session"}` | teammate session |
| 403 | `{"error":"cross-origin subscription requires a token"}` | cross-site browser request without a valid token |
| 404 | `{"error":"session not found"}` | unknown session UUID |
| 404 | `{"error":"project not found"}` | unknown project |
| 500 | `{"error":"live feed unavailable"}` | live feed could not start |

## Examples

```bash
# session, loopback (the server listens on PORT, default 7008, auto-incremented if busy)
curl -N "http://localhost:<PORT>/api/external/assistant-stream?session=11111111-2222-3333-4444-555555555555"

# project, remote with token
curl -N "http://host:<PORT>/api/external/assistant-stream?project=myapp&token=<ACCESS_TOKEN>"
```

```js
// browser / Node 18+
const es = new EventSource(`http://localhost:<PORT>/api/external/assistant-stream?project=myapp`);
es.addEventListener('text', (e) => console.log('assistant:', JSON.parse(e.data).text));
es.addEventListener('ready', (e) => console.log('history done,', JSON.parse(e.data).count, 'responses'));
```

## Limitations

- Only **completed** assistant messages (no partial / token-level text).
- Teammate sessions and subagent turns are not included.
- Projects stored only in the legacy v1 format have no content here (v2 only).
- A session whose `owner.lock` is held by another live cc-viewer process still
  replays history but does not follow live until that owner exits.
- Project scope merges concurrent sessions per-session (no global
  cross-session timestamp merge).
- A workspace stop/switch closes the stream with `live feed replaced`; reconnect
  to resume (history replays again).
- Under extreme disk-write reordering a turn can occasionally be missed live;
  a reconnect restores it from history (the stream is at-least-once).

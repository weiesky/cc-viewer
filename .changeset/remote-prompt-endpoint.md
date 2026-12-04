---
"cc-viewer": patch
---

feat(server): add `POST /api/remote-prompt` for external prompt injection. An external caller can write a prompt into a session this process manages, targeted by `project` / `sessionId` / `instanceKey`. `mode:"btw"` (default) queues the prompt for the next turn boundary; `mode:"force"` interrupts the running turn and injects immediately (best-effort). Reuses the existing admin + same-origin guard (loopback is admin; headerless CLI/curl pass; cross-site browsers 403). PTY uses chat-queue enqueue / enqueue+sendNow with rollback; SDK uses sendUserMessage / forceSendUserMessage with a queue-depth precheck and approval-close broadcast. Detached IM/Pi workers are out of scope. Documented in `docs/remote-prompt.md` (+ `.zh.md`).

Coverage: `remote-prompt.test.js`, `api-remote-prompt.test.js`, `api-remote-prompt-sdk.test.js`, `api-remote-prompt-http.test.js`.

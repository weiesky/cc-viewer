---
"cc-viewer": patch
---

feat(server): switch IM worker harness from Claude Code to Pi

Replace the IM (DingTalk/Feishu/WeCom/Discord) worker harness with the in-process Pi SDK (`@earendil-works/pi-coding-agent@1.7.0`, exact-pinned).

- The `--im-pty` form is removed; `--im` / `--im-sdk` now boot a Pi session (PTY worker, interceptor live-text side-channel, sdk-manager IM branches, and `im-permissions` are deleted).
- The bridge keeps the same `sendPrompt / interrupt / isSessionAvailable / isStreaming / getReplyText` deps contract; turn boundaries now come from Pi's `agent_settled` event and streaming text from `text_delta`, replacing the heuristic idle-poll and SSE side-channel.
- A fail-closed Pi guard maps lowercase Pi tool names onto the existing `evaluateImDeny` rules (unknown tools default-deny; `codemode`/`tool_search`/`powershell`/dangerous MCP patterns blocked) and the worker refuses to boot if the guard fails to load.
- Credential process isolation: models.json carries only a non-secret placeholder key; the real key is injected by the worker's in-process loopback proxy (decrypted from the credential vault) on the outbound hop — the plaintext key is never written to disk in the agent-accessible tree nor placed in the agent process. The IM worker requires a non-Default custom proxy profile (the official Claude login / OAuth is not supported).

Requires Node >= 22.19.

Coverage: `pi-guard.test.js`, `pi-harness.test.js`, `pi-models.test.js`, `pi-loopback-e2e.test.js`, `interceptor-loopback-bypass.test.js`, `im-bridge-core.test.js`, `im-bridge-core-deep.test.js`, `branch-lib-im-bridge-core.test.js`, `dingtalk-bridge.test.js`, `feishu-bridge.test.js`, `wecom-bridge.test.js`, `discord-bridge.test.js`, `cli-modes.test.js`, `branch-cli.test.js`, `compact-inject-wiring.test.js`, `pty-manager-gap.test.js`, `sdk-manager-query.test.js`, `sdk-unattended.test.js`.

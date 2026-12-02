---
"cc-viewer": patch
---

feat(server): Pi IM workers — three Phase-2 capabilities (usage footer, IM-aware compaction, MCP allowlist)

- Opt-in per-platform "usage & cost footer" (default off): each IM reply ends with `· 12.3k in / 1.2k out · $0.043` (cost shown only when the model has pricing). Appended at the single turn-end choke point, it reaches all four platforms across every reply path (streaming AI card, multi-chunk card, plain text). The per-turn numbers are the diff of session-cumulative usage snapshotted at turn start.
- IM-aware compaction template: a `session_before_compact` extension summarizes auto-compaction preserving the `⟦im:id:sender⟧` sender markers, user instructions, and pending items; any failure/truncation/abort falls back to Pi's default summarizer. The harness now calls `session.bindExtensions()` (required for extensions to activate).
- Operator-managed MCP allowlist at `LOG_DIR/im-mcp.json` (stdio + streamable HTTP): sanitized server configs (no `!`-prefixed shell values, https-only except loopback, allowlisted commands), vault-injected secrets resolved in memory, `direct` exposure with codemode disabled. The allowlist file is write-protected by the IM deny layer; MCP tools are gated by a per-server tool allowlist plus path checks, and the MCP resource tools are explicitly denied.

Coverage: pi-harness.test.js, pi-compact.test.js, pi-mcp.test.js, pi-guard.test.js, im-deny.test.js, im-bridge-core.test.js, im-bridge-core-deep.test.js, {dingtalk,feishu,wecom,discord}-config.test.js, apps/web/test/im-usage-footer-i18n.test.js.

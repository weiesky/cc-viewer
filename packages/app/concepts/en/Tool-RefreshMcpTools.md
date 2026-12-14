# RefreshMcpTools

Re-query the connected MCP servers' tool lists and apply any changes — tools a server added, removed, or renamed since the session started.

## When to Use

- An MCP server was (re)deployed mid-session with a changed tool set and you need the new definitions
- A server's tools appear stale — calls fail with "unknown tool" or outdated parameter errors

## Activation

- Off by default; requires `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` and at least one connected MCP server.
- Requires Claude Code ≥ 2.1.211.

## Parameters

- No required parameters; the refresh applies to connected servers. Optional scoping fields are described by the schema advertised in your session.

## Notes

- Refreshing re-reads tool *definitions*; it does not reconnect a dead server or re-authenticate expired credentials.
- After a refresh, previously fetched schemas may be stale — call tools by their updated definitions.

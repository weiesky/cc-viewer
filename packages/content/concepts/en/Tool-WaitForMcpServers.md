# WaitForMcpServers

Wait for MCP servers that are still connecting, so their tools become available before you proceed. It exists for sessions where tool search is disabled — with tool search on, deferred loading already handles late-arriving servers.

## When to Use

- A session with tool search disabled needs an MCP server's tools, and the server was still connecting when the session started
- You want to block until every pending MCP connection settles instead of failing on a missing tool

## Activation

- Only present when tool search is disabled — tool search is on by default, so this tool appears in sessions where `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` keeps tool search off or `ENABLE_TOOL_SEARCH` is set to off.
- Irrelevant when no MCP servers are configured.

## Parameters

- No required parameters. Optional fields (such as a wait timeout) are described by the schema advertised in your session.

## Notes

- With tool search on (the default), use `ToolSearch` instead — deferred tools surface on demand without blocking.
- If a server fails to connect, waiting cannot fix it; check the server's configuration and `/mcp` status output.

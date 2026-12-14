# McpEvents

List the event types a connected MCP server offers and subscribe to one, so the server pushes events to the session instead of you polling its tools.

## When to Use

- An MCP server advertises events (file changes, messages, progress) and you want to react to them as they happen
- You would otherwise poll an MCP tool in a loop waiting for a state change

## Activation

- Experimental and off by default; gated by the `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS` environment variable (present in the 2.1.346 binary; not publicly documented).
- Requires a connected MCP server that actually exposes event types.

## Parameters

- Described by the schema advertised in your session; expect a way to list a server's event types and to subscribe/unsubscribe to a chosen one.

## Notes

- Subscriptions deliver events as session notifications; unsubscribe when the condition you cared about has passed.
- Not every MCP server offers events — list first, subscribe second, and fall back to polling when the list is empty.

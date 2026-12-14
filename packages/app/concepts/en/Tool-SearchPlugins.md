# SearchPlugins

Search the claude.ai plugin catalog by keyword to find plugins the user could install.

## When to Use

- The user asks what plugins exist for a tool or workflow ("is there a plugin for Slack?")
- You want to recommend a plugin before rendering an install card via `SuggestPluginInstall`

## Activation

- Only in cloud sessions or the Desktop app (the same sessions that expose `ListPlugins`).
- Not available on third-party providers or in a plain terminal session.

## Parameters

- `query` / `keywords` (optional): Search terms to filter the catalog. The exact field names are described by the schema advertised in your session.

## Examples

### Example 1: Search for Slack-related plugins

```
SearchPlugins(query="slack")
```

## Notes

- This searches the *catalog*; use `ListPlugins` for plugins already enabled.
- Pair with `SuggestPluginInstall` to render an install card for a plugin you found.

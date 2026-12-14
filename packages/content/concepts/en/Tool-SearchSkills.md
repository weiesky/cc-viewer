# SearchSkills

Search the claude.ai skill catalog for skills the user could enable, by keyword.

## When to Use

- The user asks what skills exist for a task ("is there a skill for X?")
- You want to recommend a skill before suggesting it via `SuggestSkills`

## Activation

- Only in cloud sessions or the Desktop app (the same sessions that expose `ListPlugins` / `ListSkills`).
- Not available on third-party providers or in a plain terminal session.

## Parameters

- `query` / `keywords` (optional): Search terms to filter the catalog. The exact field names are described by the schema advertised in your session.

## Examples

### Example 1: Search for review-related skills

```
SearchSkills(query="code review")
```

## Notes

- This searches the *catalog* of addable skills; use `ListSkills` for the skills already enabled in the session.
- Pair with `SuggestSkills` to render an add-card for a skill you found.

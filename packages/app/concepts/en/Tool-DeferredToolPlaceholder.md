# DeferredToolPlaceholder

A reserved placeholder that keeps deferred tool loading active. Its own description says it plainly: never call this tool.

## When to Use

- Never. It exists so the harness can keep the deferred-tool mechanism wired up; it performs no user-facing function.

## Activation

- Present whenever deferred tool loading is active — the default, since tool search is on by default.
- No dedicated flag; it disappears when tool search is off.

## Parameters

- None worth using — the tool is a placeholder and must not be invoked.

## Notes

- If you need a deferred tool, fetch its real schema with `ToolSearch` and call that tool — never route through this placeholder.
- Seeing this name in a tool list is normal and expected; it is an implementation detail of deferred loading, not a capability.

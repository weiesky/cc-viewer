---
"cc-viewer": patch
---

fix(web): the chat bubble for a slash-command invocation now keeps the user's prompt. The classifier previously read only `<command-name>` and dropped the sibling `<command-args>`, so a skill call like `/review fix the bug` rendered as just `/review`. `classifyUserContent` now appends the trimmed args from the same text block to the command name (single ASCII space, no colon), e.g. `/review fix the bug`; absent or whitespace-only args keep the bare name, and args containing `<`/`>` are preserved. Custom skills show the literal text; builtin commands keep their localized label with the args appended. `/clear` and `/compact` carry no args, so their dedicated checkpoint/continuation detection is unaffected.

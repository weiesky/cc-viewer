# SubagentHandback

Deliver a subagent's final report to the conversation that receives its result. In auto mode this is how a local subagent hands its conclusion back to the parent conversation.

## When to Use

- Inside a subagent running in auto mode, when its work is done and the final summary must reach the receiving conversation

## Activation

- On by default in auto mode for local subagents launched via `Agent` (forks excluded).
- Disable with `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK`.
- Requires Claude Code ≥ 2.1.271.

## Parameters

- Described by the schema advertised in your session; expect a field carrying the final report/summary text.

## Notes

- Handback is the *delivery* step, not extra work: compose the report the parent needs (conclusions, file paths, caveats) and hand it back once.
- Forked subagents do not hand back — their context returns to the parent directly.

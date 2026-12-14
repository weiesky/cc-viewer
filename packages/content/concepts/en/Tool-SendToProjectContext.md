# SendToProjectContext

Read what the `/send-to-project` command gathered about the current folder and the target project, so the session can act on it. Read-only, and only available in the turn where the command ran.

## When to Use

- In the turn triggered by `/send-to-project`, to see the collected folder/project context the user wants handed to another project

## Activation

- Command-gated: registered only for the turn in which the user ran `/send-to-project`; calling it elsewhere is refused.

## Parameters

- No required parameters; it returns the context the command already collected.

## Notes

- The content is returned once — capture what you need from the result instead of expecting to re-read it later in the session.
- It reads context, it does not send anything; the actual hand-off is performed by the command flow itself.

# ArtifactCheck

Check the preconditions for publishing an artifact (or a design-sync project) and report why publishing cannot proceed when they are not met.

## When to Use

- Before publishing, to confirm the session is eligible (plan, login, capability) instead of failing mid-publish
- Diagnosing a refused publish: the tool reports which precondition failed

## Activation

- Part of the artifact toolset; same gating as `Artifact`. Related flags `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` exist in the 2.1.346 binary; their exact mapping to this tool is not publicly documented.

## Parameters

- Described by the schema advertised in your session; expect the artifact URL or publish intent to check.

## Notes

- Exact behavior is inferred from binary evidence (permission-rule and token-accounting strings) — verify against your version before relying on details.
- A passing check does not publish anything; follow up with the `Artifact` tool itself.

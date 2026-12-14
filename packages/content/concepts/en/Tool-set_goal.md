# set_goal

Set a goal for the session: a stop-check condition that a separate evaluator verifies. Claude asks the user first, unless the user's own words already requested the goal.

## When to Use

- The user asks Claude to work until a verifiable condition holds ("keep going until the tests pass")
- A long autonomous run needs an objective completion criterion

## Activation

- Requires `/goal` to be available: workspace trust and hooks must be enabled; unavailable when `disableAllHooks` is true or `allowManagedHooksOnly` is set.
- Not usable inside agent (subagent) contexts.
- Renamed from `ProposeGoal` in recent versions (the SDK input type is still `ProposeGoalInput`); the name is lowercase snake_case.

## Parameters

- The goal/condition text and whether user approval is required — see the schema advertised in your session. Match the behavior documented for `ProposeGoal`, its predecessor.

## Notes

- The condition is checked by a separate evaluator, so phrase it objectively — "all tests pass" works, "the code is good" does not.
- Goals the user did not ask for require their approval before taking effect.
- Predecessor: [ProposeGoal](Tool-ProposeGoal.md) — the same session-goal mechanism under its previous name.

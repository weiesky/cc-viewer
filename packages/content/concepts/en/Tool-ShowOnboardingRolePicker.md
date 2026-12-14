# ShowOnboardingRolePicker

Render a clickable row of role-picker chips during Cowork onboarding, letting the user pick the role that shapes their onboarding flow.

## When to Use

- Only inside the Cowork onboarding flow, when the user must choose a role to continue

## Activation

- Session-gated to Cowork onboarding; the set of roles shown is defined by the client.
- Off in regular terminal sessions and everywhere else.

## Parameters

- Described by the schema advertised in your session; the role list itself comes from the client, not from the model.

## Notes

- This is a UI-rendering tool: its result is the user's chip selection, not data you fetch.
- Outside the onboarding flow it is not registered at all — do not expect it in a normal session.

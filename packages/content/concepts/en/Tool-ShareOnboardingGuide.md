# ShareOnboardingGuide

Upload the workspace's `ONBOARDING.md` and return a share link that teammates can open in Claude Code to start their own onboarding.

## When to Use

- During `/team-onboarding`, after the onboarding guide has been written or updated and the user wants to distribute it

## Activation

- Plan-gated: requires a claude.ai subscription on a Team or Enterprise plan.
- Called from the `/team-onboarding` flow; not generally available in other sessions.

## Parameters

- Described by the schema advertised in your session; typically the path to the onboarding document (default `ONBOARDING.md`).

## Notes

- The returned link is meant to be shared — treat the uploaded guide as team-visible content, not private notes.
- If the workspace has no `ONBOARDING.md` yet, write one first; the tool shares what exists.

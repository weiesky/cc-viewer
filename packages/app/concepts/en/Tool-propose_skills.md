# propose_skills

Show the user a review card of skills Claude proposes to save to their claude.ai account — typically skills the session just created or refined. The user picks which ones to keep.

## When to Use

- One or more skills were authored in the session and are ready to be saved to the user's account
- The user asked to persist a workflow as a reusable skill

## Activation

- Only in certain cloud sessions (e.g. cloud Cowork sessions); off in plain terminal sessions and on third-party providers.

## Parameters

- Described by the schema advertised in your session; expect a list of proposed skills (names and bodies) to render in the review card.

## Notes

- The tool name is lowercase snake_case — `propose_skills`, not `ProposeSkills`. Match the exact casing when referencing it.
- The card is a proposal: nothing is saved until the user accepts entries in it.

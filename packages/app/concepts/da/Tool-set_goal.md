# set_goal

Sæt et mål for sessionen: en betingelse for at stoppe, som en separat evaluator verificerer. Claude spørger brugeren først, medmindre brugerens egne ord allerede anmodede om målet.

## Hvornår skal den bruges

- Brugeren beder Claude om at arbejde, indtil en verificerbar betingelse holder ("bliv ved, indtil testene består")
- En lang autonom kørsel har brug for et objektivt færdiggørelseskriterium

## Aktivering

- Kræver, at `/goal` er tilgængelig: workspace-trust og hooks skal være aktiveret; utilgængelig, når `disableAllHooks` er true, eller `allowManagedHooksOnly` er sat.
- Kan ikke bruges i agent-kontekster (subagenter).
- Omdøbt fra `ProposeGoal` i nyere versioner (SDK-inputtypen er stadig `ProposeGoalInput`); navnet er lowercase snake_case.

## Parametre

- Målets/betingelsens tekst og hvorvidt brugergodkendelse er påkrævet — se det schema, der annonceres i din session. Følg den adfærd, der er dokumenteret for `ProposeGoal`, dets forgænger.

## Noter

- Betingelsen kontrolleres af en separat evaluator, så formuler den objektivt — "all tests pass" virker, "the code is good" gør ikke.
- Mål, som brugeren ikke bad om, kræver deres godkendelse, før de træder i kraft.
- Forgænger: [ProposeGoal](Tool-ProposeGoal.md) — den samme mekanisme for session-mål under sit tidligere navn.

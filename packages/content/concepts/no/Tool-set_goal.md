# set_goal

Sett et mål for sesjonen: en stoppbetingelse som en separat evaluator verifiserer. Claude spør brukeren først, med mindre brukerens egne ord allerede ba om målet.

## Når skal den brukes

- Brukeren ber Claude jobbe til en verifiserbar betingelse holder ("fortsett til testene passerer")
- En lang autonom kjøring trenger et objektivt fullføringskriterium

## Aktivering

- Krever at `/goal` er tilgjengelig: arbeidsområdetillit og hooks må være aktivert; utilgjengelig når `disableAllHooks` er true eller `allowManagedHooksOnly` er satt.
- Kan ikke brukes i agent-kontekster (subagenter).
- Omdøpt fra `ProposeGoal` i nyere versjoner (SDK-inndatatypen er fortsatt `ProposeGoalInput`); navnet er lowercase snake_case.

## Parametere

- Målets/betingelsens tekst og hvorvidt brukergodkjenning kreves — se skjemaet som annonseres i sesjonen din. Følg atferden som er dokumentert for `ProposeGoal`, forgjengeren.

## Notater

- Betingelsen kontrolleres av en separat evaluator, så formuler den objektivt — "all tests pass" virker, "the code is good" gjør det ikke.
- Mål brukeren ikke ba om, krever godkjenning før de trer i kraft.
- Forgjenger: [ProposeGoal](Tool-ProposeGoal.md) — den samme mekanismen for sesjonsmål under sitt tidligere navn.

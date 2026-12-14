# SubagentHandback

Lever en subagents endelige rapport til den samtale, der modtager dens resultat. I auto-tilstand er dette, hvordan en lokal subagent afleverer sin konklusion tilbage til forældresamtalen.

## Hvornår skal den bruges

- Inde i en subagent, der kører i auto-tilstand, når arbejdet er færdigt, og det endelige resumé skal nå den modtagende samtale

## Aktivering

- Slået til som standard i auto-tilstand for lokale subagenter startet via `Agent` (forks undtaget).
- Deaktivér med `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK`.
- Kræver Claude Code ≥ 2.1.271.

## Parametre

- Beskrives af det schema, der annonceres i din session; forvent et felt, der bærer den endelige rapport-/sammenfatningstekst.

## Noter

- Handback er *leveringstrinnet*, ikke ekstra arbejde: sammensæt den rapport, forælderen har brug for (konklusioner, filstier, forbehold), og aflevér den én gang.
- Subagenter startet som forks afleverer ikke tilbage — deres kontekst returnerer direkte til forælderen.

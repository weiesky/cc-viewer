# SubagentHandback

Lever en subagents sluttrapport til samtalen som mottar resultatet dens. I auto-modus er dette hvordan en lokal subagent leverer konklusjonen sin tilbake til foreldresamtalen.

## Når skal den brukes

- Inne i en subagent som kjører i auto-modus, når arbeidet er ferdig og sluttoppsummeringen må nå den mottakende samtalen

## Aktivering

- På som standard i auto-modus for lokale subagenter startet via `Agent` (forks unntatt).
- Deaktiver med `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK`.
- Krever Claude Code ≥ 2.1.271.

## Parametere

- Beskrives av skjemaet som annonseres i sesjonen din; forvent et felt som bærer sluttrapport-/oppsummeringsteksten.

## Notater

- Handback er *leveringssteget*, ikke ekstra arbeid: sett sammen rapporten forelderen trenger (konklusjoner, filstier, forbehold), og lever den tilbake én gang.
- Forkede subagenter leverer ikke tilbake — konteksten deres returnerer direkte til forelderen.

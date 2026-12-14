# ArtifactCheck

Sjekk forutsetningene for å publisere en artifact (eller et design-sync-prosjekt), og rapporter hvorfor publisering ikke kan fortsette når de ikke er oppfylt.

## Når skal den brukes

- Før publisering, for å bekrefte at sesjonen er kvalifisert (plan, innlogging, kapasitet) i stedet for å feile midt i publiseringen
- Diagnostisere en avvist publisering: verktøyet rapporterer hvilken forutsetning som feilet

## Aktivering

- En del av artifact-verktøysettet; samme tilgang som `Artifact`. Relaterte flagg `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` finnes i 2.1.346-binæren; deres nøyaktige tilknytning til dette verktøyet er ikke offentlig dokumentert.

## Parametere

- Beskrives av skjemaet som annonseres i sesjonen din; forvent artifactens URL eller publiseringshensikten som skal sjekkes.

## Notater

- Den nøyaktige atferden er utledet fra binære bevis (permission-rule- og token-accounting-strenger) — verifiser mot din versjon før du stoler på detaljene.
- En bestått sjekk publiserer ingenting; følg opp med selve `Artifact`-verktøyet.

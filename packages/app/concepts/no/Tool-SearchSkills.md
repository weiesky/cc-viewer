# SearchSkills

Søk etter nøkkelord i skill-katalogen på claude.ai for å finne skills brukeren kunne aktivere.

## Når skal den brukes

- Brukeren spør hvilke skills som finnes for en oppgave ("finnes det en skill for X?")
- Du vil anbefale en skill før du foreslår den via `SuggestSkills`

## Aktivering

- Bare i cloud-sesjoner eller Desktop-appen (de samme sesjonene som eksponerer `ListPlugins` / `ListSkills`).
- Ikke tilgjengelig hos tredjepartsleverandører eller i en vanlig terminalsesjon.

## Parametere

- `query` / `keywords` (valgfri): Søkeord for å filtrere katalogen. De nøyaktige feltnavnene beskrives av skjemaet som annonseres i sesjonen din.

## Eksempler

### Eksempel 1: Søk etter skills til kodegjennomgang

```
SearchSkills(query="code review")
```

## Notater

- Dette søker i *katalogen* over skills som kan legges til; bruk `ListSkills` for skills som allerede er aktivert i sesjonen.
- Kombiner med `SuggestSkills` for å vise et legg-til-kort for en skill du fant.

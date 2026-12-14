# SearchPlugins

Søk etter nøkkelord i plugin-katalogen på claude.ai for å finne plugins brukeren kunne installere.

## Når skal den brukes

- Brukeren spør hvilke plugins som finnes for et verktøy eller en arbeidsflyt ("finnes det en plugin for Slack?")
- Du vil anbefale en plugin før du viser et installasjonskort via `SuggestPluginInstall`

## Aktivering

- Bare i cloud-sesjoner eller Desktop-appen (de samme sesjonene som eksponerer `ListPlugins`).
- Ikke tilgjengelig hos tredjepartsleverandører eller i en vanlig terminalsesjon.

## Parametere

- `query` / `keywords` (valgfri): Søkeord for å filtrere katalogen. De nøyaktige feltnavnene beskrives av skjemaet som annonseres i sesjonen din.

## Eksempler

### Eksempel 1: Søk etter Slack-relaterte plugins

```
SearchPlugins(query="slack")
```

## Notater

- Dette søker i *katalogen*; bruk `ListPlugins` for plugins som allerede er aktivert.
- Kombiner med `SuggestPluginInstall` for å vise et installasjonskort for en plugin du fant.

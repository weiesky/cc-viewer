# SearchPlugins

Søg efter nøgleord i plugin-kataloget på claude.ai for at finde plugins, som brugeren kunne installere.

## Hvornår skal den bruges

- Brugeren spørger, hvilke plugins der findes til et værktøj eller en arbejdsgang ("findes der et plugin til Slack?")
- Du vil anbefale et plugin, før du viser et installationskort via `SuggestPluginInstall`

## Aktivering

- Kun i cloud-sessioner eller Desktop-appen (de samme sessioner, der eksponerer `ListPlugins`).
- Ikke tilgængelig hos tredjepartsudbydere eller i en almindelig terminalsession.

## Parametre

- `query` / `keywords` (valgfri): Søgetermer til at filtrere kataloget. De præcise feltnavne beskrives af det schema, der annonceres i din session.

## Eksempler

### Eksempel 1: Søg efter Slack-relaterede plugins

```
SearchPlugins(query="slack")
```

## Noter

- Dette søger i *kataloget*; brug `ListPlugins` til plugins, der allerede er aktiveret.
- Kombinér med `SuggestPluginInstall` for at vise et installationskort for et plugin, du har fundet.

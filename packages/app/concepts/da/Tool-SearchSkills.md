# SearchSkills

Søg efter nøgleord i skill-kataloget på claude.ai for at finde skills, som brugeren kunne aktivere.

## Hvornår skal den bruges

- Brugeren spørger, hvilke skills der findes til en opgave ("findes der en skill til X?")
- Du vil anbefale en skill, før du foreslår den via `SuggestSkills`

## Aktivering

- Kun i cloud-sessioner eller Desktop-appen (de samme sessioner, der eksponerer `ListPlugins` / `ListSkills`).
- Ikke tilgængelig hos tredjepartsudbydere eller i en almindelig terminalsession.

## Parametre

- `query` / `keywords` (valgfri): Søgetermer til at filtrere kataloget. De præcise feltnavne beskrives af det schema, der annonceres i din session.

## Eksempler

### Eksempel 1: Søg efter skills til kodegennemgang

```
SearchSkills(query="code review")
```

## Noter

- Dette søger i *kataloget* over skills, der kan tilføjes; brug `ListSkills` til de skills, der allerede er aktiveret i sessionen.
- Kombinér med `SuggestSkills` for at vise et tilføjelseskort for en skill, du har fundet.

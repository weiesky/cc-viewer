# DeferredToolPlaceholder

En reservert plassholder som holder utsatt verktøylasting aktiv. Beskrivelsen dens sier det rett ut: aldri kall dette verktøyet.

## Når skal den brukes

- Aldri. Den finnes slik at rammeverket kan holde den utsatte verktøymekanismen koblet opp; den utfører ingen brukerrettet funksjon.

## Aktivering

- Til stede når utsatt verktøylasting er aktiv — standarden, siden verktøysøk er på som standard.
- Ingen dedikert flagg; den forsvinner når verktøysøk er av.

## Parametere

- Ingen verdt å bruke — verktøyet er en plassholder og må ikke påkalles.

## Notater

- Hvis du trenger et utsatt verktøy, hent det ekte skjemaet med `ToolSearch` og kall det verktøyet — aldri ruter gjennom denne plassholderen.
- Å se dette navnet i en verktøyliste er normalt og forventet; det er en implementeringsdetalj ved utsatt lasting, ikke en kapasitet.

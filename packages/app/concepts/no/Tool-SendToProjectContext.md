# SendToProjectContext

Les hva `/send-to-project`-kommandoen samlet inn om gjeldende mappe og målprosjektet, slik at sesjonen kan handle på det. Skrivebeskyttet, og bare tilgjengelig i turen der kommandoen kjørte.

## Når skal den brukes

- I turen som `/send-to-project` utløser, for å se den innsamlede mappe-/prosjektkonteksten brukeren vil at skal overleveres til et annet prosjekt

## Aktivering

- Kommandostyrt: registrert bare for turen der brukeren kjørte `/send-to-project`; kall andre steder avvises.

## Parametere

- Ingen påkrevde parametere; den returnerer konteksten kommandoen allerede har samlet inn.

## Notater

- Innholdet returneres én gang — fang det du trenger fra resultatet i stedet for å forvente å kunne lese det på nytt senere i sesjonen.
- Den leser kontekst, den sender ingenting; selve overleveringen utføres av kommandoflyten.

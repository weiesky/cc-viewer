# OfferChromeSetup

Be brukeren installere Claude in Chrome-utvidelsen når en oppgave trenger en nettleser, men ingen er tilkoblet. Returnerer hvorvidt brukeren koblet til utvidelsen eller avslo.

## Når skal den brukes

- En oppgave krever nettleserkontroll (Claude in Chrome-utvidelsen), og ingen nettlesertilkobling oppdages

## Aktivering

- Betinget: tilbys i interaktive sesjoner når en nettleserkrevende oppgave oppstår og utvidelsen ikke oppdages — høyst én gang per sesjon.

## Parametere

- Ingen påkrevde parametere; tilbudsteksten og flyten er innebygd. Valgfrie felt beskrives av skjemaet som annonseres i sesjonen din.

## Notater

- Resultatet er `connected` eller `not_now` — respekter en avvisning og finn en ikke-nettleserbasert vei i stedet for å spørre igjen.
- Fordi det utløses høyst én gang per sesjon, bør du bare tilby det når en nettleser virkelig er påkrevd.

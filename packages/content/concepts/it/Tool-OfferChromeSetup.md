# OfferChromeSetup

Chiede all'utente di installare l'estensione Claude in Chrome quando un'attività richiede un browser ma nessuno è connesso. Restituisce se l'utente ha connesso l'estensione o ha rifiutato.

## Quando usare

- Un'attività richiede il controllo del browser (l'estensione Claude in Chrome) e non viene rilevata alcuna connessione browser

## Attivazione

- Condizionale: offerto nelle sessioni interattive quando sorge un'attività che richiede un browser e l'estensione non viene rilevata — al massimo una volta per sessione.

## Parametri

- Nessun parametro obbligatorio; il testo dell'offerta e il flusso sono integrati. I campi facoltativi sono descritti dallo schema pubblicizzato nella tua sessione.

## Note

- Il risultato è `connected` o `not_now` — rispetta un rifiuto e cerca un percorso senza browser invece di richiedere di nuovo.
- Poiché si attiva al massimo una volta per sessione, offrilo solo quando un browser è davvero necessario.

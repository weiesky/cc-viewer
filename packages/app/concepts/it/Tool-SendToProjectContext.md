# SendToProjectContext

Legge ciò che il comando `/send-to-project` ha raccolto sulla cartella corrente e sul progetto di destinazione, così la sessione può agire di conseguenza. In sola lettura, e disponibile solo nel turno in cui il comando è stato eseguito.

## Quando usare

- Nel turno attivato da `/send-to-project`, per vedere il contesto cartella/progetto raccolto che l'utente vuole consegnare a un altro progetto

## Attivazione

- Vincolato al comando: registrato solo per il turno in cui l'utente ha eseguito `/send-to-project`; chiamarlo altrove viene rifiutato.

## Parametri

- Nessun parametro obbligatorio; restituisce il contesto che il comando ha già raccolto.

## Note

- Il contenuto viene restituito una volta sola — cattura ciò che ti serve dal risultato invece di aspettarti di rileggerlo più tardi nella sessione.
- Legge contesto, non invia nulla; la consegna effettiva è eseguita dal flusso del comando stesso.

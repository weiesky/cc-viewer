# DeferredToolPlaceholder

Un segnaposto riservato che mantiene attivo il caricamento differito degli strumenti. La sua stessa descrizione lo dice chiaramente: non chiamare mai questo strumento.

## Quando usare

- Mai. Esiste perché l'harness possa mantenere cablato il meccanismo degli strumenti differiti; non svolge alcuna funzione rivolta all'utente.

## Attivazione

- Presente ogni volta che il caricamento differito degli strumenti è attivo — il default, poiché la ricerca degli strumenti è attiva per default.
- Nessun flag dedicato; scompare quando la ricerca degli strumenti è disattivata.

## Parametri

- Nessuno che valga la pena usare — lo strumento è un segnaposto e non deve essere invocato.

## Note

- Se hai bisogno di uno strumento differito, recupera il suo schema reale con `ToolSearch` e chiama quello strumento — non passare mai da questo segnaposto.
- Vedere questo nome in un elenco di strumenti è normale e previsto; è un dettaglio implementativo del caricamento differito, non una capacità.

# RefreshMcpTools

Interroga di nuovo gli elenchi di strumenti dei server MCP connessi e applica eventuali modifiche — strumenti che un server ha aggiunto, rimosso o rinominato dall'inizio della sessione.

## Quando usare

- Un server MCP è stato (ri)distribuito a metà sessione con un set di strumenti cambiato e hai bisogno delle nuove definizioni
- Gli strumenti di un server sembrano obsoleti — le chiamate falliscono con "strumento sconosciuto" o errori di parametri non aggiornati

## Attivazione

- Disattivato per default; richiede `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` e almeno un server MCP connesso.
- Richiede Claude Code ≥ 2.1.211.

## Parametri

- Nessun parametro obbligatorio; l'aggiornamento si applica ai server connessi. I campi facoltativi di delimitazione sono descritti dallo schema pubblicizzato nella tua sessione.

## Note

- L'aggiornamento rilegge le *definizioni* degli strumenti; non riconnette un server morto né riautentica credenziali scadute.
- Dopo un aggiornamento, gli schemi recuperati in precedenza possono essere obsoleti — richiama gli strumenti con le loro definizioni aggiornate.

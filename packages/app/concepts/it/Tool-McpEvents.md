# McpEvents

Elenca i tipi di evento offerti da un server MCP connesso e ne sottoscrive uno, così il server invia eventi alla sessione invece che tu interroghi i suoi strumenti.

## Quando usare

- Un server MCP pubblicizza eventi (modifiche ai file, messaggi, avanzamento) e vuoi reagire man mano che accadono
- Altrimenti interrogheresti in loop uno strumento MCP in attesa di un cambio di stato

## Attivazione

- Sperimentale e disattivato per default; condizionato dalla variabile d'ambiente `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS` (presente nel binario 2.1.346; non documentata pubblicamente).
- Richiede un server MCP connesso che esponga davvero tipi di evento.

## Parametri

- Descritti dallo schema pubblicizzato nella tua sessione; aspettati un modo per elencare i tipi di evento di un server e per sottoscrivere/annullare la sottoscrizione a uno scelto.

## Note

- Le sottoscrizioni consegnano gli eventi come notifiche di sessione; annulla la sottoscrizione quando la condizione che ti interessava è passata.
- Non tutti i server MCP offrono eventi — prima elenca, poi sottoscrivi, e ricadi sul polling quando l'elenco è vuoto.

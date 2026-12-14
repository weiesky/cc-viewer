# SubagentHandback

Consegna il rapporto finale di un sub agent alla conversazione che riceve il suo risultato. In modalità automatica è così che un sub agent locale restituisce la sua conclusione alla conversazione principale.

## Quando usare

- All'interno di un sub agent in esecuzione in modalità automatica, quando il suo lavoro è finito e il riepilogo finale deve raggiungere la conversazione ricevente

## Attivazione

- Attivo per default in modalità automatica per i sub agent locali avviati tramite `Agent` (fork esclusi).
- Disattivalo con `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK`.
- Richiede Claude Code ≥ 2.1.271.

## Parametri

- Descritti dallo schema pubblicizzato nella tua sessione; aspettati un campo che porta il testo del rapporto/riepilogo finale.

## Note

- Il handback è il passo di *consegna*, non lavoro aggiuntivo: componi il rapporto di cui la conversazione principale ha bisogno (conclusioni, percorsi di file, avvertenze) e consegnalo una volta.
- I sub agent forkati non fanno handback — il loro contesto torna direttamente alla conversazione principale.

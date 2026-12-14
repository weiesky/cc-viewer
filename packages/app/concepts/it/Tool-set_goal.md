# set_goal

Imposta un obiettivo per la sessione: una condizione di arresto verificata da un valutatore separato. Claude chiede prima all'utente, a meno che le parole dell'utente non abbiano già richiesto l'obiettivo.

## Quando usare

- L'utente chiede a Claude di lavorare finché non vale una condizione verificabile ("continua finché i test non passano")
- Una lunga esecuzione autonoma ha bisogno di un criterio di completamento obiettivo

## Attivazione

- Richiede che `/goal` sia disponibile: il workspace deve essere considerato affidabile e gli hook devono essere abilitati; non disponibile quando `disableAllHooks` è true o `allowManagedHooksOnly` è impostato.
- Non utilizzabile nei contesti agent (sub agent).
- Rinominato da `ProposeGoal` nelle versioni recenti (il tipo di input dell'SDK è ancora `ProposeGoalInput`); il nome è snake_case minuscolo.

## Parametri

- Il testo dell'obiettivo/della condizione e se è richiesta l'approvazione dell'utente — vedi lo schema pubblicizzato nella tua sessione. Segui il comportamento documentato per `ProposeGoal`, il suo predecessore.

## Note

- La condizione è verificata da un valutatore separato, quindi formulala in modo obiettivo — "tutti i test passano" funziona, "il codice è buono" no.
- Gli obiettivi che l'utente non ha richiesto necessitano della sua approvazione prima di avere effetto.
- Predecessore: [ProposeGoal](Tool-ProposeGoal.md) — lo stesso meccanismo di obiettivo di sessione sotto il suo nome precedente.

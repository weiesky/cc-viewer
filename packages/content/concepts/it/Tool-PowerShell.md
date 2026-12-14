# PowerShell

Esegue comandi PowerShell in modo nativo. È lo strumento shell principale su Windows e un'alternativa opt-in a `Bash` su Linux, macOS e WSL (richiede PowerShell 7+).

## Quando usare

- Eseguire comandi shell su Windows, dove PowerShell è l'ambiente nativo
- Script che si basano su cmdlet, oggetti o file `.ps1` di PowerShell
- **Non** per pipeline in stile Unix su macOS/Linux, a meno che tu non abbia esplicitamente scelto di usarlo — lì `Bash` resta il default

## Attivazione

- Windows senza Git Bash: attivato automaticamente.
- Windows con Git Bash: attivo per default per gli account claude.ai e Console.
- Linux, macOS, WSL: opt-in tramite `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`, e deve essere installato PowerShell 7 o versione successiva.

## Parametri

- `command` (stringa, obbligatorio): Il comando o script PowerShell da eseguire.
- Gli altri parametri (descrizione, timeout, esecuzione in background) seguono il modello dello strumento `Bash`; controlla lo schema pubblicizzato nella tua sessione.

## Note

- Output, codici di uscita ed esecuzione in background si comportano come nello strumento `Bash`, ma l'interprete è `pwsh`/`powershell` — quoting, escaping e separatori di percorso seguono le regole di PowerShell.
- Quando sono disponibili sia `Bash` che `PowerShell`, scegli quello che corrisponde al linguaggio dello script; non incapsulare una shell nell'altra.

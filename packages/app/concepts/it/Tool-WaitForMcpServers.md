# WaitForMcpServers

Attende i server MCP ancora in fase di connessione, così i loro strumenti diventano disponibili prima che tu proceda. Esiste per le sessioni in cui la ricerca degli strumenti è disabilitata — con la ricerca attiva, il caricamento differito gestisce già i server che arrivano in ritardo.

## Quando usare

- Una sessione con la ricerca degli strumenti disabilitata ha bisogno degli strumenti di un server MCP, e il server era ancora in connessione all'avvio della sessione
- Vuoi bloccare finché ogni connessione MCP in sospeso non si risolve, invece di fallire su uno strumento mancante

## Attivazione

- Presente solo quando la ricerca degli strumenti è disabilitata — la ricerca degli strumenti è attiva per default, quindi questo strumento compare nelle sessioni in cui `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` tiene spenta la ricerca o `ENABLE_TOOL_SEARCH` è impostato su off.
- Irrilevante quando non è configurato alcun server MCP.

## Parametri

- Nessun parametro obbligatorio. I campi facoltativi (come un timeout di attesa) sono descritti dallo schema pubblicizzato nella tua sessione.

## Note

- Con la ricerca degli strumenti attiva (il default), usa invece `ToolSearch` — gli strumenti differiti emergono su richiesta senza bloccare.
- Se un server non riesce a connettersi, attendere non lo risolve; controlla la configurazione del server e l'output di stato di `/mcp`.

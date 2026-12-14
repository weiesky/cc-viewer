# WaitForMcpServers

Wartet auf MCP-Server, die noch verbinden, damit ihre Tools verfügbar werden, bevor Sie fortfahren. Es existiert für Sitzungen, in denen die Tool-Suche deaktiviert ist — bei aktivierter Tool-Suche übernimmt das aufgeschobene Laden bereits spät eintreffende Server.

## Wann verwenden

- Eine Sitzung mit deaktivierter Tool-Suche benötigt die Tools eines MCP-Servers, und der Server war beim Sitzungsstart noch am Verbinden
- Sie möchten blockieren, bis alle ausstehenden MCP-Verbindungen abgeschlossen sind, statt an einem fehlenden Tool zu scheitern

## Aktivierung

- Nur vorhanden, wenn die Tool-Suche deaktiviert ist — die Tool-Suche ist standardmäßig aktiviert, daher erscheint dieses Tool in Sitzungen, in denen `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` die Tool-Suche ausgeschaltet hält oder `ENABLE_TOOL_SEARCH` auf off gesetzt ist.
- Irrelevant, wenn keine MCP-Server konfiguriert sind.

## Parameter

- Keine erforderlichen Parameter. Optionale Felder (z. B. ein Warte-Timeout) werden durch das in Ihrer Sitzung angekündigte Schema beschrieben.

## Hinweise

- Bei aktivierter Tool-Suche (Standard) stattdessen `ToolSearch` verwenden — aufgeschobene Tools erscheinen bei Bedarf, ohne zu blockieren.
- Wenn ein Server keine Verbindung herstellt, kann Warten das nicht beheben; prüfen Sie die Konfiguration des Servers und die Ausgabe von `/mcp`.

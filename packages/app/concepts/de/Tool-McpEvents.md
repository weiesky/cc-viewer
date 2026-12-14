# McpEvents

Listet die Ereignistypen eines verbundenen MCP-Servers auf und abonniert einen davon, sodass der Server Ereignisse an die Sitzung pusht, statt dass Sie seine Tools pollen.

## Wann verwenden

- Ein MCP-Server kündigt Ereignisse an (Dateiänderungen, Nachrichten, Fortschritt) und Sie möchten darauf reagieren, sobald sie eintreten
- Andernfalls würden Sie ein MCP-Tool in einer Schleife pollen, um auf eine Zustandsänderung zu warten

## Aktivierung

- Experimentell und standardmäßig deaktiviert; gesteuert über die Umgebungsvariable `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS` (in der 2.1.346-Binärdatei vorhanden; nicht öffentlich dokumentiert).
- Erfordert einen verbundenen MCP-Server, der tatsächlich Ereignistypen bereitstellt.

## Parameter

- Werden durch das in Ihrer Sitzung angekündigte Schema beschrieben; erwarten Sie eine Möglichkeit, die Ereignistypen eines Servers aufzulisten und einen gewählten zu abonnieren/deabonnieren.

## Hinweise

- Abonnements liefern Ereignisse als Sitzungsbenachrichtigungen; deabonnieren Sie, wenn die Sie interessierende Bedingung vorüber ist.
- Nicht jeder MCP-Server bietet Ereignisse — erst auflisten, dann abonnieren, und bei leerer Liste auf Polling zurückfallen.

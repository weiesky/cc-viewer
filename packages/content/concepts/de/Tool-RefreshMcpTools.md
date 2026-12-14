# RefreshMcpTools

Fragt die Tool-Listen der verbundenen MCP-Server erneut ab und übernimmt Änderungen — Tools, die ein Server seit dem Sitzungsstart hinzugefügt, entfernt oder umbenannt hat.

## Wann verwenden

- Ein MCP-Server wurde mitten in der Sitzung (neu) deployt, mit einem geänderten Tool-Set, und Sie benötigen die neuen Definitionen
- Die Tools eines Servers erscheinen veraltet — Aufrufe scheitern mit „unbekanntes Tool" oder veralteten Parameterfehlern

## Aktivierung

- Standardmäßig deaktiviert; erfordert `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` und mindestens einen verbundenen MCP-Server.
- Erfordert Claude Code ≥ 2.1.211.

## Parameter

- Keine erforderlichen Parameter; die Aktualisierung gilt für verbundene Server. Optionale Eingrenzungsfelder werden durch das in Ihrer Sitzung angekündigte Schema beschrieben.

## Hinweise

- Eine Aktualisierung liest Tool-*Definitionen* neu ein; sie verbindet keinen toten Server neu und authentifiziert keine abgelaufenen Anmeldedaten erneut.
- Nach einer Aktualisierung können zuvor abgerufene Schemas veraltet sein — rufen Sie Tools mit ihren aktualisierten Definitionen auf.

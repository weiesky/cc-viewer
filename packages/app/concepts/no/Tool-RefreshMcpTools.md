# RefreshMcpTools

Forespør verktøylistene til de tilkoblede MCP-serverne på nytt og bruk eventuelle endringer — verktøy en server har lagt til, fjernet eller gitt nytt navn siden sesjonen startet.

## Når skal den brukes

- En MCP-server ble (re)utrullet midt i sesjonen med et endret verktøysett, og du trenger de nye definisjonene
- En servers verktøy virker utdaterte — kall feiler med "unknown tool" eller utdaterte parameterfeil

## Aktivering

- Av som standard; krever `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` og minst én tilkoblet MCP-server.
- Krever Claude Code ≥ 2.1.211.

## Parametere

- Ingen påkrevde parametere; oppdateringen gjelder tilkoblede servere. Valgfrie avgrensningsfelt beskrives av skjemaet som annonseres i sesjonen din.

## Notater

- Oppdatering leser *definisjonene* av verktøy på nytt; den kobler ikke til en død server på nytt og re-autentiserer ikke utløpte påloggingsdetaljer.
- Etter en oppdatering kan tidligere hentede skjemaer være utdaterte — kall verktøy etter deres oppdaterte definisjoner.

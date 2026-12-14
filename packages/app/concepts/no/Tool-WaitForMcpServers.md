# WaitForMcpServers

Vent på MCP-servere som fortsatt kobler til, slik at verktøyene deres blir tilgjengelige før du fortsetter. Det finnes for sesjoner der verktøysøk er deaktivert — med verktøysøk på håndterer utsatt lasting allerede sene servere.

## Når skal den brukes

- En sesjon med verktøysøk deaktivert trenger verktøyene til en MCP-server, og serveren koblet fortsatt til da sesjonen startet
- Du vil blokkere til alle ventende MCP-tilkoblinger er avsluttet, i stedet for å feile på et manglende verktøy

## Aktivering

- Bare til stede når verktøysøk er deaktivert — verktøysøk er på som standard, så dette verktøyet vises i sesjoner der `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` holder verktøysøk av, eller `ENABLE_TOOL_SEARCH` er satt til off.
- Irrelevant når ingen MCP-servere er konfigurert.

## Parametere

- Ingen påkrevde parametere. Valgfrie felt (som en ventetidsgrense) beskrives av skjemaet som annonseres i sesjonen din.

## Notater

- Med verktøysøk på (standard) bruk `ToolSearch` i stedet — utsatte verktøy dukker opp ved behov uten å blokkere.
- Hvis en server ikke får koblet til, kan ikke venting fikse det; sjekk serverens konfigurasjon og `/mcp`-statusutdata.

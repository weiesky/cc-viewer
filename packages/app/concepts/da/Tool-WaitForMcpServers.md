# WaitForMcpServers

Vent på MCP-servere, der stadig forbinder, så deres værktøjer bliver tilgængelige, før du fortsætter. Det findes til sessioner, hvor værktøjssøgning er deaktiveret — med værktøjssøgning slået til håndterer udskudt indlæsning allerede sene servere.

## Hvornår skal den bruges

- En session med værktøjssøgning deaktiveret har brug for en MCP-servers værktøjer, og serveren var stadig ved at forbinde, da sessionen startede
- Du vil blokere, indtil alle ventende MCP-forbindelser er afsluttet, i stedet for at fejle på et manglende værktøj

## Aktivering

- Kun til stede, når værktøjssøgning er deaktiveret — værktøjssøgning er slået til som standard, så dette værktøj vises i sessioner, hvor `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` holder værktøjssøgning slået fra, eller `ENABLE_TOOL_SEARCH` er sat til off.
- Irrelevant, når ingen MCP-servere er konfigureret.

## Parametre

- Ingen påkrævede parametre. Valgfrie felter (såsom en ventetidsgrænse) beskrives af det schema, der annonceres i din session.

## Noter

- Med værktøjssøgning slået til (standarden) brug `ToolSearch` i stedet — udskudte værktøjer dukker op efter behov uden at blokere.
- Hvis en server ikke kan forbinde, kan ventetid ikke løse det; tjek serverens konfiguration og `/mcp`-statusoutputtet.

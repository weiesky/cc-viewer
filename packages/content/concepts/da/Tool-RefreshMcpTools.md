# RefreshMcpTools

Genforespørg de tilsluttede MCP-serveres værktøjsliste og anvend eventuelle ændringer — værktøjer, som en server har tilføjet, fjernet eller omdøbt siden sessionens start.

## Hvornår skal den bruges

- En MCP-server blev (gen)udrullet midt i sessionen med et ændret værktøjssæt, og du har brug for de nye definitioner
- En servers værktøjer virker forældede — kald fejler med "unknown tool" eller forældede parameterfejl

## Aktivering

- Slået fra som standard; kræver `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` og mindst én tilsluttet MCP-server.
- Kræver Claude Code ≥ 2.1.211.

## Parametre

- Ingen påkrævede parametre; opdateringen gælder tilsluttede servere. Valgfrie afgrænsningsfelter beskrives af det schema, der annonceres i din session.

## Noter

- Opdatering genlæser *definitionerne* af værktøjer; den genopretter ikke forbindelsen til en død server og genautentificerer ikke udløbne legitimationsoplysninger.
- Efter en opdatering kan tidligere hentede schemaer være forældede — kald værktøjer efter deres opdaterede definitioner.

# McpEvents

List de hændelsestyper, en tilsluttet MCP-server tilbyder, og abonnér på én, så serveren sender hændelser til sessionen, i stedet for at du poller dens værktøjer.

## Hvornår skal den bruges

- En MCP-server annoncerer hændelser (filændringer, beskeder, fremdrift), og du vil reagere på dem, efterhånden som de sker
- Du ville ellers polle et MCP-værktøj i en løkke og vente på en tilstandsændring

## Aktivering

- Eksperimentel og slået fra som standard; styret af miljøvariablen `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS` (findes i 2.1.346-binæren; ikke offentligt dokumenteret).
- Kræver en tilsluttet MCP-server, der faktisk eksponerer hændelsestyper.

## Parametre

- Beskrives af det schema, der annonceres i din session; forvent en måde at liste en servers hændelsestyper og at abonnere på eller afmelde en valgt.

## Noter

- Abonnementer leverer hændelser som sessionsnotifikationer; afmeld, når den tilstand, du var interesseret i, er passeret.
- Ikke alle MCP-servere tilbyder hændelser — list først, abonnér derefter, og fald tilbage til polling, når listen er tom.

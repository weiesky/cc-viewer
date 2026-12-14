# McpEvents

List hendelsestypene en tilkoblet MCP-server tilbyr, og abonner på én, slik at serveren sender hendelser til sesjonen i stedet for at du poller verktøyene sine.

## Når skal den brukes

- En MCP-server annonserer hendelser (filendringer, meldinger, fremdrift), og du vil reagere på dem etter hvert som de skjer
- Du ville ellers polle et MCP-verktøy i en løkke og vente på en tilstandsendring

## Aktivering

- Eksperimentell og av som standard; styrt av miljøvariabelen `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS` (finnes i 2.1.346-binæren; ikke offentlig dokumentert).
- Krever en tilkoblet MCP-server som faktisk eksponerer hendelsestyper.

## Parametere

- Beskrives av skjemaet som annonseres i sesjonen din; forvent en måte å liste en servers hendelsestyper på og å abonnere på eller avslutte abonnementet på en valgt.

## Notater

- Abonnementer leverer hendelser som sesjonsvarsler; avslutt abonnementet når tilstanden du brydde deg om er over.
- Ikke alle MCP-servere tilbyr hendelser — list først, abonner deretter, og fall tilbake til polling når listen er tom.

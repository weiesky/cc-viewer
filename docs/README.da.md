# CC-Viewer

🌐 **Websted og funktionsrundvisning: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — tilgængelig på 18 sprog.


Et Vibe Coding-værktøjssæt destilleret fra egen udviklingserfaring og bygget på Claude Code:

1. Hæv evneloftet: Kør /ultraPlan og /ultraReview lokalt, så din projektkode aldrig er fuldt eksponeret for Claudes cloud;
2. Multi-platform-understøttelse: Muliggør mobil programmering (i det lokale netværk); webversionen tilpasser sig forskellige scenarier, kan let indlejres i browserudvidelser og operativsystemets opdelte skærm, og leverer en native installer;
3. Fuldstændig logning: Tilbyder omfattende opfangelse og analyse af Claude Code-payloads — ideelt til logning, fejlfinding, læring, inspiration og reverse-engineering;
4. Læring og erfaringsudveksling: En lang række studiematerialer og udviklingserfaringer er samlet (se „?"-symbolerne overalt i systemet);
5. Native oplevelse bevaret: Udvider kun Claude Codes evner uden væsentlige ændringer i kernen — den native oplevelse bevares;
6. Tredjepartsmodeller understøttet: Kompatibel med deepseek-v4-\*, GLM 5.1, Kimi K2.6, med indbygget cc-switch-evne til hot-switching mellem tredjepartsværktøjer når som helst; hot-switch-dialogen understøtter også kilder pr. rolle — Main Agent, Sub-Agents og Teammates kan hver bruge en forskellig proxy-profil (standard: følg Main Agent); når Main Agent bruger det indbyggede Default med det officielle endpoint, forbliver rolletildeling skjult og inaktiv.

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

[English](../README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [Deutsch](./README.de.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Italiano](./README.it.md) | Dansk | [Polski](./README.pl.md) | [Русский](./README.ru.md) | [العربية](./README.ar.md) | [Norsk](./README.no.md) | [Português (Brasil)](./README.pt-BR.md) | [ไทย](./README.th.md) | [Türkçe](./README.tr.md) | [Українська](./README.uk.md)

## Config Convergence & Cloud Sync (design doc)

How local config maps to a cloud database and the cloud-sync model (cloud-authoritative, local read-only fallback) is described in [Config Convergence & Cloud-Sync Advisory](./config-cloud-sync.md) ([中文](./config-cloud-sync.zh.md)). This is a proposal, not yet implemented.

Reverse-proxy base URL (CCV_BASE_URL): [docs/base-url.md](./base-url.md) ([中文](./base-url.zh.md)) — serve cc-viewer under a public URL path prefix (Host allowlist, WS upgrades, share/QR links follow automatically).

Remote prompt injection (POST /api/remote-prompt): [docs/remote-prompt.md](./remote-prompt.md) ([中文](./remote-prompt.zh.md)) — let an external script/agent write a prompt into a running session by project / sessionId / instanceKey, queued (btw) or interrupting (force).
* **Assistant-text stream (SSE):** `GET /api/external/assistant-stream?session=<uuid>` or `?project=<name>` lets a third party subscribe to mainAgent assistant text in real time (history replay then live). See [Assistant stream](./assistant-stream.md) ([中文](./assistant-stream.zh.md)).
* **Create workspace:** `POST /api/workspaces/create` (the HTTP mirror of `ccv --cwd`) creates a folder `${projectName}` under the workspace base (`CCV_WORKSPACES_ROOT`, default `~/cc-viewer-workspaces`), registers it, and spawns a child with that folder as its cwd — create + open, broadcasting `workspace_started`. See [Create workspace](./workspace-create.md) ([中文](./workspace-create.zh.md)).

## Brug

### Forudsætninger

* Sørg for at have Node.js 22.19.0+ installeret; [Download og installation](https://nodejs.org)
* Sørg for at have Claude Code installeret; [Installationsvejledning](https://github.com/anthropics/claude-code)

### Installer ccv

#### Installation via npm

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### Installation via Homebrew (anbefales til macOS / Linux)

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # brug denne til opgradering — brug IKKE npm install -g til ccv installeret via brew
```

#### Installation via pnpm (global)

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # brug denne til opgradering — brug IKKE npm install -g til ccv installeret via pnpm
```

### Sådan starter du

ccv er en direkte erstatning for claude — alle argumenter videregives til claude, samtidig med at Web Viewer startes.

```bash
ccv                    # == claude (interaktiv tilstand)
```

Den kommando forfatteren bruger mest er:

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # ccv videregiver alle Claude Codes opstartsparametre — du kan kombinere dem som du vil
```

For at starte i en bestemt mappe — den oprettes, hvis den mangler — brug `--cwd`:

```bash
ccv --cwd my-project     # mkdir -p ./my-project, skift ind og start
```

Efter at programmeringstilstanden er startet, åbnes en webside automatisk.

cc-viewer findes også som native desktop-app: [Downloadside](https://github.com/weiesky/cc-viewer/releases)

### SDK-tilstand (headless, `ccv --sdk`)

`ccv --sdk` kører sessionen gennem Agent SDK i stedet for en interaktiv terminal — ingen primær PTY, beskeder sendes fra web-UI'et, og alt andet (sessionlogs, streaming typewriter-effekt, forbrugsstatistik) fungerer på samme måde som i terminaltilstand. Headeren viser stadig en **Terminal**-knap, men den åbner en uafhængig scratch-shell med flere faner (uden forbindelse til SDK-sessionen), ikke en projekt-PTY.

```bash
ccv --sdk                # headless-session; chat fra browseren
ccv --sdk -c             # fortsæt den seneste session
ccv --sdk --model sonnet # vælg en model
```

Godkendelser (Bash/Edit/Write/WebFetch/…) dukker op i browseren med allow / deny / allow-for-session, og `AskUserQuestion`/plan-prompter vises som modaler. Højrisikokommandoer som `rm -rf` (sletter filer) og `npm publish` er spærret som standard — selv med `--d`; kun den eksplicitte **fulde auto-godkendelse**-tilladelsestilstand ophæver denne spærring (beregnet til isolerede containere). Kræver pakken `@anthropic-ai/claude-agent-sdk` (medfølger cc-viewer); falder tilbage til terminaltilstand, hvis den ikke er tilgængelig.

### Opgradering til 1.7.0 (logformat v2)

Fra 1.7.0 gemmes logs i et format med én mappe pr. session (wire-format v2) i stedet for enkelte `.jsonl`-filer — cirka 90 % mindre diskplads. Eksisterende v1-`.jsonl`-filer bliver aldrig ændret eller slettet; logdialogen viser som standard v2-sessioner, og en lille post “Vis ældre (v1) logs” (vises, så længe der findes gamle filer) åbner en v1-visning, hvor de kan ses, migreres eller slettes. Ved opstart tilbyder cc-viewer migrering med ét klik, når der findes ældre logs (stærkt anbefalet, når du fortsætter en gammel samtale med `claude -c`, hvis første halvdel ligger i de gamle filer). Du kan også migrere fra terminalen:

```bash
ccv convert <project>   # migrér ét projekt
ccv convert --all       # migrér alle projekter
ccv verify <v1-file>    # kontrollér en v1-fil mod dens konverterede sessioner
```

Hvis en session ikke består golden-verifikationen, holdes den tilbage i `sessions-quarantine/` til inspektion i stedet for at få hele migreringen til at mislykkes – de øvrige sessioner migreres stadig.

### Logger-tilstand

Hvis du stadig foretrækker det native claude-værktøj eller VS Code-udvidelsen, skal du bruge denne tilstand.

I denne tilstand starter `claude`

automatisk en logningsproces, der registrerer anmodningslogs til mapper pr. session under \~/.claude/cc-viewer/*yourproject*/sessions/ (wire-format v2)

Start logger-tilstand:

```bash
ccv -logger
```

Når konsollen ikke kan udskrive den specifikke port, er den første standardport 127.0.0.1:7008. Ved flere samtidige instanser bruges fortløbende porte som 7009, 7010.

Afinstaller logger-tilstand:

```bash
ccv --uninstall
```

### Fejlfinding (Troubleshooting)

Hvis du støder på opstartsproblemer, er her den ultimative fejlfindingstilgang:
Trin 1: Åbn Claude Code i en hvilken som helst mappe;
Trin 2: Giv Claude Code følgende instruks:

```
Jeg har installeret npm-pakken cc-viewer, men efter at have kørt ccv virker det stadig ikke korrekt. Tjek cli.js og findcc.js i cc-viewer og tilpas dem til den lokale Claude Code-udrulning baseret på det specifikke miljø. Hold ændringerne så begrænsede som muligt til findcc.js.
```

At lade Claude Code selv diagnosticere problemet er mere effektivt end at spørge nogen eller læse dokumentation!

Når instruktionen ovenfor er fuldført, opdateres findcc.js. Hvis dit projekt ofte kræver lokal udrulning eller forket kode ofte skal løse installationsproblemer, så behold blot denne fil. Næste gang kan du bare kopiere den. I øjeblikket bliver mange projekter og virksomheder, der bruger Claude Code, ikke udrullet på Mac, men i serverhostede miljøer, så forfatteren har separeret findcc.js for at gøre det lettere at følge cc-viewers kildekodeopdateringer fremover.

Bemærk: Denne applikation er i konflikt med claude-code-switch og claude-code-router, da der er et proxy-konkurrenceproblem, så sørg for at deaktivere claude-code-switch og claude-code-router, når du bruger cc-viewer — inden i cc-viewer leveres en proxy-hot-update-funktion som tilsvarende erstatning.

### Andre hjælpekommandoer

Se:

```bash
ccv -h
```

### Silent-tilstand (Silent Mode)

Som standard kører `ccv` i silent-tilstand, når den indpakker `claude`, hvilket holder dit terminaloutput rent og i overensstemmelse med den native oplevelse. Alle logs opsamles i baggrunden og kan vises på `http://localhost:7008`.

Efter konfiguration bruger du `claude`-kommandoen som normalt. Besøg `http://localhost:7008` for at få adgang til overvågningsgrænsefladen.

## Funktioner

### Planlagte opgaver

Åbn **Planlagte opgaver** fra (+)-menuen (chat-inputlinjen eller terminalværktøjslinjen) for at køre en prompt efter en tidsplan: en forudindstilling (hver time/dagligt/hverdage/ugentligt), et brugerdefineret 5-felters cron eller et engangstidspunkt. En opgave injicerer prompten i den aktuelle session eller starter en ny isoleret headless-session (kun SDK-tilstand). Opgaver gemmes pr. projekt og planlægges i serverens tidszone med et lille jitter; en krydsproces-fillås forhindrer dobbeltkørsel, og efter genstart eller dvale indhentes den seneste missede kørsel inden for 7 dage. Du kan **Køre nu**, pause/genoptage, slette og se de seneste 20 kørsler. Bemærk: en opgave kører kun, mens `ccv` kører. Opgavens prompt genbruger UltraPlan-inputpanelet: vælg en ekspert-skabelonfane (som standard »Tom skabelon«, uden indpakning) og indsæt/upload vedhæftninger — indpakning og stier sammensættes først ved udførelse.

### Programmeringstilstand

Efter start med ccv kan du se:

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

Du kan se code diffs direkte efter redigering:

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

Selvom du manuelt kan åbne filer og kode, anbefales manuel programmering ikke — det er gammeldags kodning!

### Mobil programmering

Du kan endda scanne en QR-kode for at programmere fra din mobile enhed:

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

Opfyld din forestilling om mobil programmering. Der er også en plugin-mekanisme — hvis du har brug for tilpasninger til dine programmeringsvaner, kan du holde dig opdateret om kommende plugin-hook-opdateringer.

### Modelspecifikke systemprompter

Modalen **Rediger systemprompt** (hamburgermenu → Rediger systemprompt) er opdelt i faner:

* Fanen **Standard**: skriver `CC_SYSTEM.md` (overskriv) eller `CC_APPEND_SYSTEM.md` (tilføj) i arbejdsområdet, injiceret ved næste ccv-start.
* **Modelfaner**: tilføj en model ved navn (`opus`, `Gemini3`, …) med omfanget **Global** (`~/.claude/cc-viewer/system_prompt/`) eller **Arbejdsområde** (`<project>/system_prompt/`); hver fane har sin egen Tilføj/Overskriv-kontakt og forhåndsvisning. Match fastlåser først modelfamilien i det udledte model-ID (navnet skal passe til familien; store/små bogstaver og et leverandørpræfiks som `vendor/` ignoreres); versionen bruges kun til at rangordne poster inden for en familie og blokerer aldrig et match — `opus` matcher `claude-opus-4-8[1m]`, og en `deepseek-v4-flash`-post gælder også for `vendor/DeepSeek-V4.1-Flash-1017`. Arbejdsområde slår globalt, det længste navn vinder, og en matchet post erstatter fuldstændigt standardfilerne.
* **Indbyggede presets**: tilpassede system-prompter, dybt tilpasset model-familierne Kimi, DeepSeek, Qwen og GLM — injiceres automatisk, når den udledte model matcher, og ingen af dine poster matcher (dine filer vinder altid). Deaktivering via × på fanen.
* Systemteksten følger hot-switch af hovedmodellen midt i en session, fastfrosset pr. (session, model) (KV-cache genopbygges kun én gang ved skiftet). Gemmes en fane tom, slettes posten. `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` deaktiverer al automatisk injektion, `CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` kun følgen under sessionen.

### Logger-tilstand (Se komplette Claude Code-sessioner)

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* Opfanger alle API-anmodninger fra Claude Code i realtid og sikrer rå tekst — ikke redigerede logs (dette er vigtigt!!!)
* Identificerer og mærker automatisk Main Agent- og Sub Agent-anmodninger (undertyper: Plan, Search, Bash)
* MainAgent-anmodninger understøtter Body Diff JSON og viser sammenklappede forskelle fra den foregående MainAgent-anmodning (kun ændrede/nye felter)
* Hver anmodning viser inline Token-forbrugsstatistik (input/output-Tokens, cache-oprettelse/-læsning, hitrate)
* Kompatibel med Claude Code Router (CCR) og andre proxy-scenarier — falder tilbage til mønstermatchning af API-stier

<a href="https://www.star-history.com/?repos=weiesky%2Fcc-viewer&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&theme=dark&legend=top-left" />

    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left" />

    ![Star History Chart](https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left)
  </picture>
</a>

## Licens

MIT

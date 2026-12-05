# CC-Viewer

🌐 **Nettsted og funksjonsomvisning: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — tilgjengelig på 18 språk.


Et Vibe Coding-verktøysett destillert fra egen utviklingserfaring og bygget på Claude Code:

1. Hev evnetaket: Kjør /ultraPlan og /ultraReview lokalt, slik at prosjektkoden din aldri er fullt eksponert for Claudes sky;
2. Flerplattform-støtte: Muliggjør mobil programmering (i det lokale nettverket); webversjonen tilpasser seg ulike scenarier, kan enkelt bygges inn i nettleserutvidelser og operativsystemets delte skjerm, og leveres med en native installasjonspakke;
3. Fullstendig logging: Tilbyr omfattende opphenting og analyse av Claude Code-payloads — ideelt for logging, feilsøking, læring, inspirasjon og reverse-engineering;
4. Læring og erfaringsdeling: En rekke studiemateriell og utviklingserfaringer er samlet (se „?"-symbolene rundt om i systemet);
5. Native opplevelse bevart: Utvider kun Claude Codes evner uten vesentlige endringer i kjernen — den native opplevelsen er bevart;
6. Tredjepartsmodeller støttet: Kompatibel med deepseek-v4-\*, GLM 5.1, Kimi K2.6, med innebygd cc-switch-evne for hot-switching mellom tredjepartsverktøy når som helst; hot-switch-dialogen støtter også kilder per rolle — Main Agent, Sub-Agents og Teammates kan hver bruke en egen proxy-profil (standard: følg Main Agent); når Main Agent bruker den innebygde Default med det offisielle endepunktet, forblir rolletildeling skjult og inaktiv.

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

[English](../README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [Deutsch](./README.de.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Italiano](./README.it.md) | [Dansk](./README.da.md) | [Polski](./README.pl.md) | [Русский](./README.ru.md) | [العربية](./README.ar.md) | Norsk | [Português (Brasil)](./README.pt-BR.md) | [ไทย](./README.th.md) | [Türkçe](./README.tr.md) | [Українська](./README.uk.md)

## Config Convergence & Cloud Sync (design doc)

How local config maps to a cloud database and the cloud-sync model (cloud-authoritative, local read-only fallback) is described in [Config Convergence & Cloud-Sync Advisory](./config-cloud-sync.md) ([中文](./config-cloud-sync.zh.md)). This is a proposal, not yet implemented.

Reverse-proxy base URL (CCV_BASE_URL): [docs/base-url.md](./base-url.md) ([中文](./base-url.zh.md)) — serve cc-viewer under a public URL path prefix (Host allowlist, WS upgrades, share/QR links follow automatically).

Remote prompt injection (POST /api/remote-prompt): [docs/remote-prompt.md](./remote-prompt.md) ([中文](./remote-prompt.zh.md)) — let an external script/agent write a prompt into a running session by project / sessionId / instanceKey, queued (btw) or interrupting (force).
* **Assistant-text stream (SSE):** `GET /api/external/assistant-stream?session=<uuid>` or `?project=<name>` lets a third party subscribe to mainAgent assistant text in real time (history replay then live). See [Assistant stream](./assistant-stream.md) ([中文](./assistant-stream.zh.md)).
* **Create workspace:** `POST /api/workspaces/create` (the HTTP mirror of `ccv --cwd`) creates a folder `${projectName}` under the workspace base (`CCV_WORKSPACES_ROOT`, default `~/cc-viewer-workspaces`), registers it, and spawns a child with that folder as its cwd — create + open, broadcasting `workspace_started`. See [Create workspace](./workspace-create.md) ([中文](./workspace-create.zh.md)).

## Bruk

### Forutsetninger

* Sørg for at Node.js 22.19.0+ er installert; [Last ned og installer](https://nodejs.org)
* Sørg for at Claude Code er installert; [Installasjonsveiledning](https://github.com/anthropics/claude-code)

### Installer ccv

#### Installasjon via npm

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### Installasjon via Homebrew (anbefalt for macOS / Linux)

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # bruk denne for oppgradering — bruk IKKE npm install -g for ccv installert via brew
```

#### Installasjon via pnpm (global)

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # bruk denne for oppgradering — bruk IKKE npm install -g for ccv installert via pnpm
```

### Slik starter du

ccv er en direkte erstatning for claude — alle argumenter sendes videre til claude, samtidig som Web Viewer startes.

```bash
ccv                    # == claude (interaktiv modus)
```

Kommandoen forfatteren bruker mest er:

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # ccv sender videre alle Claude Codes oppstartsparametere — du kan kombinere dem som du vil
```

For å starte i en bestemt mappe — den opprettes hvis den mangler — bruk `--cwd`:

```bash
ccv --cwd my-project     # mkdir -p ./my-project, bytt inn i den og start
```

Etter at programmeringsmodusen er startet, åpnes en nettside automatisk.

cc-viewer kommer også som native desktop-app: [Nedlastingsside](https://github.com/weiesky/cc-viewer/releases)

### SDK-modus (headless, `ccv --sdk`)

`ccv --sdk` kjører økten gjennom Agent SDK i stedet for en interaktiv terminal — uten hoved-PTY, meldinger sendes fra nettgrensesnittet, og alt annet (øktslogger, strømmende skrivemaskineffekt, bruksstatistikk) fungerer på samme måte som i terminalmodus. Toppteksten viser fortsatt en **Terminal**-knapp, men den åpner et uavhengig skrape-skall med flere faner (uten tilknytning til SDK-økten), ikke en prosjekt-PTY.

```bash
ccv --sdk                # headless-økt; chat fra nettleseren
ccv --sdk -c             # fortsett den siste økten
ccv --sdk --model sonnet # velg en modell
```

Godkjenninger (Bash/Edit/Write/WebFetch/…) dukker opp i nettleseren med allow / deny / allow-for-session, og `AskUserQuestion`/plan-forespørsler vises som modaler. Høyrisikokommandoer som `rm -rf` (sletter filer) og `npm publish` er sperret som standard — selv med `--d`; kun det eksplisitte tillatelsesnivået **Full auto-godkjenning** opphever denne sperren (ment for isolerte containere). Krever pakken `@anthropic-ai/claude-agent-sdk` (bundlet med cc-viewer); faller tilbake til terminalmodus hvis den ikke er tilgjengelig.

### Oppgradering til 1.7.0 (loggformat v2)

Fra 1.7.0 lagres logger i et format med én mappe per økt (wire-format v2) i stedet for enkeltstående `.jsonl`-filer — omtrent 90 % mindre diskplass. Eksisterende v1-`.jsonl`-filer blir aldri endret eller slettet; loggdialogen viser v2-økter som standard, og en liten oppføring “Vis eldre (v1) logger” (vises så lenge det finnes gamle filer) åpner en v1-visning der de kan vises, migreres eller slettes. Ved oppstart tilbyr cc-viewer migrering med ett klikk når eldre logger blir funnet (sterkt anbefalt når du fortsetter en gammel samtale med `claude -c`, der første halvdel ligger i de gamle filene). Du kan også migrere fra terminalen:

```bash
ccv convert <project>   # migrer ett prosjekt
ccv convert --all       # migrer alle prosjekter
ccv verify <v1-file>    # sjekk en v1-fil mot dens konverterte økter
```

Hvis en økt ikke består golden-verifiseringen, holdes den tilbake i `sessions-quarantine/` for inspeksjon i stedet for at hele migreringen mislykkes – de øvrige øktene migreres fortsatt.

### Logger-modus

Hvis du fortsatt foretrekker det native claude-verktøyet eller VS Code-utvidelsen, bruker du denne modusen.

I denne modusen starter `claude`

automatisk en loggprosess som registrerer forespørselslogger til mapper per økt under \~/.claude/cc-viewer/*yourproject*/sessions/ (wire-format v2)

Start logger-modus:

```bash
ccv -logger
```

Når konsollet ikke kan skrive ut den spesifikke porten, er den første standardporten 127.0.0.1:7008. Ved flere samtidige instanser brukes fortløpende porter som 7009, 7010.

Avinstaller logger-modus:

```bash
ccv --uninstall
```

### Feilsøking (Troubleshooting)

Hvis du støter på oppstartsproblemer, er her den ultimate feilsøkingstilnærmingen:
Trinn 1: Åpne Claude Code i en hvilken som helst mappe;
Trinn 2: Gi Claude Code følgende instruks:

```
Jeg har installert npm-pakken cc-viewer, men etter å ha kjørt ccv fungerer det fortsatt ikke som det skal. Sjekk cli.js og findcc.js i cc-viewer og tilpass dem til den lokale Claude Code-utrullingen basert på det spesifikke miljøet. Hold endringene så begrenset som mulig til findcc.js.
```

Å la Claude Code diagnostisere problemet selv er mer effektivt enn å spørre noen eller lese dokumentasjon!

Når instruksjonen ovenfor er fullført, oppdateres findcc.js. Hvis prosjektet ditt ofte krever lokal utrulling eller forket kode ofte må løse installasjonsproblemer, bare behold denne filen. Neste gang kan du bare kopiere den. I dag er det mange prosjekter og selskaper som bruker Claude Code som ikke ruller ut på Mac, men i serverhostede miljøer, så forfatteren har separert findcc.js for å gjøre det lettere å spore cc-viewers kildekodeoppdateringer fremover.

Merk: Denne applikasjonen er i konflikt med claude-code-switch og claude-code-router, da det er et proxy-konkurranseproblem, så sørg for å deaktivere claude-code-switch og claude-code-router når du bruker cc-viewer — inne i cc-viewer leveres en proxy-hot-update-funksjon som tilsvarende erstatning.

### Andre hjelpekommandoer

Se:

```bash
ccv -h
```

### Silent-modus (Silent Mode)

Som standard kjører `ccv` i silent-modus når den pakker inn `claude`, og holder terminalutgangen din ren og i samsvar med den native opplevelsen. Alle logger fanges opp i bakgrunnen og kan ses på `http://localhost:7008`.

Etter konfigurasjon bruker du `claude`-kommandoen som normalt. Besøk `http://localhost:7008` for å få tilgang til overvåkingsgrensesnittet.

## Funksjoner

### Planlagte oppgaver

Åpne **Planlagte oppgaver** fra (+)-menyen (chat-inndatafeltet eller terminalverktøylinjen) for å kjøre en prompt på en tidsplan: en forhåndsinnstilling (hver time/daglig/ukedager/ukentlig), en egendefinert 5-felts cron eller et engangstidspunkt. En oppgave injiserer prompten i den gjeldende økten eller starter en ny isolert headless-økt (kun SDK-modus). Oppgaver lagres per prosjekt og planlegges i serverens tidssone med et lite jitter; en kryssprosess-fillås forhindrer dobbeltkjøring, og etter omstart eller dvale hentes den siste missede kjøringen innen 7 dager. Du kan **Kjøre nå**, pause/gjenoppta, slette og se de siste 20 kjøringene. Merk: en oppgave kjører bare mens `ccv` kjører. Oppgavens prompt gjenbruker UltraPlan-inndatapanelet: velg en ekspertmalfane («Tom mal» som standard, uten innpakning) og lim inn/last opp vedlegg — innpakning og stier settes sammen ved kjøretid.

### Programmeringsmodus

Etter oppstart med ccv kan du se:

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

Du kan se code diffs direkte etter redigering:

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

Selv om du manuelt kan åpne filer og kode, anbefales ikke manuell programmering — det er gammeldags koding!

### Mobil programmering

Du kan til og med skanne en QR-kode for å programmere fra mobilenheten din:

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

Oppfyll din forestilling om mobil programmering. Det finnes også en plugin-mekanisme — hvis du trenger tilpasninger til programmeringsvanene dine, kan du holde deg oppdatert om kommende plugin-hook-oppdateringer.

### Modellspesifikke systemprompter

Modalen **Rediger systemprompt** (hamburgermeny → Rediger systemprompt) er delt inn i faner:

* Fanen **Standard**: skriver `CC_SYSTEM.md` (overskriv) eller `CC_APPEND_SYSTEM.md` (legg til) i arbeidsområdet, injisert ved neste ccv-oppstart.
* **Modellfaner**: legg til en modell ved navn (`opus`, `Gemini3`, …) med omfanget **Global** (`~/.claude/cc-viewer/system_prompt/`) eller **Arbeidsområde** (`<project>/system_prompt/`); hver fane har sin egen Legg til/Overskriv-bryter og forhåndsvisning. Treff låser først modellfamilien i den utledede modell-ID-en (navnet må samsvare med familien; store/små bokstaver og et leverandørprefiks som `vendor/` ignoreres); versjonen brukes bare til å rangere oppføringer innen en familie og blokkerer aldri et treff — `opus` matcher `claude-opus-4-8[1m]`, og en `deepseek-v4-flash`-oppføring gjelder også for `vendor/DeepSeek-V4.1-Flash-1017`. Arbeidsområde slår globalt, det lengste navnet vinner, og en matchet oppføring erstatter standardfilene fullstendig.
* **Innebygde forhåndsinnstillinger**: tilpassede system-prompter, dypt tilpasset modellfamiliene Kimi, DeepSeek, Qwen og GLM — injiseres automatisk når den utledede modellen matcher og ingen av dine oppføringer matcher (dine filer vinner alltid). Deaktivering via × på fanen.
* Systemteksten følger hotswitch av hovedmodellen midt i en økt, festet per (økt, modell) (KV-cache brytes bare én gang ved byttet). Lagres en fane tom, slettes oppføringen. `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` deaktiverer all automatisk injeksjon, `CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` bare oppfølgingen i løpet av økten.

### Logger-modus (Se komplette Claude Code-økter)

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* Fanger alle API-forespørsler fra Claude Code i sanntid og sikrer råtekst — ikke redigerte logger (dette er viktig!!!)
* Identifiserer og merker automatisk Main Agent- og Sub Agent-forespørsler (undertyper: Plan, Search, Bash)
* MainAgent-forespørsler støtter Body Diff JSON og viser sammenklappede forskjeller fra forrige MainAgent-forespørsel (kun endrede/nye felter)
* Hver forespørsel viser inline Token-bruksstatistikk (input/output-Tokens, cache-opprettelse/-lesing, treffrate)
* Kompatibel med Claude Code Router (CCR) og andre proxy-scenarier — faller tilbake til mønstermatching av API-stier

<a href="https://www.star-history.com/?repos=weiesky%2Fcc-viewer&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&theme=dark&legend=top-left" />

    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left" />

    ![Star History Chart](https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left)
  </picture>
</a>

## Lisens

MIT

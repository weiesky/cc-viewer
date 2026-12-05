# CC-Viewer

🌐 **Sito web e tour delle funzionalità: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — disponibile in 18 lingue.


Un toolkit Vibe Coding distillato dall'esperienza di sviluppo personale, costruito su Claude Code:

1. Elevare il limite delle capacità: esegui /ultraPlan e /ultraReview localmente, in modo che il codice del tuo progetto non debba mai essere completamente esposto al cloud di Claude;
2. Compatibilità multipiattaforma: consente la programmazione mobile (all'interno della LAN); la versione web si adatta a vari scenari, facile da incorporare in estensioni del browser e viste suddivise del sistema operativo, e fornisce un installatore nativo;
3. Registrazione completa: offre capacità complete di intercettazione e analisi del payload di Claude Code, ideale per la registrazione, l'analisi dei problemi, l'apprendimento, l'ispirazione e il reverse engineering;
4. Apprendimento ed esperienza condivisi: sono stati accumulati numerosi materiali di studio ed esperienze di sviluppo (vedi le icone "?" in tutto il sistema);
5. Esperienza nativa preservata: estende solo le capacità di Claude Code, senza modifiche sostanziali al kernel, mantenendo l'esperienza nativa;
6. Supporto per modelli di terze parti: compatibile con deepseek-v4-\*, GLM 5.1, Kimi K2.6, con la capacità cc-switch integrata per commutare a caldo tra strumenti di terze parti in qualsiasi momento. La finestra di commutazione a caldo supporta anche sorgenti per ruolo — Main Agent, Sub-Agents e Teammates possono ciascuno usare un profilo proxy diverso (predefinito: seguire il Main Agent); quando il Main Agent usa il Default integrato con l'endpoint ufficiale, l'assegnazione dei ruoli resta nascosta e dormiente.

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

[English](../README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [Deutsch](./README.de.md) | [Español](./README.es.md) | [Français](./README.fr.md) | Italiano | [Dansk](./README.da.md) | [Polski](./README.pl.md) | [Русский](./README.ru.md) | [العربية](./README.ar.md) | [Norsk](./README.no.md) | [Português (Brasil)](./README.pt-BR.md) | [ไทย](./README.th.md) | [Türkçe](./README.tr.md) | [Українська](./README.uk.md)

## Config Convergence & Cloud Sync (design doc)

How local config maps to a cloud database and the cloud-sync model (cloud-authoritative, local read-only fallback) is described in [Config Convergence & Cloud-Sync Advisory](./config-cloud-sync.md) ([中文](./config-cloud-sync.zh.md)). This is a proposal, not yet implemented.

Reverse-proxy base URL (CCV_BASE_URL): [docs/base-url.md](./base-url.md) ([中文](./base-url.zh.md)) — serve cc-viewer under a public URL path prefix (Host allowlist, WS upgrades, share/QR links follow automatically).

Remote prompt injection (POST /api/remote-prompt): [docs/remote-prompt.md](./remote-prompt.md) ([中文](./remote-prompt.zh.md)) — let an external script/agent write a prompt into a running session by project / sessionId / instanceKey, queued (btw) or interrupting (force).
* **Assistant-text stream (SSE):** `GET /api/external/assistant-stream?session=<uuid>` or `?project=<name>` lets a third party subscribe to mainAgent assistant text in real time (history replay then live). See [Assistant stream](./assistant-stream.md) ([中文](./assistant-stream.zh.md)).
* **Create workspace:** `POST /api/workspaces/create` (the HTTP mirror of `ccv --cwd`) creates a folder `${projectName}` under the workspace base (`CCV_WORKSPACES_ROOT`, default `~/cc-viewer-workspaces`), registers it, and spawns a child with that folder as its cwd — create + open, broadcasting `workspace_started`. See [Create workspace](./workspace-create.md) ([中文](./workspace-create.zh.md)).

## Utilizzo

### Prerequisiti

* Assicurati di aver installato Node.js 22.19.0+; [Scarica e installa](https://nodejs.org)
* Assicurati di aver installato Claude Code; [Tutorial di installazione](https://github.com/anthropics/claude-code)

### Installare ccv

#### Installazione tramite npm

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### Installazione tramite Homebrew (consigliato per macOS / Linux)

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # per gli aggiornamenti — NON usare npm install -g con le installazioni brew
```

#### Installazione tramite pnpm (globale)

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # per gli aggiornamenti — NON usare npm install -g con le installazioni pnpm
```

### Avvio

ccv è un sostituto diretto di claude — tutti gli argomenti vengono trasmessi a claude mentre viene avviato il Web Viewer.

```bash
ccv                    # == claude (modalità interattiva)
```

Il comando che l'autore stesso utilizza più spesso è:

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # ccv trasmette tutti i parametri di avvio di Claude Code — puoi combinarli come preferisci
```

Per avviare in una cartella specifica — creata se mancante — usa `--cwd`:

```bash
ccv --cwd my-project     # mkdir -p ./my-project, entra e avvia
```

Dopo l'avvio in modalità programmazione, si aprirà automaticamente una pagina web.

cc-viewer è anche distribuito come applicazione desktop nativa: [Pagina di download](https://github.com/weiesky/cc-viewer/releases)

### Modalità SDK (headless, `ccv --sdk`)

`ccv --sdk` esegue la sessione tramite l'Agent SDK invece di un terminale interattivo — nessun PTY principale; i messaggi vengono inviati dall'interfaccia web e tutto il resto (log di sessione, effetto macchina da scrivere in streaming, statistiche di utilizzo) funziona come in modalità terminale. L'intestazione espone comunque un pulsante **Terminale**, ma apre una shell scratch autonoma a più schede (estranea alla sessione SDK), non un PTY di progetto.

```bash
ccv --sdk                # sessione headless; chatta dal browser
ccv --sdk -c             # continua la sessione più recente
ccv --sdk --model sonnet # scegli un modello
```

Le approvazioni (Bash/Edit/Write/WebFetch/…) compaiono nel browser con consenti / nega / consenti per la sessione, e le richieste `AskUserQuestion` / di piano appaiono come modali. I comandi ad alto rischio come `rm -rf` (elimina file) e `npm publish` sono bloccati per impostazione predefinita — anche con `--d`; solo il livello di permesso esplicito **Auto-approvazione totale** rimuove questo blocco (pensato per container isolati). Richiede il pacchetto `@anthropic-ai/claude-agent-sdk` (incluso con cc-viewer); in caso contrario, ripiega sulla modalità terminale.

### Aggiornamento a 1.7.0 (formato log v2)

Dalla versione 1.7.0, i log vengono archiviati in un formato a directory per sessione (wire-format v2) anziché in singoli file `.jsonl` — con un'occupazione su disco inferiore di circa il 90%. I file `.jsonl` v1 esistenti non vengono mai modificati né eliminati; la finestra di dialogo dei log elenca per impostazione predefinita le sessioni v2 e una piccola voce “Mostra log legacy (v1)” (visibile finché esistono vecchi file) apre una vista v1 in cui possono essere visualizzati, migrati o eliminati. All'avvio, cc-viewer offre una migrazione con un clic quando vengono rilevati log legacy (fortemente consigliata quando si prosegue una vecchia conversazione con `claude -c`, la cui prima metà risiede nei vecchi file). Puoi anche migrare dal terminale:

```bash
ccv convert <project>   # migra un singolo progetto
ccv convert --all       # migra tutti i progetti
ccv verify <v1-file>    # confronta un file v1 con le sue sessioni convertite
```

Se una sessione non supera la verifica golden, viene trattenuta in `sessions-quarantine/` per l'ispezione anziché far fallire l'intera migrazione: le altre sessioni vengono comunque migrate.

### Modalità Logger

Se preferisci ancora lo strumento nativo claude o l'estensione VS Code, usa questa modalità.

In questa modalità, l'avvio di `claude`

avvierà automaticamente un processo di registrazione che salva i log delle richieste in directory per sessione sotto \~/.claude/cc-viewer/*yourproject*/sessions/ (wire-format v2)

Abilitare la modalità logger:

```bash
ccv -logger
```

Quando la console non può stampare la porta specifica, la prima porta predefinita è 127.0.0.1:7008. Le istanze multiple utilizzano porte sequenziali come 7009, 7010.

Disinstallare la modalità logger:

```bash
ccv --uninstall
```

### Risoluzione dei problemi (Troubleshooting)

Se riscontri problemi all'avvio di cc-viewer, ecco l'approccio definitivo per la risoluzione dei problemi:
Passo 1: Apri Claude Code in qualsiasi directory.
Passo 2: Dai a Claude Code la seguente istruzione:

```
Ho installato il pacchetto npm cc-viewer, ma dopo aver eseguito ccv ancora non funziona correttamente. Controlla cli.js e findcc.js di cc-viewer e adattali al deployment locale di Claude Code in base all'ambiente specifico. Mantieni l'ambito delle modifiche il più possibile limitato a findcc.js.
```

Lasciare che Claude Code diagnostichi il problema da solo è più efficace che chiedere a chiunque o leggere qualsiasi documentazione!

Una volta completata l'istruzione precedente, findcc.js verrà aggiornato. Se il tuo progetto richiede frequentemente un deployment locale, o se il codice forkato deve spesso risolvere problemi di installazione, mantenere questo file ti permette semplicemente di copiarlo la volta successiva. Al momento, molti progetti e aziende che utilizzano Claude Code non distribuiscono su Mac ma in ambienti ospitati lato server, quindi l'autore ha separato il file findcc.js per facilitare il tracciamento degli aggiornamenti del codice sorgente di cc-viewer in futuro.

Nota: questa applicazione entra in conflitto con claude-code-switch e claude-code-router a causa della concorrenza del proxy, quindi quando la usi assicurati di chiudere claude-code-switch e claude-code-router. cc-viewer include una capacità di aggiornamento a caldo del proxy come sostituto equivalente.

### Altri comandi ausiliari

Consulta:

```bash
ccv -h
```

### Modalità silenziosa (Silent Mode)

Per impostazione predefinita, `ccv` viene eseguito in modalità silenziosa quando avvolge `claude`, mantenendo l'output del terminale pulito e coerente con l'esperienza nativa. Tutti i log vengono catturati in background e possono essere visualizzati su `http://localhost:7008`.

Una volta configurato, usa il comando `claude` normalmente. Visita `http://localhost:7008` per accedere all'interfaccia di monitoraggio.

## Funzionalità

### Attività pianificate

Apri **Attività pianificate** dal menu (+) (barra di input della chat o barra degli strumenti del terminale) per eseguire un prompt secondo una pianificazione: un preset (orario/giornaliero/giorni feriali/settimanale), un cron personalizzato a 5 campi o un orario singolo. Un'attività inserisce il prompt nella sessione corrente o avvia una nuova sessione headless isolata (solo modalità SDK). Le attività sono memorizzate per progetto e pianificate nel fuso orario del server con un piccolo jitter; un lock di file tra processi evita doppie esecuzioni e, dopo un riavvio o una sospensione, l'esecuzione mancata più recente viene recuperata entro 7 giorni. Puoi **Eseguire ora**, mettere in pausa/riprendere, eliminare e vedere le ultime 20 esecuzioni. Nota: un'attività viene eseguita solo mentre `ccv` è in esecuzione. Il prompt del task riutilizza il pannello di input UltraPlan: scegli una scheda modello esperto (predefinita «Modello vuoto», senza wrapper) e incolla/carica allegati — wrapper e percorsi vengono assemblati al momento dell'esecuzione.

### Modalità Programmazione

Dopo l'avvio con ccv, puoi vedere:

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

Puoi vedere le differenze di codice direttamente dopo la modifica:

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

Anche se puoi aprire file e codificare manualmente, la programmazione manuale non è consigliata — è programmazione all'antica!

### Programmazione mobile

Puoi persino scansionare un codice QR per programmare dal tuo dispositivo mobile:

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

Realizza la tua immaginazione della programmazione mobile. C'è anche un meccanismo di plugin — se hai bisogno di personalizzare in base alle tue abitudini di codifica, tieni d'occhio gli aggiornamenti degli hook dei plugin.

### Prompt di sistema per modello

La finestra modale **Modifica prompt di sistema** (menu hamburger → Modifica prompt di sistema) è organizzata in schede:

* Scheda **Predefinito**: scrive `CC_SYSTEM.md` (sovrascrivi) o `CC_APPEND_SYSTEM.md` (aggiungi) nell'area di lavoro, iniettato al successivo avvio di ccv.
* **Schede modello**: aggiungi un modello per nome (`opus`, `Gemini3`, …) con ambito **Globale** (`~/.claude/cc-viewer/system_prompt/`) o **Area di lavoro** (`<project>/system_prompt/`); ogni scheda ha il proprio interruttore Aggiungi/Sovrascrivi e anteprima. La corrispondenza fissa prima la famiglia del modello nell'ID risolto (il nome deve corrispondere alla famiglia, ignorando maiuscole e qualsiasi prefisso del fornitore come `vendor/`); la versione serve solo a ordinare le voci all'interno di una famiglia e non blocca mai la corrispondenza — `opus` corrisponde a `claude-opus-4-8[1m]`, e una voce `deepseek-v4-flash` si applica anche a `vendor/DeepSeek-V4.1-Flash-1017`. L'area di lavoro prevale sul globale, vince il nome più lungo, una voce corrispondente sostituisce completamente i file predefiniti.
* **Preset integrati**: system prompt ottimizzati, profondamente adattati alle famiglie di modelli Kimi, DeepSeek, Qwen e GLM — iniettati automaticamente quando il modello risolto corrisponde e nessuna tua voce corrisponde (i tuoi file vincono sempre). Disattivazione dalla × della scheda.
* Il testo di sistema segue gli hot-switch del modello principale a metà sessione, fissato per (sessione, modello) (KV-cache invalidata solo una volta al cambio). Salvare una scheda vuota elimina la voce. `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` disabilita ogni iniezione automatica, `CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` solo il seguito durante la sessione.

### Modalità Logger (Visualizzare sessioni complete di Claude Code)

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* Cattura tutte le richieste API di Claude Code in tempo reale, garantendo il testo grezzo — non log censurati (questo è importante!!!)
* Identifica ed etichetta automaticamente le richieste Main Agent e Sub Agent (sottotipi: Plan, Search, Bash)
* Le richieste MainAgent supportano Body Diff JSON, mostrando le differenze ripiegate rispetto alla precedente richiesta MainAgent (solo campi modificati/nuovi)
* Ogni richiesta mostra le statistiche di utilizzo dei Token in linea (Token di input/output, creazione/lettura cache, tasso di successo)
* Compatibile con Claude Code Router (CCR) e altri scenari di proxy — ricorre al pattern del percorso API

<a href="https://www.star-history.com/?repos=weiesky%2Fcc-viewer&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&theme=dark&legend=top-left" />

    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left" />

    ![Star History Chart](https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left)
  </picture>
</a>

## License

MIT

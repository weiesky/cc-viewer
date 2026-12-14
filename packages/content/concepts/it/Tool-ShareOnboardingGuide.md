# ShareOnboardingGuide

Carica il `ONBOARDING.md` del workspace e restituisce un link di condivisione che i compagni di team possono aprire in Claude Code per avviare il proprio onboarding.

## Quando usare

- Durante `/team-onboarding`, dopo che la guida all'onboarding è stata scritta o aggiornata e l'utente vuole distribuirla

## Attivazione

- Vincolato al piano: richiede un abbonamento claude.ai su un piano Team o Enterprise.
- Chiamato dal flusso `/team-onboarding`; non è generalmente disponibile in altre sessioni.

## Parametri

- Descritti dallo schema pubblicizzato nella tua sessione; tipicamente il percorso del documento di onboarding (default `ONBOARDING.md`).

## Note

- Il link restituito è pensato per essere condiviso — tratta la guida caricata come contenuto visibile al team, non come note private.
- Se il workspace non ha ancora un `ONBOARDING.md`, scrivine prima uno; lo strumento condivide ciò che esiste.

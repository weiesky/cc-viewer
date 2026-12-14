# ArtifactCheck

Verifica le precondizioni per pubblicare un artifact (o un progetto design-sync) e segnala perché la pubblicazione non può procedere quando non sono soddisfatte.

## Quando usare

- Prima di pubblicare, per confermare che la sessione è idonea (piano, login, capacità) invece di fallire a metà pubblicazione
- Diagnosticare una pubblicazione rifiutata: lo strumento segnala quale precondizione è fallita

## Attivazione

- Parte del toolset degli artifact; stesso vincolo di `Artifact`. I flag correlati `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` esistono nel binario 2.1.346; la loro esatta mappatura su questo strumento non è documentata pubblicamente.

## Parametri

- Descritti dallo schema pubblicizzato nella tua sessione; aspettati l'URL dell'artifact o l'intento di pubblicazione da verificare.

## Note

- Il comportamento esatto è dedotto da evidenze nel binario (stringhe di regole di permesso e di contabilità dei token) — verificalo rispetto alla tua versione prima di affidarti ai dettagli.
- Un controllo superato non pubblica nulla; prosegui con lo strumento `Artifact` stesso.

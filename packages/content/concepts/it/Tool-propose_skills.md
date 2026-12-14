# propose_skills

Mostra all'utente una scheda di revisione delle skill che Claude propone di salvare nel suo account claude.ai — tipicamente skill appena create o rifinite dalla sessione. L'utente sceglie quali tenere.

## Quando usare

- Una o più skill sono state scritte nella sessione e sono pronte per essere salvate nell'account dell'utente
- L'utente ha chiesto di persistere un workflow come skill riutilizzabile

## Attivazione

- Solo in certe sessioni cloud (es. sessioni Cowork cloud); disattivato nelle semplici sessioni di terminale e su provider di terze parti.

## Parametri

- Descritti dallo schema pubblicizzato nella tua sessione; aspettati un elenco di skill proposte (nomi e corpi) da mostrare nella scheda di revisione.

## Note

- Il nome dello strumento è snake_case minuscolo — `propose_skills`, non `ProposeSkills`. Rispetta l'esatta distinzione tra maiuscole e minuscole quando lo citi.
- La scheda è una proposta: nulla viene salvato finché l'utente non accetta voci al suo interno.

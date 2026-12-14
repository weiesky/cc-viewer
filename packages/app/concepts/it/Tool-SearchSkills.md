# SearchSkills

Cerca per parola chiave nel catalogo di skill di claude.ai le skill che l'utente potrebbe abilitare.

## Quando usare

- L'utente chiede quali skill esistono per un'attività ("c'è una skill per X?")
- Vuoi consigliare una skill prima di suggerirla tramite `SuggestSkills`

## Attivazione

- Solo nelle sessioni cloud o nell'app Desktop (le stesse sessioni che espongono `ListPlugins` / `ListSkills`).
- Non disponibile su provider di terze parti né in una semplice sessione di terminale.

## Parametri

- `query` / `keywords` (facoltativo): Termini di ricerca per filtrare il catalogo. I nomi esatti dei campi sono descritti dallo schema pubblicizzato nella tua sessione.

## Esempi

### Esempio 1: Cercare skill relative alla revisione

```
SearchSkills(query="code review")
```

## Note

- Cerca nel *catalogo* delle skill aggiungibili; usa `ListSkills` per le skill già abilitate nella sessione.
- Abbinalo a `SuggestSkills` per mostrare una scheda di aggiunta per una skill che hai trovato.

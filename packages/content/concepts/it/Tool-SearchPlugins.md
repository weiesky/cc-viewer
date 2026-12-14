# SearchPlugins

Cerca per parola chiave nel catalogo di plugin di claude.ai per trovare plugin che l'utente potrebbe installare.

## Quando usare

- L'utente chiede quali plugin esistono per uno strumento o un workflow ("c'è un plugin per Slack?")
- Vuoi consigliare un plugin prima di mostrare una scheda di installazione tramite `SuggestPluginInstall`

## Attivazione

- Solo nelle sessioni cloud o nell'app Desktop (le stesse sessioni che espongono `ListPlugins`).
- Non disponibile su provider di terze parti né in una semplice sessione di terminale.

## Parametri

- `query` / `keywords` (facoltativo): Termini di ricerca per filtrare il catalogo. I nomi esatti dei campi sono descritti dallo schema pubblicizzato nella tua sessione.

## Esempi

### Esempio 1: Cercare plugin relativi a Slack

```
SearchPlugins(query="slack")
```

## Note

- Cerca nel *catalogo*; usa `ListPlugins` per i plugin già abilitati.
- Abbinalo a `SuggestPluginInstall` per mostrare una scheda di installazione per un plugin che hai trovato.

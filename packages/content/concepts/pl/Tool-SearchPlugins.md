# SearchPlugins

Przeszukaj katalog wtyczek claude.ai według słowa kluczowego, aby znaleźć wtyczki, które użytkownik mógłby zainstalować.

## Kiedy używać

- Użytkownik pyta, jakie wtyczki istnieją do narzędzia lub przepływu pracy ("czy jest wtyczka do Slacka?")
- Chcesz polecić wtyczkę, zanim wyrenderujesz kartę instalacji przez `SuggestPluginInstall`

## Aktywacja

- Tylko w sesjach chmurowych lub w aplikacji Desktop (tych samych sesjach, które udostępniają `ListPlugins`).
- Niedostępne u dostawców zewnętrznych ani w zwykłej sesji terminala.

## Parametry

- `query` / `keywords` (opcjonalnie): Terminy wyszukiwania do filtrowania katalogu. Dokładne nazwy pól opisuje schemat wskazywany w twojej sesji.

## Przykłady

### Przykład 1: Wyszukiwanie wtyczek związanych ze Slackiem

```
SearchPlugins(query="slack")
```

## Uwagi

- To przeszukuje *katalog*; użyj `ListPlugins` dla już włączonych wtyczek.
- Połącz z `SuggestPluginInstall`, aby wyrenderować kartę instalacji znalezionej wtyczki.

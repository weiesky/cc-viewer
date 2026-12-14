# SearchSkills

Przeszukaj katalog skilli claude.ai w poszukiwaniu skilli, które użytkownik mógłby włączyć, według słowa kluczowego.

## Kiedy używać

- Użytkownik pyta, jakie skille istnieją do danego zadania ("czy jest skill do X?")
- Chcesz polecić skill, zanim zasugerujesz go przez `SuggestSkills`

## Aktywacja

- Tylko w sesjach chmurowych lub w aplikacji Desktop (tych samych sesjach, które udostępniają `ListPlugins` / `ListSkills`).
- Niedostępne u dostawców zewnętrznych ani w zwykłej sesji terminala.

## Parametry

- `query` / `keywords` (opcjonalnie): Terminy wyszukiwania do filtrowania katalogu. Dokładne nazwy pól opisuje schemat wskazywany w twojej sesji.

## Przykłady

### Przykład 1: Wyszukiwanie skilli związanych z przeglądem kodu

```
SearchSkills(query="code review")
```

## Uwagi

- To przeszukuje *katalog* skilli możliwych do dodania; użyj `ListSkills` dla skilli już włączonych w sesji.
- Połącz z `SuggestSkills`, aby wyrenderować kartę dodania znalezionego skilla.

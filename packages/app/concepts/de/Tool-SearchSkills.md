# SearchSkills

Durchsucht den claude.ai-Skill-Katalog nach Skills, die der Benutzer aktivieren könnte, per Stichwort.

## Wann verwenden

- Der Benutzer fragt, welche Skills es für eine Aufgabe gibt („Gibt es einen Skill für X?")
- Sie möchten einen Skill empfehlen, bevor Sie ihn über `SuggestSkills` vorschlagen

## Aktivierung

- Nur in Cloud-Sitzungen oder der Desktop-App (dieselben Sitzungen, die `ListPlugins` / `ListSkills` bereitstellen).
- Nicht verfügbar bei Drittanbietern oder in einer einfachen Terminal-Sitzung.

## Parameter

- `query` / `keywords` (optional): Suchbegriffe zum Filtern des Katalogs. Die genauen Feldnamen werden durch das in Ihrer Sitzung angekündigte Schema beschrieben.

## Beispiele

### Beispiel 1: Nach reviewbezogenen Skills suchen

```
SearchSkills(query="code review")
```

## Hinweise

- Dies durchsucht den *Katalog* hinzufügbarer Skills; verwenden Sie `ListSkills` für die bereits in der Sitzung aktivierten Skills.
- Kombinieren Sie es mit `SuggestSkills`, um eine Hinzufügen-Karte für einen gefundenen Skill zu rendern.

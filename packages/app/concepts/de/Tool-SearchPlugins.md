# SearchPlugins

Durchsucht den claude.ai-Plugin-Katalog per Stichwort, um Plugins zu finden, die der Benutzer installieren könnte.

## Wann verwenden

- Der Benutzer fragt, welche Plugins es für ein Tool oder einen Workflow gibt („Gibt es ein Plugin für Slack?")
- Sie möchten ein Plugin empfehlen, bevor Sie über `SuggestPluginInstall` eine Installationskarte rendern

## Aktivierung

- Nur in Cloud-Sitzungen oder der Desktop-App (dieselben Sitzungen, die `ListPlugins` bereitstellen).
- Nicht verfügbar bei Drittanbietern oder in einer einfachen Terminal-Sitzung.

## Parameter

- `query` / `keywords` (optional): Suchbegriffe zum Filtern des Katalogs. Die genauen Feldnamen werden durch das in Ihrer Sitzung angekündigte Schema beschrieben.

## Beispiele

### Beispiel 1: Nach Slack-bezogenen Plugins suchen

```
SearchPlugins(query="slack")
```

## Hinweise

- Dies durchsucht den *Katalog*; verwenden Sie `ListPlugins` für bereits aktivierte Plugins.
- Kombinieren Sie es mit `SuggestPluginInstall`, um eine Installationskarte für ein gefundenes Plugin zu rendern.

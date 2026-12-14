# ArtifactCheck

Prüft die Voraussetzungen für das Veröffentlichen eines Artifacts (oder eines Design-Sync-Projekts) und meldet, warum die Veröffentlichung nicht fortgesetzt werden kann, wenn sie nicht erfüllt sind.

## Wann verwenden

- Vor dem Veröffentlichen, um zu bestätigen, dass die Sitzung berechtigt ist (Plan, Login, Fähigkeit), statt mitten im Veröffentlichen zu scheitern
- Diagnose einer abgelehnten Veröffentlichung: Das Tool meldet, welche Voraussetzung fehlgeschlagen ist

## Aktivierung

- Teil des Artifact-Toolsets; gleiches Gating wie `Artifact`. Verwandte Flags `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` existieren in der 2.1.346-Binärdatei; ihre genaue Zuordnung zu diesem Tool ist nicht öffentlich dokumentiert.

## Parameter

- Werden durch das in Ihrer Sitzung angekündigte Schema beschrieben; erwarten Sie die Artifact-URL oder die Veröffentlichungsabsicht zur Prüfung.

## Hinweise

- Das genaue Verhalten ist aus Binärbeweisen abgeleitet (Berechtigungsregel- und Token-Abrechnungszeichenketten) — verifizieren Sie es anhand Ihrer Version, bevor Sie sich auf Details verlassen.
- Eine bestandene Prüfung veröffentlicht nichts; fahren Sie mit dem `Artifact`-Tool selbst fort.

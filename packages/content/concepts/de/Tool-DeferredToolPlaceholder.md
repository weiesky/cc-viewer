# DeferredToolPlaceholder

Ein reservierter Platzhalter, der das aufgeschobene Laden von Tools aktiv hält. Seine eigene Beschreibung sagt es deutlich: Dieses Tool niemals aufrufen.

## Wann verwenden

- Niemals. Es existiert, damit der Harness den Mechanismus für aufgeschobene Tools verdrahtet halten kann; es erfüllt keine benutzerseitige Funktion.

## Aktivierung

- Vorhanden, wann immer das aufgeschobene Laden von Tools aktiv ist — der Standard, da die Tool-Suche standardmäßig aktiviert ist.
- Kein eigenes Flag; es verschwindet, wenn die Tool-Suche aus ist.

## Parameter

- Keine, die zu verwenden wären — das Tool ist ein Platzhalter und darf nicht aufgerufen werden.

## Hinweise

- Wenn Sie ein aufgeschobenes Tool benötigen, rufen Sie sein echtes Schema mit `ToolSearch` ab und rufen Sie dieses Tool auf — niemals über diesen Platzhalter gehen.
- Diesen Namen in einer Tool-Liste zu sehen, ist normal und erwartet; es ist ein Implementierungsdetail des aufgeschobenen Ladens, keine Fähigkeit.

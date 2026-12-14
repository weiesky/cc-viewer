# SendToProjectContext

Liest, was der Befehl `/send-to-project` über den aktuellen Ordner und das Zielprojekt gesammelt hat, damit die Sitzung darauf reagieren kann. Schreibgeschützt und nur in dem Turn verfügbar, in dem der Befehl lief.

## Wann verwenden

- In dem durch `/send-to-project` ausgelösten Turn, um den gesammelten Ordner-/Projektkontext zu sehen, den der Benutzer an ein anderes Projekt übergeben möchte

## Aktivierung

- Befehlsgebunden: nur für den Turn registriert, in dem der Benutzer `/send-to-project` ausgeführt hat; Aufrufe anderswo werden abgelehnt.

## Parameter

- Keine erforderlichen Parameter; es gibt den Kontext zurück, den der Befehl bereits gesammelt hat.

## Hinweise

- Der Inhalt wird einmal zurückgegeben — erfassen Sie aus dem Ergebnis, was Sie brauchen, statt zu erwarten, es später in der Sitzung erneut zu lesen.
- Es liest Kontext, es sendet nichts; die eigentliche Übergabe erfolgt durch den Befehlsablauf selbst.

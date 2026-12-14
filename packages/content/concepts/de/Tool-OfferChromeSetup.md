# OfferChromeSetup

Bittet den Benutzer, die Claude in Chrome-Erweiterung zu installieren, wenn eine Aufgabe einen Browser erfordert, aber keiner verbunden ist. Gibt zurück, ob der Benutzer die Erweiterung verbunden oder abgelehnt hat.

## Wann verwenden

- Eine Aufgabe erfordert Browser-Steuerung (die Claude in Chrome-Erweiterung) und es wird keine Browser-Verbindung erkannt

## Aktivierung

- Bedingt: wird in interaktiven Sitzungen angeboten, wenn eine browserpflichtige Aufgabe auftritt und die Erweiterung nicht erkannt wird — höchstens einmal pro Sitzung.

## Parameter

- Keine erforderlichen Parameter; Angebotstext und Ablauf sind eingebaut. Optionale Felder werden durch das in Ihrer Sitzung angekündigte Schema beschrieben.

## Hinweise

- Das Ergebnis ist `connected` oder `not_now` — respektieren Sie eine Ablehnung und suchen Sie einen Nicht-Browser-Weg, statt erneut zu fragen.
- Da es höchstens einmal pro Sitzung ausgelöst wird, bieten Sie es nur an, wenn ein Browser tatsächlich erforderlich ist.

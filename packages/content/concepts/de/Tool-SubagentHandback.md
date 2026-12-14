# SubagentHandback

Liefert den Abschlussbericht eines Sub-Agenten an die Unterhaltung, die sein Ergebnis erhält. Im Auto-Modus gibt ein lokaler Sub-Agent so seine Schlussfolgerung an die übergeordnete Unterhaltung zurück.

## Wann verwenden

- Innerhalb eines Sub-Agenten, der im Auto-Modus läuft, wenn seine Arbeit erledigt ist und die abschließende Zusammenfassung die empfangende Unterhaltung erreichen muss

## Aktivierung

- Standardmäßig aktiviert im Auto-Modus für lokale Sub-Agenten, die über `Agent` gestartet werden (Forks ausgenommen).
- Deaktivieren mit `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK`.
- Erfordert Claude Code ≥ 2.1.271.

## Parameter

- Werden durch das in Ihrer Sitzung angekündigte Schema beschrieben; erwarten Sie ein Feld, das den Text des Abschlussberichts/der Zusammenfassung trägt.

## Hinweise

- Handback ist der *Übergabe*-Schritt, keine zusätzliche Arbeit: Verfassen Sie den Bericht, den die übergeordnete Unterhaltung braucht (Schlussfolgerungen, Dateipfade, Vorbehalte), und übergeben Sie ihn einmal.
- Geforkte Sub-Agenten geben nichts zurück — ihr Kontext kehrt direkt zur übergeordneten Unterhaltung zurück.

# propose_skills

Zeigt dem Benutzer eine Überprüfungskarte von Skills, die Claude zum Speichern im claude.ai-Konto vorschlägt — typischerweise Skills, die die Sitzung gerade erstellt oder verfeinert hat. Der Benutzer wählt aus, welche behalten werden.

## Wann verwenden

- Ein oder mehrere Skills wurden in der Sitzung verfasst und sind bereit, im Konto des Benutzers gespeichert zu werden
- Der Benutzer bat darum, einen Workflow als wiederverwendbaren Skill zu persistieren

## Aktivierung

- Nur in bestimmten Cloud-Sitzungen (z. B. Cloud-Cowork-Sitzungen); deaktiviert in einfachen Terminal-Sitzungen und bei Drittanbietern.

## Parameter

- Werden durch das in Ihrer Sitzung angekündigte Schema beschrieben; erwarten Sie eine Liste vorgeschlagener Skills (Namen und Inhalte), die in der Überprüfungskarte gerendert wird.

## Hinweise

- Der Tool-Name ist kleingeschriebenes Snake_case — `propose_skills`, nicht `ProposeSkills`. Achten Sie beim Verweisen auf die exakte Schreibweise.
- Die Karte ist ein Vorschlag: Nichts wird gespeichert, bis der Benutzer Einträge darin akzeptiert.

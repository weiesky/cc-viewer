# ShowOnboardingRolePicker

Rendert eine klickbare Reihe von Rollen-Auswahl-Chips während des Cowork-Onboardings, damit der Benutzer die Rolle wählt, die seinen Onboarding-Ablauf prägt.

## Wann verwenden

- Nur innerhalb des Cowork-Onboarding-Ablaufs, wenn der Benutzer eine Rolle wählen muss, um fortzufahren

## Aktivierung

- Sitzungsgebunden an das Cowork-Onboarding; die angezeigten Rollen werden vom Client definiert.
- Deaktiviert in regulären Terminal-Sitzungen und überall sonst.

## Parameter

- Werden durch das in Ihrer Sitzung angekündigte Schema beschrieben; die Rollenliste selbst kommt vom Client, nicht vom Modell.

## Hinweise

- Dies ist ein UI-Rendering-Tool: Das Ergebnis ist die Chip-Auswahl des Benutzers, keine von Ihnen abgerufenen Daten.
- Außerhalb des Onboarding-Ablaufs ist es gar nicht registriert — erwarten Sie es nicht in einer normalen Sitzung.

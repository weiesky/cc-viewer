# ShareOnboardingGuide

Lädt die `ONBOARDING.md` des Workspace hoch und gibt einen Freigabelink zurück, den Teammitglieder in Claude Code öffnen können, um ihr eigenes Onboarding zu starten.

## Wann verwenden

- Während `/team-onboarding`, nachdem der Onboarding-Leitfaden geschrieben oder aktualisiert wurde und der Benutzer ihn verteilen möchte

## Aktivierung

- Plan-gebunden: erfordert ein claude.ai-Abo in einem Team- oder Enterprise-Plan.
- Wird aus dem `/team-onboarding`-Ablauf aufgerufen; nicht allgemein in anderen Sitzungen verfügbar.

## Parameter

- Werden durch das in Ihrer Sitzung angekündigte Schema beschrieben; typischerweise der Pfad zum Onboarding-Dokument (Standard `ONBOARDING.md`).

## Hinweise

- Der zurückgegebene Link ist zum Teilen gedacht — behandeln Sie den hochgeladenen Leitfaden als team-sichtbaren Inhalt, nicht als private Notizen.
- Wenn der Workspace noch keine `ONBOARDING.md` hat, schreiben Sie zuerst eine; das Tool teilt, was vorhanden ist.

# ShareOnboardingGuide

Last opp arbeidsområdets `ONBOARDING.md` og returner en delingslenke som lagkamerater kan åpne i Claude Code for å starte sin egen onboarding.

## Når skal den brukes

- Under `/team-onboarding`, etter at onboardingguiden er skrevet eller oppdatert og brukeren vil distribuere den

## Aktivering

- Planstyrt: krever et claude.ai-abonnement på en Team- eller Enterprise-plan.
- Kalles fra `/team-onboarding`-løpet; ikke allment tilgjengelig i andre sesjoner.

## Parametere

- Beskrives av skjemaet som annonseres i sesjonen din; typisk stien til onboardingdokumentet (standard `ONBOARDING.md`).

## Notater

- Den returnerte lenken er ment å deles — behandle den opplastede guiden som lagsynlig innhold, ikke private notater.
- Hvis arbeidsområdet ikke har noen `ONBOARDING.md` ennå, skriv en først; verktøyet deler det som finnes.

# ShareOnboardingGuide

Upload arbejdsområdets `ONBOARDING.md` og returnér et delingslink, som holdkammerater kan åbne i Claude Code for at starte deres egen onboarding.

## Hvornår skal den bruges

- Under `/team-onboarding`, efter onboardingguiden er skrevet eller opdateret, og brugeren vil distribuere den

## Aktivering

- Planbegrænset: kræver et claude.ai-abonnement på en Team- eller Enterprise-plan.
- Kaldes fra `/team-onboarding`-forløbet; ikke alment tilgængelig i andre sessioner.

## Parametre

- Beskrives af det schema, der annonceres i din session; typisk stien til onboardingdokumentet (standard `ONBOARDING.md`).

## Noter

- Det returnerede link er beregnet til at blive delt — behandl den uploadede guide som holdsynligt indhold, ikke private noter.
- Hvis arbejdsområdet endnu ikke har en `ONBOARDING.md`, skriv en først; værktøjet deler det, der findes.

# ShowOnboardingRolePicker

Vis en klikbar række rolle-chips under Cowork-onboarding, så brugeren kan vælge den rolle, der former deres onboarding-forløb.

## Hvornår skal den bruges

- Kun inde i Cowork-onboarding-forløbet, når brugeren skal vælge en rolle for at fortsætte

## Aktivering

- Bundet til Cowork-onboarding-sessioner; det sæt roller, der vises, er defineret af klienten.
- Slået fra i almindelige terminalsessioner og alle andre steder.

## Parametre

- Beskrives af det schema, der annonceres i din session; selve rollelisten kommer fra klienten, ikke fra modellen.

## Noter

- Dette er et UI-renderingværktøj: resultatet er brugerens chipvalg, ikke data, du henter.
- Uden for onboarding-forløbet registreres det slet ikke — forvent det ikke i en normal session.

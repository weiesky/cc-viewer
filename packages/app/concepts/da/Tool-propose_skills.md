# propose_skills

Vis brugeren et gennemgangskort med skills, som Claude foreslår at gemme til deres claude.ai-konto — typisk skills, som sessionen netop har oprettet eller forfinet. Brugeren vælger, hvilke der skal beholdes.

## Hvornår skal den bruges

- Én eller flere skills blev forfattet i sessionen og er klar til at blive gemt til brugerens konto
- Brugeren bad om at bevare en arbejdsgang som en genanvendelig skill

## Aktivering

- Kun i visse cloud-sessioner (f.eks. cloud-Cowork-sessioner); slået fra i almindelige terminalsessioner og hos tredjepartsudbydere.

## Parametre

- Beskrives af det schema, der annonceres i din session; forvent en liste over foreslåede skills (navne og indhold) til at vise i gennemgangskortet.

## Noter

- Værktøjsnavnet skrives med små bogstaver og understregning (lowercase snake_case) — `propose_skills`, ikke `ProposeSkills`. Overhold den præcise skrivemåde, når du refererer til det.
- Kortet er et forslag: intet gemmes, før brugeren accepterer poster i det.

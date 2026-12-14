# ArtifactCheck

Kontrollér forudsætningerne for at publicere en artifact (eller et design-sync-projekt), og rapportér, hvorfor publicering ikke kan fortsætte, når de ikke er opfyldt.

## Hvornår skal den bruges

- Før publicering, for at bekræfte, at sessionen er berettiget (plan, login, kapacitet), i stedet for at fejle midt i publiceringen
- Diagnosticering af en afvist publicering: værktøjet rapporterer, hvilken forudsætning der fejlede

## Aktivering

- En del af artifact-værktøjssættet; samme adgang som `Artifact`. Relaterede flag `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` findes i 2.1.346-binæren; deres præcise tilknytning til dette værktøj er ikke offentligt dokumenteret.

## Parametre

- Beskrives af det schema, der annonceres i din session; forvent artifactens URL eller publiceringshensigten, der skal kontrolleres.

## Noter

- Den præcise adfærd er udledt af binære beviser (permission-rule- og token-accounting-strenge) — verificér mod din version, før du stoler på detaljerne.
- En bestået kontrol publicerer intet; følg op med selve `Artifact`-værktøjet.

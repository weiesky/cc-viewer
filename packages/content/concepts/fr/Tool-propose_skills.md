# propose_skills

Affiche à l'utilisateur une carte de révision des skills que Claude propose d'enregistrer dans son compte claude.ai — typiquement des skills que la session vient de créer ou d'affiner. L'utilisateur choisit ceux à conserver.

## Quand l'utiliser

- Un ou plusieurs skills ont été rédigés dans la session et sont prêts à être enregistrés dans le compte de l'utilisateur
- L'utilisateur a demandé de persister un workflow sous forme de skill réutilisable

## Activation

- Uniquement dans certaines sessions cloud (p. ex. sessions Cowork cloud) ; désactivé dans les simples sessions de terminal et chez les fournisseurs tiers.

## Paramètres

- Décrits par le schéma annoncé dans votre session ; attendez-vous à une liste de skills proposés (noms et corps) à afficher dans la carte de révision.

## Notes

- Le nom de l'outil est en snake_case minuscule — `propose_skills`, pas `ProposeSkills`. Respectez la casse exacte lorsque vous y faites référence.
- La carte est une proposition : rien n'est enregistré tant que l'utilisateur n'y accepte pas des entrées.

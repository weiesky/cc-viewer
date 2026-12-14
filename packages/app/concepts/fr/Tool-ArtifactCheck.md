# ArtifactCheck

Vérifie les préconditions de publication d'un artifact (ou d'un projet design-sync) et signale pourquoi la publication ne peut pas se poursuivre lorsqu'elles ne sont pas remplies.

## Quand l'utiliser

- Avant de publier, pour confirmer que la session est éligible (forfait, connexion, capacité) au lieu d'échouer en cours de publication
- Diagnostiquer une publication refusée : l'outil indique quelle précondition a échoué

## Activation

- Fait partie de la boîte à outils d'artifacts ; mêmes conditions d'activation que `Artifact`. Les flags associés `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` existent dans le binaire 2.1.346 ; leur correspondance exacte avec cet outil n'est pas documentée publiquement.

## Paramètres

- Décrits par le schéma annoncé dans votre session ; attendez-vous à l'URL de l'artifact ou à l'intention de publication à vérifier.

## Notes

- Le comportement exact est déduit de preuves binaires (chaînes de règles de permission et de comptabilité de tokens) — vérifiez contre votre version avant de vous fier aux détails.
- Une vérification réussie ne publie rien ; poursuivez avec l'outil `Artifact` lui-même.

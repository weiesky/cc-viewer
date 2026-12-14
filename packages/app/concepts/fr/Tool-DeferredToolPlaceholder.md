# DeferredToolPlaceholder

Un espace réservé qui maintient actif le chargement différé des outils. Sa propre description le dit clairement : n'appelez jamais cet outil.

## Quand l'utiliser

- Jamais. Il existe pour que le harnais puisse garder le mécanisme des outils différés câblé ; il ne remplit aucune fonction côté utilisateur.

## Activation

- Présent dès que le chargement différé des outils est actif — le défaut, puisque la recherche d'outils est activée par défaut.
- Pas de flag dédié ; il disparaît lorsque la recherche d'outils est désactivée.

## Paramètres

- Aucun à utiliser — l'outil est un espace réservé et ne doit pas être invoqué.

## Notes

- Si vous avez besoin d'un outil différé, récupérez son vrai schéma avec `ToolSearch` et appelez cet outil — ne passez jamais par cet espace réservé.
- Voir ce nom dans une liste d'outils est normal et attendu ; c'est un détail d'implémentation du chargement différé, pas une capacité.

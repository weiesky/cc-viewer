# SendToProjectContext

Lit ce que la commande `/send-to-project` a rassemblé sur le dossier courant et le projet cible, pour que la session puisse agir dessus. En lecture seule, et disponible uniquement lors du tour où la commande a été exécutée.

## Quand l'utiliser

- Lors du tour déclenché par `/send-to-project`, pour voir le contexte dossier/projet collecté que l'utilisateur veut transmettre à un autre projet

## Activation

- Conditionné par commande : enregistré uniquement pour le tour où l'utilisateur a exécuté `/send-to-project` ; l'appeler ailleurs est refusé.

## Paramètres

- Aucun paramètre requis ; il renvoie le contexte que la commande a déjà collecté.

## Notes

- Le contenu n'est renvoyé qu'une fois — capturez ce dont vous avez besoin dans le résultat au lieu de compter le relire plus tard dans la session.
- Il lit du contexte, il n'envoie rien ; la transmission réelle est effectuée par le parcours de la commande lui-même.

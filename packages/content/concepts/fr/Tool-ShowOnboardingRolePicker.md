# ShowOnboardingRolePicker

Affiche une rangée cliquable de puces de sélection de rôle pendant l'onboarding Cowork, permettant à l'utilisateur de choisir le rôle qui façonne son parcours d'onboarding.

## Quand l'utiliser

- Uniquement dans le parcours d'onboarding Cowork, lorsque l'utilisateur doit choisir un rôle pour continuer

## Activation

- Conditionné par session à l'onboarding Cowork ; l'ensemble des rôles affichés est défini par le client.
- Désactivé dans les sessions de terminal ordinaires et partout ailleurs.

## Paramètres

- Décrits par le schéma annoncé dans votre session ; la liste des rôles provient du client, pas du modèle.

## Notes

- C'est un outil de rendu d'interface : son résultat est la sélection de puce de l'utilisateur, pas des données que vous récupérez.
- En dehors du parcours d'onboarding, il n'est pas enregistré du tout — ne l'attendez pas dans une session normale.

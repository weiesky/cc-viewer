# OfferChromeSetup

Demande à l'utilisateur d'installer l'extension Claude in Chrome lorsqu'une tâche nécessite un navigateur mais qu'aucun n'est connecté. Renvoie si l'utilisateur a connecté l'extension ou refusé.

## Quand l'utiliser

- Une tâche nécessite le contrôle du navigateur (l'extension Claude in Chrome) et aucune connexion de navigateur n'est détectée

## Activation

- Conditionnel : proposé dans les sessions interactives lorsqu'une tâche nécessitant un navigateur survient et que l'extension n'est pas détectée — au plus une fois par session.

## Paramètres

- Aucun paramètre requis ; le texte de l'offre et le parcours sont intégrés. Les champs optionnels sont décrits par le schéma annoncé dans votre session.

## Notes

- Le résultat est `connected` ou `not_now` — respectez un refus et cherchez une voie sans navigateur plutôt que de redemander.
- Comme il se déclenche au plus une fois par session, ne le proposez que lorsqu'un navigateur est réellement requis.

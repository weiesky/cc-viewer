# ShareOnboardingGuide

Téléverse le `ONBOARDING.md` de l'espace de travail et renvoie un lien de partage que les coéquipiers peuvent ouvrir dans Claude Code pour démarrer leur propre onboarding.

## Quand l'utiliser

- Pendant `/team-onboarding`, une fois le guide d'onboarding rédigé ou mis à jour et que l'utilisateur veut le distribuer

## Activation

- Conditionné par forfait : nécessite un abonnement claude.ai sur un forfait Team ou Enterprise.
- Appelé depuis le parcours `/team-onboarding` ; pas disponible de façon générale dans les autres sessions.

## Paramètres

- Décrits par le schéma annoncé dans votre session ; typiquement le chemin vers le document d'onboarding (par défaut `ONBOARDING.md`).

## Notes

- Le lien renvoyé est destiné au partage — traitez le guide téléversé comme du contenu visible par l'équipe, pas comme des notes privées.
- Si l'espace de travail n'a pas encore de `ONBOARDING.md`, écrivez-en un d'abord ; l'outil partage ce qui existe.

# set_goal

Définit un objectif pour la session : une condition d'arrêt vérifiée par un évaluateur séparé. Claude demande d'abord à l'utilisateur, sauf si les propos de l'utilisateur ont déjà demandé l'objectif.

## Quand l'utiliser

- L'utilisateur demande à Claude de travailler jusqu'à ce qu'une condition vérifiable soit remplie (« continue jusqu'à ce que les tests passent »)
- Une longue exécution autonome a besoin d'un critère d'achèvement objectif

## Activation

- Nécessite que `/goal` soit disponible : l'espace de travail doit être approuvé et les hooks doivent être activés ; indisponible lorsque `disableAllHooks` est true ou que `allowManagedHooksOnly` est défini.
- Non utilisable dans les contextes d'agent (sous-agent).
- Renommé depuis `ProposeGoal` dans les versions récentes (le type d'entrée SDK reste `ProposeGoalInput`) ; le nom est en snake_case minuscule.

## Paramètres

- Le texte de l'objectif/de la condition et si une approbation de l'utilisateur est requise — voir le schéma annoncé dans votre session. Suivez le comportement documenté pour `ProposeGoal`, son prédécesseur.

## Notes

- La condition est vérifiée par un évaluateur séparé, donc formulez-la objectivement — « tous les tests passent » fonctionne, « le code est bon » non.
- Les objectifs que l'utilisateur n'a pas demandés nécessitent son approbation avant de prendre effet.
- Prédécesseur : [ProposeGoal](Tool-ProposeGoal.md) — le même mécanisme d'objectif de session sous son ancien nom.

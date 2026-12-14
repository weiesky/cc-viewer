# SubagentHandback

Livre le rapport final d'un sous-agent à la conversation qui reçoit son résultat. En mode automatique, c'est ainsi qu'un sous-agent local renvoie sa conclusion à la conversation parente.

## Quand l'utiliser

- À l'intérieur d'un sous-agent s'exécutant en mode automatique, lorsque son travail est terminé et que le résumé final doit atteindre la conversation destinataire

## Activation

- Activé par défaut en mode automatique pour les sous-agents locaux lancés via `Agent` (forks exclus).
- Désactiver avec `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK`.
- Nécessite Claude Code ≥ 2.1.271.

## Paramètres

- Décrits par le schéma annoncé dans votre session ; attendez-vous à un champ portant le texte du rapport/résumé final.

## Notes

- Le handback est l'étape de *livraison*, pas du travail supplémentaire : composez le rapport dont la conversation parente a besoin (conclusions, chemins de fichiers, réserves) et livrez-le une fois.
- Les sous-agents forkés ne font pas de handback — leur contexte revient directement à la conversation parente.

# McpEvents

Liste les types d'événements qu'offre un serveur MCP connecté et s'abonne à l'un d'eux, pour que le serveur pousse des événements vers la session au lieu que vous interrogiez ses outils.

## Quand l'utiliser

- Un serveur MCP annonce des événements (changements de fichiers, messages, progression) et vous voulez y réagir au fur et à mesure
- Sinon, vous interrogeriez un outil MCP en boucle en attendant un changement d'état

## Activation

- Expérimental et désactivé par défaut ; conditionné par la variable d'environnement `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS` (présente dans le binaire 2.1.346 ; non documentée publiquement).
- Nécessite un serveur MCP connecté qui expose réellement des types d'événements.

## Paramètres

- Décrits par le schéma annoncé dans votre session ; attendez-vous à un moyen de lister les types d'événements d'un serveur et de s'abonner/se désabonner à l'un d'eux.

## Notes

- Les abonnements livrent les événements sous forme de notifications de session ; désabonnez-vous lorsque la condition qui vous intéressait est passée.
- Tous les serveurs MCP n'offrent pas d'événements — listez d'abord, abonnez-vous ensuite, et retombez sur l'interrogation répétée quand la liste est vide.

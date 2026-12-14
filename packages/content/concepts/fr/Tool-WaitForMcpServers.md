# WaitForMcpServers

Attend les serveurs MCP encore en cours de connexion, pour que leurs outils soient disponibles avant de continuer. Il existe pour les sessions où la recherche d'outils est désactivée — avec la recherche d'outils activée, le chargement différé gère déjà les serveurs qui arrivent tard.

## Quand l'utiliser

- Une session avec la recherche d'outils désactivée a besoin des outils d'un serveur MCP, et le serveur était encore en cours de connexion au démarrage de la session
- Vous voulez bloquer jusqu'à ce que chaque connexion MCP en attente soit réglée au lieu d'échouer sur un outil manquant

## Activation

- Présent uniquement lorsque la recherche d'outils est désactivée — la recherche d'outils est activée par défaut, donc cet outil apparaît dans les sessions où `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` maintient la recherche d'outils hors service ou où `ENABLE_TOOL_SEARCH` est réglé sur off.
- Sans objet lorsqu'aucun serveur MCP n'est configuré.

## Paramètres

- Aucun paramètre requis. Les champs optionnels (comme un timeout d'attente) sont décrits par le schéma annoncé dans votre session.

## Notes

- Avec la recherche d'outils activée (le défaut), utilisez `ToolSearch` à la place — les outils différés apparaissent à la demande sans bloquer.
- Si un serveur ne parvient pas à se connecter, attendre n'y remédiera pas ; vérifiez la configuration du serveur et la sortie de statut de `/mcp`.

# RefreshMcpTools

Réinterroge les listes d'outils des serveurs MCP connectés et applique les changements — outils qu'un serveur a ajoutés, retirés ou renommés depuis le début de la session.

## Quand l'utiliser

- Un serveur MCP a été (re)déployé en cours de session avec un ensemble d'outils modifié et vous avez besoin des nouvelles définitions
- Les outils d'un serveur semblent obsolètes — les appels échouent avec « outil inconnu » ou des erreurs de paramètres périmés

## Activation

- Désactivé par défaut ; nécessite `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` et au moins un serveur MCP connecté.
- Nécessite Claude Code ≥ 2.1.211.

## Paramètres

- Aucun paramètre requis ; le rafraîchissement s'applique aux serveurs connectés. Les champs optionnels de portée sont décrits par le schéma annoncé dans votre session.

## Notes

- Le rafraîchissement relit les *définitions* d'outils ; il ne reconnecte pas un serveur mort et ne réauthentifie pas des identifiants expirés.
- Après un rafraîchissement, les schémas récupérés auparavant peuvent être périmés — appelez les outils selon leurs définitions mises à jour.

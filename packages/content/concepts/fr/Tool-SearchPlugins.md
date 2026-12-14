# SearchPlugins

Recherche par mot-clé dans le catalogue de plugins claude.ai pour trouver des plugins que l'utilisateur pourrait installer.

## Quand l'utiliser

- L'utilisateur demande quels plugins existent pour un outil ou un workflow (« existe-t-il un plugin pour Slack ? »)
- Vous voulez recommander un plugin avant d'afficher une carte d'installation via `SuggestPluginInstall`

## Activation

- Uniquement dans les sessions cloud ou l'application Desktop (les mêmes sessions qui exposent `ListPlugins`).
- Non disponible chez les fournisseurs tiers ni dans une simple session de terminal.

## Paramètres

- `query` / `keywords` (optionnel) : Termes de recherche pour filtrer le catalogue. Les noms exacts des champs sont décrits par le schéma annoncé dans votre session.

## Exemples

### Exemple 1 : rechercher des plugins liés à Slack

```
SearchPlugins(query="slack")
```

## Notes

- Ceci recherche le *catalogue* ; utilisez `ListPlugins` pour les plugins déjà activés.
- Combinez avec `SuggestPluginInstall` pour afficher une carte d'installation pour un plugin que vous avez trouvé.

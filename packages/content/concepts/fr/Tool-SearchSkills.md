# SearchSkills

Recherche par mot-clé dans le catalogue de skills claude.ai les skills que l'utilisateur pourrait activer.

## Quand l'utiliser

- L'utilisateur demande quels skills existent pour une tâche (« existe-t-il un skill pour X ? »)
- Vous voulez recommander un skill avant de le suggérer via `SuggestSkills`

## Activation

- Uniquement dans les sessions cloud ou l'application Desktop (les mêmes sessions qui exposent `ListPlugins` / `ListSkills`).
- Non disponible chez les fournisseurs tiers ni dans une simple session de terminal.

## Paramètres

- `query` / `keywords` (optionnel) : Termes de recherche pour filtrer le catalogue. Les noms exacts des champs sont décrits par le schéma annoncé dans votre session.

## Exemples

### Exemple 1 : rechercher des skills liés à la revue

```
SearchSkills(query="code review")
```

## Notes

- Ceci recherche le *catalogue* des skills ajoutables ; utilisez `ListSkills` pour les skills déjà activés dans la session.
- Combinez avec `SuggestSkills` pour afficher une carte d'ajout pour un skill que vous avez trouvé.

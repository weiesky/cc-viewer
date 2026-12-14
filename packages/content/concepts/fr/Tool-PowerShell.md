# PowerShell

Exécutez des commandes PowerShell de manière native. C'est l'outil shell principal sous Windows et une alternative opt-in à `Bash` sous Linux, macOS et WSL (nécessite PowerShell 7+).

## Quand l'utiliser

- Exécuter des commandes shell sous Windows, où PowerShell est l'environnement natif
- Les scripts qui reposent sur des cmdlets, objets ou fichiers `.ps1` PowerShell
- **Pas** pour les pipelines de style Unix sur macOS/Linux, sauf si vous avez explicitement opté pour cela — `Bash` y reste la valeur par défaut

## Activation

- Windows sans Git Bash : activé automatiquement.
- Windows avec Git Bash : activé par défaut pour les comptes claude.ai et Console.
- Linux, macOS, WSL : opt-in via `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`, et PowerShell 7 ou version ultérieure doit être installé.

## Paramètres

- `command` (chaîne, requis) : La commande ou le script PowerShell à exécuter.
- Les autres paramètres (description, timeout, exécution en arrière-plan) suivent le modèle de l'outil `Bash` ; consultez le schéma annoncé dans votre session.

## Notes

- La sortie, les codes de sortie et l'exécution en arrière-plan se comportent comme avec l'outil `Bash`, mais l'interpréteur est `pwsh`/`powershell` — le quoting, l'échappement et les séparateurs de chemin suivent les règles de PowerShell.
- Lorsque `Bash` et `PowerShell` sont tous deux disponibles, choisissez celui qui correspond au langage du script ; n'imbriquez pas un shell dans l'autre.

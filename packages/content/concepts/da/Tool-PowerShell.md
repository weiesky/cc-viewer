# PowerShell

Kør PowerShell-kommandoer nativt. Dette er det primære shell-værktøj på Windows og et valgfrit alternativ til `Bash` på Linux, macOS og WSL (kræver PowerShell 7+).

## Hvornår skal den bruges

- Kørsel af shell-kommandoer på Windows, hvor PowerShell er det native miljø
- Scripts, der afhænger af PowerShell-cmdlets, -objekter eller `.ps1`-filer
- **Ikke** til Unix-stil-pipelines på macOS/Linux, medmindre du eksplicit har valgt det til — `Bash` forbliver standarden der

## Aktivering

- Windows uden Git Bash: aktiveret automatisk.
- Windows med Git Bash: slået til som standard for claude.ai- og Console-konti.
- Linux, macOS, WSL: valgfrit via `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`, og PowerShell 7 eller nyere skal være installeret.

## Parametre

- `command` (streng, påkrævet): Den PowerShell-kommando eller det script, der skal køres.
- Andre parametre (beskrivelse, timeout, baggrundskørsel) følger `Bash`-værktøjets model; tjek det schema, der annonceres i din session.

## Noter

- Output, exitkoder og baggrundskørsel opfører sig som `Bash`-værktøjet, men fortolkeren er `pwsh`/`powershell` — quoting, escaping og stiskilletegn følger PowerShells regler.
- Når både `Bash` og `PowerShell` er tilgængelige, vælg den, der matcher scriptets sprog; pak ikke den ene shell ind i den anden.

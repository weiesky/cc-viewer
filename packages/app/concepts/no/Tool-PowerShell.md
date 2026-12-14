# PowerShell

Kjør PowerShell-kommandoer nativt. Dette er det primære shell-verktøyet på Windows og et valgfritt alternativ til `Bash` på Linux, macOS og WSL (krever PowerShell 7+).

## Når skal den brukes

- Kjøre shell-kommandoer på Windows, der PowerShell er det native miljøet
- Skript som avhenger av PowerShell-cmdleter, -objekter eller `.ps1`-filer
- **Ikke** for Unix-stil-pipelines på macOS/Linux med mindre du eksplisitt har valgt det — `Bash` forblir standarden der

## Aktivering

- Windows uten Git Bash: aktivert automatisk.
- Windows med Git Bash: på som standard for claude.ai- og Console-kontoer.
- Linux, macOS, WSL: valgfritt via `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`, og PowerShell 7 eller nyere må være installert.

## Parametere

- `command` (streng, påkrevd): PowerShell-kommandoen eller skriptet som skal kjøres.
- Andre parametere (beskrivelse, timeout, bakgrunnskjøring) følger `Bash`-verktøyets modell; sjekk skjemaet som annonseres i sesjonen din.

## Notater

- Utdata, exit-koder og bakgrunnskjøring oppfører seg som `Bash`-verktøyet, men tolken er `pwsh`/`powershell` — quoting, escaping og stiskilletegn følger PowerShells regler.
- Når både `Bash` og `PowerShell` er tilgjengelige, velg den som passer skriptets språk; ikke pakk det ene skallet inn i det andre.

# PowerShell

Wykonuj polecenia PowerShell natywnie. To główne narzędzie powłoki w Windows i opcjonalna alternatywa dla `Bash` na Linux, macOS i WSL (wymaga PowerShell 7+).

## Kiedy używać

- Uruchamianie poleceń powłoki w Windows, gdzie PowerShell jest natywnym środowiskiem
- Skrypty opierające się na cmdletach PowerShell, obiektach lub plikach `.ps1`
- **Nie** do potoków w stylu Unix na macOS/Linux, chyba że jawnie się na to zdecydowano — `Bash` pozostaje tam domyślny

## Aktywacja

- Windows bez Git Bash: włączone automatycznie.
- Windows z Git Bash: domyślnie włączone dla kont claude.ai i Console.
- Linux, macOS, WSL: opcjonalnie przez `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`; wymagany jest zainstalowany PowerShell 7 lub nowszy.

## Parametry

- `command` (string, wymagany): Polecenie lub skrypt PowerShell do wykonania.
- Pozostałe parametry (description, timeout, wykonywanie w tle) odwzorowują model narzędzia `Bash`; sprawdź schemat wskazywany w twojej sesji.

## Uwagi

- Wyjście, kody wyjścia i wykonywanie w tle działają jak w narzędziu `Bash`, ale interpreterem jest `pwsh`/`powershell` — cytowanie, ucieczka znaków i separatory ścieżek podlegają regułom PowerShell.
- Gdy dostępne są zarówno `Bash`, jak i `PowerShell`, wybierz ten pasujący do języka skryptu; nie opakowuj jednej powłoki w drugą.

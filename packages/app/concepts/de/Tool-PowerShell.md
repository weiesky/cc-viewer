# PowerShell

Führen Sie PowerShell-Befehle nativ aus. Dies ist das primäre Shell-Tool unter Windows und eine Opt-in-Alternative zu `Bash` unter Linux, macOS und WSL (erfordert PowerShell 7+).

## Wann verwenden

- Ausführen von Shell-Befehlen unter Windows, wo PowerShell die native Umgebung ist
- Skripte, die auf PowerShell-Cmdlets, -Objekte oder `.ps1`-Dateien angewiesen sind
- **Nicht** für Unix-artige Pipelines unter macOS/Linux, sofern Sie sich nicht ausdrücklich dafür entschieden haben — dort bleibt `Bash` der Standard

## Aktivierung

- Windows ohne Git Bash: automatisch aktiviert.
- Windows mit Git Bash: standardmäßig aktiviert für claude.ai- und Console-Konten.
- Linux, macOS, WSL: Opt-in über `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`; PowerShell 7 oder neuer muss installiert sein.

## Parameter

- `command` (Zeichenkette, erforderlich): Der auszuführende PowerShell-Befehl oder das Skript.
- Weitere Parameter (Beschreibung, Timeout, Hintergrundausführung) folgen dem Modell des `Bash`-Tools; prüfen Sie das in Ihrer Sitzung angekündigte Schema.

## Hinweise

- Ausgabe, Exit-Codes und Hintergrundausführung verhalten sich wie beim `Bash`-Tool, aber der Interpreter ist `pwsh`/`powershell` — Quoting, Escaping und Pfadtrennzeichen folgen PowerShell-Regeln.
- Wenn sowohl `Bash` als auch `PowerShell` verfügbar sind, wählen Sie die zur Sprache des Skripts passende; wrappen Sie keine Shell in die andere.

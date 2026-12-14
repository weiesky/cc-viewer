# PowerShell

Ejecuta comandos PowerShell de forma nativa. Esta es la herramienta shell principal en Windows y una alternativa opt-in a `Bash` en Linux, macOS y WSL (requiere PowerShell 7+).

## Cuándo usar

- Ejecutar comandos shell en Windows, donde PowerShell es el entorno nativo
- Scripts que dependen de cmdlets, objetos o archivos `.ps1` de PowerShell
- **No** para pipelines estilo Unix en macOS/Linux a menos que hayas optado explícitamente por ello — `Bash` sigue siendo el predeterminado allí

## Activación

- Windows sin Git Bash: habilitada automáticamente.
- Windows con Git Bash: activada por defecto para cuentas de claude.ai y Console.
- Linux, macOS, WSL: opt-in mediante `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`, y PowerShell 7 o posterior debe estar instalado.

## Parámetros

- `command` (cadena, requerido): El comando o script PowerShell a ejecutar.
- Otros parámetros (descripción, timeout, ejecución en segundo plano) siguen el modelo de la herramienta `Bash`; consulta el esquema anunciado en tu sesión.

## Notas

- La salida, los códigos de salida y la ejecución en segundo plano se comportan como en la herramienta `Bash`, pero el intérprete es `pwsh`/`powershell` — las comillas, el escapado y los separadores de ruta siguen las reglas de PowerShell.
- Cuando `Bash` y `PowerShell` estén disponibles, elige la que coincida con el lenguaje del script; no envuelvas un shell dentro del otro.

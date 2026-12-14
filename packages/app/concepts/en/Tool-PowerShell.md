# PowerShell

Execute PowerShell commands natively. This is the primary shell tool on Windows and an opt-in alternative to `Bash` on Linux, macOS, and WSL (requires PowerShell 7+).

## When to Use

- Running shell commands on Windows, where PowerShell is the native environment
- Scripts that rely on PowerShell cmdlets, objects, or `.ps1` files
- **Not** for Unix-style pipelines on macOS/Linux unless you have explicitly opted in — `Bash` remains the default there

## Activation

- Windows without Git Bash: enabled automatically.
- Windows with Git Bash: on by default for claude.ai and Console accounts.
- Linux, macOS, WSL: opt-in via `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`, and PowerShell 7 or later must be installed.

## Parameters

- `command` (string, required): The PowerShell command or script to execute.
- Other parameters (description, timeout, background execution) mirror the `Bash` tool's model; check the schema advertised in your session.

## Notes

- Output, exit codes, and background execution behave like the `Bash` tool, but the interpreter is `pwsh`/`powershell` — quoting, escaping, and path separators follow PowerShell rules.
- When both `Bash` and `PowerShell` are available, pick the one matching the script's language; do not wrap one shell inside the other.

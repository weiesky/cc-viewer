# PowerShell

Execute comandos PowerShell nativamente. Esta é a ferramenta de shell principal no Windows e uma alternativa opt-in ao `Bash` no Linux, macOS e WSL (requer PowerShell 7+).

## Quando usar

- Rodar comandos shell no Windows, onde o PowerShell é o ambiente nativo
- Scripts que dependem de cmdlets, objetos ou arquivos `.ps1` do PowerShell
- **Não** para pipelines estilo Unix no macOS/Linux, a menos que você tenha feito opt-in explícito — o `Bash` continua sendo o padrão lá

## Ativação

- Windows sem Git Bash: habilitado automaticamente.
- Windows com Git Bash: ativado por padrão para contas claude.ai e Console.
- Linux, macOS, WSL: opt-in via `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`, e o PowerShell 7 ou superior deve estar instalado.

## Parâmetros

- `command` (string, obrigatório): O comando ou script PowerShell a executar.
- Outros parâmetros (description, timeout, execução em segundo plano) espelham o modelo da ferramenta `Bash`; verifique o schema anunciado na sua sessão.

## Observações

- Saída, códigos de saída e execução em segundo plano se comportam como a ferramenta `Bash`, mas o interpretador é `pwsh`/`powershell` — quoting, escaping e separadores de caminho seguem as regras do PowerShell.
- Quando `Bash` e `PowerShell` estiverem disponíveis, escolha o que corresponde à linguagem do script; não envolva um shell dentro do outro.

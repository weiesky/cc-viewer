# PowerShell

原生执行 PowerShell 命令。这是 Windows 上的主要 shell 工具，在 Linux、macOS 和 WSL 上是 `Bash` 的可选替代（需要 PowerShell 7+）。

## 何时使用

- 在 Windows 上运行 shell 命令，PowerShell 是那里的原生环境
- 依赖 PowerShell cmdlet、对象或 `.ps1` 文件的脚本
- 在 macOS/Linux 上**不**用于 Unix 风格流水线，除非你已明确选择启用——`Bash` 在那里仍是默认

## 启用方式

- 没有 Git Bash 的 Windows：自动启用。
- 带有 Git Bash 的 Windows：对 claude.ai 和 Console 账户默认开启。
- Linux、macOS、WSL：通过 `CLAUDE_CODE_USE_POWERSHELL_TOOL=1` 主动启用，且必须安装 PowerShell 7 或更高版本。

## 参数

- `command`（字符串，必填）：要执行的 PowerShell 命令或脚本。
- 其他参数（描述、超时、后台执行）沿用 `Bash` 工具的模型；请查看会话中公示的 schema。

## 注意事项

- 输出、退出码和后台执行的行为与 `Bash` 工具相同，但解释器是 `pwsh`/`powershell`——引号、转义和路径分隔符遵循 PowerShell 规则。
- 当 `Bash` 和 `PowerShell` 都可用时，选择与脚本语言匹配的那个；不要在一个 shell 中包裹另一个。

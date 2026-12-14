# PowerShell

原生執行 PowerShell 命令。這是 Windows 上的主要 shell 工具，在 Linux、macOS 和 WSL 上是 `Bash` 的選擇性替代（需要 PowerShell 7+）。

## 使用時機

- 在 Windows 上執行 shell 命令，PowerShell 是那裡的原生環境
- 依賴 PowerShell cmdlet、物件或 `.ps1` 檔案的指令碼
- 在 macOS/Linux 上**不**用於 Unix 風格管線，除非你已明確選擇啟用——`Bash` 在那裡仍是預設

## 啟用方式

- 沒有 Git Bash 的 Windows：自動啟用。
- 帶有 Git Bash 的 Windows：對 claude.ai 和 Console 帳號預設開啟。
- Linux、macOS、WSL：透過 `CLAUDE_CODE_USE_POWERSHELL_TOOL=1` 主動啟用，且必須安裝 PowerShell 7 或更新版本。

## 參數

- `command`（字串，必填）：要執行的 PowerShell 命令或指令碼。
- 其他參數（描述、逾時、背景執行）沿用 `Bash` 工具的模型；請查看工作階段中公告的 schema。

## 注意事項

- 輸出、結束碼和背景執行的行為與 `Bash` 工具相同，但解譯器是 `pwsh`/`powershell`——引號、轉義和路徑分隔符遵循 PowerShell 規則。
- 當 `Bash` 和 `PowerShell` 都可用時，選擇與指令碼語言相符的那個；不要在一個 shell 中包裹另一個。

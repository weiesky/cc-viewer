# PowerShell

PowerShell コマンドをネイティブに実行します。Windows では主要なシェルツールであり、Linux、macOS、WSL では `Bash` のオプトイン代替です (PowerShell 7+ が必要)。

## 使用タイミング

- Windows でシェルコマンドを実行する場合。そこでは PowerShell がネイティブ環境です
- PowerShell のコマンドレット、オブジェクト、または `.ps1` ファイルに依存するスクリプト
- macOS/Linux での Unix スタイルのパイプラインには**使用しません**。明示的にオプトインした場合を除き、そこでは `Bash` がデフォルトのままです

## 有効化

- Git Bash のない Windows: 自動的に有効になります。
- Git Bash のある Windows: claude.ai および Console アカウントではデフォルトでオンです。
- Linux、macOS、WSL: `CLAUDE_CODE_USE_POWERSHELL_TOOL=1` によるオプトインが必要で、PowerShell 7 以降がインストールされている必要があります。

## パラメータ

- `command`（文字列、必須）: 実行する PowerShell コマンドまたはスクリプト。
- その他のパラメータ (説明、タイムアウト、バックグラウンド実行) は `Bash` ツールのモデルを踏襲します。セッションで宣伝されるスキーマを確認してください。

## 注意事項

- 出力、終了コード、バックグラウンド実行は `Bash` ツールと同様に動作しますが、インタープリターは `pwsh`/`powershell` です — クォート、エスケープ、パス区切りは PowerShell の規則に従います。
- `Bash` と `PowerShell` の両方が利用可能な場合は、スクリプトの言語に合う方を選択してください。一方のシェルをもう一方でラップしないでください。

# PowerShell

PowerShell komutlarını yerel olarak yürütür. Windows'ta birincil kabuk aracıdır ve Linux, macOS ile WSL'de `Bash`'e opt-in bir alternatiftir (PowerShell 7+ gerektirir).

## Ne Zaman Kullanılır

- Windows'ta kabuk komutları çalıştırma; burada PowerShell yerel ortamdır
- PowerShell cmdlet'lerine, nesnelerine veya `.ps1` dosyalarına dayanan betikler
- macOS/Linux'ta Unix tarzı pipeline'lar için **değil** — açıkça opt-in yapmadığınız sürece orada varsayılan `Bash` olarak kalır

## Etkinleştirme

- Git Bash olmayan Windows: otomatik olarak etkin.
- Git Bash olan Windows: claude.ai ve Console hesapları için varsayılan olarak açık.
- Linux, macOS, WSL: `CLAUDE_CODE_USE_POWERSHELL_TOOL=1` ile opt-in ve PowerShell 7 veya üzeri kurulu olmalıdır.

## Parametreler

- `command` (string, zorunlu): Yürütülecek PowerShell komutu veya betiği.
- Diğer parametreler (description, timeout, arka planda yürütme) `Bash` aracının modelini yansıtır; oturumunuzda bildirilen schema'ya bakın.

## Notlar

- Çıktı, çıkış kodları ve arka planda yürütme `Bash` aracı gibi davranır, ancak yorumlayıcı `pwsh`/`powershell`'dir — tırnaklama, kaçış ve yol ayırıcıları PowerShell kurallarına uyar.
- Hem `Bash` hem `PowerShell` kullanılabilir olduğunda betiğin diline uyanı seçin; bir kabuğu diğerinin içine sarmayın.

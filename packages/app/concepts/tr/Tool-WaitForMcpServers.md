# WaitForMcpServers

Hâlâ bağlanmakta olan MCP sunucularını bekler, böylece devam etmeden önce araçları kullanılabilir olur. Araç aramasının kapalı olduğu oturumlar için vardır — araç araması açıkken ertelenmiş yükleme, geç gelen sunucuları zaten ele alır.

## Ne Zaman Kullanılır

- Araç araması kapalı bir oturumda bir MCP sunucusunun araçlarına ihtiyaç var ve sunucu oturum başladığında hâlâ bağlanıyordu
- Eksik bir araç yüzünden başarısız olmak yerine bekleyen tüm MCP bağlantıları oturana kadar bloklamak istiyorsunuz

## Etkinleştirme

- Yalnızca araç araması kapalıyken bulunur — araç araması varsayılan olarak açıktır, bu nedenle bu araç `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS`'ın araç aramasını kapalı tuttuğu veya `ENABLE_TOOL_SEARCH` değerinin off olduğu oturumlarda görünür.
- Yapılandırılmış MCP sunucusu yoksa ilgisizdir.

## Parametreler

- Zorunlu parametre yoktur. İsteğe bağlı alanlar (örneğin bir bekleme zaman aşımı) oturumunuzda bildirilen schema tarafından açıklanır.

## Notlar

- Araç araması açıkken (varsayılan) bunun yerine `ToolSearch` kullanın — ertelenmiş araçlar bloklamadan talep üzerine yüzeye çıkar.
- Bir sunucu bağlanamazsa beklemek bunu düzeltemez; sunucunun yapılandırmasını ve `/mcp` durum çıktısını kontrol edin.

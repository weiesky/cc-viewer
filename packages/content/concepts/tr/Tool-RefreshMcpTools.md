# RefreshMcpTools

Bağlı MCP sunucularının araç listelerini yeniden sorgular ve değişiklikleri uygular — bir sunucunun oturum başladığından beri eklediği, kaldırdığı veya yeniden adlandırdığı araçlar.

## Ne Zaman Kullanılır

- Bir MCP sunucusu oturum ortasında değişen bir araç setiyle (yeniden) dağıtıldı ve yeni tanımlara ihtiyacınız var
- Bir sunucunun araçları eski görünüyor — çağrılar "unknown tool" veya güncel olmayan parametre hatalarıyla başarısız oluyor

## Etkinleştirme

- Varsayılan olarak kapalı; `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` ve en az bir bağlı MCP sunucusu gerektirir.
- Claude Code ≥ 2.1.211 gerektirir.

## Parametreler

- Zorunlu parametre yoktur; yenileme bağlı sunuculara uygulanır. İsteğe bağlı kapsam alanları oturumunuzda bildirilen schema tarafından açıklanır.

## Notlar

- Yenileme, araç *tanımlarını* yeniden okur; ölü bir sunucuyu yeniden bağlamaz veya süresi dolmuş kimlik bilgilerini yeniden doğrulamaz.
- Yenilemeden sonra önceden getirilen schema'lar eski olabilir — araçları güncellenmiş tanımlarına göre çağırın.

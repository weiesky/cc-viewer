# McpEvents

Bağlı bir MCP sunucusunun sunduğu olay türlerini listeler ve birine abone olmanızı sağlar; böylece sunucu, araçlarını yoklamanız yerine olayları oturuma iter.

## Ne Zaman Kullanılır

- Bir MCP sunucusu olaylar (dosya değişiklikleri, mesajlar, ilerleme) duyuruyor ve gerçekleştikçe onlara tepki vermek istiyorsunuz
- Aksi hâlde bir durum değişikliğini bekleyerek bir MCP aracını döngü içinde yoklayacaktınız

## Etkinleştirme

- Deneysel ve varsayılan olarak kapalı; `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS` ortam değişkeniyle kontrol edilir (2.1.346 ikili dosyasında mevcuttur; kamuya açık şekilde belgelenmemiştir).
- Olay türlerini gerçekten sunan bağlı bir MCP sunucusu gerektirir.

## Parametreler

- Oturumunuzda bildirilen schema tarafından açıklanır; bir sunucunun olay türlerini listelemenin ve seçilen birine abone olmanın/abonelikten çıkmanın bir yolunu bekleyin.

## Notlar

- Abonelikler olayları oturum bildirimleri olarak iletir; önemsediğiniz koşul geçtiğinde abonelikten çıkın.
- Her MCP sunucusu olay sunmaz — önce listeleyin, sonra abone olun ve liste boşsa yoklamaya geri dönün.

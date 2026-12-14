# ShareOnboardingGuide

Çalışma alanının `ONBOARDING.md` dosyasını yükler ve ekip arkadaşlarının kendi onboarding'lerini başlatmak için Claude Code'da açabileceği bir paylaşım bağlantısı döndürür.

## Ne Zaman Kullanılır

- `/team-onboarding` sırasında, onboarding kılavuzu yazıldıktan veya güncellendikten sonra ve kullanıcı dağıtmak istediğinde

## Etkinleştirme

- Plan ile sınırlıdır: Team veya Enterprise planında bir claude.ai aboneliği gerektirir.
- `/team-onboarding` akışından çağrılır; diğer oturumlarda genel olarak kullanılamaz.

## Parametreler

- Oturumunuzda bildirilen schema tarafından açıklanır; tipik olarak onboarding belgesinin yolu (varsayılan `ONBOARDING.md`).

## Notlar

- Döndürülen bağlantı paylaşılmak içindir — yüklenen kılavuzu özel notlar değil, ekip tarafından görülebilir içerik olarak değerlendirin.
- Çalışma alanında henüz `ONBOARDING.md` yoksa önce bir tane yazın; araç var olanı paylaşır.

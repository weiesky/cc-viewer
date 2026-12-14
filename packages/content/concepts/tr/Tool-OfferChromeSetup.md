# OfferChromeSetup

Bir görev tarayıcı gerektirdiğinde ve hiçbiri bağlı değilken kullanıcıdan Claude in Chrome uzantısını yüklemesini ister. Kullanıcının uzantıyı bağlayıp bağlamadığını veya reddettiğini döndürür.

## Ne Zaman Kullanılır

- Bir görev tarayıcı kontrolü (Claude in Chrome uzantısı) gerektiriyor ve hiçbir tarayıcı bağlantısı algılanmadı

## Etkinleştirme

- Koşullu: etkileşimli oturumlarda tarayıcı gerektiren bir görev ortaya çıktığında ve uzantı algılanmadığında sunulur — oturum başına en fazla bir kez.

## Parametreler

- Zorunlu parametre yoktur; teklif metni ve akışı yerleşiktir. İsteğe bağlı alanlar oturumunuzda bildirilen schema tarafından açıklanır.

## Notlar

- Sonuç `connected` veya `not_now`'dur — bir reddi saygıyla karşılayın ve tekrar sormak yerine tarayıcı gerektirmeyen bir yol bulun.
- Oturum başına en fazla bir kez tetiklendiği için yalnızca tarayıcı gerçekten gerekli olduğunda teklif edin.

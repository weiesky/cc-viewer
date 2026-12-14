# SendToProjectContext

`/send-to-project` komutunun geçerli klasör ve hedef proje hakkında topladıklarını okur, böylece oturum bunlarla çalışabilir. Salt okunurdur ve yalnızca komutun çalıştığı turda kullanılabilir.

## Ne Zaman Kullanılır

- `/send-to-project` tarafından tetiklenen turda, kullanıcının başka bir projeye devretmek istediği toplanmış klasör/proje bağlamını görmek için

## Etkinleştirme

- Komutla sınırlıdır: yalnızca kullanıcının `/send-to-project` çalıştırdığı tur için kaydedilir; başka yerde çağrılması reddedilir.

## Parametreler

- Zorunlu parametre yoktur; komutun zaten topladığı bağlamı döndürür.

## Notlar

- İçerik bir kez döndürülür — oturumda daha sonra yeniden okumayı beklemek yerine ihtiyacınız olanı sonuçtan alın.
- Bağlamı okur, hiçbir şey göndermez; gerçek devir işlemini komut akışının kendisi gerçekleştirir.

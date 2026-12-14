# DeferredToolPlaceholder

Ertelenmiş araç yüklemesini etkin tutan ayrılmış bir yer tutucu. Kendi açıklaması bunu açıkça söyler: bu aracı asla çağırmayın.

## Ne Zaman Kullanılır

- Asla. Harness'ın ertelenmiş araç mekanizmasını bağlı tutabilmesi için vardır; kullanıcıya dönük hiçbir işlev görmez.

## Etkinleştirme

- Ertelenmiş araç yüklemesi etkinken her zaman mevcuttur — varsayılan durumdur, çünkü araç araması varsayılan olarak açıktır.
- Özel bir bayrak yoktur; araç araması kapalıyken kaybolur.

## Parametreler

- Kullanmaya değer hiçbir şey yok — araç bir yer tutucudur ve çağrılmamalıdır.

## Notlar

- Ertelenmiş bir araca ihtiyacınız varsa gerçek schema'sını `ToolSearch` ile getirin ve o aracı çağırın — asla bu yer tutucu üzerinden yönlendirmeyin.
- Bu adı bir araç listesinde görmek normal ve beklenen bir durumdur; ertelenmiş yüklemenin bir uygulama ayrıntısıdır, bir yetenek değildir.

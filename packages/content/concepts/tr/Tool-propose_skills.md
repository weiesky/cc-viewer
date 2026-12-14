# propose_skills

Kullanıcıya, Claude'un claude.ai hesabına kaydetmeyi önerdiği skill'lerin inceleme kartını gösterir — genellikle oturumun az önce oluşturduğu veya geliştirdiği skill'ler. Kullanıcı hangilerinin kalacağını seçer.

## Ne Zaman Kullanılır

- Oturumda bir veya daha fazla skill yazıldı ve kullanıcının hesabına kaydedilmeye hazır
- Kullanıcı bir iş akışının yeniden kullanılabilir bir skill olarak kalıcılaştırılmasını istedi

## Etkinleştirme

- Yalnızca belirli bulut oturumlarında (ör. bulut Cowork oturumları); düz terminal oturumlarında ve üçüncü taraf sağlayıcılarda kapalı.

## Parametreler

- Oturumunuzda bildirilen schema tarafından açıklanır; inceleme kartında gösterilecek önerilen skill'lerin (adlar ve gövdeler) bir listesini bekleyin.

## Notlar

- Araç adı küçük harfli snake_case'tir — `ProposeSkills` değil `propose_skills`. Atıfta bulunurken tam büyük/küçük harf eşleşmesini koruyun.
- Kart bir öneridir: kullanıcı karttaki girdileri kabul edene kadar hiçbir şey kaydedilmez.

# SearchPlugins

Kullanıcının yükleyebileceği eklentileri bulmak için claude.ai eklenti kataloğunda anahtar kelimeyle arama yapar.

## Ne Zaman Kullanılır

- Kullanıcı bir araç veya iş akışı için hangi eklentilerin olduğunu sorar ("Slack için bir eklenti var mı?")
- Bir eklentiyi `SuggestPluginInstall` ile yükleme kartı oluşturmadan önce tavsiye etmek istiyorsunuz

## Etkinleştirme

- Yalnızca bulut oturumlarında veya Desktop uygulamasında (`ListPlugins` sunan aynı oturumlar).
- Üçüncü taraf sağlayıcılarda veya düz terminal oturumunda kullanılamaz.

## Parametreler

- `query` / `keywords` (opsiyonel): Kataloğu filtrelemek için arama terimleri. Tam alan adları oturumunuzda bildirilen schema tarafından açıklanır.

## Örnekler

### Örnek 1: Slack ile ilgili eklentileri arama

```
SearchPlugins(query="slack")
```

## Notlar

- Bu, *katalogda* arama yapar; zaten etkin eklentiler için `ListPlugins` kullanın.
- Bulduğunuz bir eklenti için yükleme kartı oluşturmak üzere `SuggestPluginInstall` ile eşleştirin.

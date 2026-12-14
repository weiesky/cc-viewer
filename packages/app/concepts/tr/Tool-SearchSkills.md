# SearchSkills

Kullanıcının etkinleştirebileceği skill'ler için claude.ai skill kataloğunda anahtar kelimeyle arama yapar.

## Ne Zaman Kullanılır

- Kullanıcı bir görev için hangi skill'lerin olduğunu sorar ("X için bir skill var mı?")
- Bir skill'i `SuggestSkills` ile önermeden önce tavsiye etmek istiyorsunuz

## Etkinleştirme

- Yalnızca bulut oturumlarında veya Desktop uygulamasında (`ListPlugins` / `ListSkills` sunan aynı oturumlar).
- Üçüncü taraf sağlayıcılarda veya düz terminal oturumunda kullanılamaz.

## Parametreler

- `query` / `keywords` (opsiyonel): Kataloğu filtrelemek için arama terimleri. Tam alan adları oturumunuzda bildirilen schema tarafından açıklanır.

## Örnekler

### Örnek 1: İnceleme ile ilgili skill'leri arama

```
SearchSkills(query="code review")
```

## Notlar

- Bu, eklenebilir skill'lerin *kataloğunda* arama yapar; oturumda zaten etkin olan skill'ler için `ListSkills` kullanın.
- Bulduğunuz bir skill için ekleme kartı oluşturmak üzere `SuggestSkills` ile eşleştirin.

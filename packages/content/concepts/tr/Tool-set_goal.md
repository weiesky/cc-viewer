# set_goal

Oturum için bir hedef belirler: ayrı bir değerlendiricinin doğruladığı bir durma koşulu. Kullanıcının kendi sözleri hedefi zaten talep etmediyse Claude önce kullanıcıya sorar.

## Ne Zaman Kullanılır

- Kullanıcı Claude'dan doğrulanabilir bir koşul sağlanana kadar çalışmasını ister ("testler geçene kadar devam et")
- Uzun bir otonom çalıştırma objektif bir tamamlanma ölçütüne ihtiyaç duyar

## Etkinleştirme

- `/goal`'in kullanılabilir olmasını gerektirir: çalışma alanı güveni ve hooks etkin olmalıdır; `disableAllHooks` true olduğunda veya `allowManagedHooksOnly` ayarlandığında kullanılamaz.
- Agent (alt agent) bağlamlarında kullanılamaz.
- Son sürümlerde `ProposeGoal`'dan yeniden adlandırıldı (SDK giriş türü hâlâ `ProposeGoalInput`); ad küçük harfli snake_case'tir.

## Parametreler

- Hedef/koşul metni ve kullanıcı onayının gerekip gerekmediği — oturumunuzda bildirilen schema'ya bakın. Selefi `ProposeGoal` için belgelenen davranışla eşleştirin.

## Notlar

- Koşul ayrı bir değerlendirici tarafından kontrol edilir, bu yüzden onu nesnel biçimde ifade edin — "all tests pass" işe yarar, "the code is good" yaramaz.
- Kullanıcının istemediği hedefler, yürürlüğe girmeden önce onayını gerektirir.
- Selefi: [ProposeGoal](Tool-ProposeGoal.md) — önceki adı altındaki aynı oturum hedefi mekanizması.

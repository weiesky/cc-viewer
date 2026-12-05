# CC-Viewer

🌐 **Web sitesi ve özellik turu: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — 18 dilde mevcut.


Claude Code üzerine inşa edilmiş, kendi geliştirme deneyiminden damıtılmış bir Vibe Coding aracı:

1. Yetenek tavanını yükseltir — /ultraPlan ve /ultraReview komutlarını yerel olarak çalıştırırken proje kodunuzun Claude bulutuna tamamen ifşa olmasını engeller;
2. Çoklu cihaz uyumu — mobil cihazlarda programlama (yerel ağ üzerinden), web sürümü çeşitli senaryolara uyum sağlar, tarayıcı eklentilerine veya işletim sistemi bölünmüş ekranına kolayca gömülebilir ve native kurulum paketi de sunulur;
3. Eksiksiz log saklama — Claude Code'un tam payload'unu yakalama ve analiz etme yeteneği sağlar; loglama, sorun analizi, öğrenme ve tersine mühendislik için idealdir;
4. Öğrenme deneyimi paylaşımı — birçok öğrenme materyali ve geliştirme deneyimi biriktirilmiştir (sistemin çeşitli yerlerindeki "?" simgelerine bakın);
5. Native deneyimi korur — yalnızca Claude Code'un yeteneklerini geliştirir, çekirdekte herhangi bir önemli değişiklik yapmaz, native deneyimi korur;
6. Üçüncü taraf model uyumu — deepseek-v4-\*, GLM 5.1, Kimi K2.6 ile uyumludur; yerleşik cc-switch yeteneği ile üçüncü taraf araçlar arasında istediğiniz zaman sıcak geçiş yapabilirsiniz; sıcak geçiş iletişim kutusu ayrıca rol bazlı kaynakları da destekler — Main Agent, Sub-Agents ve Teammates'ın her biri farklı bir proxy profili kullanabilir (varsayılan: Main Agent'ı izle); Main Agent resmi endpoint ile yerleşik Default'u kullandığında rol ataması gizli ve uykuda kalır.

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

[English](../README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [Deutsch](./README.de.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Italiano](./README.it.md) | [Dansk](./README.da.md) | [Polski](./README.pl.md) | [Русский](./README.ru.md) | [العربية](./README.ar.md) | [Norsk](./README.no.md) | [Português (Brasil)](./README.pt-BR.md) | [ไทย](./README.th.md) | Türkçe | [Українська](./README.uk.md)

## Config Convergence & Cloud Sync (design doc)

How local config maps to a cloud database and the cloud-sync model (cloud-authoritative, local read-only fallback) is described in [Config Convergence & Cloud-Sync Advisory](./config-cloud-sync.md) ([中文](./config-cloud-sync.zh.md)). This is a proposal, not yet implemented.

Reverse-proxy base URL (CCV_BASE_URL): [docs/base-url.md](./base-url.md) ([中文](./base-url.zh.md)) — serve cc-viewer under a public URL path prefix (Host allowlist, WS upgrades, share/QR links follow automatically).

Remote prompt injection (POST /api/remote-prompt): [docs/remote-prompt.md](./remote-prompt.md) ([中文](./remote-prompt.zh.md)) — let an external script/agent write a prompt into a running session by project / sessionId / instanceKey, queued (btw) or interrupting (force).
* **Assistant-text stream (SSE):** `GET /api/external/assistant-stream?session=<uuid>` or `?project=<name>` lets a third party subscribe to mainAgent assistant text in real time (history replay then live). See [Assistant stream](./assistant-stream.md) ([中文](./assistant-stream.zh.md)).
* **Create workspace:** `POST /api/workspaces/create` (the HTTP mirror of `ccv --cwd`) creates a folder `${projectName}` under the workspace base (`CCV_WORKSPACES_ROOT`, default `~/cc-viewer-workspaces`), registers it, and spawns a child with that folder as its cwd — create + open, broadcasting `workspace_started`. See [Create workspace](./workspace-create.md) ([中文](./workspace-create.zh.md)).

## Kullanım

### Önkoşullar

* nodejs 22.19.0+ sürümünün kurulu olduğundan emin olun; [İndir ve kur](https://nodejs.org)
* claude code'un kurulu olduğundan emin olun; [Kurulum kılavuzu](https://github.com/anthropics/claude-code)

### ccv kurulumu

#### npm üzerinden kurulum

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### Homebrew üzerinden kurulum (macOS / Linux için önerilir)

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # Güncelleme için bunu kullanın; brew ile kurulan ccv için npm install -g kullanmayın
```

#### pnpm üzerinden kurulum (global)

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # Güncelleme için bunu kullanın; pnpm ile kurulan ccv için npm install -g kullanmayın
```

### Başlatma yöntemi

ccv, claude'un doğrudan yerine geçen bir araçtır: tüm parametreler claude'a aktarılır ve aynı zamanda Web Viewer başlatılır.

```bash
ccv                    # == claude (etkileşimli mod)
```

Yazarın en sık kullandığı komut şudur:

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # ccv tüm claude code başlatma parametrelerini iletir, istediğiniz gibi birleştirebilirsiniz
```

Belirli bir klasörde başlatmak için — yoksa oluşturulur — `--cwd` kullanın:

```bash
ccv --cwd my-project     # mkdir -p ./my-project, içine gir ve başlat
```

Programlama modunu başlattıktan sonra web sayfası otomatik olarak açılır.

cc-viewer'ın istemci sürümü de mevcuttur: [İndirme bağlantısı](https://github.com/weiesky/cc-viewer/releases)

### SDK modu (headless, `ccv --sdk`)

`ccv --sdk`, oturumu etkileşimli bir terminal yerine Agent SDK üzerinden çalıştırır — ana PTY yoktur, mesajlar web arayüzünden gönderilir ve diğer her şey (oturum logları, akışlı daktilo, kullanım istatistikleri) terminal moduyla aynı şekilde çalışır. Başlıkta hâlâ bir **Terminal** düğmesi bulunur, ancak bu düğme projenin PTY'sini değil, bağımsız bir karalama çok sekmeli kabuğu (SDK oturumuyla ilgisiz) açar.

```bash
ccv --sdk                # headless oturum; tarayıcıdan sohbet edin
ccv --sdk -c             # en son oturuma devam et
ccv --sdk --model sonnet # bir model seç
```

Onaylar (Bash/Edit/Write/WebFetch/…) tarayıcıda izin ver / reddet / oturum için izin ver olarak açılır ve `AskUserQuestion` / plan istemleri modallar olarak görünür. `rm -rf` (dosyaları siler) ve `npm publish` gibi yüksek riskli komutlar varsayılan olarak engellenir — `--d` ile bile; bu bloğu yalnızca açık **Tam otomatik onay** izin seviyesi kaldırır (izole konteynerler için tasarlanmıştır). `@anthropic-ai/claude-agent-sdk` paketini gerektirir (cc-viewer ile birlikte gelir); kullanılamıyorsa terminal moduna döner.

### 1.7.0 sürümüne yükseltme (log formatı v2)

1.7.0 sürümünden itibaren loglar, tek `.jsonl` dosyaları yerine oturum başına dizin biçiminde (wire-format v2) saklanır — diskte yaklaşık %90 daha az yer kaplar. Mevcut v1 `.jsonl` dosyaları asla değiştirilmez veya silinmez; log iletişim kutusu varsayılan olarak v2 oturumlarını listeler ve küçük bir “Eski (v1) logları görüntüle” girişi (eski dosyalar var olduğu sürece gösterilir) bunların görüntülenebileceği, taşınabileceği veya silinebileceği bir v1 görünümü açar. Başlangıçta, eski loglar bulunduğunda cc-viewer tek tıkla taşıma sunar (`claude -c` ile eski bir konuşmaya devam ederken şiddetle önerilir; bu konuşmanın ilk yarısı eski dosyalarda bulunur). Taşımayı terminalden de yapabilirsiniz:

```bash
ccv convert <project>   # tek bir projeyi taşı
ccv convert --all       # tüm projeleri taşı
ccv verify <v1-file>    # bir v1 dosyasını dönüştürülmüş oturumlarıyla karşılaştır
```

Bir oturum golden doğrulamasını geçemezse, tüm taşımayı başarısız kılmak yerine incelenmek üzere `sessions-quarantine/` içinde tutulur; diğer oturumlar yine de taşınır.

### Log modu

Hâlâ claude'un native aracını veya VS Code eklentisini kullanmaya alışkınsanız bu modu kullanın.

Bu modda `claude` çalıştırıldığında

otomatik olarak bir log süreci başlatılır ve istek logları \~/.claude/cc-viewer/*yourproject*/sessions/ altındaki oturum başına dizinlere kaydedilir (wire-format v2)

Log modunu başlat:

```bash
ccv -logger
```

Konsol belirli bir portu yazdıramadığında, varsayılan ilk başlangıç portu 127.0.0.1:7008'dir. Birden fazla örnek aynı anda çalışıyorsa portlar sırayla 7009, 7010 şeklinde devam eder.

Log modunu kaldır:

```bash
ccv --uninstall
```

### Sık karşılaşılan sorunların giderilmesi (Troubleshooting)

Eğer başlatma sorunlarıyla karşılaşıyorsanız nihai bir çözüm yolu vardır:
1. Adım: Herhangi bir dizinde claude code'u açın;
2. Adım: claude code'a aşağıdaki içeriği komut olarak verin:

```
我已经安装了cc-viewer这个npm包，但是执行ccv以后仍然无法有效运行。查看cc-viewer的cli.js 和 findcc.js，根据具体的环境，适配本地的claude code的部署方式。适配的时候修改范围尽量约束在findcc.js中。
```

Claude Code'un kendi başına hataları kontrol etmesine izin vermek, başkalarına danışmaktan veya herhangi bir belgeyi okumaktan daha etkilidir!

Yukarıdaki komut tamamlandıktan sonra findcc.js güncellenir. Projenizin sık sık yerel dağıtıma ihtiyacı varsa veya fork edilen kod sık sık kurulum sorunlarını çözmek zorundaysa, bu dosyayı saklayın; bir sonraki seferde doğrudan kopyalayabilirsiniz. Şu aşamada claude code kullanan birçok proje ve şirket mac'te değil, sunucu tarafında barındırılan ortamlarda dağıtım yapıyor, bu yüzden yazar findcc.js dosyasını ayırarak cc-viewer'ın kaynak kodu güncellemelerini takip etmeyi kolaylaştırmıştır.

Not: Bu uygulama claude-code-switch ve claude-code-router ile çakışır; proxy rekabeti sorunu vardır. Bu nedenle kullanırken claude-code-switch ve claude-code-router'ı mutlaka kapatın; cc-viewer içinde eşdeğer proxy hot-reload yeteneği sunulmaktadır.

### Diğer yardımcı komutlar

Bakınız:

```bash
ccv -h
```

### Sessiz mod (Silent Mode)

Varsayılan olarak `ccv`, `claude`'u sararken sessiz moddadır; terminal çıktınızın temiz kalmasını ve native deneyimle uyumlu olmasını sağlar. Tüm loglar arka planda yakalanır ve `http://localhost:7008` adresinden görüntülenebilir.

Yapılandırma tamamlandıktan sonra `claude` komutunu normal şekilde kullanın. İzleme arayüzüne erişmek için `http://localhost:7008` adresini ziyaret edin.

## Özellikler

### Zamanlanmış görevler

(+) menüsünden (sohbet giriş çubuğu veya terminal araç çubuğu) **Zamanlanmış görevler**'i açarak bir istemi bir programa göre çalıştırın: bir ön ayar (saatlik/günlük/hafta içi/haftalık), özel 5 alanlı cron veya tek seferlik bir zaman. Bir görev, istemi geçerli oturuma enjekte eder veya yeni bir yalıtılmış headless oturum başlatır (yalnızca SDK modu). Görevler proje başına saklanır ve küçük bir jitter ile sunucunun saat diliminde zamanlanır; işlemler arası dosya kilidi çift çalıştırmayı önler ve yeniden başlatma veya uyku sonrasında en son kaçırılan çalıştırma 7 gün içinde telafi edilir. **Şimdi çalıştır**, duraklat/sürdür, sil ve son 20 çalıştırmayı görebilirsiniz. Not: bir görev yalnızca `ccv` çalışırken çalışır. Görev istemi UltraPlan giriş panelini yeniden kullanır: bir uzman şablon sekmesi seçin (varsayılan «Boş şablon», sarmalayıcı yok) ve ekleri yapıştırın/yükleyin — sarmalayıcı ve yollar çalışma anında birleştirilir.

### Programlama modu

ccv ile başlattıktan sonra şunu göreceksiniz:

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

Düzenlemeyi tamamladıktan sonra kod diff'ini doğrudan görüntüleyebilirsiniz:

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

Dosyaları açıp manuel olarak programlayabilseniz de, manuel programlama önerilmez — bu, eski moda programlamadır!

### Mobil programlama

Hatta QR kodunu tarayarak mobil cihazlarda programlama yapabilirsiniz:

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

Mobil programlamaya dair hayallerinizi gerçekleştirin. Ayrıca bir eklenti mekanizması da var — kendi programlama alışkanlıklarınıza göre özelleştirmek isterseniz, ileride eklenti hooks güncellemelerini takip edebilirsiniz.

### Modele özgü sistem promptları

**Sistem promptunu düzenle** modalı (hamburger menü → Sistem promptunu düzenle) sekmelere ayrılmıştır:

* **Varsayılan** sekmesi: çalışma alanına `CC_SYSTEM.md` (üzerine yazma) veya `CC_APPEND_SYSTEM.md` (ekleme) dosyasını yazar; bir sonraki ccv başlatılışında enjekte edilir.
* **Model sekmeleri**: ada göre model ekleyin (`opus`, `Gemini3`, …), kapsam olarak **Genel** (`~/.claude/cc-viewer/system_prompt/`) veya **Çalışma alanı** (`<project>/system_prompt/`) seçin; her sekmenin kendi Ekle/Üzerine yaz anahtarı ve önizlemesi vardır. Eşleşme önce çözümlenen model kimliğindeki aileyi sabitler (ad aileyle eşleşmelidir; büyük/küçük harf ve `vendor/` gibi üretici önekleri yok sayılır); sürüm yalnızca bir aile içindeki girdileri sıralar ve eşleşmeyi asla engellemez — `opus`, `claude-opus-4-8[1m]` ile eşleşir ve bir `deepseek-v4-flash` girdisi `vendor/DeepSeek-V4.1-Flash-1017` için de geçerlidir. Çalışma alanı genele üstün gelir, en uzun ad kazanır, eşleşen bir girdi varsayılan dosyaların yerini tamamen alır.
* **Yerleşik ön ayarlar**: Kimi, DeepSeek, Qwen ve GLM model ailelerine derinlemesine uyarlanmış, ince ayarlı system promptlar — çözümlenen model eşleştiğinde ve hiçbir girdiniz eşleşmediğinde otomatik olarak enjekte edilir (dosyalarınız her zaman kazanır). Sekmedeki × ile devre dışı bırakılır.
* Sistem metni, oturum ortasında ana modelin sıcak geçişini izler ve (oturum, model) bazında sabitlenir (KV-cache yalnızca geçiş anında bir kez bozulur). Bir sekmeyi boş kaydetmek girdiyi siler. `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` tüm otomatik enjeksiyonu, `CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` yalnızca oturum içi izlemeyi devre dışı bırakır.

### Log modu (claude code'un eksiksiz oturumlarını görüntüleyin)

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* Claude Code'un gönderdiği tüm API isteklerini gerçek zamanlı olarak yakalar; orijinal metin olduğunu, kırpılmış logları değil (bu çok önemli!!!)
* Main Agent ve Sub Agent isteklerini otomatik olarak tanımlar ve etiketler (alt türler: Plan, Search, Bash)
* MainAgent istekleri Body Diff JSON'u destekler; bir önceki MainAgent isteğine göre farkları katlanmış olarak gösterir (yalnızca değişen/yeni alanlar)
* Her istek satır içinde Token kullanım istatistiklerini gösterir (giriş/çıkış Token, önbellek oluşturma/okuma, isabet oranı)
* Claude Code Router (CCR) ve diğer proxy senaryolarıyla uyumludur — API yol kalıbı eşleştirmesi ile yedek bir yol sağlar

<a href="https://www.star-history.com/?repos=weiesky%2Fcc-viewer&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&theme=dark&legend=top-left" />

    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left" />

    ![Star History Chart](https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left)
  </picture>
</a>

## License

MIT

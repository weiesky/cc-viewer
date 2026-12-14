# ArtifactCheck

Bir artifaktın (veya bir design-sync projesinin) yayınlama ön koşullarını kontrol eder ve koşullar sağlanmadığında yayınlamanın neden sürdürülemeyeceğini raporlar.

## Ne Zaman Kullanılır

- Yayınlamadan önce, yayın ortasında başarısız olmak yerine oturumun uygun olduğunu (plan, oturum açma, yetenek) doğrulamak için
- Reddedilen bir yayını teşhis etmek: araç hangi ön koşulun başarısız olduğunu raporlar

## Etkinleştirme

- Artifact araç setinin parçasıdır; `Artifact` ile aynı sınırlama. İlgili `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` bayrakları 2.1.346 ikili dosyasında mevcuttur; bu araca tam eşlemeleri kamuya açık şekilde belgelenmemiştir.

## Parametreler

- Oturumunuzda bildirilen schema tarafından açıklanır; kontrol edilecek artifakt URL'sini veya yayın niyetini bekleyin.

## Notlar

- Kesin davranış ikili dosya kanıtlarından (izin kuralı ve token muhasebesi dizeleri) çıkarılmıştır — ayrıntılara güvenmeden önce sürümünüzle doğrulayın.
- Başarılı bir kontrol hiçbir şey yayınlamaz; ardından `Artifact` aracının kendisiyle devam edin.

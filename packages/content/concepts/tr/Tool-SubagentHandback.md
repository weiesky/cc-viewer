# SubagentHandback

Bir alt agentın nihai raporunu sonucunu alan konuşmaya iletir. Auto modda, yerel bir alt agentın sonucunu ana konuşmaya bu şekilde geri verir.

## Ne Zaman Kullanılır

- Auto modda çalışan bir alt agentın içinde, işi bittiğinde ve nihai özetin alıcı konuşmaya ulaşması gerektiğinde

## Etkinleştirme

- `Agent` ile başlatılan yerel alt agentlar için auto modda varsayılan olarak açıktır (fork'lar hariç).
- `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK` ile devre dışı bırakın.
- Claude Code ≥ 2.1.271 gerektirir.

## Parametreler

- Oturumunuzda bildirilen schema tarafından açıklanır; nihai rapor/özet metnini taşıyan bir alan bekleyin.

## Notlar

- Handback bir *teslimat* adımıdır, ek iş değil: ana konuşmanın ihtiyaç duyduğu raporu oluşturun (sonuçlar, dosya yolları, uyarılar) ve bir kez geri verin.
- Fork edilmiş alt agentlar handback yapmaz — bağlamları doğrudan ana konuşmaya döner.

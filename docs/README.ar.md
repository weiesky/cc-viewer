# CC-Viewer

🌐 **الموقع وجولة الميزات: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — متوفّر بـ 18 لغة.


أداة Vibe Coding مبنية على Claude Code، تم تقطيرها من تجربة التطوير الذاتية:

1. رفع سقف القدرات — يمكنك تشغيل /ultraPlan و/ultraReview محليًا، مع تجنّب كشف كود مشروعك بالكامل لسحابة Claude؛
2. التوافق مع أجهزة متعددة في وقت واحد — يمكن البرمجة من الأجهزة المحمولة (داخل الشبكة المحلية)، وتتكيف النسخة الويب مع مختلف السيناريوهات، ويسهل تضمينها في إضافات المتصفح أو شاشة منقسمة لنظام التشغيل، كما تتوفر حزمة تثبيت أصلية؛
3. حفظ كامل للسجلات — توفر القدرة على اعتراض وتحليل payload كامل لـ claude code، ومناسبة لتسجيل السجلات وتحليل المشكلات والتعلم والاستفادة والهندسة العكسية؛
4. مشاركة خبرات التعلم — تم تجميع الكثير من مواد التعلم وخبرات التطوير (راجع علامات "؟" في مختلف أنحاء النظام)؛
5. الحفاظ على التجربة الأصلية — يقتصر على تعزيز قدرات claude code دون أي تعديلات جوهرية على النواة، مع الحفاظ على التجربة الأصلية؛
6. التوافق مع نماذج الطرف الثالث — يدعم deepseek-v4-\* وGLM 5.1 وKimi K2.6، مع قدرة cc-switch مدمجة، يمكنك التبديل الساخن بين أدوات الطرف الثالث في أي وقت؛ يدعم مربع حوار التبديل الساخن أيضًا مصادر حسب الدور — يمكن لكل من Main Agent وSub-Agents وTeammates استخدام ملف proxy مختلف (الافتراضي: اتباع Main Agent)؛ وعندما يستخدم Main Agent الخيار Default المدمج مع نقطة النهاية الرسمية، يبقى تعيين الأدوار مخفيًا وخاملًا.

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

[English](../README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [Deutsch](./README.de.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Italiano](./README.it.md) | [Dansk](./README.da.md) | [Polski](./README.pl.md) | [Русский](./README.ru.md) | العربية | [Norsk](./README.no.md) | [Português (Brasil)](./README.pt-BR.md) | [ไทย](./README.th.md) | [Türkçe](./README.tr.md) | [Українська](./README.uk.md)

## Config Convergence & Cloud Sync (design doc)

How local config maps to a cloud database and the cloud-sync model (cloud-authoritative, local read-only fallback) is described in [Config Convergence & Cloud-Sync Advisory](./config-cloud-sync.md) ([中文](./config-cloud-sync.zh.md)). This is a proposal, not yet implemented.

Reverse-proxy base URL (CCV_BASE_URL): [docs/base-url.md](./base-url.md) ([中文](./base-url.zh.md)) — serve cc-viewer under a public URL path prefix (Host allowlist, WS upgrades, share/QR links follow automatically).

Remote prompt injection (POST /api/remote-prompt): [docs/remote-prompt.md](./remote-prompt.md) ([中文](./remote-prompt.zh.md)) — let an external script/agent write a prompt into a running session by project / sessionId / instanceKey, queued (btw) or interrupting (force).
* **Assistant-text stream (SSE):** `GET /api/external/assistant-stream?session=<uuid>` or `?project=<name>` lets a third party subscribe to mainAgent assistant text in real time (history replay then live). See [Assistant stream](./assistant-stream.md) ([中文](./assistant-stream.zh.md)).
* **Create workspace:** `POST /api/workspaces/create` (the HTTP mirror of `ccv --cwd`) creates a folder `${projectName}` under the workspace base (`CCV_WORKSPACES_ROOT`, default `~/cc-viewer-workspaces`), registers it, and spawns a child with that folder as its cwd — create + open, broadcasting `workspace_started`. See [Create workspace](./workspace-create.md) ([中文](./workspace-create.zh.md)).

## طريقة الاستخدام

### المتطلبات المسبقة

* تأكد من تثبيت nodejs 22.19.0+؛ [التنزيل والتثبيت](https://nodejs.org)
* تأكد من تثبيت claude code؛ [دليل التثبيت](https://github.com/anthropics/claude-code)

### تثبيت ccv

#### التثبيت عبر npm

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### التثبيت عبر Homebrew (مُوصى به لـ macOS / Linux)

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # استخدم هذا للترقية؛ لا تستخدم npm install -g لترقية ccv المثبّت عبر brew
```

#### التثبيت عبر pnpm (عام)

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # استخدم هذا للترقية؛ لا تستخدم npm install -g لترقية ccv المثبّت عبر pnpm
```

### طريقة التشغيل

ccv هو بديل مباشر لـ claude، حيث يتم تمرير جميع المعاملات إلى claude مع تشغيل Web Viewer في الوقت نفسه.

```bash
ccv                    # == claude (الوضع التفاعلي)
```

أكثر أمر يستخدمه المؤلف نفسه هو

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # يمرر ccv جميع معاملات تشغيل claude code، ويمكنك دمجها كما تشاء
```

للبدء داخل مجلد محدد — يُنشأ تلقائياً إذا لم يكن موجوداً — استخدم `--cwd`:

```bash
ccv --cwd my-project     # mkdir -p ./my-project ثم الانتقال إليه والتشغيل
```

بعد تشغيل وضع البرمجة، ستُفتح صفحة الويب تلقائيًا.

يوفر cc-viewer أيضًا إصدار العميل: [رابط التنزيل](https://github.com/weiesky/cc-viewer/releases)

### وضع SDK (بدون واجهة، `ccv --sdk`)

يعمل `ccv --sdk` على تشغيل الجلسة عبر Agent SDK بدلاً من الطرفية التفاعلية — بدون PTY رئيسي، تُرسل الرسائل من واجهة الويب، ويعمل كل شيء آخر (سجلات الجلسة، الكتابة المتدفقة، إحصائيات الاستخدام) كما في وضع الطرفية. لا تزال الترويسة تعرض زر **Terminal**، لكنه يفتح صدفة scratch مستقلة متعددة التبويبات (لا علاقة لها بجلسة SDK)، وليس PTY الخاص بالمشروع.

```bash
ccv --sdk                # headless session; chat from the browser
ccv --sdk -c             # continue the most recent session
ccv --sdk --model sonnet # pick a model
```

تظهر موافقات (Bash/Edit/Write/WebFetch/…) في المتصفح مع خيارات السماح / الرفض / السماح للجلسة، وتظهر مطالبات `AskUserQuestion` / الخطة كنوافذ منبثقة. الأوامر عالية الخطورة مثل `rm -rf` (يحذف الملفات) و`npm publish` محظورة افتراضيًا — حتى مع `--d`؛ ولا يرفع هذا الحظر إلا مستوى **الموافقة التلقائية الكاملة** الصريح (مخصص للحاويات المعزولة). يتطلب حزمة `@anthropic-ai/claude-agent-sdk` (مضمّنة مع cc-viewer)؛ ويعود إلى وضع الطرفية إذا لم تكن متاحة.

### الترقية إلى 1.7.0 (تنسيق السجل v2)

منذ الإصدار 1.7.0، تُخزَّن السجلات بتنسيق دليل لكل جلسة (wire-format v2) بدلاً من ملفات `.jsonl` المنفردة — بحجم أقل على القرص بنحو 90%. لا يتم أبدًا تعديل أو حذف ملفات `.jsonl` من الإصدار v1 الموجودة؛ يعرض مربع حوار السجلات جلسات v2 افتراضيًا، ويوجد إدخال صغير باسم ”عرض السجلات القديمة (v1)“ (يظهر ما دامت الملفات القديمة موجودة) يفتح عرض v1 حيث يمكن استعراضها أو ترحيلها أو حذفها. عند بدء التشغيل، يوفّر cc-viewer ترحيلاً بنقرة واحدة عند العثور على سجلات قديمة (يُنصح به بشدة عند متابعة محادثة قديمة باستخدام `claude -c`، حيث يوجد نصفها الأول في الملفات القديمة). يمكنك أيضًا الترحيل من الطرفية:

```bash
ccv convert <project>   # ترحيل مشروع واحد
ccv convert --all       # ترحيل كل المشاريع
ccv verify <v1-file>    # التحقق من ملف v1 مقابل جلساته المحوّلة
```

إذا لم تجتَز جلسة التحقق الذهبي (golden)، تُحتجَز في `sessions-quarantine/` للفحص بدلاً من إفشال الترحيل بأكمله — وتُرحَّل بقية الجلسات كالمعتاد.

### وضع التسجيل (Logger)

إذا كنت ما زلت معتادًا على استخدام أداة claude الأصلية أو إضافة VS code، فيرجى استخدام هذا الوضع.

في هذا الوضع، عند تشغيل `claude`

سيتم تلقائيًا تشغيل عملية تسجيل تقوم بتسجيل سجلات الطلبات في أدلة لكل جلسة ضمن \~/.claude/cc-viewer/*yourproject*/sessions/ (wire-format v2)

تشغيل وضع التسجيل:

```bash
ccv -logger
```

عندما لا يمكن لوحدة التحكم طباعة منفذ محدد، يكون المنفذ الافتراضي الأول للتشغيل هو 127.0.0.1:7008. في حالة وجود عدة نسخ تعمل في وقت واحد، تتسلسل المنافذ مثل 7009 و7010.

إلغاء تثبيت وضع التسجيل:

```bash
ccv --uninstall
```

### استكشاف الأخطاء وإصلاحها (Troubleshooting)

إذا واجهت مشاكل في عدم القدرة على التشغيل، فهناك حل نهائي لاستكشاف الأخطاء:
الخطوة الأولى: افتح claude code في أي دليل؛
الخطوة الثانية: امنح claude code التعليمات التالية:

```
我已经安装了cc-viewer这个npm包，但是执行ccv以后仍然无法有效运行。查看cc-viewer的cli.js 和 findcc.js，根据具体的环境，适配本地的claude code的部署方式。适配的时候修改范围尽量约束在findcc.js中。
```

إن السماح لـ Claude Code بفحص الأخطاء بنفسه أكثر فعالية من استشارة أي شخص أو قراءة أي وثائق!

بعد إكمال التعليمات أعلاه، سيتم تحديث findcc.js. إذا كان مشروعك يحتاج إلى النشر المحلي بشكل متكرر، أو إذا كان الكود المُنسوخ (forked) يحتاج إلى حل مشاكل التثبيت بشكل متكرر، فاحتفظ بهذا الملف. في المرة القادمة يمكنك نسخه مباشرة. في المرحلة الحالية، تستخدم العديد من المشاريع والشركات claude code بنشر مستضاف على الخادم وليس على mac، لذلك فصل المؤلف ملف findcc.js لتسهيل تتبع تحديثات الكود المصدري لـ cc-viewer لاحقًا.

ملاحظة: يتعارض هذا التطبيق مع claude-code-switch وclaude-code-router، إذ توجد مشكلة تنافس على proxy، لذا عند الاستخدام يجب إغلاق claude-code-switch وclaude-code-router؛ يوفر cc-viewer داخليًا وظيفة تحديث ساخن للوكيل كبديل مكافئ.

### أوامر مساعدة أخرى

للاطلاع:

```bash
ccv -h
```

### الوضع الصامت (Silent Mode)

افتراضيًا، يعمل `ccv` في الوضع الصامت عند تغليف `claude`، مما يضمن بقاء مخرجات الطرفية الخاصة بك مرتبة ومتسقة مع التجربة الأصلية. يتم التقاط جميع السجلات في الخلفية ويمكن عرضها عبر `http://localhost:7008`.

بعد اكتمال الإعداد، استخدم أمر `claude` بشكل طبيعي. زر `http://localhost:7008` لعرض واجهة المراقبة.

## الميزات

### المهام المجدولة

افتح **المهام المجدولة** من قائمة (+) (شريط إدخال الدردشة أو شريط أدوات الطرفية) لتشغيل موجّه وفق جدول: إعداد مسبق (كل ساعة/يوميًا/أيام العمل/أسبوعيًا)، أو cron مخصص من 5 حقول، أو وقت لمرة واحدة. تُحقن المهمة في الجلسة الحالية أو تبدأ جلسة معزولة جديدة (وضع SDK فقط). تُخزَّن المهام لكل مشروع وتُجدول بالمنطقة الزمنية للخادم مع مهلة ت stagger صغيرة؛ ولا تتكرر عبر العمليات المتوازية بفضل قفل ملف عبر-العمليات، وتُستدرك آخر تشغيلة فائتة خلال 7 أيام بعد إعادة التشغيل أو السكون. يمكنك **التشغيل الآن** والإيقاف/الاستئناف والحذف ومراجعة آخر 20 تشغيلًا. ملاحظة: لا تُشغَّل المهمة إلا أثناء عمل `ccv`. يعيد موجّه المهمة استخدام لوحة إدخال UltraPlan: اختر تبويب قالب الخبير («قالب فارغ» افتراضيًا، بدون غلاف) والصق/ارفع المرفقات — يتم تجميع الغلاف والمسارات عند وقت التنفيذ.

### وضع البرمجة

بعد التشغيل باستخدام ccv ستشاهد:

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

يمكنك مباشرة عرض diff الكود بعد إتمام التحرير:

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

على الرغم من أنه يمكنك فتح الملفات والبرمجة يدويًا، إلا أن البرمجة اليدوية غير مُوصى بها — تلك هي البرمجة بالطريقة القديمة!

### البرمجة على الأجهزة المحمولة

يمكنك حتى مسح رمز QR لتحقيق البرمجة على الأجهزة المحمولة:

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

يلبي تصوراتك حول البرمجة على الأجهزة المحمولة، بالإضافة إلى ذلك توجد آلية للإضافات، وإذا كنت بحاجة إلى التخصيص وفقًا لعاداتك في البرمجة، يمكنك متابعة تحديثات hooks الإضافات لاحقًا.

### موجهات النظام الخاصة بكل نموذج

نافذة **تحرير موجه النظام** (قائمة الهامبرغر ← تحرير موجه النظام) مقسّمة إلى تبويبات:

* تبويب **افتراضي**: يكتب `CC_SYSTEM.md` (استبدال) أو `CC_APPEND_SYSTEM.md` (إلحاق) في مساحة العمل، ويُحقن عند التشغيل التالي لـ ccv.
* **تبويبات النماذج**: أضف نموذجًا بالاسم (`opus`، `Gemini3`، …) مع نطاق **عام** (`~/.claude/cc-viewer/system_prompt/`) أو **مساحة العمل** (`<project>/system_prompt/`)؛ ولكل تبويب مفتاح إلحاق/استبدال ومعاينة خاصة به. تُثبِّت المطابقة أولاً عائلة النموذج في المعرّف المستنتَج (يجب أن يطابق الاسم العائلة، مع تجاهل حالة الأحرف وأي بادئة مورّد مثل `vendor/`)؛ ولا يُستخدم الإصدار إلا لترتيب الإدخالات داخل العائلة ولا يمنع المطابقة أبدًا — فـ `opus` يطابق `claude-opus-4-8[1m]`، وإدخال `deepseek-v4-flash` ينطبق أيضًا على `vendor/DeepSeek-V4.1-Flash-1017`. مساحة العمل تتقدم على العام، والاسم الأطول يفوز، والإدخال المطابق يحل تمامًا محل الملفات الافتراضية.
* **الإعدادات المسبقة المدمجة**: موجّهات system مضبوطة ومتكيفة بعمق مع عائلات نماذج Kimi وDeepSeek وQwen وGLM — تُحقن تلقائيًا عندما يطابق النموذج المستنتَج ولا يطابق أي إدخال من إدخالاتك (ملفاتك تفوز دائمًا). يُعطَّل عبر × في التبويب.
* يتبع نص النظام التبديل الحار للنموذج الرئيسي أثناء الجلسة، ويُثبَّت لكل (جلسة، نموذج) (لا يُبنى KV-cache من جديد إلا مرة واحدة عند التبديل). حفظ تبويب فارغ يحذف الإدخال. عيّن `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` لتعطيل كل الحقن التلقائي، أو `CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` لتعطيل المتابعة أثناء الجلسة فقط.

### وضع التسجيل (عرض الجلسة الكاملة لـ claude code)

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* التقاط جميع طلبات API الصادرة من Claude Code في الوقت الفعلي، مع ضمان أنها هي النص الأصلي وليست سجلات تم اقتطاعها (هذا مهم جدًا!!!)
* التعرف التلقائي على طلبات Main Agent وSub Agent ووسمها (الأنواع الفرعية: Plan، Search، Bash)
* تدعم طلبات MainAgent ميزة Body Diff JSON، حيث تعرض الفرق عن طلب MainAgent السابق بشكل مطوي (تعرض فقط الحقول المتغيرة/الجديدة)
* يعرض كل طلب إحصائيات استخدام Token مدمجة (Token الإدخال/الإخراج، إنشاء/قراءة التخزين المؤقت، معدل الإصابة)
* متوافق مع Claude Code Router (CCR) وسيناريوهات الوكيل الأخرى — مع مطابقة أنماط مسار API كحل احتياطي

<a href="https://www.star-history.com/?repos=weiesky%2Fcc-viewer&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&theme=dark&legend=top-left" />

    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left" />

    ![Star History Chart](https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left)
  </picture>
</a>

## License

MIT

# نظرة عامة على أدوات Claude Code

يوفر Claude Code مجموعة من الأدوات المدمجة للنموذج عبر آلية tool_use في Anthropic API. تحتوي مصفوفة `tools` في كل طلب MainAgent على تعريفات JSON Schema الكاملة لهذه الأدوات، ويستدعيها النموذج في الاستجابة عبر كتل محتوى `tool_use`.

فيما يلي فهرس مصنف لجميع الأدوات.

## نظام الوكلاء

| الأداة | الغرض |
|--------|--------|
| [Agent](Tool-Agent.md) | بدء وكيل فرعي (SubAgent) لمعالجة المهام المعقدة متعددة الخطوات |
| [TaskOutput](Tool-TaskOutput.md) | الحصول على مخرجات المهام الخلفية |
| [TaskStop](Tool-TaskStop.md) | إيقاف مهمة خلفية قيد التشغيل |
| [TaskCreate](Tool-TaskCreate.md) | إنشاء عنصر في قائمة المهام المنظمة |
| [TaskGet](Tool-TaskGet.md) | الحصول على تفاصيل المهمة |
| [TaskUpdate](Tool-TaskUpdate.md) | تحديث حالة المهمة والتبعيات وغيرها |
| [TaskList](Tool-TaskList.md) | عرض جميع المهام |
| [ListAgents](Tool-ListAgents.md) | سرد الوكلاء المتاحين في الجلسة |
| [SubagentHandback](Tool-SubagentHandback.md) | تسليم التقرير النهائي لوكيل فرعي إلى المحادثة المستقبِلة |

## الفريق والتنسيق

| الأداة | الغرض |
|--------|--------|
| [SendMessage](Tool-SendMessage.md) | إرسال رسالة إلى وكيل آخر |
| [Workflow](Tool-Workflow.md) | تشغيل نص الأتمتة الحتمي متعدد الوكيل |
| [Monitor](Tool-Monitor.md) | دفق الأحداث من برنامج نصي طويل الأجل كإخطارات |
| [SendFile](Tool-SendFile.md) | إرسال ملفات إلى جلسة Claude Code أخرى |
| [SendUserFile](Tool-SendUserFile.md) | إرسال ملفات إلى المستخدم |
| [SendUserMessage](Tool-SendUserMessage.md) | إرسال رسالة إلى المستخدم (أداة Brief القديمة) |
| [EndConversation](Tool-EndConversation.md) | إنهاء المحادثة الحالية |

## عمليات الملفات

| الأداة | الغرض |
|--------|--------|
| [Read](Tool-Read.md) | قراءة محتوى الملفات (يدعم النصوص والصور وPDF وJupyter notebook) |
| [Edit](Tool-Edit.md) | تحرير الملفات عبر استبدال نصي دقيق |
| [Write](Tool-Write.md) | كتابة أو الكتابة فوق الملفات |
| [NotebookEdit](Tool-NotebookEdit.md) | تحرير خلايا Jupyter notebook |

## البحث

| الأداة | الغرض |
|--------|--------|
| [Glob](Tool-Glob.md) | البحث عن الملفات بمطابقة أنماط أسماء الملفات |
| [Grep](Tool-Grep.md) | البحث في محتوى الملفات باستخدام ripgrep |
| [ToolSearch](Tool-ToolSearch.md) | البحث وتحميل الأدوات المؤجلة/MCP عند الطلب |
| [DeferredToolPlaceholder](Tool-DeferredToolPlaceholder.md) | عنصر نائب محجوز يُبقي تحميل الأدوات المؤجلة نشطاً (لا يُستدعى أبداً) |

## الطرفية

| الأداة | الغرض |
|--------|--------|
| [Bash](Tool-Bash.md) | تنفيذ أوامر shell |
| [REPL](Tool-REPL.md) | تشغيل JavaScript في REPL خاص بـ Node.js دائم |
| [PowerShell](Tool-PowerShell.md) | تنفيذ أوامر PowerShell أصلياً (الصدفة الأساسية على Windows) |

## الويب

| الأداة | الغرض |
|--------|--------|
| [WebFetch](Tool-WebFetch.md) | جلب محتوى صفحات الويب ومعالجته بالذكاء الاصطناعي |
| [WebSearch](Tool-WebSearch.md) | استعلامات محرك البحث |
| [Artifact](Tool-Artifact.md) | نشر ملف HTML/Markdown كصفحة ويب مستضافة على claude.ai |
| [DesignSync](Tool-DesignSync.md) | مزامنة مكتبة المكونات المحلية مع مشروع claude.ai design-system |
| [ArtifactData](Tool-ArtifactData.md) | قراءة وكتابة قاعدة البيانات المشتركة خلف عنصر منشور |
| [ArtifactComments](Tool-ArtifactComments.md) | قراءة/الرد على تعليقات العنصر وإدارة اشتراكات المراقبة |
| [ArtifactCheck](Tool-ArtifactCheck.md) | فحص الشروط المسبقة لنشر العنصر والإبلاغ عن العوائق |

## التخطيط والتفاعل

| الأداة | الغرض |
|--------|--------|
| [EnterPlanMode](Tool-EnterPlanMode.md) | الدخول في وضع التخطيط لتصميم خطة التنفيذ |
| [ExitPlanMode](Tool-ExitPlanMode.md) | الخروج من وضع التخطيط وتقديم الخطة لموافقة المستخدم |
| [AskUserQuestion](Tool-AskUserQuestion.md) | طرح أسئلة على المستخدم للتوضيح أو اتخاذ القرارات |
| [ReportFindings](Tool-ReportFindings.md) | تقرير نتائج فحص الكود كقائمة مكتوبة لواجهة المستخدم |
| [TodoWrite](Tool-TodoWrite.md) | كتابة قائمة مهام منظمة للجلسة |
| [SendFeedback](Tool-SendFeedback.md) | إرسال ملاحظات منظمة حول Claude Code إلى Anthropic |
| [Projects](Tool-Projects.md) | إدارة مستندات قاعدة معرفة المشروع |
| [ProposeGoal](Tool-ProposeGoal.md) | اقتراح هدف إنجاز قابل للتحقق للجلسة |
| [set_goal](Tool-set_goal.md) | تعيين هدف للجلسة يتحقق منه مُقيِّم منفصل (أُعيدت تسميته من ProposeGoal) |
| [SendToProjectContext](Tool-SendToProjectContext.md) | قراءة السياق الذي جمعه `/send-to-project` (في ذلك الدور فقط) |
| [ShowOnboardingRolePicker](Tool-ShowOnboardingRolePicker.md) | عرض صف رقائق لاختيار الدور أثناء onboarding في Cowork |
| [ShareOnboardingGuide](Tool-ShareOnboardingGuide.md) | رفع `ONBOARDING.md` وإرجاع رابط مشاركة للزملاء |

## أشجار العمل

| الأداة | الغرض |
|--------|--------|
| [EnterWorktree](Tool-EnterWorktree.md) | إنشاء أو إدخال شجرة عمل git معزولة للجلسة |
| [ExitWorktree](Tool-ExitWorktree.md) | الخروج من جلسة شجرة العمل والاحتفاظ بها أو حذفها |

## الجدولة والإشعارات

| الأداة | الغرض |
|--------|--------|
| [CronCreate](Tool-CronCreate.md) | جدولة طلب على تعبير cron (متكرر أو لمرة واحدة) |
| [CronDelete](Tool-CronDelete.md) | إلغاء مهمة cron المجدولة |
| [CronList](Tool-CronList.md) | قائمة مهام cron المجدولة |
| [ScheduleWakeup](Tool-ScheduleWakeup.md) | تحديد وتيرة التكرارات /loop بجدولة الاستيقاظ التالي |
| [PushNotification](Tool-PushNotification.md) | إرسال إشعار سطح المكتب/الهاتف المحمول للمستخدم |
| [RemoteTrigger](Tool-RemoteTrigger.md) | إدارة روتين remote-trigger على claude.ai |
| [ReadNotifications](Tool-ReadNotifications.md) | قراءة إشعارات الجلسة المعلقة |

## الإضافات

| الأداة | الغرض |
|--------|--------|
| [Skill](Tool-Skill.md) | تنفيذ المهارات (slash command) |

## MCP والإضافات

| الأداة | الغرض |
|--------|--------|
| [ListMcpResources](Tool-ListMcpResources.md) | سرد الموارد التي تعرضها خوادم MCP المتصلة |
| [ReadMcpResource](Tool-ReadMcpResource.md) | قراءة مورد واحد من خادم MCP عبر URI |
| [ReadMcpResourceDir](Tool-ReadMcpResourceDir.md) | سرد مورد MCP بأسلوب دليل عبر URI |
| [SearchMcpRegistry](Tool-SearchMcpRegistry.md) | البحث في سجل موصلات MCP بالكلمات المفتاحية |
| [SuggestConnectors](Tool-SuggestConnectors.md) | استخراج تفاصيل الموصل من نتائج بحث السجل |
| [ListConnectors](Tool-ListConnectors.md) | سرد موصلات MCP المثبتة |
| [SuggestPluginInstall](Tool-SuggestPluginInstall.md) | عرض بطاقة تثبيت مكوِّن إضافي مضمّنة |
| [SuggestSkills](Tool-SuggestSkills.md) | عرض بطاقة مهارات قابلة للإضافة |
| [ListPlugins](Tool-ListPlugins.md) | سرد مكوِّنات claude.ai الإضافية المفعلة |
| [ListSkills](Tool-ListSkills.md) | سرد مهارات claude.ai المفعلة |
| [WaitForMcpServers](Tool-WaitForMcpServers.md) | انتظار خوادم MCP التي ما زالت تتصل (عند تعطيل بحث الأدوات) |
| [RefreshMcpTools](Tool-RefreshMcpTools.md) | إعادة استعلام قوائم أدوات خوادم MCP المتصلة وتطبيق التغييرات |
| [McpEvents](Tool-McpEvents.md) | سرد أنواع أحداث خادم MCP والاشتراك في أحدها |
| [SearchSkills](Tool-SearchSkills.md) | البحث في كتالوج مهارات claude.ai |
| [SearchPlugins](Tool-SearchPlugins.md) | البحث في كتالوج مكوِّنات claude.ai الإضافية |
| [propose_skills](Tool-propose_skills.md) | عرض بطاقة مراجعة للمهارات المقترحة لحفظها في الحساب |

## تكامل IDE

| الأداة | الغرض |
|--------|--------|
| [LSP](Tool-LSP.md) | استعلامات خادم اللغة (التعريفات والمراجع والرموز) |
| [OfferChromeSetup](Tool-OfferChromeSetup.md) | عرض تثبيت إضافة Claude in Chrome عند الحاجة إلى متصفح |

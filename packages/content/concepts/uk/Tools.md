# Перелік інструментів Claude Code

Claude Code надає моделі набір вбудованих інструментів через механізм tool_use API Anthropic. Масив `tools` кожного запиту MainAgent містить повні визначення JSON Schema цих інструментів, і модель викликає їх через `tool_use` content block у відповіді.

Нижче наведено категоризований індекс усіх інструментів.

## Система агентів

| Інструмент | Призначення |
|------------|-------------|
| [Agent](Tool-Agent.md) | Запуск підагента (SubAgent) для обробки складних багатокрокових завдань |
| [TaskOutput](Tool-TaskOutput.md) | Отримання виводу фонового завдання |
| [TaskStop](Tool-TaskStop.md) | Зупинка запущеного фонового завдання |
| [TaskCreate](Tool-TaskCreate.md) | Створення запису структурованого списку завдань |
| [TaskGet](Tool-TaskGet.md) | Отримання деталей завдання |
| [TaskUpdate](Tool-TaskUpdate.md) | Оновлення статусу завдання, залежностей тощо |
| [TaskList](Tool-TaskList.md) | Перелік усіх завдань |
| [ListAgents](Tool-ListAgents.md) | Перелік агентів, доступних у сесії |
| [SubagentHandback](Tool-SubagentHandback.md) | Доставка фінального звіту підагента до розмови, що отримує його результат |

## Команда та оркестровка

| Інструмент | Призначення |
|------------|-------------|
| [SendMessage](Tool-SendMessage.md) | Відправка повідомлення іншому агенту |
| [Workflow](Tool-Workflow.md) | Запуск детермінованого скрипту багатоагентної оркестровки |
| [Monitor](Tool-Monitor.md) | Потокове передавання подій від тривалого скрипту як сповіщень |
| [SendFile](Tool-SendFile.md) | Надсилання файлів іншій сесії Claude Code |
| [SendUserFile](Tool-SendUserFile.md) | Надсилання файлів користувачу |
| [SendUserMessage](Tool-SendUserMessage.md) | Надсилання повідомлення користувачу (застарілий інструмент Brief) |
| [EndConversation](Tool-EndConversation.md) | Завершення поточної розмови |

## Операції з файлами

| Інструмент | Призначення |
|------------|-------------|
| [Read](Tool-Read.md) | Читання вмісту файлу (підтримка тексту, зображень, PDF, Jupyter notebook) |
| [Edit](Tool-Edit.md) | Редагування файлу через точну заміну рядків |
| [Write](Tool-Write.md) | Запис або перезапис файлу |
| [NotebookEdit](Tool-NotebookEdit.md) | Редагування комірки Jupyter notebook |

## Пошук

| Інструмент | Призначення |
|------------|-------------|
| [Glob](Tool-Glob.md) | Пошук файлів за шаблоном імені файлу |
| [Grep](Tool-Grep.md) | Пошук вмісту файлів на основі ripgrep |
| [ToolSearch](Tool-ToolSearch.md) | Пошук і завантаження відкладених/MCP інструментів за вимогою |
| [DeferredToolPlaceholder](Tool-DeferredToolPlaceholder.md) | Зарезервована заглушка, що підтримує відкладене завантаження інструментів (ніколи не викликається) |

## Термінал

| Інструмент | Призначення |
|------------|-------------|
| [Bash](Tool-Bash.md) | Виконання shell-команд |
| [REPL](Tool-REPL.md) | Запуск JavaScript у постійному Node.js REPL |
| [PowerShell](Tool-PowerShell.md) | Виконання команд PowerShell нативно (основний shell у Windows) |

## Web

| Інструмент | Призначення |
|------------|-------------|
| [WebFetch](Tool-WebFetch.md) | Отримання вмісту веб-сторінки та обробка за допомогою AI |
| [WebSearch](Tool-WebSearch.md) | Запит до пошукової системи |
| [Artifact](Tool-Artifact.md) | Публікація файлу HTML/Markdown як розміщеної на claude.ai веб-сторінки |
| [DesignSync](Tool-DesignSync.md) | Синхронізація локальної бібліотеки компонентів з проектом claude.ai design-system |
| [ArtifactData](Tool-ArtifactData.md) | Читання й запис спільної бази даних за опублікованим артефактом |
| [ArtifactComments](Tool-ArtifactComments.md) | Читання/відповідь на коментарі артефакту та керування watch-підписками |
| [ArtifactCheck](Tool-ArtifactCheck.md) | Перевірка передумов публікації артефакту та звіт про блокувальники |

## Планування та взаємодія

| Інструмент | Призначення |
|------------|-------------|
| [EnterPlanMode](Tool-EnterPlanMode.md) | Вхід у режим планування, проєктування плану реалізації |
| [ExitPlanMode](Tool-ExitPlanMode.md) | Вихід з режиму планування та подання плану на затвердження користувачем |
| [AskUserQuestion](Tool-AskUserQuestion.md) | Запитання користувачу для уточнення або прийняття рішення |
| [ReportFindings](Tool-ReportFindings.md) | Звіт про висновки перевірки коду як типізований список для хост-інтерфейсу |
| [TodoWrite](Tool-TodoWrite.md) | Запис структурованого todo-списку для сесії |
| [SendFeedback](Tool-SendFeedback.md) | Надсилання структурованого відгуку про Claude Code до Anthropic |
| [Projects](Tool-Projects.md) | Керування документами бази знань проєкту |
| [ProposeGoal](Tool-ProposeGoal.md) | Пропозиція перевірюваної мети завершення для сесії |
| [set_goal](Tool-set_goal.md) | Встановлення мети сесії, яку перевіряє окремий оцінювач (перейменовано з ProposeGoal) |
| [SendToProjectContext](Tool-SendToProjectContext.md) | Читання контексту, зібраного `/send-to-project` (лише в тому ході) |
| [ShowOnboardingRolePicker](Tool-ShowOnboardingRolePicker.md) | Відображення рядка чипів вибору ролі під час онбордингу Cowork |
| [ShareOnboardingGuide](Tool-ShareOnboardingGuide.md) | Завантаження ONBOARDING.md і повернення посилання для поширення колегам |

## Робочі дерева

| Інструмент | Призначення |
|------------|-------------|
| [EnterWorktree](Tool-EnterWorktree.md) | Створення або вхід в ізольоване git робоче дерево для сесії |
| [ExitWorktree](Tool-ExitWorktree.md) | Вихід з сесії робочого дерева, зберігання або видалення його |

## Планування та сповіщення

| Інструмент | Призначення |
|------------|-------------|
| [CronCreate](Tool-CronCreate.md) | Планування підказки на вираз cron (повторювана або одноразова) |
| [CronDelete](Tool-CronDelete.md) | Скасування запланованого завдання cron |
| [CronList](Tool-CronList.md) | Отримання списку запланованих завдань cron |
| [ScheduleWakeup](Tool-ScheduleWakeup.md) | Власний темп ітерацій /loop путём планування наступного пробудження |
| [PushNotification](Tool-PushNotification.md) | Відправка сповіщення на робочий стіл/мобільний пристрій користувачу |
| [RemoteTrigger](Tool-RemoteTrigger.md) | Управління claude.ai remote-trigger підпрограмами |
| [ReadNotifications](Tool-ReadNotifications.md) | Читання очікуваних сповіщень сесії |

## Розширення

| Інструмент | Призначення |
|------------|-------------|
| [Skill](Tool-Skill.md) | Виконання навички (slash command) |

## MCP і розширення

| Інструмент | Призначення |
|------------|-------------|
| [ListMcpResources](Tool-ListMcpResources.md) | Перелік ресурсів, які надають підключені MCP-сервери |
| [ReadMcpResource](Tool-ReadMcpResource.md) | Читання одного ресурсу MCP-сервера за URI |
| [ReadMcpResourceDir](Tool-ReadMcpResourceDir.md) | Перелік каталогового MCP-ресурсу за URI |
| [SearchMcpRegistry](Tool-SearchMcpRegistry.md) | Пошук у реєстрі конекторів MCP за ключовим словом |
| [SuggestConnectors](Tool-SuggestConnectors.md) | Отримання деталей конекторів із результатів пошуку в реєстрі |
| [ListConnectors](Tool-ListConnectors.md) | Перелік встановлених конекторів MCP |
| [SuggestPluginInstall](Tool-SuggestPluginInstall.md) | Відображення вбудованої картки встановлення плагіна |
| [SuggestSkills](Tool-SuggestSkills.md) | Відображення картки навичок, доступних для додавання |
| [ListPlugins](Tool-ListPlugins.md) | Перелік увімкнених плагінів claude.ai |
| [ListSkills](Tool-ListSkills.md) | Перелік увімкнених навичок claude.ai |
| [WaitForMcpServers](Tool-WaitForMcpServers.md) | Очікування MCP-серверів, що ще підключаються (коли пошук інструментів вимкнено) |
| [RefreshMcpTools](Tool-RefreshMcpTools.md) | Повторний запит списків інструментів підключених MCP-серверів із застосуванням змін |
| [McpEvents](Tool-McpEvents.md) | Перелік типів подій MCP-сервера та підписка на одну з них |
| [SearchSkills](Tool-SearchSkills.md) | Пошук у каталозі навичок claude.ai |
| [SearchPlugins](Tool-SearchPlugins.md) | Пошук у каталозі плагінів claude.ai |
| [propose_skills](Tool-propose_skills.md) | Показ картки перегляду запропонованих навичок для збереження в акаунті |

## Інтеграція з IDE

| Інструмент | Призначення |
|------------|-------------|
| [LSP](Tool-LSP.md) | Запити мовного сервера (визначення, посилання, символи) |
| [OfferChromeSetup](Tool-OfferChromeSetup.md) | Пропозиція встановити розширення Claude in Chrome, коли потрібен браузер |

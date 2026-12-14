# Обзор инструментов Claude Code

Claude Code предоставляет модели набор встроенных инструментов через механизм tool_use API Anthropic. Массив `tools` в каждом запросе MainAgent содержит полные определения JSON Schema этих инструментов, а модель вызывает их в ответе через блоки content `tool_use`.

Ниже приведён категоризированный индекс всех инструментов.

## Система агентов

| Инструмент | Назначение |
|------|------|
| [Agent](Tool-Agent.md) | Запуск суб-агента (SubAgent) для обработки сложных многоэтапных задач |
| [TaskOutput](Tool-TaskOutput.md) | Получение результата фоновой задачи |
| [TaskStop](Tool-TaskStop.md) | Остановка работающей фоновой задачи |
| [TaskCreate](Tool-TaskCreate.md) | Создание записи в структурированном списке задач |
| [TaskGet](Tool-TaskGet.md) | Получение деталей задачи |
| [TaskUpdate](Tool-TaskUpdate.md) | Обновление статуса задачи, зависимостей и т.д. |
| [TaskList](Tool-TaskList.md) | Отображение списка всех задач |
| [ListAgents](Tool-ListAgents.md) | Перечисление агентов, доступных в сессии |
| [SubagentHandback](Tool-SubagentHandback.md) | Доставка финального отчёта суб-агента в принимающий разговор |

## Команда и оркестровка

| Инструмент | Назначение |
|------|------|
| [SendMessage](Tool-SendMessage.md) | Отправка сообщения другому агенту |
| [Workflow](Tool-Workflow.md) | Запуск детерминированного скрипта многоагентной оркестровки |
| [Monitor](Tool-Monitor.md) | Потоковая передача событий от долго работающего скрипта как уведомлений |
| [SendFile](Tool-SendFile.md) | Отправка файлов в другую сессию Claude Code |
| [SendUserFile](Tool-SendUserFile.md) | Отправка файлов пользователю |
| [SendUserMessage](Tool-SendUserMessage.md) | Отправка сообщения пользователю (устаревший инструмент Brief) |
| [EndConversation](Tool-EndConversation.md) | Завершение текущего разговора |

## Операции с файлами

| Инструмент | Назначение |
|------|------|
| [Read](Tool-Read.md) | Чтение содержимого файла (поддержка текста, изображений, PDF, Jupyter notebook) |
| [Edit](Tool-Edit.md) | Редактирование файла через точную замену строк |
| [Write](Tool-Write.md) | Запись или перезапись файла |
| [NotebookEdit](Tool-NotebookEdit.md) | Редактирование ячеек Jupyter notebook |

## Поиск

| Инструмент | Назначение |
|------|------|
| [Glob](Tool-Glob.md) | Поиск файлов по шаблону имени |
| [Grep](Tool-Grep.md) | Поиск по содержимому файлов на основе ripgrep |
| [ToolSearch](Tool-ToolSearch.md) | Поиск и загрузка отложенных/MCP инструментов по требованию |
| [DeferredToolPlaceholder](Tool-DeferredToolPlaceholder.md) | Зарезервированная заглушка, поддерживающая отложенную загрузку инструментов (никогда не вызывается) |

## Терминал

| Инструмент | Назначение |
|------|------|
| [Bash](Tool-Bash.md) | Выполнение команд shell |
| [REPL](Tool-REPL.md) | Выполнение JavaScript в постоянном Node.js REPL |
| [PowerShell](Tool-PowerShell.md) | Выполнение команд PowerShell нативно (основной shell в Windows) |

## Web

| Инструмент | Назначение |
|------|------|
| [WebFetch](Tool-WebFetch.md) | Получение содержимого веб-страниц и обработка с помощью AI |
| [WebSearch](Tool-WebSearch.md) | Запросы к поисковой системе |
| [Artifact](Tool-Artifact.md) | Публикация файла HTML/Markdown как размещённой на claude.ai веб-страницы |
| [DesignSync](Tool-DesignSync.md) | Синхронизация локальной библиотеки компонентов с проектом claude.ai design-system |
| [ArtifactData](Tool-ArtifactData.md) | Чтение и запись общей базы данных за опубликованным артефактом |
| [ArtifactComments](Tool-ArtifactComments.md) | Чтение/ответ на комментарии артефакта и управление подписками watch |
| [ArtifactCheck](Tool-ArtifactCheck.md) | Проверка предварительных условий публикации артефакта и отчёт о блокерах |

## Планирование и взаимодействие

| Инструмент | Назначение |
|------|------|
| [EnterPlanMode](Tool-EnterPlanMode.md) | Вход в режим планирования, проектирование плана реализации |
| [ExitPlanMode](Tool-ExitPlanMode.md) | Выход из режима планирования и отправка плана на утверждение пользователю |
| [AskUserQuestion](Tool-AskUserQuestion.md) | Задать вопрос пользователю для уточнения или принятия решения |
| [ReportFindings](Tool-ReportFindings.md) | Сообщение о выводах проверки кода как типизированного списка для хост-интерфейса |
| [TodoWrite](Tool-TodoWrite.md) | Запись структурированного списка дел для сессии |
| [SendFeedback](Tool-SendFeedback.md) | Отправка структурированного отзыва о Claude Code в Anthropic |
| [Projects](Tool-Projects.md) | Управление документами базы знаний проекта |
| [ProposeGoal](Tool-ProposeGoal.md) | Предложение проверяемой цели завершения сессии |
| [set_goal](Tool-set_goal.md) | Установка цели сессии, проверяемой отдельным оценщиком (переименован из ProposeGoal) |
| [SendToProjectContext](Tool-SendToProjectContext.md) | Чтение контекста, собранного `/send-to-project` (только в том ходе) |
| [ShowOnboardingRolePicker](Tool-ShowOnboardingRolePicker.md) | Рендер строки чипов выбора роли во время онбординга Cowork |
| [ShareOnboardingGuide](Tool-ShareOnboardingGuide.md) | Загрузка ONBOARDING.md и возврат ссылки для совместного доступа коллегам |

## Рабочие деревья

| Инструмент | Назначение |
|------|------|
| [EnterWorktree](Tool-EnterWorktree.md) | Создание или вход в изолированное git рабочее дерево для сессии |
| [ExitWorktree](Tool-ExitWorktree.md) | Выход из сессии рабочего дерева, сохранение или удаление его |

## Планирование и уведомления

| Инструмент | Назначение |
|------|------|
| [CronCreate](Tool-CronCreate.md) | Планирование подсказки на выражение cron (повторяющееся или одноразовое) |
| [CronDelete](Tool-CronDelete.md) | Отмена запланированного задания cron |
| [CronList](Tool-CronList.md) | Получение списка запланированных заданий cron |
| [ScheduleWakeup](Tool-ScheduleWakeup.md) | Самостоятельный темп итераций /loop путём планирования следующего пробуждения |
| [PushNotification](Tool-PushNotification.md) | Отправка уведомления на рабочий стол/мобильное устройство пользователю |
| [RemoteTrigger](Tool-RemoteTrigger.md) | Управление claude.ai remote-trigger подпрограммами |
| [ReadNotifications](Tool-ReadNotifications.md) | Чтение ожидающих уведомлений сессии |

## Расширения

| Инструмент | Назначение |
|------|------|
| [Skill](Tool-Skill.md) | Выполнение навыка (slash command) |

## MCP и расширения

| Инструмент | Назначение |
|------|------|
| [ListMcpResources](Tool-ListMcpResources.md) | Перечисление ресурсов, предоставляемых подключёнными MCP-серверами |
| [ReadMcpResource](Tool-ReadMcpResource.md) | Чтение одного ресурса MCP-сервера по URI |
| [ReadMcpResourceDir](Tool-ReadMcpResourceDir.md) | Перечисление MCP-ресурса каталогового типа по URI |
| [SearchMcpRegistry](Tool-SearchMcpRegistry.md) | Поиск по реестру MCP-коннекторов по ключевому слову |
| [SuggestConnectors](Tool-SuggestConnectors.md) | Разрешение деталей коннекторов из результатов поиска в реестре |
| [ListConnectors](Tool-ListConnectors.md) | Перечисление установленных MCP-коннекторов |
| [SuggestPluginInstall](Tool-SuggestPluginInstall.md) | Рендер inline-карточки установки плагина |
| [SuggestSkills](Tool-SuggestSkills.md) | Рендер карточки добавляемых навыков |
| [ListPlugins](Tool-ListPlugins.md) | Перечисление включённых плагинов claude.ai |
| [ListSkills](Tool-ListSkills.md) | Перечисление включённых навыков claude.ai |
| [WaitForMcpServers](Tool-WaitForMcpServers.md) | Ожидание ещё подключающихся MCP-серверов (когда поиск инструментов выключен) |
| [RefreshMcpTools](Tool-RefreshMcpTools.md) | Повторный запрос списков инструментов подключённых MCP-серверов с применением изменений |
| [McpEvents](Tool-McpEvents.md) | Перечисление типов событий MCP-сервера и подписка на одно из них |
| [SearchSkills](Tool-SearchSkills.md) | Поиск по каталогу навыков claude.ai |
| [SearchPlugins](Tool-SearchPlugins.md) | Поиск по каталогу плагинов claude.ai |
| [propose_skills](Tool-propose_skills.md) | Показ карточки проверки предложенных навыков для сохранения в аккаунте |

## Интеграция с IDE

| Инструмент | Назначение |
|------|------|
| [LSP](Tool-LSP.md) | Запросы языкового сервера (определения, ссылки, символы) |
| [OfferChromeSetup](Tool-OfferChromeSetup.md) | Предложение установить расширение Claude in Chrome, когда нужен браузер |

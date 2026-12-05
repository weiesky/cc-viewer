# CC-Viewer

🌐 **Сайт та огляд можливостей: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — доступно 18 мовами.


Інструмент Vibe Coding, побудований на основі Claude Code, у якому дистильовано власний досвід розробки:

1. Підвищення меж можливостей — запускайте /ultraPlan та /ultraReview локально, водночас уникаючи повного розкриття коду проєкту у хмарі Claude;
2. Адаптація до багатьох пристроїв — програмуйте з мобільного пристрою (у локальній мережі), вебверсія адаптується до різних сценаріїв, легко вбудовується у браузерні розширення чи розділений екран ОС, також доступний нативний інсталятор;
3. Повне збереження логів — повне перехоплення та аналіз payload Claude Code, ідеально для логування, налагодження, навчання та зворотної розробки;
4. Обмін навчальним досвідом — накопичено багато навчальних матеріалів і досвіду розробки (шукайте іконки «?» у різних місцях системи);
5. Збереження нативного досвіду — лише розширює можливості Claude Code без жодних суттєвих змін у ядрі, зберігаючи нативний досвід;
6. Підтримка сторонніх моделей — сумісний з deepseek-v4-\*, GLM 5.1, Kimi K2.6, вбудована функціональність cc-switch дозволяє перемикати сторонні інструменти на льоту; діалог гарячого перемикання також підтримує джерела за ролями — Main Agent, Sub-Agents і Teammates можуть використовувати різні профілі проксі (типово: слідкувати за Main Agent); коли Main Agent використовує вбудований Default з офіційним ендпоінтом, призначення ролей залишається прихованим і неактивним.

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

[English](../README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [Deutsch](./README.de.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Italiano](./README.it.md) | [Dansk](./README.da.md) | [Polski](./README.pl.md) | [Русский](./README.ru.md) | [العربية](./README.ar.md) | [Norsk](./README.no.md) | [Português (Brasil)](./README.pt-BR.md) | [ไทย](./README.th.md) | [Türkçe](./README.tr.md) | Українська

## Config Convergence & Cloud Sync (design doc)

How local config maps to a cloud database and the cloud-sync model (cloud-authoritative, local read-only fallback) is described in [Config Convergence & Cloud-Sync Advisory](./config-cloud-sync.md) ([中文](./config-cloud-sync.zh.md)). This is a proposal, not yet implemented.

Reverse-proxy base URL (CCV_BASE_URL): [docs/base-url.md](./base-url.md) ([中文](./base-url.zh.md)) — serve cc-viewer under a public URL path prefix (Host allowlist, WS upgrades, share/QR links follow automatically).

Remote prompt injection (POST /api/remote-prompt): [docs/remote-prompt.md](./remote-prompt.md) ([中文](./remote-prompt.zh.md)) — let an external script/agent write a prompt into a running session by project / sessionId / instanceKey, queued (btw) or interrupting (force).
* **Assistant-text stream (SSE):** `GET /api/external/assistant-stream?session=<uuid>` or `?project=<name>` lets a third party subscribe to mainAgent assistant text in real time (history replay then live). See [Assistant stream](./assistant-stream.md) ([中文](./assistant-stream.zh.md)).
* **Create workspace:** `POST /api/workspaces/create` (the HTTP mirror of `ccv --cwd`) creates a folder `${projectName}` under the workspace base (`CCV_WORKSPACES_ROOT`, default `~/cc-viewer-workspaces`), registers it, and spawns a child with that folder as its cwd — create + open, broadcasting `workspace_started`. See [Create workspace](./workspace-create.md) ([中文](./workspace-create.zh.md)).

## Використання

### Передумови

* Переконайтеся, що встановлено nodejs 22.19.0+; [Завантажити та встановити](https://nodejs.org)
* Переконайтеся, що встановлено claude code; [Посібник з установлення](https://github.com/anthropics/claude-code)

### Встановлення ccv

#### Встановлення через npm

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### Встановлення через Homebrew (рекомендовано для macOS / Linux)

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # для оновлення використовуйте саме це; ccv, встановлений через brew, не оновлюйте через npm install -g
```

#### Встановлення через pnpm (глобально)

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # для оновлення використовуйте саме це; ccv, встановлений через pnpm, не оновлюйте через npm install -g
```

### Спосіб запуску

ccv — це прямий замінник claude: усі аргументи передаються до claude, водночас запускається Web Viewer.

```bash
ccv                    # == claude (інтерактивний режим)
```

Найчастіше автор використовує таку команду:

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # ccv передає всі аргументи запуску claude code — комбінуйте їх як завгодно
```

Щоб запустити у вказаній папці — її буде створено, якщо вона відсутня — використайте `--cwd`:

```bash
ccv --cwd my-project     # mkdir -p ./my-project, перейти в неї та запустити
```

Після запуску в режимі програмування вебсторінка відкриється автоматично.

cc-viewer також постачається як клієнтська версія: [Сторінка завантаження](https://github.com/weiesky/cc-viewer/releases)

### Режим SDK (headless, `ccv --sdk`)

`ccv --sdk` запускає сесію через Agent SDK замість інтерактивного термінала — без головного PTY; повідомлення надсилаються з вебінтерфейсу, а все інше (журнали сесії, потоковий друк, статистика використання) працює так само, як у режимі термінала. У шапці і надалі є кнопка **Термінал**, але вона відкриває автономну чернеткову багатовкладкову оболонку (не пов'язану з сесією SDK), а не проєктний PTY.

```bash
ccv --sdk                # headless-сесія; чат із браузера
ccv --sdk -c             # продовжити останню сесію
ccv --sdk --model sonnet # обрати модель
```

Запити на підтвердження (Bash/Edit/Write/WebFetch/…) з'являються в браузері з варіантами allow / deny / allow-for-session, а `AskUserQuestion`/запити плану відображаються як модальні вікна. Ризиковані команди як-от `rm -rf` (видаляє файли) і `npm publish` блокуються за замовчуванням — навіть із `--d`; лише явний рівень дозволу **Повне авто-схвалення** знімає цей блок (призначено для ізольованих контейнерів). Потрібен пакет `@anthropic-ai/claude-agent-sdk` (входить до складу cc-viewer); якщо його немає, використовується режим термінала.

### Оновлення до 1.7.0 (формат логів v2)

Починаючи з версії 1.7.0, логи зберігаються у форматі каталогу на кожну сесію (wire-format v2) замість окремих файлів `.jsonl` — це приблизно на 90% менше місця на диску. Наявні файли `.jsonl` v1 ніколи не змінюються й не видаляються; діалог логів за замовчуванням показує сесії v2, а невеликий пункт «Показати застарілі логи (v1)» (відображається, доки існують старі файли) відкриває подання v1, де їх можна переглянути, мігрувати або видалити. Під час запуску cc-viewer пропонує міграцію в один клік, коли знаходить застарілі логи (наполегливо рекомендовано під час продовження старої розмови командою `claude -c`, перша половина якої зберігається у старих файлах). Мігрувати можна й із терміналу:

```bash
ccv convert <project>   # мігрувати один проєкт
ccv convert --all       # мігрувати всі проєкти
ccv verify <v1-file>    # перевірити файл v1 щодо його сконвертованих сесій
```

Якщо сесія не проходить golden-перевірку, її відкладають у `sessions-quarantine/` для перевірки замість того, щоб зривати всю міграцію — решта сесій мігрує як звичайно.

### Режим логування

Якщо ви все ще звикли користуватися нативним інструментом claude або розширенням VS Code, використовуйте цей режим.

У цьому режимі запуск `claude`

автоматично запустить процес логування, який записуватиме логи запитів до каталогів на кожну сесію в \~/.claude/cc-viewer/*yourproject*/sessions/ (wire-format v2)

Увімкнення режиму логування:

```bash
ccv -logger
```

Коли консоль не може вивести конкретний порт, за замовчуванням першим портом запуску є 127.0.0.1:7008. За одночасної наявності кількох екземплярів порти продовжуються по черзі — 7009, 7010 тощо.

Видалення режиму логування:

```bash
ccv --uninstall
```

### Усунення поширених проблем (Troubleshooting)

Якщо у вас виникли проблеми із запуском, є остаточний спосіб розв'язання:
Крок 1: Відкрийте claude code у будь-якому каталозі;
Крок 2: Дайте claude code інструкцію такого змісту:

```
我已经安装了cc-viewer这个npm包，但是执行ccv以后仍然无法有效运行。查看cc-viewer的cli.js 和 findcc.js，根据具体的环境，适配本地的claude code的部署方式。适配的时候修改范围尽量约束在findcc.js中。
```

Дозволити Claude Code самому перевіряти помилки — це ефективніше за консультації будь-кого та читання будь-якої документації!

Після виконання вищевказаної інструкції findcc.js буде оновлено. Якщо ваш проєкт часто потребує локального розгортання або якщо форкнутому коду часто доводиться розв'язувати проблеми з установленням, збереження цього файлу буде доцільним. Наступного разу його можна просто скопіювати. На цьому етапі багато проєктів і компаній, що використовують claude code, розгортають його не на mac, а на хостингу серверних середовищ, тому автор виокремив файл findcc.js, щоб надалі було легше відстежувати оновлення вихідного коду cc-viewer.

Примітка: цей застосунок конфліктує з claude-code-switch та claude-code-router через конкуренцію за proxy, тому при використанні обов'язково вимкніть claude-code-switch та claude-code-router; усередині cc-viewer надається функція гарячого оновлення проксі як рівноцінна заміна.

### Інші допоміжні команди

Перегляд:

```bash
ccv -h
```

### Тихий режим (Silent Mode)

За замовчуванням `ccv` під час обгортання `claude` перебуває в тихому режимі, забезпечуючи чистий вивід терміналу та узгодженість із нативним досвідом. Усі логи захоплюються у фоновому режимі та доступні для перегляду за адресою `http://localhost:7008`.

Після налаштування використовуйте команду `claude` як зазвичай. Відвідайте `http://localhost:7008` для доступу до інтерфейсу моніторингу.

## Можливості

### Заплановані завдання

Відкрийте **Заплановані завдання** з меню (+) (рядок введення чату або панель інструментів термінала), щоб запускати промпт за розкладом: пресет (щогодини/щодня/будні/щотижня), власний 5-польовий cron або одноразовий час. Завдання вводить промпт у поточний сеанс або запускає новий ізольований headless-сеанс (лише режим SDK). Завдання зберігаються за проєктом і плануються в часовому поясі сервера з невеликим джитером; міжпроцесне файлове блокування запобігає подвійному запуску, а після перезапуску або сну останній пропущений запуск наздоганяється протягом 7 днів. Доступні **Запустити зараз**, пауза/відновлення, видалення та останні 20 запусків. Примітка: завдання виконується лише за працюючого `ccv`. Промпт завдання повторно використовує панель вводу UltraPlan: виберіть вкладку шаблону експерта (за замовчуванням «Порожній шаблон», без обгортки) та вставте/завантажте вкладення — обгортка та шляхи складаються в момент виконання.

### Режим програмування

Після запуску за допомогою ccv ви побачите:

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

Ви можете переглядати diff коду одразу після завершення редагування:

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

Хоча ви можете відкривати файли і програмувати вручну, ручне програмування не рекомендоване — це старомодне програмування!

### Мобільне програмування

Ви навіть можете відсканувати QR-код, щоб програмувати з мобільного пристрою:

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

Втілюйте свою уяву про мобільне програмування. Крім того, існує механізм плагінів — якщо вам потрібно налаштувати все під власні звички програмування, слідкуйте за оновленнями hooks для плагінів.

### Системні промпти для окремих моделей

Модальне вікно **Редагувати системний промпт** (гамбургер-меню → Редагувати системний промпт) поділене на вкладки:

* Вкладка **За замовчуванням**: записує `CC_SYSTEM.md` (перевизначення) або `CC_APPEND_SYSTEM.md` (додавання) у робочий простір; впроваджується під час наступного запуску ccv.
* **Вкладки моделей**: додайте модель за назвою (`opus`, `Gemini3`, …) з областю **Глобально** (`~/.claude/cc-viewer/system_prompt/`) або **Робочий простір** (`<project>/system_prompt/`); кожна вкладка має власний перемикач «Додати/Перевизначити» та попередній перегляд. Зіставлення спочатку фіксує сімейство моделі у визначеному ID (назва має відповідати сімейству; регістр і префікс постачальника на кшталт `vendor/` ігноруються); версія лише впорядковує записи всередині сімейства й ніколи не заважає збігу — `opus` збігається з `claude-opus-4-8[1m]`, а запис `deepseek-v4-flash` застосовується й до `vendor/DeepSeek-V4.1-Flash-1017`. Робочий простір має пріоритет над глобальним, перемагає найдовша назва, знайдений запис повністю замінює файли за замовчуванням.
* **Вбудовані пресети**: налаштовані system prompt, глибоко адаптовані під сімейства моделей Kimi, DeepSeek, Qwen і GLM — впроваджуються автоматично, коли визначена модель збігається, а жоден із ваших записів не збігається (ваші файли завжди перемагають). Вимкнення через × на вкладці.
* Системний текст слідкує за гарячим перемиканням основної моделі посеред сесії, фіксується для пари (сесія, модель) (KV-кеш скидається лише один раз під час перемикання). Збереження порожньої вкладки видаляє запис. `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` вимикає будь-яке автоматичне впровадження, `CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` — лише відстеження під час сесії.

### Режим логування (перегляд повної сесії claude code)

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* Захоплення всіх API-запитів від Claude Code у реальному часі — гарантується оригінал, а не урізані логи (це дуже важливо!!!)
* Автоматичне розпізнавання та маркування запитів Main Agent і Sub Agent (підтипи: Plan, Search, Bash)
* Запити MainAgent підтримують Body Diff JSON — відмінності від попереднього запиту MainAgent показуються згорнутими (лише змінені/нові поля)
* Кожен запит відображає вбудовану статистику використання Token (вхідні/вихідні Token, створення/читання кешу, частота влучань)
* Сумісність із Claude Code Router (CCR) та іншими проксі-сценаріями — резервне зіставлення запитів за шаблонами шляху API

<a href="https://www.star-history.com/?repos=weiesky%2Fcc-viewer&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&theme=dark&legend=top-left" />

    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left" />

    ![Star History Chart](https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left)
  </picture>
</a>

## License

MIT

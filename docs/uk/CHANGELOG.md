# Журнал змін

English: [../../CHANGELOG.md](../../CHANGELOG.md)

> Призначення: українська копія журналу змін релізів (`0.2.2`, `0.2.1`, `0.2.0`, `0.1.0`), історія версій формату конфігурації `ai-agent` (`standardVersion` у `.opencode/config/defaults.json`) і порядок оновлення проєктів.

Формат: [Keep a Changelog](https://keepachangelog.com/), версії семантичні. Розділ «Формат конфігурації» нижче відстежує `standardVersion` (зараз 1.1.0), окрему від версії релізу (зараз 0.2.2). Мажорна версія формату змінює реєстри або профілі несумісно, мінорна додає можливості, патч виправляє.

## Релізи

### [0.2.2] - 2026-12-18

Патч-реліз, знайдений під час оновлення першого проєкту-господаря із закріпленої версії.

#### Виправлено

- Bootstrap `.opencode/ai-agent-bootstrap.mjs` передає інсталятору `--with-tests`, якщо lock-файл каже, що господар встановлював тести. Раніше чистий checkout такого господаря втрачав `tests/ai/` у lock-файлі й у керованому блоці `.gitignore`, тому після bootstrap `git status` був не чистим. Тепер кожен тест чистого checkout перевіряє порожній `git status` після bootstrap.
- `withFileLockSync` у `scripts/ai/lib/context.mjs` зберігає причину помилки таймауту й більше не присвоює значення, яке не використовується (два правила суворіших конфігурацій ESLint у господарях).

### [0.2.1] - 2026-12-18

Патч-реліз. Поведінка менеджера не змінюється.

#### Виправлено

- Тести, що встановлюються в проєкт-господар з `--with-tests`, більше не припускають файлів репозиторію менеджера: `tests/ai/prompts.test.mjs` пропускається поза репозиторієм менеджера, а `tests/ai/settings-layers.test.mjs` приймає змінений `defaults.json`. У v0.2.0 ці два файли ламали `node --test tests/ai/*.test.mjs` (15 тестів) у господаря з власним `defaults.json`.

### [0.2.0] - 2026-12-18

#### Додано

- Англійська й українська локалізація командного рядка, документації й вебпанелі. Мову задають `AI_LANG` або ключ `language` (`auto`, `en`, `uk`); `README.uk.md` і `docs/uk/` це українська документація, `README.md` і `docs/` англійська.
- Статистика типово ввімкнена; `AI_STATS=0` вимикає. Записи з полем `id` не рахуються двічі, нове необов'язкове поле і група `task`, команда `ai-agent stats export --format json|csv`, а `stats` фільтрує за періодом (`--since`, `--until`), проєктом, агентом, моделлю, провайдером, сесією й задачею.
- Результати задач і аналітика: `ai-agent task begin|end|accept|reject|fail|abandon|test|review|list|show` записує явний результат задачі в `.opencode/runtime/outcomes.jsonl`, а `ai-agent analytics` показує частку успіху, токени, час, повтори й збої за моделлю, агентом, провайдером, типом задачі чи днем. Частці потрібна мінімальна вибірка (типово 5 вирішених задач), нижче якої показується «Недостатньо даних». `analytics recommend` і `analytics simulate` детерміновані й не викликають AI. Див. [analytics.md](analytics.md).
- Необов'язковий AI Advisor (`ai-agent advisor analyze|recommend|propose|list|show|preview|apply|reject|rollback`), типово вимкнений. Він надсилає лише зведені дані моделі, яку перелічує OpenCode і дозволяє активний профіль, перетворює відповідь на пропозицію типу `assign-role` і застосовує її лише після перегляду та `--yes`, із резервною копією та відкатом. Його токени рахуються окремо від аналітики задач. Див. [advisor.md](advisor.md).
- Локальна вебпанель `ai-agent web start|stop|status|open` на loopback-адресі з автоматичним вільним портом: сторінки Dashboard, Agents, Profiles, Statistics, Analytics, Sessions and queue, Settings і AI Advisor; перемикач English / Українська; бібліотека графіків (MIT) входить до репозиторію з повідомленням про ліцензію.
- Шари налаштувань: нове джерело «перевизначення користувача» (блок `overrides` у `.opencode/local.json`), команда `ai-agent config list|get|set|reset`, видиме джерело кожного значення, блокування `AI_STATS` і `AI_WEB_ENABLED`.
- Нові налаштування й змінні: `language` (`AI_LANG`), `web.enabled`, `web.host`, `web.port`, `web.autoPort` (`AI_WEB_ENABLED`, `AI_WEB_HOST`, `AI_WEB_PORT`, `AI_WEB_AUTO_PORT`), `analytics.enabled` (`AI_ANALYTICS`), `advisor.enabled` (`AI_ADVISOR_ENABLED`), `advisor.model` (`AI_ADVISOR_MODEL`), `AI_AGENT_CACHE` для bootstrap.
- Закріплена (pinned) Git-інтеграція проєктів-господарів: поле `gitMode` у lock-файлі, bootstrap `.opencode/ai-agent-bootstrap.mjs`, скрипт `ai:prepare`, `install --git-mode vendored|pinned`, команди `ai-agent git status` і `ai-agent git untrack`.
- Git-субмодуль як рекомендований спосіб встановлення: коли `--from` це субмодуль, зареєстрований у `.gitmodules`, lock-файл записує його в полі `submodule`, bootstrap ініціалізує його на свіжому клоні й перевіряє за lock-файлом, а `version`, `doctor` і `git status` його показують. `scripts/ai/manifest.json` має поле `compat` (версії Node.js і OpenCode), яке показує `ai-agent version`.
- `ai-agent uninstall --managed [--keep-runtime] [--export-stats <файл>] [--yes]` видаляє керовані файли, що ще відповідають lock-файлу, lock-файл, bootstrap, згенеровану конфігурацію, скрипти менеджера в `package.json` і керований блок `.gitignore`. Без `--yes` друкує план. Власні файли, `local.json` і чужу конфігурацію вона зберігає, а субмодуль не чіпає.
- Інструкції для AI-агента зі «Швидким стартом» в обох README: [prompts/INSTALL.uk.md](../../prompts/INSTALL.uk.md), [prompts/UPDATE.uk.md](../../prompts/UPDATE.uk.md), [prompts/REMOVE.uk.md](../../prompts/REMOVE.uk.md) та їхні англійські пари. Вони встановлюють і оновлюють менеджер лише з перевіреного анотованого тега релізу, досяжного з `main`, показують план і чекають дозволу користувача.
- Документація: `docs/commands.md`, `models-and-profiles.md`, `statistics.md`, `analytics.md`, `advisor.md`, `web-panel.md`, `git-integration.md`, `troubleshooting.md`, `examples.md`, `security.md`, `license.md`, `configuration.md` і `updating.md` у двох мовах; оновлено `.env.example`.

#### Змінено

- `stats.enabled` типово `true`. Значення `stats.enabled` у `defaults.json` ігнорується, а початковий файл його більше не містить.
- Порядок джерел для ключів із таблиці в [configuration.md](configuration.md#шари-налаштувань): перевизначення користувача, змінні `AI_*`, `local.json`, `defaults.json`, вбудовані значення. Для решти ключів порядок версії 0.1.0 не змінився. `use`, `provider` і `assign` як і раніше пишуть верхній рівень `local.json`.
- Для проєкту без lock-файла `install --from` вибирає режим `pinned`: рушій відновлюється з закріпленої версії й ігнорується Git. Керований блок `.gitignore` залежить від `gitMode`.
- `scripts/ai/manifest.json` має групи `bootstrap` і `prompts`.
- Ідентифікатори статистики: id повтору це `r:<session>:<messageId>:<attempt>`; id результатів мають випадковий суфікс, тож два записи одного виду в ту саму мілісекунду зберігаються обидва; у `stats export --format csv` текстова комірка, що починається з `=`, `+`, `-`, `@`, табуляції чи повернення каретки, отримує на початку лапку; рядки `--by model` мають ключі `<провайдер>/<модель>`, коли два провайдери повідомляють однакову назву моделі.
- Файли тестів і короткий англомовний огляд тестів: [docs/testing.md](../testing.md); повний перелік: [testing.md](testing.md).

#### Безпека

- Вебпанель: у документації описано модель загроз. Токен і перевірки `Host` та `Origin` захищають від інших вебсторінок і DNS rebinding, а не від іншого облікового запису операційної системи на тому самому комп'ютері; панель це локальний інструмент для одного користувача. `web start` і `web open` захищає блокування `.opencode/runtime/web.start.lock`, тож одночасні запуски дають одну панель, а `web.json` вважається довіреним, лише коли його host це loopback-адреса, а url збігається з host і портом.
- Кінці рядків: `install --from` додає в `.gitattributes` господаря керований блок, що тримає `.opencode/ai-agent-bootstrap.mjs` на LF (ризик із `core.autocrlf`); bootstrap порівнює власну контрольну суму після заміни CRLF на LF. `uninstall --managed` цей блок видаляє.
- Ізоляція AI Advisor: модель працює в порожньому тимчасовому каталозі з власним каталогом конфігурації, без вашої глобальної конфігурації OpenCode, плагінів і власних провайдерів, визначених лише глобально, з окремим агентом без інструментів і без змінних `AI_*` менеджера; облікові дані в сховищі авторизації OpenCode працюють. `analyze` і `recommend` відхиляються, поки статистику вимкнено (`stats-disabled`). `apply` відхиляється, поки задано `AI_ROLE_OVERRIDES` (`env-override`), і за будь-якого збою відновлює резервну копію (`apply-failed`), повертаючи лише ті ключі ролей, які змінила пропозиція. `list`, `show`, `reject` і `rollback` працюють і за вимкненого advisor.
- Обробка remote у bootstrap і lock-файлі: паролі вилучаються з адрес remote й приховуються в повідомленнях, ім'я користувача ssh зберігається, `--remote` приймає лише наявний локальний каталог або адресу https, ssh чи scp-подібну, застарілий запис кешу ніколи не видаляється автоматично (повідомлення називає каталог), а Git працює з вимкненими хуками й `core.fsmonitor` та заблокованим транспортом `ext`. `AI_AGENT_ALLOW_FILE_PROTOCOL=1` існує лише для тестів менеджера.

#### Міграція

- Проєкт версії 0.1.0 лишається в режимі `vendored` після оновлення, доки не виконано `ai-agent git untrack --yes`. Кроки: [updating.md](updating.md).
- Статистика тепер збирається типово. Щоб лишити її вимкненою, задайте `AI_STATS=0` до першого запуску OpenCode після оновлення.
- Файли `local.json` версії 0.1.0 читаються без змін.
- Аналітика задач типово ввімкнена, але нічого не показує, доки ви не запишете результати задач командами `ai-agent task`. AI Advisor типово вимкнений. `AI_ANALYTICS=0` вимикає аналітику.
- Для оновлення через короткий промпт використайте [prompts/UPDATE.uk.md](../../prompts/UPDATE.uk.md). Господар зі звичайним клоном або вбудованими копіями й далі працює через `install --from <клон>`; субмодуль необов'язковий.

#### Примітки

- Ліцензію власник ще не обрав; рекомендація й кроки: [license.md](license.md).
- Не перевірено: native Linux і macOS, інтерактивний TUI, реальні платні запити провайдерів.
- Адаптивної маршрутизації і бібліотек економії токенів у цьому релізі немає. Один екземпляр менеджера обслуговує один проєкт: центральної панелі для кількох проєктів немає, нічого не оптимізується автоматично, а кожна рекомендація це пропозиція, яку підтверджує користувач.

### [0.1.0] - 2026-12-18

Перший самостійний реліз. Код винесено з приватного проєкту, залежності від нього немає.

- Команди `status`, `profiles`, `agents`, `models`, `providers`, `doctor`, `validate`, `use`, `provider enable|disable`, `assign`, `apply`, `install`, `uninstall`, `run`, `resume`, `mark`, `marked`, `slots`, `stats`, `version`.
- Реєстри ролей, псевдонімів моделей, провайдерів і спільних налаштувань; профілі `hybrid`, `gpt-only`, `claude-only`, `economy`, `quality`.
- Режими `lite` і `supervised`, circuit breaker, cooldown, ліміт агентів із чергою, блокування файлів, плагін OpenCode, адаптер для OpenCode V1 (перевірено на 1.18.3).
- Необов'язкова статистика (лише `AI_STATS=1`), без вартості, промптів, відповідей, заголовків і вмісту файлів.
- `install --from <клон> --version <x.y.z>` із lock-файлом, резервними копіями, `--dry-run`, `--force`, `--with-tests`, `--no-setup` і `install --rollback`.
- Документація англійською й українською, `.env.example`.

## Формат конфігурації

### standard-version 1.1.0 (2026-12-18)

Мінорна версія: нові налаштування й команди, формат реєстрів сумісний (прапорці `openaiEnabled` і `anthropicEnabled` замінено списком `disabledProviders`; старі ключі `false` у `local.json` читаються й вимикають відповідного провайдера).

#### Додано

- Ліміт одночасно активних агентів (`AI_MAX_AGENTS`, типово 5, разом із координатором): черга FIFO для субагентів (`AI_AGENT_QUEUE_SECONDS`), команда `ai-agent slots`.
- Захист від одночасного редагування файла кількома агентами (`edit`, `write`, `apply_patch`; `AI_FILE_LEASES`, `AI_LEASE_SECONDS`).
- Мінімальна статистика з метаданих OpenCode (`AI_STATS`, `AI_STATS_RETENTION_DAYS`, `AI_STATS_MAX_MB`), команда `ai-agent stats` (`--by`, `--since`, `prune`, `clear --yes`); без вартості.
- Ручне призначення моделей ролям: `ai-agent assign`, `AI_ROLE_OVERRIDES`.
- Провайдери задаються реєстром: `enabledEnv` у `providers.json`, `disabledProviders`; код не знає назв GPT і Claude.
- `continuationNotes` у `defaults.json`, `scripts/ai/manifest.json`, тест портативності.
- Лаунчер передає всі змінні `AI_*` плагіну через `WSLENV`.

### standard-version 1.0.0 (2026-12-18)

Початковий випуск формату.

#### Додано

- Реєстри: ролі (`agents.json`, 14 активних і 6 неактивних), псевдоніми моделей (`models.json`, шість псевдонімів), провайдери (`providers.json`, `gpt` і `claude`, список `blocked`), спільні налаштування (`defaults.json`).
- П'ять профілів: `hybrid`, `gpt-only`, `claude-only`, `economy`, `quality`; власні профілі завантажуються без змін коду.
- Файли ролей `.opencode/agents/<id>.md` без моделей, з дозволами.
- Команда `ai-agent`: `status`, `profiles`, `agents`, `models`, `providers`, `validate`, `doctor`, `use`, `provider`, `apply`, `install`, `uninstall`, `run`, `resume`, `mark`, `marked`.
- Генерація конфігурації OpenCode у схемі V1: кореневий `opencode.jsonc` і локальний overlay `.opencode/opencode.jsonc`.
- Класифікація помилок, circuit breaker з cooldown, ліміт перемикань на задачу, правило без пінг-понгу.
- Два режими через `AI_AGENT_MODE`: `lite` (типово, інтерактивний OpenCode без додаткових процесів) і `supervised` (`run -- <промпт>` через `opencode serve` на loopback із перемиканням моделі в тій самій сесії та `resume`). Прапорці `--supervised` (синонім `--headless`) і `--interactive`.
- Адаптери версій OpenCode в `scripts/ai/lib/adapter/` (вибір за версією або `openCode.adapter`; адаптер `opencode-v1` для OpenCode 1.x); ядро працює з нормалізованими подіями.
- Плагін OpenCode, що записує збої інтерактивних сесій у локальний стан.
- Захист після аудиту безпеки: маркер згенерованого файлу лише в першому рядку; відхилення небезпечних аргументів для `.bat`/`.cmd`; `openCode.bin` лише з `local.json` або `AI_OPENCODE_BIN`; розширене редагування секретів; тіло відповіді провайдера не зберігається; права `0600` на файли стану; очищення ідентифікаторів; `permission-stuck`; перевірка живості дочірнього процесу сервера; заборона `general` оркестратору, `*--pre*`, `*auth.json*`, `ask` на правки менеджера в ролей-редакторів.
- Згенерована конфігурація не задає `default_agent` і глобальний `model`.
- Після незалежного огляду: `session.json` захоплюється атомарно (другий запуск відмовляє, новий запуск починає чистий запис із `gitHead`); промпт продовження містить коміти від початку запуску й вказівку прочитати `TASK.md`/`TASK-DONE.md` (менеджер у них не пише); чужий `.opencode/opencode.jsonc` зупиняє `apply` і запуск («cannot be enforced»); кореневий `opencode.jsonc` пишуть лише `install` і `apply`; числові налаштування перевіряються (`validate`, `apply`); `tool-stalled`, `permission-stuck`, `server-lost` і збій субагента з невідомою моделлю завершують запуск без зміни здоров'я провайдера; потік подій відкривається до промпта, при невдалому старті зупиняється дочірній процес; `healthPath` береться з адаптера; `uninstall --yes` видаляє лише відомі файли стану; плагін читає події через адаптер і дедуплікує один збій за id повідомлення.
- Ліміт простою `openCode.toolStallSeconds` (1800) під час виконання інструмента; відхилення `permission.asked` у supervised-режимі; `AI_AUTO_RECOVERY=false` тримає відкритого провайдера недоступним до `provider enable`; `git-manager` забороняє rebase, amend, filter-branch.
- Журнал із редагуванням секретів, атомарний стан під lock-файлом.
- Тести `tests/ai/` і документація `docs/uk/`.

#### Відомі межі

- Інтерактивна сесія (режим `lite`) не перемикається автоматично: плагін лише записує збої, зміна діє при наступному запуску.
- Перевірено на OpenCode 1.18.3 (схема V1); V2 не підтримується, адаптера для нього немає.
- Форми REST/SSE для частин інструмента (`message.part.updated`) перевірено лише проти fake-сервера, не проти реального OpenCode.
- Межі перевірки: [verification.md](verification.md).

## Порядок оновлення проєкту

1. Прочитайте цей файл від версії, встановленої в проєкті (`ai-agent version`).
2. Оновіть клон менеджера до нового тега: `git fetch --tags`, `git checkout v<нова>`.
3. Виконайте `node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version <нова> --dry-run`, потім без `--dry-run`. Змінені проєктом файли рушія буде показано як конфлікти (код 1); `--force` перезаписує після резервної копії.
4. Насіннєві файли `.opencode/config/*.json`, `.opencode/profiles/*.json`, `.opencode/agents/*.md` `install` не перезаписує, якщо їх змінено: порівняйте зі зразком і зливайте вручну.
5. Виконайте `ai-agent validate`, `ai-agent doctor`, за потреби `npm test`.
6. Закомітьте `.opencode/ai-agent-manager.lock.json`.

Відкат: `ai-agent install --rollback`. Докладніше: [installation.md](installation.md), [updating.md](updating.md) (English: [../updating.md](../updating.md)).

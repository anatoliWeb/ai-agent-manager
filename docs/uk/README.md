# Менеджер AI-агентів (стандарт розробки)

English: [../README.md](../README.md) (індекс документації англійською)

> Призначення: один незалежний від провайдера стандарт, який призначає моделі ролям агентів OpenCode через профілі, переживає збій одного з дозволених провайдерів і підключається до іншого проєкту командою `install --from` ([installation.md](installation.md)).

Це інструмент розробки. Він не додає AI до вашого продукту і не змінює поведінку застосунків.

**Версія релізу:** `0.2.5` (`package.json`, `ai-agent version`). **Версія формату конфігурації:** `1.1.0` (поле `standardVersion` у `.opencode/config/defaults.json`; `ai-agent doctor` друкує її). Це дві різні версії.
**Версія OpenCode:** перевірено на `1.18.3`. Протестований діапазон: `1.x` до `1.18` (`openCode.testedMajor`, `openCode.testedMinorMax` у `defaults.json`). Новіша мінорна версія дає попередження, інша основна версія блокує запис конфігурації (див. [commands.md](commands.md)).

## Що це і навіщо

- Ролі (`orchestrator`, `developer`, `reviewer` та інші) описані файлами `.opencode/agents/<id>.md` без назв моделей. Файл містить опис, режим, дозволи та інструкцію.
- Моделі задаються в одному реєстрі псевдонімів (`gpt-strong`, `claude-standard`, ...). Заміна моделі змінює один запис.
- Профілі (`hybrid`, `gpt-only`, `claude-only`, `economy`, `quality`) вказують, який псевдонім отримує кожна роль і яким провайдерам дозволено бачити контекст сесії.
- Менеджер `ai-agent` перевіряє реєстри, генерує локальну конфігурацію OpenCode, веде стан провайдерів (circuit breaker), при збої перемикає ролі на іншого дозволеного провайдера і відновлює перервану сесію (останнє лише в режимі `supervised`).
- Код, що залежить від версії OpenCode, ізольовано в `scripts/ai/lib/adapter/`; ядро працює з нормалізованими подіями ([architecture.md](architecture.md)).
- Не більше `AI_MAX_AGENTS` (типово 5, разом із координатором) одночасно активних агентів: зайві субагенти чекають у черзі. Агент, який редагує файл, блокує його для інших ([commands.md](commands.md#агенти-файли-й-статистика)).
- Аналітика задач (результати, які вводить людина: `ai-agent task`, `ai-agent analytics`) і необов'язковий AI Advisor, що готує пропозиції, які ви підтверджуєте ([analytics.md](analytics.md), [advisor.md](advisor.md)). Один екземпляр менеджера обслуговує один проєкт; центральної панелі й автоматичної оптимізації немає.
- Статистика з метаданих OpenCode ввімкнена типово (`AI_STATS=0` вимикає; `ai-agent stats`, `stats export`): без вартості, з обмеженням терміну й розміру ([statistics.md](statistics.md)).
- Необов'язкова локальна вебпанель (`ai-agent web start`, вимкнена типово) на loopback-адресі з автоматичним вільним портом ([web-panel.md](web-panel.md)).
- Шари налаштувань із видимим джерелом кожного значення й локальні перевизначення користувача (`ai-agent config`, [configuration.md](configuration.md)).
- Вивід команд і вебпанель існують українською та англійською (`AI_LANG`, [configuration.md](configuration.md#мова)).
- Проєкт-господар комітить лише lock-файл, bootstrap і власні налаштування; рушій відновлюється з закріпленої версії й ігнорується Git ([git-integration.md](git-integration.md)).
- Ядро не прив'язане до GPT чи Claude: провайдери, моделі й профілі це дані в `.opencode/config`.
- Без менеджера ролі залишаються звичайними агентами OpenCode.

## Два режими

Режим задає змінна `AI_AGENT_MODE` (або ключ `mode` у `.opencode/local.json`); значення за замовчуванням `lite` береться з `defaults.json`. `ai-agent status` друкує `mode:`, `ai-agent validate` відхиляє недійсне значення.

| Режим           | Що робить `ai-agent run`                                                                                                                                                                 | Збої провайдера                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `lite` (типово) | запускає звичайний інтерактивний OpenCode (TUI); додаткових процесів і сервера немає                                                                                                     | плагін лише записує їх у стан; нове призначення діє при наступному запуску |
| `supervised`    | `ai-agent run -- <промпт>` запускає supervisor: власний `opencode serve`, автоматичний fallback у тій самій сесії; одночасно діє лише один запуск (`session.json` захоплюється атомарно) | перемикання моделі, пауза, `ai-agent resume` (працює лише в цьому режимі)  |

Прапорці `ai-agent run`: `--supervised` (синонім `--headless`) примусово вмикає supervised, `--interactive` примусово вмикає lite; разом вони дають помилку використання (код 2). `--prompt-file` потребує supervised. Приклади: [commands.md](commands.md).

```powershell
node scripts/ai/ai-agent.mjs run
$env:AI_AGENT_MODE = "supervised"
node scripts/ai/ai-agent.mjs run -- "Опиши структуру каталогу docs"
```

## Карта файлів

| Шлях                                                                         | Призначення                                                                                                                                         | У Git |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `.opencode/config/agents.json`                                               | Реєстр ролей: id, назва, режим, пресет, зусилля, обов'язки, неактивні ролі                                                                          | так   |
| `.opencode/config/models.json`                                               | Псевдоніми моделей: провайдер, модель, рівень, варіанти                                                                                             | так   |
| `.opencode/config/providers.json`                                            | Логічні провайдери (`gpt`, `claude`), їхні id в OpenCode, список `blocked`                                                                          | так   |
| `.opencode/config/defaults.json`                                             | Спільні налаштування, пороги, `standardVersion`                                                                                                     | так   |
| `.opencode/profiles/*.json`                                                  | Профілі (матриця роль -> псевдонім, дозволені провайдери, режим failover)                                                                           | так   |
| `.opencode/agents/<id>.md`                                                   | Файли ролей (дозволи й інструкція, без моделі)                                                                                                      | так   |
| `.opencode/plugins/ai-agent-manager.js`                                      | Плагін OpenCode: записує збої інтерактивних сесій, обмежує кількість активних агентів, захищає файли від одночасного редагування, збирає статистику | так   |
| `opencode.jsonc` (корінь)                                                    | Згенерований типовий профіль з маркером `ai-agent-manager:generated` у першому рядку; пишуть лише `install` і `apply`                               | так   |
| `.opencode/opencode.jsonc`                                                   | Локальний overlay: фактичні призначення цього комп'ютера                                                                                            | ні    |
| `.opencode/local.json`                                                       | Локальні налаштування (профіль, вимкнений провайдер, шлях до OpenCode)                                                                              | ні    |
| `.opencode/runtime/`                                                         | `state.json`, `session.json`, `log.jsonl`, `state.lock`, `opencode-version.json`, `slots.json`, `leases.json`, `stats.jsonl`, `web.json`            | ні    |
| `.opencode/ai-agent-manager.lock.json`                                       | Версія, коміт, remote, sha256 файлів і `gitMode` (`vendored` або `pinned`); створює `install --from`                                                | так   |
| `.opencode/ai-agent-bootstrap.mjs`                                           | Малий скрипт, що відновлює закріплену версію рушія ([git-integration.md](git-integration.md))                                                       | так   |
| `scripts/ai/web/public/`                                                     | Статичні файли вебпанелі (`index.html`, `app.js`, `styles.css`, `i18n/*.json`, `vendor/chart.umd.js` з ліцензією)                                   | так   |
| `prompts/INSTALL.*.md`, `prompts/UPDATE.*.md`, `prompts/REMOVE.*.md`         | Інструкції для AI-агента: встановлення, оновлення й видалення менеджера (`*.en.md`, `*.uk.md`)                                                      | так   |
| `scripts/ai/manifest.json`                                                   | Перелік файлів рушія, які копіює `install` ([installation.md](installation.md))                                                                     | так   |
| `.opencode/node_modules/`, `package.json`, `package-lock.json`, `.gitignore` | Створює сам OpenCode під час першого запуску                                                                                                        | ні    |
| `scripts/ai/ai-agent.mjs`, `scripts/ai/lib/**`                               | Менеджер (Node.js, без залежностей). У проєкті-господарі в режимі `pinned` ігнорується Git                                                          | так   |
| `scripts/ai/lib/adapter/`                                                    | Адаптери версій OpenCode: `index.mjs` (вибір), `v1.mjs` (OpenCode 1.x)                                                                              | так   |
| `tests/ai/**`                                                                | Тести менеджера                                                                                                                                     | так   |
| `docs/uk/**`                                                                 | Ця документація                                                                                                                                     | так   |
| `package.json`: `ai-agent`, `test`                                           | Скрипти запуску й тестів                                                                                                                            | так   |
| `.gitignore`: блок `# >>> ai-agent-manager (managed)`                        | Правила ігнорування файлів менеджера                                                                                                                | так   |

## Швидкий старт

Потрібні Node.js 20 або новіший і OpenCode 1.x (див. [installation.md](installation.md) для Windows через WSL).

```powershell
git clone https://github.com/anatoliWeb/ai-agent-manager.git
cd ai-agent-manager
opencode --version
opencode providers login openai
opencode providers login anthropic
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs use hybrid
node scripts/ai/ai-agent.mjs run
```

- Команди `opencode providers login <id>` взято з `.opencode/config/providers.json`. Точний синтаксис у вашій версії дає `opencode providers --help`.
- Логін робиться власними обліковими записами. Менеджер не читає, не копіює і не зберігає облікові дані.
- Менеджер не має залежностей: замість `node scripts/ai/ai-agent.mjs` працює `npm run ai-agent --`. Менеджер у чужому проєкті встановлює `install --from` або короткий промпт із розділу «Швидкий старт» [../../README.uk.md](../../README.uk.md#швидкий-старт) (інструкції: [../../prompts/INSTALL.uk.md](../../prompts/INSTALL.uk.md), [UPDATE.uk.md](../../prompts/UPDATE.uk.md), [REMOVE.uk.md](../../prompts/REMOVE.uk.md); [installation.md](installation.md)).
- До `use` команда `doctor` показує попередження про відсутній overlay; після `use hybrid` overlay створено.
- Перший запуск OpenCode у каталозі з `.opencode/` триває близько 70-150 с (один раз на клон): OpenCode сам встановлює пакет `@opencode-ai/plugin` у `.opencode/`. Менеджер до цього не причетний (див. [installation.md](installation.md), [troubleshooting.md](troubleshooting.md)).
- `node scripts/ai/ai-agent.mjs run` у режимі `lite` відкриває звичайний TUI. Автоматичне перемикання на льоту потребує режиму `supervised` ([failover-and-recovery.md](failover-and-recovery.md)).

## Згенерована конфігурація OpenCode

Менеджер пише `enabled_providers`, `small_model` і `agent.<роль>.model/variant`. Кореневий `opencode.jsonc` записують лише `install` і `apply`; `use`, `provider` і supervised-запуски змінюють тільки ігнорований overlay. Якщо `.opencode/opencode.jsonc` існує без маркера в першому рядку, `apply` і supervised-запуск завершуються помилкою («cannot be enforced»), доки файл не перенесено або не задано `--force` (лише для `apply`). Він не задає `default_agent` і глобальний `model`: звичайний `opencode` залишає свого агента й модель за замовчуванням, а `ai-agent run` (режим `lite`) запускає `opencode --agent orchestrator`.

Побічний ефект: поки згенеровані файли існують, `enabled_providers` ховає від звичайного `opencode` у цьому репозиторії й інших провайдерів (`opencode`, `openrouter`, `ollama` та ін.). Обмеження знімає `ai-agent uninstall --yes` або видалення згенерованих `opencode.jsonc` (кореневого та `.opencode/opencode.jsonc`).

## Відомі обмеження

Повний перелік із рівнями: [security.md](security.md#відомі-обмеження).

- Інтерактивна сесія (`lite`) лише записується плагіном; автоматичного перемикання на льоту немає, нове призначення діє при наступному запуску.
- `apply`, `use`, `install` і `lite` завжди генерують конфігурацію адаптером `opencode-v1`; вибір адаптера за версією діє лише в supervised-запусках, іншу основну версію відхиляє перевірка версії. Змінної середовища для `openCode.adapter` немає.
- `apply --force` і `install --force` пропускають перевірку реєстру.
- `AI_OPENCODE_ALLOW_REMOTE_BIND` лише для тестів і не відображається в `status` та `doctor`.
- Supervisor перезапускає сервер OpenCode, коли змінюється згенерований overlay.
- Запуск через `.bat`/`.cmd`, що не є обгорткою WSL, обмежений: аргументи зі спецсимволами `cmd.exe` відхиляються.
- Перехоплення застарілого lock-файлу має невелике вікно гонки (оновлення стану може загубитися), а файли стану, доступні іншому локальному користувачу, можуть позначити провайдера відкритим.
- `status` і `doctor` не показують виключень провайдерів у межах задачі (вони живуть лише в пам'яті supervisor) і не враховують `--escalate`.
- Обмеження агентів, блокування файлів і статистику перевірено проти справжнього OpenCode 1.18.3 з mock-провайдером (`tests/ai/integration-plugin.test.mjs`). В інтерактивному TUI 1.18.3 перевірено лише завантаження плагіна (статистика, реєстрація слотів, хук lease), див. [opencode-compatibility.md](opencode-compatibility.md). Не перевірено: конфлікт lease, черга слотів і запит дозволу всередині сесії TUI, OpenCode 2.x (не підтримується), ненульова вартість `cost` (менеджер її не збирає), правило `apply_patch` для всіх `gpt-*` id (перевірено три).
- Ліміт агентів рахує всі процеси OpenCode одного репозиторію, але координатор, запущений користувачем, проходить завжди, тому кілька координаторів можуть перевищити ліміт. `bash` не захищається блокуваннями файлів. Запис про агента іншої ОС (Windows/WSL) очищується лише за віком (4 години).
- Статистика не відновлює повідомлення, яких плагін не бачив (OpenCode не запущено, плагін не завантажено), і не пише повідомлення з помилкою без `time.completed`.
- Вебпанель слухає лише loopback-адресу й вимкнена типово. Адаптивної маршрутизації і бібліотек економії токенів немає й у цьому релізі не планується ([web-panel.md](web-panel.md)).
- Режим `pinned` потребує Git і мережі (або кешу чи `--from`) на новому комп'ютері ([git-integration.md](git-integration.md)).
- Linux-native і macOS не запускалися (перевірено лише Windows + WSL Debian). Вимірювання на цьому комп'ютері (`real`, ручне): `opencode serve` займає близько 290 МБ RSS і близько 3,6 с CPU за перші 12 с запуску, у спокої близько 2% CPU; після зупинки процесів не залишилося.

## Документи

| Документ                                               | Зміст                                                                                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [architecture.md](architecture.md)                     | 11 компонентів, потік даних, шари конфігурації, налаштований і ефективний профіль                                                          |
| [installation.md](installation.md)                     | Новий комп'ютер, `install`/`uninstall`, підключення до проєкту, bootstrap, промпти                                                         |
| [configuration.md](configuration.md)                   | Шари налаштувань, усі змінні `AI_*`, мова, блокування, реєстри                                                                             |
| [updating.md](updating.md)                             | Оновлення, міграція з 0.1.0, відкат                                                                                                        |
| [git-integration.md](git-integration.md)               | Режими `submodule`, `pinned` і `vendored`, класи файлів, bootstrap, `git untrack`                                                          |
| [statistics.md](statistics.md)                         | Що записується, дедуплікація, фільтри, експорт, зберігання                                                                                 |
| [analytics.md](analytics.md)                           | Результати задач, частка успіху, мінімальна вибірка, рекомендації, симулятор                                                               |
| [advisor.md](advisor.md)                               | Необов'язковий AI Advisor: модель, дані для моделі, пропозиції, застосування й відкат                                                      |
| [web-panel.md](web-panel.md)                           | Вебпанель: запуск, порт, правила безпеки, сторінки                                                                                         |
| [examples.md](examples.md)                             | Типові сесії з командними рядками                                                                                                          |
| [opencode-compatibility.md](opencode-compatibility.md) | Виміряна підтримка OpenCode 1.x і 2.x, що працює без адаптера, як менеджер запускає OpenCode                                               |
| [license.md](license.md)                               | Ліцензія (MIT) і ліцензії третіх сторін                                                                                                    |
| [roles.md](roles.md)                                   | Ролі, дозволи, неактивні ролі, як додати роль                                                                                              |
| [models-and-profiles.md](models-and-profiles.md)       | Псевдоніми, матриця роль x профіль, власний профіль, правило даних                                                                         |
| [commands.md](commands.md)                             | Усі команди `ai-agent`, коди виходу, змінні середовища                                                                                     |
| [failover-and-recovery.md](failover-and-recovery.md)   | Класи помилок, circuit breaker, supervisor, відновлення                                                                                    |
| [verification.md](verification.md)                     | Перевірені факти про OpenCode 1.18.3 і межі перевірки                                                                                      |
| [testing.md](testing.md)                               | Запуск тестів, покриття, 30 обов'язкових сценаріїв, файли тестів версії 0.2.0 (короткий англомовний огляд: [../testing.md](../testing.md)) |
| [troubleshooting.md](troubleshooting.md)               | Типові проблеми та виправлення                                                                                                             |
| [security.md](security.md)                             | Секрети, логи, дозволи, обробка даних                                                                                                      |
| [CHANGELOG.md](CHANGELOG.md)                           | Журнал змін релізів (0.2.3, 0.2.2, 0.2.1, 0.2.0, 0.1.0), історія формату конфігурації й порядок оновлення                                  |

Специфікації: [openspec/specs/](../../openspec/specs/). Заплановані задачі: [openspec/changes/roadmap-after-v0-1/tasks.md](../../openspec/changes/roadmap-after-v0-1/tasks.md). Англомовна документація: [../README.md](../README.md). Кореневий README: [../../README.uk.md](../../README.uk.md) (English: [../../README.md](../../README.md)).

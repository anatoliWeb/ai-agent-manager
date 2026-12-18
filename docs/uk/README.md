# Менеджер AI-агентів (стандарт розробки)

> Призначення: один незалежний від провайдера стандарт, який призначає моделі ролям агентів OpenCode через профілі, переживає збій одного з дозволених провайдерів і підключається до іншого проєкту командою `install --from` ([installation.md](installation.md)).

Це інструмент розробки. Він не додає AI до вашого продукту і не змінює поведінку застосунків.

**Версія релізу:** `0.1.0` (`package.json`, `ai-agent version`). **Версія формату конфігурації:** `1.1.0` (поле `standardVersion` у `.opencode/config/defaults.json`; `ai-agent doctor` друкує її). Це дві різні версії.
**Версія OpenCode:** перевірено на `1.18.3`. Протестований діапазон: `1.x` до `1.18` (`openCode.testedMajor`, `openCode.testedMinorMax` у `defaults.json`). Новіша мінорна версія дає попередження, інша основна версія блокує запис конфігурації (див. [commands.md](commands.md)).

## Що це і навіщо

- Ролі (`orchestrator`, `developer`, `reviewer` та інші) описані файлами `.opencode/agents/<id>.md` без назв моделей. Файл містить опис, режим, дозволи та інструкцію.
- Моделі задаються в одному реєстрі псевдонімів (`gpt-strong`, `claude-standard`, ...). Заміна моделі змінює один запис.
- Профілі (`hybrid`, `gpt-only`, `claude-only`, `economy`, `quality`) вказують, який псевдонім отримує кожна роль і яким провайдерам дозволено бачити контекст сесії.
- Менеджер `ai-agent` перевіряє реєстри, генерує локальну конфігурацію OpenCode, веде стан провайдерів (circuit breaker), при збої перемикає ролі на іншого дозволеного провайдера і відновлює перервану сесію (останнє лише в режимі `supervised`).
- Код, що залежить від версії OpenCode, ізольовано в `scripts/ai/lib/adapter/`; ядро працює з нормалізованими подіями ([architecture.md](architecture.md)).
- Не більше `AI_MAX_AGENTS` (типово 5, разом із координатором) одночасно активних агентів: зайві субагенти чекають у черзі. Агент, який редагує файл, блокує його для інших ([commands.md](commands.md#агенти-файли-й-статистика)).
- Необов'язкова мінімальна статистика з метаданих OpenCode (`AI_STATS=1`, `ai-agent stats`): без вартості, з обмеженням терміну й розміру.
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
| `.opencode/runtime/`                                                         | `state.json`, `session.json`, `log.jsonl`, `state.lock`, `opencode-version.json`, `slots.json`, `leases.json`, `stats.jsonl`                        | ні    |
| `scripts/ai/manifest.json`                                                   | Перелік файлів рушія, які копіює `install` ([installation.md](installation.md))                                                                     | так   |
| `.opencode/node_modules/`, `package.json`, `package-lock.json`, `.gitignore` | Створює сам OpenCode під час першого запуску                                                                                                        | ні    |
| `scripts/ai/ai-agent.mjs`, `scripts/ai/lib/**`                               | Менеджер (Node.js, без залежностей)                                                                                                                 | так   |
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
- Менеджер не має залежностей: замість `node scripts/ai/ai-agent.mjs` працює `npm run ai-agent --`. Менеджер у чужому проєкті встановлює `install --from` ([installation.md](installation.md)).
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
- Обмеження агентів, блокування файлів і статистику перевірено проти справжнього OpenCode 1.18.3 з mock-провайдером (`tests/ai/integration-plugin.test.mjs`). Не перевірено: інтерактивний TUI, ненульова вартість `cost` (менеджер її не збирає), правило `apply_patch` для всіх `gpt-*` id (перевірено три).
- Ліміт агентів рахує всі процеси OpenCode одного репозиторію, але координатор, запущений користувачем, проходить завжди, тому кілька координаторів можуть перевищити ліміт. `bash` не захищається блокуваннями файлів. Запис про агента іншої ОС (Windows/WSL) очищується лише за віком (4 години).
- Статистика не відновлює повідомлення, яких плагін не бачив (OpenCode не запущено, плагін не завантажено), і не пише повідомлення з помилкою без `time.completed`.
- Linux-native і macOS не запускалися (перевірено лише Windows + WSL Debian). Вимірювання на цьому комп'ютері (`real`, ручне): `opencode serve` займає близько 290 МБ RSS і близько 3,6 с CPU за перші 12 с запуску, у спокої близько 2% CPU; після зупинки процесів не залишилося.

## Документи

| Документ                                             | Зміст                                                                                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [architecture.md](architecture.md)                   | 11 компонентів, потік даних, шари конфігурації, налаштований і ефективний профіль            |
| [installation.md](installation.md)                   | Новий комп'ютер, `install`/`uninstall`, перенесення в інший репозиторій, оновлення стандарту |
| [roles.md](roles.md)                                 | Ролі, дозволи, неактивні ролі, як додати роль                                                |
| [models-and-profiles.md](models-and-profiles.md)     | Псевдоніми, матриця роль x профіль, власний профіль, правило даних                           |
| [commands.md](commands.md)                           | Усі команди `ai-agent`, коди виходу, змінні середовища                                       |
| [failover-and-recovery.md](failover-and-recovery.md) | Класи помилок, circuit breaker, supervisor, відновлення                                      |
| [verification.md](verification.md)                   | Перевірені факти про OpenCode 1.18.3 і межі перевірки                                        |
| [testing.md](testing.md)                             | Запуск тестів, покриття, 30 обов'язкових сценаріїв                                           |
| [troubleshooting.md](troubleshooting.md)             | Типові проблеми та виправлення                                                               |
| [security.md](security.md)                           | Секрети, логи, дозволи, обробка даних                                                        |
| [CHANGELOG.md](CHANGELOG.md)                         | Історія формату конфігурації й порядок оновлення                                             |

Специфікації: [openspec/specs/](../../openspec/specs/). Заплановані задачі: [openspec/changes/roadmap-after-v0-1/tasks.md](../../openspec/changes/roadmap-after-v0-1/tasks.md). Англомовна документація: [../README.md](../README.md).

# Сумісність з OpenCode

English: [../opencode-compatibility.md](../opencode-compatibility.md)

Ця сторінка фіксує те, що було запущено, а не те, чого очікують. Кожен рядок матриці походить із виконаної команди в тестовому проєкті (репозиторій Git зі своїми `AGENTS.md`, `openspec/`, `.opencode/agents/` і `opencode.jsonc`) з локальним mock-провайдером, плюс два одиничні запити до безкоштовної хмарної моделі. Про поверхню, яку не запускали, нічого не стверджується.

## Підсумок

- Підтримується: OpenCode 1.x. Перевірено на 1.18.3, запущеному через WSL-launcher: плагін, статистика, слоти, файлові lease, інструкції проєкту, supervised- і lite-запуски.
- Не підтримується: OpenCode 2.x (перевірено на 2.5.1, вбудованому CLI застосунку Desktop). Менеджер відхиляє його точним повідомленням, адаптер не додано: маршрути, події, формат плагіна й аргументи термінального UI відрізняються (див. [Рішення](#рішення-адаптера-для-2x-немає)).
- На 2.5.1 без адаптера все ж працюють: `AGENTS.md` проєкту, глоби `instructions`, `.opencode/agents/*.md` і згенерована конфігурація після `ai-agent apply --force`. Плагін (статистика, слоти, lease) не завантажується.
- Менеджер ніколи не оновлює й не знижує версію OpenCode.

## Що вимірювали

| Поверхня                 | Версія | Як запускали                                                                                                           |
| ------------------------ | ------ | ---------------------------------------------------------------------------------------------------------------------- |
| CLI через WSL-launcher   | 1.18.3 | `opencode run` і `opencode serve` у WSL, проєкт на диску Windows (`/mnt/<диск>`)                                       |
| TUI через WSL-launcher   | 1.18.3 | `opencode --agent <роль> --prompt ...` у псевдотерміналі (`script`), завершення за таймаутом                           |
| Вбудований CLI Desktop   | 2.5.1  | `opencode-cli run --standalone`, `opencode-cli serve --port <вільний порт>` і HTTP API цього сервера                   |
| Застосунок Desktop (GUI) | 2.5.1  | Не запускали. Він працює на тому самому рушії, що й вбудований CLI (`opencode-cli serve --service`); GUI не відкривали |
| TUI вбудованого CLI      | 2.5.1  | Запуск без терміналу; аргументи менеджера відхилено (нижче). Інтерактивну роботу не перевіряли                         |

Правила експериментів: кожен процес OpenCode отримував власні каталоги `XDG_*`, тож дані, конфігурацію й фонову службу користувача не чіпали; CLI 2.x завжди запускали з `--standalone` або як окремий `serve` на вільному loopback-порту, бо без цих прапорців він підключається до фонової служби Desktop. Запити до безкоштовної моделі: 2 запити (`Reply with OK`); решта йшла через mock-провайдер.

## Матриця сумісності

`verified` = запущено й побачено. `not verified` = не запускали. `unsupported` = запущено, не працює.

| Можливість                                                        | CLI 1.18.3 (WSL)                                             | TUI 1.18.3 (WSL)            | CLI 2.5.1                     | Desktop 2.5.1 | TUI 2.5.1     |
| ----------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------- | ----------------------------- | ------------- | ------------- |
| Плагін завантажується: повна копія в `.opencode/plugins/`         | verified                                                     | verified                    | unsupported                   | not verified  | not verified  |
| Плагін завантажується: однорядковий launcher із re-export         | verified                                                     | not verified                | unsupported                   | not verified  | not verified  |
| Плагін завантажується, коли файли рушія в Git-ignore              | verified (копія і launcher)                                  | not verified                | unsupported                   | not verified  | not verified  |
| Плагін на проєкті під `/mnt/<диск>`                               | verified (`/mnt/c`)                                          | verified (`/mnt/c`)         | не застосовно                 | не застосовно | не застосовно |
| Статистика (`stats.jsonl`, поля токенів)                          | verified                                                     | verified                    | unsupported                   | not verified  | not verified  |
| Реєстрація й звільнення слота (`slots.json`)                      | verified                                                     | verified                    | unsupported                   | not verified  | not verified  |
| Хук файлових lease (`tool.execute.before`)                        | verified                                                     | verified                    | unsupported                   | not verified  | not verified  |
| Ліміт слотів із делегованими задачами                             | verified (інтеграційний тест, див. нижче)                    | not verified                | unsupported                   | not verified  | not verified  |
| `AGENTS.md` проєкту в системному промпті                          | verified                                                     | verified                    | verified                      | not verified  | not verified  |
| Глоб `instructions` (`openspec/**/*.md`) у системному промпті     | verified                                                     | verified                    | verified                      | not verified  | not verified  |
| Файли ролей `.opencode/agents/*.md`                               | verified                                                     | verified                    | verified                      | not verified  | not verified  |
| Checkout менеджера (власні `AGENTS.md`, `openspec/`) не читається | verified                                                     | not verified                | verified                      | not verified  | not verified  |
| Згенерований overlay і кореневий `opencode.jsonc` приймаються     | verified                                                     | not verified                | verified (нормалізовано)      | not verified  | not verified  |
| `apply` і lite `run` відхиляють покоління повідомленням           | не потрібно                                                  | не потрібно                 | verified                      | not verified  | не потрібно   |
| Вердикт `doctor` для покоління                                    | not verified (лише юніт-тест)                                | не застосовно               | not verified (лише юніт-тест) | not verified  | не застосовно |
| Lite-запуск (`ai-agent run`)                                      | команду запуску й gate перевірено; TUI див. наступну колонку | verified без `ai-agent run` | unsupported                   | не застосовно | unsupported   |
| Supervised-запуск (`ai-agent run --supervised`)                   | verified (інтеграційні тести a, h)                           | не застосовно               | unsupported                   | не застосовно | не застосовно |
| Автоматичне перемикання провайдера                                | лише supervised; тести b–g цього циклу не перезапускали      | не застосовно               | unsupported                   | не застосовно | не застосовно |

Примітки до клітинок:

- «Плагін завантажується» означає, що плагін створив свої runtime-файли в проєкті (`.opencode/runtime/slots.json`, `stats.jsonl`, `leases.json`) під час сесії. На 2.5.1 жоден варіант не створив runtime-теку.
- «Ліміт слотів із делегованими задачами» на 1.18.3 покриває `tests/ai/integration-plugin.test.mjs` (ліміти від 1 до 3 із паралельним делегуванням). Усі 9 тестів цього файлу (ліміти слотів, lease для `edit` і `apply_patch`, статистика, `AI_STATS=0`) пройшли в цьому циклі через `opencode run`; шлях ліміту в TUI не перевіряли.
- «TUI 1.18.3 verified» охоплює завантажувач, хук `event` (статистика, реєстрація слота) і `tool.execute.before` (файл lease створено для виклику інструмента `write`). Конфлікт lease між двома агентами в TUI не відтворювали.
- «Lite-запуск, CLI 1.18.3»: команду запуску, version gate і згенеровану конфігурацію покривають `tests/ai/opencode-compat-launch.test.mjs` і `opencode-compat-gate.test.mjs`; сам TUI запускали окремо (колонка TUI), не через `ai-agent run`.
- «Desktop 2.5.1 not verified»: вікна застосунку не відкривали. Поведінку його рушія показує колонка CLI 2.5.1; що Desktop збігається з нею, це припущення.
- «Checkout менеджера не читається»: тестовий проєкт містив теку з власними `AGENTS.md`, `openspec/`, `.opencode/agents/` та `opencode.jsonc` із записом `instructions`. Жоден їхній маркерний рядок не потрапив у системний промпт жодного покоління.

## Висновки

### Завантаження плагіна

- 1.18.3: усі чотири розкладки завантажують плагін: повна копія, однорядковий launcher (`export { default } from "../../<шлях>/.opencode/plugins/ai-agent-manager.js";`) і обидві з файлами рушія в Git-ignore (`git ls-files` їх не показував). OpenCode не пропускає ігноровані шляхи.
- 2.5.1: файл плагіна проєкту знаходиться й відхиляється. Причину дають журнал сервера і `GET /api/plugin`: `Plugin must export a default definition with an id and an effect or setup function.` Плагін 1.x експортує асинхронну функцію, яку 2.x не запускає. Документація OpenCode 2 каже те саме: «V1 plugin implementations do not run in V2».
- Лабораторний плагін зі спільним експортом `{ id, setup(ctx), server() }` без імпортів завантажився на обох поколіннях: 2.5.1 викликав `setup` (були доступні `ctx.event.subscribe`, `ctx.tool.hook("execute.before", ...)`), 1.18.3 викликав `server()`. Тобто один файл у майбутньому може обслуговувати обидва покоління; частину для 2.x треба писати під контекст 2.x.

### Інструкції, агенти та файли OpenSpec

На обох поколіннях системний промпт основного запиту містив і містив лише: `AGENTS.md` проєкту, кожен файл за глобами `instructions` кореневого `opencode.jsonc` проєкту (рядки `Instructions from: <шлях>`) і тіло вибраного `.opencode/agents/<роль>.md`. Checkout менеджера в підтеці проєкту не читався: його `AGENTS.md`, `openspec/`, `.opencode/agents/` і власний `opencode.jsonc` лишилися поза промптом і поза списком агентів.

Журнал сервера 2.5.1 показує, що він стежить за `AGENTS.md` і `CLAUDE.md` у теці проєкту та в кожній батьківській теці, а також за `~/.claude/CLAUDE.md`. Теки нижче проєкту не шукаються, тож checkout менеджера має лежати нижче проєкту, ніколи не вище. Пошук угору в 1.18.3 окремо не вимірювали.

### Маршрути сервера, події та конфігурація (1.x і 2.x)

| Питання                    | 1.x (використовує `adapter/v1.mjs`)                                                                            | 2.5.1 (виміряно)                                                                                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Health                     | `GET /global/health` повертає JSON                                                                             | Такого маршруту немає: та сама адреса віддає веб-сторінку зі статусом 200. `GET /api/info` повертає JSON                                                                      |
| Автентифікація             | Basic `opencode:<OPENCODE_SERVER_PASSWORD>`                                                                    | Те саме; `/api/*` без неї відповідає 401                                                                                                                                      |
| Сесія                      | `POST /session` з `{ title }`                                                                                  | `POST /api/session` з `{ title, agent, model: { id, providerID, variant } }`, відповідь у `data`                                                                              |
| Промпт                     | `POST /session/<id>/prompt_async` з агентом, моделлю, variant і parts                                          | `POST /api/session/<id>/prompt` з `{ text }`; агент і модель належать сесії                                                                                                   |
| Переривання                | `POST /session/<id>/abort`                                                                                     | `POST /api/session/<id>/interrupt`                                                                                                                                            |
| Відповідь на дозвіл        | `POST /session/<id>/permissions/<pid>` з `{ response: "reject" }`                                              | `POST /api/session/<id>/permission/<requestID>/reply` з `{ decision: "once" або "always" або "reject" }`                                                                      |
| Потік подій                | `GET /event`, об'єкти `{ type, properties }`                                                                   | `GET /api/event`, об'єкти `{ id, type, data }`                                                                                                                                |
| Повідомлення асистента     | `message.updated` з провайдером, моделлю, токенами, `time.completed`, помилкою                                 | `session.step.started` (агент, модель), `session.step.ended` (finish, токени, cost)                                                                                           |
| Статус                     | `session.status` (`busy`, `idle`, `retry`), `session.idle`, `session.error`                                    | `session.execution.started` і `session.execution.succeeded`; події збою, retry і дозволу не вимірювали                                                                        |
| Поля токенів               | `input`, `output`, `reasoning`, `cache.read`, `cache.write`                                                    | Ті самі назви полів у `session.step.ended`                                                                                                                                    |
| Ключі конфігурації         | `enabled_providers`, `small_model`, `agent.<роль>.model/variant`, `provider.<id>.options.timeout/chunkTimeout` | Усі прийняті й нормалізовані: `policies` (provider.use allow/deny), `agents.title.model`, `agents.<роль>.model` з `providerID`, `model`, `variant`, `providers.<id>.settings` |
| Вхід плагіна               | default-експорт: асинхронна функція, що повертає `tool.execute.before(input, output)` і `event({ event })`     | default `{ id, setup(ctx) }`; хуки реєструють на контексті; ключ конфігурації `plugins`                                                                                       |
| Аргументи термінального UI | `opencode --agent <роль> [-s <id>]`                                                                            | `Unrecognized flag: --agent in command opencode` (код 1). Його `run` та інші команди підключаються до фонової служби, якщо не задано `--standalone`                           |

З `apply --force` згенерований overlay і кореневий `opencode.jsonc` завантажив сервер 2.5.1: усі 15 записів агентів (14 ролей і агент `title` з `small_model`) та політика провайдерів були на місці, 14 файлів ролей з'явилися в `GET /api/agent`, а `GET /api/agent/developer` показав модель, призначену активним профілем. Запит до моделі через роль із призначеною моделлю на 2.5.1 не робили.

### Інтерактивний TUI

- 1.18.3 у псевдотерміналі: TUI запустився з `--prompt`, надіслав промпт (і другий запит після скриптового виклику інструмента `write`), плагін записав два записи статистики, залишив порожню таблицю слотів (`slots.json` існує, після сесії нічого не активне) і створив файл lease для виклику інструмента. Псевдотермінал завершено за таймаутом (код 124), тож шлях виходу не перевіряли.
- 2.5.1: `opencode --agent <роль>` відхиляється ще до старту. TUI без цього прапорця без терміналу запустити не вдалося, його не запускали. Сервер усе одно не завантажував плагін.
- Чого тут без людини виміряти не можна: конфлікт lease між двома агентами, чергу слотів і запит дозволу всередині сесії TUI.

## Як менеджер запускає OpenCode

Lite і supervised запускають той самий OpenCode через той самий вибір launcher (`scripts/ai/lib/opencode.mjs`, `resolveLauncher`). Launcher обирається в такому порядку: `openCode.bin` з `.opencode/local.json`, потім `AI_OPENCODE_BIN`, потім перший `opencode`, знайдений `where.exe` (Windows) або `command -v`.

| Знайдений launcher                                                   | Режим    | Шаблон команди                                                      |
| -------------------------------------------------------------------- | -------- | ------------------------------------------------------------------- |
| `.bat` або `.cmd`, текст якого викликає `wsl [-d <дистро>] opencode` | `wsl`    | `wsl.exe -d <дистро> --cd <корінь проєкту> -e opencode <аргументи>` |
| `openCode.bin` дорівнює `wsl` або задано лише `openCode.wslDistro`   | `wsl`    | те саме                                                             |
| `.exe` у Windows, будь-який бінарний файл у Linux чи macOS           | `native` | `<бінарний файл> <аргументи>` у корені проєкту                      |
| Файл `.mjs`, `.cjs` або `.js`                                        | `node`   | `node <файл> <аргументи>` (для тестів)                              |
| Інший `.bat` або `.cmd`                                              | `shell`  | через `cmd.exe`; аргументи з `" & \| < > ^ %` відхиляються          |

На виміряній конфігурації (`opencode.bat` з `wsl -d <дистро> opencode %*`) режим `wsl`, корінь проєкту передається як шлях Windows у `--cd`, а `.opencode/runtime/opencode-version.json` фіксує `mode: wsl`.

### Режим lite (типовий)

`ai-agent run [--role <роль>] [--escalate a,b] [-- <аргументи OpenCode>]`:

1. Version gate виконує `opencode --version` (кеш на 24 години в `.opencode/runtime/opencode-version.json`). OpenCode поза перевіреним діапазоном зупиняє команду з кодом 2 до запису будь-яких файлів.
2. `applyConfiguration` записує згенерований overlay `.opencode/opencode.jsonc`. Відстежуваний кореневий `opencode.jsonc` він не пише (його пише `ai-agent apply`).
3. OpenCode стартує на передньому плані з успадкованим вводом і виводом: `opencode --agent <роль> [-s <сесія>] [додаткові аргументи]`, у корені проєкту, зі змінними менеджера (`AI_*`), переданими у WSL через `WSLENV`.
4. Ніщо не наглядає за сесією. Плагін усередині OpenCode записує збої провайдера, статистику, слоти й lease. Автоматичного перемикання моделі немає; користувач змінює профіль або призначення ролі й виконує `ai-agent apply`.

Windows із WSL, точна команда (назва дистрибутива береться з launcher): `wsl.exe -d <дистро> --cd <корінь проєкту> -e opencode --agent orchestrator`.

### Режим supervised

Вмикається `ai-agent run --supervised -- <промпт>`, старим `--headless`, `AI_AGENT_MODE=supervised` або `mode` у `.opencode/local.json`. `--interactive` примусово вмикає lite.

1. Перевірка версії й вибір адаптера (`resolveAdapter`). OpenCode без адаптера завершує запуск зі статусом `failed` і повідомленням нижче та нічого не надсилає.
2. `applyConfiguration` записує overlay, потім `startServer` запускає `opencode serve --port <вільний порт> --hostname 127.0.0.1` через той самий launcher (у WSL: `wsl.exe -d <дистро> --cd <корінь> -e opencode serve ...`). Пароль сервера випадковий, передається як `OPENCODE_SERVER_PASSWORD`; `AI_AGENT_SUPERVISED=1` каже плагіну не записувати збої провайдера самому. Обидві змінні передаються через `WSLENV`. Не-loopback хост відхиляється.
3. Менеджер чекає, поки `GET /global/health` поверне JSON. Відповідь у вигляді веб-сторінки завершує старт помилкою (так відповідає сервер 2.x).
4. Він створює сесію, надсилає промпт через `prompt_async`, читає `/event`, класифікує помилки провайдера, перериває зависну або обмежену за rate limit спробу, перемикає модель чи провайдера через згенеровану конфігурацію й продовжує ту саму сесію. Запити дозволів відхиляються. При виході сервер зупиняється (у WSL `pkill -f "opencode serve --port <порт>"`).

### Відмінності між lite і supervised

|                                    | Lite                                     | Supervised                                                           |
| ---------------------------------- | ---------------------------------------- | -------------------------------------------------------------------- |
| Процес OpenCode                    | TUI на передньому плані                  | Headless `opencode serve` під керуванням менеджера                   |
| Ввід                               | Користувач                               | Один промпт (`--prompt-file`, аргументи)                             |
| Автоматичне перемикання провайдера | Ні                                       | Так (retry, watchdog зависання, circuit breaker, промпт продовження) |
| Запити дозволів                    | Відповідає користувач                    | Відхиляються                                                         |
| Плагін                             | Записує збої, статистику, слоти, lease   | Статистика, слоти, lease; збої записує супервізор                    |
| Відновлення після збою             | Власне відновлення сесій OpenCode (`-s`) | `ai-agent resume`                                                    |
| Потрібен адаптер                   | Ні, лише version gate і плагін 1.x       | Так (`adapter/v1.mjs`)                                               |

### Точні повідомлення для непідтримуваного покоління

```
error: 2.5.1 is outside the tested range (1.x up to 1.18); the manager has no adapter for this generation; refusing to write version-specific keys (use --force to override)
```

Його виводять `ai-agent apply` (без `--force`) і `ai-agent run` (lite); обидві команди запускали проти справжнього виконуваного файлу 2.5.1, вони завершилися кодом 2. `doctor` показує той самий вердикт попередженням у рядку `opencode version` (лише юніт-тест). Supervised-запуск (`run --supervised`, також проти справжнього виконуваного файлу, код 1) завершується так:

```
OpenCode 2.5.1 has no adapter (supported: 1.x); automatic switching is unavailable (OpenCode 2.x serves its API under /api, streams other event names, takes the model per session, loads plugins only as { id, setup } definitions and its terminal UI has no --agent flag, so the manager plugin, supervised runs and lite runs do not work on it). Do not upgrade or downgrade OpenCode for this; add an adapter instead
```

`apply --force` усе одно записує конфігурацію. На 2.5.1 її читають правильно (див. вище); можливості плагіна лишаються вимкненими.

## Рішення: адаптера для 2.x немає

Правило рішення: додавати адаптер, лише коли маршрути й події майже збігаються. Вони не збігаються: префікс маршрутів, перевірка health, спосіб указати агента й модель у промпті, відповідь на дозвіл, обгортка потоку подій і кожна назва події з `adapter/v1.mjs` відрізняються, а плагін, що несе слоти, lease і статистику, треба переписати під контекст 2.x. Це новий адаптер плюс новий вхід плагіна, тобто окрема задача (AGENTS.md: нові адаптери це окремі задачі), а не таблиця відповідності.

Що мала б зробити задача для 2.x, маючи виміряні факти вище: адаптер `v2.mjs` (`healthPath` `/api/info`, драйвер для маршрутів `/api/session`, `normalizeEvent` для `session.step.*`, `session.execution.*`, а також подій помилки, retry і дозволу, які ще треба виміряти); default-експорт плагіна, що несе й `{ id, setup }`; шлях запуску, який ніколи не використовує `--agent` для TUI 2.x; інтеграційні тести з mock-провайдером проти 2.x, запущеного через `serve` на вільному порту.

## Повторне вимірювання

Тестова розкладка мала: репозиторій Git з `AGENTS.md`, `openspec/specs/*.md`, `.opencode/agents/<роль>.md`, `opencode.jsonc` (`instructions`, mock-провайдер) і підтека, що імітує checkout менеджера з власними `AGENTS.md` та `openspec/`. Запускайте перевіряваний OpenCode з окремими `XDG_DATA_HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` і, для 2.x, з `--standalone`. Порівняйте системний промпт, що дійшов до mock-провайдера, з маркерними рядками. Оновлюйте матрицю лише клітинками, які справді запускали.

## Відкриті питання

- GUI Desktop 2.5.1, TUI 2.5.1, конфлікт lease і ліміт слотів усередині сесії TUI не перевіряли.
- Події помилки, retry і дозволу в 2.x не вимірювали, тож будь-який майбутній адаптер починається зі списку вище, а не з припущень.
- Один простий запит через WSL на проєкті на диску Windows тривав від 8 до 170 секунд на виміряній машині (перший запуск проєкту ставить пакет провайдера; розкид не досліджували). Для supervised-запусків там залишайте `openCode.startupSeconds` із запасом.
- `doctor` не запускали проти справжнього виконуваного файлу 2.5.1: він також виконує `providers list` і `models`, які підключаються до фонової служби застосунку Desktop. Вердикт `doctor` для 2.5.1 покритий лише юніт-тестом.

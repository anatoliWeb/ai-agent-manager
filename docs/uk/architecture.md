# Архітектура

English: [../architecture.md](../architecture.md)

> Призначення: показати, з яких компонентів складається менеджер, як рухаються дані й які шари конфігурації діють.

Огляд і карта файлів: [README.md](README.md).

## Одинадцять компонентів

| #   | Компонент               | Файли                                                                                                                    | Що робить                                                          |
| --- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| 1   | Agent Registry          | `.opencode/config/agents.json`, `.opencode/agents/*.md`, `scripts/ai/lib/registry.mjs` (`loadRegistry`, `activeRoles`)   | Список активних і неактивних ролей, режими, дозволи у файлах ролей |
| 2   | Model Registry          | `.opencode/config/models.json`, `router.mjs` (`fullModelId`)                                                             | Псевдонім -> провайдер, модель, рівень (`tierOrder`), варіанти     |
| 3   | Provider Registry       | `.opencode/config/providers.json`, `router.mjs` (`providerEnabledBySettings`)                                            | Логічні провайдери `gpt`/`claude`, id в OpenCode, список `blocked` |
| 4   | Profile Manager         | `.opencode/profiles/*.json`, `cli/config.mjs` (`use`, `provider`, `apply`), `context.mjs` (шари налаштувань, `setLocal`) | Вибір і застосування профілю, локальні налаштування                |
| 5   | Model Router            | `router.mjs` (`candidateChain`, `resolveRole`, `resolveProfile`, `reviewIndependence`)                                   | Обирає ефективну модель кожної ролі                                |
| 6   | Provider Health         | `health.mjs`, `classify.mjs`, `record.mjs`                                                                               | Класифікація помилок, circuit breaker, cooldown                    |
| 7   | Fallback Manager        | `supervisor.mjs` (цикл спроб), `router.mjs` (виключення провайдера в межах задачі), `apply.mjs`                          | Повтор, перемикання, ліміти, пауза                                 |
| 8   | Session Recovery        | `supervisor.mjs` (`resumeSession`, `markStep`, `continuePrompt`), `state.mjs` (`session.json`)                           | Продовження тієї самої сесії без повтору виконаного                |
| 9   | Configuration Validator | `registry.mjs` (`validateRegistry`), `cli/inspect.mjs` (`validate`), `doctor.mjs`                                        | Перевірка реєстрів, ролей, профілів, версії OpenCode               |
| 10  | Logging                 | `state.mjs` (`logEvent`), `redact.mjs`, `fsutil.mjs` (`appendLine`)                                                      | JSONL-журнал із редагуванням секретів і ротацією                   |
| 11  | CLI Manager             | `scripts/ai/ai-agent.mjs`, `cli/*`, `install.mjs`, `opencode.mjs`, `server.mjs`                                          | Команди, режими `lite`/`supervised`, запуск OpenCode, встановлення |

Окремо від 11 компонентів працюють:

- плагін `.opencode/plugins/ai-agent-manager.js`: імпортує `scripts/ai/lib/*` і записує збої інтерактивних сесій у той самий стан;
- адаптер версії OpenCode `scripts/ai/lib/adapter/` (див. нижче).

Частини версії 0.2.0, які теж не входять до 11 компонентів:

| Частина        | Файли                                                                                                                                                                | Що робить                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Локалізація    | `scripts/ai/lib/i18n/index.mjs`, `scripts/ai/lib/i18n/catalog/<область>.mjs`                                                                                         | `languageOf(ctx)` і `t(ctx, key, params)`: тексти команд українською й англійською                                                             |
| Перевизначення | `scripts/ai/lib/overrides.mjs`, `scripts/ai/lib/config-store.mjs`, `scripts/ai/lib/cli/settings.mjs`                                                                 | Блок `overrides` у `local.json`, команда `ai-agent config`                                                                                     |
| Аналітика      | `scripts/ai/lib/outcomes.mjs`, `scripts/ai/lib/ledger.mjs`, `scripts/ai/lib/analytics.mjs`, `scripts/ai/lib/cli/task.mjs`, `scripts/ai/lib/cli/analytics.mjs`        | Журнал результатів `outcomes.jsonl`, команди `task`, частка успіху за моделлю, агентом чи провайдером ([analytics.md](analytics.md))           |
| AI Advisor     | `scripts/ai/lib/advisor/{recommend,simulate,payload,model,answer,proposals,apply,index}.mjs`, `scripts/ai/lib/cli/advisor.mjs`, `scripts/ai/lib/web/advisor-api.mjs` | Детерміновані рекомендації й симулятор; необов'язковий виклик AI; пропозиції з переглядом, застосуванням і відкатом ([advisor.md](advisor.md)) |
| Вебпанель      | `scripts/ai/lib/web/{server,api,ports,runtime,open}.mjs`, `scripts/ai/lib/cli/web.mjs`, статичні файли `scripts/ai/web/public/`                                      | `node:http` віддає файли й JSON API на loopback; без npm-залежностей ([web-panel.md](web-panel.md))                                            |
| Git-інтеграція | `.opencode/ai-agent-bootstrap.mjs`, `scripts/ai/lib/cli/git.mjs`                                                                                                     | Bootstrap відновлює закріплену версію; `git status` і `git untrack` ([git-integration.md](git-integration.md))                                 |

Вебпанель має власні каталоги `scripts/ai/web/public/i18n/en.json` і `uk.json`. Каталоги повідомлень команд мають області `common`, `status`, `doctor`, `run`, `install`, `stats`, `config`, `web` і `git`; тест перевіряє, що обидві мови мають однакові ключі й однакові плейсхолдери.

## Режими

Режим береться з `AI_AGENT_MODE` > `.opencode/local.json` (`mode`) > `defaults.json` (`lite`). Ключ `mode` не входить до списку користувацьких перевизначень ([configuration.md](configuration.md#шари-налаштувань)).

| Режим           | `ai-agent run`                                                  | Процеси                                            |
| --------------- | --------------------------------------------------------------- | -------------------------------------------------- |
| `lite` (типово) | запускає `opencode --agent <роль>` із успадкованим терміналом   | лише сам OpenCode; плагін записує збої             |
| `supervised`    | `run -- <промпт>` запускає supervisor, `resume` продовжує сесію | OpenCode + власний `opencode serve` на час запуску |

`--supervised` (синонім `--headless`) і `--interactive` перекривають режим для одного виклику; разом вони недопустимі. Недійсне значення `AI_AGENT_MODE` команда `run` трактує як `lite`, а `validate` повідомляє про помилку.

## Адаптери версій OpenCode

Усе, що залежить від версії OpenCode, зібрано в `scripts/ai/lib/adapter/`. Ядро (router, health, classify, record, state, логіка supervisor) знає лише нормалізовані події та інтерфейс драйвера.

| Файл                | Роль                                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `adapter/index.mjs` | `ADAPTERS`, вибір адаптера за визначеною версією (`selectAdapter`) або за перевизначенням `openCode.adapter` у налаштуваннях (`resolveAdapter`) |
| `adapter/v1.mjs`    | OpenCode 1.x (`id: opencode-v1`, `supportedRange: 1.x`): ключі конфігурації, маршрути REST, SSE, нормалізація подій і помилок                   |

Що містить `v1.mjs`:

- `buildConfig`: ключі V1 (`enabled_providers`, `small_model`, `agent.<id>.model/variant`, `provider.<id>.options`); `default_agent` і глобальний `model` не задаються;
- маршрути REST: `POST /session`, `POST /session/{id}/prompt_async`, `POST /session/{id}/abort`, `POST /session/{id}/permissions/{permissionId}`, `GET /session/{id}/message`; потік `GET /event` (SSE);
- `normalizeEvent`: події OpenCode перетворюються на види `heartbeat`, `session-created`, `assistant`, `tool`, `error`, `busy`, `retry`, `idle`, `permission`, `other`;
- `toPlainError`: плоский вигляд помилки для класифікатора; `retryAfterMs` і `retryable` при цьому не губляться;
- `healthPath` (`/global/health`): шлях перевірки готовності сервера, який supervisor передає в `startServer`.

Плагін OpenCode читає події через `normalizeEvent` цього ж адаптера (імпортує `adapter/v1.mjs` напряму, без вибору за версією).

Інтерфейс драйвера (`createDriver(client)`): `createSession`, `prompt`, `abort`, `rejectPermission`, `lastAssistantText`, `events`.

Правила:

- Невідома версія (не вдалося прочитати) вибирає адаптер за замовчуванням із попередженням `OpenCode version unknown; using the default adapter`.
- Непідтримувана версія: supervised-запуск завершується `failed` з повідомленням `... has no adapter (supported: 1.x); automatic switching is unavailable ...`. Жодного запиту до OpenCode не надсилається.
- Менеджер ніколи не оновлює й не знижує версію OpenCode. Повідомлення прямо радить додати адаптер. Адаптера для OpenCode 2.x немає, і `lite` цього не обходить: перевірка версії відхиляє `apply` і запуск `lite` на 2.x теж (код 2, до запису будь-якого файла), а плагін для 1.x на 2.x не завантажується. Що на 2.x працює й без адаптера: `AGENTS.md` проєкту, глоби `instructions`, `.opencode/agents/*.md` і конфігурація, записана `ai-agent apply --force`. Виміри наведено в [opencode-compatibility.md](opencode-compatibility.md).
- Запуск `lite` читає версію OpenCode наживо (не довіряє кешу `opencode-version.json`), тож змінений OpenCode помічається одразу.
- Модуль сервера `server.mjs` відхиляє шлях готовності, який відповідає вебсторінкою замість JSON (так відповідає OpenCode 2.x), і supervised-запуск завершується помилкою.
- Адаптер вибирають лише supervised-запуски. `apply`, `use`, `install` та `lite`-запуск генерують конфігурацію адаптером за замовчуванням (`opencode-v1`); від запису не 1.x версій захищає перевірка версії (див. [commands.md](commands.md)).

### Як додати адаптер для іншого покоління OpenCode

1. Створіть `scripts/ai/lib/adapter/<назва>.mjs` з експортами `id`, `supportedRange`, `supports(version)`, `buildConfig({ registry, settings, resolution })`, `createDriver(client)` і, за потреби, `normalizeEvent`, `toPlainError`. Зразок: `adapter/v1.mjs`.
2. Імпортуйте файл у `adapter/index.mjs` і додайте до масиву `ADAPTERS`.
   Додайте також `healthPath`, якщо шлях перевірки готовності інший.
3. Додайте тести за зразком `tests/ai/adapter-modes.test.mjs` (вибір за версією, нормалізація подій, помилка не-1.x версії).
4. Перевірте проти справжнього OpenCode цієї версії (`tests/ai/integration.test.mjs`) і оновіть [verification.md](verification.md); діапазон `openCode.testedMajor`/`testedMinorMax` у `defaults.json` підніміть окремо.

## Сервер supervised-режиму

Це звичайний `opencode serve`, який supervisor запускає лише в supervised-запусках:

- слухає `127.0.0.1` на вільному порту (`openCode.serverHostname` або `AI_OPENCODE_SERVER_HOST` мають бути loopback; інакше запуск відхиляється, окрім `AI_OPENCODE_ALLOW_REMOTE_BIND=1`: це лише для тесту, не для спільних налаштувань; `validate` попереджає про не-loopback); клієнт підключається до тієї самої адреси, що й прив'язка;
- пароль випадковий на кожен запуск (`OPENCODE_SERVER_PASSWORD`), у WSL передається через `WSLENV`;
- підняття сервера: шлях перевірки готовності бере з адаптера (`healthPath`), очікування до `openCode.startupSeconds`; якщо час вичерпано, процес завершився раніше або на порту відповів чужий процес, дочірній процес зупиняється (у WSL ще `pkill`) до того, як кидається помилка;
- потік подій SSE має бути відкритий до надсилання промпта;
- зупиняється наприкінці запуску; у WSL додатково `pkill -f "opencode serve --port <порт>"` саме цього порту;
- іншого порту, Docker, служби, демона чи нової залежності немає; між запусками нічого не працює у фоні.

Затримку першого запуску (70-150 с, один раз на клон) спричиняє OpenCode: він встановлює `@opencode-ai/plugin` у `.opencode/`. Supervisor чекає готовності до `openCode.startupSeconds` (240 с).

Вебпанель це окремий необов'язковий процес, який не входить до цього сервера ([web-panel.md](web-panel.md)).

## Потік даних

```text
 .opencode/config/*.json  +  .opencode/profiles/*.json  +  .opencode/agents/*.md
                         |
                         v
                 loadRegistry + validateRegistry
                         |
 перевизначення > env AI_* > local.json > defaults.json > вбудовані   (resolveSettings)
                         |
                         v
   state.json (стан провайдерів) --> resolveProfile (Model Router)
                         |                 |
                         |                 v
                         |        налаштований і ефективний профіль, модель кожної ролі
                         |                 |
                         |                 v
                         |        buildOpenCodeConfig --> .opencode/opencode.jsonc (overlay)
                         |                              --> opencode.jsonc (типовий профіль)
                         |
   режим supervised (ai-agent run -- <промпт>):
        opencode serve (127.0.0.1, вільний порт, пароль)
              |   драйвер адаптера: prompt_async (agent, model, variant), abort, reject permission
              |   SSE /event --> normalizeEvent --> нормалізовані події
              v
        classifyError --> recordProviderFailure --> state.json + log.jsonl
              |
              +-- повтор / перемикання --> applyConfiguration --> новий overlay
              +-- продовження тієї самої сесії промптом "continue"
              +-- пауза --> session.json (status paused)

   режим lite (ai-agent run, типово) - звичайний TUI opencode:
        плагін --> recordProviderFailure --> state.json  (перемикання при наступному запуску)

   необов'язкова вебпанель (ai-agent web start): читає ті самі файли стану, пише лише
   через ті самі функції, що й командний рядок (config set, use, provider, assign)
```

## Шари конфігурації

Налаштування менеджера (`resolveSettings` у `scripts/ai/lib/context.mjs`):

| Пріоритет    | Джерело                                                                                         | У Git |
| ------------ | ----------------------------------------------------------------------------------------------- | ----- |
| 1 (найвищий) | Перевизначення користувача: блок `overrides` у `.opencode/local.json` (`config set`, вебпанель) | ні    |
| 2            | Змінні середовища `AI_*`                                                                        | -     |
| 3            | `.opencode/local.json` без блоку `overrides`                                                    | ні    |
| 4            | `.opencode/config/defaults.json`                                                                | так   |
| 5            | Вбудовані значення (код)                                                                        | так   |

Стан часу виконання (`.opencode/runtime/*`) ніколи не є джерелом налаштувань. Шар 1 діє лише для ключів із таблиці в [configuration.md](configuration.md#шари-налаштувань); блокування (`AI_STATS` і `AI_WEB_ENABLED` зі значенням хиби) шар 1 не обходить.

Звичайні ключі з `local.json` замінюють ключі з `defaults.json` цілком (`failuresToOpen` у `local.json` замінює весь об'єкт); ключі `openCode` зливаються на один рівень. Команда `status` показує джерело змінених налаштувань (`settings source`), а `ai-agent config list` показує джерело кожного користувацького ключа.

`resolveSettings(ctx)` повертає `{ settings, sources, details, locks }`. `sources` зберігає форму версії 0.1.0 (ключ верхнього рівня -> мітка). `details` відображає кожен ключ таблиці (через крапку) на `builtin`, `defaults`, `local`, `env <ІМ'Я>` або `override`. `locks` відображає заблокований ключ на рядок із причиною.

Згенерована конфігурація OpenCode:

| Файл                       | У Git | Вміст                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `opencode.jsonc` (корінь)  | так   | Типовий профіль з `defaults.json` при всіх живих провайдерах; позначений маркером `ai-agent-manager:generated` у першому рядку; файл без маркера менеджер не перезаписує. Пишуть лише `install` і `apply`; `use`, `provider` і supervised-запуски (`writeRoot: false`) його не чіпають (`unit`, `apply.test.mjs`: «writeRoot false leaves the tracked root file alone»). Увага: попередня перевірка інтерактивного `run` у `cli/run.mjs` викликає `applyConfiguration` без `writeRoot: false`, тож за поточним кодом (не запускалось) вона теж може переписати кореневий файл, якщо його вміст змінився |
| `.opencode/opencode.jsonc` | ні    | Overlay: профіль цього комп'ютера і фактичні призначення з урахуванням стану провайдерів. Файл без маркера в першому рядку не перезаписується, а `apply`, `run` і supervised-запуск у такому разі зупиняються з помилкою («cannot be enforced»): інакше обмеження профілю не були б дійсними (`unit`, `apply.test.mjs`: «a foreign overlay is never overwritten and blocks the run ...»)                                                                                                                                                                                                                |

Порядок злиття самого OpenCode (перевірено на 1.18.3, джерело `real`): глобальна конфігурація < `opencode.jsonc` проєкту < `.opencode/opencode.jsonc`; для поля `description` файли агентів `.md` мають вищий пріоритет. Деталі: [verification.md](verification.md).

Менеджер і OpenCode читають різні речі. Змінні `AI_*` це параметри менеджера, а не налаштування OpenCode.

## Налаштований і ефективний профіль

Стан тримає обидва значення окремо:

- `configuredProfile`: профіль із налаштувань (`hybrid` типово).
- `effectiveProfile`: профіль, який фактично діє зараз. Дорівнює налаштованому, поки всі дозволені провайдери придатні. Якщо придатний лише один, це `<провайдер>-only` (наприклад `gpt-only` при налаштованому `hybrid`). Якщо жодного, це `paused`.

Автоматичне перемикання змінює лише `.opencode/runtime/state.json` та ігнорований overlay. Файли репозиторію (профілі, реєстри, кореневий `opencode.jsonc`) не змінюються. Команда `status` показує обидва профілі.

## Чому ключі V1

Встановлений OpenCode 1.18.3 приймає лише схему V1 (`agent`, `permission`, `provider`, `enabled_providers`). Ключі V2 (`agents`, `permissions`, `policies`) роблять конфігурацію недійсною. Запис `model#variant` не підтримується в `-m`: модель і варіант задаються окремими полями (`agent.<id>.model` та `agent.<id>.variant`; для CLI `--variant`). Тому адаптер `opencode-v1` генерує лише V1, а менеджер перевіряє версію перед записом. Докази: [verification.md](verification.md).

Що генерує `buildConfig` адаптера `v1.mjs` (викликається з `render.mjs`):

| Ключ                                            | Значення                                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `enabled_providers`                             | id OpenCode дозволених профілем і не вимкнених налаштуваннями провайдерів; замінює масив проєкту (`real`) |
| `small_model`                                   | модель ролі рівня `economy` того самого провайдера, що й основна роль (`orchestrator`), якщо така є       |
| `agent.<id>.model`, `agent.<id>.variant`        | ефективна модель і типовий варіант псевдоніма (лише для ролей зі статусом `ok`)                           |
| `provider.<id>.options.timeout`, `chunkTimeout` | лише якщо `openCode.providerTimeoutMs` або `chunkTimeoutMs` більші за 0                                   |

Генерація не задає `default_agent` і глобальний `model`. Звичайний `opencode` залишає свого агента й модель за замовчуванням; модель і варіант діють лише для ролей під `agent.<role>` (`unit`, `render.test.mjs`; `real`, `integration.test.mjs` сценарій h). Інтерактивний `ai-agent run` у режимі `lite` запускає `opencode --agent orchestrator` (або роль з `--role`).

Побічний ефект `enabled_providers`: поки існують згенеровані файли, звичайний `opencode` у цьому репозиторії бачить лише провайдерів профілю й не бачить інших (`opencode`, `openrouter`, `ollama` та ін.). Обмеження знімає `ai-agent uninstall --yes` або видалення згенерованих `opencode.jsonc` (кореневого та `.opencode/opencode.jsonc`).

## Ланцюжок кандидатів

Для кожної ролі router будує ланцюжок псевдонімів (`candidateChain`) і бере перший, чий провайдер і модель доступні:

1. Основний псевдонім профілю (або псевдонім з `escalation`, якщо роль у `--escalate`).
2. Сусідні псевдоніми того самого провайдера й того самого рівня, у порядку `models.json` (у базовому файлі це `gpt-economy` і `gpt-mini`).
3. Той самий рівень в іншого дозволеного провайдера (якщо `fallback.crossProvider`).
4. Нижчі рівні того самого провайдера (якщо `fallback.downgrade`).
5. Нижчі рівні інших дозволених провайдерів (якщо обидва прапори).

Ніколи не береться сильніший рівень. Таблиця ланцюжків і причина порядку: [models-and-profiles.md](models-and-profiles.md#порядок-запасних-варіантів). Ланцюжок обрізається до `allowedProviders` профілю. Приклад для `gpt-strong` у `hybrid`: `gpt-strong`, `claude-strong`, `gpt-standard`, `gpt-economy`, `claude-standard`, `claude-economy`. Якщо провайдер вимкнений налаштуваннями, відкритий або вже зазнав збою в цій задачі, його кандидати пропускаються. Модель, позначена недоступною (помилка `model_unavailable`, діє 1 годину), теж пропускається; після цього решта кандидатів того самого провайдера переходить на початок черги, тож спершу пробується нижчий рівень того самого провайдера, а потім інший провайдер. Якщо жоден кандидат не підходить, роль має статус `paused`.

Функція router вміє пропускати моделі, яких немає в списку `opencode models`, але команди CLI цей список у вибір ролей не передають. Відсутню модель показують `ai-agent models --check` і `ai-agent doctor`; вони лише повідомляють, а не змінюють призначення.

## Circuit breaker

| Стан        | Умова входу                                                                                      | Що відбувається                                                          |
| ----------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `closed`    | початковий; після успішного запиту                                                               | провайдер доступний, лічильник збоїв скинуто                             |
| `open`      | кількість поспіль збоїв дійшла до порога класу (або збій у `half_open`, або примусове відкриття) | запити не надсилаються до кінця cooldown                                 |
| `half_open` | cooldown закінчився                                                                              | наступний справжній запит є пробою; успіх закриває, збій відкриває знову |

Штучних платних проб немає. З `AI_AUTO_RECOVERY=false` (`autoRecovery: false`) провайдер із записаним станом не `closed` лишається недоступним і після cooldown, доки його не повернуто командою `ai-agent provider enable <gpt|claude>` (вона також скидає його стан здоров'я). Пороги та cooldown: [failover-and-recovery.md](failover-and-recovery.md).

## Що в Git, а що ні

| Категорія                                 | Файли                                                                                                                                                                                                       |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Відстежується                             | `.opencode/config/*`, `.opencode/profiles/*`, `.opencode/agents/*`, `.opencode/plugins/*`, `opencode.jsonc`, `scripts/ai/**`, `tests/ai/**`, `docs/uk/**`, блок у `.gitignore`, скрипти в `package.json`    |
| Ігнорується (керований блок `.gitignore`) | `.opencode/runtime/`, `.opencode/local.json`, `.opencode/opencode.jsonc`, `.opencode/node_modules/`, `.opencode/package.json`, `.opencode/package-lock.json`, `.opencode/bun.lock*`, `.opencode/.gitignore` |

У проєкті-господарі в режимі `pinned` рушій (`scripts/ai/**`, `.opencode/plugins/ai-agent-manager.js`) і згенеровані файли ігноруються Git, а відстежуються lock-файл, bootstrap і власні налаштування; таблиця класів файлів: [git-integration.md](git-integration.md#класи-файлів).

Стан між сесіями зберігається лише в `.opencode/runtime/`; запис атомарний (тимчасовий файл і перейменування) під lock-файлом із виявленням застарілого lock. Це дозволяє кільком сесіям і субагентам писати одночасно.

## Слоти агентів і застарілі записи

Активні агенти й черга зберігаються в `.opencode/runtime/slots.json` (файлові lease у `leases.json`). Запис містить pid і операційну систему процесу, що його записав, та час останньої активності (heartbeat).

- Запис застарілий, коли його heartbeat старший за `staleSeconds` (вбудоване типове значення 14400 секунд, 4 години). Крім того, якщо запис зроблено на тій самій операційній системі, що й читач, він застарілий одразу, щойно його pid мертвий.
- Запис, зроблений іншою операційною системою, видаляється лише за віком. Так буває, коли Windows і WSL працюють з одним проєктом: процес Windows не може перевірити pid із WSL, і навпаки.
- Heartbeat оновлюють повідомлення асистента й події інструментів сесії (та її субагентів).
- Слот звільняється, коли сесія стає idle, коли делегований виклик `task` завершується як `completed` або `error`, і коли сесію видалено. Lease сесії звільняються в ті самі моменти.
- Щоб очистити стан вручну, наприклад після збою, виконайте `node scripts/ai/ai-agent.mjs slots clear --yes`. Без `--yes` команда повертає 2 і нічого не видаляє ([commands.md](commands.md)).

# Налаштування

English: [../configuration.md](../configuration.md)

## Шари налаштувань

Кожен ключ розв'язується з таких шарів. Пізніший шар сильніший за попередній:

1. Вбудовані значення (код).
2. Типові значення проєкту `.opencode/config/defaults.json` (відстежується Git).
3. `.opencode/local.json` без блоку `overrides` (цей комп'ютер, ігнорується Git; пишуть `use`, `provider` і `assign`).
4. Змінні середовища `AI_*`.
5. Перевизначення користувача: блок `overrides` у `.opencode/local.json`. Його пишуть лише `ai-agent config set` і вебпанель.
6. Стан часу виконання (`.opencode/runtime/*`) ніколи не є джерелом налаштувань.

Шари 2-4 мають порядок версії 0.1.0. Шар 5 існує лише для ключів із таблиці нижче, тож `local.json` версії 0.1.0 не може змінити значення. `use`, `provider` і `assign` як і раніше пишуть верхній рівень `local.json` (шар 3). Панель викликає для них ті самі функції й показує, коли виграє змінна середовища.

| Ключ (через крапку)        | ENV                            | Тип, діапазон                 | Вбудоване   |
| -------------------------- | ------------------------------ | ----------------------------- | ----------- |
| `language`                 | `AI_LANG`                      | `auto`, `en`, `uk`            | `auto`      |
| `maxAgents`                | `AI_MAX_AGENTS`                | ціле 1-10                     | 5           |
| `agentQueueSeconds`        | `AI_AGENT_QUEUE_SECONDS`       | ціле 0-3600                   | 300         |
| `fileLeases`               | `AI_FILE_LEASES`               | bool                          | true        |
| `leaseSeconds`             | `AI_LEASE_SECONDS`             | ціле 10-86400                 | 900         |
| `autoFallback`             | `AI_AUTO_FALLBACK`             | bool                          | true        |
| `autoRecovery`             | `AI_AUTO_RECOVERY`             | bool                          | true        |
| `stats.enabled`            | `AI_STATS`                     | bool                          | **true**    |
| `stats.retentionDays`      | `AI_STATS_RETENTION_DAYS`      | ціле 1-3650                   | 30          |
| `stats.maxMegabytes`       | `AI_STATS_MAX_MB`              | число 0.1-500                 | 5           |
| `web.enabled`              | `AI_WEB_ENABLED`               | bool                          | false       |
| `web.host`                 | `AI_WEB_HOST`                  | лише loopback-адреса          | `127.0.0.1` |
| `web.port`                 | `AI_WEB_PORT`                  | ціле 0-65535                  | 8095        |
| `web.autoPort`             | `AI_WEB_AUTO_PORT`             | bool                          | true        |
| `analytics.enabled`        | `AI_ANALYTICS`                 | bool                          | true        |
| `advisor.enabled`          | `AI_ADVISOR_ENABLED`           | bool                          | **false**   |
| `advisor.model`            | `AI_ADVISOR_MODEL`             | `provider/model` або порожньо | порожньо    |
| `advisor.projectProviders` | `AI_ADVISOR_PROJECT_PROVIDERS` | bool                          | **false**   |

`analytics.enabled` вмикає аналітику задач ([analytics.md](analytics.md)); вона лише читає наявні записи й потребує `stats.enabled`. `advisor.enabled` вмикає необов'язковий AI Advisor ([advisor.md](advisor.md)), якому потрібен і `analytics.enabled`. `advisor.model` це модель advisor у вигляді `provider/model`; модель має бути в списку OpenCode і дозволена активним профілем, а недійсний id `config set` відхиляє. `advisor.projectProviders` типово вимкнено: тоді advisor використовує лише провайдерів вашого власного налаштування OpenCode. Коли його ввімкнено, advisor отримує записи провайдерів, які визначають лише файли OpenCode проєкту, і тільки ті, що проходять перевірки з [advisor.md](advisor.md#що-надсилається-моделі) (посилання замість явних ключів, без поля `npm` чи `api`, безпечний `baseURL`). Хибне `AI_ADVISOR_PROJECT_PROVIDERS` ключ не блокує: воно лише дає значення `false` на шарі середовища. Вимкнення аналітики чи advisor ніколи не чіпає менеджер, fallback, профілі чи збір статистики.

`web.host` не має перевизначення: він береться з вбудованого значення, типових значень, локального файла або середовища, а не-loopback значення відхиляється під час запуску панелі.

Значення `stats.enabled` у `defaults.json` у версії 0.2.0 ігнорується (початковий файл версії 0.1.0 містив `false` як заглушку, яку жоден файл не міг змінити). Вбудоване значення `true`, а початковий файл цього ключа більше не містить.

### Звідки береться значення

`ai-agent config list` друкує кожен ключ таблиці зі значенням і джерелом. Джерело це `builtin`, `defaults`, `local`, `env <ІМ'Я>` або `override`. Заблокований ключ має позначку `(locked)`. `ai-agent status` друкує джерело основних налаштувань у рядку `settings source`.

```powershell
node scripts/ai/ai-agent.mjs config list
node scripts/ai/ai-agent.mjs config set maxAgents 3
node scripts/ai/ai-agent.mjs config reset maxAgents --yes
```

`config reset` вилучає лише записи блоку `overrides` і потребує `--yes`. Повний синтаксис: [commands.md](commands.md#config).

## Блокування

Вебпанель і `config set` не можуть обійти ці блокування:

- `AI_STATS` зі значенням хиби блокує `stats.enabled` вимкненим. `AI_WEB_ENABLED` зі значенням хиби блокує `web.enabled` вимкненим. `AI_ANALYTICS` і `AI_ADVISOR_ENABLED` зі значенням хиби блокують `analytics.enabled` і `advisor.enabled` вимкненими. Блокування забороняє лише вмикання; вимкнути ключ можна й далі.
- Дозволи провайдерів (`AI_DISABLED_PROVIDERS`, `AI_<ІМ'Я>_ENABLED`, `disabledProviders`) не перевизначаються, і панель не може їх розширити. Панель може лише викликати `provider disable|enable` з тими самими перевірками, що й командний рядок.
- Дозволи профілів: `use` і `assign` зберігають свою перевірку.

## Змінні середовища

Менеджер не читає файли `.env`. [.env.example](../../.env.example) це шаблон: скопіюйте потрібні рядки в профіль оболонки, direnv або налаштування CI.

Правила:

- Булеві: `1`, `true`, `yes`, `on` (будь-який регістр) означають істину. Будь-яке інше непорожнє значення означає хибу. Порожня змінна ігнорується.
- Цілі змінні приймають лише цілі числа. Недійсне значення або значення поза діапазоном відхиляє `validate`; під час роботи менеджер повертається до типового.
- Жодна змінна не містить секрету.

| Змінна                          | Налаштування               | Типове               | Допустимі значення                  | Значення                                                                                                                          |
| ------------------------------- | -------------------------- | -------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `AI_AGENT_MODE`                 | `mode`                     | `lite`               | `lite`, `supervised`                | Режим запуску. Див. README.                                                                                                       |
| `AI_PROFILE`                    | `profile`                  | `hybrid`             | id профілю                          | Активний профіль.                                                                                                                 |
| `AI_ROLE_OVERRIDES`             | `roleOverrides`            | немає                | `роль=псевдонім,роль=псевдонім`     | Ручний псевдонім для ролі. Профіль має дозволяти провайдера псевдоніма.                                                           |
| `AI_LANG`                       | `language`                 | `auto`               | `auto`, `en`, `uk`                  | Мова виводу команд і вебпанелі. Див. [Мова](#мова).                                                                               |
| `AI_MAX_AGENTS`                 | `maxAgents`                | `5`                  | ціле 1-10                           | Активні агенти всіх процесів OpenCode репозиторію, разом із координатором.                                                        |
| `AI_AGENT_QUEUE_SECONDS`        | `agentQueueSeconds`        | `300`                | ціле 0-3600                         | Скільки субагент чекає слот.                                                                                                      |
| `AI_FILE_LEASES`                | `fileLeases`               | `true`               | bool                                | Блокування файлів для `edit`, `write`, `apply_patch`. Не `bash`.                                                                  |
| `AI_LEASE_SECONDS`              | `leaseSeconds`             | `900`                | ціле 10-86400                       | Строк блокування без активності.                                                                                                  |
| `AI_STATS`                      | `stats.enabled`            | увімкнено            | bool                                | Статистика. Типово ввімкнена; `AI_STATS=0` вимикає її й блокує ключ.                                                              |
| `AI_STATS_RETENTION_DAYS`       | `stats.retentionDays`      | `30`                 | ціле 1-3650                         | Ліміт віку записів.                                                                                                               |
| `AI_STATS_MAX_MB`               | `stats.maxMegabytes`       | `5`                  | число 0.1-500                       | Ліміт розміру файла статистики.                                                                                                   |
| `AI_WEB_ENABLED`                | `web.enabled`              | вимкнено             | bool                                | Вебпанель. Значення хиби блокує ключ вимкненим.                                                                                   |
| `AI_WEB_HOST`                   | `web.host`                 | `127.0.0.1`          | loopback-адреса                     | Адреса панелі. Не-loopback значення відхиляється під час запуску.                                                                 |
| `AI_WEB_PORT`                   | `web.port`                 | `8095`               | ціле 0-65535                        | Бажаний порт. `0` означає будь-який вільний.                                                                                      |
| `AI_WEB_AUTO_PORT`              | `web.autoPort`             | `true`               | bool                                | Пробувати наступні порти (до 20 додаткових), якщо `web.port` зайнятий.                                                            |
| `AI_ANALYTICS`                  | `analytics.enabled`        | увімкнено            | bool                                | Аналітика задач. Типово ввімкнена; значення хиби вимикає її й блокує ключ.                                                        |
| `AI_ADVISOR_ENABLED`            | `advisor.enabled`          | вимкнено             | bool                                | Необов'язковий AI Advisor. Значення хиби блокує ключ вимкненим.                                                                   |
| `AI_ADVISOR_MODEL`              | `advisor.model`            | порожньо             | `provider/model`                    | Модель advisor. Її має перелічувати OpenCode, а активний профіль має дозволяти.                                                   |
| `AI_ADVISOR_PROJECT_PROVIDERS`  | `advisor.projectProviders` | вимкнено             | bool                                | Дозволити advisor записи провайдерів, визначені лише у файлах OpenCode проєкту (лише посилання, див. advisor.md). Ключ не блокує. |
| `AI_AUTO_FALLBACK`              | `autoFallback`             | `true`               | bool                                | `false`: без автоматичного перемикання на іншого провайдера; запуск завершується як `failed`.                                     |
| `AI_AUTO_RECOVERY`              | `autoRecovery`             | `true`               | bool                                | `false`: провайдер після збою повертається лише після `ai-agent provider enable`.                                                 |
| `AI_MAX_RETRIES`                | `maxRetries`               | `2`                  | ціле 0-10                           | Дозволені перемикання провайдера на одну задачу.                                                                                  |
| `AI_PROVIDER_COOLDOWN_SECONDS`  | `providerCooldownSeconds`  | `300`                | число 0-604800                      | Типовий час, поки провайдер після збою не використовується.                                                                       |
| `AI_DISABLED_PROVIDERS`         | `disabledProviders`        | немає                | ключі провайдерів через кому        | Провайдери, вимкнені на цьому комп'ютері.                                                                                         |
| `AI_OPENAI_ENABLED`             | `disabledProviders`        | увімкнено            | bool                                | Перемикає провайдера `gpt`. Ім'я береться з `enabledEnv` у `providers.json`.                                                      |
| `AI_ANTHROPIC_ENABLED`          | `disabledProviders`        | увімкнено            | bool                                | Перемикає провайдера `claude`. Той самий механізм.                                                                                |
| `AI_OPENCODE_BIN`               | `openCode.bin`             | порожньо             | шлях, `.mjs`/`.cjs`/`.js` або `wsl` | Виконуваний файл OpenCode. Порожньо: `opencode` з `PATH`.                                                                         |
| `AI_OPENCODE_WSL_DISTRO`        | `openCode.wslDistro`       | порожньо             | назва дистрибутива                  | Дистрибутив WSL (Windows).                                                                                                        |
| `AI_OPENCODE_SERVER_HOST`       | `openCode.serverHostname`  | `127.0.0.1`          | loopback-адреса                     | Адреса supervised-сервера. Не-loopback значення дає попередження й відхиляється під час запуску.                                  |
| `AI_OPENCODE_ALLOW_REMOTE_BIND` | немає                      | не задано            | `1`                                 | Лише для тестів. Дозволяє не-loopback адресу сервера.                                                                             |
| `AI_AGENT_ROOT`                 | немає                      | пошук угору          | каталог                             | Корінь проєкту. Інакше менеджер шукає угору від поточного каталогу `.opencode/config/defaults.json`.                              |
| `AI_AGENT_CACHE`                | немає                      | кеш користувача в ОС | каталог                             | Кеш клонів менеджера, який читає bootstrap `.opencode/ai-agent-bootstrap.mjs` (каталог `<кеш>/<коміт>`).                          |
| `AI_AGENT_SUPERVISED`           | немає                      | не задано            | `1`                                 | Внутрішня. Менеджер виставляє її всередині власного сервера OpenCode. Не задавайте.                                               |
| `AI_INTEGRATION`                | немає                      | не задано            | `1`                                 | Лише для тестів. Запускає інтеграційні тести проти справжнього OpenCode.                                                          |
| `AI_INTEGRATION_HOST`           | немає                      | визначається         | адреса                              | Лише для тестів. Адреса mock-сервера для OpenCode.                                                                                |
| `AI_INTEGRATION_DISTRO`         | немає                      | `Debian`             | дистрибутив WSL                     | Лише для тестів.                                                                                                                  |
| `AI_INTEGRATION_DEPS`           | немає                      | кеш                  | каталог                             | Лише для тестів. Готовий `node_modules` плагіна.                                                                                  |
| `AI_INTEGRATION_KEEP`           | немає                      | не задано            | `1`                                 | Лише для тестів. Зберегти тимчасовий репозиторій.                                                                                 |

## Мова

Менеджер і вебпанель мають дві мови: `en` (типово) і `uk`. Мова виводу команд визначається в такому порядку:

1. `AI_LANG`.
2. Перевизначення `language` (`ai-agent config set language uk`), якщо воно не `auto`.
3. `LC_ALL`, `LC_MESSAGES`, `LANG`: значення, що починається з `uk`, вибирає українську.
4. `en`.

Не перекладаються: вивід `--json`, імена полів, імена змінних середовища, імена команд і файлів та рядки журналу в `.opencode/runtime`. Повідомлення без українського тексту показується англійською.

Вебпанель зберігає свій вибір у браузері (`localStorage`). Перше значення це перевизначення `language`, якщо воно не `auto`, інакше мова браузера. У заголовку панелі є перемикач English / Українська.

## Ключі `local.json` і `defaults.json`

Усі ключі `defaults.json` можна перевизначити в `local.json`, крім `stats.enabled`, якого `defaults.json` не містить.

| Ключ                                                           | Типове                     | Значення                                                                                                                                         |
| -------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `standardVersion`                                              | `1.1.0`                    | Версія формату конфігурації. Окрема від версії релізу.                                                                                           |
| `profile`                                                      | `hybrid`                   | Активний профіль.                                                                                                                                |
| `mode`                                                         | `lite`                     | `lite` або `supervised`.                                                                                                                         |
| `language`                                                     | `auto`                     | `auto`, `en` або `uk`.                                                                                                                           |
| `autoFallback`, `autoRecovery`                                 | `true`                     | Див. змінні вище.                                                                                                                                |
| `continuationNotes`                                            | `[]`                       | Імена файлів у корені проєкту, які промпт відновлення велить прочитати агентові.                                                                 |
| `disabledProviders`                                            | `[]`                       | Вимкнені ключі провайдерів.                                                                                                                      |
| `roleOverrides`                                                | `{}`                       | Відображення «роль -> псевдонім».                                                                                                                |
| `maxAgents`, `agentQueueSeconds`                               | `5`, `300`                 | Ліміт агентів і час черги.                                                                                                                       |
| `fileLeases`, `leaseSeconds`                                   | `true`, `900`              | Блокування файлів.                                                                                                                               |
| `stats.retentionDays`, `stats.maxMegabytes`                    | `30`, `5`                  | Обмеження статистики.                                                                                                                            |
| `web.enabled`, `web.host`                                      | `false`, `127.0.0.1`       | Перемикач і адреса вебпанелі.                                                                                                                    |
| `web.port`, `web.autoPort`                                     | `8095`, `true`             | Порт вебпанелі й пошук вільного.                                                                                                                 |
| `analytics.enabled`                                            | `true`                     | Аналітика задач. Вбудоване значення; початковий `defaults.json` цього ключа не містить.                                                          |
| `advisor.enabled`, `advisor.model`, `advisor.projectProviders` | `false`, порожньо, `false` | Необов'язковий AI Advisor, його модель і використання записів провайдерів проєкту. Вбудовані значення; початковий `defaults.json` їх не містить. |
| `maxRetries`                                                   | `2`                        | Перемикання провайдера на задачу.                                                                                                                |
| `providerCooldownSeconds`                                      | `300`                      | Типовий cooldown провайдера після збою.                                                                                                          |
| `authCooldownSeconds`                                          | `3600`                     | Cooldown після збою автентифікації.                                                                                                              |
| `failuresToOpen`                                               | за класом                  | Збої за класом (`quota`, `auth`, `rate_limit`, `network`, `timeout`, `server`), після яких провайдер позначається недоступним.                   |
| `openCode.testedMajor`, `testedMinorMax`                       | `1`, `18`                  | Протестований діапазон OpenCode. Новіша мінорна версія дає попередження.                                                                         |
| `openCode.bin`, `wslDistro`                                    | порожньо                   | Як запускати OpenCode. З спільних типових значень не читається.                                                                                  |
| `openCode.serverHostname`                                      | `127.0.0.1`                | Loopback-адреса supervised-сервера.                                                                                                              |
| `openCode.providerTimeoutMs`, `chunkTimeoutMs`                 | `0`                        | Тайм-аути провайдера. `0` означає не задано.                                                                                                     |
| `openCode.startupSeconds`                                      | `240`                      | Скільки чекати запуску сервера.                                                                                                                  |
| `openCode.stallSeconds`                                        | `300`                      | Час мовчання, після якого запуск вважається завислим.                                                                                            |
| `openCode.toolStallSeconds`                                    | `1800`                     | Те саме, поки виконується інструмент.                                                                                                            |
| `openCode.adapter`                                             | порожньо                   | Id адаптера. Порожньо: визначається за версією OpenCode.                                                                                         |

## Файли реєстрів

| Файл                              | Містить                                                                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `.opencode/config/providers.json` | Логічні провайдери (id в `opencode`, `family`, `login`, необов'язковий `enabledEnv`) і список `blocked`.                           |
| `.opencode/config/models.json`    | Псевдоніми: `provider`, `model`, `tier`, `variants`, `defaultVariant`. Єдине місце, де міняють модель.                             |
| `.opencode/config/agents.json`    | Ролі: `name`, `description`, `mode`, `active`, `preset`, `effort`, `duties`, `tools`.                                              |
| `.opencode/profiles/<id>.json`    | `allowedProviders`, `failover` (`switch` або `pause`), `fallback`, `independentReview`, `roles` (роль -> псевдонім), `escalation`. |
| `.opencode/agents/<id>.md`        | Інструкції й дозволи ролі. Моделей вони не називають.                                                                              |

Після зміни виконайте `ai-agent validate`, потім `ai-agent models --check`, щоб порівняти псевдоніми з `opencode models`. Докладніше про псевдоніми й профілі: [models-and-profiles.md](models-and-profiles.md).

## Додати провайдера

1. Додайте запис у `.opencode/config/providers.json`. Ключ це логічна назва; `opencode` це id провайдера в OpenCode. Додайте `enabledEnv`, якщо потрібен перемикач `AI_<ІМ'Я>_ENABLED` (лише літери й цифри).
2. Виконайте логін: `opencode providers login <id>`.
3. Додайте для нього псевдоніми в `.opencode/config/models.json` із цим ключем провайдера.
4. Додайте ключ у `allowedProviders` профілю й призначте ролям нові псевдоніми.
5. Виконайте `ai-agent validate`, `ai-agent models --check` і `ai-agent apply`.

Провайдера зі списку `blocked` менеджер ніколи не вмикає. Вилучайте його зі списку лише явним рішенням.

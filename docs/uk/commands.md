# Команди ai-agent

> Призначення: довідка з усіх команд, прапорців, кодів виходу й змінних середовища.

Огляд: [README.md](README.md). Налаштування й профілі: [models-and-profiles.md](models-and-profiles.md).

Запуск: `node scripts/ai/ai-agent.mjs <команда>` або `npm run ai-agent -- <команда>`.

> Приклади виводу нижче відтворено з коду форматування (`scripts/ai/lib/cli/*`), а не скопійовано із запуску. Імена ролей, моделей і значення беруться з поточних реєстрів; відступи й рядки, позначені `...`, скорочено.

## Загальні прапорці

| Прапорець          | Дія                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------ |
| `--root <каталог>` | працювати з іншим коренем (корінь за замовчуванням: батьківський каталог `scripts/`) |
| `--json`           | надрукувати структуру даних результату замість текстових рядків                      |
| `--help`, `-h`     | синтаксис команди (код 0); без команди друкує список команд                          |

Команда визначається як перший аргумент без `-`; `--root <каталог>` можна ставити будь-де. Невідома команда або опція, зайві аргументи: код 2.

## Коди виходу

| Код | Значення                                                                                                                                                                                                                                                                          |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | успіх; для `run`/`resume`: статус `done`                                                                                                                                                                                                                                          |
| 1   | збій: помилки валідації, `FAIL` у `doctor`, відсутні моделі в `models --check`, статус `failed`, необроблена помилка                                                                                                                                                              |
| 2   | помилка використання або відмова: невідома команда/профіль, недійсний реєстр, версія OpenCode поза діапазоном, `uninstall` без `--yes`, `--interactive` разом із `--supervised`/`--headless`, `--prompt-file` або `resume` поза supervised-режимом, supervised-запуск без промпта |
| 3   | `run`/`resume`: статус `paused` (немає придатного провайдера)                                                                                                                                                                                                                     |
| 4   | `run`/`resume`: статус `stopped` (зупинка користувачем)                                                                                                                                                                                                                           |

Інтерактивний `run` повертає код виходу самого OpenCode.

## Огляд стану

### status

```powershell
node scripts/ai/ai-agent.mjs status
```

Друкує налаштований і ефективний профіль, режим (`mode: lite` або `mode: supervised`), джерело змінених налаштувань, провайдерів (стан, cooldown, останній клас помилки, чи ввімкнено), модель, варіант і псевдонім кожної ролі (`(fallback)` для не основного), недоступні моделі, останнє перемикання, стан незалежного рев'ю і запис сесії. Код 1, якщо реєстр не вдалося розв'язати.

```text
configured profile: hybrid
effective profile: gpt-only
mode: lite
state: degraded (claude open)
settings source: defaults
providers:
  gpt (openai): closed, enabled
  claude (anthropic): open, cooldown 1h00m, last auth, enabled
roles:
  orchestrator  openai/gpt-6.3-astra  high  gpt-strong
  ...
unavailable models: none
last switch: 2026-12-18T12:00:00.000Z hybrid -> gpt-only (claude: open (auth))
independent review: degraded; uncovered: developer, frontend, backend, devops, qa
session: none
```

Рядок `session:` має стан із `session.json`; запис зі статусом `running`, чий процес уже не живий, показується як `interrupted`.

### profiles

```powershell
node scripts/ai/ai-agent.mjs profiles
```

Один блок на профіль; `*` позначає налаштований.

```text
* hybrid: providers gpt, claude; failover switch; cross-provider yes; downgrade yes; independent review yes
    GPT and Claude by role. ...
```

### agents

```powershell
node scripts/ai/ai-agent.mjs agents
```

Таблиця активних ролей (id, режим, пресет, зусилля, інструменти з реєстру), опис кожної та неактивні ролі з `covered by`.

### models

```powershell
node scripts/ai/ai-agent.mjs models
node scripts/ai/ai-agent.mjs models --check
```

Таблиця псевдонімів: псевдонім, повний id моделі, рівень, типовий варіант, варіанти. З `--check` виконує `opencode models` і додає колонку `listed`/`MISSING`; код 1, якщо є відсутні моделі або перевірка не вдалася.

```text
gpt-strong       openai/gpt-6.3-astra         strong    high    low/medium/high/xhigh/max
...
all registry models are listed by opencode
```

### providers

```powershell
node scripts/ai/ai-agent.mjs providers
node scripts/ai/ai-agent.mjs providers --check
```

Логічних провайдерів зі станом, cooldown і прапорцем налаштувань, список `blocked`. З `--check` виконує `opencode providers list` і показує, які провайдери підключено (`logged in` або `not logged in (<команда логіну>)`). Код 1, якщо перевірка логінів не вдалася.

### validate

```powershell
node scripts/ai/ai-agent.mjs validate
```

Перевіряє реєстри, файли ролей, профілі й налаштування: недійсний режим (`mode "<значення>" is invalid; use one of: lite, supervised`) це помилка, не-loopback `openCode.serverHostname` це попередження. Код 0 без помилок, 1 з помилками.

```text
validate: ok (14 active roles, 5 profiles, 6 aliases, 0 errors, 0 warnings)
```

Перелік перевірок: файл профілю читається; псевдонім має відомого провайдера, рівень, модель і `defaultVariant` зі `variants`; провайдер не одночасно дозволений і заблокований; для кожної активної ролі є файл `.opencode/agents/<id>.md` без `model`, `variant`, `small_model`, без літералів `провайдер/модель` і з `description`; профіль: `id` збігається з назвою файла, `failover` це `switch` або `pause`, `allowedProviders` непорожній і відомий, `pause` лише з одним провайдером і без `crossProvider`, кожна активна роль має псевдонім (також у `escalation`) дозволеного провайдера. Числові налаштування також перевіряються: `maxRetries` ціле 0-10, `providerCooldownSeconds` і `authCooldownSeconds` від 0 до 7 діб, `openCode.stallSeconds` і `toolStallSeconds` від 1 до 86400, `openCode.startupSeconds` від 1 до 3600 (`unit`, `apply.test.mjs`).

### doctor

```powershell
node scripts/ai/ai-agent.mjs doctor
```

Перевіряє Node.js (20+), `standardVersion`, реєстр і налаштований профіль, запуск OpenCode (режим `native`, `wsl`, `node`, `shell`), версію OpenCode відносно діапазону, підключених провайдерів, наявність моделей реєстру в `opencode models`, файли в `.opencode/plugins`, маркер overlay і кореневого `opencode.jsonc`, ігнорування в Git (`.opencode/runtime/state.json`, `.opencode/local.json`, `.opencode/opencode.jsonc`). Код 1, якщо є хоч один `FAIL`; `WARN` код не змінює.

```text
OK   node: 22.x.x
OK   standard version: 1.0.0
OK   registry: valid (14 active roles, 5 profiles)
OK   configured profile: hybrid
...
doctor: 10 ok, 2 warn, 0 fail
```

## Зміна конфігурації

Усі команди цього розділу перед записом перевіряють версію OpenCode. Основна версія поза діапазоном блокує запис (код 2); новіша мінорна дає попередження. Результат версії кешується в `.opencode/runtime/opencode-version.json` на 24 години.

### use

```powershell
node scripts/ai/ai-agent.mjs use quality
node scripts/ai/ai-agent.mjs use
```

З назвою: перевіряє профіль і реєстр, записує `profile` у `.opencode/local.json`, перегенеровує overlay. Нічого відстежуваного Git не змінює. Без назви показує поточні налаштований і ефективний профілі. Код 2 для невідомого профілю або недійсного реєстру. Якщо задано `AI_PROFILE`, команда попереджає, що змінна перекриває локальне налаштування.

```text
configured profile: hybrid
effective profile: hybrid
overlay: written (.opencode/opencode.jsonc)
root: written (opencode.jsonc)
```

`overlay:` і `root:` приймають значення `written`, `unchanged` або `foreign-skipped` (файл без маркера не перезаписано).

### provider

```powershell
node scripts/ai/ai-agent.mjs provider disable claude
node scripts/ai/ai-agent.mjs provider enable gpt
```

Вмикає або вимикає провайдера реєстру на цьому комп'ютері (список `disabledProviders` у `local.json`) і перегенеровує overlay. Приймає ключ провайдера з `.opencode/config/providers.json` (`gpt`, `claude` або доданий вами) або його id в OpenCode (`openai`, `anthropic`). Вимкнений провайдер поводиться як відкритий. `enable` ще й скидає записаний стан здоров'я цього провайдера (потрібно, коли `AI_AUTO_RECOVERY=false` тримає його відкритим). Код 2 для невідомої дії чи провайдера. Ядро не прив'язане до GPT чи Claude: новий провайдер додається записом у `providers.json` (поле `enabledEnv` необов'язкове) і псевдонімами в `models.json`.

### assign

```powershell
node scripts/ai/ai-agent.mjs assign developer gpt-strong
node scripts/ai/ai-agent.mjs assign --clear developer
node scripts/ai/ai-agent.mjs assign --clear
```

Вручну призначає ролі псевдонім моделі з `models.json` (запис `roleOverrides` у `local.json`), перегенеровує overlay. Псевдонім мусить належати провайдеру, дозволеному активним профілем; роль мусить бути активною. Призначення діє як вибір профілю: якщо провайдер недоступний, роль іде далі за ланцюжком fallback. Автоматичне призначення це профіль (`ai-agent use`). Те саме через ENV: `AI_ROLE_OVERRIDES=developer=gpt-strong,qa=claude-standard`. `status` позначає роль із ручним призначенням як `[override]`, підвищену через `--escalate` як `[escalation]`. Код 2 для невідомої ролі, псевдоніма чи забороненого провайдера.

### apply

```powershell
node scripts/ai/ai-agent.mjs apply
node scripts/ai/ai-agent.mjs apply --force
```

Перегенеровує overlay і кореневий `opencode.jsonc` (єдина команда разом з `install`, що пише кореневий файл). Код 1 і нічого не записано, якщо реєстр недійсний, числове налаштування недійсне або `.opencode/opencode.jsonc` існує без маркера в першому рядку («cannot be enforced»); `--force` записує попри помилки (чужий overlay усе одно не перезаписується) та обходить блокування версії.

### install, uninstall

```powershell
node scripts/ai/ai-agent.mjs install
node scripts/ai/ai-agent.mjs install --force
node scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.1.0 --dry-run
node scripts/ai/ai-agent.mjs install --rollback [--backup <мітка>]
node scripts/ai/ai-agent.mjs uninstall --yes
```

`install --from <клон> [--version <x.y.z>] [--dry-run] [--force] [--with-tests] [--no-setup]` копіює рушій із локального клону в проєкт `--root` (файли рушія керовані: змінені проєктом не перезаписуються, конфлікт дає код 1, `--force` перезаписує після резервної копії; насіннєві файли `.opencode/config|profiles|agents` копіюються лише за відсутності; `--with-tests` додає `tests/ai/**`; `--version` відмовляє, якщо версія клону інша). Записує `.opencode/ai-agent-manager.lock.json`, перед змінами створює резервну копію в `.opencode/runtime/backups/<UTC-мітка>/` (5 найновіших). Друга копія плагіна дає код 2. `install --rollback [--backup <мітка>]` відновлює копію. Докладно: [installation.md](installation.md).

Описано в [installation.md](installation.md). `install`: код 0, 1 (недійсний реєстр) або 2 (заблоковано версією). `uninstall` без `--yes`: код 2. З `--yes` `uninstall` видаляє лише відомі файли стану (`state.json`, `session.json`, `log.jsonl`, `log.jsonl.1`, `opencode-version.json`, `state.lock`, `state.lock.session`) і каталог `runtime/`, лише якщо він порожній. Керований блок `.gitignore` лишається, поки існує `.opencode/local.json` або чужі файли в `runtime/` (за кодом `install.mjs`; `not run`: окремого тесту на це немає, `lifecycle.test.mjs` перевіряє загальне видалення згенерованих файлів).

Команди `use` і `provider` перегенеровують лише overlay (`writeRoot: false`), кореневий файл не чіпають. За читанням коду (`not run`): якщо при цьому overlay чужий або числове налаштування недійсне, вони не обробляють відмову `applyConfiguration` і завершуються помилкою (код 1), а локальне налаштування (`profile` чи `*Enabled`) вже записано в `local.json`.

### version

```powershell
node scripts/ai/ai-agent.mjs version
```

Друкує встановлену версію, джерело з lock-файла (коміт, ref, remote) і кількість локально змінених керованих файлів.

## Агенти, файли й статистика

### slots

```powershell
node scripts/ai/ai-agent.mjs slots
node scripts/ai/ai-agent.mjs slots clear --yes
```

Показує активних агентів (`N of LIMIT`), чергу очікування та блокування файлів. Ліміт `AI_MAX_AGENTS` (типово 5, 1-10) включає координатора. Плагін OpenCode діє так:

- координатор (сесія без батька) реєструється, коли стає зайнятим, і звільняє слот, коли простоює; він завжди проходить, навіть понад ліміт, бо його запустив користувач;
- кожен виклик інструмента `task` перед запуском субагента бере слот; понад ліміт виклик чекає в черзі (FIFO) до `AI_AGENT_QUEUE_SECONDS` (типово 300), потім модель отримує текст помилки; слот звільняється, коли `task` завершився (успішно чи помилкою) або сесія-батько простоює;
- агент, який редагує файл (`edit`, `write`, `apply_patch`), отримує на нього блокування; інший агент, що редагує той самий файл, чекає, потім отримує помилку з назвою агента-власника. Блокування знімаються, коли сесія простоює, спливає `AI_LEASE_SECONDS` (типово 900) або власника визнано мертвим. Коли батько делегує завдання (`task`), його блокування звільняються, щоб дитина могла їх узяти. Вимкнути: `AI_FILE_LEASES=0`. Шляхи поза коренем репозиторію й інструмент `bash` не блокуються.

Стан лежить у `.opencode/runtime/slots.json` і `leases.json`, спільний для процесів Windows і WSL (pid з іншої ОС не перевіряється, діє лише вік запису). `slots clear` без `--yes` повертає 2 і нічого не видаляє.

### stats

```powershell
$env:AI_STATS = "1"
node scripts/ai/ai-agent.mjs stats
node scripts/ai/ai-agent.mjs stats --by agent --since 7d
node scripts/ai/ai-agent.mjs stats prune
node scripts/ai/ai-agent.mjs stats clear --yes
```

Мінімальна статистика з фактичних метаданих OpenCode: провайдер, модель, агент, проєкт (назва каталогу), сесія, токени (вхідні, вихідні, кешовані, reasoning, лише якщо OpenCode їх повернув), тривалість, повтори, помилки (клас і статус) та перемикання моделей. Не записується вартість, ціни, підписки, промпти, відповіді й заголовки. Відсутнє поле лишається відсутнім: у таблиці `-`, а не вигадане 0.

- Збір вмикає лише змінна `AI_STATS=1`; `local.json` і `defaults.json` її не замінюють. Без неї нові записи й файл не створюються; команда `stats` лише читає.
- Файл `.opencode/runtime/stats.jsonl` (ігнорується Git). Зберігання обмежено: `AI_STATS_RETENTION_DAYS` (типово 30) і `AI_STATS_MAX_MB` (типово 5; при перевищенні лишаються найновіші записи до 80% ліміту).
- `--by provider|model|agent|project|session|day|kind` (типово `model`), `--since 24h|7d|YYYY-MM-DD`. `stats prune` застосовує обмеження зараз, `stats clear --yes` видаляє файл. Код 2 для недійсних `--by` чи `--since` та для `clear` без `--yes`.
- Записи пише плагін OpenCode (повідомлення асистента з `time.completed`, одне на `id`; повтор із `session.status`; помилка з повідомлення) і supervisor (перемикання моделі). Збір працює в обох режимах.

## Запуск і відновлення

### run

```powershell
node scripts/ai/ai-agent.mjs run
node scripts/ai/ai-agent.mjs run --role architect
node scripts/ai/ai-agent.mjs run --escalate architect,security
node scripts/ai/ai-agent.mjs run --supervised --prompt-file task.md
node scripts/ai/ai-agent.mjs run --supervised -- "Прочитай README і перелічи скрипти"
node scripts/ai/ai-agent.mjs run --interactive
```

Режим береться з `AI_AGENT_MODE` (`lite` типово); прапорці перекривають його для одного виклику.

| Опція                         | Дія                                                                                                                                                            |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--role <id>`                 | активна роль (типово `orchestrator`)                                                                                                                           |
| `--escalate <role[,role]>`    | підвищені псевдоніми з `escalation` профілю для вказаних ролей (діє в обох режимах)                                                                            |
| `--session <id>`              | продовжити наявну сесію OpenCode (`-s <id>` у `lite`, id сесії в `supervised`)                                                                                 |
| `--supervised`                | примусово supervised-запуск (потрібен промпт)                                                                                                                  |
| `--headless`                  | синонім `--supervised`                                                                                                                                         |
| `--interactive`               | примусово `lite`, навіть якщо `AI_AGENT_MODE=supervised`; разом із `--supervised`/`--headless` це помилка використання (код 2)                                 |
| `--prompt-file <файл>`        | промпт із файла; потребує supervised (інакше код 2); не разом зі словами після `--`                                                                            |
| `--stall-seconds N`           | скільки секунд без подій вважати моделлю, що зависла (типово `openCode.stallSeconds`, 300; поки виконується інструмент, діє `openCode.toolStallSeconds`, 1800) |
| `--task <id>`, `--cycle <id>` | ідентифікатори задачі та циклу для запису сесії (діють у supervised)                                                                                           |
| `-- <слова>`                  | промпт (supervised) або аргументи для OpenCode (`lite`)                                                                                                        |

Режим `lite`: застосовує конфігурацію й запускає TUI `opencode --agent <роль>` із успадкованим терміналом; жодного сервера й додаткового процесу немає. Плагін лише записує збої (див. [failover-and-recovery.md](failover-and-recovery.md)). Якщо немає придатного провайдера, друкує повідомлення і повертає 3.

Режим `supervised`: захоплює `session.json` (друге одночасне `run` або `resume` відмовляє: «another run is active», код 1), запускає `opencode serve`, надсилає промпт, слухає події, при збої повторює або перемикає модель у тій самій сесії. Новий запуск починає чистий запис сесії (`cycle`, `sessionId`, мітки кроків, `promptFile` скидаються; зберігається `gitHead`). Запуск завершується статусом `failed` (код 1) без зміни здоров'я провайдера для `tool-stalled`, `permission-stuck`, `server-lost` і збою субагента з невідомою моделлю. Без промпта: код 2. Друкує рядки прогресу `[ai-agent] ...` і підсумок:

```text
[ai-agent] orchestrator -> openai/gpt-6.3-astra (high), profile hybrid/hybrid
[ai-agent] starting OpenCode server
...
result: done
session: ses_...
effective profile: hybrid
switches: 0
done
```

Коди: `done` 0, `failed` 1, `paused` 3, `stopped` 4.

Значення `--task` передається в supervisor як `taskId` (`cli/run.mjs`).

### resume

```powershell
$env:AI_AGENT_MODE = "supervised"
node scripts/ai/ai-agent.mjs resume
node scripts/ai/ai-agent.mjs resume --supervised
```

Працює лише в supervised-режимі (`AI_AGENT_MODE=supervised` або `--supervised`); у `lite` завершується кодом 2 з повідомленням `resume needs supervised mode (AI_AGENT_MODE=supervised or --supervised)`. Продовжує перервану або призупинену сесію з `.opencode/runtime/session.json`. Відмовляє (код 1), якщо запису немає або інший запуск ще активний (статус `starting`, `running` або `switching`, процес живий на тій самій ОС); для статусу `done` повідомляє, що виконано. Новий `run` при цьому починає чистий запис, а `resume` продовжує наявний. Опція `--stall-seconds N` як у `run`. Деталі: [failover-and-recovery.md](failover-and-recovery.md).

### mark, marked

```powershell
node scripts/ai/ai-agent.mjs mark commit:abc123 --note "перший коміт"
node scripts/ai/ai-agent.mjs marked commit:abc123
```

`mark` записує виконаний побічний ефект (коміт, міграція, зовнішній запит) у `session.json`, щоб `resume` не повторював його; `--note` обрізається й редагується. `marked` повертає код 0, якщо крок записано, і 1, якщо ні.

## Змінні середовища

`AI_*` це параметри самого менеджера, а не налаштування OpenCode. OpenCode їх не читає. Виняток: `AI_AGENT_SUPERVISED=1` менеджер сам виставляє для `opencode serve`, щоб плагін не дублював запис збоїв. Плагін працює всередині процесу OpenCode, тому лаунчер передає йому всі змінні `AI_*` (у WSL через `WSLENV`); змінну, задану вже після старту OpenCode, плагін не побачить. Пріоритет налаштувань: ENV, потім `.opencode/local.json`, потім `defaults.json`. ENV лишається основним джерелом; майбутня вебпанель зможе писати окремі користувацькі перевизначення нижче за ENV.

| Змінна                                      | Ключ налаштування         | Тип                  | Типове      | Дія                                                                                                                                                                           |
| ------------------------------------------- | ------------------------- | -------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_PROFILE`                                | `profile`                 | рядок                | `hybrid`    | налаштований профіль                                                                                                                                                          |
| `AI_AGENT_MODE`                             | `mode`                    | рядок                | `lite`      | режим: `lite` (інтерактивний OpenCode, плагін записує збої) або `supervised` (supervisor з автоматичним fallback і `resume`); недійсне значення відхиляє `validate`           |
| `AI_AUTO_FALLBACK`                          | `autoFallback`            | bool                 | `true`      | `false`: збої не змінюють призначення, supervisor не перемикає (статус `failed`)                                                                                              |
| `AI_AUTO_RECOVERY`                          | `autoRecovery`            | bool                 | `true`      | `false`: відкритий провайдер лишається недоступним і після cooldown, доки його не повернуто `ai-agent provider enable <gpt\|claude>` (команда ще й скидає його стан здоров'я) |
| `AI_OPENAI_ENABLED`, `AI_ANTHROPIC_ENABLED` | `disabledProviders`       | bool                 | `true`      | `false` додає провайдера `gpt`/`claude` до вимкнених, `true` прибирає. Імена змінних задає `enabledEnv` у `providers.json`; для нового провайдера задайте своє                |
| `AI_DISABLED_PROVIDERS`                     | `disabledProviders`       | список               | порожньо    | вимкнені провайдери через кому (ключі реєстру)                                                                                                                                |
| `AI_ROLE_OVERRIDES`                         | `roleOverrides`           | `роль=псевдонім,...` | порожньо    | ручне призначення моделей ролям ([assign](#assign))                                                                                                                           |
| `AI_MAX_AGENTS`                             | `maxAgents`               | ціле 1-10            | `5`         | одночасно активних агентів разом із координатором                                                                                                                             |
| `AI_AGENT_QUEUE_SECONDS`                    | `agentQueueSeconds`       | ціле                 | `300`       | скільки субагент чекає слот, перш ніж отримати помилку                                                                                                                        |
| `AI_FILE_LEASES`                            | `fileLeases`              | bool                 | `true`      | захист від одночасного редагування файла кількома агентами                                                                                                                    |
| `AI_LEASE_SECONDS`                          | `leaseSeconds`            | ціле                 | `900`       | строк блокування файла без оновлення                                                                                                                                          |
| `AI_STATS`                                  | `stats.enabled`           | bool                 | `false`     | збір статистики                                                                                                                                                               |
| `AI_STATS_RETENTION_DAYS`                   | `stats.retentionDays`     | ціле                 | `30`        | скільки днів зберігати записи                                                                                                                                                 |
| `AI_STATS_MAX_MB`                           | `stats.maxMegabytes`      | число                | `5`         | максимальний розмір файла статистики                                                                                                                                          |
| `AI_MAX_RETRIES`                            | `maxRetries`              | ціле                 | `2`         | повторів на тому самому провайдері та перемикань на задачу                                                                                                                    |
| `AI_PROVIDER_COOLDOWN_SECONDS`              | `providerCooldownSeconds` | ціле                 | `300`       | тривалість cooldown відкритого провайдера                                                                                                                                     |
| `AI_OPENCODE_BIN`                           | `openCode.bin`            | рядок                | порожньо    | шлях до OpenCode: виконуваний файл, `.mjs`/`.cjs`/`.js` (запуск через `node`) або `wsl`                                                                                       |
| `AI_OPENCODE_WSL_DISTRO`                    | `openCode.wslDistro`      | рядок                | порожньо    | дистрибутив WSL (Windows)                                                                                                                                                     |
| `AI_OPENCODE_SERVER_HOST`                   | `openCode.serverHostname` | рядок                | `127.0.0.1` | адреса, на якій supervisor запускає `opencode serve`; має бути loopback (`127.*`, `localhost`, `::1`)                                                                         |
| `AI_OPENCODE_ALLOW_REMOTE_BIND`             | -                         | `1`                  | не задано   | `1` дозволяє не-loopback адресу сервера; лише для тесту, ніколи для спільних налаштувань. Читається з середовища (не з `local.json`)                                          |

Правила розбору: bool це `1`, `true`, `yes`, `on` (регістр не важливий) як істина, усе інше як хиба; порожнє значення ігнорується; ціле розбирається через `parseInt` без додаткової перевірки.

Інші налаштування `defaults.json`, які змінюють у `.opencode/local.json`: `authCooldownSeconds` (3600), `failuresToOpen` (пороги за класом), `openCode.providerTimeoutMs`, `openCode.chunkTimeoutMs` (0 = не задавати), `openCode.startupSeconds` (240), `openCode.stallSeconds` (300, без подій від моделі), `openCode.toolStallSeconds` (1800, дозволений простій, поки виконується інструмент), `openCode.adapter` (порожньо = вибір за версією; значення це `id` адаптера, наприклад `opencode-v1`), `openCode.serverHostname`, `openCode.testedMajor`, `openCode.testedMinorMax`.

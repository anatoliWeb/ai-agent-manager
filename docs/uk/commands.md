# Команди ai-agent

English: [../commands.md](../commands.md)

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

Мова виводу: `AI_LANG` (`en`, `uk`, `auto`), потім ключ `language`, потім `LC_ALL`, `LC_MESSAGES`, `LANG` (значення на `uk` вибирає українську), інакше англійська ([configuration.md](configuration.md#мова)). Не перекладаються вивід `--json`, імена полів, змінні `AI_*`, імена команд і файлів та журнал у `.opencode/runtime`.

## Коди виходу

| Код | Значення                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | успіх; для `run`/`resume`: статус `done`                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 1   | збій: помилки валідації, `FAIL` у `doctor`, відсутні моделі в `models --check`, статус `failed`, необроблена помилка                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2   | помилка використання або відмова: невідома команда/профіль, недійсний реєстр, версія OpenCode поза діапазоном, `uninstall`, `uninstall --managed`, `stats clear`, `slots clear`, `config reset` без `--yes`, відхилена команда `task`, `analytics` чи `advisor` (вимкнений ключ, недійсний аргумент), невідомий ключ `config`, `web start` або `web open` без `web.enabled`, `--interactive` разом із `--supervised`/`--headless`, `--prompt-file` або `resume` поза supervised-режимом, supervised-запуск без промпта |
| 3   | `run`/`resume`: статус `paused` (немає придатного провайдера)                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 4   | `run`/`resume`: статус `stopped` (зупинка користувачем)                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Інтерактивний `run` повертає код виходу самого OpenCode.

## Огляд стану

### status

```powershell
node scripts/ai/ai-agent.mjs status
```

Друкує налаштований і ефективний профіль, режим (`mode: lite` або `mode: supervised`), джерело змінених налаштувань, провайдерів (стан, cooldown, останній клас помилки, чи ввімкнено), модель, варіант і псевдонім кожної ролі (`(fallback)` для не основного), недоступні моделі, останнє перемикання, стан незалежного рев'ю і запис сесії. Код 1, якщо реєстр не вдалося розв'язати.

Вивід локалізовано: нижче він показаний українською (`AI_LANG=uk`). Слова стану провайдера (`closed`, `open`), класи помилок (`auth`), стан рев'ю (`degraded`), імена ролей і псевдонімів не перекладаються.

```text
налаштований профіль: hybrid
ефективний профіль: gpt-only
режим: lite
стан: деградовано (claude open)
джерело налаштувань: типові
провайдери:
  gpt (openai): closed, ввімкнено
  claude (anthropic): open, cooldown ще 1h00m, остання помилка auth, ввімкнено
ролі:
  orchestrator  openai/gpt-6.1-terra  medium  gpt-standard
  ...
недоступні моделі: немає
останнє перемикання: 2026-12-18T12:00:00.000Z hybrid -> gpt-only (claude: open (auth))
незалежне рев'ю: degraded; не покрито: developer, frontend, backend, devops, qa
сесія: немає
```

Рядок `сесія:` має стан із `session.json`; запис зі статусом `running`, чий процес уже не живий, показується як `interrupted`. Англійський вигляд цього виводу: [../commands.md](../commands.md#status).

### profiles

```powershell
node scripts/ai/ai-agent.mjs profiles
```

Один блок на профіль; `*` позначає налаштований.

```text
* hybrid: провайдери gpt, claude; failover switch; cross-provider так; downgrade так; незалежне рев'ю так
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

Таблиця псевдонімів: псевдонім, повний id моделі, рівень, типовий варіант, варіанти. З `--check` виконує `opencode models` і додає колонку `є у списку`/`ВІДСУТНІЙ` (англійською `listed`/`MISSING`); код 1, якщо є відсутні моделі або перевірка не вдалася.

```text
gpt-strong       openai/gpt-6.3-astra         strong    high    low/medium/high/xhigh/max    є у списку
...
усі моделі реєстру є у списку opencode
```

### providers

```powershell
node scripts/ai/ai-agent.mjs providers
node scripts/ai/ai-agent.mjs providers --check
```

Логічних провайдерів зі станом, cooldown і прапорцем налаштувань, список `blocked`. З `--check` виконує `opencode providers list` і показує, які провайдери підключено (`підключено` або `не підключено (<команда логіну>)`; англійською `logged in` і `not logged in (<login command>)`). Код 1, якщо перевірка логінів не вдалася.

```text
gpt (openai): closed, ввімкнено налаштуваннями, підключено
claude (anthropic): closed, ввімкнено налаштуваннями, не підключено (opencode providers login anthropic)
заблоковано: openrouter, opencode, opencode-go, ollama
підключено: openai (api)
```

Приклад показує форму рядків; список заблокованих береться з `providers.json`, а підключені провайдери з `opencode providers list`.

### validate

```powershell
node scripts/ai/ai-agent.mjs validate
```

Перевіряє реєстри, файли ролей, профілі й налаштування: недійсний режим (`mode "<значення>" is invalid; use one of: lite, supervised`) це помилка, не-loopback `openCode.serverHostname` це попередження. Код 0 без помилок, 1 з помилками.

```text
validate: успішно (активних ролей: 14, профілів: 5, псевдонімів: 6, помилок: 0, попереджень: 0)
```

Перелік перевірок: файл профілю читається; псевдонім має відомого провайдера, рівень, модель і `defaultVariant` зі `variants`; провайдер не одночасно дозволений і заблокований; для кожної активної ролі є файл `.opencode/agents/<id>.md` без `model`, `variant`, `small_model`, без літералів `провайдер/модель` і з `description`; профіль: `id` збігається з назвою файла, `failover` це `switch` або `pause`, `allowedProviders` непорожній і відомий, `pause` лише з одним провайдером і без `crossProvider`, кожна активна роль має псевдонім (також у `escalation`) дозволеного провайдера. Числові налаштування також перевіряються: `maxRetries` ціле 0-10, `providerCooldownSeconds` і `authCooldownSeconds` від 0 до 7 діб, `openCode.stallSeconds` і `toolStallSeconds` від 1 до 86400, `openCode.startupSeconds` від 1 до 3600 (`unit`, `apply.test.mjs`).

### doctor

```powershell
node scripts/ai/ai-agent.mjs doctor
```

Перевіряє Node.js (20+), `standardVersion`, реєстр і налаштований профіль, запуск OpenCode (режим `native`, `wsl`, `node`, `shell`), версію OpenCode відносно діапазону, підключених провайдерів, наявність моделей реєстру в `opencode models`, файли в `.opencode/plugins`, маркер overlay і кореневого `opencode.jsonc`, ігнорування в Git (`.opencode/runtime/state.json`, `.opencode/local.json`, `.opencode/opencode.jsonc`). Код 1, якщо є хоч один `FAIL`; `WARN` код не змінює.

```text
OK   версія Node.js: 22.x.x
OK   версія стандарту: 1.1.0
OK   реєстр: дійсний (активних ролей: 14, профілів: 5)
OK   налаштований профіль: hybrid
...
doctor: ok — 10, попереджень — 2, помилок — 0
```

Рівні `OK`, `WARN` і `FAIL` не перекладаються. Doctor також перевіряє lock-файл встановлення, версію менеджера, режим git, субмодуль (якщо він записаний у lock-файлі) і керовані файли.

### preflight

```powershell
node scripts/ai/ai-agent.mjs preflight
```

Перевіряє робочу теку середовища OpenCode, наявність Git, Node.js, Bash і менеджера пакетів, якого потребує lock-файл проєкту. Також зчитує ефективні дозволи координатора й ролей реалізації через `opencode debug agent`. `run` і `resume` у режимі supervised виконують цю перевірку автоматично до надсилання будь-якого промпту моделі. Інструмент зараховується, лише якщо запускається (`--version` успішний), а Node.js має бути 20 або новішим. Відсутній чи незапускний обов'язковий інструмент, або команда, що лишилася в `ask`/`deny`, зупиняє запуск. Необов'язкові інструменти (`pwsh`, `powershell` і менеджер пакетів, якого не вибирає lock-файл проєкту) дають лише попередження. Назви інструментів, безпечні й заборонені команди, відповідність lock-файлів менеджерам пакетів і мінімальна версія Node.js — це дані в `.opencode/config/preflight.json`. Під час `run` і `resume` рядки preflight йдуть у stderr, тому вивід `--json` лишається коректним. Команда не робить запиту до моделі чи провайдера.

## Зміна конфігурації

Усі команди цього розділу перед записом перевіряють версію OpenCode. Основна версія поза діапазоном блокує запис (код 2); новіша мінорна дає попередження. Результат версії кешується в `.opencode/runtime/opencode-version.json` на 24 години.

### use

```powershell
node scripts/ai/ai-agent.mjs use quality
node scripts/ai/ai-agent.mjs use
```

З назвою: перевіряє профіль і реєстр, записує `profile` у `.opencode/local.json`, перегенеровує overlay. Нічого відстежуваного Git не змінює. Без назви показує поточні налаштований і ефективний профілі. Код 2 для невідомого профілю або недійсного реєстру. Якщо задано `AI_PROFILE`, команда попереджає, що змінна перекриває локальне налаштування.

```text
налаштований профіль: hybrid
ефективний профіль: hybrid
локальний overlay: записано (.opencode/opencode.jsonc)
кореневий файл: записано (opencode.jsonc)
```

Рядки `локальний overlay:` і `кореневий файл:` (англійською `overlay:` і `root:`) приймають значення `записано`, `без змін` або `чужий файл пропущено` (англійською `written`, `unchanged`, `foreign-skipped`; файл без маркера не перезаписано). Після `use`, `provider` і `assign` кореневий файл не запитується: рядок `кореневий файл:` не друкується, а `data.root` у `--json` має значення `not-requested`.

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
node scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0 --dry-run
node scripts/ai/ai-agent.mjs install --rollback [--backup <мітка>]
node scripts/ai/ai-agent.mjs uninstall --yes
node <каталог-рушія>/scripts/ai/ai-agent.mjs --root . uninstall --managed [--keep-runtime] [--export-stats <файл>] [--yes]
```

`install --from <клон> [--version <x.y.z>] [--dry-run] [--force] [--with-tests] [--no-setup] [--git-mode vendored|pinned]` копіює рушій із локального клону в проєкт `--root` (файли рушія керовані: змінені проєктом не перезаписуються, конфлікт дає код 1, `--force` перезаписує після резервної копії; насіннєві файли `.opencode/config|profiles|agents` копіюються лише за відсутності; `--with-tests` додає `tests/ai/**`; `--version` відмовляє, якщо версія клону інша). Записує `.opencode/ai-agent-manager.lock.json`, перед змінами створює резервну копію в `.opencode/runtime/backups/<UTC-мітка>/` (5 найновіших). Друга копія плагіна дає код 2. `install --rollback [--backup <мітка>]` відновлює копію. Докладно: [installation.md](installation.md).

Режим Git проєкту-господаря: у проєкті без lock-файла `install --from` вибирає `pinned` (рушій ігнорується Git, додаються `.opencode/ai-agent-bootstrap.mjs` і скрипт `ai:prepare` у `package.json`); проєкт із наявним lock-файлом зберігає свій `gitMode` (`vendored` для проєктів версії 0.1.0). `--git-mode vendored|pinned` обирає режим проєкту без lock-файла. Режиму pinned потрібне джерело, що є чистим Git-клоном із https- або ssh-адресою `origin`: без `--git-mode` інакше режим повертається до `vendored`, а з `--git-mode pinned` команда зупиняється з поясненням. Для наявного lock-файла інший `--git-mode` відхиляється з кодом 2 (використайте `ai-agent git untrack`). Коли `--from` це субмодуль, зареєстрований у `.gitmodules`, lock-файл записує його в полі `submodule`. Див. [git-integration.md](git-integration.md).

`uninstall --managed [--keep-runtime] [--export-stats <файл>] [--yes]` видаляє те, що встановив менеджер: керовані файли з lock-файла, що ще йому відповідають, lock-файл, bootstrap, згенеровану конфігурацію з маркером генерації, скрипти `ai-agent` і `ai:prepare` у `package.json`, якщо вони досі мають значення менеджера, керований блок `.gitignore`, керований блок `.gitattributes` і `.opencode/runtime`. Без `--yes` вона друкує план (рядки `remove:`, `keep (changed locally):`, `keep:`, `never touched:`; залежно від мови виводу `видалити:`, `залишити (змінено локально):`, `залишити:`, `не чіпаємо:`) і завершується кодом 2. `--keep-runtime` зберігає `.opencode/runtime`; `--export-stats <файл>` спершу записує статистику як JSON у новий файл поза `.opencode/runtime` (наявний файл або шлях усередині каталогу стану відхиляються). `--keep-runtime` і `--export-stats` потребують `--managed` (інакше код 2). Керовані файли, змінені локально, власні ролі, конфігурація й профілі, `.opencode/local.json`, `AGENTS.md`, OpenSpec, чужий `opencode.jsonc` і субмодуль залишаються; команда друкує git-команди для видалення субмодуля й нічого не комітить. Якщо немає ні lock-файла, ні керованого блоку `.gitignore`, вона зупиняється з повідомленням «нічого видаляти». Запускайте її рушієм із каталогу менеджера (`<каталог-рушія>`), який команда не видаляє. Докладно: [git-integration.md](git-integration.md#видалення).

Описано в [installation.md](installation.md). `install`: код 0, 1 (недійсний реєстр) або 2 (заблоковано версією). `uninstall` без `--yes`: код 2. З `--yes` `uninstall` видаляє лише відомі файли стану (`state.json`, `session.json`, `log.jsonl`, `log.jsonl.1`, `opencode-version.json`, `state.lock`, `state.lock.session`) і каталог `runtime/`, лише якщо він порожній. Керований блок `.gitignore` лишається, поки існує `.opencode/local.json` або чужі файли в `runtime/` (за кодом `install.mjs`; `not run`: окремого тесту на це немає, `lifecycle.test.mjs` перевіряє загальне видалення згенерованих файлів).

Команди `use` і `provider` перегенеровують лише overlay (`writeRoot: false`), кореневий файл не чіпають. За читанням коду (`not run`): якщо при цьому overlay чужий або числове налаштування недійсне, вони не обробляють відмову `applyConfiguration` і завершуються помилкою (код 1), а локальне налаштування (`profile` чи `*Enabled`) вже записано в `local.json`.

### version

```powershell
node scripts/ai/ai-agent.mjs version
```

Друкує встановлену версію, джерело з lock-файла (коміт, ref, remote) і кількість локально змінених керованих файлів.

## Налаштування, вебпанель і Git

### config

```powershell
node scripts/ai/ai-agent.mjs config list
node scripts/ai/ai-agent.mjs config get stats.enabled
node scripts/ai/ai-agent.mjs config set web.enabled true
node scripts/ai/ai-agent.mjs config reset web.enabled --yes
node scripts/ai/ai-agent.mjs config reset --all --yes
```

Командний рядок до шару «перевизначення користувача» (блок `overrides` у `.opencode/local.json`, ігнорується Git). Той самий шар пише вебпанель. Список ключів, діапазони й змінні `AI_*`: [configuration.md](configuration.md#шари-налаштувань).

- `list` друкує таблицю `key`, `value`, `source`; заблокований ключ має позначку `(locked)` (блокування описано в [configuration.md](configuration.md#блокування)). `web.host` показується, але не змінюється.
- `get <ключ>` друкує `ключ = значення (джерело)`.
- `set <ключ> <значення>` перевіряє тип і діапазон і записує перевизначення. Не можна ввімкнути (`true`) ключ, заблокований змінною середовища (`AI_STATS` або `AI_WEB_ENABLED` зі значенням хиби).
- `reset <ключ>` або `reset --all` вилучає перевизначення. Без `--yes` друкує, що було б вилучено, і завершується кодом 2. Вилучається лише блок `overrides`, решта `local.json` лишається.
- Невідомий ключ або дія: код 2 зі списком допустимих ключів.

### web

```powershell
node scripts/ai/ai-agent.mjs web start
node scripts/ai/ai-agent.mjs web status
node scripts/ai/ai-agent.mjs web open
node scripts/ai/ai-agent.mjs web stop
```

Локальна вебпанель ([web-panel.md](web-panel.md)). `start` і `open` потребують `web.enabled`; якщо ключ вимкнений, команда друкує, як його ввімкнути (`ai-agent config set web.enabled true` або `AI_WEB_ENABLED=1`), і завершується кодом 2. `start` повторно використовує вже запущену панель цього проєкту або запускає окремий процес у фоні й чекає до 15 с, поки панель відповість; `open` відкриває адресу в браузері; `--no-open` не відкриває браузер. `status` друкує стан, `stop` зупиняє панель запитом із токеном запуску (процеси за pid не вбиваються). Внутрішня команда `web serve` запускає сервер на передньому плані.

### git

```powershell
node scripts/ai/ai-agent.mjs git status
node scripts/ai/ai-agent.mjs git untrack
node scripts/ai/ai-agent.mjs git untrack --yes [--from <клон>]
```

`status` перелічує файли менеджера за класами зі станом Git (відстежується, ігнорується, відсутній). `untrack` без `--yes` лише друкує план; з `--yes` перевіряє lock-файл, bootstrap, відсутність змін у відновлюваних файлах і придатність джерела (`--from`, кеш або клон), зберігає копію в `.opencode/runtime/backups/`, виконує `git rm --cached` лише для відновлюваних і згенерованих файлів, переводить lock-файл у `pinned` і переписує блок `.gitignore`. Файли на диску лишаються, коміт команда не створює. Докладно: [git-integration.md](git-integration.md).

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
node scripts/ai/ai-agent.mjs stats
node scripts/ai/ai-agent.mjs stats --by agent --since 7d
node scripts/ai/ai-agent.mjs stats --since 2026-12-01 --until 2026-12-31 --provider <провайдер> --task <id>
node scripts/ai/ai-agent.mjs stats export --format csv --since 7d --by agent
node scripts/ai/ai-agent.mjs stats prune
node scripts/ai/ai-agent.mjs stats clear --yes
```

Мінімальна статистика з фактичних метаданих OpenCode: провайдер, модель, агент, проєкт (назва каталогу), сесія, токени (вхідні, вихідні, кешовані, reasoning, лише якщо OpenCode їх повернув), тривалість, повтори, помилки (клас і статус) та перемикання моделей. Не записується вартість, ціни, підписки, промпти, відповіді й заголовки. Відсутнє поле лишається відсутнім: у таблиці `-`, а не вигадане 0. Повний опис: [statistics.md](statistics.md).

- Збір типово ввімкнений. `AI_STATS=0` або перевизначення `stats.enabled=false` (`ai-agent config set stats.enabled false`) зупиняє нові записи; `stats` тоді друкує `statistics: disabled` (залежно від мови виводу «вимкнено») із причиною й усе одно показує збережені записи. Наявні записи лишаються до спливу терміну або `stats clear --yes`. Значення `stats.enabled` у `defaults.json` ігнорується.
- Файл `.opencode/runtime/stats.jsonl` (ігнорується Git). Зберігання обмежено: `AI_STATS_RETENTION_DAYS` (типово 30) і `AI_STATS_MAX_MB` (типово 5; при перевищенні лишаються найновіші записи до 80% ліміту).
- `--by provider|model|agent|project|session|day|kind|task` (типово `model`), `--since 24h|7d|YYYY-MM-DD`, `--until <ті самі форми>`. Фільтри: `--project`, `--agent`, `--model`, `--provider`, `--session`, `--task <значення>`. `stats prune` застосовує обмеження зараз (журнал результатів аналітики задач теж обрізається), `stats clear --yes` видаляє файл. Код 2 для недійсних `--by`, `--since`, `--until` (або `--until` раніше за `--since`), для невідомої дії та для `clear` без `--yes`.
- `stats export --format json|csv [--since ...] [--until ...] [--by ...] [фільтри]` пише дані у стандартний вивід (типовий формат `json`); ті самі дані віддає API вебпанелі. Токени, які витратив AI Advisor, рахуються окремо: `stats` друкує окремий рядок «advisor usage».
- Записи пише плагін OpenCode (повідомлення асистента з `time.completed`, одне на `id`; повтор із `session.status`; помилка з повідомлення) і supervisor (перемикання моделі). Збір працює в обох режимах. Запис із тим самим `id` не рахується двічі.

## Аналітика задач і AI Advisor

### task

```powershell
node scripts/ai/ai-agent.mjs task begin <id> [--type <t>] [--openspec <ref>]
node scripts/ai/ai-agent.mjs task end [<id>]
node scripts/ai/ai-agent.mjs task accept|reject|fail|abandon <id> [--note <text>]
node scripts/ai/ai-agent.mjs task test <id> --passed|--failed [--count N]
node scripts/ai/ai-agent.mjs task review <id> --approved|--changes [--fixes N]
node scripts/ai/ai-agent.mjs task list
node scripts/ai/ai-agent.mjs task show <id>
```

Записує явний результат задачі в `.opencode/runtime/outcomes.jsonl`. Завершення відповіді AI ніколи не є результатом: його записують лише ці команди. Без `<id>` команди результату, `test` і `review` використовують поточну задачу з `task begin`. Усі вони відмовляють із кодом 2 і нічого не пишуть, коли `stats.enabled` або `analytics.enabled` дорівнює false. Код 2 також для невідомої дії, недійсного або відсутнього id, результату, `test` чи `review` для задачі без записів, `test` без рівно одного з `--passed` і `--failed`, `review` без рівно одного з `--approved` і `--changes` та `--count` чи `--fixes`, що не є цілим числом. Результат також скидає поточну задачу, коли це вона. Докладно: [analytics.md](analytics.md).

### analytics

```powershell
node scripts/ai/ai-agent.mjs analytics [--by model|agent|provider|type|day] [--since <24h|7d|YYYY-MM-DD>] [--until <те саме>] [--agent|--model|--provider|--type <значення>]
node scripts/ai/ai-agent.mjs analytics recommend
node scripts/ai/ai-agent.mjs analytics simulate --agent <роль> --from <псевдонім> --to <псевдонім> [--tasks N]
```

Без дії друкує таблицю задач, результатів, частки успіху, токенів, часу, повторів, помилок провайдера, fallback, тестів і рев'ю за групами та рядок підсумку. Частка нижче мінімальної вибірки (5 вирішених задач) показується як «Недостатньо даних». `recommend` друкує детерміновані рекомендації та кандидатів, яких пропущено, з причиною; `simulate` друкує фактичні числа двох псевдонімів однієї ролі, а потім прогноз. Жодна з них не викликає AI. Якщо аналітику вимкнено, команда завершується кодом 2 і називає причину; недійсні `--by`, `--since`, `--until`, невідома дія, відсутні `--agent`, `--from` чи `--to`, невідома роль чи псевдонім і недійсний `--tasks` також дають код 2. Докладно: [analytics.md](analytics.md).

### advisor

```powershell
node scripts/ai/ai-agent.mjs advisor analyze|recommend [--model <provider/model>]
node scripts/ai/ai-agent.mjs advisor propose
node scripts/ai/ai-agent.mjs advisor list
node scripts/ai/ai-agent.mjs advisor show|preview|reject <id>
node scripts/ai/ai-agent.mjs advisor apply <id> --yes [--allow-active]
node scripts/ai/ai-agent.mjs advisor rollback <id> --yes
```

Необов'язковий AI Advisor. `analyze`, `recommend`, `propose`, `preview` і `apply` потребують `advisor.enabled` і `analytics.enabled`; якщо один вимкнений, команда завершується кодом 2 і називає ключ. `list`, `show`, `reject` і `rollback` працюють і за вимкненого advisor. `analyze` і `recommend` також відхиляються, поки статистику вимкнено (`stats-disabled`), а `apply` відхиляється, поки задано `AI_ROLE_OVERRIDES` (`env-override`). `analyze` і `recommend` викликають обрану модель зі зведеними даними й витрачають її токени; `propose` перетворює детерміновані рекомендації на пропозицію без виклику AI. `apply` і `rollback` без `--yes` друкують перегляд і завершуються кодом 2; `apply` також відмовляє, поки активні агенти чи supervised-запуск, якщо не задано `--allow-active`. Невдалий виклик моделі, тайм-аут, скасований запит, недійсна відповідь, невдала перевірка після застосування, невдала перевірка відсутності інструментів (`advisor-unsafe`) і середовище, яке не вдалося прочитати (`environment-unavailable`; повторіть), дають код 1; інші відмови, зокрема `config-too-large`, дають код 2. Записи провайдерів, які визначають лише файли OpenCode проєкту, потрапляють до моделі тільки коли ввімкнено `advisor.projectProviders` (`AI_ADVISOR_PROJECT_PROVIDERS`). Докладно: [advisor.md](advisor.md).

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

| Опція                         | Дія                                                                                                                                                                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--role <id>`                 | активна роль (типово `orchestrator`)                                                                                                                                       |
| `--escalate <role[,role]>`    | підвищені псевдоніми з `escalation` профілю для вказаних ролей, лише на вимогу (діє в обох режимах; [models-and-profiles.md](models-and-profiles.md#підвищення-на-вимогу)) |
| `--session <id>`              | продовжити наявну сесію OpenCode (`-s <id>` у `lite`, id сесії в `supervised`)                                                                                             |
| `--supervised`                | примусово supervised-запуск (потрібен промпт)                                                                                                                              |
| `--headless`                  | синонім `--supervised`                                                                                                                                                     |
| `--interactive`               | примусово `lite`, навіть якщо `AI_AGENT_MODE=supervised`; разом із `--supervised`/`--headless` це помилка використання (код 2)                                             |
| `--prompt-file <файл>`        | промпт із файла; потребує supervised (інакше код 2); не разом зі словами після `--`                                                                                        |
| `--stall-seconds N`           | скільки секунд без подій вважати моделлю, що зависла (типово `openCode.stallSeconds`, 300; поки виконується інструмент, діє `openCode.toolStallSeconds`, 1800)             |
| `--task <id>`, `--cycle <id>` | ідентифікатори задачі та циклу для запису сесії (діють у supervised)                                                                                                       |
| `-- <слова>`                  | промпт (supervised) або аргументи для OpenCode (`lite`)                                                                                                                    |

Режим `lite`: застосовує конфігурацію й запускає TUI `opencode --agent <роль>` із успадкованим терміналом; жодного сервера й додаткового процесу немає. Плагін лише записує збої (див. [failover-and-recovery.md](failover-and-recovery.md)). Якщо немає придатного провайдера, друкує повідомлення і повертає 3.

Режим `supervised`: спершу перевіряє preflight, захоплює `session.json` (друге одночасне `run` або `resume` відмовляє: «another run is active», код 1), запускає `opencode serve`, надсилає промпт і слухає події; після збою провайдера повторює або перемикає модель у тій самій сесії. Новий запуск починає чистий запис сесії (`cycle`, `sessionId`, мітки кроків, `promptFile` скидаються; зберігається `gitHead`). Після запиту дозволу менеджер один раз відхиляє його й одразу зупиняє все сімейство сесій; це не збій провайдера, повтору чи перемикання моделі немає. Збої runtime, дозволів, зависання інструмента, сервера й субагента з невідомою моделлю також не змінюють здоров'я провайдера. Без промпта: код 2. Друкує рядки прогресу `[ai-agent] ...` і підсумок:

```text
[ai-agent] orchestrator -> openai/gpt-6.3-astra (high), профіль hybrid/hybrid
[ai-agent] запуск сервера OpenCode
...
результат: done
сесія: ses_...
ефективний профіль: hybrid
перемикань: 0
готово
```

Приклад показує українську мову виводу; слово статусу (`done`, `failed`, `paused`, `stopped`) не перекладається.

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

`AI_*` це параметри самого менеджера, а не налаштування OpenCode. OpenCode їх не читає. Виняток: `AI_AGENT_SUPERVISED=1` менеджер сам виставляє для `opencode serve`, щоб плагін не дублював запис збоїв. Плагін працює всередині процесу OpenCode, тому лаунчер передає йому всі змінні `AI_*` (у WSL через `WSLENV`); змінну, задану вже після старту OpenCode, плагін не побачить. Пріоритет налаштувань від вищого до нижчого: перевизначення користувача (блок `overrides` у `.opencode/local.json`, лише для ключів, перелічених у [configuration.md](configuration.md#шари-налаштувань)), змінні `AI_*`, решта `.opencode/local.json`, `defaults.json`, вбудовані значення. Змінна, що вимикає `stats.enabled`, `web.enabled`, `analytics.enabled` або `advisor.enabled`, блокує ключ: ні `config set`, ні вебпанель його не ввімкнуть. Повна таблиця змінних, зокрема `AI_WEB_*` і `AI_LANG`: [configuration.md](configuration.md#змінні-середовища).

| Змінна                                      | Ключ налаштування          | Тип                  | Типове      | Дія                                                                                                                                                                           |
| ------------------------------------------- | -------------------------- | -------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_PROFILE`                                | `profile`                  | рядок                | `hybrid`    | налаштований профіль                                                                                                                                                          |
| `AI_AGENT_MODE`                             | `mode`                     | рядок                | `lite`      | режим: `lite` (інтерактивний OpenCode, плагін записує збої) або `supervised` (supervisor з автоматичним fallback і `resume`); недійсне значення відхиляє `validate`           |
| `AI_AUTO_FALLBACK`                          | `autoFallback`             | bool                 | `true`      | `false`: збої не змінюють призначення, supervisor не перемикає (статус `failed`)                                                                                              |
| `AI_AUTO_RECOVERY`                          | `autoRecovery`             | bool                 | `true`      | `false`: відкритий провайдер лишається недоступним і після cooldown, доки його не повернуто `ai-agent provider enable <gpt\|claude>` (команда ще й скидає його стан здоров'я) |
| `AI_OPENAI_ENABLED`, `AI_ANTHROPIC_ENABLED` | `disabledProviders`        | bool                 | `true`      | `false` додає провайдера `gpt`/`claude` до вимкнених, `true` прибирає. Імена змінних задає `enabledEnv` у `providers.json`; для нового провайдера задайте своє                |
| `AI_DISABLED_PROVIDERS`                     | `disabledProviders`        | список               | порожньо    | вимкнені провайдери через кому (ключі реєстру)                                                                                                                                |
| `AI_ROLE_OVERRIDES`                         | `roleOverrides`            | `роль=псевдонім,...` | порожньо    | ручне призначення моделей ролям ([assign](#assign))                                                                                                                           |
| `AI_MAX_AGENTS`                             | `maxAgents`                | ціле 1-10            | `5`         | одночасно активних агентів разом із координатором                                                                                                                             |
| `AI_AGENT_QUEUE_SECONDS`                    | `agentQueueSeconds`        | ціле                 | `300`       | скільки субагент чекає слот, перш ніж отримати помилку                                                                                                                        |
| `AI_FILE_LEASES`                            | `fileLeases`               | bool                 | `true`      | захист від одночасного редагування файла кількома агентами                                                                                                                    |
| `AI_LEASE_SECONDS`                          | `leaseSeconds`             | ціле                 | `900`       | строк блокування файла без оновлення                                                                                                                                          |
| `AI_STATS`                                  | `stats.enabled`            | bool                 | `true`      | збір статистики; `AI_STATS=0` вимикає й блокує ключ                                                                                                                           |
| `AI_LANG`                                   | `language`                 | `auto\|en\|uk`       | `auto`      | мова виводу команд і вебпанелі                                                                                                                                                |
| `AI_ANALYTICS`                              | `analytics.enabled`        | bool                 | `true`      | аналітика задач; значення хиби блокує ключ                                                                                                                                    |
| `AI_ADVISOR_ENABLED`                        | `advisor.enabled`          | bool                 | `false`     | необов'язковий AI Advisor; значення хиби блокує ключ                                                                                                                          |
| `AI_ADVISOR_MODEL`                          | `advisor.model`            | `provider/model`     | порожньо    | модель advisor (id, який перелічує OpenCode і дозволяє активний профіль)                                                                                                      |
| `AI_ADVISOR_PROJECT_PROVIDERS`              | `advisor.projectProviders` | bool                 | `false`     | передавати advisor записи провайдерів, які визначають лише файли OpenCode проєкту (лише посилання); ключ не блокує                                                            |
| `AI_WEB_ENABLED`                            | `web.enabled`              | bool                 | `false`     | вебпанель; значення хиби блокує ключ                                                                                                                                          |
| `AI_WEB_HOST`                               | `web.host`                 | рядок                | `127.0.0.1` | адреса панелі; лише loopback                                                                                                                                                  |
| `AI_WEB_PORT`                               | `web.port`                 | ціле 0-65535         | `8095`      | бажаний порт панелі; `0` означає будь-який вільний                                                                                                                            |
| `AI_WEB_AUTO_PORT`                          | `web.autoPort`             | bool                 | `true`      | шукати наступний вільний порт, якщо `web.port` зайнятий                                                                                                                       |
| `AI_AGENT_CACHE`                            | -                          | каталог              | кеш ОС      | кеш клонів, який читає bootstrap                                                                                                                                              |
| `AI_STATS_RETENTION_DAYS`                   | `stats.retentionDays`      | ціле                 | `30`        | скільки днів зберігати записи                                                                                                                                                 |
| `AI_STATS_MAX_MB`                           | `stats.maxMegabytes`       | число                | `5`         | максимальний розмір файла статистики                                                                                                                                          |
| `AI_MAX_RETRIES`                            | `maxRetries`               | ціле                 | `2`         | повторів на тому самому провайдері та перемикань на задачу                                                                                                                    |
| `AI_PROVIDER_COOLDOWN_SECONDS`              | `providerCooldownSeconds`  | ціле                 | `300`       | тривалість cooldown відкритого провайдера                                                                                                                                     |
| `AI_OPENCODE_BIN`                           | `openCode.bin`             | рядок                | порожньо    | шлях до OpenCode: виконуваний файл, `.mjs`/`.cjs`/`.js` (запуск через `node`) або `wsl`                                                                                       |
| `AI_OPENCODE_WSL_DISTRO`                    | `openCode.wslDistro`       | рядок                | порожньо    | дистрибутив WSL (Windows)                                                                                                                                                     |
| `AI_OPENCODE_SERVER_HOST`                   | `openCode.serverHostname`  | рядок                | `127.0.0.1` | адреса, на якій supervisor запускає `opencode serve`; має бути loopback (`127.*`, `localhost`, `::1`)                                                                         |
| `AI_OPENCODE_ALLOW_REMOTE_BIND`             | -                          | `1`                  | не задано   | `1` дозволяє не-loopback адресу сервера; лише для тесту, ніколи для спільних налаштувань. Читається з середовища (не з `local.json`)                                          |

Правила розбору: bool це `1`, `true`, `yes`, `on` (регістр не важливий) як істина, усе інше як хиба; порожнє значення ігнорується; цілі змінні приймають лише цілі числа.

Інші налаштування `defaults.json`, які змінюють у `.opencode/local.json`: `authCooldownSeconds` (3600), `failuresToOpen` (пороги за класом), `openCode.providerTimeoutMs`, `openCode.chunkTimeoutMs` (0 = не задавати), `openCode.startupSeconds` (240), `openCode.stallSeconds` (300, без подій від моделі), `openCode.toolStallSeconds` (1800, дозволений простій, поки виконується інструмент), `openCode.adapter` (порожньо = вибір за версією; значення це `id` адаптера, наприклад `opencode-v1`), `openCode.serverHostname`, `openCode.testedMajor`, `openCode.testedMinorMax`.

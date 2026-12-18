# Приклади

English: [../examples.md](../examples.md)

Типові сесії з реальними командними рядками. Приклади написано в синтаксисі PowerShell; використовуйте синтаксис вашої оболонки. Повний довідник: [commands.md](commands.md).

## Перше налаштування на комп'ютері

```powershell
opencode --version
opencode providers login openai
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs providers --check
node scripts/ai/ai-agent.mjs models --check
node scripts/ai/ai-agent.mjs profiles
node scripts/ai/ai-agent.mjs use gpt-only
node scripts/ai/ai-agent.mjs run
```

Входьте лише до тих провайдерів, якими користуєтеся. З одним провайдером оберіть профіль для одного провайдера (`gpt-only`, `claude-only`); профіль `hybrid` потребує двох ([models-and-profiles.md](models-and-profiles.md)).

## Підключення менеджера до іншого проєкту

Найпростіший шлях: дати AI-агентові промпт [../../prompts/INSTALL.uk.md](../../prompts/INSTALL.uk.md). Вручну, з каталогу проєкту:

```powershell
git clone --branch v0.2.0 --depth 1 https://github.com/anatoliWeb/ai-agent-manager.git ../ai-agent-manager
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs git status
```

Закомітьте lock-файл `.opencode/ai-agent-manager.lock.json`, bootstrap `.opencode/ai-agent-bootstrap.mjs` і власні ролі та налаштування. Докладніше: [installation.md](installation.md), [git-integration.md](git-integration.md).

## Supervised-запуск з автоматичним fallback

```powershell
$env:AI_AGENT_MODE = "supervised"
node scripts/ai/ai-agent.mjs run --task docs-001 -- "Опиши структуру каталогу docs"
node scripts/ai/ai-agent.mjs status
```

Якщо запуск перервано або призупинено, продовжте ту саму сесію:

```powershell
node scripts/ai/ai-agent.mjs resume
```

Запуск завершується кодом 0 (`done`), 1 (`failed`), 3 (`paused`) або 4 (`stopped`).

## Змінити ліміти для цього комп'ютера

```powershell
node scripts/ai/ai-agent.mjs config list
node scripts/ai/ai-agent.mjs config set maxAgents 3
node scripts/ai/ai-agent.mjs config get maxAgents
node scripts/ai/ai-agent.mjs slots
node scripts/ai/ai-agent.mjs config reset maxAgents --yes
```

`config list` показує, з якого шару походить кожне значення. Змінна середовища `AI_MAX_AGENTS` це шар нижче за перевизначення ([configuration.md](configuration.md#шари-налаштувань)).

## Статистика

```powershell
node scripts/ai/ai-agent.mjs stats
node scripts/ai/ai-agent.mjs stats --by agent --since 7d
node scripts/ai/ai-agent.mjs stats export --format csv --since 7d --by model > stats.csv
```

Вимкнути статистику для однієї оболонки або для комп'ютера:

```powershell
$env:AI_STATS = "0"
node scripts/ai/ai-agent.mjs config set stats.enabled false
```

Видалити записи:

```powershell
node scripts/ai/ai-agent.mjs stats clear --yes
```

Докладно: [statistics.md](statistics.md).

## Вебпанель

```powershell
node scripts/ai/ai-agent.mjs config set web.enabled true
node scripts/ai/ai-agent.mjs web start
node scripts/ai/ai-agent.mjs web status
node scripts/ai/ai-agent.mjs web stop
```

`web start` друкує адресу; типовий порт 8095, а коли він зайнятий, береться наступний вільний. Докладно: [web-panel.md](web-panel.md).

## Тимчасово вимкнути провайдера

```powershell
node scripts/ai/ai-agent.mjs provider disable claude
node scripts/ai/ai-agent.mjs status
node scripts/ai/ai-agent.mjs provider enable claude
```

## Мова виводу

```powershell
$env:AI_LANG = "uk"
node scripts/ai/ai-agent.mjs status
node scripts/ai/ai-agent.mjs config set language en
```

`AI_LANG` сильніша за перевизначення `language`. Вивід із `--json` не перекладається ніколи.

## Оновити проєкт-господар

```powershell
git -C ../ai-agent-manager fetch --tags
git -C ../ai-agent-manager checkout v0.2.0
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs doctor
```

Якщо щось пішло не так:

```powershell
node scripts/ai/ai-agent.mjs install --rollback
```

## Перевести vendored-проєкт на режим pinned

```powershell
node scripts/ai/ai-agent.mjs git status
node scripts/ai/ai-agent.mjs git untrack
node scripts/ai/ai-agent.mjs git untrack --yes --from ../ai-agent-manager
node .opencode/ai-agent-bootstrap.mjs --check
git status
```

`git untrack` ніколи не створює коміт. Перегляньте результат і закомітьте його.

## Новий комп'ютер для проєкту в режимі pinned

```powershell
git clone --recurse-submodules <репозиторій-господаря> <каталог-проєкту>
cd <каталог-проєкту>
node .opencode/ai-agent-bootstrap.mjs
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
```

Без мережі вкажіть клон менеджера на закріпленому коміті: `node .opencode/ai-agent-bootstrap.mjs --from <клон-менеджера>`. Якщо господаря клоновано без субмодулів, `git submodule update --init` спершу отримає каталог менеджера (bootstrap теж це робить, коли lock-файл називає субмодуль).

## Запис результатів задач і читання аналітики

```powershell
node scripts/ai/ai-agent.mjs task begin login-form --type feature
node scripts/ai/ai-agent.mjs run
node scripts/ai/ai-agent.mjs task test login-form --passed --count 12
node scripts/ai/ai-agent.mjs task accept login-form
node scripts/ai/ai-agent.mjs analytics --by model --since 30d
node scripts/ai/ai-agent.mjs analytics recommend
node scripts/ai/ai-agent.mjs analytics simulate --agent developer --from <псевдонім> --to <псевдонім> --tasks 20
```

Частка з'являється лише після принаймні 5 вирішених задач групи; до того таблиця каже «Недостатньо даних». Докладно: [analytics.md](analytics.md).

## Користування AI Advisor

```powershell
node scripts/ai/ai-agent.mjs config set advisor.enabled true
node scripts/ai/ai-agent.mjs advisor propose
node scripts/ai/ai-agent.mjs advisor list
node scripts/ai/ai-agent.mjs advisor preview <id>
node scripts/ai/ai-agent.mjs advisor apply <id> --yes
node scripts/ai/ai-agent.mjs advisor rollback <id> --yes
```

`advisor propose` не використовує AI. З моделлю (`advisor recommend --model <провайдер>/<модель>`) advisor надсилає зведені числа цій моделі й зберігає відповідь як пропозицію. Нічого не змінюється, доки не виконано `apply --yes`. Докладно: [advisor.md](advisor.md).

## Видалення менеджера

```powershell
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . uninstall --managed --export-stats ../stats-backup.json
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . uninstall --managed --yes --export-stats ../stats-backup.json
git submodule deinit -f tools/ai-agent-manager
git rm -f tools/ai-agent-manager
git status
```

Перша команда друкує план і завершується кодом 2. Файл експорту має бути новим і лежати поза `.opencode/runtime`. Команди `git` видаляють субмодуль; видаліть також `.git/modules/tools/ai-agent-manager`. Нічого не комітиться. Промпт [../../prompts/REMOVE.uk.md](../../prompts/REMOVE.uk.md) робить те саме з підтвердженнями.

# Оновлення

English: [../updating.md](../updating.md)

Автоматичного оновлення немає. Ви обираєте версію й запускаєте команду або даєте AI-агентові короткий промпт:

```text
Онови AI Agent Manager у цьому проєкті. Дотримуйся інструкцій за адресою https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/UPDATE.uk.md
```

Інструкції [../../prompts/UPDATE.uk.md](../../prompts/UPDATE.uk.md) (англійською: [../../prompts/UPDATE.en.md](../../prompts/UPDATE.en.md)) велять агентові: прочитати встановлену версію (`ai-agent version` і lock-файл), вивести новіші стабільні теги, дати вам обрати ціль, перевірити тег (анотований, досяжний з `origin/main`, версія маніфесту дорівнює тегу) і показати його коміт, прочитати журнал змін між версіями (спершу Migration) і поле `compat` цільового маніфесту, виконати `doctor` до оновлення, перейти на тег у субмодулі й зробити пробний запуск, зробити резервну копію, зберегти локальні налаштування й власні файли, встановити, виконати кроки міграції, виконати `doctor`, `validate` і робочу перевірку та описати відкат. Без вашого дозволу він нічого не комітить і не пушить.

## Оновлення до нового релізу

З менеджером як субмодулем (поле `submodule` у lock-файлі):

```powershell
git -C tools/ai-agent-manager fetch --tags origin main
git -C tools/ai-agent-manager cat-file -t v0.2.1
git -C tools/ai-agent-manager rev-list -n 1 v0.2.1
git -C tools/ai-agent-manager merge-base --is-ancestor <коміт-з-попередньої-команди> origin/main
git -C tools/ai-agent-manager show v0.2.1:CHANGELOG.md
git -C tools/ai-agent-manager show v0.2.1:scripts/ai/manifest.json
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . doctor
git -C tools/ai-agent-manager checkout --detach v0.2.1
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.1 --dry-run
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.1
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . validate
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . doctor
```

(`v0.2.1` це приклад тега. У режимі `submodule` у господаря немає `scripts/ai`, тож кожна команда запускається із субмодуля з `--root .`; у режимах копіювання працює `node scripts/ai/ai-agent.mjs <команда>`.) У цьому режимі справжнє встановлення переписує лише lock-файл, оновлення насіннєвих файлів і локальне налаштування, а встановлювач відмовляє, коли в субмодулі є незафіксовані зміни або `HEAD` не є тегом `v<нова>`. Поле `compat` у `scripts/ai/manifest.json` називає версії Node.js і OpenCode, які підтримує реліз (наприклад, `{ "node": ">=20", "opencode": "1.x" }`); `ai-agent version` його показує. Перехід на тег має передувати пробному запуску, бо встановлювач читає нову версію з каталогу джерела; `git -C <каталог-субмодуля> checkout <старий-коміт>` це скасовує. Закомітьте змінений вказівник субмодуля разом із lock-файлом.

З іншим локальним клоном:

```powershell
git -C ../ai-agent-manager fetch --tags
git -C ../ai-agent-manager checkout v0.2.1
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.1 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.1
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs doctor
```

Спершу прочитайте [CHANGELOG.md](CHANGELOG.md). Порівняйте `standardVersion` у `defaults.json`; нове мажорне значення формату конфігурації може змінити реєстри або профілі. Господар зі звичайним клоном або вбудованими копіями версії 0.1.0 оновлюється так само через `install --from <клон>`.

Що змінюється в господарі:

- У режимі `vendored` файли рушія переписуються, і господар комітить їх разом із lock-файлом.
- У режимі `pinned` `install --from` переписує lock-файл (новий коміт, версія, хеші) і, за потреби, bootstrap. Більше нічого не стає відстежуваним. Перегляньте й закомітьте lock-файл і bootstrap.

## Закріплення версії

`--version <x.y.z>` відмовляє, якщо версія в маніфесті клону інша. Використовуйте його щоразу. Lock-файл `.opencode/ai-agent-manager.lock.json` фіксує встановлену версію, коміт, ref, remote, `gitMode` і sha256 кожного встановленого файла. `ai-agent version` показує це й рахує керовані файли, змінені локально.

## Міграція з версії 0.1.0

### Що змінюється

- Господар версії 0.1.0 має lock-файл без `gitMode`. Після оновлення він лишається в режимі `vendored`: файли рушія, як і раніше, відстежуються Git. Без вашої команди нічого не знімається з відстеження.
- `install --from` додає bootstrap `.opencode/ai-agent-bootstrap.mjs` і скрипт `ai:prepare` у `package.json`.
- Керований блок `.gitignore` перегенерується за режимом.
- Нові налаштування, команди й файли: [CHANGELOG.md](CHANGELOG.md).

### Перехід на режим pinned

1. Оновіться до v0.2.0, як описано вище, і закомітьте результат.
2. Перевірте стан: `node scripts/ai/ai-agent.mjs git status` перелічує файли за класами зі станом Git.
3. Переконайтеся, що жоден файл рушія не змінено локально: `ai-agent version` рахує локально змінені керовані файли, а `git untrack` відмовляє, коли відновлюваний файл відрізняється від lock-файла.
4. Виконайте пробний запуск: `node scripts/ai/ai-agent.mjs git untrack`.
5. Виконайте `node scripts/ai/ai-agent.mjs git untrack --yes --from <клон-менеджера>` (клон на закріпленій версії; кеш або клон адреси `remote` теж працюють). Команда зберігає резервну копію, виконує `git rm --cached` для відновлюваних і згенерованих файлів, встановлює `pinned` і переписує блок ігнорування. Коміт вона не створює.
6. Перевірте, що bootstrap працює: `node .opencode/ai-agent-bootstrap.mjs --check`.
7. Перегляньте `git status` і закомітьте вилучення з індексу разом із lock-файлом.

Докладно про класи й bootstrap: [git-integration.md](git-integration.md).

### Пріоритет налаштувань

| Шар, від найвищого     | Версія 0.1.0            | Версія 0.2.0                                                           |
| ---------------------- | ----------------------- | ---------------------------------------------------------------------- |
| Перевизначення         | немає                   | блок `overrides` у `.opencode/local.json`, лише для перелічених ключів |
| Середовище             | `AI_*`, найвищий        | `AI_*`; хибне `AI_STATS` або `AI_WEB_ENABLED` блокує ключ вимкненим    |
| `.opencode/local.json` | вище за `defaults.json` | без змін, без блоку `overrides`                                        |
| `defaults.json`        | найнижчий файл          | без змін; `stats.enabled` у ньому ігнорується                          |
| Вбудовані значення     | не окремий шар          | найнижчий шар; `stats.enabled` дорівнює `true`                         |

Примітки:

- У `local.json` версії 0.1.0 блоку `overrides` немає, тож кожен ключ зберігає значення.
- Перевизначення сильніше за змінну середовища для ключів таблиці в [configuration.md](configuration.md#шари-налаштувань), окрім випадків, коли діє блокування. `config list` показує джерело кожного значення.
- `use`, `provider` і `assign` як і раніше пишуть верхній рівень `local.json`.
- Початковий `defaults.json` версії 0.1.0 мав `stats.enabled: false` як заглушку. У версії 0.2.0 ключ там ігнорується; наявний файл може його лишити без наслідків.

### Статистика тепер типово ввімкнена

У версії 0.1.0 статистика збиралася лише з `AI_STATS=1`. У версії 0.2.0 вона збирається, доки її не вимкнено. Щоб лишити її вимкненою:

- для однієї оболонки чи завдання CI: `AI_STATS=0`;
- для цього комп'ютера: `node scripts/ai/ai-agent.mjs config set stats.enabled false`.

Наявні записи лишаються до спливу терміну зберігання або `stats clear --yes`. Що записується і що не записується ніколи: [statistics.md](statistics.md).

## Конфлікти

- Файли рушія, змінені проєктом, не перезаписуються. Їх перелічено як конфлікти, і команда завершується кодом 1.
- Конфлікт розв'язують перенесенням зміни в репозиторій менеджера або `--force`, що перезаписує після резервної копії.
- Насіннєві файли (`.opencode/config/`, `.opencode/profiles/`, `.opencode/agents/`) копіюються лише за відсутності. Змінена копія зберігається; незмінена оновлюється. Щоб узяти нове насіння, порівняйте через `git diff --no-index` і злийте вручну.
- Файли проєкту й `.opencode/local.json` не змінюються ніколи.
- Файли ролей це насіння. Проєкт, який змінив файл ролі, зберігає власну копію й не отримує нових правил автоматично; наявний проєкт не повинен вважати, що його копії збігаються з цим релізом. У v0.2.3 змінилися правила: заборони `*--no-index*`, `*--ext-diff*` і `*--textconv*` в усіх ролях, підтвердження `**/.opencode/**` та `**/scripts/ai/**` у шести ролях-редакторах, а також розділ про результати й правило `npm run ai-agent -- task *` в `orchestrator.md` ([security.md](security.md#дозволи)). Порівняйте через `git diff --no-index` з файлами цього релізу й злийте вручну.

## Резервна копія і відкат

Перед будь-якою зміною резервна копія йде в `.opencode/runtime/backups/<UTC-мітка>/`. Зберігаються 5 найновіших.

```powershell
node scripts/ai/ai-agent.mjs install --rollback
node scripts/ai/ai-agent.mjs install --rollback --backup <мітка>
```

Відкат відновлює оновлені й видалені файли, вилучає файли, створені інсталяцією, і відновлює попередній lock-файл. Другий відкат тієї самої копії відхиляється. Якщо після інсталяції ви змінили один із цих файлів, відкат зупиняється й перелічує їх; `--force` продовжує після збереження їхнього поточного вмісту в каталог `rollback-<мітка>` усередині тієї самої копії.

Інші способи повернутися:

- Перейдіть на старий тег у клоні й перевстановіть із `--force`.
- Міграція в режим submodule скасовується тим самим `install --rollback`: він повертає копії рушія, плагін, lock-файл і записи індексу.
- З субмодулем: `node scripts/ai/ai-agent.mjs install --rollback` (у режимі `submodule`: `node <каталог-субмодуля>/scripts/ai/ai-agent.mjs --root . install --rollback`), потім `git -C <каталог-субмодуля> checkout --detach <старий-коміт>` (запишіть `<старий-коміт>` до оновлення: це поле `commit` старого lock-файла).
- У режимі `pinned` відновіть попередній lock-файл із Git (`git checkout <коміт> -- .opencode/ai-agent-manager.lock.json`) і виконайте `node .opencode/ai-agent-bootstrap.mjs`.

## Чому довіряє `install --from`

- Клон, указаний у `--from`, це довірений код: ви запускаєте його CLI. Використовуйте клон на тезі релізу.
- Записуються лише ці каталоги: `scripts/ai`, `.opencode/plugins`, `.opencode/config`, `.opencode/profiles`, `.opencode/agents`, `tests/ai` (з `--with-tests`) і lock-файл. Маніфест, lock-файл або журнал резервної копії зі шляхом поза ними відхиляється з кодом 2.
- Символьні посилання й локальні файли на кшталт `.env*` не копіюються. Якщо клон це Git-репозиторій, копіюються лише відстежувані файли.
- У lock-файл потрапляє адреса remote без облікових даних і лише для `http(s)`, `ssh` та `git@`; локальний шлях не записується ніколи.

## Прийняти старішу некеровану копію

Якщо проєкт уже має скопійовані вручну `scripts/ai` і `.opencode/plugins`:

1. Закомітьте або сховайте свою роботу, щоб дерево було чистим.
2. Виконайте `install --from ... --version <x.y.z> --dry-run` і прочитайте план. Файли, що відрізняються від релізу, це конфлікти.
3. Спершу перенесіть справжню локальну зміну в репозиторій менеджера. Якщо відмінності це лише старі версії, виконайте `install` із `--force` (буде створено резервну копію).
4. Переконайтеся, що в `.opencode/plugins/` лише одна копія плагіна; друга копія відхиляється (код 2).
5. Виконайте `validate` і `doctor`, потім закомітьте lock-файл.

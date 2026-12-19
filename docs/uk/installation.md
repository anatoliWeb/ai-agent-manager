# Встановлення і підключення

English: [../installation.md](../installation.md)

> Призначення: підготувати новий комп'ютер, підключити менеджер до іншого проєкту, оновлювати його й відкотити.

Огляд: [README.md](README.md). Команди: [commands.md](commands.md).

## Вимоги

| Що       | Версія / примітка                                                                  |
| -------- | ---------------------------------------------------------------------------------- |
| Node.js  | 20 або новіший (`doctor` попереджає про старішу)                                   |
| Git      | будь-яка актуальна; `doctor` перевіряє ігнорування файлів через `git check-ignore` |
| OpenCode | 1.x; перевірено на 1.18.3                                                          |
| npm      | не обов'язково: `node scripts/ai/ai-agent.mjs` працює без нього                    |

Інструменти потрібні в середовищі, яке виконує OpenCode; воно не завжди збігається з оболонкою, де ви друкуєте команди. У WSL це Linux-дистрибутив:

- Там мають бути встановлені Git, Node.js 20 або новіший і Bash. Windows `git.exe` і `node.exe` у PATH WSL не рахуються: як `git` і `node` вони не знаходяться.
- Менеджер пакетів, який вибирає lock-файл проєкту (`pnpm-lock.yaml` вибирає pnpm, `package-lock.json` вибирає npm), має там запускатися. Поточний pnpm потребує Node.js 22.13 або новішого; зі старішим Node.js він знаходиться в PATH, але не запускається. Preflight повідомляє про це.
- PowerShell (`pwsh`, `powershell`) необов'язковий. Відсутній необов'язковий інструмент дає лише попередження.
- Дочірні сесії агентів стартують у тому самому середовищі, тож виконують саме ці інструменти.

`ai-agent preflight` перевіряє все це без запиту до моделі, а supervised `run` чи `resume` запускає його першим. Кроки встановлення для дистрибутива: [troubleshooting.md](troubleshooting.md).

Менеджер не має залежностей і не потребує `npm install` (потрібен лише для лінтера й форматера репозиторію).

## Новий комп'ютер

### Windows через WSL

OpenCode може працювати всередині WSL. Обгортка `opencode.bat` (або `.cmd`) у `PATH` містить:

```bat
wsl -d Debian opencode
```

Менеджер сам розпізнає таку обгортку: `where.exe opencode` знаходить `.bat`, у тексті шукається виклик `wsl ... opencode`, і далі виклики йдуть як `wsl.exe -d Debian --cd <каталог> -e opencode <аргументи>`. Так аргументи передаються без змін (перевірено: `.bat` аргументи спотворює, прямий `wsl.exe --cd ... -e` ні; див. [verification.md](verification.md)).

Явне налаштування, якщо автовизначення не підходить (`.opencode/local.json`, не потрапляє в Git):

```json
{
  "openCode": { "bin": "wsl", "wslDistro": "Debian" }
}
```

Або змінними середовища на один сеанс: `AI_OPENCODE_BIN`, `AI_OPENCODE_WSL_DISTRO`.

### Linux

OpenCode має бути в `PATH` (`command -v opencode`). Інакше задайте `AI_OPENCODE_BIN` або `openCode.bin` у `local.json`.

### Кроки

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

1. Перший запуск OpenCode у каталозі з `.opencode/` триває близько 70-150 с, один раз на клон: OpenCode сам встановлює пакет плагіна `@opencode-ai/plugin` у `.opencode/` (`node_modules`, `package.json`, `package-lock.json`, `.gitignore`). Спостерігалося на `/mnt` через WSL. Менеджер цю затримку не спричиняє і нічого не завантажує сам; усі ці файли ігноруються Git. Supervised-запуск чекає готовності сервера до `openCode.startupSeconds` (240 с).
2. Логін виконують власними обліковими записами кожного провайдера. Не копіюйте файли облікових даних між комп'ютерами і не кладіть їх у репозиторій.
3. `doctor` перевіряє Node, версію стандарту, реєстр, версію OpenCode, підключених провайдерів, наявність моделей реєстру в `opencode models`, плагін, overlay і ігнорування файлів у Git.
4. `use hybrid` записує `profile` у `.opencode/local.json` і створює overlay.
5. `run` у режимі `lite` (типово) відкриває звичайний інтерактивний OpenCode без додаткових процесів. Щоб увімкнути автоматичний fallback і `resume`, задайте режим `supervised` змінною `AI_AGENT_MODE=supervised` (або `"mode": "supervised"` у `.opencode/local.json`) чи прапорцем `--supervised`; тоді `node scripts/ai/ai-agent.mjs run -- "<промпт>"` запускає supervisor. Supervisor запускає власний `opencode serve` на `127.0.0.1` лише на час запуску ([architecture.md](architecture.md)); нових портів, служб, Docker чи залежностей немає.

## install і uninstall

`ai-agent install` повторювана команда: створює лише відсутнє й друкує пропущене.

```powershell
node scripts/ai/ai-agent.mjs install
```

Що вона робить:

| Дія                                                                                   | Результат                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Каталог `.opencode/runtime/`                                                          | створює, якщо немає                                                                                                                                                                                                  |
| Блок у `.gitignore` між `# >>> ai-agent-manager (managed)` і `# <<< ai-agent-manager` | створює або оновлює; блок з початком без кінця пропускає                                                                                                                                                             |
| Скрипт `ai-agent` у `package.json`                                                    | додає, якщо його немає                                                                                                                                                                                               |
| Версія OpenCode                                                                       | перевіряє; інша основна версія блокує запис конфігурації (код 2), `--force` обходить                                                                                                                                 |
| `.opencode/opencode.jsonc` і `opencode.jsonc`                                         | генерує (кореневий файл пишуть лише `install` і `apply`); чужий `opencode.jsonc` без маркера в першому рядку не перезаписує і друкує, як злити вручну; чужий `.opencode/opencode.jsonc` зупиняє `install` з помилкою |

Вивід складається з рядків `created|updated|unchanged|skipped: <ціль>`, а завершують його `effective profile: ...` та `installed: nothing changed` або `installed: done`. Друге виконання нічого не змінює.

Вилучення:

```powershell
node scripts/ai/ai-agent.mjs uninstall --yes
```

Згенеровані файли (`opencode.jsonc` у корені й `.opencode/opencode.jsonc`) містять `enabled_providers`, який також ховає від звичайного `opencode` у цьому репозиторії провайдерів поза профілем (`opencode`, `openrouter`, `ollama` та ін.). `uninstall --yes` або видалення цих файлів знімає обмеження. Менеджер не задає `default_agent` і глобальний `model`, тож звичайний `opencode` зберігає свого агента й модель за замовчуванням.

Без `--yes` команда лише друкує, що вилучила б, і завершується кодом 2. З `--yes` вилучає: overlay і кореневий `opencode.jsonc` (лише з маркером у першому рядку), відомі файли стану (`state.json`, `session.json`, `log.jsonl`, `log.jsonl.1`, `opencode-version.json`, `state.lock`, `state.lock.session`) і каталог `.opencode/runtime/`, лише якщо він порожній. Керований блок `.gitignore` вилучається, тільки коли не лишилося `.opencode/local.json` і сторонніх файлів у `runtime/`; інакше блок зберігається, і команда про це повідомляє. Реєстри, ролі, профілі, скрипти та `.opencode/local.json` залишаються.

## Підключення до іншого проєкту

Основний шлях: короткий промпт для AI-агента. Він вказує агентові на повні інструкції в гілці `main`:

```text
Встанови AI Agent Manager у цей проєкт. Дотримуйся інструкцій за адресою https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/INSTALL.uk.md
```

Файли інструкцій: [../../prompts/INSTALL.uk.md](../../prompts/INSTALL.uk.md), [../../prompts/UPDATE.uk.md](../../prompts/UPDATE.uk.md) і [../../prompts/REMOVE.uk.md](../../prompts/REMOVE.uk.md) (англійські пари: `INSTALL.en.md`, `UPDATE.en.md`, `REMOVE.en.md`). Вони не залежать від назви проєкту, операційної системи й абсолютних шляхів. Агент перевіряє, що інструкції походять з офіційного репозиторію, показує план і чекає вашого дозволу, знаходить найновіший стабільний тег, перевіряє його (анотований тег `vMAJOR.MINOR.PATCH`, досяжний з `origin/main`, версія в `scripts/ai/manifest.json` якого дорівнює тегу), показує вам його коміт, робить пробний запуск, встановлює, перевіряє провайдерів і моделі, які реально існують, і пропонує профіль. Інструкції читаються з `main`, який може змінюватися між релізами; код менеджера ніколи не береться з `main`, лише з перевіреного тега.

### Спосіб: Git-субмодуль (рекомендовано)

Репозиторій менеджера додається до господаря як субмодуль на стабільному тезі, а встановлювач запускається з цього каталогу. Типовий шлях: `tools/ai-agent-manager`; за бажання оберіть інший. Господар комітить `.gitmodules` і вказівник субмодуля, які фіксують точний коміт, разом із lock-файлом, bootstrap, однорядковим лаунчером плагіна й власними ролями, налаштуваннями та профілями. Режим називається `submodule`: господар **не тримає копії** `scripts/ai` чи `tests/ai`; рушій працює із субмодуля, а тести менеджера запускаються всередині нього.

```powershell
git submodule add https://github.com/anatoliWeb/ai-agent-manager.git tools/ai-agent-manager
git -C tools/ai-agent-manager fetch --tags origin main
git -C tools/ai-agent-manager cat-file -t v0.2.0
git -C tools/ai-agent-manager rev-list -n 1 v0.2.0
git -C tools/ai-agent-manager merge-base --is-ancestor <коміт-з-попередньої-команди> origin/main
git -C tools/ai-agent-manager checkout --detach v0.2.0
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.0 --dry-run
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.0
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . doctor
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . validate
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . git status
```

(`npm run ai-agent -- doctor` робить те саме, коли в господаря є `package.json`: встановлювач додає цей скрипт.) `cat-file` друкує `tag` для анотованого тега, `rev-list -n 1` друкує коміт тега, а `merge-base --is-ancestor` завершується кодом 0, коли цей коміт досяжний з `main`. Ці форми оминають синтаксис `<tag>^{commit}`, який окремі оболонки (PowerShell 5.1, cmd) псують; перевіряйте кожну команду за її власним кодом виходу. Перевірте також, що `git -C tools/ai-agent-manager show v0.2.0:scripts/ai/manifest.json` має версію `0.2.0`.

Коли `--from` це субмодуль, зареєстрований у `.gitmodules`, а господар не має lock-файла, lock-файл отримує `gitMode: submodule` і записує шлях у полі `submodule`; у виводі є рядки `submodule: <шлях> (recorded in the lock)` і `git mode: submodule; ...`. Встановлювач відмовляє, коли в субмодулі є незафіксовані зміни або `HEAD` не є тегом релізу `v<x.y.z>`, відхиляє `--with-tests` і `--git-mode pinned|vendored` (дві інтеграції). Шлях субмодуля в блок ігнорування не потрапляє ніколи. Господаря, що вже має режим `pinned` або `vendored`, мігрують командою `install --from <субмодуль> --version <x.y.z> --git-mode submodule` (пробний запуск, доки немає `--yes`; [git-integration.md](git-integration.md#режим-submodule)).

### Спосіб: інший локальний клон

`install --from` з будь-якого локального клону на тезі релізу працює, як і раніше. Клон поза господарем фіксується в lock-файлі за комітом і remote, а bootstrap за потреби клонує цей коміт.

```powershell
git clone --branch v0.2.0 --depth 1 https://github.com/anatoliWeb/ai-agent-manager.git ../ai-agent-manager
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.2.0
```

- `--root <проєкт>` вибирає проєкт-господар. `--from` можна пропустити, якщо рушій запущено з клону.
- `--version` відмовляє, якщо версія в маніфесті клону інша: так версію фіксують.
- `--dry-run` друкує план і нічого не змінює. `--no-setup` пропускає звичайне налаштування після копіювання. `--with-tests` додатково ставить `tests/ai/**` як керовані файли.
- `--git-mode vendored|pinned|submodule` обирає режим Git для проєкту без lock-файла; `submodule` типовий для зареєстрованого субмодуля. `--yes` підтверджує міграцію в `submodule`. Без нього новий проєкт із клоном, що не є субмодулем, отримує `pinned` і повертається до `vendored`, коли джерело не є чистим Git-клоном із https- або ssh-адресою `origin`. З `--git-mode pinned` таке джерело це помилка. Режим наявного lock-файла він не змінює: для цього є `ai-agent git untrack`.
- Проєкт без `package.json` не отримує скриптів `ai-agent` і `ai:prepare` (встановлювач цей файл не створює); виконуйте `node scripts/ai/ai-agent.mjs` напряму.

Класи файлів:

| Клас              | Файли                                                           | Поведінка                                                                                                                                 |
| ----------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Рушій (керований) | `scripts/ai/**`, `.opencode/plugins/**`                         | копіюється й оновлюється; якщо проєкт його змінив, файл не перезаписується (конфлікт, код 1); `--force` перезаписує після резервної копії |
| Насіння           | `.opencode/config/`, `.opencode/profiles/`, `.opencode/agents/` | копіюється лише за відсутності; змінена копія зберігається; незмінена оновлюється                                                         |
| Bootstrap         | `.opencode/ai-agent-bootstrap.mjs`                              | керований файл, який проєкт комітить; копіюється й оновлюється як рушій                                                                   |
| Файли проєкту     | власні ролі й профілі, `.opencode/local.json`                   | не змінюються ніколи                                                                                                                      |

- Lock-файл `.opencode/ai-agent-manager.lock.json` (закомітьте його) фіксує версію, коміт, ref, remote і sha256 кожного встановленого файла.
- Перед будь-якою зміною створюється резервна копія в `.opencode/runtime/backups/<UTC-мітка>/` (зберігаються 5 найновіших); `ai-agent install --rollback [--backup <мітка>]` відновлює її.
- Друга копія плагіна в `.opencode/plugins/` відхиляється (код 2). Повторний запуск нічого не змінює.
- Після копіювання виконується звичайне налаштування: керований блок `.gitignore`, скрипт `ai-agent` у `package.json`, згенерована конфігурація OpenCode.
- `ai-agent version` друкує встановлену версію, джерело з lock-файла і кількість локально змінених керованих файлів.
- Рушій у проєкті не редагують: зміни вносять у репозиторій менеджера.
- Проєкт без lock-файла отримує режим `pinned`: `install --from` додає `.opencode/ai-agent-bootstrap.mjs`, скрипт `ai:prepare` у `package.json` і поле `gitMode` у lock-файл; блок `.gitignore` додатково ігнорує рушій і згенеровані файли. Проєкт із lock-файлом версії 0.1.0 лишається в режимі `vendored`, доки не виконано `ai-agent git untrack --yes`. Докладно: [git-integration.md](git-integration.md).

### Новий комп'ютер для проєкту в режимі pinned

Після `git clone` проєкту рушія в робочому каталозі ще немає (у режимі `submodule` він у субмодулі, який порожній, доки його не ініціалізовано). Клонуйте із субмодулями або ініціалізуйте їх пізніше й запустіть bootstrap; у режимах копіювання він відновлює рушій закріпленою версією, а в режимі `submodule` лише виконує локальне налаштування:

```powershell
git clone --recurse-submodules <репозиторій-господаря> <каталог-проєкту>
node .opencode/ai-agent-bootstrap.mjs
```

Для проєкту, клонованого без субмодулів, `git submodule update --init` робить те саме, що й перший крок; bootstrap також сам його виконує, коли в lock-файлі є `submodule`, а каталог порожній. Або `npm run ai:prepare`. Bootstrap читає lock-файл і обирає джерело: `--from <каталог>`, інакше субмодуль із lock-файла (лише коли адреса в `.gitmodules` дорівнює `remote` lock-файла), інакше кеш `AI_AGENT_CACHE`, інакше `git clone` адреси `remote`. Він перевіряє коміт, тег, версію й sha256 і лише тоді запускає встановлювач. Прапорці: `--check` лише перевіряє й нічого не пише, `--verify-source` перевіряє джерело, навіть коли рушій актуальний, `--remote <url>` замінює адресу клонування, `--root <каталог>` вибирає проєкт. Без мережі й кешу вкажіть `--from <клон на закріпленому коміті>`.

Перша перевірка після встановлення: `node .opencode/ai-agent-bootstrap.mjs --check`.

### Виключіть менеджер зі власних перевірок господаря

Лінтери, форматери й запускачі тестів господаря не повинні обробляти менеджер. Виключіть каталог субмодуля (у режимі `submodule` це все: копій немає). У режимах копіювання виключіть також скопійований `scripts/ai`, `.opencode/plugins/ai-agent-manager.js` і, з `--with-tests`, `tests/ai`. Команда тестів на кшталт `node --test` без шляхів запустила б тести менеджера з цих каталогів: задайте їй явні шляхи власних тестів господаря. Інструкції встановлення пропонують зробити ці зміни за вас, а інструкції видалення пропонують їх прибрати.

Потім підлаштуйте під проєкт:

1. `.opencode/config/agents.json`: залиште потрібні ролі, решту позначте `"active": false` із `coveredBy`.
2. `.opencode/profiles/*.json`: кожен профіль мусить мати псевдонім для кожної активної ролі (інакше `validate` дає помилку).
3. `.opencode/config/models.json`: актуальні моделі ваших підписок (`ai-agent models --check`).
4. Файли ролей: тексти посилаються на `AGENTS.md` проєкту; перевірте, що такий файл є або змініть посилання. У файлах ролей не можна називати моделі.
5. Якщо проєкт перевіряє `scripts/` лінтером чи форматером, додайте `scripts/ai/` у правила за потреби.

Корінь проєкту менеджер визначає так: `AI_AGENT_ROOT`, потім пошук угору від поточного каталогу файла `.opencode/config/defaults.json`, інакше розташування скрипта.

## Видалення

Короткий промпт: `Видали AI Agent Manager із цього проєкту. Дотримуйся інструкцій за адресою https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/REMOVE.uk.md`. Вручну:

```powershell
node <каталог-рушія>/scripts/ai/ai-agent.mjs --root . uninstall --managed [--keep-runtime] [--export-stats <файл>]
node <каталог-рушія>/scripts/ai/ai-agent.mjs --root . uninstall --managed --yes [--keep-runtime] [--export-stats <файл>]
```

Без `--yes` команда друкує план і завершується кодом 2. План видаляє керовані файли, вміст яких досі дорівнює lock-файлу, lock-файл, bootstrap, згенеровану конфігурацію з маркером генерації, скрипти `ai-agent` і `ai:prepare` у `package.json`, якщо вони досі мають значення менеджера, керований блок `.gitignore`, керований блок `.gitattributes` і `.opencode/runtime` (`--keep-runtime` його зберігає; `--export-stats <файл>` спершу записує статистику як JSON у новий файл поза `.opencode/runtime`). Керовані файли, змінені локально, залишаються й називаються. Власні ролі, реєстри й профілі, `.opencode/local.json`, `AGENTS.md`, OpenSpec, інші файли проєкту, чужий `opencode.jsonc` і субмодуль не чіпаються ніколи. Запускайте команду рушієм із каталогу менеджера (`<каталог-рушія>`), а не копією, яку команда видаляє. Видалення субмодуля це окремий крок: `git submodule deinit -f <шлях>`, `git rm -f <шлях>`, потім видалити `.git/modules/<шлях>`. Нічого не комітиться. Докладно: [git-integration.md](git-integration.md#видалення).

## Оновлення і відкат

Короткий промпт: `Онови AI Agent Manager у цьому проєкті. Дотримуйся інструкцій за адресою https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/UPDATE.uk.md`. Автоматичного оновлення немає. Оновіть клон (`git fetch --tags`, `git checkout v<нова>`), повторіть `install --from ... --version <нова>` (спершу з `--dry-run`), перегляньте конфлікти, виконайте `validate` і `doctor`. Щоб повернутися, виконайте `ai-agent install --rollback` або перейдіть на старий тег і перевстановіть із `--force`. Порівняйте `standardVersion` і прочитайте [CHANGELOG.md](CHANGELOG.md). Повний опис, у тому числі міграція з 0.1.0: [updating.md](updating.md).

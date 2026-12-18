# Встановлення і підключення

> Призначення: підготувати новий комп'ютер, підключити менеджер до іншого проєкту, оновлювати його й відкотити.

Огляд: [README.md](README.md). Команди: [commands.md](commands.md).

## Вимоги

| Що       | Версія / примітка                                                                  |
| -------- | ---------------------------------------------------------------------------------- |
| Node.js  | 20 або новіший (`doctor` попереджає про старішу)                                   |
| Git      | будь-яка актуальна; `doctor` перевіряє ігнорування файлів через `git check-ignore` |
| OpenCode | 1.x; перевірено на 1.18.3                                                          |
| npm      | не обов'язково: `node scripts/ai/ai-agent.mjs` працює без нього                    |

Менеджер не має залежностей і не потребує `npm install` (потрібен лише для лінтера й форматера репозиторію).

## Новий комп'ютер

### Windows через WSL

OpenCode у цьому середовищі працює всередині WSL. Обгортка `C:\Tools\bin\opencode.bat` містить:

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

Підтримуваний спосіб: `install --from` із локального клону цього репозиторію на потрібному релізному тезі. Команду запускають із каталогу проєкту.

```powershell
git clone --branch v0.1.0 --depth 1 https://github.com/anatoliWeb/ai-agent-manager.git ../ai-agent-manager
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.1.0 --dry-run
node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version 0.1.0
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
```

- `--root <проєкт>` вибирає проєкт-господар. `--from` можна пропустити, якщо рушій запущено з клону.
- `--version` відмовляє, якщо версія в маніфесті клону інша: так версію фіксують.
- `--dry-run` друкує план і нічого не змінює. `--no-setup` пропускає звичайне налаштування після копіювання. `--with-tests` додатково ставить `tests/ai/**` як керовані файли.

Класи файлів:

| Клас              | Файли                                                           | Поведінка                                                                                                                                 |
| ----------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Рушій (керований) | `scripts/ai/**`, `.opencode/plugins/**`                         | копіюється й оновлюється; якщо проєкт його змінив, файл не перезаписується (конфлікт, код 1); `--force` перезаписує після резервної копії |
| Насіння           | `.opencode/config/`, `.opencode/profiles/`, `.opencode/agents/` | копіюється лише за відсутності; змінена копія зберігається; незмінена оновлюється                                                         |
| Файли проєкту     | власні ролі й профілі, `.opencode/local.json`                   | не змінюються ніколи                                                                                                                      |

- Lock-файл `.opencode/ai-agent-manager.lock.json` (закомітьте його) фіксує версію, коміт, ref, remote і sha256 кожного встановленого файла.
- Перед будь-якою зміною створюється резервна копія в `.opencode/runtime/backups/<UTC-мітка>/` (зберігаються 5 найновіших); `ai-agent install --rollback [--backup <мітка>]` відновлює її.
- Друга копія плагіна в `.opencode/plugins/` відхиляється (код 2). Повторний запуск нічого не змінює.
- Після копіювання виконується звичайне налаштування: керований блок `.gitignore`, скрипт `ai-agent` у `package.json`, згенерована конфігурація OpenCode.
- `ai-agent version` друкує встановлену версію, джерело з lock-файла і кількість локально змінених керованих файлів.
- Рушій у проєкті не редагують: зміни вносять у репозиторій менеджера.

Потім підлаштуйте під проєкт:

1. `.opencode/config/agents.json`: залиште потрібні ролі, решту позначте `"active": false` із `coveredBy`.
2. `.opencode/profiles/*.json`: кожен профіль мусить мати псевдонім для кожної активної ролі (інакше `validate` дає помилку).
3. `.opencode/config/models.json`: актуальні моделі ваших підписок (`ai-agent models --check`).
4. Файли ролей: тексти посилаються на `AGENTS.md` проєкту; перевірте, що такий файл є або змініть посилання. У файлах ролей не можна називати моделі.
5. Якщо проєкт перевіряє `scripts/` лінтером чи форматером, додайте `scripts/ai/` у правила за потреби.

Корінь проєкту менеджер визначає так: `AI_AGENT_ROOT`, потім пошук угору від поточного каталогу файла `.opencode/config/defaults.json`, інакше розташування скрипта.

## Оновлення і відкат

Автоматичного оновлення немає. Оновіть клон (`git fetch --tags`, `git checkout v<нова>`), повторіть `install --from ... --version <нова>` (спершу з `--dry-run`), перегляньте конфлікти, виконайте `validate` і `doctor`. Щоб повернутися, виконайте `ai-agent install --rollback` або перейдіть на старий тег і перевстановіть із `--force`. Порівняйте `standardVersion` і прочитайте [CHANGELOG.md](CHANGELOG.md). Англомовна версія: [updating.md](../updating.md).

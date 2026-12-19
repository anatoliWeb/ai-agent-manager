[English](README.md) | Українська

<p align="center"><img src="docs/assets/logo.svg" width="96" alt="AI Agent Manager logo"></p>

# ai-agent-manager

ai-agent-manager це інструмент для [OpenCode](https://opencode.ai) на Node.js (ESM) без залежностей. Він додає до OpenCode ролі агентів, профілі, перемикання провайдерів при збої, відновлення сесій, ліміти агентів, блокування файлів, статистику використання, аналітику задач, необов'язковий AI Advisor і необов'язкову локальну вебпанель.

Менеджер не залежить від вендора. Провайдери, моделі, профілі й ролі це файли даних. GPT і Claude лише поточні початкові записи. Джерело доступних провайдерів, моделей і їхніх метаданих це OpenCode. Менеджер нічого з цього не вигадує й не веде обліку вартості чи підписок.

Реліз: 0.2.5. Ліцензія: [MIT](LICENSE), copyright (c) 2026 anatoliWeb. Ліцензії третіх сторін: [docs/uk/license.md](docs/uk/license.md).

## Швидкий старт

Відкрийте OpenCode (або іншого AI-агента для коду) у вашому проєкті й вставте один із цих промптів.

Встановлення:

```text
Встанови AI Agent Manager у цей проєкт. Дотримуйся інструкцій за адресою https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/INSTALL.uk.md
```

Оновлення:

```text
Онови AI Agent Manager у цьому проєкті. Дотримуйся інструкцій за адресою https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/UPDATE.uk.md
```

Видалення:

```text
Видали AI Agent Manager із цього проєкту. Дотримуйся інструкцій за адресою https://raw.githubusercontent.com/anatoliWeb/ai-agent-manager/main/prompts/REMOVE.uk.md
```

Промпт встановлення рекомендує режим Git-субмодуля: проєкт відстежує `.gitmodules`, зафіксований коміт субмодуля, lock-файл, малий bootstrap, однорядковий launcher плагіна й власні ролі, конфігурацію та профілі. Копії `scripts/ai` і `tests/ai` у ньому немає: рушій працює із субмодуля.

Короткий промпт лише вказує агентові на інструкції в гілці `main`. Агент усе одно перевіряє джерело, показує свій план, питає перед будь-якою зміною й встановлює чи оновлює менеджер лише із закріпленого стабільного тега релізу (анотований тег `vMAJOR.MINOR.PATCH`, досяжний з `main`, версія маніфесту якого дорівнює тегу).

Інструкції в `main` можуть змінюватися між релізами, тож прочитайте файл промпта, якщо хочете точно знати, що робитиме агент. Код самого менеджера ніколи не береться з `main`: він береться з тега, який агент перевірив і показує вам. Довгі ручні команди лежать у розділі [Підключення до проєкту](#підключення-до-проєкту).

## Вимоги

- Node.js 20 або новіший.
- OpenCode 1.x. Перевірено на 1.18.3. Адаптер для OpenCode V1 лежить у `scripts/ai/lib/adapter`. OpenCode Desktop і CLI 2.x не підтримуються: адаптера немає, і менеджер відмовляє їм точним повідомленням ([docs/uk/opencode-compatibility.md](docs/uk/opencode-compatibility.md)).
- Git (потрібен `doctor`, промпту відновлення й закріпленій Git-інтеграції).
- Інструменти мають існувати в середовищі, яке виконує OpenCode, а не лише на робочому столі: Git, Node.js 20 або новіший, Bash і менеджер пакетів із lock-файлу проєкту. У WSL це Linux-дистрибутив: Windows `git.exe` і `node.exe` не рахуються. `ai-agent preflight` перевіряє це й запускається перед кожним supervised `run` та `resume` ([docs/uk/installation.md](docs/uk/installation.md#вимоги)).
- Менеджер не має залежностей часу виконання. `npm install` потрібен лише для перевірок лінтера й форматера.

## Запуск із репозиторію менеджера

Виконайте це в репозиторії, що містить менеджер (про інший проєкт див. [Підключення до проєкту](#підключення-до-проєкту)).

```powershell
opencode --version
opencode providers login openai
opencode providers login anthropic
node scripts/ai/ai-agent.mjs doctor
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs use hybrid
node scripts/ai/ai-agent.mjs run
```

`npm run ai-agent -- <команда>` це та сама точка входу. Входьте лише до тих провайдерів, якими користуєтеся; з одним провайдером оберіть `gpt-only` або `claude-only` замість `hybrid`.

Команди: `status`, `profiles`, `agents`, `models`, `providers`, `doctor`, `validate`, `use`, `provider enable|disable`, `assign`, `apply`, `config`, `task`, `analytics`, `advisor`, `web`, `git`, `install`, `uninstall`, `run`, `resume`, `mark`, `marked`, `slots`, `stats` (разом зі `stats export`), `version`. Докладно: [docs/uk/commands.md](docs/uk/commands.md). Приклади: [docs/uk/examples.md](docs/uk/examples.md).

## Режими

Режим задає `AI_AGENT_MODE` або `"mode"` у `.opencode/local.json`. `ai-agent status` друкує активний режим.

| Режим           | Що робить `ai-agent run`                                                                                         | Перемикання при збої                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `lite` (типово) | Запускає звичайний інтерактивний OpenCode. Додаткового процесу немає.                                            | Плагін записує збої. Нове призначення діє при наступному запуску.                     |
| `supervised`    | Запускає власний `opencode serve` на loopback-адресі на час одного запуску, надсилає промпт і стежить за сесією. | Автоматичне перемикання на іншого дозволеного провайдера в тій самій сесії; `resume`. |

## Профілі

Профіль відображає кожну роль на псевдонім моделі й перелічує дозволених провайдерів та правило перемикання. Вбудовані профілі: `hybrid` (типово), `gpt-only`, `claude-only`, `economy`, `quality`. Вони лежать у `.opencode/profiles/`. Змінити профіль: `ai-agent use <профіль>`. Типовий профіль `hybrid` використовує три рівні моделей: strong лише для архітектури, аудиту безпеки й незалежного рев'ю; standard для координації, планування й реалізації; economy для досліджень, тестів, конфігурації, документів і Git. Запасний перехід спершу пробує сусідній псевдонім того самого провайдера й рівня, потім іншого провайдера на тому самому рівні, потім нижчий рівень і ніколи сильніший. Сильніша модель береться лише на вимогу (`ai-agent run --escalate РОЛЬ`); координатор лише рекомендує її, а ви підтверджуєте. Статистики використання, яка порівнює моделі, поки немає, тож економії ніхто не обіцяє; аналітика й AI Advisor уточнять рівні, коли набереться достатньо вирішених задач. Рівні, таблиці ролей і порядок запасних варіантів, а також який профіль підходить до яких провайдерів: [docs/uk/models-and-profiles.md](docs/uk/models-and-profiles.md).

## Шари налаштувань

Кожне налаштування розв'язується з цих шарів; пізніший сильніший:

1. вбудовані значення;
2. типові значення проєкту `.opencode/config/defaults.json`;
3. `.opencode/local.json` (цей комп'ютер, ігнорується Git);
4. змінні середовища `AI_*`;
5. перевизначення користувача: блок `overrides` у `.opencode/local.json`, який пишуть лише `ai-agent config set` і вебпанель.

Стан часу виконання в `.opencode/runtime/` ніколи не є джерелом налаштувань. `ai-agent config list` друкує кожен ключ, який змінює користувач, зі значенням і джерелом та позначає ключ, який змінна середовища блокує вимкненим. Шари, таблиця ключів і всі змінні середовища описані в [docs/uk/configuration.md](docs/uk/configuration.md). [.env.example](.env.example) це шаблон; менеджер не читає файли `.env`.

## Мови

Англійська й українська. Мова виводу команд: `AI_LANG` (`auto`, `en`, `uk`), потім налаштування `language`, потім `LC_ALL`, `LC_MESSAGES`, `LANG`, потім англійська. Вебпанель має перемикач мови в заголовку. Вивід `--json`, імена полів, імена змінних і файлів не перекладаються ніколи. Документація: англійською в `README.md` і `docs/`, українською в [README.uk.md](README.uk.md) і `docs/uk/`.

## Ліміти агентів і блокування файлів

- `AI_MAX_AGENTS` (1-10, типово 5) обмежує активних агентів. Він рахує всіх активних агентів усіх процесів OpenCode репозиторію, разом із координатором. Зайві субагенти чекають у черзі до `AI_AGENT_QUEUE_SECONDS` (типово 300).
- Координатори, запущені користувачем, проходять завжди. Тому кілька координаторів можуть перевищити ліміт. Глобальний ліміт це запланована задача.
- Блокування файлів (`AI_FILE_LEASES`, типово ввімкнено) не дають двом агентам редагувати той самий файл. Блокування триває `AI_LEASE_SECONDS` (типово 900) без активності. Вони захищають `edit`, `write` і `apply_patch`, але не `bash`.
- `ai-agent slots` показує активних агентів, чергу й блокування.

## Статистика

Статистика типово ввімкнена. `AI_STATS=0` (або `ai-agent config set stats.enabled false`) зупиняє нові записи. Записи йдуть у `.opencode/runtime/stats.jsonl`.

- Записується: час, вид (`message`, `retry`, `error`, `switch`), назва каталогу проєкту, id сесій, агент, провайдер, модель, лічильники токенів, тривалість, номер повтору, клас і статус помилки, пара моделей перемикання й, для supervised-запуску, id задачі. Запис, що має id повідомлення, рахується один раз.
- Не записується ніколи: вартість, промпти, відповіді, заголовки, вміст файлів. Текстові поля редагуються від секретів і обрізаються до 120 символів.
- Обмеження: `AI_STATS_RETENTION_DAYS` (типово 30) і `AI_STATS_MAX_MB` (типово 5).
- Читання: `ai-agent stats [--since 7d] [--by agent]`. `ai-agent stats export --format json|csv` пише у стандартний вивід. `stats prune` і `stats clear --yes` видаляють записи.

Докладно: [docs/uk/statistics.md](docs/uk/statistics.md).

## Аналітика задач і AI Advisor

Завершена відповідь AI це ще не успішна задача. Аналітика зараховує задачу як прийняту, відхилену або невдалу лише тоді, коли ви це кажете командами `ai-agent task begin|accept|reject|fail|abandon|test|review`. `ai-agent analytics` показує частку успіху, токени, час, повтори й збої за моделлю, агентом чи провайдером і друкує «Not enough data» («Недостатньо даних»), поки вибірка менша за мінімум (типово 5 вирішених задач). `ai-agent analytics recommend` і `analytics simulate` детерміновані: без виклику AI й без обліку вартості. Див. [docs/uk/analytics.md](docs/uk/analytics.md).

AI Advisor необов'язковий і типово вимкнений (`advisor.enabled`). Він ніколи не працює у фоні. На ваш запит він надсилає зведені числа (ніколи код, промпти чи відповіді) моделі, яку перелічує OpenCode і яку дозволяє активний профіль, і перетворює відповідь на пропозицію. Кожну пропозицію переглядають, підтверджують через `--yes`, застосовують тим самим кодом, що й `ai-agent assign`, і можна відкотити. Див. [docs/uk/advisor.md](docs/uk/advisor.md).

Межі: один екземпляр менеджера обслуговує один проєкт, центральної панелі для кількох проєктів немає, нічого не оптимізується автоматично, а кожна рекомендація це пропозиція, яку підтверджуєте ви.

## Вебпанель

Необов'язкова локальна вебпанель показує огляд, агентів, профілі, статистику, сесії й чергу та налаштування. Типово вона вимкнена.

```powershell
node scripts/ai/ai-agent.mjs config set web.enabled true
node scripts/ai/ai-agent.mjs web start
node scripts/ai/ai-agent.mjs web status
node scripts/ai/ai-agent.mjs web stop
```

Панель слухає лише loopback-адресу (типовий порт 8095; коли він зайнятий, береться наступний вільний). Кожен запис потребує токена запуску, і жоден ендпоінт не повертає секретів, промптів чи вмісту файлів. npm-залежностей немає; бібліотека графіків постачається з повідомленням про ліцензію. Сторінки оновлюються наживо через Server-Sent Events (показники, рядки й графіки оновлюються на місці, фільтри та незбережені налаштування зберігаються, є резервне опитування та індикатор з'єднання). Докладно: [docs/uk/web-panel.md](docs/uk/web-panel.md).

## Підключення до проєкту

Основний шлях це [Швидкий старт](#швидкий-старт): короткий промпт, що вказує AI-агентові на повні інструкції. Файли інструкцій не залежать від назви проєкту, операційної системи й абсолютних шляхів:

| Дія          | Англійською                                    | Українською                                    |
| ------------ | ---------------------------------------------- | ---------------------------------------------- |
| Встановлення | [prompts/INSTALL.en.md](prompts/INSTALL.en.md) | [prompts/INSTALL.uk.md](prompts/INSTALL.uk.md) |
| Оновлення    | [prompts/UPDATE.en.md](prompts/UPDATE.en.md)   | [prompts/UPDATE.uk.md](prompts/UPDATE.uk.md)   |
| Видалення    | [prompts/REMOVE.en.md](prompts/REMOVE.en.md)   | [prompts/REMOVE.uk.md](prompts/REMOVE.uk.md)   |

Інструкції встановлення рекомендують режим Git-субмодуля (`submodule`, без копії рушія): агент знаходить найновіший стабільний тег, перевіряє його, додає менеджер як субмодуль (типовий шлях `tools/ai-agent-manager`), переходить на тег, робить пробний запуск, встановлює, перевіряє, які провайдери й моделі реально існують, пропонує профіль і перевіряє стан Git. Тоді господар комітить `.gitmodules`, вказівник субмодуля (зафіксований коміт), lock-файл, bootstrap, однорядковий launcher плагіна `.opencode/plugins/ai-agent-manager.js` і власні `.opencode/agents`, `.opencode/config` та `.opencode/profiles`. `scripts/ai` і `tests/ai` у господаря не копіюються; тести менеджера виконуються всередині субмодуля.

Вручну, з каталогу проєкту. `--root` вибирає проєкт-господар, `--from` вказує на субмодуль (або інший локальний клон) цього репозиторію, а `--version` відмовляє, якщо версія в маніфесті клону інша. Це звичайні виклики `node` і `git`, тож вони не залежать від npm, pnpm чи yarn.

```powershell
git submodule add https://github.com/anatoliWeb/ai-agent-manager.git tools/ai-agent-manager
git -C tools/ai-agent-manager checkout --detach v0.2.5
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.5 --dry-run
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from tools/ai-agent-manager --version 0.2.5
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . doctor
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . validate
node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root . git status
```

Замість `v0.2.5` і `0.2.5` підставте тег релізу, який встановлюєте. Якщо в господаря є `package.json`, встановлювач додає скрипти `ai-agent` (`node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root .`) і `ai:prepare`; запускайте їх своїм менеджером пакетів, наприклад `npm run ai-agent -- doctor` або `pnpm ai-agent doctor`. Без `package.json` він пропускає скрипти й ніколи не створює цей файл.

Господар, що вже працює в режимі `pinned` або `vendored`, переходить на режим субмодуля командою `install --from tools/ai-agent-manager --version <x.y.z> --git-mode submodule`: спершу пробний запуск, потім `--yes` (вона робить резервну копію, видаляє копії рушія, нічого не комітить, а `install --rollback` її скасовує). Докладно: [docs/uk/git-integration.md](docs/uk/git-integration.md#міграція-господаря-pinned-або-vendored).

Без субмодуля (господар не є Git-репозиторієм або не хоче субмодуля) клонуйте репозиторій поруч із проєктом і вказуйте цей каталог у `--from`; це встановлює в режимах копіювання, описаних нижче. Перш ніж довіряти тегу, перевірте, що він анотований, досяжний з `origin/main` і що версія в його `scripts/ai/manifest.json` дорівнює тегу; точні команди є у файлах інструкцій.

Що робить `install` у режимах копіювання (`pinned`, `vendored`; у режимі субмодуля з рушія нічого не копіюється):

- Файли рушія (`scripts/ai/**`, `.opencode/plugins/**`) керовані. Їх копіюють і оновлюють. Файл, який змінив проєкт, не перезаписується ніколи: його показано як конфлікт, і команда завершується кодом 1. `--force` перезаписує після резервної копії.
- Насіннєві файли (`.opencode/config/`, `.opencode/profiles/`, `.opencode/agents/`) копіюються лише за відсутності. Змінена копія зберігається. Незмінена оновлюється.
- `--with-tests` додатково ставить `tests/ai/**` як керовані файли.
- Файли проєкту (власні ролі, власні профілі, `.opencode/local.json`) не змінюються ніколи.
- `.opencode/ai-agent-manager.lock.json` фіксує версію, коміт, ref, remote, режим Git і sha256 кожного встановленого файла. Закомітьте його.
- Друга копія плагіна в `.opencode/plugins/` відхиляється (код 2). Повторний запуск нічого не змінює.
- Після копіювання виконується звичайне налаштування: керований блок `.gitignore`, скрипт `ai-agent` у `package.json`, згенерована конфігурація OpenCode. `--no-setup` його пропускає.

`ai-agent version` друкує встановлену версію, джерело з lock-файла й кількість локально змінених керованих файлів.

### Режими Git

`submodule` (рекомендований, див. вище), `pinned` і `vendored` це альтернативи; один проєкт використовує один режим, а встановлювач відмовляє в режимі копіювання поруч із зареєстрованим субмодулем. Режим це поле `gitMode` lock-файла.

Проєкт без lock-файла й без зареєстрованого субмодуля встановлюється в режимі `pinned`. Проєкт комітить lock-файл, bootstrap `.opencode/ai-agent-bootstrap.mjs` і власні ролі, налаштування та файли OpenSpec. Рушій (`scripts/ai/**` і плагін) та згенеровані файли відновлюються із закріпленої версії й ігноруються Git. Проєкт, встановлений версією 0.1.0, лишається в режимі `vendored` (рушій відстежується), доки ви не виконаєте `ai-agent git untrack --yes` (перехід на `pinned`) або не перейдете на режим субмодуля.

```powershell
node scripts/ai/ai-agent.mjs git status
node .opencode/ai-agent-bootstrap.mjs
```

`git status` перелічує файли менеджера за класами зі станом Git. На новому комп'ютері після клонування проєкту в режимі `pinned` виконайте `node .opencode/ai-agent-bootstrap.mjs` (або `npm run ai:prepare`). Перед записом bootstrap перевіряє закріплений коміт, версію й контрольні суми, ніколи не завантажує «останню» версію й не ставить Git-хуків. Докладно: [docs/uk/git-integration.md](docs/uk/git-integration.md).

## Оновлення й відкат

Автоматичного оновлення немає. Оновіть клон, перейдіть на новий тег, виконайте `install` з `--version <нова>` і перегляньте конфлікти. Щоб повернутися, виконайте `install --rollback [--backup <мітка>]`. Резервна копія пишеться в `.opencode/runtime/backups/<UTC-мітка>/` перед кожною зміною, зберігаються 5 найновіших. Перехід із версії 0.1.0, перемикання на режим `pinned` і нове типове значення статистики описані в [docs/uk/updating.md](docs/uk/updating.md).

## Безпека

- Менеджер не зберігає секретів. Логіни провайдерів лишаються в OpenCode.
- Supervised-сервер слухає лише loopback-адресу. Не-loopback адреса відхиляється, якщо тест не задав `AI_OPENCODE_ALLOW_REMOTE_BIND=1`.
- Вебпанель слухає лише loopback-адресу, перевіряє заголовок `Host`, потребує токена для кожного запису й не повертає секретів, промптів чи вмісту файлів. Токен захищає від інших вебсторінок і DNS rebinding, а не від іншого облікового запису операційної системи на тому самому комп'ютері: панель це локальний інструмент для одного користувача.
- AI Advisor надсилає лише зведені числа, лише з вашої дії, і запускає модель у порожньому каталозі зі справжніми глобальними провайдерами й авторизацією OpenCode. Без інструментів вона лишається завдяки окремому для кожного запуску агентові з забороненими всіма дозволами, вбудованій конфігурації із забороною на верхньому рівні, MCP-серверам, вимкненим за іменем, і вимкненій конфігурації проєкту; ваш глобальний `AGENTS.md` усе ще потрапляє до моделі ([docs/uk/advisor.md](docs/uk/advisor.md)).
- Bootstrap перевіряє коміт і контрольні суми, перш ніж записати файл.
- Файли в `.opencode/runtime/` і `.opencode/local.json` локальні й не мають потрапляти в коміт.
- Докладно: [docs/uk/security.md](docs/uk/security.md).

## Тести

```powershell
npm test
$env:AI_INTEGRATION = "1"; npm run test:integration
```

- `npm test` запускає юніт-тести (`tests/ai/*.test.mjs`). Вони працюють на тимчасових копіях реєстрів і fake-серверах, без мережі й облікових записів.
- Інтеграційні тести запускають справжній OpenCode проти локального mock-провайдера. Без `AI_INTEGRATION=1` їх пропускають.
- Перевірено: Windows-господар з OpenCode 1.18.3 у WSL Debian; юніт-тести з fake-серверами; справжній OpenCode проти локального mock-провайдера; плагін, запуск lite і supervised-запуски; в інтерактивному TUI 1.18.3 (псевдотермінал) плагін завантажується, пише статистику й реєструє слоти, а хук lease працює. Матриця й метод: [docs/uk/opencode-compatibility.md](docs/uk/opencode-compatibility.md).
- Не перевірено: реальні платні запити провайдерів (для релізних тестів жодного не робили), native Linux і macOS, конфлікт lease, черга слотів і запит дозволу всередині сесії TUI, OpenCode Desktop і CLI 2.x (не підтримуються).

Таблиці доказів і перелік тестових файлів: [docs/uk/verification.md](docs/uk/verification.md) і [docs/uk/testing.md](docs/uk/testing.md); короткий англомовний огляд: [docs/testing.md](docs/testing.md).

## Обмеження

- Native Linux і macOS не тестувалися. В інтерактивному TUI перевірено лише завантаження плагіна (статистика, реєстрація слотів, хук lease); конфлікт lease, черга слотів і запит дозволу всередині сесії TUI не перевірялися.
- Глобального ліміту для кількох координаторів немає.
- Завислу команду оболонки, запущену самим OpenCode, не виявляє.
- Блокування файлів не охоплюють `bash`.
- Підтримка OpenCode: лише 1.x. Її перевірено на 1.18.3 (CLI у WSL; плагін, запуски lite і supervised; завантаження плагіна в TUI). OpenCode Desktop і CLI 2.x НЕ підтримуються: адаптера немає, і менеджер відмовляє їм точним повідомленням (перевірено на 2.5.1). 2.x читає лише `AGENTS.md` проєкту, `instructions`, файли ролей і конфігурацію з `apply --force`; плагін, статистика, слоти й lease там не працюють ([docs/uk/opencode-compatibility.md](docs/uk/opencode-compatibility.md)).
- Один екземпляр менеджера обслуговує один проєкт. Центральної панелі для кількох проєктів і спільної статистики між проєктами немає.
- Нічого не оптимізується автоматично. Рекомендації аналітики й AI Advisor це пропозиції; нічого не змінюється без вашого підтвердження. Адаптивної маршрутизації й бібліотеки економії токенів немає, і в цьому релізі їх не планують.
- Вебпанель це локальний інструмент для одного користувача: її токен не захищає від іншого облікового запису операційної системи на тому самому комп'ютері ([docs/uk/security.md](docs/uk/security.md#вебпанель)).
- `opencode models` і `opencode providers list` можуть працювати повільно; команди, що їх викликають (`doctor`, `models --check`, `providers --check`, advisor), на них чекають.
- Режим `pinned` потребує Git і мережі (або кешу, субмодуля чи `--from`) на новому комп'ютері.
- У режимах копіювання (`pinned`, `vendored`) рушій лежить у `scripts/ai/`, а плагін у `.opencode/plugins/` проєкту. У режимі субмодуля рушій лежить у субмодулі, а `.opencode/plugins/ai-agent-manager.js` це launcher.

Відкриті й заплановані задачі зі станом кожної: [openspec/changes/roadmap-after-v0-1/tasks.md](openspec/changes/roadmap-after-v0-1/tasks.md). Вимоги OpenSpec лежать у [openspec/specs](openspec/specs); історія зміни, що створила менеджер, у [docs/history](docs/history).

## Документація

- [docs/uk/README.md](docs/uk/README.md): повна документація українською (індекс).
- [docs/uk/installation.md](docs/uk/installation.md), [docs/uk/configuration.md](docs/uk/configuration.md), [docs/uk/updating.md](docs/uk/updating.md), [docs/uk/git-integration.md](docs/uk/git-integration.md), [docs/uk/commands.md](docs/uk/commands.md), [docs/uk/models-and-profiles.md](docs/uk/models-and-profiles.md), [docs/uk/statistics.md](docs/uk/statistics.md), [docs/uk/analytics.md](docs/uk/analytics.md), [docs/uk/advisor.md](docs/uk/advisor.md), [docs/uk/web-panel.md](docs/uk/web-panel.md), [docs/uk/architecture.md](docs/uk/architecture.md), [docs/uk/troubleshooting.md](docs/uk/troubleshooting.md), [docs/uk/security.md](docs/uk/security.md), [docs/uk/opencode-compatibility.md](docs/uk/opencode-compatibility.md), [docs/uk/examples.md](docs/uk/examples.md), [docs/uk/license.md](docs/uk/license.md), [docs/uk/testing.md](docs/uk/testing.md).
- [docs/README.md](docs/README.md): індекс англійською.
- [prompts/INSTALL.uk.md](prompts/INSTALL.uk.md), [prompts/UPDATE.uk.md](prompts/UPDATE.uk.md), [prompts/REMOVE.uk.md](prompts/REMOVE.uk.md) та їхні англійські пари `*.en.md`: інструкції для AI-агента.
- [CHANGELOG.md](CHANGELOG.md), [docs/uk/CHANGELOG.md](docs/uk/CHANGELOG.md), [.env.example](.env.example).

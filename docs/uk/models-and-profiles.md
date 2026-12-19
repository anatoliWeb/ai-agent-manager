# Моделі та профілі

English: [../models-and-profiles.md](../models-and-profiles.md)

> Призначення: пояснити реєстр псевдонімів моделей, п'ять базових профілів, правила заміни моделі й додавання профілю.

Ролі: [roles.md](roles.md). Архітектура вибору моделі: [architecture.md](architecture.md).

## Псевдоніми моделей

Джерело: `.opencode/config/models.json`. Профілі й ролі посилаються лише на псевдоніми. Порядок рівнів (`tierOrder`): `strong`, `standard`, `economy`.

| Псевдонім         | Логічний провайдер -> id OpenCode | Модель              | Рівень   | Варіанти                            | Типовий варіант |
| ----------------- | --------------------------------- | ------------------- | -------- | ----------------------------------- | --------------- |
| `gpt-strong`      | `gpt` -> `openai`                 | `gpt-6.3-astra`     | strong   | low, medium, high, xhigh, max       | high            |
| `gpt-standard`    | `gpt` -> `openai`                 | `gpt-6.1-terra`     | standard | none, low, medium, high, xhigh, max | medium          |
| `gpt-economy`     | `gpt` -> `openai`                 | `gpt-5.6-luna`      | economy  | none, low, medium, high, xhigh, max | low             |
| `gpt-mini`        | `gpt` -> `openai`                 | `gpt-5.4-mini`      | economy  | none, low, medium, high, xhigh      | low             |
| `claude-strong`   | `claude` -> `anthropic`           | `claude-opus-5-5`   | strong   | low, medium, high, xhigh, max       | high            |
| `claude-standard` | `claude` -> `anthropic`           | `claude-sonnet-5-5` | standard | low, medium, high, xhigh, max       | medium          |
| `claude-economy`  | `claude` -> `anthropic`           | `claude-haiku-5-5`  | economy  | high, max                           | high            |

Повний id для OpenCode це `<id провайдера>/<модель>`, наприклад `openai/gpt-6.3-astra`. Поле `defaultVariant` потрапляє в `agent.<id>.variant` згенерованої конфігурації. Id перевірено за `opencode models` 2026-12-19; `ai-agent models --check` повторює цю перевірку на вашому комп'ютері.

`gpt-economy` і `gpt-mini` це два псевдоніми одного провайдера й одного рівня. Перший у `models.json` (`gpt-economy`) є ціллю запасного переходу з іншого рівня чи від іншого провайдера; `gpt-mini` береться, коли його називає профіль чи призначення, і як сусід `gpt-economy` (див. [Порядок запасних варіантів](#порядок-запасних-варіантів)).

## Рівні моделей

Базові профілі використовують три рівні (tier). Рівень ролі це найдешевший, що підходить до її звичайної роботи:

| Рівень     | Моделі                                             | Ролі, що його використовують у профілі `hybrid`   |
| ---------- | -------------------------------------------------- | ------------------------------------------------- |
| `strong`   | `gpt-6.3-astra`, `claude-opus-5-5`                 | архітектура, аудит безпеки й незалежне рев'ю      |
| `standard` | `gpt-6.1-terra`, `claude-sonnet-5-5`               | координація, планування й реалізація              |
| `economy`  | `gpt-5.6-luna`, `gpt-5.4-mini`, `claude-haiku-5-5` | дослідження, тести, конфігурація, документи й Git |

Правило одним рядком: strong лише для архітектури, аудиту безпеки й незалежного рев'ю; standard для координації, планування й реалізації; economy для досліджень, тестів, конфігурації, документів і Git. У `hybrid` це: strong для `architect`, `security` і `reviewer`; standard для `orchestrator`, `planner`, `developer`, `frontend` і `backend`; economy для `researcher`, `qa`, `devops`, `documentation`, `openspec-manager` і `git-manager` (дві останні відповідають документам і Git). Інші профілі зсувають окремі ролі вгору чи вниз, див. [матрицю](#матриця-роль-x-профіль).

Звідки береться порядок:

- Claude: OpenCode показує ціну за мільйон токенів для цих моделей, і порядок рівнів іде за нею: Haiku 5.5 0.1 вхід і 0.5 вихід, Sonnet 5.5 2 і 10, Opus 5.5 4 і 20 (за станом на 2026-12-19). Це лише джерело порядку Claude: менеджер не записує вартість і не обіцяє економії.
- GPT: OpenCode не показує ціни для цих моделей (їх використовують через вхід OAuth). Віднесення `gpt-5.6-luna` і `gpt-5.4-mini` до economy, `gpt-6.1-terra` до standard і `gpt-6.3-astra` до strong це вибір базових файлів, а не значення, виведене з показаної ціни.

Статистики використання, яка порівнює моделі однієї ролі, поки немає (аналітика пише «Not enough data»), тож рівні це відправна точка, і жодного відсотка економії ніде не наведено. Коли набереться достатньо вирішених задач, рекомендації аналітики й AI Advisor ([analytics.md](analytics.md), [advisor.md](advisor.md)) уточнять рівні; вони лишаються пропозиціями, які ви підтверджуєте.

## Профілі

Джерело: `.opencode/profiles/<name>.json`. Усі профілі, крім `quality`, мають блок `escalation` (сильніший псевдонім для окремих ролей, що використовується лише на вимогу, див. [Підвищення на вимогу](#підвищення-на-вимогу)); у `quality` його немає, бо її ролі вже використовують рівень strong там, де це важливо.

| Профіль       | Дозволені провайдери | failover | crossProvider | downgrade | Незалежний огляд |
| ------------- | -------------------- | -------- | ------------- | --------- | ---------------- |
| `hybrid`      | gpt, claude          | switch   | так           | так       | так              |
| `gpt-only`    | gpt                  | pause    | ні            | так       | ні               |
| `claude-only` | claude               | pause    | ні            | так       | ні               |
| `economy`     | gpt, claude          | switch   | так           | так       | так              |
| `quality`     | gpt, claude          | switch   | так           | так       | так              |

Профіль за замовчуванням: `hybrid` (`defaults.json`). Власний профіль це новий JSON-файл у `.opencode/profiles/`, зміни коду не потрібні.

### Який профіль обрати

Менеджер не припускає, що GPT чи Claude існують: профіль обирають за провайдерами, які реально підключені до OpenCode.

1. `ai-agent providers --check` показує підключених провайдерів (`підключено` або `не підключено`), `ai-agent models --check` показує, чи є моделі реєстру в `opencode models`.
2. `hybrid`, `economy` і `quality` потребують двох дозволених провайдерів; `gpt-only` і `claude-only` потребують одного. Профіль зі своїми провайдерами складають за розділом «Як додати власний профіль».
3. `economy` бере рівень economy майже скрізь, а standard для координації, дизайну, рев'ю й аудиту; `quality` бере strong для координації, архітектури, основної реалізації, безпеки й рев'ю; `hybrid` іде за правилом із [Рівні моделей](#рівні-моделей) і лишається профілем за замовчуванням.
4. `ai-agent profiles` друкує профілі, `ai-agent use <профіль>` застосовує вибраний. Промпт [../../prompts/INSTALL.uk.md](../../prompts/INSTALL.uk.md) пропонує профіль так само й застосовує його лише після підтвердження користувача.

## Матриця роль x профіль

Таблиця складена з файлів `.opencode/profiles/*.json` (поле `roles`).

Таблиця показує псевдоніми версії 0.2.4 (базові значення після перебалансування рівнів). Вона складена з файлів `.opencode/profiles/*.json` (поле `roles`).

| Роль               | hybrid          | economy         | quality         | gpt-only     | claude-only     |
| ------------------ | --------------- | --------------- | --------------- | ------------ | --------------- |
| `orchestrator`     | gpt-standard    | gpt-standard    | gpt-strong      | gpt-standard | claude-standard |
| `architect`        | claude-strong   | claude-standard | claude-strong   | gpt-strong   | claude-strong   |
| `planner`          | gpt-standard    | gpt-economy     | gpt-standard    | gpt-standard | claude-standard |
| `developer`        | claude-standard | claude-economy  | claude-strong   | gpt-standard | claude-standard |
| `frontend`         | claude-standard | claude-economy  | claude-standard | gpt-standard | claude-standard |
| `backend`          | gpt-standard    | gpt-economy     | gpt-strong      | gpt-standard | claude-standard |
| `researcher`       | claude-economy  | claude-economy  | claude-standard | gpt-economy  | claude-economy  |
| `reviewer`         | gpt-strong      | gpt-standard    | gpt-strong      | gpt-strong   | claude-strong   |
| `security`         | claude-strong   | claude-standard | claude-strong   | gpt-strong   | claude-strong   |
| `qa`               | gpt-economy     | gpt-economy     | gpt-standard    | gpt-economy  | claude-economy  |
| `documentation`    | gpt-economy     | gpt-economy     | gpt-economy     | gpt-economy  | claude-economy  |
| `git-manager`      | gpt-mini        | gpt-mini        | gpt-mini        | gpt-mini     | claude-economy  |
| `openspec-manager` | gpt-economy     | gpt-economy     | gpt-standard    | gpt-economy  | claude-economy  |
| `devops`           | claude-economy  | claude-economy  | claude-standard | gpt-economy  | claude-economy  |

Кількість ролей за рівнями (14 ролей), до і після:

| Профіль       | strong, до -> після | standard, до -> після | economy, до -> після |
| ------------- | ------------------- | --------------------- | -------------------- |
| `hybrid`      | 5 -> 3              | 7 -> 5                | 2 -> 6               |
| `economy`     | 0 -> 0              | 4 -> 4                | 10 -> 10             |
| `quality`     | 12 -> 6             | 2 -> 6                | 0 -> 2               |
| `gpt-only`    | 5 -> 3              | 7 -> 5                | 2 -> 6               |
| `claude-only` | 5 -> 3              | 7 -> 5                | 2 -> 6               |

В `economy` числа не змінилися, але ролі economy провайдера GPT перейшли з `gpt-5.4-mini` на `gpt-5.6-luna` (`gpt-economy`); лише `git-manager` лишив `gpt-5.4-mini` (`gpt-mini`).

Профіль `hybrid` до і після (колонка «До» це матриця версії 0.2.3):

| Роль               | До                           | Після                        |
| ------------------ | ---------------------------- | ---------------------------- |
| `orchestrator`     | gpt-strong                   | gpt-standard                 |
| `architect`        | claude-strong                | claude-strong                |
| `planner`          | gpt-strong                   | gpt-standard                 |
| `developer`        | claude-standard              | claude-standard              |
| `frontend`         | claude-standard              | claude-standard              |
| `backend`          | gpt-standard                 | gpt-standard                 |
| `researcher`       | claude-standard              | claude-economy               |
| `reviewer`         | gpt-strong                   | gpt-strong                   |
| `security`         | claude-strong                | claude-strong                |
| `qa`               | gpt-standard                 | gpt-economy                  |
| `documentation`    | gpt-economy (`gpt-5.4-mini`) | gpt-economy (`gpt-5.6-luna`) |
| `git-manager`      | gpt-economy (`gpt-5.4-mini`) | gpt-mini (`gpt-5.4-mini`)    |
| `openspec-manager` | gpt-standard                 | gpt-economy                  |
| `devops`           | claude-standard              | claude-economy               |

В інших профілях зміни йдуть за тим самим правилом: ролі `quality`, що виконували рутинну роботу (документи, Git, тести, конфігурація, специфікації, дослідження, код інтерфейсу й планування), перейшли на один рівень нижче, а в `gpt-only` і `claude-only` `orchestrator` та `planner` перейшли зі strong на standard, а дослідження, тести, специфікації й конфігурація зі standard на economy.

Тест `tests/ai/router.test.mjs` («hybrid reproduces the standard matrix» та сусідні) звіряє розв'язання ролей із цими файлами, а `tests/ai/profiles-tiers.test.mjs` перевіряє рівні п'яти профілів: strong лише там, де дозволяє правило, `economy` легший за `hybrid`, а `hybrid` легший за `quality`, жодного кроку вгору в ланцюжку запасних варіантів, підвищення лише до сильнішого рівня, незалежне рев'ю в профілях із двома провайдерами.

## Порядок запасних варіантів

Коли провайдер чи модель недоступні, роль рухається по ланцюжку кандидатів (`candidateChain` у `scripts/ai/lib/router.mjs`). Ланцюжок будується в такому порядку й обрізається до `allowedProviders` профілю:

1. Сусідній псевдонім того самого провайдера й того самого рівня, у порядку `models.json` (у базовому файлі сусідами є лише `gpt-economy` і `gpt-mini`).
2. Інший провайдер на тому самому рівні (коли ввімкнено `crossProvider`).
3. Наступний рівень вниз у того самого провайдера, потім в іншого (коли ввімкнено `downgrade`).
4. Ніколи не сильніший рівень. Менеджер сам ніколи не переводить роль на сильнішу модель; сильніша модель береться лише після явного підвищення.

Ланцюжки, які дає базовий файл (профіль `hybrid`; у `gpt-only` лишаються тільки записи GPT, у `claude-only` тільки Claude):

| Початковий псевдонім | Ланцюжок у `hybrid`                                                                   |
| -------------------- | ------------------------------------------------------------------------------------- |
| `gpt-strong`         | gpt-strong, claude-strong, gpt-standard, gpt-economy, claude-standard, claude-economy |
| `claude-strong`      | claude-strong, gpt-strong, claude-standard, claude-economy, gpt-standard, gpt-economy |
| `gpt-standard`       | gpt-standard, claude-standard, gpt-economy, claude-economy                            |
| `claude-standard`    | claude-standard, gpt-standard, claude-economy, gpt-economy                            |
| `gpt-economy`        | gpt-economy, gpt-mini, claude-economy                                                 |
| `gpt-mini`           | gpt-mini, gpt-economy, claude-economy                                                 |
| `claude-economy`     | claude-economy, gpt-economy                                                           |

У кроці вниз беруться перший псевдонім нижчого рівня для провайдера, тож перехід зі standard чи strong веде до `gpt-economy` і ніколи до `gpt-mini` (`gpt-mini` досягається лише з рівня economy, як сусід). У `gpt-only` ланцюжок `gpt-economy` це gpt-economy, gpt-mini; ланцюжок `claude-economy` у `claude-only` має один запис, тож роль цього рівня стає на паузу, коли Haiku недоступний. Ланцюжки виведено з `candidateChain`; `tests/ai/profiles-tiers.test.mjs` перевіряє ланцюжки `gpt-standard`, `claude-economy`, `gpt-mini` і `gpt-economy`.

## Підвищення на вимогу

Поле `escalation` профілю називає сильніший псевдонім для окремих ролей. Воно діє лише для ролей, які ви перелічили в `--escalate`:

```powershell
node scripts/ai/ai-agent.mjs run --escalate architect,security
```

Те саме через скрипт проєкту: `npm run ai-agent -- run --escalate <роль>`. Координатор (роль `orchestrator`) ніколи сам не перемикає модель і ніколи мовчки не піднімає роль: коли задача складна (дизайн на кілька модулів, зміна, чутлива до безпеки, рев'ю, що двічі не пройшло, незрозуміла першопричина), він лише рекомендує сильнішу модель, називає роль і дає команду, а ви підтверджуєте. Для рутинних правок, документів чи роботи з Git він підвищення не радить.

Підвищення кожного базового профілю (роль і псевдонім, який бере `--escalate`):

| Профіль       | Підвищення                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hybrid`      | `orchestrator`, `planner`, `backend` -> gpt-strong; `developer`, `frontend` -> claude-strong; `researcher`, `devops` -> claude-standard; `qa`, `openspec-manager` -> gpt-standard    |
| `economy`     | `orchestrator`, `reviewer` -> gpt-strong; `architect`, `security` -> claude-strong; `planner`, `backend`, `qa` -> gpt-standard; `developer`, `frontend`, `devops` -> claude-standard |
| `quality`     | немає                                                                                                                                                                                |
| `gpt-only`    | `orchestrator`, `planner`, `developer`, `frontend`, `backend` -> gpt-strong; `researcher`, `qa`, `openspec-manager`, `devops` -> gpt-standard                                        |
| `claude-only` | `orchestrator`, `planner`, `developer`, `frontend`, `backend` -> claude-strong; `researcher`, `qa`, `openspec-manager`, `devops` -> claude-standard                                  |

Роль без запису в `escalation` не змінюється; підвищення завжди вказує на сильніший рівень, ніж у ролі, і на провайдера, якого профіль дозволяє. Підвищення записується в overlay; воно діє, доки наступні `apply`, `use` або `run` без `--escalate` не згенерують overlay заново.

## Кількість агентів

`AI_MAX_AGENTS` лишається 5 (діапазон 1-10); ліміт рахує всіх активних агентів усіх процесів OpenCode репозиторію ([configuration.md](configuration.md)). Файл ролі оркестратора каже використовувати лише стільки агентів, скільки потрібно роботі, а дрібну механічну роботу віддавати ролям economy. Нові рівні ліміт не знижують.

## Ваші власні вибори переживають оновлення

- Ручне призначення (`ai-agent assign <роль> <псевдонім>`, налаштування `roleOverrides` у `.opencode/local.json`) записується в `.opencode/local.json`, якого оновлення ніколи не чіпає. Воно сильніше за профіль.
- Базовий файл, який ви змінили (`.opencode/config/models.json`, профіль у `.opencode/profiles/`, файл ролі в `.opencode/agents/`), при оновленні зберігається; базовий файл, якого ви не змінювали, оновлюється до нового. Тож нові рівні доходять до вас автоматично лише у файлах, які ви лишили без змін. Щоб зберегти власні ролі, що б не робили базові файли, скопіюйте профіль під нову назву (див. «Як додати власний профіль») і виконайте `ai-agent use <назва>`. Докладно: [updating.md](updating.md).

## Семантика профілів

### failover: switch і pause

| Режим    | Поведінка при збої провайдера                                                                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `switch` | Нові задачі всіх ролей переходять до іншого дозволеного провайдера (ланцюжок кандидатів); ефективний профіль стає `<провайдер>-only`. Якщо обидва недоступні, стан `paused` |
| `pause`  | Ланцюжок містить одного провайдера. Якщо він недоступний, стан `paused`, запити іншому провайдеру не надсилаються                                                           |

`validate` відхиляє `pause` разом із кількома провайдерами і `pause` з `crossProvider: true`. Якщо недоступна лише одна модель одиночного профілю, роль опускається на нижчий рівень того самого провайдера.

### Незалежність рев'ю

Ролі огляду: `reviewer`, `security`. Виконавчі ролі: `developer`, `frontend`, `backend`, `devops`, `qa` (`roleDefaults` у `agents.json`). `ai-agent status` друкує `independent review: <стан>`:

| Стан          | Значення                                                                                |
| ------------- | --------------------------------------------------------------------------------------- |
| `ok`          | кожна виконавча роль має рецензента іншого провайдера                                   |
| `partial`     | деякі виконавчі ролі не мають рецензента іншого провайдера; їх перелічено в `uncovered` |
| `degraded`    | у дії лише один провайдер: незалежного огляду немає                                     |
| `unavailable` | немає жодної придатної ролі огляду або виконавчої ролі                                  |

Менеджер лише повідомляє про стан. Він не перепризначає моделі, щоб відновити незалежність. Для профілів з `independentReview: false` (`gpt-only`, `claude-only`) до рядка додається `; not required by this profile`.

## Як замінити модель

Змінюється один запис псевдоніма в `.opencode/config/models.json` (`model`, за потреби `variants`, `defaultVariant`). Ролі й профілі не чіпають.

```powershell
node scripts/ai/ai-agent.mjs models --check
node scripts/ai/ai-agent.mjs apply
```

`models --check` порівнює записи реєстру з виводом `opencode models`. Код виходу 1, якщо якась модель відсутня («ВІДСУТНІЙ»; англійською «MISSING») або список не вдалося отримати. `apply` перегенерує overlay. Якщо `defaultVariant` не входить у `variants`, `validate` дає помилку.

## Як додати провайдера або псевдонім

Додати псевдонім існуючого провайдера: новий запис у `models.json` з `provider` (`gpt` або `claude`), `model`, `tier` зі списку `tierOrder`, `variants`, `defaultVariant`. Якщо для пари «провайдер + рівень» існує кілька псевдонімів, ланцюжок, що починається з одного з них, спершу пробує решту пари (як сусідів, у порядку файла), а ланцюжок, що приходить з іншого рівня чи від іншого провайдера, бере перший за порядком у файлі ([Порядок запасних варіантів](#порядок-запасних-варіантів)).

Додати логічного провайдера: запис у `.opencode/config/providers.json` (`opencode` id у OpenCode, `family`, `login`). Далі псевдоніми з цим `provider` у `models.json` і ключ провайдера в `allowedProviders` потрібних профілів. Обмеження поточної реалізації: команди `provider enable|disable` і налаштування `openaiEnabled`/`anthropicEnabled` знають лише `openai` та `anthropic`; інші провайдери вважаються ввімкненими, доки вони в `allowedProviders`. Провайдера не можна одночасно тримати в `providers` і в `blocked` (`validate` дає помилку).

## Як додати власний профіль

Створіть `.opencode/profiles/<id>.json`. Поле `id` має збігатися з назвою файла. Кожна активна роль потребує псевдоніма, а провайдер псевдоніма має бути в `allowedProviders`. Приклад профілю лише на Claude, з економічними моделями для робочих ролей:

```json
{
  "id": "claude-lean",
  "description": "Only Claude. Standard models for lead roles, economy for the rest. Pauses if Claude is unavailable.",
  "allowedProviders": ["claude"],
  "failover": "pause",
  "fallback": { "crossProvider": false, "downgrade": true },
  "independentReview": false,
  "roles": {
    "orchestrator": "claude-standard",
    "architect": "claude-standard",
    "planner": "claude-standard",
    "developer": "claude-economy",
    "frontend": "claude-economy",
    "backend": "claude-economy",
    "researcher": "claude-economy",
    "reviewer": "claude-standard",
    "security": "claude-standard",
    "qa": "claude-economy",
    "documentation": "claude-economy",
    "git-manager": "claude-economy",
    "openspec-manager": "claude-economy",
    "devops": "claude-economy"
  },
  "escalation": {}
}
```

```powershell
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs profiles
node scripts/ai/ai-agent.mjs use claude-lean
```

`use` відмовляє (код 2) і друкує помилки, якщо реєстр недійсний або профілю немає.

## Правило обробки даних

`allowedProviders` профілю це білий список провайдерів, які можуть отримувати контекст сесії (промпти, фрагменти коду, вивід команд). Менеджер записує в `enabled_providers` лише їх, мінус провайдерів, вимкнених налаштуваннями. Тому профіль `gpt-only` не відправляє нічого до Anthropic, навіть якщо логіни обох підключено.

Сторонні провайдери зі списку `blocked` у `providers.json` (`openrouter`, `opencode`, `opencode-go`, `ollama`) менеджер не вмикає ніколи; `providers --check` позначає їх як `(підключено, ігнорується)` (англійською `(connected, ignored)`), якщо логін є. Додати провайдера до дозволених можна лише явним рішенням власника: редагуванням `providers.json`, `models.json` і профілю. Докладніше: [security.md](security.md).

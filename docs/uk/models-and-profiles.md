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
| `gpt-economy`     | `gpt` -> `openai`                 | `gpt-5.4-mini`      | economy  | none, low, medium, high, xhigh      | low             |
| `claude-strong`   | `claude` -> `anthropic`           | `claude-opus-5-5`   | strong   | low, medium, high, xhigh, max       | high            |
| `claude-standard` | `claude` -> `anthropic`           | `claude-sonnet-5-5` | standard | low, medium, high, xhigh, max       | medium          |
| `claude-economy`  | `claude` -> `anthropic`           | `claude-haiku-5-5`  | economy  | high, max                           | high            |

Повний id для OpenCode це `<id провайдера>/<модель>`, наприклад `openai/gpt-6.3-astra`. Поле `defaultVariant` потрапляє в `agent.<id>.variant` згенерованої конфігурації.

## Профілі

Джерело: `.opencode/profiles/<name>.json`. Усі, крім `economy`, мають порожній `escalation`.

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
3. `economy` бере нижчі рівні, де це можливо, `quality` бере найсильніші псевдоніми; `hybrid` лишається профілем за замовчуванням.
4. `ai-agent profiles` друкує профілі, `ai-agent use <профіль>` застосовує вибраний. Промпт [../../prompts/INSTALL.uk.md](../../prompts/INSTALL.uk.md) пропонує профіль так само й застосовує його лише після підтвердження користувача.

## Матриця роль x профіль

Таблиця складена з файлів `.opencode/profiles/*.json` (поле `roles`).

| Роль               | hybrid          | gpt-only     | claude-only     | economy         | quality       |
| ------------------ | --------------- | ------------ | --------------- | --------------- | ------------- |
| `orchestrator`     | gpt-strong      | gpt-strong   | claude-strong   | gpt-standard    | gpt-strong    |
| `architect`        | claude-strong   | gpt-strong   | claude-strong   | claude-standard | claude-strong |
| `planner`          | gpt-strong      | gpt-strong   | claude-strong   | gpt-economy     | gpt-strong    |
| `developer`        | claude-standard | gpt-standard | claude-standard | claude-economy  | claude-strong |
| `frontend`         | claude-standard | gpt-standard | claude-standard | claude-economy  | claude-strong |
| `backend`          | gpt-standard    | gpt-standard | claude-standard | gpt-economy     | gpt-strong    |
| `researcher`       | claude-standard | gpt-standard | claude-standard | claude-economy  | claude-strong |
| `reviewer`         | gpt-strong      | gpt-strong   | claude-strong   | gpt-standard    | gpt-strong    |
| `security`         | claude-strong   | gpt-strong   | claude-strong   | claude-standard | claude-strong |
| `qa`               | gpt-standard    | gpt-standard | claude-standard | gpt-economy     | gpt-strong    |
| `documentation`    | gpt-economy     | gpt-economy  | claude-economy  | gpt-economy     | gpt-standard  |
| `git-manager`      | gpt-economy     | gpt-economy  | claude-economy  | gpt-economy     | gpt-standard  |
| `openspec-manager` | gpt-standard    | gpt-standard | claude-standard | gpt-economy     | gpt-strong    |
| `devops`           | claude-standard | gpt-standard | claude-standard | claude-economy  | claude-strong |

Тест `tests/ai/router.test.mjs` («hybrid reproduces the standard matrix» та сусідні) звіряє розв'язання ролей із цими файлами.

### Підвищення в economy

У профілі `economy` поле `escalation` задає сильніший псевдонім для окремих ролей. Він діє лише для ролей, перелічених у `--escalate`:

```powershell
node scripts/ai/ai-agent.mjs run --escalate architect,security
```

| Роль           | Звичайний псевдонім | Підвищений      |
| -------------- | ------------------- | --------------- |
| `architect`    | claude-standard     | claude-strong   |
| `security`     | claude-standard     | claude-strong   |
| `reviewer`     | gpt-standard        | gpt-strong      |
| `orchestrator` | gpt-standard        | gpt-strong      |
| `developer`    | claude-economy      | claude-standard |
| `backend`      | gpt-economy         | gpt-standard    |

Роль без запису в `escalation` не змінюється. Підвищення записується в overlay; воно діє, доки наступні `apply`, `use` або `run` без `--escalate` не згенерують overlay заново.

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

Додати псевдонім існуючого провайдера: новий запис у `models.json` з `provider` (`gpt` або `claude`), `model`, `tier` зі списку `tierOrder`, `variants`, `defaultVariant`. Якщо для пари «провайдер + рівень» існує кілька псевдонімів, у ланцюжках перемикання береться перший за порядком у файлі.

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

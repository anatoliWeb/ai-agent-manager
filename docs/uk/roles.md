# Ролі агентів

> Призначення: описати кожну роль, її дозволи й порядок додавання нової ролі.

Реєстр: `.opencode/config/agents.json`. Дозволи й інструкції: `.opencode/agents/<id>.md`. Перегляд: `node scripts/ai/ai-agent.mjs agents`. Моделі ролям призначають профілі, див. [models-and-profiles.md](models-and-profiles.md).

## Принцип

Реальні дозволи ролі задає лише її файл `.opencode/agents/<id>.md` (поле `permission` у frontmatter). Поля `preset` і `tools` у `agents.json` лише описують роль для людини: менеджер їх не застосовує. Перемикання моделі чи профілю дозволів не змінює.

## Активні ролі (14)

| id                 | Назва              | Режим    | Пресет       | Зусилля | Обов'язки                                                                               |
| ------------------ | ------------------ | -------- | ------------ | ------- | --------------------------------------------------------------------------------------- |
| `orchestrator`     | Orchestrator       | primary  | orchestrator | high    | план циклу, делегування, інтеграція результатів, приймання                              |
| `architect`        | Architect          | all      | planning     | high    | варіанти архітектури, межі, дизайн-документи                                            |
| `planner`          | Planner            | all      | planning     | medium  | розбиття задач, залежності, критерії приймання                                          |
| `developer`        | Developer          | subagent | developer    | medium  | реалізація задач, виправлення дефектів                                                  |
| `frontend`         | Frontend Developer | subagent | developer    | medium  | UI-код, стилі, базова доступність, адаптивність (покриває UI/UX)                        |
| `backend`          | Backend Developer  | subagent | developer    | medium  | сервіси, доступ до даних, міграції (з підтвердженням), інтеграції (покриває бази даних) |
| `researcher`       | Researcher         | subagent | readonly-web | medium  | факти, порівняння варіантів, джерела (покриває аналітика)                               |
| `reviewer`         | Code Reviewer      | subagent | readonly     | high    | огляд diff, регресії, тести, звіт за серйозністю                                        |
| `security`         | Security Auditor   | subagent | readonly     | high    | секрети, межі дозволів, небезпечні команди, витоки даних                                |
| `qa`               | QA Engineer        | subagent | developer    | medium  | дизайн тестів, запуск наборів, докази, вимірювання продуктивності                       |
| `documentation`    | Documentation      | subagent | docs         | low     | користувацька документація, changelog, приклади                                         |
| `git-manager`      | Git Manager        | subagent | git          | low     | статус і diff, логічні групи комітів, перевірка секретів перед комітом                  |
| `openspec-manager` | OpenSpec Manager   | subagent | planning     | medium  | пропозиції, специфікації, статус задач, валідація                                       |
| `devops`           | DevOps             | subagent | developer    | medium  | скрипти збірки, контейнери, пайплайни, перевірка середовища                             |

Поле «Зусилля» (`effort`) у реєстрі є підказкою для людини. Варіант міркування, який реально надсилається, береться з `defaultVariant` псевдоніма моделі.

## Дозволи (із файлів ролей)

Скорочення: «читання git» це `git status`, `diff`, `log`, `show`, `rev-parse`, `ls-files`, `branch --list`, `branch --show-current`; «пошук» це `rg *`, `ls*`, `Get-ChildItem*`, `Get-Content*`, `Select-String*`. «Захист» це чотири заборони оболонки: `*--pre*` (запуск зовнішньої програми через `rg --pre`) і `*auth.json*` (файли облікових даних OpenCode) у всіх ролях, що мають правила оболонки; `*--output*` і `*>*` (запис через прапорець чи перенаправлення) лише в ролях лише для читання та в `git-manager`.

«Редагування-об'єкт» означає `edit: { "*": allow, ".opencode/**": ask, "scripts/ai/**": ask, "opencode.jsonc": ask }`: файли дозволено змінювати, але правки самого менеджера, його плагіна та кореневого згенерованого `opencode.jsonc` потребують підтвердження, щоб роль не могла непомітно переписати менеджер.

| Роль                                               | Редагування        | webfetch | Оболонка (bash)                                                                                         | Додатково                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------- | ------------------ | -------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orchestrator`                                     | deny               | ask      | deny, крім читання git (пошуку немає)                                                                   | захист (4 заборони); `task`: deny, крім перелічених ролей (`architect`, `planner`, `developer`, `frontend`, `backend`, `researcher`, `reviewer`, `security`, `qa`, `documentation`, `git-manager`, `openspec-manager`, `devops`) і вбудованого субагента OpenCode `explore`. Вбудований `general` заборонено      |
| `researcher`                                       | deny               | ask      | deny, крім читання git (пошуку немає)                                                                   | захист (4 заборони)                                                                                                                                                                                                                                                                                               |
| `reviewer`, `security`                             | deny               | deny     | deny, крім читання git (пошуку немає)                                                                   | лише читання; захист (4 заборони)                                                                                                                                                                                                                                                                                 |
| `documentation`                                    | редагування-об'єкт | ask      | deny, крім читання git (пошуку немає)                                                                   | захист (4 заборони)                                                                                                                                                                                                                                                                                               |
| `architect`, `planner`                             | ask                | ask      | ask за замовчуванням; читання git і пошук allow; `git commit*`, `git push*` ask                         | деструктивні команди deny; `*--pre*`, `*auth.json*` deny                                                                                                                                                                                                                                                          |
| `openspec-manager`                                 | ask                | ask      | ask за замовчуванням; читання git і пошук allow; `git commit*`, `git push*` ask                         | деструктивні команди deny; `*--pre*`, `*auth.json*` deny; команди `openspec` йдуть через ask                                                                                                                                                                                                                      |
| `developer`, `frontend`, `backend`, `qa`, `devops` | редагування-об'єкт | ask      | ask за замовчуванням; читання git і пошук allow; `git commit*`, `git push*` ask                         | деструктивні команди deny; `*--pre*`, `*auth.json*` deny                                                                                                                                                                                                                                                          |
| `git-manager`                                      | deny               | deny     | ask за замовчуванням; читання git allow; `git add*` allow; `git commit*`, `git push*`, `git merge*` ask | deny: `git rebase*`, `git commit --amend*`, `git filter-branch*`, `git update-ref*`, `git push --delete*`, `git reset --hard*`, `git clean*`, усі форми `git push --force`/`-f`, `git checkout -- *`, `git restore*`, `rm -rf*`, `rm -fr*`, `rmdir /s*`, `del /s*`, `Remove-Item *-Recurse*`; захист (4 заборони) |

Список деструктивних команд, заборонених (`deny`) ролям розробки та планування: `git reset --hard*`, `git clean*`, форми `git push --force` і `git push -f`, `git checkout -- *`, `git restore*`, `rm -rf*`, `rm -fr*`, `rmdir /s*`, `del /s*`, `Remove-Item *-Recurse*`. `git rebase` для `git-manager` заборонено (`deny`), а не питається.

Докази (`unit`): `tests/ai/registry.test.mjs` перевіряє, що жодна роль не дозволяє й не питає деструктивних команд і що жодна роль не дозволяє будь-яку команду оболонки; `tests/ai/hardening.test.mjs` (розділ «role permissions after the audit») перевіряє заборону `general` для оркестратора, відсутність пошуку й перенаправлень у ролей лише для читання, `ask` на правки менеджера в ролей-редакторів і `*--pre*`/`*auth.json*` у всіх ролей із правилами оболонки; `tests/ai/lifecycle.test.mjs` перевіряє, що `git-manager` забороняє переписування історії. Поведінку цих правил у самому OpenCode (`real`) окремо не перевіряли.

Оркестратор не редагує файли і може лише делегувати ролям зі свого списку. `explore` це вбудований субагент OpenCode; менеджер не призначає йому моделі.

## Неактивні ролі

Записи з `"active": false` не генерують файл ролі й не потрапляють у конфігурацію. Їхні обов'язки покриває активна роль (`coveredBy`).

| id            | Назва                  | Покриває     |
| ------------- | ---------------------- | ------------ |
| `analyst`     | Analyst                | `researcher` |
| `ui-ux`       | UI/UX Designer         | `frontend`   |
| `database`    | Database Specialist    | `backend`    |
| `performance` | Performance Engineer   | `qa`         |
| `maintenance` | Maintenance Agent      | `devops`     |
| `integration` | Integration Specialist | `backend`    |

`validate` повідомляє про помилку, якщо `coveredBy` вказує на неактивну роль.

## Як додати роль

1. Додайте запис у `.opencode/config/agents.json`: `name`, `description`, `mode` (`primary`, `subagent` або `all`), `"active": true`, `preset`, `effort`, `duties`, `tools`.
2. Створіть `.opencode/agents/<id>.md`. У frontmatter обов'язковий `description`; `mode` має збігатися з реєстром; блок `permission` задає дозволи. Без моделі.
3. Додайте псевдонім цієї ролі в `roles` кожного профілю в `.opencode/profiles/` (також власних). Без цього `validate` дає помилку `role "<id>" has no alias`.
4. Якщо оркестратор має делегувати нову роль, додайте її в `permission.task` файла `orchestrator.md`.
5. Виконайте перевірку й застосування:

```powershell
node scripts/ai/ai-agent.mjs validate
node scripts/ai/ai-agent.mjs apply
node scripts/ai/ai-agent.mjs agents
```

## Правила ролей

- У файлі ролі немає ключів `model`, `variant`, `small_model` і літералів `openai/...`, `anthropic/...`, `opencode/...`, `openrouter/...`, `ollama/...`. `validate` відхиляє такий файл і називає його.
- Файл ролі без запису в реєстрі дає лише попередження.
- Кожна роль закінчується блоком «Operating rules»: залишатися в межах дозволів ролі, «зміна моделі ніколи не розширює дозволи», не друкувати секрети, не повторювати виконану роботу.
- Профілі моделей не містять дозволів і не можуть їх розширити.

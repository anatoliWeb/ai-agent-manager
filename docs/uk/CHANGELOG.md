# Журнал формату конфігурації

> Призначення: історія версій формату конфігурації `ai-agent` (`standardVersion` у `.opencode/config/defaults.json`) і порядок оновлення проєктів.

Це журнал версій формату конфігурації (`standardVersion`, зараз 1.1.0), окремий від версії релізу (зараз 0.1.0); історія релізів ведеться в кореневому [CHANGELOG.md](../../CHANGELOG.md). Формат: [Keep a Changelog](https://keepachangelog.com/), версії семантичні (мажорна змінює формат реєстрів або профілів несумісно, мінорна додає можливості, патч виправляє).

## standard-version 1.1.0 (2026-12-18)

Мінорна версія: нові налаштування й команди, формат реєстрів сумісний (прапорці `openaiEnabled` і `anthropicEnabled` замінено списком `disabledProviders`; старі ключі `false` у `local.json` читаються й вимикають відповідного провайдера).

### Додано

- Ліміт одночасно активних агентів (`AI_MAX_AGENTS`, типово 5, разом із координатором): черга FIFO для субагентів (`AI_AGENT_QUEUE_SECONDS`), команда `ai-agent slots`.
- Захист від одночасного редагування файла кількома агентами (`edit`, `write`, `apply_patch`; `AI_FILE_LEASES`, `AI_LEASE_SECONDS`).
- Мінімальна статистика з метаданих OpenCode (`AI_STATS`, `AI_STATS_RETENTION_DAYS`, `AI_STATS_MAX_MB`), команда `ai-agent stats` (`--by`, `--since`, `prune`, `clear --yes`); без вартості.
- Ручне призначення моделей ролям: `ai-agent assign`, `AI_ROLE_OVERRIDES`.
- Провайдери задаються реєстром: `enabledEnv` у `providers.json`, `disabledProviders`; код не знає назв GPT і Claude.
- `continuationNotes` у `defaults.json`, `scripts/ai/manifest.json`, тест портативності.
- Лаунчер передає всі змінні `AI_*` плагіну через `WSLENV`.

## standard-version 1.0.0 (2026-12-18)

Початковий випуск формату.

### Додано

- Реєстри: ролі (`agents.json`, 14 активних і 6 неактивних), псевдоніми моделей (`models.json`, шість псевдонімів), провайдери (`providers.json`, `gpt` і `claude`, список `blocked`), спільні налаштування (`defaults.json`).
- П'ять профілів: `hybrid`, `gpt-only`, `claude-only`, `economy`, `quality`; власні профілі завантажуються без змін коду.
- Файли ролей `.opencode/agents/<id>.md` без моделей, з дозволами.
- Команда `ai-agent`: `status`, `profiles`, `agents`, `models`, `providers`, `validate`, `doctor`, `use`, `provider`, `apply`, `install`, `uninstall`, `run`, `resume`, `mark`, `marked`.
- Генерація конфігурації OpenCode у схемі V1: кореневий `opencode.jsonc` і локальний overlay `.opencode/opencode.jsonc`.
- Класифікація помилок, circuit breaker з cooldown, ліміт перемикань на задачу, правило без пінг-понгу.
- Два режими через `AI_AGENT_MODE`: `lite` (типово, інтерактивний OpenCode без додаткових процесів) і `supervised` (`run -- <промпт>` через `opencode serve` на loopback із перемиканням моделі в тій самій сесії та `resume`). Прапорці `--supervised` (синонім `--headless`) і `--interactive`.
- Адаптери версій OpenCode в `scripts/ai/lib/adapter/` (вибір за версією або `openCode.adapter`; адаптер `opencode-v1` для OpenCode 1.x); ядро працює з нормалізованими подіями.
- Плагін OpenCode, що записує збої інтерактивних сесій у локальний стан.
- Захист після аудиту безпеки: маркер згенерованого файлу лише в першому рядку; відхилення небезпечних аргументів для `.bat`/`.cmd`; `openCode.bin` лише з `local.json` або `AI_OPENCODE_BIN`; розширене редагування секретів; тіло відповіді провайдера не зберігається; права `0600` на файли стану; очищення ідентифікаторів; `permission-stuck`; перевірка живості дочірнього процесу сервера; заборона `general` оркестратору, `*--pre*`, `*auth.json*`, `ask` на правки менеджера в ролей-редакторів.
- Згенерована конфігурація не задає `default_agent` і глобальний `model`.
- Після незалежного огляду: `session.json` захоплюється атомарно (другий запуск відмовляє, новий запуск починає чистий запис із `gitHead`); промпт продовження містить коміти від початку запуску й вказівку прочитати `TASK.md`/`TASK-DONE.md` (менеджер у них не пише); чужий `.opencode/opencode.jsonc` зупиняє `apply` і запуск («cannot be enforced»); кореневий `opencode.jsonc` пишуть лише `install` і `apply`; числові налаштування перевіряються (`validate`, `apply`); `tool-stalled`, `permission-stuck`, `server-lost` і збій субагента з невідомою моделлю завершують запуск без зміни здоров'я провайдера; потік подій відкривається до промпта, при невдалому старті зупиняється дочірній процес; `healthPath` береться з адаптера; `uninstall --yes` видаляє лише відомі файли стану; плагін читає події через адаптер і дедуплікує один збій за id повідомлення.
- Ліміт простою `openCode.toolStallSeconds` (1800) під час виконання інструмента; відхилення `permission.asked` у supervised-режимі; `AI_AUTO_RECOVERY=false` тримає відкритого провайдера недоступним до `provider enable`; `git-manager` забороняє rebase, amend, filter-branch.
- Журнал із редагуванням секретів, атомарний стан під lock-файлом.
- Тести `tests/ai/` і документація `docs/uk/`.

### Відомі межі

- Інтерактивна сесія (режим `lite`) не перемикається автоматично: плагін лише записує збої, зміна діє при наступному запуску.
- Перевірено на OpenCode 1.18.3 (схема V1); V2 не підтримується, адаптера для нього немає.
- Форми REST/SSE для частин інструмента (`message.part.updated`) перевірено лише проти fake-сервера, не проти реального OpenCode.
- Межі перевірки: [verification.md](verification.md).

## Порядок оновлення проєкту

1. Прочитайте цей файл і кореневий [CHANGELOG.md](../../CHANGELOG.md) від версії, встановленої в проєкті (`ai-agent version`).
2. Оновіть клон менеджера до нового тега: `git fetch --tags`, `git checkout v<нова>`.
3. Виконайте `node ../ai-agent-manager/scripts/ai/ai-agent.mjs --root . install --from ../ai-agent-manager --version <нова> --dry-run`, потім без `--dry-run`. Змінені проєктом файли рушія буде показано як конфлікти (код 1); `--force` перезаписує після резервної копії.
4. Насіннєві файли `.opencode/config/*.json`, `.opencode/profiles/*.json`, `.opencode/agents/*.md` `install` не перезаписує, якщо їх змінено: порівняйте зі зразком і зливайте вручну.
5. Виконайте `ai-agent validate`, `ai-agent doctor`, за потреби `npm test`.
6. Закомітьте `.opencode/ai-agent-manager.lock.json`.

Відкат: `ai-agent install --rollback`. Докладніше: [installation.md](installation.md) та англомовний [updating.md](../updating.md).

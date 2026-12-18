export default {
  en: {
    "advisor.unavailable": "unavailable",
    "advisor.yes": "yes",
    "advisor.no": "no",
    "advisor.none": "none",
    "advisor.err.unknownAction":
      'unknown action "{action}"; use analyze, recommend, propose, list, show, preview, apply, reject or rollback',
    "advisor.err.needsId": "{action} needs a proposal id",
    "advisor.err.extraArgument": "{action} takes no proposal id",
    "advisor.code.disabled":
      "The AI Advisor is off ({key}). Turn it on with `ai-agent config set {key} true`.",
    "advisor.code.locked":
      "{key} is locked off by {lock}. Remove that environment setting to turn it on.",
    "advisor.code.unknown-action": 'Unknown action "{action}".',
    "advisor.code.unknown-profile": 'The active profile "{profile}" does not exist.',
    "advisor.code.model-required":
      "No advisor model is chosen. Pass --model provider/model or run `ai-agent config set advisor.model provider/model`.",
    "advisor.code.model-invalid": 'The model id "{model}" is invalid; use provider/model.',
    "advisor.code.model-unavailable": "The selected model is not available: {model} ({reason}).",
    "advisor.code.model-not-allowed":
      'The selected model is not allowed by the profile "{profile}": {model} ({reason}).',
    "advisor.code.models-unavailable": "OpenCode did not list its models ({reason}).",
    "advisor.code.no-data":
      "There are no statistics to analyze. Record tasks first (see `ai-agent task`).",
    "advisor.code.model-failed": "The model call failed: {error}",
    "advisor.code.timeout": "The model did not answer in time: {error}",
    "advisor.code.aborted": "The request was cancelled.",
    "advisor.code.invalid-answer": "The model answer was rejected ({reason}). Nothing was changed.",
    "advisor.code.stats-disabled":
      "The AI analysis is not run while statistics are off ({key}). Turn them on with `ai-agent config set stats.enabled true`. `ai-agent advisor propose` still works.",
    "advisor.code.env-override":
      "{variable} is set in the environment and overrides role assignments, so the change would have no effect. Unset it and apply again.",
    "advisor.code.apply-failed":
      "The change failed and the previous settings were kept ({detail}).",
    "advisor.preview.envOverride":
      "{variable} is set in the environment; applying is refused until it is unset.",
    "advisor.code.not-found": "Proposal {id} does not exist.",
    "advisor.code.invalid-id": 'The text "{id}" is not a proposal id.',
    "advisor.code.invalid-proposal": "Proposal {id} is invalid or damaged and cannot be used.",
    "advisor.code.needs-confirmation":
      "Nothing was changed. Review the preview and confirm with --yes.",
    "advisor.code.active-agents":
      "Agents are running ({agents} active slot(s), supervised session: {session}). Wait for them, or add --allow-active: running sessions keep their model and only new launches use the change.",
    "advisor.code.validation-failed":
      "The change was not applied and the previous settings were restored (backup: {backup}).",
    "advisor.code.already-applied": "Proposal {id} is already applied.",
    "advisor.code.already-rolled-back": "Proposal {id} was already rolled back.",
    "advisor.code.not-pending": "Proposal {id} is {status}, not pending.",
    "advisor.code.not-applied": "Proposal {id} is {status}, not applied.",
    "advisor.code.role-changed":
      "A role was assigned again after the proposal was applied. Rollback is refused so that later edits are not lost.",
    "advisor.code.stale-proposal":
      "The current assignment differs from the one the proposal was made for. Create a new proposal.",
    "advisor.reason.not-listed": "not listed by OpenCode",
    "advisor.reason.provider-unknown": "the provider is not in the registry",
    "advisor.reason.blocked": "the provider is blocked",
    "advisor.reason.not-in-profile": "the provider is not allowed by the profile",
    "advisor.reason.disabled": "the provider is disabled",
    "advisor.reason.empty": "empty answer",
    "advisor.reason.not-json": "not JSON",
    "advisor.reason.extra-text": "text around the JSON object",
    "advisor.reason.not-object": "not a JSON object",
    "advisor.reason.too-large": "too large",
    "advisor.reason.no-findings": "no findings",
    "advisor.problem.unsupported-type": "unsupported change type",
    "advisor.problem.unknown-role": "unknown role",
    "advisor.problem.unknown-alias": "unknown model alias",
    "advisor.problem.model-unlisted": "the model is not listed by OpenCode",
    "advisor.problem.model-unverified": "the model could not be checked against OpenCode",
    "advisor.problem.not-allowed": "not allowed by the active profile or provider settings",
    "advisor.problem.stale": "the role has another model now than when the proposal was made",
    "advisor.problem.too-many": "too many items",
    "advisor.problem.not-object": "not an object",
    "advisor.problem.duplicate-role": "the role appears twice",
    "advisor.problem.no-change": "the role already has this model",
    "advisor.problem.changedRole": "  {role}: now {current}, the proposal set {expected}",
    "advisor.error.line": "error: {error}",
    "advisor.restore.failed": "Restoring the previous settings failed: {errors}",
    "advisor.warning.line": "warning: {warning}",
    "advisor.rejected.title": "Rejected items ({count}):",
    "advisor.rejected.item": "  #{index} {item}: {reason}",
    "advisor.expected.model": "expected (stated by the model, not verified): {text}",
    "advisor.expected.analytics":
      "expected (from past statistics, not a guarantee): success {success}, tokens saved {tokens}, time saved {time}, retries {retries}; confidence {confidence}, sample {current}/{candidate}",
    "advisor.usage.recorded": "usage recorded in statistics (tokens: {tokens}; time: {time})",
    "advisor.environment.skipped":
      "Project provider {name} was not passed to the advisor: {reason} ({field}).",
    "advisor.environment.reason.literal-credential":
      "it holds a literal credential; use {env:NAME} or {file:PATH} instead",
    "advisor.environment.reason.unreadable-file": "the file cannot be read",
    "advisor.environment.reason.too-deep": "the entry is nested too deeply",
    "advisor.environment.reason.unsafe-reference":
      "it refers to an environment variable of generic secrets or to a file outside the project",
    "advisor.environment.reason.forbidden-field": "it sets a package or an api field",
    "advisor.environment.reason.unsafe-url":
      "its address is not https (plain http is allowed only for a local address)",
    "advisor.environment.reason.overrides-known-provider":
      "it changes the address of a provider that OpenCode already knows",
    "advisor.session.notDeleted":
      "The OpenCode session {id} of this run could not be deleted ({reason}). Delete it with: opencode session delete {id}",
    "advisor.code.advisor-unsafe":
      "The advisor was stopped because it could not be confirmed that it runs without tools ({error}). Nothing was changed.",
    "advisor.code.environment-unavailable":
      "The OpenCode configuration could not be read ({reason}), so the advisor was not started. Retry.",
    "advisor.code.config-too-large":
      "The advisor configuration is {size} bytes, more than the limit of {limit}. Reduce the project providers.",
    "advisor.environment.mcpDisabled": "MCP servers switched off for this run: {names}.",
    "advisor.usage.statsOff": "usage not recorded: statistics are off",
    "advisor.usage.notRecorded": "usage not recorded: {reason}",
    "advisor.analyze.title": "AI analysis by {model}:",
    "advisor.recommend.title": "AI recommendation by {model}:",
    "advisor.recommend.none": "The model proposed no change.",
    "advisor.proposal.created":
      "Proposal {id} created with {count} change(s); nothing is applied yet.",
    "advisor.proposal.next": "Review it with: ai-agent advisor preview {id}",
    "advisor.propose.none": "No recommendation passed the checks.",
    "advisor.propose.insufficient": "Not enough data for a recommendation (status: {status}).",
    "advisor.list.none": "No proposals.",
    "advisor.list.title": "Proposals ({count}):",
    "advisor.list.damaged": "Damaged proposal file {file}: {error}",
    "advisor.show.title": "Proposal {id}: {status}, {source}, created {created}",
    "advisor.show.model": "Model: {model}",
    "advisor.show.summary": "Summary: {summary}",
    "advisor.show.applied": "Applied {at}; backup {backup}",
    "advisor.show.rolledBack": "Rolled back {at}",
    "advisor.preview.title": "Preview of {id} ({status})",
    "advisor.preview.summary": "Summary: {summary}",
    "advisor.preview.reason": "    reason: {reason}",
    "advisor.preview.affects":
      "Affects new launches of: {roles}. Running sessions keep their model.",
    "advisor.preview.unverified":
      "The models could not be checked against OpenCode, so the proposal cannot be applied now.",
    "advisor.apply.confirmHint": "Apply it with: ai-agent advisor apply {id} --yes",
    "advisor.apply.done": "Applied {id} ({count} change(s)).",
    "advisor.apply.backup": "Backup: {backup}",
    "advisor.apply.keepModel":
      "Running sessions keep their model; the change affects new launches only.",
    "advisor.apply.rollbackHint": "Undo it with: ai-agent advisor rollback {id} --yes",
    "advisor.reject.done": "Proposal {id} rejected.",
    "advisor.rollback.title": "Rollback of {id}:",
    "advisor.rollback.clear": "  {role}: {current} -> no manual assignment",
    "advisor.rollback.confirmHint": "Roll it back with: ai-agent advisor rollback {id} --yes",
    "advisor.rollback.done": "Rolled back {id}.",
    "advisor.rollback.removed": "  {role}: manual assignment removed",
    "advisor.rollback.restored": "  {role}: restored to {to}",
  },
  uk: {
    "advisor.unavailable": "недоступно",
    "advisor.yes": "так",
    "advisor.no": "ні",
    "advisor.none": "немає",
    "advisor.err.unknownAction":
      'невідома дія "{action}"; використайте analyze, recommend, propose, list, show, preview, apply, reject або rollback',
    "advisor.err.needsId": "дія {action} потребує ідентифікатора пропозиції",
    "advisor.err.extraArgument": "дія {action} не приймає ідентифікатор пропозиції",
    "advisor.code.disabled":
      "AI Advisor вимкнений ({key}). Увімкніть його командою `ai-agent config set {key} true`.",
    "advisor.code.locked":
      "{key} примусово вимкнено: {lock}. Приберіть це налаштування середовища, щоб увімкнути.",
    "advisor.code.unknown-action": 'Невідома дія "{action}".',
    "advisor.code.unknown-profile": 'Активний профіль "{profile}" не існує.',
    "advisor.code.model-required":
      "Модель Advisor не вибрано. Передайте --model provider/model або виконайте `ai-agent config set advisor.model provider/model`.",
    "advisor.code.model-invalid":
      'Ідентифікатор моделі "{model}" некоректний; потрібен вигляд provider/model.',
    "advisor.code.model-unavailable": "Вибрана модель недоступна: {model} ({reason}).",
    "advisor.code.model-not-allowed":
      'Вибрана модель не дозволена профілем "{profile}": {model} ({reason}).',
    "advisor.code.models-unavailable": "OpenCode не повернув список моделей ({reason}).",
    "advisor.code.no-data":
      "Немає статистики для аналізу. Спершу запишіть завдання (див. `ai-agent task`).",
    "advisor.code.model-failed": "Виклик моделі не вдався: {error}",
    "advisor.code.timeout": "Модель не відповіла вчасно: {error}",
    "advisor.code.aborted": "Запит скасовано.",
    "advisor.code.invalid-answer": "Відповідь моделі відхилено ({reason}). Нічого не змінено.",
    "advisor.code.stats-disabled":
      "AI-аналіз не запускається, поки статистика вимкнена ({key}). Увімкніть її командою `ai-agent config set stats.enabled true`. Команда `ai-agent advisor propose` працює й без неї.",
    "advisor.code.env-override":
      "{variable} задано в середовищі, і воно перекриває призначення ролей, тому зміна не подіяла б. Приберіть його й застосуйте знову.",
    "advisor.code.apply-failed": "Зміна не вдалася, попередні налаштування збережено ({detail}).",
    "advisor.preview.envOverride":
      "{variable} задано в середовищі; застосування відхилено, доки його не приберуть.",
    "advisor.code.not-found": "Пропозиції {id} не існує.",
    "advisor.code.invalid-id": 'Текст "{id}" не є ідентифікатором пропозиції.',
    "advisor.code.invalid-proposal":
      "Пропозиція {id} некоректна або пошкоджена й не може бути використана.",
    "advisor.code.needs-confirmation":
      "Нічого не змінено. Перегляньте попередній перегляд і підтвердьте через --yes.",
    "advisor.code.active-agents":
      "Агенти працюють (активних слотів: {agents}, супервізована сесія: {session}). Дочекайтеся їх або додайте --allow-active: запущені сесії зберігають свою модель, зміну отримають лише нові запуски.",
    "advisor.code.validation-failed":
      "Зміну не застосовано, попередні налаштування відновлено (резервна копія: {backup}).",
    "advisor.code.already-applied": "Пропозицію {id} уже застосовано.",
    "advisor.code.already-rolled-back": "Пропозицію {id} уже відкотили.",
    "advisor.code.not-pending": "Пропозиція {id} має стан {status}, а не очікує рішення.",
    "advisor.code.not-applied": "Пропозиція {id} має стан {status}, а не застосована.",
    "advisor.code.role-changed":
      "Після застосування пропозиції роль призначили знову. Відкіт відхилено, щоб не втратити пізніші зміни.",
    "advisor.code.stale-proposal":
      "Поточне призначення відрізняється від того, для якого створили пропозицію. Створіть нову пропозицію.",
    "advisor.reason.not-listed": "OpenCode не показує цю модель",
    "advisor.reason.provider-unknown": "провайдера немає в реєстрі",
    "advisor.reason.blocked": "провайдера заблоковано",
    "advisor.reason.not-in-profile": "провайдера не дозволено профілем",
    "advisor.reason.disabled": "провайдера вимкнено",
    "advisor.reason.empty": "порожня відповідь",
    "advisor.reason.not-json": "не JSON",
    "advisor.reason.extra-text": "текст поза об'єктом JSON",
    "advisor.reason.not-object": "не об'єкт JSON",
    "advisor.reason.too-large": "завелика",
    "advisor.reason.no-findings": "немає висновків",
    "advisor.problem.unsupported-type": "непідтримуваний тип зміни",
    "advisor.problem.unknown-role": "невідома роль",
    "advisor.problem.unknown-alias": "невідомий псевдонім моделі",
    "advisor.problem.model-unlisted": "OpenCode не показує цю модель",
    "advisor.problem.model-unverified": "модель не вдалося перевірити через OpenCode",
    "advisor.problem.not-allowed": "не дозволено активним профілем або налаштуваннями провайдера",
    "advisor.problem.stale": "роль тепер має іншу модель, ніж під час створення пропозиції",
    "advisor.problem.too-many": "забагато елементів",
    "advisor.problem.not-object": "не об'єкт",
    "advisor.problem.duplicate-role": "роль зустрічається двічі",
    "advisor.problem.no-change": "роль уже має цю модель",
    "advisor.problem.changedRole": "  {role}: тепер {current}, пропозиція встановила {expected}",
    "advisor.error.line": "помилка: {error}",
    "advisor.restore.failed": "Відновити попередні налаштування не вдалося: {errors}",
    "advisor.warning.line": "попередження: {warning}",
    "advisor.rejected.title": "Відхилені елементи ({count}):",
    "advisor.rejected.item": "  пункт {index}, {item}: {reason}",
    "advisor.expected.model": "очікування (подає модель, не перевірено): {text}",
    "advisor.expected.analytics":
      "очікування (за минулою статистикою, не гарантія): успішність {success}, економія токенів {tokens}, економія часу {time}, повторні спроби {retries}; впевненість {confidence}, вибірка {current}/{candidate}",
    "advisor.usage.recorded": "використання записано в статистику (токени: {tokens}; час: {time})",
    "advisor.environment.skipped":
      "Провайдер проєкту {name} не передано Advisor: {reason} ({field}).",
    "advisor.environment.reason.literal-credential":
      "він містить явний ключ; використайте {env:NAME} або {file:PATH}",
    "advisor.environment.reason.unreadable-file": "файл неможливо прочитати",
    "advisor.environment.reason.too-deep": "запис занадто вкладений",
    "advisor.environment.reason.unsafe-reference":
      "він посилається на змінну середовища із загальними секретами або на файл поза проєктом",
    "advisor.environment.reason.forbidden-field": "він задає поле пакета або api",
    "advisor.environment.reason.unsafe-url":
      "його адреса не https (звичайний http дозволено лише для локальної адреси)",
    "advisor.environment.reason.overrides-known-provider":
      "він змінює адресу провайдера, якого OpenCode уже знає",
    "advisor.session.notDeleted":
      "Сесію OpenCode {id} цього запуску не вдалося видалити ({reason}). Видаліть її командою: opencode session delete {id}",
    "advisor.code.advisor-unsafe":
      "Advisor зупинено, бо не вдалося підтвердити, що він працює без інструментів ({error}). Нічого не змінено.",
    "advisor.code.environment-unavailable":
      "Конфігурацію OpenCode прочитати не вдалося ({reason}), тому advisor не запущено. Повторіть спробу.",
    "advisor.code.config-too-large":
      "Конфігурація advisor має {size} байтів, більше за ліміт {limit}. Зменште кількість провайдерів проєкту.",
    "advisor.environment.mcpDisabled": "MCP-сервери, вимкнені для цього запуску: {names}.",
    "advisor.usage.statsOff": "використання не записано: статистика вимкнена",
    "advisor.usage.notRecorded": "використання не записано: {reason}",
    "advisor.analyze.title": "AI-аналіз від {model}:",
    "advisor.recommend.title": "AI-рекомендація від {model}:",
    "advisor.recommend.none": "Модель не запропонувала жодних змін.",
    "advisor.proposal.created":
      "Пропозицію {id} створено, змін: {count}; нічого ще не застосовано.",
    "advisor.proposal.next": "Перегляньте її командою: ai-agent advisor preview {id}",
    "advisor.propose.none": "Жодна рекомендація не пройшла перевірки.",
    "advisor.propose.insufficient": "Недостатньо даних для рекомендації (стан: {status}).",
    "advisor.list.none": "Пропозицій немає.",
    "advisor.list.title": "Пропозиції ({count}):",
    "advisor.list.damaged": "Пошкоджений файл пропозиції {file}: {error}",
    "advisor.show.title": "Пропозиція {id}: {status}, {source}, створена {created}",
    "advisor.show.model": "Модель: {model}",
    "advisor.show.summary": "Підсумок: {summary}",
    "advisor.show.applied": "Застосовано {at}; резервна копія {backup}",
    "advisor.show.rolledBack": "Відкочено {at}",
    "advisor.preview.title": "Попередній перегляд {id} ({status})",
    "advisor.preview.summary": "Підсумок: {summary}",
    "advisor.preview.reason": "    причина: {reason}",
    "advisor.preview.affects":
      "Стосується нових запусків ролей: {roles}. Запущені сесії зберігають свою модель.",
    "advisor.preview.unverified":
      "Моделі не вдалося перевірити через OpenCode, тому застосувати пропозицію зараз не можна.",
    "advisor.apply.confirmHint": "Застосуйте її командою: ai-agent advisor apply {id} --yes",
    "advisor.apply.done": "Застосовано {id} (змін: {count}).",
    "advisor.apply.backup": "Резервна копія: {backup}",
    "advisor.apply.keepModel":
      "Запущені сесії зберігають свою модель; зміна стосується лише нових запусків.",
    "advisor.apply.rollbackHint": "Скасуйте її командою: ai-agent advisor rollback {id} --yes",
    "advisor.reject.done": "Пропозицію {id} відхилено.",
    "advisor.rollback.title": "Відкіт {id}:",
    "advisor.rollback.clear": "  {role}: {current} -> без ручного призначення",
    "advisor.rollback.confirmHint": "Відкотіть її командою: ai-agent advisor rollback {id} --yes",
    "advisor.rollback.done": "Відкочено {id}.",
    "advisor.rollback.removed": "  {role}: ручне призначення прибрано",
    "advisor.rollback.restored": "  {role}: відновлено {to}",
  },
};

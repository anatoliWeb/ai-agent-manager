export default {
  en: {
    "common.help.commands": "commands:",
    "common.help.more": "run `ai-agent <command> --help` for the syntax of one command",
    "common.err.missingCommand": "missing command",
    "common.err.unknownCommand": 'unknown command "{command}"',
    "common.err.wrongArgs": "wrong number of arguments",
    "common.err.optionNeedsValue": "option --{name} needs a value",
    "common.err.optionBoolean": "option --{name} takes true or false",
    "common.err.positiveInt": "option --{name} needs a positive integer",
    "common.err.unknownOption": "unknown option --{name}",
    "common.err.rollbackCombined": "--rollback cannot be combined with --from or --version",
    "common.err.backupNeedsRollback": "--backup is only used with --rollback",
    "common.err.keepRuntimeNeedsManaged": "--keep-runtime and --export-stats need --managed",
    "common.cmd.status": "profiles, provider health, role models, review state and session",
    "common.cmd.profiles": "list profiles",
    "common.cmd.agents": "list active and inactive roles",
    "common.cmd.models": "alias table; --check compares with `opencode models`",
    "common.cmd.providers":
      "logical providers, health, blocked list; --check lists logged-in providers",
    "common.cmd.validate": "validate registries, roles and profiles",
    "common.cmd.use":
      "set the local profile and regenerate the overlay; no argument shows the current one",
    "common.cmd.provider": "enable or disable a provider of the registry on this computer",
    "common.cmd.assign":
      "assign a model alias to a role by hand (allowed by the profile), or clear it",
    "common.cmd.stats":
      "usage statistics from OpenCode metadata (on by default; AI_STATS=0 or `config set stats.enabled false` turns it off)",
    "common.cmd.slots": "active agent slots, queue and file leases",
    "common.cmd.config":
      "effective settings with their source; user overrides that the web panel also uses",
    "common.cmd.task":
      "record the explicit outcome of a task (accepted, rejected, failed), its tests and review; used by analytics",
    "common.cmd.analytics":
      "success rate, tokens and time per task by model, agent or provider; deterministic recommendations and the savings simulator",
    "common.cmd.advisor":
      "optional AI Advisor: proposals for model assignments that you preview, confirm, apply and can roll back (needs advisor.enabled)",
    "common.cmd.web": "optional local web panel on a loopback address (needs web.enabled)",
    "common.cmd.git":
      "which manager files Git tracks in this project; stop tracking restorable ones",
    "common.cmd.apply": "regenerate the local overlay and the root opencode.jsonc",
    "common.cmd.install":
      "idempotent setup: runtime dir, .gitignore block, generated files, package script; --from copies the manager from a local clone into --root; --rollback undoes the last --from",
    "common.cmd.version": "installed manager version and the source it was installed from",
    "common.cmd.uninstall":
      "remove generated files, the .gitignore block and the runtime directory; --managed also removes the managed files of the lock, the lock and the bootstrap (plan without --yes)",
    "common.cmd.doctor": "check OpenCode, providers, models, plugin, overlay and Git ignore state",
    "common.cmd.preflight":
      "check the OpenCode runtime, role permissions and required tools before a supervised run",
    "common.cmd.run":
      "lite mode (default): start the OpenCode TUI; supervised mode (AI_AGENT_MODE=supervised or --supervised, alias --headless): supervised run with failover",
    "common.cmd.resume": "resume the interrupted session (supervised mode)",
    "common.cmd.mark": "record a completed side effect so resume does not repeat it",
    "common.cmd.marked": "exit 0 when the step is recorded, 1 otherwise",
    "common.yes": "yes",
    "common.no": "no",
    "common.none": "none",
    "common.on": "on",
    "common.off": "off",
    "common.profile.configured": "configured profile: {name}",
    "common.profile.effective": "effective profile: {name}",
    "common.state.paused": "state: paused (no usable provider for some roles)",
    "common.write.overlay": "overlay: {state} ({path})",
    "common.write.root": "root: {state} ({path})",
    "common.write.written": "written",
    "common.write.unchanged": "unchanged",
    "common.write.foreignSkipped": "foreign-skipped",
    "common.write.rootForeign":
      "root opencode.jsonc has no generated marker and was not overwritten; merge the keys of .opencode/opencode.jsonc into it by hand",
    "common.write.overlayForeign":
      ".opencode/opencode.jsonc has no generated marker and was not overwritten",
  },
  uk: {
    "common.help.commands": "команди:",
    "common.help.more":
      "виконайте `ai-agent <command> --help`, щоб побачити синтаксис однієї команди",
    "common.err.missingCommand": "не вказано команду",
    "common.err.unknownCommand": 'невідома команда "{command}"',
    "common.err.wrongArgs": "неправильна кількість аргументів",
    "common.err.optionNeedsValue": "параметр --{name} потребує значення",
    "common.err.optionBoolean": "параметр --{name} приймає true або false",
    "common.err.positiveInt": "параметр --{name} потребує додатного цілого числа",
    "common.err.unknownOption": "невідомий параметр --{name}",
    "common.err.rollbackCombined": "--rollback не можна поєднувати з --from або --version",
    "common.err.backupNeedsRollback": "--backup використовується лише з --rollback",
    "common.err.keepRuntimeNeedsManaged": "--keep-runtime і --export-stats потребують --managed",
    "common.cmd.status": "профілі, стан провайдерів, моделі ролей, стан рев'ю і сесія",
    "common.cmd.profiles": "список профілів",
    "common.cmd.agents": "список активних і неактивних ролей",
    "common.cmd.models": "таблиця псевдонімів; --check порівнює з `opencode models`",
    "common.cmd.providers":
      "логічні провайдери, стан, список заблокованих; --check показує підключених провайдерів",
    "common.cmd.validate": "перевірка реєстрів, ролей і профілів",
    "common.cmd.use":
      "задає локальний профіль і перегенеровує overlay; без аргументу показує поточний",
    "common.cmd.provider": "вмикає або вимикає провайдера реєстру на цьому комп'ютері",
    "common.cmd.assign":
      "вручну призначає ролі псевдонім моделі (дозволений профілем) або скасовує призначення",
    "common.cmd.stats":
      "статистика використання з метаданих OpenCode (типово ввімкнена; вимикається через AI_STATS=0 або `config set stats.enabled false`)",
    "common.cmd.slots": "активні слоти агентів, черга й блокування файлів",
    "common.cmd.config":
      "дійсні налаштування з джерелом; перевизначення користувача, які використовує й вебпанель",
    "common.cmd.task":
      "запис явного результату задачі (прийнято, відхилено, невдало), її тестів і рев'ю; використовується аналітикою",
    "common.cmd.analytics":
      "частка успіху, токени й час на задачу за моделлю, агентом або провайдером; детерміновані рекомендації та симулятор економії",
    "common.cmd.advisor":
      "необов'язковий AI Advisor: пропозиції призначень моделей, які ви переглядаєте, підтверджуєте, застосовуєте й можете скасувати (потрібен advisor.enabled)",
    "common.cmd.web": "необов'язкова локальна вебпанель на loopback-адресі (потрібен web.enabled)",
    "common.cmd.git":
      "які файли менеджера відстежує Git у цьому проєкті; зняття відстеження з відновлюваних",
    "common.cmd.apply": "перегенеровує локальний overlay і кореневий opencode.jsonc",
    "common.cmd.install":
      "ідемпотентне налаштування: каталог runtime, блок .gitignore, згенеровані файли, скрипт package; --from копіює менеджер із локального клону в --root; --rollback скасовує останній --from",
    "common.cmd.version": "встановлена версія менеджера і джерело, з якого її встановлено",
    "common.cmd.uninstall":
      "видаляє згенеровані файли, блок .gitignore і каталог runtime; --managed також видаляє керовані файли з lock-файла, сам lock-файл і bootstrap (без --yes показує план)",
    "common.cmd.doctor":
      "перевірка OpenCode, провайдерів, моделей, плагіна, overlay і ігнорування Git",
    "common.cmd.preflight":
      "перевіряє середовище OpenCode, дозволи ролей і потрібні інструменти перед запуском supervised",
    "common.cmd.run":
      "режим lite (типово): запускає TUI OpenCode; режим supervised (AI_AGENT_MODE=supervised або --supervised, псевдонім --headless): запуск під наглядом із перемиканням моделей",
    "common.cmd.resume": "відновлює перервану сесію (режим supervised)",
    "common.cmd.mark": "записує виконаний побічний ефект, щоб resume його не повторював",
    "common.cmd.marked": "код 0, якщо крок записано, інакше 1",
    "common.yes": "так",
    "common.no": "ні",
    "common.none": "немає",
    "common.on": "увімкнено",
    "common.off": "вимкнено",
    "common.profile.configured": "налаштований профіль: {name}",
    "common.profile.effective": "ефективний профіль: {name}",
    "common.state.paused": "стан: призупинено (немає придатного провайдера для деяких ролей)",
    "common.write.overlay": "локальний overlay: {state} ({path})",
    "common.write.root": "кореневий файл: {state} ({path})",
    "common.write.written": "записано",
    "common.write.unchanged": "без змін",
    "common.write.foreignSkipped": "чужий файл пропущено",
    "common.write.rootForeign":
      "кореневий opencode.jsonc не має маркера генерації й не був перезаписаний; перенесіть до нього ключі з .opencode/opencode.jsonc вручну",
    "common.write.overlayForeign":
      ".opencode/opencode.jsonc не має маркера генерації й не був перезаписаний",
  },
};

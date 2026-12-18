export default {
  en: {
    "git.err.notRepo": "not a Git repository: {path}",
    "git.err.action": 'unknown git action "{action}"; use status or untrack',
    "git.err.noLock":
      "no lock file: install the manager first with `ai-agent install --from <clone>`",
    "git.err.lockIncomplete":
      "the lock file has no commit, https or ssh remote, or version; reinstall with `ai-agent install --from <clone at a release tag>`",
    "git.err.noBootstrap":
      "{path} is missing or not listed in the lock; run `ai-agent install --from <clone> --version <x.y.z>` with a release that ships it",
    "git.err.bootstrapChanged":
      "{path} differs from the lock; restore it with `ai-agent install --from <clone> --force`",
    "git.err.changed":
      "files differ from the lock: {list}; restore them with `ai-agent install --from <clone> --force` before untracking",
    "git.err.rmFailed": "git rm --cached failed: {reason}",

    "git.state.tracked": "tracked",
    "git.state.modified": "modified",
    "git.state.untracked": "untracked",
    "git.state.ignored": "ignored",

    "git.status.mode": "git mode: {mode}",
    "git.status.noLock": "git mode: not installed from a clone (no lock file)",
    "git.status.none": "no manager files found",
    "git.status.summary": "{total} manager files: {states}",
    "git.status.class.pinned": "pin and bootstrap ({count}, tracked):",
    "git.status.class.source": "manager source ({count}, a submodule pointer):",
    "git.status.class.owned": "project-owned ({count}, tracked):",
    "git.status.class.restorable": "restorable engine ({count}, ignored in pinned mode):",
    "git.status.class.generated": "generated ({count}, ignored):",
    "git.status.class.local": "local ({count}, ignored):",

    "git.untrack.title":
      "git untrack: {count} file(s) leave the Git index; working files stay on disk",
    "git.untrack.file": "  untrack {path}",
    "git.untrack.keptTracked": "  stays tracked (not in the lock): {path}",
    "git.untrack.keeps":
      "stays tracked: the lock, the bootstrap and project-owned files (agents, config, profiles)",
    "git.untrack.refused": "refused: {reason}",
    "git.untrack.nothing": "nothing to untrack: this project is already in pinned mode",
    "git.untrack.submoduleMode":
      "nothing to untrack: this project uses the submodule mode and keeps no copy of the engine",
    "git.untrack.dryRun": "dry run: nothing changed; run again with --yes",
    "git.untrack.verifyFailed":
      "refused: the pinned source could not be verified (pass --from <clone at the pinned commit>):",
    "git.untrack.verified": "pinned source verified",
    "git.untrack.done": "untracked {count} file(s); working files are untouched",
    "git.untrack.backup": "backup: {path}",
    "git.untrack.lock": "lock: git mode is now pinned",
    "git.untrack.ignore": ".gitignore managed block: {action}",
    "git.untrack.notCommitted":
      "nothing was committed: review `git status`, then commit the lock, the bootstrap, .gitignore and package.json",
  },
  uk: {
    "git.err.notRepo": "це не репозиторій Git: {path}",
    "git.err.action": 'невідома дія git "{action}"; використайте status або untrack',
    "git.err.noLock":
      "немає lock-файлу: спершу встановіть менеджер через `ai-agent install --from <клон>`",
    "git.err.lockIncomplete":
      "у lock-файлі немає коміту, https- або ssh-адреси чи версії; встановіть заново через `ai-agent install --from <клон на теґу релізу>`",
    "git.err.noBootstrap":
      "{path} відсутній або не внесений у lock-файл; виконайте `ai-agent install --from <клон> --version <x.y.z>` з релізом, що його містить",
    "git.err.bootstrapChanged":
      "{path} відрізняється від lock-файлу; відновіть його через `ai-agent install --from <клон> --force`",
    "git.err.changed":
      "файли відрізняються від lock-файлу: {list}; перед вилученням з індексу відновіть їх через `ai-agent install --from <клон> --force`",
    "git.err.rmFailed": "git rm --cached завершився помилкою: {reason}",

    "git.state.tracked": "відстежується",
    "git.state.modified": "змінено",
    "git.state.untracked": "невідстежуваний",
    "git.state.ignored": "ігнорується",

    "git.status.mode": "режим git: {mode}",
    "git.status.noLock": "режим git: не встановлено з клону (немає lock-файлу)",
    "git.status.none": "файлів менеджера не знайдено",
    "git.status.summary": "файлів менеджера: {total}; {states}",
    "git.status.class.pinned": "фіксація і bootstrap ({count}, відстежуються):",
    "git.status.class.source": "джерело менеджера ({count}, вказівник субмодуля):",
    "git.status.class.owned": "власні файли проєкту ({count}, відстежуються):",
    "git.status.class.restorable": "відновлюваний рушій ({count}, у режимі pinned ігнорується):",
    "git.status.class.generated": "згенеровані ({count}, ігноруються):",
    "git.status.class.local": "локальні ({count}, ігноруються):",

    "git.untrack.title":
      "git untrack: з індексу Git буде вилучено файлів: {count}; робочі файли лишаються на диску",
    "git.untrack.file": "  вилучити з індексу {path}",
    "git.untrack.keptTracked": "  лишається відстежуваним (немає в lock-файлі): {path}",
    "git.untrack.keeps":
      "лишаються відстежуваними: lock-файл, bootstrap і власні файли проєкту (агенти, конфігурація, профілі)",
    "git.untrack.refused": "відмова: {reason}",
    "git.untrack.nothing": "нічого вилучати з індексу: проєкт уже в режимі pinned",
    "git.untrack.submoduleMode":
      "нічого вилучати з індексу: проєкт працює в режимі submodule й не тримає копії рушія",
    "git.untrack.dryRun": "пробний запуск: нічого не змінено; запустіть ще раз із --yes",
    "git.untrack.verifyFailed":
      "відмова: зафіксоване джерело не вдалося перевірити (передайте --from <клон на зафіксованому коміті>):",
    "git.untrack.verified": "зафіксоване джерело перевірено",
    "git.untrack.done": "вилучено з індексу файлів: {count}; робочі файли не змінено",
    "git.untrack.backup": "резервна копія: {path}",
    "git.untrack.lock": "lock-файл: режим git тепер pinned",
    "git.untrack.ignore": "керований блок .gitignore: {action}",
    "git.untrack.notCommitted":
      "нічого не закомічено: перегляньте `git status`, потім закомітьте lock-файл, bootstrap, .gitignore і package.json",
  },
};

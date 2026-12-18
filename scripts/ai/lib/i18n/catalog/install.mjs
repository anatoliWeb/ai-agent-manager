export default {
  en: {
    "install.yes": "yes",
    "install.no": "no",
    "install.none": "none",
    "install.nothing": "nothing",
    "install.noGit": "no git",

    "install.action.created": "created",
    "install.action.updated": "updated",
    "install.action.deleted": "deleted",
    "install.action.unchanged": "unchanged",
    "install.action.skipped": "skipped",

    "install.label.manifestPath": "manifest path",
    "install.label.lockKey": "lock key",
    "install.label.journalPath": "journal path",
    "install.reason.notPath": "not a path",
    "install.reason.drive": "drive letters, streams and NUL bytes are not allowed",
    "install.reason.backslash": "backslashes are not allowed",
    "install.reason.absolute": "absolute path",
    "install.reason.normalized": "must be a normalized relative path",
    "install.reason.unowned": "outside the folders the manager owns",
    "install.reason.outside": "outside the project",

    "install.err.pathNotAllowed": '{label} not allowed: "{path}" ({reason})',
    "install.err.notSource": "not a manager source: {path} does not exist",
    "install.err.manifestInvalid": "invalid manifest {path}: {reason}",
    "install.err.manifestName": 'manifest name must be "{expected}" (found "{found}")',
    "install.err.manifestVersion": "manifest has no version",
    "install.err.manifestGroups": "manifest has no groups",
    "install.err.groupInvalid": 'manifest group "{name}" is invalid',
    "install.err.lockInvalid": "{lock} is invalid: {reason}",
    "install.err.lockUnsupported": "unsupported lock format",
    "install.err.lockGitMode": 'gitMode must be "vendored", "pinned" or "submodule"',
    "install.err.lockPinned": "a pinned lock needs a commit and an https or ssh remote",
    "install.err.lockKind": 'bad entry for "{key}": kind must be managed or seed',
    "install.err.lockHash": 'bad entry for "{key}": sha256 must be 64 hex characters',
    "install.err.twoPlugins": "two copies of the plugin would run; remove or rename: {list}",
    "install.err.unmanagedEngine":
      "{engine} exists but was not installed by this tool (no {lock}); rerun with --force to adopt it (a backup is made)",
    "install.err.sameProject": "source and target are the same project",
    "install.err.insideTarget":
      "the running engine is inside the target project; pass --from <clone>",
    "install.err.noTarget": "target project does not exist: {path}",
    "install.err.noSource": "source does not exist: {path}",
    "install.err.versionMismatch":
      "version mismatch: requested {requested}, the source is {actual}; check out the matching tag in the clone",
    "install.err.pinnedNoCommit":
      "pinned mode needs a source that is a Git checkout with a commit; clone the manager with `git clone <url>` and check out the release tag",
    "install.err.pinnedNoRemote":
      "pinned mode needs an https or ssh `origin` remote on the source; run `git remote add origin <url>` in the clone",
    "install.err.pinnedDirty":
      "pinned mode needs a clean checkout, but the source has uncommitted changes; commit or stash them",
    "install.err.gitModeUnknown": 'unknown git mode "{mode}"; use vendored, pinned or submodule',
    "install.err.gitModeSwitch":
      "this project is in {current} mode; --git-mode {requested} cannot change it here (to move to pinned, run `ai-agent git untrack`)",
    "install.err.journalInvalid": "backup journal is invalid: {reason}",
    "install.err.journalNotObject": "not an object",
    "install.err.journalList": "{name} must be a list",
    "install.err.journalLockBefore": "lockBefore must be null or an object",
    "install.err.journalAfter": "afterSha256 must be an object",
    "install.err.journalHash": 'no valid hash for "{path}"',
    "install.err.noBackup": "no backup to roll back to",
    "install.err.backupMissing": 'backup "{stamp}" does not exist',
    "install.err.backupNoJournal": 'backup "{stamp}" has no journal',
    "install.err.alreadyRolledBack": 'backup "{stamp}" was already rolled back',
    "install.err.changedAfter":
      "files changed after the install: {list}; rerun with --force to roll back anyway (the current content is backed up first)",

    "install.note.customized": "customized",
    "install.note.removedModified": "removed upstream, modified locally",
    "install.note.noLongerInSource": "no longer in source",

    "install.line.source": "source: {name} {version} ({ref})",
    "install.line.conflict": "conflict (changed in the project): {path}",
    "install.line.kept": "kept ({note}): {path}",
    "install.line.forced": " (forced)",
    "install.line.unchanged": "unchanged: {count}",
    "install.line.summary":
      "install --from: created {created}, updated {updated}, unchanged {unchanged}, conflicts {conflicts}, kept {kept}, deleted {deleted}",
    "install.line.conflictsHint":
      "conflicts skipped: review the files, then rerun with --force to overwrite them (a backup is made) or keep the local changes",
    "install.line.pinned":
      "git mode: pinned; the engine files are ignored by Git and restored by node {bootstrap}",
    "install.line.dryRun": "dry run: nothing written",
    "install.line.backup": "backup: {path}",
    "install.line.warning": "warning: {message}",
    "install.line.error": "error: {message}",
    "install.line.stopped":
      "install stopped: the registry is invalid (use --force to write anyway)",
    "install.line.profile": "effective profile: {name}",
    "install.line.installedNothing": "installed: nothing changed",
    "install.line.installedDone": "installed: done",

    "install.target.runtime": ".opencode/runtime/",
    "install.target.gitignore": ".gitignore managed block",
    "install.target.gitattributes": ".gitattributes managed block",
    "install.target.generated": "generated configuration",
    "install.target.script": "package.json script {name}",
    "install.detail.markerStart": "start marker without end marker; fix by hand",
    "install.detail.noPackage": "no package.json",
    "install.detail.scriptDefined": "script already defined",
    "install.detail.notOverwritten":
      "foreign file without the manager marker; not overwritten. Merge enabled_providers, small_model and agent.* from .opencode/opencode.jsonc into it by hand (do not copy the generated-file header comment), or move the file and run ai-agent apply",

    "install.rollback.restored": "restored {path}",
    "install.rollback.removed": "removed {path}",
    "install.rollback.lockRemoved": "lock removed",
    "install.rollback.lockRestored": "lock restored",
    "install.rollback.safety": "current content of changed files saved: {path}",
    "install.rollback.summary": "install --rollback: restored {restored}, removed {removed}",
    "install.rollback.kept": "backup kept: .opencode/runtime/backups/{backup}",

    "install.version.notInstalled": "not installed from a clone (no lock file)",
    "install.version.ref": "ref: {value}",
    "install.version.commit": "commit: {value}",
    "install.version.remote": "remote: {value}",
    "install.version.gitMode": "git mode: {value}",
    "install.version.files": "files: managed {managed}, seed {seed}",
    "install.version.withTests": "with tests: {value}",
    "install.version.modified": "locally modified: {count}",

    "install.uninstall.would": "uninstall would remove: {targets}",
    "install.uninstall.confirm": "run again with --yes to remove them",
    "install.uninstall.removed": "removed: {target}",
    "install.uninstall.kept": "kept: {target}",
    "install.uninstall.nothing": "nothing to remove",
    "install.uninstall.keptStatic":
      "kept: registries, roles, profiles, scripts, .opencode/local.json",
    "install.uninstall.noMarker": "{name} (no generated marker)",
    "install.uninstall.blockKept": ".gitignore managed block (still protects: {list})",
    "install.leftover.local": ".opencode/local.json",
    "install.leftover.runtime": ".opencode/runtime/ (files the manager did not create)",
    "install.leftover.engine": "scripts/ai/ (restored engine files)",

    "install.doctor.noLock": "not installed from a clone (no lock file)",
    "install.doctor.lock": "version {version} from {source}",
    "install.doctor.mode.vendored": "vendored: the engine files are tracked by this project",
    "install.doctor.mode.pinned":
      "pinned: the engine is ignored by Git and restored by node {path}",
    "install.doctor.modified": "{count} managed file(s) differ from the lock: {list}",
    "install.doctor.absent": "{count} managed file(s) are missing: {list}; {hint}",
    "install.doctor.missing.vendored": "run `ai-agent install --from <clone>`",
    "install.doctor.missing.pinned": "run `node {path}`",
    "install.doctor.pristine": "all {count} managed files match the lock",
    "install.doctor.submodule.ok": "{path}: initialised, HEAD equals the locked commit",
    "install.doctor.submodule.absent":
      "{path}: not initialised; run `git submodule update --init -- {path}` (or `node {bootstrap}`)",
    "install.doctor.submodule.moved":
      "{path}: HEAD {head} is not the locked commit {commit}; run `git -C {path} checkout {commit}` or reinstall with `ai-agent install --from {path}`",
    "install.doctor.submodule.dirty":
      "{path}: tracked files of the submodule have uncommitted changes, and the launcher loads this code at every OpenCode start; inspect them with `git -C {path} status` and discard them with `git -C {path} checkout -- .`",

    "install.err.lockSubmodule":
      "submodule must be a relative path inside the project, made of letters, digits, '.', '_' and '-' separated by '/'",
    "install.err.submodulePath":
      "the submodule path {path} is not allowed: use only letters, digits, '.', '_' and '-' in folder names, separated by '/', without '.' or '..'; nothing was written",
    "install.err.submoduleNotRegistered":
      "the source is not a registered Git submodule of this project; add it with `git submodule add <url> <path>` and run the installer from that folder",
    "install.err.twoIntegrations":
      "the registered submodule {path} cannot be combined with the {mode} mode: that would be two integrations of the manager; use the submodule mode (the default for a submodule) or remove the engine copy",
    "install.err.submoduleSwitch":
      "this project uses the submodule mode; --git-mode {requested} cannot change it (run `ai-agent uninstall --managed`, then install again)",
    "install.err.submoduleNoRemote":
      "the submodule {path} needs an https or ssh `origin` remote; check `git -C {path} remote -v`",
    "install.err.submoduleDirty":
      "the submodule {path} has uncommitted changes; commit or discard them (`git -C {path} status`) and check out the stable tag",
    "install.err.submoduleTag":
      "the submodule {path} is not at the release tag {tag}; check it out with `git -C {path} checkout --detach {tag}`",
    "install.err.submoduleNoTests":
      "--with-tests is not used in the submodule mode: the manager tests run inside the submodule",
    "install.err.migrateModified":
      "engine copies differ from the lock and nothing was changed: {list}; restore them with `ai-agent install --from <clone> --force` or drop your edits before the migration",
    "install.line.submoduleMode":
      "git mode: submodule; the engine stays in the submodule and the launcher {launcher} loads it; no copy of the engine is made",
    "install.line.migration":
      "migration to the submodule mode (from {from}): {count} engine file(s) leave the project",
    "install.line.unstaged":
      "removed {count} file(s) from the Git index (git rm --cached); nothing was committed",
    "install.line.willUnstage":
      "{count} of them are tracked by Git; --yes also removes them from the index (nothing is committed)",
    "install.line.migrateConfirm":
      "the migration is a dry run until confirmed: run again with --yes to apply it",
    "install.rollback.restaged": "put {count} file(s) back into the Git index",
    "install.doctor.mode.submodule":
      "submodule: the engine runs from the submodule through the launcher; no copy in this project",
    "install.doctor.missing.submodule": "run `node {path}`",
    "install.doctor.twoIntegrations":
      "{path} exists next to the submodule {submodule}: two integrations of the manager; remove the copy (`ai-agent install --rollback` undoes a migration)",
    "install.managed.plan.launcher": "remove: {path} (plugin launcher)",
    "install.managed.done.launcher": "removed: {path} (plugin launcher)",
    "install.err.linkEscape":
      "refusing to touch {path}: a link in its folder path leads outside the project",
    "install.line.submodule": "submodule: {path} (recorded in the lock)",
    "install.line.vendoredHint":
      "git mode: vendored; to stop tracking the engine files run `ai-agent git untrack`",
    "install.version.submodule":
      "submodule: {path}; initialised: {initialised}; HEAD equals the locked commit: {matches}",
    "install.version.compat": "compatibility: node {node}, opencode {opencode}",

    "install.managed.notInstalled":
      "nothing to remove: no lock file and no managed .gitignore block; the manager is not installed here",
    "install.managed.exportInRuntime": "the export file must be outside .opencode/runtime: {path}",
    "install.managed.exportExists": "the export file already exists: {path}; choose a new file",
    "install.managed.exportFailed": "statistics export failed: {reason}",
    "install.managed.plan.title": "uninstall --managed: plan",
    "install.managed.plan.export": "export: statistics to {path} before the removal",
    "install.managed.plan.files": "remove: {count} managed file(s) whose content equals the lock",
    "install.managed.plan.changed": "keep (changed locally): {path}",
    "install.managed.plan.bootstrap": "remove: {path} (bootstrap)",
    "install.managed.plan.lock": "remove: {path} (lock file)",
    "install.managed.plan.generated": "remove: {path} (generated configuration)",
    "install.managed.plan.foreign": "keep: {path} (no generated marker)",
    "install.managed.plan.script": "remove: package.json script {name}",
    "install.managed.plan.block": "remove: .gitignore managed block",
    "install.managed.plan.attributes": "remove: .gitattributes managed block",
    "install.managed.done.attributes": "removed: .gitattributes managed block",
    "install.managed.plan.localJson":
      "note: .opencode/local.json will no longer be ignored by Git; add it to your own .gitignore or delete it",
    "install.managed.done.localJson":
      "note: .opencode/local.json is no longer ignored by Git; add it to your own .gitignore or delete it",
    "install.managed.plan.runtime":
      "remove: .opencode/runtime/ (state, statistics, advisor data and backups)",
    "install.managed.plan.runtimeKept": "keep: .opencode/runtime/ (--keep-runtime)",
    "install.managed.plan.unknown":
      "keep: .opencode/runtime/ (files the manager did not create: {list})",
    "install.managed.plan.never":
      "never touched: own agents, config, profiles, .opencode/local.json, AGENTS.md, OpenSpec, other project files and the submodule",
    "install.managed.plan.confirm": "run again with --yes to apply the plan",
    "install.managed.done.export": "exported: statistics written to {path}",
    "install.managed.done.files": "removed: {count} managed file(s)",
    "install.managed.done.changed": "kept (changed locally): {path}",
    "install.managed.done.bootstrap": "removed: {path} (bootstrap)",
    "install.managed.done.lock": "removed: {path} (lock file)",
    "install.managed.done.generated": "removed: {path} (generated configuration)",
    "install.managed.done.foreign": "kept: {path} (no generated marker)",
    "install.managed.done.script": "removed: package.json script {name}",
    "install.managed.done.block": "removed: .gitignore managed block",
    "install.managed.done.runtime": "removed: .opencode/runtime/",
    "install.managed.done.runtimeKept": "kept: .opencode/runtime/ (--keep-runtime)",
    "install.managed.done.unknown":
      "kept: .opencode/runtime/ (files the manager did not create: {list})",
    "install.managed.done.submodule":
      "the submodule {path} stays; to remove it run `git submodule deinit -f {path}` and `git rm -f {path}`, then delete .git/modules/{path}",
    "install.managed.done.committed": "nothing was committed or unstaged; review `git status`",
  },
  uk: {
    "install.yes": "так",
    "install.no": "ні",
    "install.none": "немає",
    "install.nothing": "нічого",
    "install.noGit": "без git",

    "install.action.created": "створено",
    "install.action.updated": "оновлено",
    "install.action.deleted": "видалено",
    "install.action.unchanged": "без змін",
    "install.action.skipped": "пропущено",

    "install.label.manifestPath": "шлях маніфесту",
    "install.label.lockKey": "ключ lock-файлу",
    "install.label.journalPath": "шлях журналу",
    "install.reason.notPath": "це не шлях",
    "install.reason.drive": "літери дисків, потоки й байти NUL заборонені",
    "install.reason.backslash": "зворотні скісні риски заборонені",
    "install.reason.absolute": "абсолютний шлях",
    "install.reason.normalized": "має бути нормалізований відносний шлях",
    "install.reason.unowned": "поза каталогами менеджера",
    "install.reason.outside": "поза проєктом",

    "install.err.pathNotAllowed": '{label}: шлях "{path}" заборонено ({reason})',
    "install.err.notSource": "це не джерело менеджера: {path} не існує",
    "install.err.manifestInvalid": "некоректний маніфест {path}: {reason}",
    "install.err.manifestName": 'назва в маніфесті має бути "{expected}" (знайдено "{found}")',
    "install.err.manifestVersion": "у маніфесті немає версії",
    "install.err.manifestGroups": "у маніфесті немає груп",
    "install.err.groupInvalid": 'група маніфесту "{name}" некоректна',
    "install.err.lockInvalid": "{lock} некоректний: {reason}",
    "install.err.lockUnsupported": "непідтримуваний формат lock-файлу",
    "install.err.lockGitMode": 'gitMode має бути "vendored", "pinned" або "submodule"',
    "install.err.lockPinned":
      "для режиму pinned у lock-файлі потрібні коміт і віддалений https- або ssh-адрес",
    "install.err.lockKind": 'некоректний запис "{key}": kind має бути managed або seed',
    "install.err.lockHash": 'некоректний запис "{key}": sha256 має мати 64 шістнадцяткові символи',
    "install.err.twoPlugins": "запустилися б дві копії плагіна; видаліть або перейменуйте: {list}",
    "install.err.unmanagedEngine":
      "{engine} існує, але його встановив не цей інструмент (немає {lock}); повторіть із --force, щоб взяти його під керування (буде резервна копія)",
    "install.err.sameProject": "джерело і ціль — той самий проєкт",
    "install.err.insideTarget":
      "рушій, що працює, лежить усередині цільового проєкту; передайте --from <клон>",
    "install.err.noTarget": "цільового проєкту не існує: {path}",
    "install.err.noSource": "джерела не існує: {path}",
    "install.err.versionMismatch":
      "версії не збігаються: запитано {requested}, у джерелі {actual}; перейдіть у клоні на відповідний тег",
    "install.err.pinnedNoCommit":
      "режиму pinned потрібне джерело — Git-репозиторій із комітом; клонуйте менеджер через `git clone <url>` і перейдіть на тег релізу",
    "install.err.pinnedNoRemote":
      "режиму pinned потрібен віддалений https- або ssh-адрес `origin` у джерелі; виконайте в клоні `git remote add origin <url>`",
    "install.err.pinnedDirty":
      "режиму pinned потрібен чистий клон, а в джерелі є незафіксовані зміни; закомітьте або відкладіть їх",
    "install.err.gitModeUnknown":
      'невідомий режим git "{mode}"; використайте vendored, pinned або submodule',
    "install.err.gitModeSwitch":
      "проєкт працює в режимі {current}; --git-mode {requested} тут його не змінить (щоб перейти на pinned, виконайте `ai-agent git untrack`)",
    "install.err.journalInvalid": "журнал резервної копії некоректний: {reason}",
    "install.err.journalNotObject": "це не об'єкт",
    "install.err.journalList": "{name} має бути списком",
    "install.err.journalLockBefore": "lockBefore має бути null або об'єктом",
    "install.err.journalAfter": "afterSha256 має бути об'єктом",
    "install.err.journalHash": 'немає коректного хешу для "{path}"',
    "install.err.noBackup": "немає резервної копії для відкату",
    "install.err.backupMissing": 'резервної копії "{stamp}" не існує',
    "install.err.backupNoJournal": 'у резервної копії "{stamp}" немає журналу',
    "install.err.alreadyRolledBack": 'резервну копію "{stamp}" уже відкотили',
    "install.err.changedAfter":
      "файли змінено після встановлення: {list}; повторіть із --force, щоб усе одно відкотити (поточний вміст спершу збережеться)",

    "install.note.customized": "змінено в проєкті",
    "install.note.removedModified": "видалено в джерелі, змінено локально",
    "install.note.noLongerInSource": "більше немає в джерелі",

    "install.line.source": "джерело: {name} {version} ({ref})",
    "install.line.conflict": "конфлікт (змінено в проєкті): {path}",
    "install.line.kept": "залишено ({note}): {path}",
    "install.line.forced": " (примусово)",
    "install.line.unchanged": "без змін: {count}",
    "install.line.summary":
      "install --from: створено {created}, оновлено {updated}, без змін {unchanged}, конфліктів {conflicts}, залишено {kept}, видалено {deleted}",
    "install.line.conflictsHint":
      "конфлікти пропущено: перегляньте файли, потім повторіть із --force, щоб перезаписати їх (буде резервна копія), або залиште локальні зміни",
    "install.line.pinned":
      "режим git: pinned; файли рушія ігноруються Git і відновлюються через node {bootstrap}",
    "install.line.dryRun": "пробний запуск: нічого не записано",
    "install.line.backup": "резервна копія: {path}",
    "install.line.warning": "застереження: {message}",
    "install.line.error": "помилка: {message}",
    "install.line.stopped": "встановлення зупинено: реєстр некоректний (--force запише попри це)",
    "install.line.profile": "діючий профіль: {name}",
    "install.line.installedNothing": "встановлено: нічого не змінилося",
    "install.line.installedDone": "встановлено: готово",

    "install.target.runtime": "каталог .opencode/runtime/",
    "install.target.gitignore": "керований блок .gitignore",
    "install.target.gitattributes": "керований блок .gitattributes",
    "install.target.generated": "згенерована конфігурація",
    "install.target.script": "скрипт {name} у package.json",
    "install.detail.markerStart": "є початковий маркер без кінцевого; виправте вручну",
    "install.detail.noPackage": "немає package.json",
    "install.detail.scriptDefined": "скрипт уже визначено",
    "install.detail.notOverwritten":
      "чужий файл без маркера менеджера; не перезаписано. Перенесіть enabled_providers, small_model та agent.* з .opencode/opencode.jsonc у нього вручну (без службового коментаря в заголовку) або перенесіть файл і виконайте ai-agent apply",

    "install.rollback.restored": "відновлено {path}",
    "install.rollback.removed": "видалено {path}",
    "install.rollback.lockRemoved": "lock-файл видалено",
    "install.rollback.lockRestored": "lock-файл відновлено",
    "install.rollback.safety": "поточний вміст змінених файлів збережено: {path}",
    "install.rollback.summary": "install --rollback: відновлено {restored}, видалено {removed}",
    "install.rollback.kept": "резервну копію збережено: .opencode/runtime/backups/{backup}",

    "install.version.notInstalled": "не встановлено з клону (немає lock-файлу)",
    "install.version.ref": "тег: {value}",
    "install.version.commit": "коміт: {value}",
    "install.version.remote": "віддалений репозиторій: {value}",
    "install.version.gitMode": "режим git: {value}",
    "install.version.files": "файли: керованих {managed}, початкових {seed}",
    "install.version.withTests": "з тестами: {value}",
    "install.version.modified": "змінено локально: {count}",

    "install.uninstall.would": "uninstall видалив би: {targets}",
    "install.uninstall.confirm": "запустіть ще раз із --yes, щоб видалити",
    "install.uninstall.removed": "видалено: {target}",
    "install.uninstall.kept": "залишено: {target}",
    "install.uninstall.nothing": "нічого видаляти",
    "install.uninstall.keptStatic":
      "залишено: реєстри, ролі, профілі, скрипти, .opencode/local.json",
    "install.uninstall.noMarker": "{name} (без маркера генерації)",
    "install.uninstall.blockKept": "керований блок .gitignore (ще захищає: {list})",
    "install.leftover.local": "локальний файл .opencode/local.json",
    "install.leftover.runtime": "каталог .opencode/runtime/ (файли, яких менеджер не створював)",
    "install.leftover.engine": "каталог scripts/ai/ (відновлені файли рушія)",

    "install.doctor.noLock": "не встановлено з клону (немає lock-файлу)",
    "install.doctor.lock": "версія {version} з {source}",
    "install.doctor.mode.vendored": "vendored: файли рушія відстежує цей проєкт",
    "install.doctor.mode.pinned": "pinned: рушій ігнорується Git і відновлюється через node {path}",
    "install.doctor.modified": "керованих файлів, що відрізняються від lock-файлу: {count}: {list}",
    "install.doctor.absent": "керованих файлів немає на місці: {count}: {list}; {hint}",
    "install.doctor.missing.vendored": "виконайте `ai-agent install --from <клон>`",
    "install.doctor.missing.pinned": "виконайте `node {path}`",
    "install.doctor.pristine": "усі керовані файли ({count}) збігаються з lock-файлом",
    "install.doctor.submodule.ok":
      "{path}: ініціалізовано, HEAD збігається із зафіксованим комітом",
    "install.doctor.submodule.absent":
      "{path}: не ініціалізовано; виконайте `git submodule update --init -- {path}` (або `node {bootstrap}`)",
    "install.doctor.submodule.moved":
      "{path}: HEAD {head} не збігається із зафіксованим комітом {commit}; виконайте `git -C {path} checkout {commit}` або перевстановіть через `ai-agent install --from {path}`",
    "install.doctor.submodule.dirty":
      "{path}: відстежувані файли субмодуля мають незафіксовані зміни, а лаунчер завантажує цей код під час кожного запуску OpenCode; перегляньте їх через `git -C {path} status` і скасуйте через `git -C {path} checkout -- .`",

    "install.err.lockSubmodule":
      "субмодуль має бути відносним шляхом усередині проєкту з літер, цифр, '.', '_' і '-', розділених '/'",
    "install.err.submodulePath":
      "шлях субмодуля {path} не дозволено: у назвах тек використовуйте лише літери, цифри, '.', '_' і '-', розділені '/', без '.' і '..'; нічого не записано",
    "install.err.submoduleNotRegistered":
      "джерело не є зареєстрованим субмодулем Git цього проєкту; додайте його через `git submodule add <url> <шлях>` і запустіть інсталятор із цієї теки",
    "install.err.twoIntegrations":
      "зареєстрований субмодуль {path} не поєднується з режимом {mode}: це були б дві інтеграції менеджера; скористайтеся режимом submodule (типовим для субмодуля) або приберіть копію рушія",
    "install.err.submoduleSwitch":
      "проєкт працює в режимі submodule; --git-mode {requested} його не змінить (виконайте `ai-agent uninstall --managed`, потім встановіть заново)",
    "install.err.submoduleNoRemote":
      "субмодулю {path} потрібен віддалений https- або ssh-адрес `origin`; перевірте `git -C {path} remote -v`",
    "install.err.submoduleDirty":
      "у субмодулі {path} є незафіксовані зміни; закомітьте або скасуйте їх (`git -C {path} status`) і перейдіть на стабільний тег",
    "install.err.submoduleTag":
      "субмодуль {path} не стоїть на теґу релізу {tag}; перейдіть на нього: `git -C {path} checkout --detach {tag}`",
    "install.err.submoduleNoTests":
      "--with-tests не потрібен у режимі submodule: тести менеджера запускаються всередині субмодуля",
    "install.err.migrateModified":
      "копії рушія відрізняються від lock-файлу, нічого не змінено: {list}; відновіть їх через `ai-agent install --from <клон> --force` або відмовтеся від своїх правок перед міграцією",
    "install.line.submoduleMode":
      "режим git: submodule; рушій лишається в субмодулі, його підключає лаунчер {launcher}; копія рушія не створюється",
    "install.line.migration":
      "міграція в режим submodule (із {from}): файлів рушія, що покидають проєкт: {count}",
    "install.line.unstaged":
      "вилучено з індексу Git файлів: {count} (git rm --cached); нічого не закомічено",
    "install.line.willUnstage":
      "із них {count} відстежує Git; --yes також вилучить їх з індексу (нічого не комітиться)",
    "install.line.migrateConfirm":
      "міграція — це пробний запуск, доки її не підтверджено: запустіть ще раз із --yes",
    "install.rollback.restaged": "повернуто в індекс Git файлів: {count}",
    "install.doctor.mode.submodule":
      "submodule: рушій працює із субмодуля через лаунчер; копії в цьому проєкті немає",
    "install.doctor.missing.submodule": "виконайте `node {path}`",
    "install.doctor.twoIntegrations":
      "{path} існує поруч із субмодулем {submodule}: дві інтеграції менеджера; приберіть копію (`ai-agent install --rollback` скасовує міграцію)",
    "install.managed.plan.launcher": "видалити: {path} (лаунчер плагіна)",
    "install.managed.done.launcher": "видалено: {path} (лаунчер плагіна)",
    "install.err.linkEscape":
      "відмова чіпати {path}: посилання в шляху до його каталогу веде за межі проєкту",
    "install.line.submodule": "субмодуль: {path} (записано в lock-файл)",
    "install.line.vendoredHint":
      "режим git: vendored; щоб припинити відстеження файлів рушія, виконайте `ai-agent git untrack`",
    "install.version.submodule":
      "субмодуль: {path}; ініціалізовано: {initialised}; HEAD збігається із зафіксованим комітом: {matches}",
    "install.version.compat": "сумісність: node {node}, opencode {opencode}",

    "install.managed.notInstalled":
      "нічого видаляти: немає ні lock-файлу, ні керованого блоку .gitignore; менеджер тут не встановлено",
    "install.managed.exportInRuntime": "файл експорту має лежати поза .opencode/runtime: {path}",
    "install.managed.exportExists": "файл експорту вже існує: {path}; виберіть новий файл",
    "install.managed.exportFailed": "не вдалося експортувати статистику: {reason}",
    "install.managed.plan.title": "uninstall --managed: план",
    "install.managed.plan.export": "експорт: статистика у {path} перед видаленням",
    "install.managed.plan.files":
      "видалити: керованих файлів, що збігаються з lock-файлом: {count}",
    "install.managed.plan.changed": "залишити (змінено локально): {path}",
    "install.managed.plan.bootstrap": "видалити: {path} (bootstrap)",
    "install.managed.plan.lock": "видалити: {path} (lock-файл)",
    "install.managed.plan.generated": "видалити: {path} (згенерована конфігурація)",
    "install.managed.plan.foreign": "залишити: {path} (немає маркера генерації)",
    "install.managed.plan.script": "видалити: скрипт {name} у package.json",
    "install.managed.plan.block": "видалити: керований блок .gitignore",
    "install.managed.plan.attributes": "видалити: керований блок .gitattributes",
    "install.managed.done.attributes": "видалено: керований блок .gitattributes",
    "install.managed.plan.localJson":
      "примітка: .opencode/local.json більше не ігноруватиметься Git; додайте його у власний .gitignore або видаліть",
    "install.managed.done.localJson":
      "примітка: .opencode/local.json більше не ігнорується Git; додайте його у власний .gitignore або видаліть",
    "install.managed.plan.runtime":
      "видалити: .opencode/runtime/ (стан, статистика, дані адвайзера та резервні копії)",
    "install.managed.plan.runtimeKept": "залишити: .opencode/runtime/ (--keep-runtime)",
    "install.managed.plan.unknown":
      "залишити: .opencode/runtime/ (файли, яких менеджер не створював: {list})",
    "install.managed.plan.never":
      "не чіпаємо: власних агентів, конфігурацію, профілі, .opencode/local.json, AGENTS.md, OpenSpec, інші файли проєкту та субмодуль",
    "install.managed.plan.confirm": "запустіть ще раз із --yes, щоб виконати план",
    "install.managed.done.export": "експортовано: статистику записано у {path}",
    "install.managed.done.files": "видалено: керованих файлів: {count}",
    "install.managed.done.changed": "залишено (змінено локально): {path}",
    "install.managed.done.bootstrap": "видалено: {path} (bootstrap)",
    "install.managed.done.lock": "видалено: {path} (lock-файл)",
    "install.managed.done.generated": "видалено: {path} (згенерована конфігурація)",
    "install.managed.done.foreign": "залишено: {path} (немає маркера генерації)",
    "install.managed.done.script": "видалено: скрипт {name} у package.json",
    "install.managed.done.block": "видалено: керований блок .gitignore",
    "install.managed.done.runtime": "видалено: .opencode/runtime/",
    "install.managed.done.runtimeKept": "залишено: .opencode/runtime/ (--keep-runtime)",
    "install.managed.done.unknown":
      "залишено: .opencode/runtime/ (файли, яких менеджер не створював: {list})",
    "install.managed.done.submodule":
      "субмодуль {path} залишається; щоб прибрати його, виконайте `git submodule deinit -f {path}` і `git rm -f {path}`, потім видаліть .git/modules/{path}",
    "install.managed.done.committed":
      "нічого не закомічено й не зняно зі стейджингу; перегляньте `git status`",
  },
};

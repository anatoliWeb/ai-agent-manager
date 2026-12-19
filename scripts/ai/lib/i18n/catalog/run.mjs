export default {
  en: {
    "run.result": "result: {status}",
    "run.session": "session: {id}",
    "run.switches": "switches: {count}",
    "run.done": "done",
    "run.marked": "marked: {id}",
    "run.notMarked": "not marked: {id}",
    "run.err.promptBoth": "give the prompt as words or with --prompt-file, not both",
    "run.err.promptFileMissing": "prompt file not found: {file}",
    "run.err.promptFileEmpty": "the prompt file is empty",
    "run.err.promptNeeded": "headless run needs a prompt: words after -- or --prompt-file",
    "run.err.unexpectedArg": 'unexpected argument "{arg}"; put the prompt after --',
    "run.err.interactiveConflict":
      "--interactive cannot be combined with --supervised or --headless",
    "run.err.promptFileNeedsSupervised":
      "--prompt-file needs supervised mode (AI_AGENT_MODE=supervised or --supervised)",
    "run.err.resumeNeedsSupervised":
      "resume needs supervised mode (AI_AGENT_MODE=supervised or --supervised)",
    "run.err.markNeedsId": "mark needs a step id",
    "run.err.markedNeedsId": "marked needs a step id",
    "run.log.switch": "[ai-agent] switch {from} -> {to} ({reason})",
    "run.log.assignment": "[ai-agent] {role} -> {model}{variant}, profile {configured}/{effective}",
    "run.log.serverStart": "[ai-agent] starting OpenCode server",
    "run.log.retry": "[ai-agent] {reason}; retry {attempt}/{max} in {seconds}s",
    "run.adapter.unknownVersion": "OpenCode version unknown; using the default adapter",
    "run.allDown": "all providers down",
    "run.msg.roleInactive": 'role "{role}" is not an active role',
    "run.msg.anotherRun": "another run is active (pid {pid}); wait for it or stop it first",
    "run.msg.anotherRunShort": "another run is active (pid {pid})",
    "run.msg.configInvalid": "configuration invalid: {errors}",
    "run.msg.paused":
      'paused: no allowed provider is available ({reason}). Run "ai-agent resume" after the cooldown or after you fix the login.',
    "run.msg.emptyPrompt": "empty prompt",
    "run.msg.stopped": "stopped by the user",
    "run.msg.notProviderFault": "{class}: {message} (not a provider fault; health unchanged)",
    "run.msg.pausedAgain":
      "paused: {reason} again after the provider was excluded for this task (no loop)",
    "run.msg.fallbackOff": "{reason}; automatic fallback is off (AI_AUTO_FALLBACK=false)",
    "run.msg.switchLimit": "paused: switch limit reached ({max}) after {reason}",
    "run.msg.noSession": "no session record: nothing to resume",
    "run.msg.alreadyDone": "the last run is already done",
    "run.msg.noPromptFile": "the record has no session id and no prompt file",
    "run.cause.permissionStuck": "a permission request could not be rejected",
    "run.cause.permissionRejected":
      'OpenCode requested permission "{permission}" that the configured role did not allow; the session family was stopped',
    "run.cause.toolStalled": "a tool did not finish within {seconds}s",
    "run.cause.serverLost": "OpenCode server lost {detail}",
    "run.cause.notProvider": "{message} (not a provider fault)",
    "run.cause.subagentUnknown":
      "a subagent failed and its model is unknown ({class}); no provider was charged",
    "run.preflight.missingTool": "required runtime tool is missing: {tool}",
    "run.preflight.optionalTool": "optional runtime tool is unavailable: {tool}",
    "run.preflight.brokenTool": "required runtime tool is found but does not run: {tool}",
    "run.preflight.brokenOptionalTool": "optional runtime tool is found but does not run: {tool}",
    "run.preflight.nodeVersion":
      "Node.js {found} is too old in the runtime; {required}+ is required",
    "run.preflight.agentConfig":
      'could not read effective OpenCode permissions for role "{role}": {detail}',
    "run.preflight.bashDisabled": 'shell access is disabled for implementation role "{role}"',
    "run.preflight.commandPermission": 'role "{role}" does not allow the safe command "{command}"',
    "run.preflight.dangerNotDenied":
      'role "{role}" does not explicitly deny dangerous command "{command}"',
    "run.preflight.editPermission": 'role "{role}" cannot edit files in the workspace',
    "run.preflight.taskPermission":
      'coordinator "{role}" cannot delegate to "{child}" under the effective permissions',
    "run.preflight.launcher": "OpenCode launcher is unavailable: {detail}",
    "run.preflight.runtimeProbe": "could not inspect the OpenCode runtime: {detail}",
    "run.preflight.cwdMismatch":
      "OpenCode runtime started in a different workspace (expected {expected}, got {actual})",
    "run.preflight.passed":
      "preflight passed: runtime tools and effective role permissions are ready",
    "run.preflight.failed": "preflight blocked the run before any model prompt:",
    "run.interactive.invalidRegistry": "registry invalid: {errors}",
    "run.interactive.noProvider": 'no allowed provider is available; see "ai-agent status"',
  },
  uk: {
    "run.result": "результат: {status}",
    "run.session": "сесія: {id}",
    "run.switches": "перемикань: {count}",
    "run.done": "готово",
    "run.marked": "позначено: {id}",
    "run.notMarked": "не позначено: {id}",
    "run.err.promptBoth": "задайте промпт словами або через --prompt-file, але не обома способами",
    "run.err.promptFileMissing": "файл промпта не знайдено: {file}",
    "run.err.promptFileEmpty": "файл промпта порожній",
    "run.err.promptNeeded": "headless-запуск потребує промпта: слова після -- або --prompt-file",
    "run.err.unexpectedArg": 'неочікуваний аргумент "{arg}"; промпт пишіть після --',
    "run.err.interactiveConflict":
      "--interactive не можна поєднувати з --supervised або --headless",
    "run.err.promptFileNeedsSupervised":
      "--prompt-file потребує режиму supervised (AI_AGENT_MODE=supervised або --supervised)",
    "run.err.resumeNeedsSupervised":
      "resume потребує режиму supervised (AI_AGENT_MODE=supervised або --supervised)",
    "run.err.markNeedsId": "mark потребує id кроку",
    "run.err.markedNeedsId": "marked потребує id кроку",
    "run.log.switch": "[ai-agent] перемикання {from} -> {to} ({reason})",
    "run.log.assignment": "[ai-agent] {role} -> {model}{variant}, профіль {configured}/{effective}",
    "run.log.serverStart": "[ai-agent] запуск сервера OpenCode",
    "run.log.retry": "[ai-agent] {reason}; повтор {attempt}/{max} через {seconds}s",
    "run.adapter.unknownVersion": "версія OpenCode невідома; використано типовий адаптер",
    "run.allDown": "усі провайдери недоступні",
    "run.msg.roleInactive": 'роль "{role}" не є активною',
    "run.msg.anotherRun":
      "інший запуск активний (pid {pid}); дочекайтеся його завершення або зупиніть його",
    "run.msg.anotherRunShort": "інший запуск активний (pid {pid})",
    "run.msg.configInvalid": "конфігурація недійсна: {errors}",
    "run.msg.paused":
      'призупинено: немає дозволеного провайдера ({reason}). Виконайте "ai-agent resume" після cooldown або після виправлення логіну.',
    "run.msg.emptyPrompt": "порожній промпт",
    "run.msg.stopped": "зупинено користувачем",
    "run.msg.notProviderFault": "{class}: {message} (це не збій провайдера; стан не змінено)",
    "run.msg.pausedAgain":
      "призупинено: {reason} знову після виключення провайдера для цієї задачі (без циклу)",
    "run.msg.fallbackOff": "{reason}; автоматичне перемикання вимкнено (AI_AUTO_FALLBACK=false)",
    "run.msg.switchLimit": "призупинено: досягнуто ліміт перемикань ({max}) після {reason}",
    "run.msg.noSession": "немає запису сесії: нічого відновлювати",
    "run.msg.alreadyDone": "останній запуск уже завершено",
    "run.msg.noPromptFile": "у записі немає id сесії та файла промпта",
    "run.cause.permissionStuck": "запит дозволу не вдалося відхилити",
    "run.cause.permissionRejected":
      'OpenCode запросив дозвіл "{permission}", якого немає в політиці ролі; сімейство сесій зупинено',
    "run.cause.toolStalled": "інструмент не завершився за {seconds}s",
    "run.cause.serverLost": "втрачено сервер OpenCode {detail}",
    "run.cause.notProvider": "{message} (це не збій провайдера)",
    "run.cause.subagentUnknown":
      "субагент завершився помилкою, його модель невідома ({class}); жоден провайдер не враховано",
    "run.preflight.missingTool": "у середовищі виконання немає обов'язкового інструмента: {tool}",
    "run.preflight.optionalTool": "необов'язковий інструмент недоступний: {tool}",
    "run.preflight.brokenTool": "обов'язковий інструмент знайдено, але він не запускається: {tool}",
    "run.preflight.brokenOptionalTool":
      "необов'язковий інструмент знайдено, але він не запускається: {tool}",
    "run.preflight.nodeVersion":
      "Node.js {found} у середовищі занадто старий; потрібен {required}+",
    "run.preflight.agentConfig":
      'не вдалося прочитати ефективні дозволи OpenCode для ролі "{role}": {detail}',
    "run.preflight.bashDisabled": 'доступ до shell вимкнений для ролі виконання "{role}"',
    "run.preflight.commandPermission": 'роль "{role}" не дозволяє безпечну команду "{command}"',
    "run.preflight.dangerNotDenied":
      'роль "{role}" не має явної заборони небезпечної команди "{command}"',
    "run.preflight.editPermission": 'роль "{role}" не може редагувати файли в робочій теці',
    "run.preflight.taskPermission":
      'координатор "{role}" не може делегувати роль "{child}" за ефективними дозволами',
    "run.preflight.launcher": "лаунчер OpenCode недоступний: {detail}",
    "run.preflight.runtimeProbe": "не вдалося перевірити середовище OpenCode: {detail}",
    "run.preflight.cwdMismatch":
      "середовище OpenCode запущено в іншій теці (очікувалась {expected}, отримано {actual})",
    "run.preflight.passed": "preflight пройдено: інструменти й ефективні дозволи ролей готові",
    "run.preflight.failed": "preflight зупинив запуск до надсилання промпту моделі:",
    "run.interactive.invalidRegistry": "реєстр недійсний: {errors}",
    "run.interactive.noProvider": 'немає дозволеного провайдера; див. "ai-agent status"',
  },
};

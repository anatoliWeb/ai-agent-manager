export default {
  en: {
    "stats.state.on": "enabled",
    "stats.state.off": "disabled",
    "stats.head":
      "statistics: {state} (retention {retentionDays} days, limit {maxMegabytes} MB, {records} records, size {size})",
    "stats.offHint":
      "new records are not collected ({reason}); earlier records are kept until retention or `stats clear --yes`",
    "stats.offReasonSetting": "stats.enabled is false in the settings",
    "stats.noRecords": "no records in the selected period",
    "stats.noMatches": "no records match the filters in the selected period",
    "stats.filters": "filters: {filters}",
    "stats.taskUnavailable":
      "task link unavailable: no record in this selection has a task id (only supervised runs with a task know it)",
    "stats.row.total": "total",
    "stats.row.unknown": "unknown",
    "stats.col.key": "key",
    "stats.col.messages": "msgs",
    "stats.col.input": "input",
    "stats.col.output": "output",
    "stats.col.reasoning": "reasoning",
    "stats.col.cacheRead": "cache read",
    "stats.col.cacheWrite": "cache write",
    "stats.col.time": "time",
    "stats.col.retries": "retries",
    "stats.col.errors": "errors",
    "stats.col.switches": "switches",
    "stats.pruned": "pruned: removed {removed}, kept {kept}, size {size}",
    "stats.prunedOutcomes": "task outcomes: removed {removed}, kept {kept}, size {size}",
    "stats.advisorUsage":
      "advisor usage (not part of the rows above): {calls} calls, input {input}, output {output}",
    "stats.wouldDelete": "would delete {path} ({size}) and its lock file",
    "stats.addYes": "add --yes to confirm",
    "stats.cleared": "cleared {size} of statistics",
    "stats.nothingToClear": "nothing to clear",
    "stats.unknownAction": 'unknown stats action "{action}"',
    "stats.invalidBy": 'invalid --by "{value}" (use {groups})',
    "stats.invalidSince":
      'invalid --since "{value}" (use 30m, 24h, 7d, YYYY-MM-DD or milliseconds)',
    "stats.invalidUntil":
      'invalid --until "{value}" (use 30m, 24h, 7d, YYYY-MM-DD or milliseconds)',
    "stats.invalidFormat": 'invalid --format "{value}" (use {formats})',
    "stats.periodReversed": "--until is earlier than --since",
  },
  uk: {
    "stats.state.on": "увімкнено",
    "stats.state.off": "вимкнено",
    "stats.head":
      "статистика: {state} (зберігання {retentionDays} дн., ліміт {maxMegabytes} МБ, записів {records}, розмір {size})",
    "stats.offHint":
      "нові записи не збираються ({reason}); попередні записи залишаються до закінчення терміну зберігання або до `stats clear --yes`",
    "stats.offReasonSetting": "stats.enabled має значення false у налаштуваннях",
    "stats.noRecords": "у вибраному періоді записів немає",
    "stats.noMatches": "у вибраному періоді немає записів, що відповідають фільтрам",
    "stats.filters": "фільтри: {filters}",
    "stats.taskUnavailable":
      "зв'язок із завданням недоступний: жоден запис у вибірці не має ідентифікатора завдання (його знають лише контрольовані запуски із завданням)",
    "stats.row.total": "усього",
    "stats.row.unknown": "невідомо",
    "stats.col.key": "ключ",
    "stats.col.messages": "повід.",
    "stats.col.input": "вхід",
    "stats.col.output": "вихід",
    "stats.col.reasoning": "міркування",
    "stats.col.cacheRead": "кеш (читання)",
    "stats.col.cacheWrite": "кеш (запис)",
    "stats.col.time": "час",
    "stats.col.retries": "повтори",
    "stats.col.errors": "помилки",
    "stats.col.switches": "перемикання",
    "stats.pruned": "очищено: видалено {removed}, залишено {kept}, розмір {size}",
    "stats.prunedOutcomes":
      "результати завдань: видалено {removed}, залишено {kept}, розмір {size}",
    "stats.advisorUsage":
      "використання радника (не входить до рядків вище): викликів {calls}, вхід {input}, вихід {output}",
    "stats.wouldDelete": "буде видалено {path} ({size}) і його файл блокування",
    "stats.addYes": "додайте --yes для підтвердження",
    "stats.cleared": "очищено {size} статистики",
    "stats.nothingToClear": "нічого очищати",
    "stats.unknownAction": 'невідома дія stats "{action}"',
    "stats.invalidBy": 'некоректне значення --by "{value}" (використайте {groups})',
    "stats.invalidSince":
      'некоректне значення --since "{value}" (використайте 30m, 24h, 7d, YYYY-MM-DD або мілісекунди)',
    "stats.invalidUntil":
      'некоректне значення --until "{value}" (використайте 30m, 24h, 7d, YYYY-MM-DD або мілісекунди)',
    "stats.invalidFormat": 'некоректне значення --format "{value}" (використайте {formats})',
    "stats.periodReversed": "--until раніше за --since",
  },
};

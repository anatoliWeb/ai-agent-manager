import { translator } from "../i18n/index.mjs";
import { enforceOutcomeLimits } from "../outcomes.mjs";
import {
  clearStats,
  enforceLimits,
  EXPORT_FORMATS,
  exportStats,
  FILTER_FIELDS,
  GROUPS,
  parseSince,
  parseUntil,
  statsFileSize,
  statsView,
} from "../stats.mjs";
import { formatDuration, table } from "./format.mjs";

const COLUMNS = [
  "key",
  "messages",
  "input",
  "output",
  "reasoning",
  "cacheRead",
  "cacheWrite",
  "time",
  "retries",
  "errors",
  "switches",
];

function cell(value) {
  return value === null || value === undefined ? "-" : String(value);
}

const KEY_LABELS = { total: "stats.row.total", unknown: "stats.row.unknown" };

function row(entry, t) {
  return [
    KEY_LABELS[entry.key] ? t(KEY_LABELS[entry.key]) : entry.key,
    entry.messages,
    cell(entry.input),
    cell(entry.output),
    cell(entry.reasoning),
    cell(entry.cacheRead),
    cell(entry.cacheWrite),
    entry.durationMs === null ? "-" : formatDuration(entry.durationMs),
    entry.retries,
    entry.errors,
    entry.switches,
  ];
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function usageError(message) {
  return { code: 2, data: { ok: false, error: message }, lines: [`error: ${message}`] };
}

async function prune(ctx, t) {
  const result = await enforceLimits(ctx);
  const outcomes = await enforceOutcomeLimits(ctx);
  const lines = [
    t("stats.pruned", {
      removed: result.removed,
      kept: result.kept,
      size: formatSize(result.bytes),
    }),
  ];
  if (outcomes.removed + outcomes.kept > 0) {
    lines.push(
      t("stats.prunedOutcomes", {
        removed: outcomes.removed,
        kept: outcomes.kept,
        size: formatSize(outcomes.bytes),
      }),
    );
  }
  return { code: 0, data: { action: "prune", ...result, outcomes }, lines };
}

async function clear(ctx, yes, t) {
  const size = statsFileSize(ctx);
  if (!yes) {
    return {
      code: 2,
      data: { action: "clear", confirmed: false, bytes: size },
      lines: [
        t("stats.wouldDelete", { path: ctx.paths.stats, size: formatSize(size) }),
        t("stats.addYes"),
      ],
    };
  }
  const result = await clearStats(ctx);
  return {
    code: 0,
    data: { action: "clear", confirmed: true, ...result },
    lines: [
      result.cleared
        ? t("stats.cleared", { size: formatSize(result.bytes) })
        : t("stats.nothingToClear"),
    ],
  };
}

function selection(ctx, flags, t) {
  const by = flags.by ?? "model";
  if (!GROUPS.includes(by)) {
    return { error: t("stats.invalidBy", { value: by, groups: GROUPS.join("|") }) };
  }
  const now = ctx.now();
  let since;
  let until;
  try {
    since = flags.since ? parseSince(flags.since, now) : undefined;
  } catch {
    return { error: t("stats.invalidSince", { value: flags.since }) };
  }
  try {
    until = flags.until ? parseUntil(flags.until, now) : undefined;
  } catch {
    return { error: t("stats.invalidUntil", { value: flags.until }) };
  }
  if (since !== undefined && until !== undefined && until < since) {
    return { error: t("stats.periodReversed") };
  }
  const filters = Object.fromEntries(
    FILTER_FIELDS.filter((field) => flags[field]).map((field) => [field, flags[field]]),
  );
  return { by, since, until, filters };
}

function exportCommand(ctx, flags, chosen, t) {
  const format = flags.format ?? "json";
  if (!EXPORT_FORMATS.includes(format)) {
    return usageError(
      t("stats.invalidFormat", { value: format, formats: EXPORT_FORMATS.join("|") }),
    );
  }
  const content = exportStats(ctx, { ...chosen, format });
  return {
    code: 0,
    data: format === "json" ? JSON.parse(content) : { format, content },
    lines: [content],
  };
}

export async function statsCommand(ctx, parsed) {
  const t = translator(ctx);
  const [action] = parsed.positionals;
  if (action === "prune") return prune(ctx, t);
  if (action === "clear") return clear(ctx, Boolean(parsed.flags.yes), t);
  if (action !== undefined && action !== "export") {
    return usageError(t("stats.unknownAction", { action }));
  }

  const chosen = selection(ctx, parsed.flags, t);
  if (chosen.error) return usageError(chosen.error);
  if (action === "export") return exportCommand(ctx, parsed.flags, chosen, t);

  const view = statsView(ctx, chosen);
  const lines = [
    t("stats.head", {
      state: t(view.enabled ? "stats.state.on" : "stats.state.off"),
      retentionDays: view.retentionDays,
      maxMegabytes: view.maxMegabytes,
      records: view.records,
      size: formatSize(view.bytes),
    }),
  ];
  if (!view.enabled) {
    lines.push(t("stats.offHint", { reason: view.lockedBy ?? t("stats.offReasonSetting") }));
  }
  const filterText = Object.entries(chosen.filters)
    .map(([field, value]) => `${field}=${value}`)
    .join(", ");
  if (filterText) lines.push(t("stats.filters", { filters: filterText }));
  if (view.matched === 0) {
    lines.push(t(filterText ? "stats.noMatches" : "stats.noRecords"));
  } else {
    const header = COLUMNS.map((name) => t(`stats.col.${name}`));
    lines.push(
      ...table([header, ...view.rows.map((entry) => row(entry, t)), row(view.totals, t)], ""),
    );
    if (view.by === "task" && !view.available.task) lines.push(t("stats.taskUnavailable"));
  }
  const advisor = view.advisorUsage;
  if (advisor.messages > 0) {
    lines.push(
      t("stats.advisorUsage", {
        calls: advisor.messages,
        input: cell(advisor.input),
        output: cell(advisor.output),
      }),
    );
  }
  return {
    code: 0,
    data: { ...view, filters: chosen.filters },
    lines,
  };
}

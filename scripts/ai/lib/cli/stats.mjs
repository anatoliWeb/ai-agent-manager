import { runtimeSettings } from "../context.mjs";
import {
  aggregate,
  clearStats,
  enforceLimits,
  GROUPS,
  parseSince,
  readStats,
  statsFileSize,
} from "../stats.mjs";
import { formatDuration, table } from "./format.mjs";

const HEADER = [
  "key",
  "msgs",
  "input",
  "output",
  "reasoning",
  "cache read",
  "cache write",
  "time",
  "retries",
  "errors",
  "switches",
];

function cell(value) {
  return value === null || value === undefined ? "-" : String(value);
}

function row(entry) {
  return [
    entry.key,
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

async function prune(ctx) {
  const result = await enforceLimits(ctx);
  return {
    code: 0,
    data: { action: "prune", ...result },
    lines: [
      `pruned: removed ${result.removed}, kept ${result.kept}, size ${formatSize(result.bytes)}`,
    ],
  };
}

async function clear(ctx, yes) {
  const size = statsFileSize(ctx);
  if (!yes) {
    return {
      code: 2,
      data: { action: "clear", confirmed: false, bytes: size },
      lines: [
        `would delete ${ctx.paths.stats} (${formatSize(size)}) and its lock file`,
        "add --yes to confirm",
      ],
    };
  }
  const result = await clearStats(ctx);
  return {
    code: 0,
    data: { action: "clear", confirmed: true, ...result },
    lines: [
      result.cleared ? `cleared ${formatSize(result.bytes)} of statistics` : "nothing to clear",
    ],
  };
}

export async function statsCommand(ctx, parsed) {
  const [action] = parsed.positionals;
  if (action === "prune") return prune(ctx);
  if (action === "clear") return clear(ctx, Boolean(parsed.flags.yes));
  if (action !== undefined) return usageError(`unknown stats action "${action}"`);

  const by = parsed.flags.by ?? "model";
  if (!GROUPS.includes(by)) return usageError(`invalid --by "${by}" (use ${GROUPS.join("|")})`);
  const { stats } = runtimeSettings(ctx);
  const now = ctx.now();
  let since;
  try {
    since = parsed.flags.since
      ? parseSince(parsed.flags.since, now)
      : now - stats.retentionDays * 86_400_000;
  } catch (error) {
    return usageError(error.message);
  }

  const all = readStats(ctx);
  const records = all.filter((record) => record.at >= since);
  const bytes = statsFileSize(ctx);
  const result = aggregate(records, { by });
  const head = `statistics: ${stats.enabled ? "enabled" : "disabled"} (retention ${stats.retentionDays} days, limit ${stats.maxMegabytes} MB, ${all.length} records, size ${formatSize(bytes)})`;
  const lines = [head];
  if (!stats.enabled && all.length === 0) {
    lines.push("set AI_STATS=1 to start collecting (nothing is collected now)");
  } else if (records.length === 0) {
    lines.push("no records in the selected period");
  } else {
    lines.push(...table([HEADER, ...result.rows.map(row), row(result.totals)], ""));
  }
  return {
    code: 0,
    data: {
      enabled: Boolean(stats.enabled),
      retentionDays: stats.retentionDays,
      maxMegabytes: stats.maxMegabytes,
      records: all.length,
      bytes,
      since,
      by,
      rows: result.rows,
      totals: result.totals,
    },
    lines,
  };
}

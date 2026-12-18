import { existsSync, readdirSync, rmSync } from "node:fs";
import { basename, dirname } from "node:path";
import { resolveSettings, runtimeSettings } from "./context.mjs";
import { withLock } from "./fsutil.mjs";
import { DAY_MS, appendUnique, ledgerSize, pruneLedger, readLedger } from "./ledger.mjs";
import { redact } from "./redact.mjs";

export const KINDS = ["message", "retry", "error", "switch", "advisor"];
export const GROUPS = ["provider", "model", "agent", "project", "session", "day", "kind", "task"];
export const FILTER_FIELDS = ["project", "agent", "model", "provider", "session", "task"];

const TOKEN_KEYS = ["input", "output", "reasoning", "cacheRead", "cacheWrite"];
const TEXT_KEYS = ["session", "parentSession", "agent", "provider", "model", "task"];
const SWITCH_KEYS = ["from", "to", "reason"];
const TEXT_LIMIT = 120;
const ID_PATTERN = /^[A-Za-z0-9:_.-]{1,200}$/;
const DISTINCT_LIMIT = 200;
const AGE_CHECK_INTERVAL_MS = 60_000;
const DEFAULT_STATS = { enabled: true, retentionDays: 30, maxMegabytes: 5 };

const lastAgeCheck = new Map();

function text(value) {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const cleaned = redact(value, TEXT_LIMIT);
  return cleaned ? cleaned : undefined;
}

function count(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function sanitizeRecord(input, { project, now = Date.now() } = {}) {
  if (!input || typeof input !== "object" || !KINDS.includes(input.kind)) return null;
  const at = typeof input.at === "number" && Number.isFinite(input.at) ? input.at : now;
  const record = { kind: input.kind, at };
  if (typeof input.id === "string" && ID_PATTERN.test(input.id)) record.id = input.id;
  const projectName = text(input.project ?? project);
  if (projectName) record.project = projectName;
  for (const key of TEXT_KEYS) {
    const value = text(input[key]);
    if (value) record[key] = value;
  }
  if (input.tokens && typeof input.tokens === "object") {
    const tokens = {};
    for (const key of TOKEN_KEYS) {
      const value = count(input.tokens[key]);
      if (value !== undefined) tokens[key] = value;
    }
    if (Object.keys(tokens).length > 0) record.tokens = tokens;
  }
  const duration = count(input.durationMs);
  if (duration !== undefined) record.durationMs = duration;
  if (input.kind === "retry" && Number.isInteger(input.attempt) && input.attempt >= 0) {
    record.attempt = input.attempt;
  }
  if (input.kind === "error") {
    const cls = text(input.class);
    if (cls) record.class = cls;
    if (Number.isInteger(input.status) && input.status >= 0) record.status = input.status;
  }
  if (input.kind === "switch") {
    for (const key of SWITCH_KEYS) {
      const value = text(input[key]);
      if (value) record[key] = value;
    }
  }
  return record;
}

function statsSettings(ctx) {
  return { ...DEFAULT_STATS, ...runtimeSettings(ctx).stats };
}

export function statsFileSize(ctx) {
  return ledgerSize(ctx.paths.stats);
}

const lockPath = (ctx) => `${ctx.paths.stats}.lock`;

function pruneLocked(ctx, settings) {
  const result = pruneLedger(ctx.paths.stats, { now: ctx.now(), ...settings });
  lastAgeCheck.set(ctx.paths.stats, ctx.now());
  return result;
}

export async function enforceLimits(ctx) {
  if (!existsSync(ctx.paths.stats)) return { removed: 0, kept: 0, bytes: 0 };
  const settings = statsSettings(ctx);
  return withLock(lockPath(ctx), () => pruneLocked(ctx, settings));
}

export const pruneStats = enforceLimits;

export async function recordUsage(ctx, input) {
  try {
    const settings = statsSettings(ctx);
    if (!settings.enabled) return { recorded: false, reason: "disabled" };
    const record = sanitizeRecord(input, { project: basename(ctx.root), now: ctx.now() });
    if (!record) return { recorded: false, reason: "invalid" };
    const appended = await withLock(lockPath(ctx), () => appendUnique(ctx.paths.stats, record));
    if (!appended) return { recorded: false, reason: "duplicate" };
    const overSize = statsFileSize(ctx) > settings.maxMegabytes * 1024 * 1024;
    const due =
      ctx.now() - (lastAgeCheck.get(ctx.paths.stats) ?? -Infinity) >= AGE_CHECK_INTERVAL_MS;
    if (overSize || due) await enforceLimits(ctx);
    return { recorded: true };
  } catch (error) {
    return { recorded: false, reason: `error: ${error.message}` };
  }
}

export async function clearStats(ctx) {
  const path = ctx.paths.stats;
  return withLock(lockPath(ctx), () => {
    const existed = existsSync(path);
    const bytes = statsFileSize(ctx);
    rmSync(path, { force: true });
    try {
      const prefix = `${basename(path)}.`;
      for (const name of readdirSync(dirname(path))) {
        if (name.startsWith(prefix) && name.endsWith(".tmp")) {
          rmSync(`${dirname(path)}/${name}`, { force: true });
        }
      }
    } catch {
      // directory is absent
    }
    lastAgeCheck.delete(path);
    return { cleared: existed, bytes };
  });
}

export function readStats(ctx, { since, until } = {}) {
  return readLedger(ctx.paths.stats).filter(
    (record) =>
      (since === undefined || record.at >= since) && (until === undefined || record.at <= until),
  );
}

const UNITS = { m: 60_000, h: 3_600_000, d: DAY_MS };

export function parseSince(value, now = Date.now()) {
  const raw = String(value ?? "").trim();
  const relative = /^(\d+)([mhd])$/.exec(raw);
  if (relative) return now - Number(relative[1]) * UNITS[relative[2]];
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (date) {
    const [year, month, day] = date.slice(1).map(Number);
    const ms = Date.UTC(year, month - 1, day);
    const check = new Date(ms);
    if (check.getUTCFullYear() === year && check.getUTCMonth() === month - 1) {
      if (check.getUTCDate() === day) return ms;
    }
  } else if (/^\d+$/.test(raw)) {
    return Number(raw);
  }
  throw new Error(`invalid --since "${raw}" (use 30m, 24h, 7d, YYYY-MM-DD or milliseconds)`);
}

export function parseUntil(value, now = Date.now()) {
  let moment;
  try {
    moment = parseSince(value, now);
  } catch (error) {
    throw new Error(error.message.replace("--since", "--until"), { cause: error });
  }
  const wholeDay = /^\d{4}-\d{2}-\d{2}$/.test(String(value).trim());
  return wholeDay ? moment + DAY_MS - 1 : moment;
}

function groupKey(record, by) {
  if (by === "day") return new Date(record.at).toISOString().slice(0, 10);
  return record[by] ?? "unknown";
}

function emptyRow(key) {
  return {
    key,
    messages: 0,
    input: null,
    output: null,
    reasoning: null,
    cacheRead: null,
    cacheWrite: null,
    durationMs: null,
    avgDurationMs: null,
    retries: 0,
    errors: 0,
    switches: 0,
    timed: 0,
  };
}

function add(row, record) {
  if (record.kind === "message") row.messages += 1;
  if (record.kind === "retry") row.retries += 1;
  if (record.kind === "error") row.errors += 1;
  if (record.kind === "switch") row.switches += 1;
  for (const key of TOKEN_KEYS) {
    const value = record.tokens?.[key];
    if (typeof value === "number") row[key] = (row[key] ?? 0) + value;
  }
  if (record.kind === "message" && typeof record.durationMs === "number") {
    row.durationMs = (row.durationMs ?? 0) + record.durationMs;
    row.timed += 1;
  }
}

function finish(row) {
  const { timed, ...rest } = row;
  return { ...rest, avgDurationMs: timed > 0 ? Math.round(row.durationMs / timed) : null };
}

export function advisorUsageOf(records) {
  const row = emptyRow("advisor");
  for (const record of records) {
    if (record.kind === "advisor") add(row, { ...record, kind: "message" });
  }
  const done = finish(row);
  return {
    messages: done.messages,
    input: done.input,
    output: done.output,
    reasoning: done.reasoning,
    cacheRead: done.cacheRead,
    cacheWrite: done.cacheWrite,
    durationMs: done.durationMs,
    avgDurationMs: done.avgDurationMs,
  };
}

export function aggregate(records, { by = "model" } = {}) {
  if (!GROUPS.includes(by)) throw new Error(`invalid --by "${by}" (use ${GROUPS.join("|")})`);
  const groups = new Map();
  const totals = emptyRow("total");
  for (const record of records) {
    if (record.kind === "advisor") continue;
    const key = groupKey(record, by);
    if (!groups.has(key)) groups.set(key, emptyRow(key));
    add(groups.get(key), record);
    add(totals, record);
  }
  const rows = [...groups.values()]
    .sort((a, b) => b.messages - a.messages || a.key.localeCompare(b.key))
    .map(finish);
  return { by, rows, totals: finish(totals) };
}

export function filterRecords(records, filters = {}) {
  const active = FILTER_FIELDS.filter(
    (field) => typeof filters?.[field] === "string" && filters[field] !== "",
  );
  if (active.length === 0) return records;
  return records.filter((record) => active.every((field) => record[field] === filters[field]));
}

export function distinctValues(records, field) {
  const values = new Set();
  for (const record of records) {
    if (typeof record[field] === "string" && record[field] !== "") values.add(record[field]);
  }
  return [...values].sort((a, b) => a.localeCompare(b)).slice(0, DISTINCT_LIMIT);
}

const SERIES_KEYS = [...TOKEN_KEYS, "messages", "retries", "errors", "switches"];

function seriesOf(records) {
  return aggregate(records, { by: "day" })
    .rows.map((row) => ({
      day: row.key,
      ...Object.fromEntries(SERIES_KEYS.map((key) => [key, row[key]])),
    }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

function availabilityOf(records) {
  const has = (test) => records.some(test);
  const reported = (record, key) => typeof record.tokens?.[key] === "number";
  return {
    tokens: has((record) => record.tokens !== undefined),
    reasoning: has((record) => reported(record, "reasoning")),
    cache: has((record) => reported(record, "cacheRead") || reported(record, "cacheWrite")),
    duration: has((record) => typeof record.durationMs === "number"),
    task: has((record) => typeof record.task === "string"),
  };
}

export function statsView(ctx, { since, until, by = "model", filters = {} } = {}) {
  if (!GROUPS.includes(by)) throw new Error(`invalid --by "${by}" (use ${GROUPS.join("|")})`);
  const { stats } = runtimeSettings(ctx);
  const { locks } = resolveSettings(ctx);
  const from = since ?? ctx.now() - stats.retentionDays * DAY_MS;
  const all = readStats(ctx);
  const inPeriod = all.filter(
    (record) => record.at >= from && (until === undefined || record.at <= until),
  );
  const selected = filterRecords(inPeriod, filters);
  const matched = selected.filter((record) => record.kind !== "advisor");
  const { rows, totals } = aggregate(matched, { by });
  return {
    enabled: Boolean(stats.enabled),
    lockedBy: locks["stats.enabled"] ?? null,
    retentionDays: stats.retentionDays,
    maxMegabytes: stats.maxMegabytes,
    records: all.length,
    matched: matched.length,
    bytes: statsFileSize(ctx),
    since: from,
    until: until ?? null,
    by,
    rows,
    totals,
    series: seriesOf(matched),
    available: availabilityOf(matched),
    advisorUsage: advisorUsageOf(selected),
    options: Object.fromEntries(
      FILTER_FIELDS.map((field) => [field, distinctValues(inPeriod, field)]),
    ),
  };
}

export const EXPORT_FORMATS = ["json", "csv"];

const CSV_COLUMNS = [
  "key",
  "messages",
  "input",
  "output",
  "reasoning",
  "cacheRead",
  "cacheWrite",
  "durationMs",
  "avgDurationMs",
  "retries",
  "errors",
  "switches",
];

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const cell =
    typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

export function exportStats(
  ctx,
  { since, until, by = "model", filters = {}, format = "json" } = {},
) {
  if (!EXPORT_FORMATS.includes(format)) {
    throw new Error(`invalid --format "${format}" (use ${EXPORT_FORMATS.join("|")})`);
  }
  const view = statsView(ctx, { since, until, by, filters });
  if (format === "csv") {
    const body = view.rows.map((row) =>
      CSV_COLUMNS.map((column) => csvCell(row[column])).join(","),
    );
    return [CSV_COLUMNS.join(","), ...body].join("\r\n");
  }
  const active = Object.fromEntries(
    FILTER_FIELDS.filter((field) => filters?.[field]).map((field) => [field, filters[field]]),
  );
  const meta = {
    enabled: view.enabled,
    by: view.by,
    since: view.since,
    until: view.until,
    filters: active,
    retentionDays: view.retentionDays,
    maxMegabytes: view.maxMegabytes,
    records: view.records,
    matched: view.matched,
  };
  const { rows, totals, series, available } = view;
  return JSON.stringify({ meta, rows, totals, series, available }, null, 2);
}

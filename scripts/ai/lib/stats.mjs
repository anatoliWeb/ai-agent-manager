import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname } from "node:path";
import { runtimeSettings } from "./context.mjs";
import { appendLine, writeFileAtomic, withLock } from "./fsutil.mjs";
import { redact } from "./redact.mjs";

export const KINDS = ["message", "retry", "error", "switch"];
export const GROUPS = ["provider", "model", "agent", "project", "session", "day", "kind"];

const TOKEN_KEYS = ["input", "output", "reasoning", "cacheRead", "cacheWrite"];
const TEXT_KEYS = ["session", "parentSession", "agent", "provider", "model"];
const SWITCH_KEYS = ["from", "to", "reason"];
const TEXT_LIMIT = 120;
const AGE_CHECK_INTERVAL_MS = 60_000;
const DAY_MS = 86_400_000;
const NEVER_ROTATE = Number.MAX_SAFE_INTEGER;
const DEFAULT_STATS = { enabled: false, retentionDays: 30, maxMegabytes: 5 };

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

function parseLines(content) {
  const records = [];
  for (const line of content.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object" && typeof value.at === "number") records.push(value);
    } catch {
      // damaged line
    }
  }
  return records;
}

function readFileText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

export function statsFileSize(ctx) {
  try {
    return statSync(ctx.paths.stats).size;
  } catch {
    return 0;
  }
}

const lockPath = (ctx) => `${ctx.paths.stats}.lock`;

function pruneLocked(ctx, { retentionDays, maxMegabytes }) {
  const path = ctx.paths.stats;
  const limit = maxMegabytes * 1024 * 1024;
  const content = readFileText(path);
  const total = content.split("\n").filter((line) => line.trim()).length;
  const cutoff = ctx.now() - retentionDays * DAY_MS;
  const lines = parseLines(content)
    .filter((record) => record.at >= cutoff)
    .map((record) => JSON.stringify(record));
  let size = lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
  if (size > limit) {
    const target = limit * 0.8;
    while (lines.length > 0 && size > target) {
      size -= Buffer.byteLength(lines.shift()) + 1;
    }
  }
  const next = lines.length ? `${lines.join("\n")}\n` : "";
  if (next !== content) writeFileAtomic(path, next, 0o600);
  lastAgeCheck.set(path, ctx.now());
  return { removed: total - lines.length, kept: lines.length, bytes: Buffer.byteLength(next) };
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
    await withLock(lockPath(ctx), () =>
      appendLine(ctx.paths.stats, JSON.stringify(record), NEVER_ROTATE),
    );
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
  return parseLines(readFileText(ctx.paths.stats)).filter(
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

export function aggregate(records, { by = "model" } = {}) {
  if (!GROUPS.includes(by)) throw new Error(`invalid --by "${by}" (use ${GROUPS.join("|")})`);
  const groups = new Map();
  const totals = emptyRow("total");
  for (const record of records) {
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

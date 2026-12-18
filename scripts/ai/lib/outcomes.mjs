import { randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { resolveSettings, runtimeSettings } from "./context.mjs";
import { readJson, withLock, writeJsonAtomic } from "./fsutil.mjs";
import { appendUnique, ledgerSize, pruneLedger, readLedger } from "./ledger.mjs";
import { redact } from "./redact.mjs";

export const OUTCOME_KINDS = ["task-start", "task-result", "test", "review"];
export const RESULTS = ["accepted", "rejected", "failed", "abandoned"];
export const VERDICTS = ["approved", "changes_requested"];
export const SOURCES = ["cli", "panel"];

const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const TEXT_LIMIT = 120;
const AGE_CHECK_INTERVAL_MS = 60_000;
const DEFAULT_LIMITS = { retentionDays: 30, maxMegabytes: 5 };

const lastAgeCheck = new Map();
const lockPath = (ctx) => `${ctx.paths.outcomes}.lock`;

export function validTaskId(value) {
  return typeof value === "string" && TASK_ID.test(value) && redact(value) === value;
}

function text(value) {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const cleaned = redact(value, TEXT_LIMIT);
  return cleaned ? cleaned : undefined;
}

function wholeNumber(value) {
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

export function outcomeGate(ctx) {
  const { settings, locks } = resolveSettings(ctx);
  if (!settings.stats?.enabled) {
    return { ok: false, reason: "stats-disabled", lockedBy: locks["stats.enabled"] ?? null };
  }
  if (!settings.analytics?.enabled) {
    return {
      ok: false,
      reason: "analytics-disabled",
      lockedBy: locks["analytics.enabled"] ?? null,
    };
  }
  return { ok: true, reason: null, lockedBy: null };
}

function outcomeId(input, at) {
  const prefix = `o:${input.kind}:${input.task}:`;
  const replay = typeof input.id === "string" && input.id.startsWith(prefix);
  if (replay && /^[A-Za-z0-9:_.-]{1,200}$/.test(input.id)) return input.id;
  return `${prefix}${at}:${randomBytes(2).toString("hex")}`;
}

export function sanitizeOutcome(input, { now = Date.now() } = {}) {
  if (!input || typeof input !== "object" || !OUTCOME_KINDS.includes(input.kind)) return null;
  if (!validTaskId(input.task)) return null;
  const at = typeof input.at === "number" && Number.isFinite(input.at) ? input.at : now;
  const source = SOURCES.includes(input.source) ? input.source : "cli";
  const record = {
    kind: input.kind,
    at,
    id: outcomeId(input, at),
    task: input.task,
    source,
  };
  if (input.kind === "task-start") {
    const type = text(input.type);
    const openspec = text(input.openspec);
    if (type) record.type = type;
    if (openspec) record.openspec = openspec;
    return record;
  }
  if (input.kind === "task-result") {
    if (!RESULTS.includes(input.result)) return null;
    record.result = input.result;
    const note = text(input.note);
    if (note) record.note = note;
    return record;
  }
  if (input.kind === "test") {
    if (typeof input.passed !== "boolean") return null;
    record.passed = input.passed;
    const total = wholeNumber(input.count);
    const failed = wholeNumber(input.failed);
    if (total !== undefined) record.count = total;
    if (failed !== undefined) record.failed = failed;
    return record;
  }
  if (!VERDICTS.includes(input.verdict)) return null;
  record.verdict = input.verdict;
  const fixes = wholeNumber(input.fixes);
  if (fixes !== undefined) record.fixes = fixes;
  return record;
}

export function outcomeFileSize(ctx) {
  return ledgerSize(ctx.paths.outcomes);
}

export function readOutcomes(ctx, { since, until } = {}) {
  return readLedger(ctx.paths.outcomes).filter(
    (record) =>
      OUTCOME_KINDS.includes(record.kind) &&
      validTaskId(record.task) &&
      (since === undefined || record.at >= since) &&
      (until === undefined || record.at <= until),
  );
}

function limitsOf(ctx) {
  return { ...DEFAULT_LIMITS, ...runtimeSettings(ctx).stats };
}

export async function enforceOutcomeLimits(ctx) {
  if (!existsSync(ctx.paths.outcomes)) return { removed: 0, kept: 0, bytes: 0 };
  const { retentionDays, maxMegabytes } = limitsOf(ctx);
  return withLock(lockPath(ctx), () => {
    const result = pruneLedger(ctx.paths.outcomes, { now: ctx.now(), retentionDays, maxMegabytes });
    lastAgeCheck.set(ctx.paths.outcomes, ctx.now());
    return result;
  });
}

export async function recordOutcome(ctx, input, { source = "cli" } = {}) {
  try {
    const gate = outcomeGate(ctx);
    if (!gate.ok) return { recorded: false, reason: gate.reason };
    const record = sanitizeOutcome({ ...input, source }, { now: ctx.now() });
    if (!record) return { recorded: false, reason: "invalid" };
    const appended = await withLock(lockPath(ctx), () => appendUnique(ctx.paths.outcomes, record));
    if (!appended) return { recorded: false, reason: "duplicate" };
    const { maxMegabytes } = limitsOf(ctx);
    const overSize = outcomeFileSize(ctx) > maxMegabytes * 1024 * 1024;
    const due =
      ctx.now() - (lastAgeCheck.get(ctx.paths.outcomes) ?? -Infinity) >= AGE_CHECK_INTERVAL_MS;
    if (overSize || due) await enforceOutcomeLimits(ctx);
    return { recorded: true, record };
  } catch (error) {
    return { recorded: false, reason: `error: ${error.message}` };
  }
}

export function readCurrentTask(ctx) {
  try {
    const value = readJson(ctx.paths.taskCurrent, null);
    return value && validTaskId(value.task) ? value : null;
  } catch {
    return null;
  }
}

export function writeCurrentTask(ctx, { task, type, openspec }) {
  const pointer = { task, at: ctx.now() };
  if (type) pointer.type = type;
  if (openspec) pointer.openspec = openspec;
  writeJsonAtomic(ctx.paths.taskCurrent, pointer);
  return pointer;
}

export function clearCurrentTask(ctx, task) {
  const current = readCurrentTask(ctx);
  if (!existsSync(ctx.paths.taskCurrent)) return false;
  if (task !== undefined && current?.task !== task) return false;
  rmSync(ctx.paths.taskCurrent, { force: true });
  return true;
}

export function currentTaskId(ctx) {
  if (!existsSync(ctx.paths.taskCurrent)) return undefined;
  if (!outcomeGate(ctx).ok) return undefined;
  return readCurrentTask(ctx)?.task;
}

export function summarizeOutcomes(records) {
  const tasks = new Map();
  const entry = (id) => {
    if (!tasks.has(id)) {
      tasks.set(id, {
        id,
        type: null,
        openspec: null,
        result: null,
        resultAt: null,
        note: null,
        tests: [],
        reviews: [],
        firstAt: null,
        lastAt: null,
      });
    }
    return tasks.get(id);
  };
  const ordered = records
    .map((record, index) => ({ record, index }))
    .sort((a, b) => a.record.at - b.record.at || a.index - b.index);
  for (const { record } of ordered) {
    const task = entry(record.task);
    task.firstAt = task.firstAt === null ? record.at : Math.min(task.firstAt, record.at);
    task.lastAt = Math.max(task.lastAt ?? record.at, record.at);
    if (record.kind === "task-start") {
      if (record.type) task.type = record.type;
      if (record.openspec) task.openspec = record.openspec;
    } else if (record.kind === "task-result") {
      task.result = record.result;
      task.resultAt = record.at;
      task.note = record.note ?? null;
    } else if (record.kind === "test") {
      task.tests.push(record);
    } else if (record.kind === "review") {
      task.reviews.push(record);
    }
  }
  return tasks;
}

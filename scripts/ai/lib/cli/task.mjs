import { collectTasks, publicTask } from "../analytics.mjs";
import { translator } from "../i18n/index.mjs";
import {
  clearCurrentTask,
  outcomeGate,
  readCurrentTask,
  readOutcomes,
  recordOutcome,
  validTaskId,
  writeCurrentTask,
} from "../outcomes.mjs";
import { readStats } from "../stats.mjs";
import { formatDuration, table } from "./format.mjs";

const RESULT_ACTIONS = {
  accept: "accepted",
  reject: "rejected",
  fail: "failed",
  abandon: "abandoned",
};
const ACTIONS = ["begin", "end", ...Object.keys(RESULT_ACTIONS), "test", "review", "list", "show"];

const minutes = (at) => new Date(at).toISOString().slice(0, 16).replace("T", " ");
const cell = (value) => (value === null || value === undefined ? "-" : String(value));

function fail(message, data = {}) {
  return { code: 2, data: { ok: false, error: message, ...data }, lines: [`error: ${message}`] };
}

function refusal(t, gate) {
  const reason = gate.lockedBy ?? t("task.offReasonSetting");
  const key = gate.reason === "stats-disabled" ? "task.statsDisabled" : "task.analyticsDisabled";
  return fail(t(key, { reason }), { reason: gate.reason, lockedBy: gate.lockedBy });
}

function isKnown(ctx, id) {
  return (
    readOutcomes(ctx).some((record) => record.task === id) ||
    readStats(ctx).some((record) => record.task === id)
  );
}

function wholeNumber(raw) {
  if (raw === undefined) return { value: undefined };
  return /^\d+$/.test(String(raw)) ? { value: Number(raw) } : { error: true };
}

async function write(ctx, t, input) {
  const outcome = await recordOutcome(ctx, input);
  if (outcome.recorded || outcome.reason === "duplicate") return null;
  return fail(t("task.writeFailed", { reason: outcome.reason }), { reason: outcome.reason });
}

async function begin(ctx, t, parsed, id) {
  const { type, openspec } = parsed.flags;
  const previous = readCurrentTask(ctx);
  const failure = await write(ctx, t, { kind: "task-start", task: id, type, openspec });
  if (failure) return failure;
  const pointer = writeCurrentTask(ctx, { task: id, type, openspec });
  const lines = [t("task.begun", { task: id })];
  if (previous && previous.task !== id) lines.push(t("task.replaced", { task: previous.task }));
  return { code: 0, data: { ok: true, action: "begin", task: id, current: pointer }, lines };
}

function end(ctx, t, id) {
  const current = readCurrentTask(ctx);
  if (!current) {
    return { code: 0, data: { ok: true, action: "end", task: null }, lines: [t("task.noCurrent")] };
  }
  if (id && id !== current.task) {
    return fail(t("task.currentMismatch", { task: id, current: current.task }));
  }
  clearCurrentTask(ctx, current.task);
  return {
    code: 0,
    data: { ok: true, action: "end", task: current.task },
    lines: [t("task.ended", { task: current.task })],
  };
}

async function result(ctx, t, parsed, action, id) {
  const outcome = RESULT_ACTIONS[action];
  const failure = await write(ctx, t, {
    kind: "task-result",
    task: id,
    result: outcome,
    note: parsed.flags.note,
  });
  if (failure) return failure;
  const cleared = clearCurrentTask(ctx, id);
  return {
    code: 0,
    data: { ok: true, action, task: id, result: outcome, currentCleared: cleared },
    lines: [t("task.resultSaved", { task: id, result: t(`analytics.result.${outcome}`) })],
  };
}

async function test(ctx, t, parsed, id) {
  const { passed, failed } = parsed.flags;
  if (Boolean(passed) === Boolean(failed)) return fail(t("task.testFlag"));
  const count = wholeNumber(parsed.flags.count);
  if (count.error) return fail(t("task.invalidNumber", { option: "--count" }));
  const failure = await write(ctx, t, {
    kind: "test",
    task: id,
    passed: Boolean(passed),
    count: count.value,
  });
  if (failure) return failure;
  return {
    code: 0,
    data: { ok: true, action: "test", task: id, passed: Boolean(passed) },
    lines: [t(passed ? "task.testPassed" : "task.testFailed", { task: id })],
  };
}

async function review(ctx, t, parsed, id) {
  const { approved, changes } = parsed.flags;
  if (Boolean(approved) === Boolean(changes)) return fail(t("task.reviewFlag"));
  const fixes = wholeNumber(parsed.flags.fixes);
  if (fixes.error) return fail(t("task.invalidNumber", { option: "--fixes" }));
  const verdict = approved ? "approved" : "changes_requested";
  const failure = await write(ctx, t, { kind: "review", task: id, verdict, fixes: fixes.value });
  if (failure) return failure;
  return {
    code: 0,
    data: { ok: true, action: "review", task: id, verdict },
    lines: [t("task.reviewSaved", { task: id, verdict: t(`task.verdict.${verdict}`) })],
  };
}

function modelOf(task, t) {
  if (task.mixed) return t("analytics.mixed");
  if (!task.attribution) return "-";
  return `${task.attribution.agent}/${task.attribution.model}`;
}

function list(ctx, t) {
  const collected = collectTasks(ctx, {});
  const tasks = collected.tasks.map(publicTask);
  const lines =
    tasks.length === 0
      ? [t("task.listEmpty")]
      : table(
          [
            [
              t("task.col.task"),
              t("task.col.type"),
              t("task.col.status"),
              t("task.col.model"),
              t("task.col.tests"),
              t("task.col.review"),
            ],
            ...tasks.map((task) => [
              task.id,
              task.type ?? "-",
              t(`analytics.result.${task.status}`),
              modelOf(task, t),
              task.tests ? `${task.tests.passed}/${task.tests.failed}` : "-",
              task.reviews ? `${task.reviews.approved}/${task.reviews.changesRequested}` : "-",
            ]),
          ],
          "",
        );
  return { code: 0, data: { ok: true, action: "list", since: collected.since, tasks }, lines };
}

function historyLine(record, t) {
  const detail = {
    "task-start": [record.type, record.openspec].filter(Boolean).join(" "),
    "task-result": t(`analytics.result.${record.result}`),
    test: t(record.passed ? "task.testPassedShort" : "task.testFailedShort"),
    review: t(`task.verdict.${record.verdict}`),
  }[record.kind];
  return `  ${minutes(record.at)}  ${record.kind}  ${detail} (${record.source})`.trimEnd();
}

function show(ctx, t, id) {
  const found = collectTasks(ctx, { since: 0 }).tasks.find((task) => task.id === id);
  if (!found) return fail(t("task.unknown", { task: id }));
  const task = publicTask(found);
  const history = readOutcomes(ctx).filter((record) => record.task === id);
  const tokens = task.tokens ? Object.values(task.tokens).reduce((a, b) => a + b, 0) : null;
  const lines = [
    `${t("task.show.task")}: ${task.id}`,
    `${t("task.show.type")}: ${cell(task.type)}`,
    `${t("task.show.openspec")}: ${cell(task.openspec)}`,
    `${t("task.show.status")}: ${t(`analytics.result.${task.status}`)}${task.note ? ` (${task.note})` : ""}`,
    `${t("task.show.model")}: ${modelOf(task, t)}`,
    `${t("task.show.messages")}: ${task.messages}`,
    `${t("task.show.tokens")}: ${cell(tokens)}`,
    `${t("task.show.time")}: ${task.timeMs === null ? "-" : formatDuration(task.timeMs)}`,
    `${t("task.show.retries")}: ${task.retries}, ${t("task.show.failures")}: ${task.providerFailures}, ${t("task.show.switches")}: ${task.switches}`,
    `${t("task.show.tests")}: ${task.tests ? `${task.tests.passed}/${task.tests.failed}` : "-"}`,
    `${t("task.show.reviews")}: ${task.reviews ? `${task.reviews.approved}/${task.reviews.changesRequested} (${task.reviews.fixes})` : "-"}`,
    t("task.show.history"),
    ...history.map((record) => historyLine(record, t)),
  ];
  return { code: 0, data: { ok: true, action: "show", task, history }, lines };
}

export async function taskCommand(ctx, parsed) {
  const t = translator(ctx);
  const [action, rawId] = parsed.positionals;
  if (!ACTIONS.includes(action)) return fail(t("task.unknownAction", { action: action ?? "" }));
  const gate = outcomeGate(ctx);
  if (!gate.ok) return refusal(t, gate);
  if (action === "list") return list(ctx, t);
  if (action === "end") return end(ctx, t, rawId);

  const id = rawId ?? (action === "begin" ? undefined : readCurrentTask(ctx)?.task);
  if (!id) return fail(t("task.needsId", { action }));
  if (!validTaskId(id)) return fail(t("task.invalidId", { task: id }));
  if (action === "begin") return begin(ctx, t, parsed, id);
  if (action === "show") return show(ctx, t, id);
  if (!isKnown(ctx, id)) return fail(t("task.unknown", { task: id }));
  if (action === "test") return test(ctx, t, parsed, id);
  if (action === "review") return review(ctx, t, parsed, id);
  return result(ctx, t, parsed, action, id);
}

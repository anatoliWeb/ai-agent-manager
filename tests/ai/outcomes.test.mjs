import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import {
  clearCurrentTask,
  currentTaskId,
  enforceOutcomeLimits,
  outcomeGate,
  readCurrentTask,
  readOutcomes,
  recordOutcome,
  sanitizeOutcome,
  summarizeOutcomes,
  validTaskId,
  writeCurrentTask,
} from "../../scripts/ai/lib/outcomes.mjs";
import { recordUsage } from "../../scripts/ai/lib/stats.mjs";
import { DAY, NOW } from "./analytics-fixtures.mjs";
import { makeRepo } from "./helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

function setup(env = {}, now = NOW) {
  const repo = makeRepo();
  repos.push(repo);
  return { repo, ctx: repo.ctx(env, now) };
}

const lines = (ctx) =>
  readFileSync(ctx.paths.outcomes, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

const seedFile = (ctx, records) => {
  mkdirSync(dirname(ctx.paths.outcomes), { recursive: true });
  writeFileSync(ctx.paths.outcomes, `${records.map((r) => JSON.stringify(r)).join("\n")}\n`);
};

describe("sanitizeOutcome", () => {
  test("builds the four record kinds with id, task and source", () => {
    const start = sanitizeOutcome(
      { kind: "task-start", task: "T-1", type: "feature", openspec: "changes/x", extra: 1 },
      { now: NOW },
    );
    assert.match(start.id, new RegExp(`^o:task-start:T-1:${NOW}:[0-9a-f]{4}$`));
    assert.deepEqual(start, {
      kind: "task-start",
      at: NOW,
      id: start.id,
      task: "T-1",
      source: "cli",
      type: "feature",
      openspec: "changes/x",
    });
    const result = sanitizeOutcome(
      { kind: "task-result", task: "T-1", result: "accepted", note: "ok", source: "panel" },
      { now: NOW },
    );
    assert.equal(result.result, "accepted");
    assert.equal(result.note, "ok");
    assert.equal(result.source, "panel");
    const test = sanitizeOutcome(
      { kind: "test", task: "T-1", passed: false, count: 12, failed: 2 },
      { now: NOW },
    );
    assert.deepEqual([test.passed, test.count, test.failed], [false, 12, 2]);
    const review = sanitizeOutcome(
      { kind: "review", task: "T-1", verdict: "changes_requested", fixes: 3 },
      { now: NOW },
    );
    assert.deepEqual([review.verdict, review.fixes], ["changes_requested", 3]);
  });

  test("rejects unknown kinds, bad results and bad values", () => {
    const bad = [
      { kind: "cost", task: "T" },
      { kind: "task-result", task: "T", result: "done" },
      { kind: "task-result", task: "T" },
      { kind: "test", task: "T", passed: "yes" },
      { kind: "review", task: "T", verdict: "lgtm" },
      { kind: "task-start", task: "" },
      { kind: "task-start" },
      null,
    ];
    for (const input of bad) assert.equal(sanitizeOutcome(input, { now: NOW }), null);
    const clean = sanitizeOutcome(
      { kind: "test", task: "T", passed: true, count: -1, failed: 1.5 },
      { now: NOW },
    );
    assert.equal("count" in clean, false);
    assert.equal("failed" in clean, false);
    assert.equal(sanitizeOutcome({ kind: "task-start", task: "T", source: "x" }, {}).source, "cli");
  });

  test("task ids are plain identifiers, never paths", () => {
    for (const good of ["T-1", "a.b_c", "42", "feature-login"])
      assert.equal(validTaskId(good), true);
    for (const bad of ["", "../x", "a/b", "a b", "-x", ".x", "x".repeat(65), "a\\b", 5, null]) {
      assert.equal(validTaskId(bad), false, String(bad));
    }
    assert.equal(sanitizeOutcome({ kind: "task-start", task: "../etc" }, { now: NOW }), null);
  });

  test("redacts secrets and cuts text to 120 characters", () => {
    const fake = ["sk", "test", "fake", "abcdefghijklmnopqrstuvwxyz"].join("-");
    const record = sanitizeOutcome(
      {
        kind: "task-result",
        task: "T",
        result: "failed",
        note: `broke ${fake} ${"x".repeat(300)}`,
      },
      { now: NOW },
    );
    assert.ok(!record.note.includes(fake));
    assert.ok(record.note.length <= 121);
    const start = sanitizeOutcome(
      { kind: "task-start", task: "T", type: `t ${fake}`, openspec: `${"y".repeat(200)}` },
      { now: NOW },
    );
    assert.ok(!start.type.includes(fake));
    assert.ok(start.openspec.length <= 121);
  });
});

describe("recordOutcome", () => {
  test("writes a line with only the allowed keys", async () => {
    const { ctx } = setup();
    const result = await recordOutcome(ctx, {
      kind: "task-start",
      task: "T-1",
      type: "feature",
      prompt: "secret prompt",
      cost: 3,
    });
    assert.equal(result.recorded, true);
    const [record] = lines(ctx);
    assert.deepEqual(Object.keys(record), ["kind", "at", "id", "task", "source", "type"]);
    assert.equal(statSync(ctx.paths.outcomes).size > 0, true);
  });

  test("a replay of a stored record (same id) is skipped and reported as a duplicate", async () => {
    const { ctx } = setup();
    const first = await recordOutcome(ctx, {
      kind: "task-result",
      task: "T-1",
      result: "accepted",
    });
    assert.equal(first.recorded, true);
    const replay = { kind: "task-result", task: "T-1", result: "accepted", id: first.record.id };
    assert.deepEqual(await recordOutcome(ctx, replay), { recorded: false, reason: "duplicate" });
    assert.equal(lines(ctx).length, 1);
  });

  test("distinct commands in the same millisecond never collapse", async () => {
    const { ctx } = setup();
    for (const input of [
      { kind: "test", task: "T-1", passed: false },
      { kind: "test", task: "T-1", passed: true },
      { kind: "review", task: "T-1", verdict: "changes_requested", fixes: 1 },
      { kind: "review", task: "T-1", verdict: "approved" },
    ]) {
      assert.equal((await recordOutcome(ctx, input)).recorded, true);
    }
    const written = lines(ctx);
    assert.equal(written.length, 4);
    assert.equal(new Set(written.map((r) => r.id)).size, 4);
    for (const record of written) assert.match(record.id, /^o:(test|review):T-1:\d+:[0-9a-f]{4}$/);
    const summary = summarizeOutcomes(readOutcomes(ctx)).get("T-1");
    assert.equal(summary.tests.length, 2);
    assert.equal(summary.reviews.length, 2);
  });

  test("an id of another kind or task is not trusted", () => {
    const record = sanitizeOutcome(
      { kind: "test", task: "T-1", passed: true, id: "o:review:T-2:1:abcd" },
      { now: NOW },
    );
    assert.match(record.id, /^o:test:T-1:\d+:[0-9a-f]{4}$/);
  });

  test("duplicate ids that are already in the file count once", () => {
    const { ctx } = setup();
    const record = { kind: "test", at: NOW, id: `o:test:T:${NOW}`, task: "T", passed: true };
    seedFile(ctx, [record, record, { ...record, id: `o:test:T:${NOW + 1}`, at: NOW + 1 }]);
    assert.equal(readOutcomes(ctx).length, 2);
  });

  test("25 parallel appends of different ids give 25 valid lines", async () => {
    const { repo } = setup();
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        recordOutcome(repo.ctx({}, NOW + i), { kind: "test", task: "T", passed: i % 2 === 0 }),
      ),
    );
    const written = lines(repo.ctx());
    assert.equal(written.length, 25);
    assert.equal(new Set(written.map((r) => r.id)).size, 25);
  });

  test("an invalid record is not written", async () => {
    const { ctx } = setup();
    assert.deepEqual(await recordOutcome(ctx, { kind: "task-result", task: "T", result: "x" }), {
      recorded: false,
      reason: "invalid",
    });
    assert.equal(existsSync(ctx.paths.outcomes), false);
  });

  test("statistics off writes nothing and creates no file or folder", async () => {
    const { ctx } = setup({ AI_STATS: "0" });
    const result = await recordOutcome(ctx, { kind: "task-start", task: "T" });
    assert.deepEqual(result, { recorded: false, reason: "stats-disabled" });
    assert.equal(existsSync(ctx.paths.outcomes), false);
    assert.equal(existsSync(dirname(ctx.paths.outcomes)), false);
  });

  test("analytics off writes nothing, from the environment or from the override", async () => {
    const env = setup({ AI_ANALYTICS: "0" });
    assert.deepEqual(await recordOutcome(env.ctx, { kind: "task-start", task: "T" }), {
      recorded: false,
      reason: "analytics-disabled",
    });
    assert.equal(existsSync(env.ctx.paths.outcomes), false);
    const local = setup();
    mkdirSync(dirname(local.ctx.paths.local), { recursive: true });
    writeFileSync(
      local.ctx.paths.local,
      JSON.stringify({ overrides: { analytics: { enabled: false } } }),
    );
    assert.equal(
      (await recordOutcome(local.ctx, { kind: "task-start", task: "T" })).recorded,
      false,
    );
    assert.equal(existsSync(local.ctx.paths.outcomes), false);
  });

  test("the gate names its lock", () => {
    assert.deepEqual(outcomeGate(setup({ AI_STATS: "0" }).ctx), {
      ok: false,
      reason: "stats-disabled",
      lockedBy: "env AI_STATS=0",
    });
    assert.equal(outcomeGate(setup({ AI_ANALYTICS: "off" }).ctx).lockedBy, "env AI_ANALYTICS=off");
    assert.equal(outcomeGate(setup().ctx).ok, true);
  });
});

describe("results", () => {
  test("the latest task-result wins and older ones stay in the file", async () => {
    const { repo } = setup();
    await recordOutcome(repo.ctx({}, NOW), { kind: "task-result", task: "T", result: "accepted" });
    await recordOutcome(repo.ctx({}, NOW + 10), {
      kind: "task-result",
      task: "T",
      result: "rejected",
    });
    const ctx = repo.ctx();
    assert.equal(lines(ctx).length, 2);
    const task = summarizeOutcomes(readOutcomes(ctx)).get("T");
    assert.equal(task.result, "rejected");
    assert.equal(task.resultAt, NOW + 10);
  });

  test("a later result wins even when it was appended before an older timestamp", () => {
    const records = [
      { kind: "task-result", at: NOW + 50, id: "o:task-result:T:a", task: "T", result: "failed" },
      { kind: "task-result", at: NOW + 10, id: "o:task-result:T:b", task: "T", result: "accepted" },
    ];
    assert.equal(summarizeOutcomes(records).get("T").result, "failed");
  });

  test("the type and the openspec reference come from the latest start", () => {
    const records = [
      { kind: "task-start", at: 1, task: "T", type: "feature", openspec: "a" },
      { kind: "task-start", at: 2, task: "T", type: "bugfix" },
      { kind: "test", at: 3, task: "T", passed: true },
    ];
    const task = summarizeOutcomes(records).get("T");
    assert.equal(task.type, "bugfix");
    assert.equal(task.openspec, "a");
    assert.equal(task.tests.length, 1);
    assert.equal(task.result, null);
  });

  test("damaged lines and foreign kinds are ignored", () => {
    const { ctx } = setup();
    seedFile(ctx, [
      { kind: "task-start", at: NOW, task: "T" },
      { kind: "weird", at: NOW, task: "T" },
      { kind: "task-start", at: NOW, task: "../bad" },
    ]);
    writeFileSync(ctx.paths.outcomes, "{broken\n", { flag: "a" });
    assert.equal(readOutcomes(ctx).length, 1);
    assert.equal(readOutcomes(ctx, { since: NOW + 1 }).length, 0);
  });
});

describe("retention and size limits", () => {
  const record = (task, at, extra = {}) => ({
    kind: "test",
    at,
    id: `o:test:${task}:${at}`,
    task,
    source: "cli",
    passed: true,
    ...extra,
  });

  test("records older than the retention are removed when the file is pruned", async () => {
    const { ctx } = setup({ AI_STATS_RETENTION_DAYS: "7" });
    seedFile(ctx, [record("old", NOW - 40 * DAY), record("new", NOW - DAY)]);
    const result = await enforceOutcomeLimits(ctx);
    assert.equal(result.removed, 1);
    assert.deepEqual(
      lines(ctx).map((r) => r.task),
      ["new"],
    );
  });

  test("an append prunes by retention too, like the statistics file", async () => {
    const { repo } = setup();
    const old = repo.ctx({ AI_STATS_RETENTION_DAYS: "7" }, NOW - 40 * DAY);
    await recordOutcome(old, { kind: "test", task: "old", passed: true });
    const recent = repo.ctx({ AI_STATS_RETENTION_DAYS: "7" }, NOW);
    await recordOutcome(recent, { kind: "test", task: "new", passed: true });
    assert.deepEqual(
      lines(recent).map((r) => r.task),
      ["new"],
    );
  });

  test("invalid limits fall back to 30 days and 5 MB", async () => {
    const { ctx } = setup({ AI_STATS_RETENTION_DAYS: "abc", AI_STATS_MAX_MB: "1000" });
    seedFile(ctx, [record("old", NOW - 31 * DAY), record("new", NOW - 29 * DAY)]);
    const result = await enforceOutcomeLimits(ctx);
    assert.equal(result.removed, 1);
  });

  test("the size limit trims to 80 percent and keeps the newest", async () => {
    const { ctx } = setup({ AI_STATS_MAX_MB: "0.1" });
    const note = "n".repeat(100);
    seedFile(
      ctx,
      Array.from({ length: 1000 }, (_, i) => record(`t${i}`, NOW - 1000 + i, { note })),
    );
    const result = await enforceOutcomeLimits(ctx);
    assert.ok(result.bytes <= 0.1 * 1024 * 1024 * 0.8);
    assert.ok(result.removed > 0);
    assert.equal(lines(ctx).at(-1).task, "t999");
  });

  test("nothing happens without a file", async () => {
    const { ctx } = setup();
    assert.deepEqual(await enforceOutcomeLimits(ctx), { removed: 0, kept: 0, bytes: 0 });
    assert.equal(existsSync(ctx.paths.outcomes), false);
  });

  test("stats prune also prunes the outcomes, and stats clear keeps them", async () => {
    const { repo, ctx } = setup();
    const real = repo.ctx({}, Date.now());
    seedFile(real, [record("old", Date.now() - 40 * DAY), record("new", Date.now() - DAY)]);
    const out = [];
    const io = { out: (l) => out.push(l), err: (l) => out.push(l) };
    const run = (...args) =>
      runCli(["--root", repo.root, "stats", ...args], {
        io,
        env: { ...process.env, AI_STATS: "", AI_LANG: "en" },
        deps: { io },
      });
    assert.equal(await run("prune"), 0);
    assert.ok(
      out.includes("task outcomes: removed 1, kept 1, size " + out.at(-1).split("size ")[1]),
    );
    assert.deepEqual(
      lines(real).map((r) => r.task),
      ["new"],
    );
    await recordUsage(real, { kind: "message", model: "m" });
    assert.equal(await run("clear", "--yes"), 0);
    assert.equal(existsSync(ctx.paths.stats), false);
    assert.equal(existsSync(ctx.paths.outcomes), true);
    assert.equal(lines(real).length, 1);
  });
});

describe("current task pointer", () => {
  test("is written, read and cleared only when it matches", () => {
    const { ctx } = setup();
    assert.equal(readCurrentTask(ctx), null);
    const pointer = writeCurrentTask(ctx, { task: "T-1", type: "feature", openspec: "x" });
    assert.deepEqual(pointer, { task: "T-1", at: NOW, type: "feature", openspec: "x" });
    assert.deepEqual(readCurrentTask(ctx), pointer);
    assert.equal(clearCurrentTask(ctx, "T-2"), false);
    assert.equal(readCurrentTask(ctx).task, "T-1");
    assert.equal(clearCurrentTask(ctx, "T-1"), true);
    assert.equal(readCurrentTask(ctx), null);
    assert.equal(clearCurrentTask(ctx, "T-1"), false);
    writeCurrentTask(ctx, { task: "T-3" });
    assert.equal(clearCurrentTask(ctx), true);
  });

  test("a damaged or foreign pointer reads as no task", () => {
    const { ctx } = setup();
    mkdirSync(dirname(ctx.paths.taskCurrent), { recursive: true });
    writeFileSync(ctx.paths.taskCurrent, "{broken");
    assert.equal(readCurrentTask(ctx), null);
    writeFileSync(ctx.paths.taskCurrent, JSON.stringify({ task: "../etc/passwd" }));
    assert.equal(readCurrentTask(ctx), null);
    assert.equal(currentTaskId(ctx), undefined);
  });

  test("currentTaskId needs statistics and analytics to be on", () => {
    const on = setup();
    writeCurrentTask(on.ctx, { task: "T-1" });
    assert.equal(currentTaskId(on.ctx), "T-1");
    const statsOff = on.repo.ctx({ AI_STATS: "0" });
    assert.equal(currentTaskId(statsOff), undefined);
    const analyticsOff = on.repo.ctx({ AI_ANALYTICS: "0" });
    assert.equal(currentTaskId(analyticsOff), undefined);
  });
});

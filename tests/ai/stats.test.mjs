import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import {
  aggregate,
  clearStats,
  enforceLimits,
  parseSince,
  readStats,
  recordUsage,
  sanitizeRecord,
} from "../../scripts/ai/lib/stats.mjs";
import { makeRepo, NOW } from "./helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

function setup() {
  const repo = makeRepo();
  repos.push(repo);
  return repo;
}

const DAY = 86_400_000;
const lines = (ctx) =>
  readFileSync(ctx.paths.stats, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

function seed(ctx, records) {
  mkdirSync(dirname(ctx.paths.stats), { recursive: true });
  writeFileSync(ctx.paths.stats, `${records.map((r) => JSON.stringify(r)).join("\n")}\n`);
}

describe("sanitizeRecord", () => {
  test("keeps only allowed keys and valid numbers", () => {
    const record = sanitizeRecord(
      {
        kind: "message",
        provider: "openai",
        model: "gpt-x",
        agent: "developer",
        session: "ses_1",
        tokens: { input: 10, output: "5", reasoning: -1, cacheRead: 0, cost: 3 },
        durationMs: 120,
        cost: 1.5,
        price: 2,
        prompt: "secret prompt",
        text: "response",
        headers: { a: "b" },
        unknown: 1,
      },
      { project: "demo", now: NOW },
    );
    assert.deepEqual(record, {
      kind: "message",
      at: NOW,
      project: "demo",
      session: "ses_1",
      agent: "developer",
      provider: "openai",
      model: "gpt-x",
      tokens: { input: 10, cacheRead: 0 },
      durationMs: 120,
    });
  });

  test("drops empty tokens, invalid kind and kind specific fields elsewhere", () => {
    assert.equal(sanitizeRecord({ kind: "cost" }, { now: NOW }), null);
    assert.equal(sanitizeRecord(null, { now: NOW }), null);
    const record = sanitizeRecord(
      { kind: "error", tokens: { input: "x" }, class: "quota", status: 429, attempt: 2, from: "a" },
      { now: NOW },
    );
    assert.deepEqual(record, { kind: "error", at: NOW, class: "quota", status: 429 });
    const retry = sanitizeRecord({ kind: "retry", attempt: 2, durationMs: -5 }, { now: NOW });
    assert.deepEqual(retry, { kind: "retry", at: NOW, attempt: 2 });
    const change = sanitizeRecord({ kind: "switch", from: "a", to: "b", reason: "quota" }, {});
    assert.equal(change.from, "a");
    assert.equal(change.reason, "quota");
  });

  test("redacts token-like values and caps length", () => {
    const fake = ["sk", "test", "fake", "abcdefghijklmnopqrstuvwxyz"].join("-");
    const record = sanitizeRecord(
      { kind: "switch", model: `m ${fake}`, reason: `fail ${fake}`.padEnd(400, "x") },
      { now: NOW },
    );
    assert.ok(!record.model.includes(fake));
    assert.ok(!record.reason.includes(fake));
    assert.ok(record.reason.length <= 121);
  });
});

describe("recordUsage", () => {
  test("disabled creates no file and no directory", async () => {
    const repo = setup();
    const ctx = repo.ctx();
    const result = await recordUsage(ctx, { kind: "message", model: "m" });
    assert.deepEqual(result, { recorded: false, reason: "disabled" });
    assert.equal(existsSync(ctx.paths.stats), false);
    assert.equal(existsSync(dirname(ctx.paths.stats)), false);
  });

  test("enabled writes one line with allowed keys only", async () => {
    const repo = setup();
    const ctx = repo.ctx({ AI_STATS: "1" });
    const result = await recordUsage(ctx, {
      kind: "message",
      model: "m",
      cost: 9,
      prompt: "p",
      headers: { x: "y" },
      extra: true,
      tokens: { input: 3 },
    });
    assert.equal(result.recorded, true);
    const written = lines(ctx);
    assert.equal(written.length, 1);
    assert.deepEqual(Object.keys(written[0]).sort(), ["at", "kind", "model", "project", "tokens"]);
  });

  test("invalid kind records nothing", async () => {
    const repo = setup();
    const ctx = repo.ctx({ AI_STATS: "1" });
    const result = await recordUsage(ctx, { kind: "other" });
    assert.equal(result.recorded, false);
    assert.equal(existsSync(ctx.paths.stats), false);
  });

  test("25 parallel appends give 25 valid lines", async () => {
    const repo = setup();
    const ctx = repo.ctx({ AI_STATS: "1" });
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        recordUsage(ctx, { kind: "message", session: `s${i}`, tokens: { input: i } }),
      ),
    );
    const written = lines(ctx);
    assert.equal(written.length, 25);
    assert.equal(new Set(written.map((r) => r.session)).size, 25);
  });

  test("appends racing with enforceLimits lose nothing newer than the cutoff", async () => {
    const repo = setup();
    const ctx = repo.ctx({ AI_STATS: "1", AI_STATS_RETENTION_DAYS: "7" });
    seed(
      ctx,
      Array.from({ length: 40 }, (_, i) => ({
        kind: "message",
        at: NOW - 30 * DAY,
        session: `old${i}`,
      })),
    );
    const work = [];
    for (let i = 0; i < 30; i += 1) {
      work.push(recordUsage(ctx, { kind: "message", session: `n${i}` }));
      if (i % 5 === 0) work.push(enforceLimits(ctx));
    }
    await Promise.all(work);
    await enforceLimits(ctx);
    const sessions = lines(ctx).map((record) => record.session);
    assert.equal(sessions.filter((s) => s.startsWith("n")).length, 30);
    assert.equal(sessions.filter((s) => s.startsWith("old")).length, 0);
  });
});

describe("settings safety", () => {
  test("enabled in local.json without the ENV records nothing", async () => {
    const repo = setup();
    mkdirSync(`${repo.root}/.opencode`, { recursive: true });
    writeFileSync(
      `${repo.root}/.opencode/local.json`,
      JSON.stringify({ stats: { enabled: true } }),
    );
    const ctx = repo.ctx();
    const result = await recordUsage(ctx, { kind: "message", model: "m" });
    assert.deepEqual(result, { recorded: false, reason: "disabled" });
    assert.equal(existsSync(ctx.paths.stats), false);
  });

  test("invalid size and retention values keep the data", async () => {
    const repo = setup();
    const env = { AI_STATS: "1", AI_STATS_MAX_MB: "abc", AI_STATS_RETENTION_DAYS: "0" };
    const ctx = repo.ctx(env);
    seed(ctx, [
      { kind: "message", at: NOW - DAY, model: "a" },
      { kind: "message", at: NOW - 2 * DAY, model: "b" },
    ]);
    const result = await enforceLimits(ctx);
    assert.equal(result.removed, 0);
    assert.equal((await recordUsage(ctx, { kind: "message", model: "c" })).recorded, true);
    assert.equal(lines(ctx).length, 3);
    const nan = repo.ctx({ AI_STATS: "1", AI_STATS_RETENTION_DAYS: "abc" });
    assert.equal((await enforceLimits(nan)).kept, 3);
  });
});

describe("limits", () => {
  test("retention by age removes old records and keeps new ones", async () => {
    const repo = setup();
    const old = repo.ctx({ AI_STATS: "1", AI_STATS_RETENTION_DAYS: "7" }, NOW - 40 * DAY);
    await recordUsage(old, { kind: "message", model: "old" });
    const recent = repo.ctx({ AI_STATS: "1", AI_STATS_RETENTION_DAYS: "7" }, NOW);
    await recordUsage(recent, { kind: "message", model: "new" });
    assert.deepEqual(
      lines(recent).map((r) => r.model),
      ["new"],
    );
  });

  test("enforceLimits reports counts and drops unparsable lines", async () => {
    const repo = setup();
    const ctx = repo.ctx({ AI_STATS: "1" });
    seed(ctx, [
      { kind: "message", at: NOW - 90 * DAY, model: "old" },
      { kind: "message", at: NOW - DAY, model: "keep" },
    ]);
    writeFileSync(ctx.paths.stats, "garbage\n", { flag: "a" });
    const result = await enforceLimits(ctx);
    assert.equal(result.removed, 2);
    assert.equal(result.kept, 1);
    assert.equal(result.bytes, statSync(ctx.paths.stats).size);
  });

  test("size limit trims to 80 percent and keeps the newest", async () => {
    const repo = setup();
    const ctx = repo.ctx({ AI_STATS: "1", AI_STATS_MAX_MB: "0.1" }, NOW);
    const limit = 0.1 * 1024 * 1024;
    const total = 700;
    for (let i = 0; i < total; i += 1) {
      await recordUsage(ctx, { kind: "message", model: "model ".repeat(18), session: `s${i}` });
    }
    const size = statSync(ctx.paths.stats).size;
    assert.ok(size <= limit, `size ${size} over limit`);
    const written = lines(ctx);
    assert.ok(written.length < total);
    assert.equal(written.at(-1).session, `s${total - 1}`);
    const overshoot = await enforceLimits(ctx);
    assert.ok(overshoot.bytes <= limit * 0.8 || overshoot.removed === 0);
  });

  test("a trimmed file ends at 80 percent of the limit", async () => {
    const repo = setup();
    const ctx = repo.ctx({ AI_STATS: "1", AI_STATS_MAX_MB: "0.1" }, NOW);
    const records = Array.from({ length: 1000 }, (_, i) => ({
      kind: "message",
      at: NOW - 1000 + i,
      model: "m".repeat(100),
      session: `s${i}`,
    }));
    seed(ctx, records);
    const result = await enforceLimits(ctx);
    assert.ok(result.bytes <= 0.1 * 1024 * 1024 * 0.8);
    assert.ok(result.removed > 0);
    assert.equal(lines(ctx).at(-1).session, "s999");
  });
});

describe("clear and read", () => {
  test("readStats filters by time and skips damaged lines", () => {
    const repo = setup();
    const ctx = repo.ctx();
    seed(ctx, [
      { kind: "message", at: 10 },
      { kind: "message", at: 20 },
    ]);
    writeFileSync(ctx.paths.stats, "{broken\n", { flag: "a" });
    assert.equal(readStats(ctx).length, 2);
    assert.equal(readStats(ctx, { since: 15 }).length, 1);
    assert.equal(readStats(ctx, { until: 15 }).length, 1);
  });

  test("clearStats removes the file and leaves no lock behind", async () => {
    const repo = setup();
    const ctx = repo.ctx();
    seed(ctx, [{ kind: "message", at: 1 }]);
    assert.equal((await clearStats(ctx)).cleared, true);
    assert.equal(existsSync(ctx.paths.stats), false);
    assert.equal(existsSync(`${ctx.paths.stats}.lock`), false);
    assert.equal((await clearStats(ctx)).cleared, false);
  });

  test("clearStats waits for a foreign live lock and does not delete it", async () => {
    const repo = setup();
    const ctx = repo.ctx();
    seed(ctx, [{ kind: "message", at: 1 }]);
    const lock = `${ctx.paths.stats}.lock`;
    writeFileSync(
      lock,
      JSON.stringify({ pid: process.pid, os: process.platform, at: Date.now(), id: "foreign" }),
    );
    const pending = clearStats(ctx);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(existsSync(lock), true);
    assert.equal(existsSync(ctx.paths.stats), true);
    rmSync(lock);
    assert.equal((await pending).cleared, true);
    assert.equal(existsSync(ctx.paths.stats), false);
  });
});

describe("parseSince", () => {
  test("accepts relative, date and millisecond forms", () => {
    assert.equal(parseSince("30m", NOW), NOW - 30 * 60_000);
    assert.equal(parseSince("24h", NOW), NOW - DAY);
    assert.equal(parseSince("7d", NOW), NOW - 7 * DAY);
    assert.equal(parseSince("2026-12-01", NOW), Date.UTC(2026, 11, 1));
    assert.equal(parseSince("1700000000000", NOW), 1700000000000);
  });

  test("rejects invalid text", () => {
    for (const bad of ["", "abc", "7w", "2026-13-01", "2026-02-30", "-1d"]) {
      assert.throws(() => parseSince(bad, NOW), /invalid --since/);
    }
  });
});

describe("aggregate", () => {
  const records = [
    {
      kind: "message",
      at: Date.UTC(2026, 11, 1, 23, 59),
      provider: "openai",
      model: "a",
      agent: "dev",
      project: "p",
      session: "s1",
      tokens: { input: 10, output: 5, cacheRead: 2 },
      durationMs: 1000,
    },
    {
      kind: "message",
      at: Date.UTC(2026, 11, 2, 0, 1),
      provider: "openai",
      model: "a",
      agent: "qa",
      project: "p",
      session: "s2",
      tokens: { input: 20 },
      durationMs: 3000,
    },
    { kind: "message", at: Date.UTC(2026, 11, 2, 5), provider: "anthropic", model: "b" },
    { kind: "retry", at: Date.UTC(2026, 11, 2, 6), provider: "openai", model: "a", attempt: 1 },
    { kind: "error", at: Date.UTC(2026, 11, 2, 7), provider: "openai", model: "a", class: "quota" },
    { kind: "switch", at: Date.UTC(2026, 11, 2, 8), from: "a", to: "b" },
  ];

  test("model grouping sums only present fields", () => {
    const { rows, totals } = aggregate(records);
    assert.deepEqual(
      rows.map((r) => r.key),
      ["a", "b", "unknown"],
    );
    const a = rows[0];
    assert.equal(a.messages, 2);
    assert.equal(a.input, 30);
    assert.equal(a.output, 5);
    assert.equal(a.reasoning, null);
    assert.equal(a.cacheRead, 2);
    assert.equal(a.cacheWrite, null);
    assert.equal(a.durationMs, 4000);
    assert.equal(a.avgDurationMs, 2000);
    assert.equal(a.retries, 1);
    assert.equal(a.errors, 1);
    const b = rows[1];
    assert.equal(b.input, null);
    assert.equal(b.durationMs, null);
    assert.equal(b.avgDurationMs, null);
    assert.equal(rows[2].switches, 1);
    assert.equal(totals.key, "total");
    assert.equal(totals.messages, 3);
    assert.equal(totals.input, 30);
  });

  test("groups by provider, agent, project, session, day and kind", () => {
    const keys = (by) => aggregate(records, { by }).rows.map((r) => r.key);
    assert.deepEqual(keys("provider"), ["openai", "anthropic", "unknown"]);
    assert.deepEqual(keys("agent"), ["dev", "qa", "unknown"]);
    assert.deepEqual(keys("project"), ["p", "unknown"]);
    assert.deepEqual(keys("session"), ["s1", "s2", "unknown"]);
    assert.deepEqual(keys("day"), ["2026-12-02", "2026-12-01"]);
    assert.deepEqual(keys("kind"), ["message", "error", "retry", "switch"]);
    assert.equal(aggregate(records, { by: "day" }).rows[0].messages, 2);
  });

  test("rejects an unknown field and handles no records", () => {
    assert.throws(() => aggregate(records, { by: "cost" }), /invalid --by/);
    const empty = aggregate([]);
    assert.equal(empty.rows.length, 0);
    assert.equal(empty.totals.input, null);
    assert.equal(empty.totals.messages, 0);
  });
});

describe("stats command", () => {
  function cli(repo, env = {}) {
    const out = [];
    const io = { out: (l) => out.push(l), err: (l) => out.push(l) };
    const run = (args) =>
      runCli(["--root", repo.root, "stats", ...args], {
        io,
        env: { ...process.env, AI_STATS: "", AI_STATS_RETENTION_DAYS: "", ...env },
        deps: { io },
      });
    return { run, out };
  }

  function seeded(repo) {
    const ctx = repo.ctx();
    const now = Date.now();
    seed(ctx, [
      {
        kind: "message",
        at: now - 1000,
        model: "alpha",
        agent: "dev",
        tokens: { input: 100, output: 50 },
        durationMs: 2000,
      },
      { kind: "message", at: now - 2000, model: "beta", agent: "qa" },
      { kind: "retry", at: now - 3 * DAY, model: "alpha", agent: "dev" },
      { kind: "message", at: now - 20 * DAY, model: "gamma", agent: "dev" },
    ]);
    return ctx;
  }

  test("disabled without data prints the hint", async () => {
    const repo = setup();
    const { run, out } = cli(repo);
    assert.equal(await run([]), 0);
    assert.match(out[0], /^statistics: disabled \(retention 30 days, limit 5 MB, 0 records/);
    assert.ok(out.includes("set AI_STATS=1 to start collecting (nothing is collected now)"));
  });

  test("prints the table with dashes for missing values", async () => {
    const repo = setup();
    seeded(repo);
    const { run, out } = cli(repo, { AI_STATS: "1" });
    assert.equal(await run([]), 0);
    assert.match(out[0], /^statistics: enabled .* 4 records/);
    const text = out.join("\n");
    assert.match(text, /msgs\s+input\s+output\s+reasoning\s+cache read\s+cache write\s+time/);
    const beta = out.find((line) => line.startsWith("beta"));
    assert.match(beta, /^beta\s+1\s+-\s+-\s+-\s+-\s+-\s+-\s+0\s+0\s+0$/);
    const alpha = out.find((line) => line.startsWith("alpha"));
    assert.match(alpha, /^alpha\s+1\s+100\s+50\s+-\s+-\s+-\s+2s\s+1\s+0\s+0$/);
    assert.match(out.at(-1), /^total\s+3\s+100\s+50/);
  });

  test("--by agent and --since filter the rows", async () => {
    const repo = setup();
    seeded(repo);
    const { run, out } = cli(repo, { AI_STATS: "1" });
    assert.equal(await run(["--by", "agent", "--since", "7d"]), 0);
    assert.ok(out.some((line) => line.startsWith("dev")));
    assert.ok(out.some((line) => line.startsWith("qa")));
    assert.ok(!out.some((line) => line.startsWith("gamma")));
    assert.match(out.at(-1), /^total\s+2\s/);
  });

  test("--json prints structured data", async () => {
    const repo = setup();
    seeded(repo);
    const { run, out } = cli(repo, { AI_STATS: "1" });
    assert.equal(await run(["--json"]), 0);
    const data = JSON.parse(out.join("\n"));
    assert.equal(data.enabled, true);
    assert.equal(data.records, 4);
    assert.equal(data.by, "model");
    assert.equal(data.totals.messages, 3);
  });

  test("invalid --by and --since exit with 2", async () => {
    const repo = setup();
    const { run, out } = cli(repo);
    assert.equal(await run(["--by", "cost"]), 2);
    assert.ok(out.some((line) => line.includes('invalid --by "cost"')));
    assert.equal(await run(["--since", "soon"]), 2);
    assert.ok(out.some((line) => line.includes('invalid --since "soon"')));
    assert.equal(await run(["unknown"]), 2);
  });

  test("prune works while disabled and removes old records", async () => {
    const repo = setup();
    const ctx = seeded(repo);
    seed(ctx, [...readStats(ctx), { kind: "message", at: Date.now() - 90 * DAY }]);
    const { run, out } = cli(repo);
    assert.equal(await run(["prune"]), 0);
    assert.ok(out.some((line) => line.startsWith("pruned: removed 1, kept 4")));
    assert.equal(readStats(ctx).length, 4);
  });

  test("clear needs --yes", async () => {
    const repo = setup();
    const ctx = seeded(repo);
    const { run, out } = cli(repo);
    assert.equal(await run(["clear"]), 2);
    assert.ok(out.some((line) => line.includes("would delete")));
    assert.equal(existsSync(ctx.paths.stats), true);
    assert.equal(await run(["clear", "--yes"]), 0);
    assert.equal(existsSync(ctx.paths.stats), false);
  });
});

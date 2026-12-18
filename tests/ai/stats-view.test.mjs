import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  distinctValues,
  exportStats,
  filterRecords,
  statsView,
} from "../../scripts/ai/lib/stats.mjs";
import { makeRepo, NOW } from "./helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

const DAY = 86_400_000;

function setup(env = {}, records = RECORDS) {
  const repo = makeRepo();
  repos.push(repo);
  const ctx = repo.ctx(env);
  mkdirSync(dirname(ctx.paths.stats), { recursive: true });
  writeFileSync(ctx.paths.stats, `${records.map((r) => JSON.stringify(r)).join("\n")}\n`);
  return { repo, ctx };
}

const RECORDS = [
  {
    kind: "message",
    at: NOW - 2 * DAY,
    project: "p1",
    agent: "dev",
    provider: "openai",
    model: "a",
    session: "s1",
    task: "T-1",
    tokens: { input: 10, output: 5, reasoning: 2, cacheRead: 4, cacheWrite: 0 },
    durationMs: 1000,
  },
  {
    kind: "message",
    at: NOW - 2 * DAY + 1000,
    project: "p1",
    agent: "qa",
    provider: "openai",
    model: "a",
    session: "s2",
    tokens: { input: 20, output: 7 },
    durationMs: 3000,
  },
  {
    kind: "message",
    at: NOW - DAY,
    project: "p2",
    agent: "dev",
    provider: "anthropic",
    model: "b",
    session: "s3",
  },
  { kind: "retry", at: NOW - DAY, provider: "anthropic", model: "b", session: "s3", attempt: 1 },
  { kind: "error", at: NOW - DAY + 5, provider: "anthropic", model: "b", class: "quota" },
  { kind: "switch", at: NOW - 100, from: "a", to: "b", task: "T-1" },
  { kind: "message", at: NOW - 60 * DAY, model: "ancient" },
];

describe("statsView", () => {
  test("returns the documented shape for the default period", () => {
    const { ctx } = setup();
    const view = statsView(ctx);
    assert.deepEqual(Object.keys(view).sort(), [
      "advisorUsage",
      "available",
      "by",
      "bytes",
      "enabled",
      "lockedBy",
      "matched",
      "maxMegabytes",
      "options",
      "records",
      "retentionDays",
      "rows",
      "series",
      "since",
      "totals",
      "until",
    ]);
    assert.equal(view.enabled, true);
    assert.equal(view.lockedBy, null);
    assert.equal(view.retentionDays, 30);
    assert.equal(view.maxMegabytes, 5);
    assert.equal(view.records, 7);
    assert.equal(view.matched, 6);
    assert.equal(view.since, NOW - 30 * DAY);
    assert.equal(view.until, null);
    assert.equal(view.by, "model");
    assert.ok(view.bytes > 0);
    assert.deepEqual(
      view.rows.map((row) => row.key),
      ["a", "b", "unknown"],
    );
    assert.equal(view.totals.messages, 3);
    assert.equal(view.totals.input, 30);
  });

  test("an explicit period and until are honoured", () => {
    const { ctx } = setup();
    const view = statsView(ctx, { since: NOW - 90 * DAY, until: NOW - 50 * DAY });
    assert.equal(view.matched, 1);
    assert.equal(view.rows[0].key, "ancient");
    assert.equal(view.records, 7);
  });

  test("filters match the stored text exactly and combine", () => {
    const { ctx } = setup();
    assert.equal(statsView(ctx, { filters: { agent: "dev" } }).matched, 2);
    assert.equal(statsView(ctx, { filters: { agent: "dev", provider: "openai" } }).matched, 1);
    assert.equal(statsView(ctx, { filters: { task: "T-1" } }).matched, 2);
    assert.equal(statsView(ctx, { filters: { project: "p" } }).matched, 0);
    assert.equal(statsView(ctx, { filters: { session: "s3", model: "b" } }).matched, 2);
    assert.equal(statsView(ctx, { filters: { agent: "" } }).matched, 6);
  });

  test("series has one entry per UTC day, ascending, with null for missing tokens", () => {
    const { ctx } = setup();
    const { series } = statsView(ctx);
    assert.equal(series.length, 3);
    assert.deepEqual(
      series.map((entry) => entry.day),
      [...series.map((entry) => entry.day)].sort(),
    );
    const first = series[0];
    assert.match(first.day, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(first, {
      day: first.day,
      messages: 2,
      input: 30,
      output: 12,
      reasoning: 2,
      cacheRead: 4,
      cacheWrite: 0,
      retries: 0,
      errors: 0,
      switches: 0,
    });
    const second = series[1];
    assert.equal(second.messages, 1);
    assert.equal(second.input, null);
    assert.equal(second.retries, 1);
    assert.equal(second.errors, 1);
    assert.equal(series[2].switches, 1);
  });

  test("available tells which fields exist in the matched records", () => {
    const { ctx } = setup();
    assert.deepEqual(statsView(ctx).available, {
      tokens: true,
      reasoning: true,
      cache: true,
      duration: true,
      task: true,
    });
    assert.deepEqual(statsView(ctx, { filters: { provider: "anthropic" } }).available, {
      tokens: false,
      reasoning: false,
      cache: false,
      duration: false,
      task: false,
    });
    assert.deepEqual(statsView(ctx, { filters: { agent: "qa" } }).available, {
      tokens: true,
      reasoning: false,
      cache: false,
      duration: true,
      task: false,
    });
  });

  test("by=task reports the missing link through available.task", () => {
    const { ctx } = setup({}, [{ kind: "message", at: NOW - 1000, model: "a" }]);
    const view = statsView(ctx, { by: "task" });
    assert.equal(view.available.task, false);
    assert.deepEqual(
      view.rows.map((row) => row.key),
      ["unknown"],
    );
  });

  test("a disabled state still reads the old records and names its lock", () => {
    const { ctx } = setup({ AI_STATS: "0" });
    const view = statsView(ctx);
    assert.equal(view.enabled, false);
    assert.equal(view.lockedBy, "env AI_STATS=0");
    assert.equal(view.matched, 6);
  });

  test("options hold the distinct values of the period, sorted", () => {
    const { ctx } = setup();
    const { options } = statsView(ctx);
    assert.deepEqual(options.project, ["p1", "p2"]);
    assert.deepEqual(options.agent, ["dev", "qa"]);
    assert.deepEqual(options.task, ["T-1"]);
    assert.ok(!options.model.includes("ancient"));
  });

  test("rejects an unknown group and handles an empty file", () => {
    const { ctx } = setup();
    assert.throws(() => statsView(ctx, { by: "cost" }), /invalid --by/);
    const empty = statsView(setup({}, []).ctx);
    assert.equal(empty.matched, 0);
    assert.deepEqual(empty.series, []);
    assert.equal(empty.totals.input, null);
  });

  test("advisor records stay out of the rows and show up as their own usage", () => {
    const { ctx } = setup({}, [
      { kind: "message", at: NOW - 10, model: "a", tokens: { input: 5 } },
      {
        kind: "advisor",
        at: NOW - 9,
        provider: "openai",
        model: "adv",
        tokens: { input: 100, output: 20 },
        durationMs: 800,
      },
      { kind: "advisor", at: NOW - 8, provider: "openai", model: "adv" },
    ]);
    const view = statsView(ctx);
    assert.deepEqual(
      view.rows.map((row) => row.key),
      ["a"],
    );
    assert.equal(view.totals.messages, 1);
    assert.equal(view.totals.input, 5);
    assert.equal(view.matched, 1);
    assert.equal(view.series.length, 1);
    assert.deepEqual(view.advisorUsage, {
      messages: 2,
      input: 100,
      output: 20,
      reasoning: null,
      cacheRead: null,
      cacheWrite: null,
      durationMs: 800,
      avgDurationMs: 800,
    });
    assert.equal(statsView(setup({}, []).ctx).advisorUsage.messages, 0);
  });

  test("duplicate ids in the file count once", () => {
    const { ctx } = setup({}, [
      { kind: "message", at: NOW - 10, id: "m:1", model: "a" },
      { kind: "message", at: NOW - 5, id: "m:1", model: "a" },
    ]);
    assert.equal(statsView(ctx).totals.messages, 1);
  });
});

describe("filterRecords and distinctValues", () => {
  test("filterRecords ignores unknown keys and empty values", () => {
    assert.equal(filterRecords(RECORDS, {}).length, RECORDS.length);
    assert.equal(filterRecords(RECORDS, { color: "red" }).length, RECORDS.length);
    assert.equal(filterRecords(RECORDS, { model: "a" }).length, 2);
  });

  test("distinctValues sorts, skips missing and caps at 200", () => {
    assert.deepEqual(distinctValues(RECORDS, "model"), ["a", "ancient", "b"]);
    assert.deepEqual(distinctValues(RECORDS, "nothing"), []);
    const many = Array.from({ length: 300 }, (_, i) => ({
      session: `s${String(i).padStart(3, "0")}`,
    }));
    const values = distinctValues(many, "session");
    assert.equal(values.length, 200);
    assert.equal(values[0], "s000");
  });
});

describe("exportStats", () => {
  test("json carries meta, rows, totals, series and availability", () => {
    const { ctx } = setup();
    const text = exportStats(ctx, { by: "agent", filters: { project: "p1" }, format: "json" });
    assert.ok(text.startsWith('{\n  "meta"'));
    const data = JSON.parse(text);
    assert.deepEqual(Object.keys(data), ["meta", "rows", "totals", "series", "available"]);
    assert.equal(data.meta.by, "agent");
    assert.deepEqual(data.meta.filters, { project: "p1" });
    assert.equal(data.meta.records, 7);
    assert.equal(data.meta.matched, 2);
    assert.deepEqual(
      data.rows.map((row) => row.key),
      ["dev", "qa"],
    );
    assert.equal(data.totals.input, 30);
    assert.equal(data.rows[0].reasoning, 2);
    assert.equal(data.rows[1].reasoning, null);
  });

  test("json is the default format", () => {
    const { ctx } = setup();
    assert.ok(JSON.parse(exportStats(ctx)).rows.length > 0);
  });

  test("csv has a header, one row per group and empty cells for null", () => {
    const { ctx } = setup();
    const rows = exportStats(ctx, { by: "provider", format: "csv" }).split("\r\n");
    assert.equal(
      rows[0],
      "key,messages,input,output,reasoning,cacheRead,cacheWrite,durationMs,avgDurationMs,retries,errors,switches",
    );
    assert.equal(rows.length, 4);
    assert.equal(
      rows.find((row) => row.startsWith("anthropic")),
      "anthropic,1,,,,,,,,1,1,0",
    );
    assert.equal(
      rows.find((row) => row.startsWith("openai")),
      "openai,2,30,12,2,4,0,4000,2000,0,0,0",
    );
  });

  test("csv quotes commas, quotes and line breaks", () => {
    const { ctx } = setup({}, [
      { kind: "message", at: NOW - 10, model: 'say "hi", ok' },
      { kind: "message", at: NOW - 9, model: "plain" },
    ]);
    const text = exportStats(ctx, { format: "csv" });
    assert.ok(text.includes('"say ""hi"", ok",1'));
    assert.ok(text.includes("\r\nplain,1"));
  });

  test("csv neutralises formula starters in text cells and leaves numbers alone", () => {
    const starters = ["=SUM(A1)", "+1", "-1", "@cmd", "\tx", "\rx"];
    const { ctx } = setup(
      {},
      starters.map((model, i) => ({ kind: "message", at: NOW - 10 - i, model })),
    );
    const text = exportStats(ctx, { format: "csv" });
    for (const model of ["=SUM(A1)", "+1", "-1", "@cmd"]) {
      assert.ok(text.includes(`\r\n'${model},1,`), model);
    }
    assert.ok(text.includes('\r\n"\'\tx",1') || text.includes("\r\n'\tx,1"));
    assert.ok(text.includes('\r\n"\'\rx",1'));
    assert.ok(!text.includes("\r\n=SUM"));
    const numbers = exportStats(
      setup({}, [{ kind: "message", at: NOW - 5, model: "ok", tokens: { input: 7 } }]).ctx,
      {
        format: "csv",
      },
    );
    assert.ok(numbers.endsWith("ok,1,7,,,,,,,0,0,0"));
  });

  test("an unknown format is rejected", () => {
    const { ctx } = setup();
    assert.throws(() => exportStats(ctx, { format: "xml" }), /invalid --format/);
  });

  test("the export has no field that is not stored", () => {
    const { ctx } = setup();
    const text = exportStats(ctx, { format: "json" });
    assert.doesNotMatch(text, /cost|prompt|header|content/i);
  });
});

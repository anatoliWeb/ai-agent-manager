import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { analytics } from "../../scripts/ai/lib/analytics.mjs";
import { makeRepo } from "./helpers.mjs";
import { CLAUDE, CURRENT, DAY, ECONOMY, NOW, batch, seed } from "./analytics-fixtures.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

function setup(env = {}, specs = [], extra = {}) {
  const repo = makeRepo();
  repos.push(repo);
  const ctx = repo.ctx(env);
  seed(ctx, specs, extra);
  return { repo, ctx };
}

const tokens = (total) => ({ input: total / 2, output: total / 2 });
const byKey = (view, key) => view.rows.find((row) => row.key === key);

const MODEL_A = [
  { id: "a1", result: "accepted", tokens: tokens(100), durationMs: 1000 },
  { id: "a2", result: "accepted", tokens: tokens(200), durationMs: 3000 },
  { id: "a3", result: "accepted", tokens: tokens(300), durationMs: 5000 },
  { id: "a4", result: "rejected", tokens: tokens(400), durationMs: 2000 },
  { id: "a5", result: "failed", tokens: tokens(500), durationMs: 4000 },
  { id: "a6", result: "abandoned", tokens: tokens(600), durationMs: 6000 },
  { id: "a7", tokens: tokens(700), durationMs: 7000 },
];

describe("success rate", () => {
  test("accepted over decided, with rejected, failed, abandoned and open", () => {
    const { ctx } = setup({}, MODEL_A);
    const view = analytics(ctx);
    const row = byKey(view, "gpt-6.1-terra");
    assert.equal(row.tasks, 7);
    assert.equal(row.decided, 6);
    assert.equal(row.accepted, 3);
    assert.equal(row.rejected, 1);
    assert.equal(row.failed, 1);
    assert.equal(row.abandoned, 1);
    assert.equal(row.open, 1);
    assert.equal(row.mixed, 0);
    assert.equal(row.successRate, 50);
    assert.equal(row.status, "ok");
  });

  test("a rate has one decimal", () => {
    const { ctx } = setup({}, batch("t", 7, 5));
    assert.equal(byKey(analytics(ctx), "gpt-6.1-terra").successRate, 71.4);
  });

  test("4 decided tasks give no rate, 5 give one", () => {
    const four = setup({}, batch("t", 4, 3));
    const small = byKey(analytics(four.ctx), "gpt-6.1-terra");
    assert.equal(small.decided, 4);
    assert.equal(small.successRate, null);
    assert.equal(small.status, "insufficient_data");
    const five = setup({}, batch("t", 5, 3));
    const enough = byKey(analytics(five.ctx), "gpt-6.1-terra");
    assert.equal(enough.successRate, 60);
    assert.equal(enough.status, "ok");
  });

  test("minSample is configurable", () => {
    const { ctx } = setup({}, batch("t", 4, 3));
    const view = analytics(ctx, { minSample: 3 });
    assert.equal(byKey(view, "gpt-6.1-terra").successRate, 75);
    assert.equal(view.meta.minSample, 3);
    assert.equal(analytics(ctx, { minSample: 0 }).meta.minSample, 5);
  });

  test("an answered task that nobody accepted is not a success and not decided", () => {
    const { ctx } = setup({}, [{ id: "talk", messages: 3 }]);
    const row = byKey(analytics(ctx), "gpt-6.1-terra");
    assert.equal(row.tasks, 1);
    assert.equal(row.open, 1);
    assert.equal(row.decided, 0);
    assert.equal(row.accepted, 0);
    assert.equal(row.successRate, null);
  });

  test("the latest result of a task wins and older ones stay in the file", () => {
    const { ctx } = setup({}, [{ id: "flip", result: "accepted" }], {
      extraOutcomes: [
        {
          kind: "task-result",
          at: NOW - 5 * DAY + 5000,
          id: `o:task-result:flip:${NOW - 5 * DAY + 5000}`,
          task: "flip",
          source: "cli",
          result: "rejected",
        },
      ],
    });
    const row = byKey(analytics(ctx), "gpt-6.1-terra");
    assert.equal(row.accepted, 0);
    assert.equal(row.rejected, 1);
  });

  test("auto-generated supervisor ids without an outcome are not tasks", () => {
    const { ctx } = setup({}, [
      { id: "task-1734000000000", started: false },
      { id: "real", result: "accepted" },
    ]);
    const view = analytics(ctx);
    assert.equal(view.meta.tasks, 1);
    assert.equal(view.totals.decided, 1);
    const decided = setup({}, [{ id: "task-1734000000001", result: "accepted" }]);
    assert.equal(analytics(decided.ctx).meta.tasks, 1);
  });

  test("a decided task without any statistics is counted under unknown", () => {
    const { ctx } = setup({}, [{ id: "manual", result: "accepted", messages: 0 }]);
    const row = byKey(analytics(ctx), "unknown");
    assert.equal(row.accepted, 1);
    assert.equal(row.tokens, null);
    assert.equal(row.retries, null);
    assert.equal(row.providerFailures, null);
    assert.equal(row.time.meanMs, null);
  });
});

describe("mixed tasks", () => {
  const split = [CURRENT, ECONOMY];

  test("a task without a 60 percent majority is mixed and out of the rates", () => {
    const { ctx } = setup({}, [
      ...batch("a", 5, 5),
      { id: "m1", result: "rejected", messages: 4, split, tokens: tokens(10) },
    ]);
    const view = analytics(ctx);
    const a = byKey(view, "gpt-6.1-terra");
    assert.equal(a.tasks, 5);
    assert.equal(a.successRate, 100);
    const mixed = byKey(view, "mixed");
    assert.equal(mixed.tasks, 1);
    assert.equal(mixed.mixed, 1);
    assert.equal(mixed.decided, 0);
    assert.equal(mixed.rejected, 0);
    assert.equal(mixed.successRate, null);
    assert.equal(view.totals.tasks, 6);
    assert.equal(view.totals.mixed, 1);
    assert.equal(view.totals.decided, 5);
    assert.equal(view.totals.tokens.total, 5 * 150 + 4 * 10);
  });

  test("exactly 60 percent of the messages is enough, 59 is not", () => {
    const sixty = setup({}, [
      {
        id: "p",
        result: "accepted",
        messages: 5,
        split: [CURRENT, CURRENT, CURRENT, ECONOMY, ECONOMY],
      },
    ]);
    assert.equal(byKey(analytics(sixty.ctx), "gpt-6.1-terra").tasks, 1);
    const below = setup({}, [
      {
        id: "p",
        result: "accepted",
        messages: 17,
        split: [...Array(10).fill(CURRENT), ...Array(7).fill(ECONOMY)],
      },
    ]);
    assert.equal(analytics(below.ctx).rows[0].key, "mixed");
  });

  test("by type and by day the mixed task stays in its row and is counted as mixed", () => {
    const { ctx } = setup({}, [
      { id: "m1", type: "feature", result: "accepted", messages: 2, split },
      { id: "s1", type: "feature", result: "accepted" },
    ]);
    const row = byKey(analytics(ctx, { by: "type" }), "feature");
    assert.equal(row.tasks, 2);
    assert.equal(row.mixed, 1);
    assert.equal(row.decided, 1);
    assert.equal(analytics(ctx, { by: "day" }).rows[0].mixed, 1);
  });

  test("a model filter never matches a mixed task", () => {
    const { ctx } = setup({}, [{ id: "m1", result: "accepted", messages: 2, split }]);
    assert.equal(analytics(ctx, { filters: { model: "gpt-6.1-terra" } }).meta.tasks, 0);
  });
});

describe("tokens, time and counters", () => {
  test("sums, means, medians and per accepted values come only from reported data", () => {
    const { ctx } = setup({}, MODEL_A);
    const row = byKey(analytics(ctx), "gpt-6.1-terra");
    assert.deepEqual(row.tokens, {
      input: 1400,
      output: 1400,
      reasoning: null,
      cacheRead: null,
      cacheWrite: null,
      total: 2800,
    });
    assert.equal(row.tokensPerTask, 400);
    assert.equal(row.tokensPerAccepted, 700);
    assert.deepEqual(row.time, { meanMs: 4000, medianMs: 4000, perAcceptedMs: 7000 });
  });

  test("the median of an even count averages the two middle values", () => {
    const { ctx } = setup({}, [
      { id: "t1", durationMs: 1000 },
      { id: "t2", durationMs: 3000 },
    ]);
    assert.equal(analytics(ctx).rows[0].time.medianMs, 2000);
  });

  test("a task time is the sum of its message durations", () => {
    const { ctx } = setup({}, [{ id: "t1", messages: 3, durationMs: 700, result: "accepted" }]);
    const row = analytics(ctx).rows[0];
    assert.equal(row.time.meanMs, 2100);
    assert.equal(row.tokens.total, 450);
  });

  test("missing tokens and durations stay null instead of zero", () => {
    const { ctx } = setup({}, [
      { id: "t1", tokens: null, durationMs: null, result: "accepted" },
      { id: "t2", tokens: null, durationMs: null, result: "accepted" },
    ]);
    const view = analytics(ctx);
    const row = view.rows[0];
    assert.equal(row.tokens, null);
    assert.equal(row.tokensPerTask, null);
    assert.equal(row.tokensPerAccepted, null);
    assert.deepEqual(row.time, { meanMs: null, medianMs: null, perAcceptedMs: null });
    assert.equal(row.tests, null);
    assert.equal(row.reviews, null);
    assert.equal(view.available.tokens, false);
    assert.equal(view.available.time, false);
    assert.equal(view.available.tests, false);
    assert.equal(view.available.reviews, false);
    assert.equal(view.available.type, false);
  });

  test("per accepted values ignore tasks without data and need an accepted task", () => {
    const { ctx } = setup({}, [
      { id: "t1", result: "accepted", tokens: tokens(100) },
      { id: "t2", result: "accepted", tokens: null },
      { id: "t3", result: "rejected", tokens: tokens(300) },
    ]);
    const row = analytics(ctx).rows[0];
    assert.equal(row.tokensPerAccepted, 400);
    const none = setup({}, [{ id: "t1", result: "rejected", tokens: tokens(100) }]);
    assert.equal(analytics(none.ctx).rows[0].tokensPerAccepted, null);
  });

  test("retries, provider errors and fallbacks are counted per row", () => {
    const { ctx } = setup({}, [
      { id: "t1", result: "accepted", retries: 3, errors: 1, switches: 1 },
      { id: "t2", result: "accepted", retries: 1, errors: 0 },
      { id: "t3", result: "rejected" },
    ]);
    const row = analytics(ctx).rows[0];
    assert.equal(row.retries, 4);
    assert.equal(row.retriesPerTask, 1.33);
    assert.equal(row.providerFailures, 1);
    assert.equal(row.switches, 1);
  });

  test("tests and reviews are summed, and absent until recorded", () => {
    const { ctx } = setup({}, [
      {
        id: "t1",
        result: "accepted",
        tests: [false, true],
        reviews: [{ verdict: "changes_requested", fixes: 2 }, { verdict: "approved" }],
      },
      { id: "t2", result: "accepted", tests: [true] },
      { id: "t3", result: "rejected" },
    ]);
    const view = analytics(ctx);
    assert.deepEqual(view.rows[0].tests, { passed: 2, failed: 1 });
    assert.deepEqual(view.rows[0].reviews, { approved: 1, changesRequested: 1, fixes: 2 });
    assert.equal(view.available.tests, true);
    assert.equal(view.available.reviews, true);
  });
});

describe("groups, filters, period and series", () => {
  const SPECS = [
    { id: "g1", type: "feature", result: "accepted", ...CURRENT },
    { id: "g2", type: "feature", result: "rejected", ...ECONOMY },
    { id: "g3", type: "bugfix", result: "accepted", ...CLAUDE, agent: "developer" },
    { id: "g4", result: "accepted", ...CURRENT },
  ];

  test("groups by model, agent, provider, type and day", () => {
    const { ctx } = setup({}, SPECS);
    const keys = (by) => analytics(ctx, { by }).rows.map((row) => row.key);
    assert.deepEqual(keys("model"), ["gpt-6.1-terra", "claude-sonnet-5-5", "gpt-5.6-luna"]);
    assert.deepEqual(keys("agent"), ["backend", "developer"]);
    assert.deepEqual(keys("provider"), ["openai", "anthropic"]);
    assert.deepEqual(keys("type"), ["feature", "bugfix", "unknown"]);
    assert.equal(keys("day").length, 1);
    assert.throws(() => analytics(ctx, { by: "color" }), /invalid --by/);
  });

  test("the same model name under two providers gets provider/model keys", () => {
    const { ctx } = setup({}, [
      { id: "p1", result: "accepted", ...CURRENT, model: "shared-model" },
      { id: "p2", result: "accepted", ...CURRENT, model: "shared-model" },
      { id: "p3", result: "rejected", ...CLAUDE, model: "shared-model" },
      { id: "p4", result: "accepted", ...ECONOMY },
    ]);
    const view = analytics(ctx, { by: "model" });
    assert.deepEqual(
      view.rows.map((row) => [row.key, row.tasks]),
      [
        ["openai/shared-model", 2],
        ["anthropic/shared-model", 1],
        ["gpt-5.6-luna", 1],
      ],
    );
    assert.equal(view.totals.tasks, 4);
    const filtered = analytics(ctx, { by: "model", filters: { provider: "anthropic" } });
    assert.deepEqual(
      filtered.rows.map((row) => row.key),
      ["shared-model"],
    );
    assert.equal(analytics(ctx, { filters: { model: "shared-model" } }).meta.tasks, 3);
  });

  test("a model name used by one provider only keeps the plain key", () => {
    const { ctx } = setup({}, SPECS);
    assert.ok(analytics(ctx).rows.every((row) => !row.key.includes("/")));
  });

  test("filters narrow the tasks by agent, model, provider and type", () => {
    const { ctx } = setup({}, SPECS);
    assert.equal(analytics(ctx, { filters: { type: "feature" } }).meta.tasks, 2);
    assert.equal(analytics(ctx, { filters: { agent: "developer" } }).meta.tasks, 1);
    assert.equal(analytics(ctx, { filters: { provider: "openai" } }).meta.tasks, 3);
    assert.equal(analytics(ctx, { filters: { model: "gpt-5.6-luna" } }).meta.tasks, 1);
    const both = analytics(ctx, { filters: { provider: "openai", type: "feature" } });
    assert.equal(both.meta.tasks, 2);
    assert.deepEqual(both.meta.filters, { provider: "openai", type: "feature" });
  });

  test("the period uses any record of the task and the retention window by default", () => {
    const { ctx } = setup({}, [{ id: "recent", result: "accepted" }]);
    const old = {
      kind: "message",
      at: NOW - 60 * DAY,
      id: "m:old",
      task: "old",
      agent: "backend",
      provider: "openai",
      model: "gpt-6.1-terra",
    };
    seed(ctx, [{ id: "recent", result: "accepted" }], { extraStats: [old] });
    assert.equal(analytics(ctx).meta.tasks, 1);
    assert.equal(analytics(ctx, { since: NOW - 90 * DAY }).meta.tasks, 2);
    assert.equal(analytics(ctx, { since: NOW - 90 * DAY, until: NOW - 50 * DAY }).meta.tasks, 1);
  });

  test("the series has one entry per UTC day, ascending", () => {
    const { ctx } = setup({}, [{ id: "d1", result: "accepted", retries: 1, errors: 1 }]);
    seed(
      ctx,
      [
        { id: "d1", result: "accepted", retries: 1, errors: 1 },
        { id: "d2", result: "rejected" },
      ],
      {
        extraStats: [
          {
            kind: "message",
            at: NOW - DAY,
            id: "m:d3",
            task: "d3",
            agent: "backend",
            provider: "openai",
            model: "gpt-6.1-terra",
            tokens: { input: 7 },
          },
        ],
      },
    );
    const { series } = analytics(ctx);
    assert.deepEqual(
      series.map((entry) => entry.day),
      [...series.map((entry) => entry.day)].sort(),
    );
    const first = series[0];
    assert.equal(first.started, 2);
    assert.equal(first.accepted, 1);
    assert.equal(first.rejected, 1);
    assert.equal(first.messages, 2);
    assert.equal(first.retries, 1);
    assert.equal(first.providerFailures, 1);
    const last = series.at(-1);
    assert.equal(last.messages, 1);
    assert.equal(last.tokens, 7);
  });

  test("duplicate statistic ids count once", () => {
    const { ctx } = setup({}, [{ id: "t1", result: "accepted" }]);
    seed(ctx, [{ id: "t1", result: "accepted" }], {
      extraStats: [
        {
          kind: "message",
          at: NOW - 5 * DAY,
          id: "m:t1-0",
          tokens: { input: 100, output: 50 },
          task: "t1",
          agent: "backend",
          provider: "openai",
          model: "gpt-6.1-terra",
        },
      ],
    });
    assert.equal(analytics(ctx).rows[0].tokens.total, 150);
  });
});

describe("advisor records, disabled states and the object", () => {
  const advisor = (at, id) => ({
    kind: "advisor",
    at,
    id,
    provider: "openai",
    model: "gpt-5.4-mini",
    task: "t1",
    tokens: { input: 40, output: 10 },
    durationMs: 500,
  });

  test("advisor usage is kept out of the tasks and shown on its own", () => {
    const { ctx } = setup({}, [{ id: "t1", result: "accepted" }], {
      extraStats: [advisor(NOW - DAY, "a:1"), advisor(NOW - DAY + 1, "a:2")],
    });
    const view = analytics(ctx);
    assert.equal(view.rows[0].tokens.total, 150);
    assert.equal(view.rows[0].tasks, 1);
    assert.equal(view.advisorUsage.messages, 2);
    assert.equal(view.advisorUsage.input, 80);
    assert.equal(view.meta.records, 1);
  });

  test("the object has the documented shape", () => {
    const { ctx } = setup({}, MODEL_A);
    const view = analytics(ctx);
    assert.deepEqual(
      Object.keys(view).sort(),
      [
        "advisorUsage",
        "available",
        "enabled",
        "lockedBy",
        "meta",
        "rows",
        "series",
        "statsEnabled",
        "statsLockedBy",
        "totals",
      ].sort(),
    );
    assert.deepEqual(Object.keys(view.meta).sort(), [
      "by",
      "filters",
      "minSample",
      "outcomes",
      "records",
      "since",
      "tasks",
      "until",
    ]);
    assert.deepEqual(Object.keys(view.rows[0]), [
      "key",
      "tasks",
      "decided",
      "accepted",
      "rejected",
      "failed",
      "abandoned",
      "open",
      "mixed",
      "successRate",
      "status",
      "tokens",
      "tokensPerTask",
      "tokensPerAccepted",
      "time",
      "retries",
      "retriesPerTask",
      "providerFailures",
      "switches",
      "tests",
      "reviews",
    ]);
    assert.equal(view.enabled, true);
    assert.equal(view.statsEnabled, true);
    assert.equal(view.meta.records, 7);
    assert.equal(view.meta.outcomes, 13);
    assert.equal(view.totals.key, "total");
  });

  test("AI_ANALYTICS=0 analyses nothing and says who locks it", () => {
    const { ctx } = setup({ AI_ANALYTICS: "0" }, MODEL_A);
    const view = analytics(ctx);
    assert.equal(view.enabled, false);
    assert.equal(view.lockedBy, "env AI_ANALYTICS=0");
    assert.deepEqual(view.rows, []);
    assert.deepEqual(view.series, []);
    assert.equal(view.meta.tasks, 0);
    assert.equal(view.totals.tasks, 0);
  });

  test("with statistics off the old records are still analysed and the flag says so", () => {
    const { ctx } = setup({ AI_STATS: "0" }, MODEL_A);
    const view = analytics(ctx);
    assert.equal(view.enabled, true);
    assert.equal(view.statsEnabled, false);
    assert.equal(view.statsLockedBy, "env AI_STATS=0");
    assert.equal(view.meta.tasks, 7);
  });

  test("analytics works without any file", () => {
    const { ctx } = setup({}, []);
    const view = analytics(ctx);
    assert.equal(view.meta.tasks, 0);
    assert.deepEqual(view.rows, []);
    assert.equal(view.totals.successRate, null);
  });
});

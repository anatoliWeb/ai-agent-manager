import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { simulate } from "../../scripts/ai/lib/advisor/simulate.mjs";
import { makeRepo } from "./helpers.mjs";
import { CLAUDE, CURRENT, ECONOMY, batch, pinAssignments, seed } from "./analytics-fixtures.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

const cur = (count, accepted, extra = {}) =>
  batch("cur", count, accepted, {
    ...CURRENT,
    tokens: { input: 1000 },
    durationMs: 2000,
    ...extra,
  });
const eco = (count, accepted, extra = {}) =>
  batch("eco", count, accepted, {
    ...ECONOMY,
    tokens: { input: 700 },
    durationMs: 1900,
    ...extra,
  });

function setup(specs, env = {}) {
  const repo = makeRepo();
  repos.push(repo);
  pinAssignments(repo);
  const ctx = repo.ctx(env);
  seed(ctx, specs);
  return ctx;
}

const ask = (ctx, extra = {}) =>
  simulate(ctx, {
    agent: "backend",
    current: "gpt-standard",
    alternative: "gpt-economy",
    ...extra,
  });

describe("simulate", () => {
  test("forecasts the saving for N tasks from the historical means", () => {
    const ctx = setup([...cur(10, 8), ...eco(10, 8)]);
    const result = ask(ctx, { tasks: 50 });
    assert.equal(result.status, "ok");
    assert.equal(result.reason, null);
    assert.deepEqual(result.comparable, ["unknown"]);
    assert.deepEqual(result.actual.current, {
      alias: "gpt-standard",
      model: "openai/gpt-6.1-terra",
      decided: 10,
      accepted: 8,
      successRate: 80,
      tokensPerTask: 1000,
      tokensPerAccepted: 1250,
      timeMsPerTask: 2000,
      timeMsPerAccepted: 2500,
      retriesPerTask: 0,
    });
    assert.equal(result.actual.alternative.tokensPerTask, 700);
    assert.deepEqual(result.forecast, {
      tasks: 50,
      tokens: { current: 50000, alternative: 35000, difference: 15000, savedPercent: 30 },
      timeMs: { current: 100000, alternative: 95000, difference: 5000, savedPercent: 5 },
      successRate: { current: 80, alternative: 80, delta: 0 },
      retryRisk: "similar",
    });
  });

  test("the number of tasks defaults to the decided tasks of the current model", () => {
    const ctx = setup([...cur(10, 8), ...eco(10, 8)]);
    assert.equal(ask(ctx).forecast.tasks, 10);
    assert.equal(ask(ctx).forecast.tokens.current, 10000);
  });

  test("a weaker alternative shows a lower success rate next to the saving", () => {
    const ctx = setup([...cur(10, 8), ...eco(10, 5)]);
    const { forecast } = ask(ctx, { tasks: 100 });
    assert.equal(forecast.successRate.delta, -30);
    assert.equal(forecast.tokens.savedPercent, 30);
  });

  test("a more expensive alternative has a negative saving", () => {
    const ctx = setup([...cur(10, 8), ...eco(10, 8, { tokens: { input: 1500 } })]);
    const { forecast } = ask(ctx, { tasks: 10 });
    assert.equal(forecast.tokens.difference, -5000);
    assert.equal(forecast.tokens.savedPercent, -50);
  });

  test("refuses below the sample size on either side and prints no saving", () => {
    const small = setup([...cur(10, 8), ...eco(4, 4)]);
    const result = ask(small);
    assert.equal(result.status, "insufficient_data");
    assert.equal(result.reason, "insufficient-sample");
    assert.equal(result.forecast, null);
    assert.equal(result.actual.alternative.decided, 4);
    assert.equal(result.actual.alternative.successRate, null);
    assert.equal(result.actual.alternative.tokensPerTask, null);
    assert.equal(result.actual.current.successRate, null);
    const enough = setup([...cur(10, 8), ...eco(5, 4)]);
    assert.equal(ask(enough).status, "ok");
    const current = setup([...cur(4, 4), ...eco(10, 8)]);
    assert.equal(ask(current).status, "insufficient_data");
    assert.equal(ask(setup([...cur(3, 3), ...eco(3, 3)]), { minSample: 3 }).status, "ok");
  });

  test("open and mixed tasks are not part of the history", () => {
    const split = [CURRENT, ECONOMY];
    const ctx = setup([
      ...cur(5, 5),
      ...eco(5, 5),
      { id: "open", ...ECONOMY },
      { id: "mixed", result: "rejected", messages: 2, split },
    ]);
    const result = ask(ctx);
    assert.equal(result.actual.alternative.decided, 5);
    assert.equal(result.actual.alternative.successRate, 100);
  });

  test("only tasks of the same role and the same type are compared", () => {
    const none = setup([...cur(10, 8, { type: "feature" }), ...eco(10, 8, { type: "bugfix" })]);
    const refused = ask(none);
    assert.equal(refused.status, "insufficient_data");
    assert.equal(refused.reason, "no-comparable-tasks");
    assert.equal(refused.forecast, null);
    assert.equal(refused.actual.current.decided, 10);
    assert.equal(refused.actual.current.successRate, null);
    const role = setup([...cur(10, 8), ...eco(10, 8, { agent: "qa" })]);
    assert.equal(ask(role).reason, "no-comparable-tasks");
    const shared = setup([
      ...cur(10, 8, { type: "feature" }),
      ...batch("curb", 10, 1, { ...CURRENT, type: "bugfix", tokens: { input: 9000 } }),
      ...eco(10, 8, { type: "feature" }),
    ]);
    const result = ask(shared);
    assert.deepEqual(result.comparable, ["feature"]);
    assert.equal(result.actual.current.decided, 10);
    assert.equal(result.actual.current.tokensPerTask, 1000);
  });

  test("retry risk compares the retries per task of both models", () => {
    const lower = setup([...cur(10, 8, { retries: 2 }), ...eco(10, 8, { retries: 1 })]);
    assert.equal(ask(lower).forecast.retryRisk, "lower");
    const higher = setup([...cur(10, 8, { retries: 1 }), ...eco(10, 8, { retries: 2 })]);
    assert.equal(ask(higher).forecast.retryRisk, "higher");
    const similar = setup([...cur(10, 8, { retries: 10 }), ...eco(10, 8, { retries: 10 })]);
    assert.equal(ask(similar).forecast.retryRisk, "similar");
    const none = setup([...cur(10, 8), ...eco(10, 8)]);
    assert.equal(ask(none).forecast.retryRisk, "similar");
  });

  test("missing token and time data stay null in the forecast", () => {
    const ctx = setup([
      ...cur(10, 8, { tokens: null, durationMs: null }),
      ...eco(10, 8, { tokens: null, durationMs: null }),
    ]);
    const result = ask(ctx, { tasks: 20 });
    assert.equal(result.status, "ok");
    assert.deepEqual(result.forecast.tokens, {
      current: null,
      alternative: null,
      difference: null,
      savedPercent: null,
    });
    assert.equal(result.forecast.timeMs.difference, null);
    assert.equal(result.forecast.successRate.delta, 0);
  });

  test("compares models of different providers", () => {
    const ctx = setup([
      ...cur(10, 8),
      ...batch("cla", 10, 9, { ...CLAUDE, tokens: { input: 500 }, durationMs: 1000 }),
    ]);
    const result = simulate(ctx, {
      agent: "backend",
      current: "gpt-standard",
      alternative: "claude-standard",
      tasks: 10,
    });
    assert.equal(result.actual.alternative.model, "anthropic/claude-sonnet-5-5");
    assert.equal(result.forecast.successRate.delta, 10);
    assert.equal(result.forecast.tokens.savedPercent, 50);
  });

  test("refuses unknown roles and aliases, equal models and bad counts", () => {
    const ctx = setup([...cur(10, 8), ...eco(10, 8)]);
    assert.equal(ask(ctx, { agent: "nobody" }).reason, "unknown-agent");
    assert.equal(ask(ctx, { agent: "analyst" }).reason, "unknown-agent");
    assert.equal(ask(ctx, { alternative: "gpt-nothing" }).reason, "unknown-alias");
    assert.equal(ask(ctx, { alternative: "gpt-standard" }).reason, "same-model");
    assert.equal(ask(ctx, { tasks: 0 }).reason, "invalid-tasks");
    assert.equal(ask(ctx, { tasks: 2.5 }).reason, "invalid-tasks");
    assert.equal(ask(ctx, { tasks: 0 }).forecast, null);
  });

  test("analytics off refuses the simulation", () => {
    const ctx = setup([...cur(10, 8), ...eco(10, 8)], { AI_ANALYTICS: "0" });
    const result = ask(ctx);
    assert.equal(result.status, "insufficient_data");
    assert.equal(result.reason, "disabled");
    assert.equal(result.forecast, null);
  });

  test("contains no money and no cost field", () => {
    const ctx = setup([...cur(10, 8), ...eco(10, 8)]);
    assert.doesNotMatch(JSON.stringify(ask(ctx)), /cost|price|money|usd|subscription/i);
  });
});

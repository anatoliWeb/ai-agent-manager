import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { confidenceOf, recommend } from "../../scripts/ai/lib/advisor/recommend.mjs";
import { emptyState } from "../../scripts/ai/lib/health.mjs";
import { makeRepo } from "./helpers.mjs";
import {
  CLAUDE,
  CURRENT,
  DEPS,
  ECONOMY,
  NOW,
  batch,
  pinAssignments,
  seed,
} from "./analytics-fixtures.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

const tokens = (total) => ({ input: total });

const cur = (count, accepted, extra = {}) =>
  batch("cur", count, accepted, { ...CURRENT, tokens: tokens(1000), durationMs: 2000, ...extra });
const eco = (count, accepted, extra = {}) =>
  batch("eco", count, accepted, { ...ECONOMY, tokens: tokens(700), durationMs: 1900, ...extra });
const claude = (count, accepted, extra = {}) =>
  batch("cla", count, accepted, { ...CLAUDE, tokens: tokens(600), durationMs: 1900, ...extra });

function setup({ env = {}, specs = [], local, providers, state } = {}) {
  const repo = makeRepo();
  repos.push(repo);
  pinAssignments(repo);
  const ctx = repo.ctx(env);
  seed(ctx, specs);
  if (local) {
    writeFileSync(join(repo.root, ".opencode", "local.json"), JSON.stringify(local));
  }
  if (providers) {
    const file = join(repo.root, ".opencode", "config", "providers.json");
    const data = JSON.parse(readFileSync(file, "utf8"));
    providers(data);
    writeFileSync(file, JSON.stringify(data));
  }
  if (state) {
    mkdirSync(dirname(ctx.paths.state), { recursive: true });
    writeFileSync(ctx.paths.state, JSON.stringify(state(emptyState())));
  }
  return { repo, ctx };
}

const run = (ctx, options = {}) => recommend(ctx, { deps: DEPS, ...options });
const reasons = (result) =>
  Object.fromEntries(result.skipped.map((s) => [`${s.agent}:${s.alias}`, s.reason]));

describe("recommend", () => {
  test("recommends a model with the same success rate and 30 percent fewer tokens", () => {
    const { ctx } = setup({ specs: [...cur(10, 8), ...eco(10, 8)] });
    const result = run(ctx);
    assert.equal(result.status, "ok");
    assert.equal(result.reason, null);
    assert.equal(result.recommendations.length, 1);
    const [item] = result.recommendations;
    assert.equal(item.id, "rec:backend:gpt-standard:gpt-economy");
    assert.equal(item.agent, "backend");
    assert.deepEqual(item.current, { alias: "gpt-standard", model: "openai/gpt-6.1-terra" });
    assert.deepEqual(item.proposed, { alias: "gpt-economy", model: "openai/gpt-5.6-luna" });
    assert.equal(item.confidence, "medium");
    assert.deepEqual(item.expected, {
      successDelta: 0,
      tokensSavedPercent: 30,
      timeSavedPercent: 5,
      retriesDelta: 0,
    });
    assert.deepEqual(item.sample, {
      current: 10,
      candidate: 10,
      from: NOW - 30 * 86_400_000,
      to: NOW,
      comparable: ["unknown"],
    });
    assert.deepEqual(item.unavailable, []);
    assert.match(item.reason, /30% fewer tokens/);
    assert.equal(reasons(result)["backend:gpt-strong"], "no-comparable-tasks");
  });

  test("a cheaper but weaker model is never recommended", () => {
    const { ctx } = setup({ specs: [...cur(10, 8), ...eco(10, 6, { tokens: tokens(300) })] });
    const result = run(ctx);
    assert.equal(result.recommendations.length, 0);
    assert.equal(result.status, "ok");
    assert.equal(reasons(result)["backend:gpt-economy"], "lower-success");
  });

  test("fewer tokens alone are not enough when the rate is lower by one task", () => {
    const { ctx } = setup({ specs: [...cur(10, 8), ...eco(10, 7, { tokens: tokens(100) })] });
    assert.equal(run(ctx).recommendations.length, 0);
  });

  test("a saving below 10 percent is not recommended, exactly 10 is", () => {
    const nine = setup({
      specs: [...cur(10, 8), ...eco(10, 8, { tokens: tokens(910), durationMs: 2000 })],
    });
    const refused = run(nine.ctx);
    assert.equal(refused.recommendations.length, 0);
    assert.equal(reasons(refused)["backend:gpt-economy"], "not-enough-saving");
    const ten = setup({
      specs: [...cur(10, 8), ...eco(10, 8, { tokens: tokens(900), durationMs: 2000 })],
    });
    const accepted = run(ten.ctx);
    assert.equal(accepted.recommendations.length, 1);
    assert.equal(accepted.recommendations[0].expected.tokensSavedPercent, 10);
    assert.equal(accepted.recommendations[0].expected.timeSavedPercent, 0);
  });

  test("time alone can justify a change", () => {
    const { ctx } = setup({
      specs: [...cur(10, 8), ...eco(10, 8, { tokens: tokens(1000), durationMs: 1500 })],
    });
    const [item] = run(ctx).recommendations;
    assert.equal(item.expected.tokensSavedPercent, 0);
    assert.equal(item.expected.timeSavedPercent, 25);
    assert.match(item.reason, /25% less time/);
  });

  test("a better but more expensive model is not recommended for savings", () => {
    const { ctx } = setup({
      specs: [...cur(10, 6), ...eco(10, 9, { tokens: tokens(2000), durationMs: 4000 })],
    });
    const result = run(ctx);
    assert.equal(result.recommendations.length, 0);
    assert.equal(reasons(result)["backend:gpt-economy"], "not-enough-saving");
  });

  test("a higher success rate with a saving shows a positive delta", () => {
    const { ctx } = setup({ specs: [...cur(10, 7), ...eco(10, 9)] });
    const [item] = run(ctx).recommendations;
    assert.equal(item.expected.successDelta, 20);
  });

  test("more retries per task block the change, equal retries do not", () => {
    const more = setup({ specs: [...cur(10, 8), ...eco(10, 8, { retries: 1 })] });
    const blocked = run(more.ctx);
    assert.equal(blocked.recommendations.length, 0);
    assert.equal(reasons(blocked)["backend:gpt-economy"], "more-retries");
    const same = setup({
      specs: [...cur(10, 8, { retries: 1 }), ...eco(10, 8, { retries: 1 })],
    });
    const [item] = run(same.ctx).recommendations;
    assert.equal(item.expected.retriesDelta, 0);
    const fewer = setup({ specs: [...cur(10, 8, { retries: 2 }), ...eco(10, 8, { retries: 1 })] });
    assert.equal(run(fewer.ctx).recommendations[0].expected.retriesDelta, -1);
  });

  test("more fixes after review block the change", () => {
    const review = (fixes) => [{ verdict: "changes_requested", fixes }];
    const worse = setup({
      specs: [...cur(10, 8, { reviews: review(1) }), ...eco(10, 8, { reviews: review(3) })],
    });
    const blocked = run(worse.ctx);
    assert.equal(blocked.recommendations.length, 0);
    assert.equal(reasons(blocked)["backend:gpt-economy"], "more-fixes");
    const unknown = setup({ specs: [...cur(10, 8, { reviews: review(1) }), ...eco(10, 8)] });
    assert.equal(run(unknown.ctx).recommendations.length, 1);
  });

  test("open and mixed tasks are not compared", () => {
    const split = [CURRENT, ECONOMY];
    const noise = [
      { id: "open-1", ...ECONOMY, tokens: tokens(1) },
      { id: "mix-1", result: "accepted", messages: 2, split, tokens: tokens(1) },
    ];
    const { ctx } = setup({ specs: [...cur(10, 8), ...eco(5, 3), ...noise] });
    const result = run(ctx);
    assert.equal(reasons(result)["backend:gpt-economy"], "lower-success");
  });

  test("only tasks of the same role are compared", () => {
    const { ctx } = setup({
      specs: [...cur(10, 8), ...eco(10, 8, { agent: "qa" })],
    });
    const result = run(ctx);
    assert.equal(result.recommendations.filter((r) => r.agent === "backend").length, 0);
    assert.equal(reasons(result)["backend:gpt-economy"], "no-comparable-tasks");
  });

  test("the sample thresholds are 5 decided tasks on each side", () => {
    const four = setup({ specs: [...cur(10, 8), ...eco(4, 4)] });
    const small = run(four.ctx);
    assert.equal(small.status, "insufficient_data");
    assert.equal(small.reason, "insufficient-sample");
    assert.equal(small.recommendations.length, 0);
    assert.equal(reasons(small)["backend:gpt-economy"], "insufficient-sample");
    const five = setup({ specs: [...cur(10, 8), ...eco(5, 4, { tokens: tokens(300) })] });
    assert.equal(run(five.ctx).status, "ok");
    const smallCurrent = setup({ specs: [...cur(4, 4), ...eco(10, 8)] });
    assert.equal(run(smallCurrent.ctx).status, "insufficient_data");
    const custom = setup({ specs: [...cur(3, 3), ...eco(3, 3)] });
    assert.equal(run(custom.ctx, { minSample: 3 }).recommendations.length, 1);
  });

  test("an empty history is insufficient data and not an error", () => {
    const { ctx } = setup();
    const result = run(ctx);
    assert.equal(result.status, "insufficient_data");
    assert.deepEqual(result.recommendations, []);
  });

  test("tasks of another type are not comparable, and only shared types are used", () => {
    const different = setup({
      specs: [...cur(10, 8, { type: "feature" }), ...eco(10, 8, { type: "bugfix" })],
    });
    assert.equal(reasons(run(different.ctx))["backend:gpt-economy"], "no-comparable-tasks");
    const shared = setup({
      specs: [
        ...cur(10, 8, { type: "feature" }),
        ...batch("curb", 10, 2, { ...CURRENT, type: "bugfix", tokens: tokens(5000) }),
        ...eco(10, 8, { type: "feature" }),
      ],
    });
    const [item] = run(shared.ctx).recommendations;
    assert.deepEqual(item.sample.comparable, ["feature"]);
    assert.equal(item.sample.current, 10);
    assert.equal(item.expected.tokensSavedPercent, 30);
  });

  test("a model that the profile does not allow is neither recommended nor listed", () => {
    const { ctx } = setup({
      local: { profile: "gpt-only" },
      specs: [...cur(10, 8), ...claude(10, 10, { tokens: tokens(100) })],
    });
    const result = run(ctx);
    assert.equal(result.recommendations.length, 0);
    assert.ok(!result.skipped.some((s) => s.alias.startsWith("claude")));
  });

  test("a disabled provider is not recommended", () => {
    const { ctx } = setup({
      env: { AI_ANTHROPIC_ENABLED: "0" },
      specs: [...cur(10, 8), ...claude(10, 10, { tokens: tokens(100) })],
    });
    const result = run(ctx);
    assert.equal(result.recommendations.length, 0);
    assert.equal(reasons(result)["backend:claude-standard"], "provider-disabled");
  });

  test("a blocked provider is not recommended", () => {
    const { ctx } = setup({
      providers: (data) => data.blocked.push("anthropic"),
      specs: [...cur(10, 8), ...claude(10, 10, { tokens: tokens(100) })],
    });
    assert.equal(reasons(run(ctx))["backend:claude-standard"], "provider-blocked");
  });

  test("an open provider and an unavailable model are not recommended", () => {
    const open = setup({
      specs: [...cur(10, 8), ...claude(10, 10, { tokens: tokens(100) })],
      state: (state) => {
        state.providers.claude = {
          state: "open",
          failures: 3,
          lastClass: "quota",
          lastMessage: null,
          openedAt: NOW,
          until: NOW + 3_600_000,
          lastSuccessAt: null,
        };
        return state;
      },
    });
    assert.equal(reasons(run(open.ctx))["backend:claude-standard"], "provider-unavailable");
    const marked = setup({
      specs: [...cur(10, 8), ...eco(10, 8)],
      state: (state) => {
        state.models["openai/gpt-5.6-luna"] = { until: NOW + 3_600_000 };
        return state;
      },
    });
    const result = run(marked.ctx);
    assert.equal(result.recommendations.length, 0);
    assert.equal(reasons(result)["backend:gpt-economy"], "model-unavailable");
  });

  test("a model that OpenCode does not list is skipped", () => {
    const { ctx } = setup({ specs: [...cur(10, 8), ...eco(10, 8)] });
    const deps = {
      ...DEPS,
      listModels: () => new Set(["openai/gpt-6.1-terra"]),
    };
    const result = recommend(ctx, { deps });
    assert.equal(result.recommendations.length, 0);
    assert.equal(reasons(result)["backend:gpt-economy"], "not-listed");
  });

  test("an unavailable model list marks every candidate unverified and recommends none", () => {
    const { ctx } = setup({ specs: [...cur(10, 8), ...eco(10, 8)] });
    for (const deps of [
      { ...DEPS, listModels: () => null },
      {
        ...DEPS,
        listModels: () => {
          throw new Error("opencode is missing");
        },
      },
      { ...DEPS, resolveLauncher: () => ({ ok: false, reason: "no opencode" }) },
    ]) {
      const result = recommend(ctx, { deps });
      assert.equal(result.recommendations.length, 0);
      assert.equal(reasons(result)["backend:gpt-economy"], "unverified");
      assert.equal(result.status, "insufficient_data");
    }
  });

  test("the unavailable list of a recommendation names the skipped candidates of the role", () => {
    const { ctx } = setup({
      env: { AI_ANTHROPIC_ENABLED: "0" },
      specs: [...cur(10, 8), ...eco(10, 8)],
    });
    const [item] = run(ctx).recommendations;
    assert.deepEqual(
      item.unavailable.map((entry) => entry.reason),
      ["provider-disabled", "provider-disabled", "provider-disabled"],
    );
    assert.deepEqual(item.unavailable.map((entry) => entry.alias).sort(), [
      "claude-economy",
      "claude-standard",
      "claude-strong",
    ]);
  });

  test("the best candidate of a role wins and the other one is reported", () => {
    const { ctx } = setup({
      specs: [...cur(10, 8), ...eco(10, 8), ...claude(10, 8, { tokens: tokens(500) })],
    });
    const result = run(ctx);
    assert.equal(result.recommendations.length, 1);
    assert.equal(result.recommendations[0].proposed.alias, "claude-standard");
    assert.equal(reasons(result)["backend:gpt-economy"], "better-candidate-exists");
  });

  test("a manual assignment is the current model", () => {
    const { ctx } = setup({
      local: { roleOverrides: { backend: "gpt-economy" } },
      specs: [
        ...batch("e", 10, 8, { ...ECONOMY, tokens: tokens(1000) }),
        ...batch("c", 10, 8, { ...CURRENT, tokens: tokens(700) }),
      ],
    });
    const [item] = run(ctx).recommendations;
    assert.equal(item.current.alias, "gpt-economy");
    assert.equal(item.proposed.alias, "gpt-standard");
  });

  test("analytics off gives no recommendation", () => {
    const { ctx } = setup({ env: { AI_ANALYTICS: "0" }, specs: [...cur(10, 8), ...eco(10, 8)] });
    const result = run(ctx);
    assert.equal(result.status, "insufficient_data");
    assert.equal(result.reason, "disabled");
    assert.deepEqual(result.recommendations, []);
  });

  test("the result does not depend on how often it is called", () => {
    const { ctx } = setup({ specs: [...cur(10, 8), ...eco(10, 8)] });
    assert.deepEqual(run(ctx), run(ctx));
  });
});

describe("confidence", () => {
  const side = (decided, accepted) => ({ decided, accepted });

  test("low below 10 decided tasks, medium from 10, high from 30 on both sides", () => {
    assert.equal(confidenceOf(side(5, 5), side(5, 5)), "low");
    assert.equal(confidenceOf(side(9, 9), side(40, 40)), "low");
    assert.equal(confidenceOf(side(10, 9), side(10, 10)), "medium");
    assert.equal(confidenceOf(side(29, 29), side(29, 29)), "medium");
    assert.equal(confidenceOf(side(40, 36), side(29, 29)), "medium");
    assert.equal(confidenceOf(side(30, 30), side(30, 30)), "high");
  });

  test("a candidate whose Wilson lower bound is below the current one loses a level", () => {
    assert.equal(confidenceOf(side(30, 27), side(10, 10)), "low");
    assert.equal(confidenceOf(side(30, 29), side(30, 28)), "medium");
  });

  test("recommend reports low, medium and high from the real counts", () => {
    const levels = [];
    for (const count of [6, 15, 30]) {
      const { ctx } = setup({ specs: [...cur(count, count), ...eco(count, count)] });
      levels.push(run(ctx).recommendations[0].confidence);
    }
    assert.deepEqual(levels, ["low", "medium", "high"]);
  });
});

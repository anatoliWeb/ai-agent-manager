import assert from "node:assert/strict";
import test from "node:test";
import { analytics } from "../../scripts/ai/lib/analytics.mjs";
import { recordOutcome } from "../../scripts/ai/lib/outcomes.mjs";
import { exportStats, readStats, recordUsage, statsView } from "../../scripts/ai/lib/stats.mjs";
import { makeRepo, NOW } from "./helpers.mjs";

const SESSION = "ses_TEST_000001";

const MESSAGE = {
  kind: "message",
  at: NOW - 60_000,
  id: "m:msg_TEST_000001",
  session: SESSION,
  agent: "orchestrator",
  provider: "openrouter",
  model: "nvidia/nemotron-3.5-lightning:free",
  task: "T1",
  tokens: { input: 6882, output: 3, reasoning: 50, cacheRead: 0, cacheWrite: 0 },
  durationMs: 5768,
};
const ERROR = {
  kind: "error",
  at: NOW - 120_000,
  id: "m:msg_TEST_000002",
  session: "ses_TEST_000002",
  agent: "orchestrator",
  provider: "anthropic",
  model: "claude-haiku-5-5",
  task: "T1",
  durationMs: 2265,
  class: "auth",
};

test("records shaped like real OpenCode data count once and show missing values as unavailable", async () => {
  const repo = makeRepo();
  try {
    const ctx = repo.ctx();
    assert.deepEqual(await recordUsage(ctx, MESSAGE), { recorded: true });
    assert.deepEqual(await recordUsage(ctx, MESSAGE), { recorded: false, reason: "duplicate" });
    assert.deepEqual(await recordUsage(ctx, { ...MESSAGE, at: MESSAGE.at + 5 }), {
      recorded: false,
      reason: "duplicate",
    });
    await recordUsage(ctx, ERROR);
    assert.equal(readStats(ctx).length, 2);

    const view = statsView(ctx, { by: "provider" });
    const openrouter = view.rows.find((row) => row.key === "openrouter");
    assert.equal(openrouter.messages, 1);
    assert.equal(openrouter.input, 6882);
    assert.equal(openrouter.cacheWrite, 0);
    const anthropic = view.rows.find((row) => row.key === "anthropic");
    assert.equal(anthropic.messages, 0);
    assert.equal(anthropic.errors, 1);
    assert.equal(anthropic.input, null);
    assert.equal(anthropic.durationMs, null);
    assert.equal(view.totals.messages, 1);

    const csv = exportStats(ctx, { by: "provider", format: "csv" }).split("\r\n");
    assert.equal(
      csv.find((line) => line.startsWith("anthropic,")),
      "anthropic,0,,,,,,,,0,1,0",
    );
    assert.ok(!JSON.stringify(readStats(ctx)).match(/cost|price/i));
  } finally {
    repo.cleanup();
  }
});

test("three tasks are below the minimum sample: no rate, no recommendation basis", async () => {
  const repo = makeRepo();
  try {
    const ctx = repo.ctx();
    await recordOutcome(ctx, { kind: "task-start", task: "T1", type: "smoke", at: NOW - 200_000 });
    await recordUsage(ctx, MESSAGE);
    await recordOutcome(ctx, { kind: "task-result", task: "T1", result: "accepted", at: NOW });
    await recordOutcome(ctx, { kind: "task-start", task: "T2", type: "smoke", at: NOW - 100_000 });
    await recordOutcome(ctx, { kind: "task-start", task: "T3", type: "smoke", at: NOW - 90_000 });
    await recordOutcome(ctx, { kind: "task-result", task: "T3", result: "rejected", at: NOW });
    const result = analytics(ctx, { by: "model" });
    const total = result.totals;
    assert.equal(total.tasks, 3);
    assert.equal(total.decided, 2);
    assert.equal(total.open, 1);
    assert.equal(total.status, "insufficient_data");
    assert.equal(total.successRate, null);
    assert.equal(result.rows.find((row) => row.key === "unknown").status, "insufficient_data");
  } finally {
    repo.cleanup();
  }
});

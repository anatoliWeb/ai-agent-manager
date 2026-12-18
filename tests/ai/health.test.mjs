import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canSwitch,
  clearProvider,
  emptyState,
  isModelAvailable,
  isProviderAvailable,
  newTask,
  noteProviderFailure,
  noteSwitch,
  providerStatus,
  recordFailure,
  recordModelFailure,
  recordSuccess,
  refreshHealth,
} from "../../scripts/ai/lib/health.mjs";
import { NOW } from "./helpers.mjs";

const settings = {
  maxRetries: 2,
  providerCooldownSeconds: 300,
  authCooldownSeconds: 3600,
  failuresToOpen: { quota: 1, auth: 1, rate_limit: 2, network: 2, timeout: 2, server: 2 },
};

const failure = (cls, extra = {}) => ({
  class: cls,
  scope: "provider",
  message: `${cls} fake`,
  ...extra,
});

const thresholds = [
  ["quota", 1],
  ["auth", 1],
  ["rate_limit", 2],
  ["network", 2],
  ["timeout", 2],
  ["server", 2],
];

for (const [cls, threshold] of thresholds) {
  test(`${cls} opens the provider after ${threshold} consecutive failure(s)`, () => {
    const state = emptyState();
    let last;
    for (let i = 1; i <= threshold; i += 1) {
      assert.equal(providerStatus(state, "claude", NOW), "closed");
      last = recordFailure(state, "claude", failure(cls), settings, NOW);
    }
    assert.equal(last.opened, true);
    assert.equal(last.threshold, threshold);
    assert.equal(providerStatus(state, "claude", NOW), "open");
    assert.equal(isProviderAvailable(state, "claude", NOW), false);
  });
}

test("an unlisted class uses the default threshold of two", () => {
  const state = emptyState();
  recordFailure(state, "gpt", failure("other"), settings, NOW);
  assert.equal(providerStatus(state, "gpt", NOW), "closed");
  recordFailure(state, "gpt", failure("other"), settings, NOW);
  assert.equal(providerStatus(state, "gpt", NOW), "open");
});

test("a success between failures resets the consecutive counter", () => {
  const state = emptyState();
  recordFailure(state, "gpt", failure("rate_limit"), settings, NOW);
  recordSuccess(state, "gpt", NOW + 1000);
  recordFailure(state, "gpt", failure("rate_limit"), settings, NOW + 2000);
  assert.equal(providerStatus(state, "gpt", NOW + 2000), "closed");
});

test("providers are tracked independently", () => {
  const state = emptyState();
  recordFailure(state, "claude", failure("quota"), settings, NOW);
  assert.equal(isProviderAvailable(state, "claude", NOW), false);
  assert.equal(isProviderAvailable(state, "gpt", NOW), true);
});

test("the cooldown ends at now plus providerCooldownSeconds", () => {
  const state = emptyState();
  const result = recordFailure(state, "claude", failure("quota"), settings, NOW);
  assert.equal(result.until, NOW + 300000);
  assert.equal(state.providers.claude.openedAt, NOW);
  assert.equal(isProviderAvailable(state, "claude", NOW + 299999), false);
  assert.equal(isProviderAvailable(state, "claude", NOW + 300000), true);
});

test("auth uses the longer authCooldownSeconds", () => {
  const state = emptyState();
  const result = recordFailure(state, "claude", failure("auth"), settings, NOW);
  assert.equal(result.until, NOW + 3600000);
});

test("a Retry-After longer than the cooldown extends it, a shorter one does not shorten it", () => {
  const longer = emptyState();
  const extended = recordFailure(
    longer,
    "gpt",
    failure("quota", { retryAfterMs: 900000 }),
    settings,
    NOW,
  );
  assert.equal(extended.until, NOW + 900000);
  const shorter = emptyState();
  const kept = recordFailure(
    shorter,
    "gpt",
    failure("quota", { retryAfterMs: 5000 }),
    settings,
    NOW,
  );
  assert.equal(kept.until, NOW + 300000);
});

test("no request is eligible while the provider is open", () => {
  const state = emptyState();
  const { until } = recordFailure(state, "gpt", failure("quota"), settings, NOW);
  for (const offset of [0, 1, 60000, until - NOW - 1]) {
    assert.equal(isProviderAvailable(state, "gpt", NOW + offset), false, `offset ${offset}`);
  }
});

test("an expired cooldown becomes half_open and the provider is available for one probe", () => {
  const state = emptyState();
  const { until } = recordFailure(state, "gpt", failure("quota"), settings, NOW);
  assert.equal(providerStatus(state, "gpt", until), "half_open");
  assert.equal(isProviderAvailable(state, "gpt", until), true);
  assert.equal(state.providers.gpt.state, "open");
  refreshHealth(state, until);
  assert.equal(state.providers.gpt.state, "half_open");
  assert.equal(isProviderAvailable(state, "gpt", until), true);
});

test("refreshHealth leaves a provider that is still cooling down open", () => {
  const state = emptyState();
  recordFailure(state, "gpt", failure("quota"), settings, NOW);
  refreshHealth(state, NOW + 1000);
  assert.equal(state.providers.gpt.state, "open");
});

test("a failure in half_open reopens at once, even for a class with threshold two", () => {
  const state = emptyState();
  recordFailure(state, "gpt", failure("quota"), settings, NOW);
  const probeTime = NOW + 300000;
  refreshHealth(state, probeTime);
  const result = recordFailure(state, "gpt", failure("rate_limit"), settings, probeTime);
  assert.equal(result.opened, true);
  assert.equal(result.until, probeTime + 300000);
  assert.equal(providerStatus(state, "gpt", probeTime + 1), "open");
  assert.equal(isProviderAvailable(state, "gpt", probeTime + 299999), false);
});

test("a failure after an unrefreshed expiry also starts a fresh cooldown", () => {
  const state = emptyState();
  recordFailure(state, "gpt", failure("quota"), settings, NOW);
  const probeTime = NOW + 400000;
  recordFailure(state, "gpt", failure("server"), settings, probeTime);
  assert.equal(isProviderAvailable(state, "gpt", probeTime + 1000), false);
  assert.equal(state.providers.gpt.until, probeTime + 300000);
});

test("a success in half_open closes the provider and reports the recovery", () => {
  const state = emptyState();
  recordFailure(state, "gpt", failure("quota"), settings, NOW);
  const probeTime = NOW + 300000;
  refreshHealth(state, probeTime);
  const result = recordSuccess(state, "gpt", probeTime);
  assert.deepEqual(result, { recovered: true });
  assert.equal(providerStatus(state, "gpt", probeTime), "closed");
  assert.equal(state.providers.gpt.failures, 0);
  assert.equal(state.providers.gpt.until, null);
  assert.equal(state.providers.gpt.lastSuccessAt, probeTime);
});

test("a success on a healthy provider is not a recovery", () => {
  const state = emptyState();
  assert.deepEqual(recordSuccess(state, "gpt", NOW), { recovered: false });
});

test("the stored failure message is redacted", () => {
  const state = emptyState();
  const fakeKey = ["sk", "test", "fake0123456789abcdefABCDEF"].join("-");
  recordFailure(state, "gpt", failure("quota", { message: `bad key ${fakeKey}` }), settings, NOW);
  assert.ok(!state.providers.gpt.lastMessage.includes(fakeKey));
  assert.equal(state.providers.gpt.lastClass, "quota");
});

test("clearProvider forgets the provider", () => {
  const state = emptyState();
  recordFailure(state, "gpt", failure("quota"), settings, NOW);
  clearProvider(state, "gpt");
  assert.equal(isProviderAvailable(state, "gpt", NOW), true);
});

test("a model failure lasts for the default hour and then expires", () => {
  const state = emptyState();
  const model = "anthropic/claude-sonnet-5-5";
  recordModelFailure(state, model, { class: "model_unavailable", message: "gone" }, NOW);
  assert.equal(isModelAvailable(state, model, NOW), false);
  assert.equal(isModelAvailable(state, model, NOW + 3599999), false);
  assert.equal(isModelAvailable(state, model, NOW + 3600000), true);
  assert.equal(isModelAvailable(state, "openai/gpt-6.1-terra", NOW), true);
});

test("a model failure honors a custom TTL and refreshHealth removes expired entries", () => {
  const state = emptyState();
  const model = "openai/gpt-6.1-terra";
  recordModelFailure(state, model, { class: "model_unavailable", message: "gone" }, NOW, 1000);
  assert.equal(state.models[model].until, NOW + 1000);
  refreshHealth(state, NOW + 500);
  assert.ok(state.models[model]);
  refreshHealth(state, NOW + 1000);
  assert.equal(state.models[model], undefined);
});

test("a model failure does not change provider health", () => {
  const state = emptyState();
  recordModelFailure(
    state,
    "openai/gpt-6.1-terra",
    { class: "model_unavailable", message: "m" },
    NOW,
  );
  assert.equal(isProviderAvailable(state, "gpt", NOW), true);
});

test("a task may switch at most maxRetries times", () => {
  const task = newTask("task-1", NOW);
  assert.equal(canSwitch(task, settings), true);
  noteSwitch(task, "gpt", "claude", "quota", NOW);
  assert.equal(canSwitch(task, settings), true);
  noteSwitch(task, "claude", "gpt", "quota", NOW);
  assert.equal(canSwitch(task, settings), false);
  assert.equal(canSwitch(task, { maxRetries: 5 }), true);
});

test("noteSwitch records the switch and leaves failedProviders to noteProviderFailure", () => {
  const task = newTask("task-2", NOW);
  noteSwitch(task, "gpt", "claude", "quota", NOW);
  noteSwitch(task, "gpt", "claude", "quota", NOW + 1);
  assert.deepEqual(task.failedProviders, []);
  assert.equal(task.switches.length, 2);
  assert.deepEqual(task.switches[0], { from: "gpt", to: "claude", reason: "quota", at: NOW });
});

test("noteProviderFailure adds a provider once and ignores empty values", () => {
  const task = newTask("task-3", NOW);
  noteProviderFailure(task, "claude");
  noteProviderFailure(task, "claude");
  noteProviderFailure(task, null);
  noteSwitch(task, null, "gpt", "start", NOW);
  assert.deepEqual(task.failedProviders, ["claude"]);
});

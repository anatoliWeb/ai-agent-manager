import { test, after } from "node:test";
import assert from "node:assert/strict";
import { activeRoles } from "../../scripts/ai/lib/registry.mjs";
import {
  emptyState,
  newTask,
  noteProviderFailure,
  noteSwitch,
  recordModelFailure,
} from "../../scripts/ai/lib/health.mjs";
import {
  candidateChain,
  fullModelId,
  pickReviewer,
  resolveProfile,
  reviewIndependence,
} from "../../scripts/ai/lib/router.mjs";
import { load, makeRepo, NOW, PROFILES, stateWithOpen } from "./helpers.mjs";

const repo = makeRepo();
after(() => repo.cleanup());

const { registry, settings } = load(repo.ctx());

function resolve(profileName, { patch = {}, state = emptyState(), now = NOW, ...rest } = {}) {
  return resolveProfile({
    registry,
    settings: { ...settings, ...patch },
    state,
    profileName,
    now,
    ...rest,
  });
}

const aliasMap = (resolution) =>
  Object.fromEntries(Object.entries(resolution.roles).map(([role, r]) => [role, r.alias]));
const providersOf = (resolution) => new Set(Object.values(resolution.roles).map((r) => r.provider));

const hybridMatrix = {
  orchestrator: "gpt-strong",
  architect: "claude-strong",
  planner: "gpt-strong",
  developer: "claude-standard",
  frontend: "claude-standard",
  backend: "gpt-standard",
  researcher: "claude-standard",
  reviewer: "gpt-strong",
  security: "claude-strong",
  qa: "gpt-standard",
  documentation: "gpt-economy",
  "git-manager": "gpt-economy",
  "openspec-manager": "gpt-standard",
  devops: "claude-standard",
};

test("the shipped registry lists the five standard profiles and fourteen active roles", () => {
  assert.deepEqual(Object.keys(registry.profiles).sort(), [...PROFILES].sort());
  assert.equal(activeRoles(registry).length, 14);
});

for (const name of PROFILES) {
  test(`${name}: every role gets its configured alias when both providers are up`, () => {
    const resolution = resolve(name);
    assert.equal(resolution.configuredProfile, name);
    assert.equal(resolution.effectiveProfile, name);
    assert.equal(resolution.degraded, false);
    assert.equal(resolution.paused, false);
    assert.deepEqual(aliasMap(resolution), registry.profiles[name].roles);
    for (const role of Object.values(resolution.roles)) {
      const entry = registry.models.aliases[role.alias];
      const opencodeProvider = registry.providers.providers[entry.provider].opencode;
      assert.equal(role.status, "ok");
      assert.equal(role.primary, true);
      assert.equal(role.model, `${opencodeProvider}/${entry.model}`);
      assert.equal(role.model, fullModelId(registry, role.alias));
      assert.equal(role.variant, entry.defaultVariant);
      assert.ok(entry.variants.includes(role.variant));
    }
  });
}

test("hybrid reproduces the standard matrix", () => {
  assert.deepEqual(aliasMap(resolve("hybrid")), hybridMatrix);
});

test("gpt-only resolves every role to GPT and claude-only to Claude", () => {
  const gpt = resolve("gpt-only");
  assert.deepEqual([...providersOf(gpt)], ["gpt"]);
  assert.ok(Object.values(gpt.roles).every((r) => r.model.startsWith("openai/")));
  const claude = resolve("claude-only");
  assert.deepEqual([...providersOf(claude)], ["claude"]);
  assert.ok(Object.values(claude.roles).every((r) => r.model.startsWith("anthropic/")));
});

test("economy uses economy aliases for the working roles and quality uses strong aliases", () => {
  const economy = aliasMap(resolve("economy"));
  for (const role of ["planner", "developer", "frontend", "backend", "qa", "documentation"]) {
    assert.match(economy[role], /-economy$/, role);
  }
  const quality = aliasMap(resolve("quality"));
  for (const role of ["architect", "developer", "backend", "reviewer", "security", "qa"]) {
    assert.match(quality[role], /-strong$/, role);
  }
});

test("economy escalation switches only the listed role to its escalation alias", () => {
  const normal = aliasMap(resolve("economy"));
  const escalated = aliasMap(resolve("economy", { escalate: ["architect"] }));
  assert.equal(normal.architect, "claude-standard");
  assert.equal(escalated.architect, "claude-strong");
  for (const role of Object.keys(normal).filter((r) => r !== "architect")) {
    assert.equal(escalated[role], normal[role], role);
  }
  const developer = aliasMap(resolve("economy", { escalate: ["developer"] }));
  assert.equal(developer.developer, "claude-standard");
});

test("escalation of a role without an escalation alias changes nothing", () => {
  assert.deepEqual(
    aliasMap(resolve("economy", { escalate: ["planner"] })),
    aliasMap(resolve("economy")),
  );
  assert.deepEqual(aliasMap(resolve("hybrid", { escalate: ["architect"] })), hybridMatrix);
});

test("an unknown profile name is rejected", () => {
  assert.throws(() => resolve("missing"), /unknown profile "missing"/);
});

test("hybrid with Claude open moves every role to GPT", () => {
  const state = stateWithOpen(settings, ["claude"]);
  const resolution = resolve("hybrid", { state });
  assert.equal(resolution.configuredProfile, "hybrid");
  assert.equal(resolution.effectiveProfile, "gpt-only");
  assert.equal(resolution.degraded, true);
  assert.equal(resolution.paused, false);
  assert.ok(Object.values(resolution.roles).every((r) => r.status === "ok"));
  assert.ok(Object.values(resolution.roles).every((r) => r.alias.startsWith("gpt-")));
  assert.ok(Object.values(resolution.roles).every((r) => r.model.startsWith("openai/")));
  assert.equal(resolution.review.state, "degraded");
  assert.equal(resolution.providers.claude.reason, "open");
  assert.equal(resolution.roles.architect.alias, "gpt-strong");
  assert.equal(resolution.roles.developer.alias, "gpt-standard");
  assert.equal(resolution.roles.architect.primary, false);
});

test("hybrid with GPT open moves every role to Claude", () => {
  const state = stateWithOpen(settings, ["gpt"]);
  const resolution = resolve("hybrid", { state });
  assert.equal(resolution.configuredProfile, "hybrid");
  assert.equal(resolution.effectiveProfile, "claude-only");
  assert.equal(resolution.degraded, true);
  assert.ok(Object.values(resolution.roles).every((r) => r.alias.startsWith("claude-")));
  assert.equal(resolution.review.state, "degraded");
  assert.equal(resolution.roles.orchestrator.alias, "claude-strong");
  assert.equal(resolution.roles.documentation.alias, "claude-economy");
});

for (const name of ["hybrid", "economy", "quality"]) {
  test(`${name} with both providers open pauses`, () => {
    const state = stateWithOpen(settings, ["gpt", "claude"]);
    const resolution = resolve(name, { state });
    assert.equal(resolution.effectiveProfile, "paused");
    assert.equal(resolution.paused, true);
    assert.equal(resolution.configuredProfile, name);
    for (const role of Object.values(resolution.roles)) {
      assert.equal(role.status, "paused");
      assert.equal(role.model, null);
      assert.equal(role.provider, null);
    }
    assert.equal(resolution.review.state, "unavailable");
  });
}

test("gpt-only never resolves to Claude, even when GPT is down", () => {
  const state = stateWithOpen(settings, ["gpt"]);
  const resolution = resolve("gpt-only", { state });
  assert.equal(resolution.effectiveProfile, "paused");
  assert.equal(resolution.paused, true);
  assert.equal(resolution.failover, "pause");
  for (const role of Object.values(resolution.roles)) {
    assert.equal(role.status, "paused");
    assert.notEqual(role.provider, "claude");
    assert.ok(!String(role.model).startsWith("anthropic/"));
  }
  assert.ok(!("claude" in resolution.providers));
});

test("claude-only never resolves to GPT, even when Claude is down", () => {
  const state = stateWithOpen(settings, ["claude"]);
  const resolution = resolve("claude-only", { state });
  assert.equal(resolution.effectiveProfile, "paused");
  for (const role of Object.values(resolution.roles)) {
    assert.equal(role.status, "paused");
    assert.notEqual(role.provider, "gpt");
    assert.ok(!String(role.model).startsWith("openai/"));
  }
});

test("a single-provider profile ignores the health of the other provider", () => {
  const state = stateWithOpen(settings, ["claude"]);
  const resolution = resolve("gpt-only", { state });
  assert.equal(resolution.effectiveProfile, "gpt-only");
  assert.equal(resolution.degraded, false);
  assert.deepEqual(aliasMap(resolution), registry.profiles["gpt-only"].roles);
});

test("a provider disabled in settings behaves like an open provider", () => {
  const hybrid = resolve("hybrid", { patch: { disabledProviders: ["gpt"] } });
  assert.equal(hybrid.effectiveProfile, "claude-only");
  assert.equal(hybrid.providers.gpt.reason, "disabled");
  assert.ok(Object.values(hybrid.roles).every((r) => r.provider === "claude"));
  const gptOnly = resolve("gpt-only", { patch: { disabledProviders: ["gpt"] } });
  assert.equal(gptOnly.effectiveProfile, "paused");
  const anthropic = resolve("hybrid", { patch: { disabledProviders: ["claude"] } });
  assert.equal(anthropic.effectiveProfile, "gpt-only");
});

test("both providers disabled in settings pause the work", () => {
  const resolution = resolve("hybrid", {
    patch: { disabledProviders: ["gpt", "claude"] },
  });
  assert.equal(resolution.effectiveProfile, "paused");
  assert.equal(resolution.paused, true);
});

test("autoFallback=false ignores health and keeps the configured assignment", () => {
  const state = stateWithOpen(settings, ["claude"]);
  const resolution = resolve("hybrid", { state, patch: { autoFallback: false } });
  assert.equal(resolution.effectiveProfile, "hybrid");
  assert.deepEqual(aliasMap(resolution), hybridMatrix);
  assert.equal(resolution.providers.claude.status, "open");
  assert.equal(resolution.providers.claude.usable, true);
});

test("autoFallback=false still honors a provider disabled in settings", () => {
  const state = stateWithOpen(settings, ["claude"]);
  const resolution = resolve("hybrid", {
    state,
    patch: { autoFallback: false, disabledProviders: ["claude"] },
  });
  assert.equal(resolution.effectiveProfile, "gpt-only");
  assert.ok(Object.values(resolution.roles).every((r) => r.provider === "gpt"));
});

test("a provider that failed in the task is excluded for that task", () => {
  const task = { id: "t", failedProviders: ["gpt"], switches: [] };
  const resolution = resolve("hybrid", { task });
  assert.equal(resolution.effectiveProfile, "claude-only");
  assert.equal(resolution.providers.gpt.reason, "failed-in-task");
  assert.ok(Object.values(resolution.roles).every((r) => r.provider === "claude"));
});

test("GPT to Claude to GPT cannot happen in one task: after both failed the task pauses", () => {
  const task = newTask("loop", NOW);
  assert.equal(resolve("hybrid", { task }).effectiveProfile, "hybrid");
  noteProviderFailure(task, "gpt");
  noteSwitch(task, "gpt", "claude", "quota", NOW);
  const onClaude = resolve("hybrid", { task });
  assert.ok(Object.values(onClaude.roles).every((r) => r.provider === "claude"));
  noteProviderFailure(task, "claude");
  noteSwitch(task, "claude", "gpt", "quota", NOW);
  const after = resolve("hybrid", { task });
  assert.equal(after.effectiveProfile, "paused");
  assert.ok(Object.values(after.roles).every((r) => r.status === "paused"));
});

test("a task failure of a provider does not affect another task", () => {
  const failed = { id: "a", failedProviders: ["gpt"], switches: [] };
  resolve("hybrid", { task: failed });
  assert.equal(resolve("hybrid", { task: newTask("b", NOW) }).effectiveProfile, "hybrid");
});

test("the original assignment returns when the cooldown has ended", () => {
  const state = stateWithOpen(settings, ["claude"]);
  assert.equal(resolve("hybrid", { state }).effectiveProfile, "gpt-only");
  const later = NOW + settings.providerCooldownSeconds * 1000;
  const resolution = resolve("hybrid", { state, now: later });
  assert.equal(resolution.effectiveProfile, "hybrid");
  assert.equal(resolution.providers.claude.status, "half_open");
  assert.deepEqual(aliasMap(resolution), hybridMatrix);
});

test("a model marked unavailable is skipped and other roles of its provider are unaffected", () => {
  const state = emptyState();
  recordModelFailure(
    state,
    "anthropic/claude-sonnet-5-5",
    { class: "model_unavailable", message: "m" },
    NOW,
  );
  const resolution = resolve("hybrid", { state });
  assert.notEqual(resolution.roles.developer.model, "anthropic/claude-sonnet-5-5");
  assert.equal(resolution.roles.developer.skipped[0].why, "model marked unavailable");
  assert.equal(resolution.roles.architect.alias, "claude-strong");
  assert.equal(resolution.roles.reviewer.alias, "gpt-strong");
});

test("in a single-provider profile a missing model falls to a lower tier of the same provider", () => {
  const state = emptyState();
  recordModelFailure(
    state,
    "openai/gpt-6.1-terra",
    { class: "model_unavailable", message: "m" },
    NOW,
  );
  const resolution = resolve("gpt-only", { state });
  assert.equal(resolution.roles.developer.alias, "gpt-economy");
  assert.equal(resolution.roles.developer.provider, "gpt");
  assert.equal(resolution.roles.orchestrator.alias, "gpt-strong");
});

test("a missing model in hybrid is replaced by a sibling alias of the same provider first", () => {
  const state = emptyState();
  recordModelFailure(
    state,
    "openai/gpt-6.1-terra",
    { class: "model_unavailable", message: "m" },
    NOW,
  );
  const resolution = resolve("hybrid", { state });
  assert.equal(resolution.roles.backend.provider, "gpt");
  assert.equal(resolution.roles.backend.alias, "gpt-economy");
});

test("models missing from the OpenCode model list are skipped", () => {
  const known = new Set(
    Object.keys(registry.models.aliases)
      .filter((alias) => alias.startsWith("gpt-"))
      .map((alias) => fullModelId(registry, alias)),
  );
  const resolution = resolve("hybrid", { knownModels: known });
  assert.ok(Object.values(resolution.roles).every((r) => r.provider === "gpt"));
  assert.equal(resolution.roles.developer.skipped[0].why, "model not listed by OpenCode");
});

test("hybrid review is independent while both providers are up", () => {
  const resolution = resolve("hybrid");
  assert.equal(resolution.review.state, "ok");
  assert.deepEqual(resolution.review.uncovered, []);
  assert.equal(resolve("economy").review.state, "ok");
  assert.equal(resolve("quality").review.state, "ok");
});

test("single-provider profiles cannot offer independent review", () => {
  assert.equal(resolve("gpt-only").review.state, "degraded");
  assert.equal(resolve("claude-only").review.state, "degraded");
});

test("reviewIndependence reports executors without a reviewer from another provider", () => {
  const resolution = resolve("hybrid");
  const roles = {
    ...resolution.roles,
    security: { ...resolution.roles.reviewer },
  };
  const review = reviewIndependence(registry, roles);
  assert.equal(review.state, "partial");
  assert.deepEqual(review.uncovered.sort(), ["backend", "qa"]);
});

test("pickReviewer returns a reviewer from a different provider than the executor", () => {
  const { roles } = resolve("hybrid");
  const forClaudeExecutor = pickReviewer(registry, roles, "developer");
  assert.equal(forClaudeExecutor, "reviewer");
  assert.notEqual(roles[forClaudeExecutor].provider, roles.developer.provider);
  const forGptExecutor = pickReviewer(registry, roles, "backend");
  assert.equal(forGptExecutor, "security");
  assert.notEqual(roles[forGptExecutor].provider, roles.backend.provider);
});

test("pickReviewer returns nothing when no independent reviewer exists", () => {
  const degraded = resolve("hybrid", { state: stateWithOpen(settings, ["claude"]) });
  assert.equal(pickReviewer(registry, degraded.roles, "developer"), null);
  const paused = resolve("hybrid", { state: stateWithOpen(settings, ["gpt", "claude"]) });
  assert.equal(pickReviewer(registry, paused.roles, "developer"), null);
  assert.equal(pickReviewer(registry, resolve("hybrid").roles, "unknown-role"), null);
});

test("candidate chain of a strong alias: same tier other provider, lower tiers, then other provider", () => {
  const chain = candidateChain(registry, registry.profiles.hybrid, "gpt-strong");
  assert.deepEqual(chain, [
    "gpt-strong",
    "claude-strong",
    "gpt-standard",
    "gpt-economy",
    "claude-standard",
    "claude-economy",
  ]);
});

test("candidate chain of the lowest tier only crosses providers", () => {
  const chain = candidateChain(registry, registry.profiles.hybrid, "claude-economy");
  assert.deepEqual(chain, ["claude-economy", "gpt-economy"]);
});

test("candidate chain stays on one provider when crossProvider is false", () => {
  const profile = {
    ...registry.profiles.hybrid,
    fallback: { crossProvider: false, downgrade: true },
  };
  assert.deepEqual(candidateChain(registry, profile, "gpt-strong"), [
    "gpt-strong",
    "gpt-standard",
    "gpt-economy",
  ]);
});

test("candidate chain without downgrade only crosses at the same tier", () => {
  const profile = {
    ...registry.profiles.hybrid,
    fallback: { crossProvider: true, downgrade: false },
  };
  assert.deepEqual(candidateChain(registry, profile, "gpt-strong"), [
    "gpt-strong",
    "claude-strong",
  ]);
});

test("candidate chain never leaves the allowed providers of the profile", () => {
  for (const alias of Object.keys(registry.models.aliases)) {
    const chain = candidateChain(registry, registry.profiles["gpt-only"], alias);
    for (const candidate of chain) {
      if (registry.models.aliases[alias].provider === "gpt") {
        assert.equal(registry.models.aliases[candidate].provider, "gpt");
      }
    }
  }
});

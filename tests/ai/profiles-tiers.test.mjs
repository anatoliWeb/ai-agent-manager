import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { activeRoles, loadRegistry, validateRegistry } from "../../scripts/ai/lib/registry.mjs";
import { candidateChain, reviewIndependence } from "../../scripts/ai/lib/router.mjs";
import { editJson, makeRepo, PROFILES } from "./helpers.mjs";

function setup() {
  const repo = makeRepo();
  return { repo, registry: loadRegistry(repo.ctx()) };
}

const tierRank = (registry, alias) =>
  registry.models.tierOrder.indexOf(registry.models.aliases[alias].tier);

const rolesOf = (registry, profile, tier) =>
  Object.entries(registry.profiles[profile].roles)
    .filter(([, alias]) => registry.models.aliases[alias].tier === tier)
    .map(([role]) => role)
    .sort();

describe("model levels of the profiles", () => {
  it("assigns every active role a level of its own profile and provider", () => {
    const { repo, registry } = setup();
    try {
      for (const name of PROFILES) {
        const profile = registry.profiles[name];
        for (const role of activeRoles(registry)) {
          const alias = profile.roles[role];
          assert.ok(alias, `${name}: ${role} has no alias`);
          assert.ok(
            profile.allowedProviders.includes(registry.models.aliases[alias].provider),
            `${name}: ${role} uses a provider that the profile does not allow`,
          );
        }
      }
    } finally {
      repo.cleanup();
    }
  });

  it("keeps the strong level for architecture, security audit and independent review in hybrid", () => {
    const { repo, registry } = setup();
    try {
      assert.deepEqual(rolesOf(registry, "hybrid", "strong"), [
        "architect",
        "reviewer",
        "security",
      ]);
      assert.deepEqual(rolesOf(registry, "hybrid", "standard"), [
        "backend",
        "developer",
        "frontend",
        "orchestrator",
        "planner",
      ]);
      assert.equal(rolesOf(registry, "hybrid", "economy").length, 6);
    } finally {
      repo.cleanup();
    }
  });

  it("uses the strong level only where the policy allows it", () => {
    const { repo, registry } = setup();
    try {
      assert.deepEqual(rolesOf(registry, "economy", "strong"), []);
      for (const name of ["gpt-only", "claude-only"]) {
        assert.deepEqual(rolesOf(registry, name, "strong"), ["architect", "reviewer", "security"]);
      }
      const quality = rolesOf(registry, "quality", "strong").length;
      assert.ok(quality <= 6, `quality has ${quality} strong roles`);
      for (const name of PROFILES) {
        for (const role of ["documentation", "git-manager"]) {
          assert.notEqual(
            registry.models.aliases[registry.profiles[name].roles[role]].tier,
            "strong",
            `${name}: ${role}`,
          );
        }
      }
    } finally {
      repo.cleanup();
    }
  });

  it("keeps economy lighter than hybrid and hybrid lighter than quality", () => {
    const { repo, registry } = setup();
    try {
      const weight = (name) =>
        Object.values(registry.profiles[name].roles).reduce(
          (sum, alias) => sum + (registry.models.tierOrder.length - 1 - tierRank(registry, alias)),
          0,
        );
      assert.ok(weight("economy") < weight("hybrid"));
      assert.ok(weight("hybrid") < weight("quality"));
    } finally {
      repo.cleanup();
    }
  });

  it("never moves up a level in a fallback chain", () => {
    const { repo, registry } = setup();
    try {
      for (const name of PROFILES) {
        const profile = registry.profiles[name];
        for (const [role, alias] of Object.entries({ ...profile.roles })) {
          const chain = candidateChain(registry, profile, alias);
          assert.equal(chain[0], alias, `${name}/${role}`);
          for (const next of chain) {
            assert.ok(
              tierRank(registry, next) >= tierRank(registry, alias),
              `${name}/${role}: ${alias} falls back to the stronger ${next}`,
            );
          }
        }
      }
    } finally {
      repo.cleanup();
    }
  });

  it("falls back to the same level of the other provider before it goes down", () => {
    const { repo, registry } = setup();
    try {
      const hybrid = registry.profiles.hybrid;
      assert.deepEqual(candidateChain(registry, hybrid, "gpt-standard"), [
        "gpt-standard",
        "claude-standard",
        "gpt-economy",
        "claude-economy",
      ]);
      assert.deepEqual(candidateChain(registry, hybrid, "claude-economy"), [
        "claude-economy",
        "gpt-economy",
      ]);
      assert.deepEqual(candidateChain(registry, hybrid, "gpt-mini"), [
        "gpt-mini",
        "gpt-economy",
        "claude-economy",
      ]);
      assert.deepEqual(candidateChain(registry, hybrid, "gpt-economy"), [
        "gpt-economy",
        "gpt-mini",
        "claude-economy",
      ]);
      assert.deepEqual(candidateChain(registry, registry.profiles["gpt-only"], "gpt-economy"), [
        "gpt-economy",
        "gpt-mini",
      ]);
    } finally {
      repo.cleanup();
    }
  });

  it("offers escalation only to a stronger level than the role has", () => {
    const { repo, registry } = setup();
    try {
      for (const name of PROFILES) {
        const profile = registry.profiles[name];
        for (const [role, alias] of Object.entries(profile.escalation ?? {})) {
          assert.ok(
            tierRank(registry, alias) < tierRank(registry, profile.roles[role]),
            `${name}: escalation of ${role} to ${alias} is not stronger than ${profile.roles[role]}`,
          );
          assert.ok(
            profile.allowedProviders.includes(registry.models.aliases[alias].provider),
            `${name}: escalation of ${role} uses another provider`,
          );
        }
      }
      for (const name of ["hybrid", "economy", "gpt-only", "claude-only"]) {
        assert.ok(
          Object.keys(registry.profiles[name].escalation).length >= 5,
          `${name} has too few escalation roles`,
        );
      }
    } finally {
      repo.cleanup();
    }
  });

  it("keeps the independent review of the two-provider profiles", () => {
    const { repo, registry } = setup();
    try {
      for (const name of ["hybrid", "economy", "quality"]) {
        const profile = registry.profiles[name];
        const roles = Object.fromEntries(
          Object.entries(profile.roles).map(([role, alias]) => [
            role,
            { role, status: "ok", alias, provider: registry.models.aliases[alias].provider },
          ]),
        );
        const review = reviewIndependence(registry, roles);
        assert.equal(review.state, "ok", name);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("reports a wrong alias in roles and in escalation separately", () => {
    const repo = makeRepo();
    try {
      editJson(repo.root, ".opencode/profiles/hybrid.json", (profile) => {
        profile.roles.developer = "no-such-alias";
        profile.escalation.developer = "claude-standard";
        profile.escalation.backend = "no-other-alias";
        profile.escalation.nobody = "gpt-strong";
      });
      const registry = loadRegistry(repo.ctx());
      const { errors } = validateRegistry(repo.ctx(), registry);
      assert.ok(errors.some((e) => e.includes("role developer uses unknown alias")));
      assert.ok(errors.some((e) => e.includes("role backend escalation uses unknown alias")));
      assert.ok(errors.some((e) => e.includes('escalation role "nobody" is not an active role')));
    } finally {
      repo.cleanup();
    }
  });

  it("reaches the second economy alias only from the economy level, as a sibling", () => {
    const { repo, registry } = setup();
    try {
      const gptEconomy = Object.entries(registry.models.aliases)
        .filter(([, entry]) => entry.provider === "gpt" && entry.tier === "economy")
        .map(([alias]) => alias);
      assert.deepEqual(gptEconomy, ["gpt-economy", "gpt-mini"]);
      for (const name of PROFILES) {
        for (const alias of Object.values(registry.profiles[name].roles)) {
          if (registry.models.aliases[alias].tier === "economy") continue;
          const chain = candidateChain(registry, registry.profiles[name], alias);
          assert.ok(!chain.includes("gpt-mini"), `${name}: ${alias} falls back to gpt-mini`);
        }
      }
    } finally {
      repo.cleanup();
    }
  });
});

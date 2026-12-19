import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  activeRoles,
  frontmatter,
  loadRegistry,
  validateRegistry,
} from "../../scripts/ai/lib/registry.mjs";
import { resolveProfile } from "../../scripts/ai/lib/router.mjs";
import { emptyState } from "../../scripts/ai/lib/health.mjs";
import { resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { editJson, makeRepo, NOW } from "./helpers.mjs";

function validateMutated(mutate, options = {}) {
  const repo = makeRepo();
  try {
    mutate(repo.root);
    const ctx = repo.ctx();
    return validateRegistry(ctx, loadRegistry(ctx), options);
  } finally {
    repo.cleanup();
  }
}

function editText(root, relativePath, mutate) {
  const file = join(root, ...relativePath.split("/"));
  writeFileSync(file, mutate(readFileSync(file, "utf8")));
}

function assertError(result, pattern) {
  assert.ok(
    result.errors.some((message) => pattern.test(message)),
    `expected an error matching ${pattern}, got: ${JSON.stringify(result.errors)}`,
  );
}

test("the shipped registry validates without errors or warnings", () => {
  const result = validateMutated(() => {});
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
});

test("a profile with an unknown alias is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/hybrid.json", (p) => {
      p.roles.developer = "gpt-mega";
      delete p.escalation.developer;
    }),
  );
  assertError(result, /profile hybrid: role developer uses unknown alias "gpt-mega"/);
});

test("an unknown alias in escalation is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/economy.json", (p) => {
      p.escalation.architect = "claude-ultra";
    }),
  );
  assertError(
    result,
    /profile economy: role architect escalation uses unknown alias "claude-ultra"/,
  );
});

test("a profile with an unknown role is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/hybrid.json", (p) => {
      p.roles.ghost = "gpt-strong";
    }),
  );
  assertError(result, /profile hybrid: role "ghost" is not an active role/);
});

test("a profile that misses a role alias is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/hybrid.json", (p) => {
      delete p.roles.qa;
    }),
  );
  assertError(result, /profile hybrid: role "qa" has no alias/);
});

test("an alias whose provider is not allowed by the profile is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/gpt-only.json", (p) => {
      p.roles.developer = "claude-standard";
      delete p.escalation.developer;
    }),
  );
  assertError(
    result,
    /profile gpt-only: role developer uses claude-standard, provider "claude" is not allowed/,
  );
});

test("a profile id that differs from the file name is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/hybrid.json", (p) => {
      p.id = "other";
    }),
  );
  assertError(result, /profile hybrid: id "other" differs from the file name/);
});

test("a bad failover value is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/hybrid.json", (p) => {
      p.failover = "maybe";
    }),
  );
  assertError(result, /profile hybrid: failover must be switch or pause/);
});

test("pause with two providers is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/gpt-only.json", (p) => {
      p.allowedProviders = ["gpt", "claude"];
    }),
  );
  assertError(result, /profile gpt-only: failover pause with several providers/);
});

test("pause with crossProvider enabled is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/gpt-only.json", (p) => {
      p.fallback.crossProvider = true;
    }),
  );
  assertError(result, /profile gpt-only: crossProvider must be false/);
});

test("a profile without allowed providers is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/hybrid.json", (p) => {
      p.allowedProviders = [];
    }),
  );
  assertError(result, /profile hybrid: allowedProviders is empty/);
});

test("an unknown allowed provider is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/profiles/hybrid.json", (p) => {
      p.allowedProviders.push("mystery");
    }),
  );
  assertError(result, /profile hybrid: unknown provider "mystery"/);
});

test("an unreadable profile file is reported with its file name", () => {
  const result = validateMutated((root) =>
    writeFileSync(join(root, ".opencode", "profiles", "broken.json"), "{ nope"),
  );
  assertError(result, /profile unreadable: broken\.json: invalid JSON/);
});

test("an empty profile directory is rejected", () => {
  const result = validateMutated((root) => {
    for (const file of readdirSync(join(root, ".opencode", "profiles"))) {
      rmSync(join(root, ".opencode", "profiles", file));
    }
  });
  assertError(result, /no profile files found/);
});

for (const [label, line] of [
  ["model", 'model: "openai/gpt-6.1-terra"'],
  ["variant", "variant: high"],
  ["small_model", "small_model: fast"],
]) {
  test(`a role file with ${label} in its frontmatter is rejected`, () => {
    const result = validateMutated((root) =>
      editText(root, ".opencode/agents/developer.md", (text) =>
        text.replace("mode: subagent", `mode: subagent\n${line}`),
      ),
    );
    assertError(result, /role developer: role file must not contain model, variant or small_model/);
  });
}

test("a role file naming an anthropic model literal is rejected", () => {
  const result = validateMutated((root) =>
    editText(
      root,
      ".opencode/agents/developer.md",
      (text) => `${text}\nUse anthropic/claude-sonnet-5-5.\n`,
    ),
  );
  assertError(result, /role developer: role file names a provider\/model literal/);
});

test("a role file without a description is rejected", () => {
  const result = validateMutated((root) =>
    editText(root, ".opencode/agents/qa.md", (text) => text.replace(/^description:.*\n/m, "")),
  );
  assertError(result, /role qa: description is missing/);
});

test("an active role without a role file is rejected", () => {
  const result = validateMutated((root) => rmSync(join(root, ".opencode", "agents", "qa.md")));
  assertError(result, /role qa: role file \.opencode\/agents\/qa\.md is missing/);
});

test("a role file without a registry entry only produces a warning", () => {
  const result = validateMutated((root) =>
    writeFileSync(join(root, ".opencode", "agents", "extra.md"), '---\ndescription: "x"\n---\n'),
  );
  assert.deepEqual(result.errors, []);
  assert.ok(result.warnings.some((message) => /extra\.md has no registry entry/.test(message)));
});

test("an alias with an unknown provider is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/config/models.json", (m) => {
      m.aliases["gpt-strong"].provider = "mystery";
    }),
  );
  assertError(result, /alias gpt-strong: unknown provider "mystery"/);
});

test("an alias with an unknown tier is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/config/models.json", (m) => {
      m.aliases["gpt-strong"].tier = "ultra";
    }),
  );
  assertError(result, /alias gpt-strong: unknown tier "ultra"/);
});

test("an alias without a model id is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/config/models.json", (m) => {
      m.aliases["gpt-strong"].model = "";
    }),
  );
  assertError(result, /alias gpt-strong: model id is missing/);
});

test("a default variant that is not listed is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/config/models.json", (m) => {
      m.aliases["claude-economy"].defaultVariant = "low";
    }),
  );
  assertError(result, /alias claude-economy: defaultVariant "low" is not in variants/);
});

test("a provider that is both allowed and blocked is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/config/providers.json", (p) => {
      p.blocked.push("openai");
    }),
  );
  assertError(result, /provider "openai" is both allowed and blocked/);
});

test("models missing from the OpenCode list only produce warnings", () => {
  const result = validateMutated(() => {}, { knownModels: new Set(["openai/gpt-6.3-astra"]) });
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings.length, 6);
  assert.ok(result.warnings.every((message) => /is not listed by this OpenCode/.test(message)));
});

test("an inactive role covered by an inactive role is rejected", () => {
  const result = validateMutated((root) =>
    editJson(root, ".opencode/config/agents.json", (a) => {
      a.agents.analyst.coveredBy = "ui-ux";
    }),
  );
  assertError(result, /role analyst: coveredBy "ui-ux" is not an active role/);
});

test("a custom profile file loads and validates without code changes", () => {
  const repo = makeRepo();
  try {
    const hybrid = JSON.parse(
      readFileSync(join(repo.root, ".opencode/profiles/hybrid.json"), "utf8"),
    );
    const custom = {
      ...hybrid,
      id: "team-cheap",
      roles: Object.fromEntries(Object.keys(hybrid.roles).map((role) => [role, "gpt-economy"])),
    };
    writeFileSync(join(repo.root, ".opencode/profiles/team-cheap.json"), JSON.stringify(custom));
    const ctx = repo.ctx();
    const registry = loadRegistry(ctx);
    assert.deepEqual(validateRegistry(ctx, registry).errors, []);
    assert.ok(registry.profiles["team-cheap"]);
    const { settings } = resolveSettings(ctx);
    const resolution = resolveProfile({
      registry,
      settings,
      state: emptyState(),
      profileName: "team-cheap",
      now: NOW,
    });
    assert.ok(Object.values(resolution.roles).every((r) => r.alias === "gpt-economy"));
  } finally {
    repo.cleanup();
  }
});

const shipped = makeRepo();
const shippedRegistry = loadRegistry(shipped.ctx());
const shippedRoles = activeRoles(shippedRegistry);
const roleText = (role) =>
  readFileSync(join(shipped.root, ".opencode", "agents", `${role}.md`), "utf8");

function permission(role) {
  const lines = frontmatter(roleText(role)).split(/\r?\n/);
  const result = { edit: null, webfetch: null, bash: [] };
  let section = null;
  for (const line of lines) {
    const top = /^ {2}(\w+):\s*(\w+)?\s*$/.exec(line);
    if (top) {
      section = top[1];
      if (top[2] && section in result && section !== "bash") result[section] = top[2];
      continue;
    }
    const rule = /^ {4}"([^"]+)":\s*(\w+)\s*$/.exec(line);
    if (rule && section === "bash") result.bash.push([rule[1], rule[2]]);
  }
  return result;
}

function decide(role, command) {
  let decision = "ask";
  for (const [pattern, value] of permission(role).bash) {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    if (new RegExp(`^${escaped}$`).test(command)) decision = value;
  }
  return decision;
}

test("every active role file has a description and matches the registry mode", () => {
  for (const role of shippedRoles) {
    const front = frontmatter(roleText(role));
    assert.match(front, /^description:\s*".+"/m, role);
    assert.match(
      front,
      new RegExp(`^mode:\\s*${shippedRegistry.agents.agents[role].mode}\\s*$`, "m"),
      role,
    );
  }
});

test("read-only roles deny edits, deny the shell by default and never allow commit or push", () => {
  for (const role of ["reviewer", "security", "researcher"]) {
    const rules = permission(role);
    assert.equal(rules.edit, "deny", role);
    assert.equal(decide(role, "some-unlisted-command"), "deny", role);
    for (const command of [
      "git commit -m x",
      "git push origin main",
      "git push --force",
      "git add .",
    ]) {
      assert.equal(decide(role, command), "deny", `${role}: ${command}`);
    }
    for (const [pattern, value] of rules.bash) {
      if (/^git (push|commit|add|reset|clean)/.test(pattern))
        assert.equal(value, "deny", `${role}: ${pattern}`);
    }
  }
});

test("git-manager denies force push, history rewrite and discarding changes", () => {
  const denied = [
    "git push --force",
    "git push --force-with-lease origin main",
    "git push origin main --force",
    "git push -f origin main",
    "git push origin main -f",
    "git reset --hard HEAD~1",
    "git clean -fd",
    "git checkout -- src/a.js",
    "git restore src/a.js",
  ];
  for (const command of denied) assert.equal(decide("git-manager", command), "deny", command);
  assert.equal(decide("git-manager", "git push origin main"), "ask");
  assert.equal(decide("git-manager", "git commit -m x"), "ask");
  assert.equal(decide("git-manager", "git status"), "allow");
  assert.equal(permission("git-manager").edit, "deny");
});

test("implementation roles allow bounded project checks but keep shell commands non-default", () => {
  for (const role of ["developer", "frontend", "backend", "qa", "devops"]) {
    assert.equal(decide(role, "git --version"), "allow", role);
    assert.equal(decide(role, "node --test tests/a.test.mjs"), "allow", role);
    assert.equal(decide(role, "pnpm test"), "allow", role);
    assert.equal(decide(role, "pnpm run build"), "allow", role);
    assert.equal(decide(role, "npm test"), "allow", role);
    assert.equal(decide(role, "some-unlisted-command"), "ask", role);
    for (const command of [
      "git reset --hard HEAD",
      "git clean -fd",
      "git push --force origin main",
      "rm -rf .",
    ]) {
      assert.equal(decide(role, command), "deny", `${role}: ${command}`);
    }
  }
});

test("no role allows or asks for destructive shell commands", () => {
  const destructive = [
    "rm -rf /",
    "rm -rf node_modules",
    "rm -fr build",
    "git reset --hard",
    "git clean -fdx",
    "git push --force origin main",
    "git push -f",
    "rmdir /s /q build",
    "del /s /q build",
    "Remove-Item build -Recurse -Force",
  ];
  for (const role of shippedRoles) {
    for (const command of destructive)
      assert.equal(decide(role, command), "deny", `${role}: ${command}`);
  }
});

test("no role allows every shell command", () => {
  for (const role of shippedRoles) {
    const catchAll = permission(role).bash.find(([pattern]) => pattern === "*");
    assert.ok(catchAll, role);
    assert.notEqual(catchAll[1], "allow", role);
  }
});

test("the shipped role files never name a model", () => {
  for (const role of shippedRoles) {
    const text = roleText(role);
    assert.doesNotMatch(frontmatter(text), /^\s*(model|variant|small_model)\s*:/m, role);
    assert.doesNotMatch(text, /\b(openai|anthropic)\/[\w.-]+/, role);
  }
});

after(() => shipped.cleanup());

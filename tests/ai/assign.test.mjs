import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { resolveProfile } from "../../scripts/ai/lib/router.mjs";
import { withForwardedSettings } from "../../scripts/ai/lib/opencode.mjs";
import { emptyState } from "../../scripts/ai/lib/health.mjs";
import { editJson, load, makeRepo, NOW } from "./helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

function setup() {
  const repo = makeRepo();
  repos.push(repo);
  const lines = [];
  const io = { out: (l) => lines.push(l), err: (l) => lines.push(l) };
  const deps = {
    resolveLauncher: () => ({ ok: false, reason: "no launcher in this test" }),
    gitCheckIgnore: () => true,
    io,
  };
  const run = (args, env = {}) =>
    runCli(["--root", repo.root, ...args], { io, env: { ...process.env, ...env }, deps });
  return { repo, run, lines };
}

function resolveWith(repo, env = {}) {
  const ctx = repo.ctx(env);
  const { registry } = load(ctx);
  const { settings } = resolveSettings(ctx);
  return resolveProfile({
    registry,
    settings,
    state: emptyState(),
    now: NOW,
    knownModels: null,
    profileName: settings.profile,
  });
}

describe("manual model assignment", () => {
  test("assign pins a role to an allowed alias and reports it", async () => {
    const s = setup();
    assert.equal(await s.run(["assign", "developer", "gpt-strong"]), 0);
    const local = JSON.parse(readFileSync(join(s.repo.root, ".opencode", "local.json"), "utf8"));
    assert.deepEqual(local.roleOverrides, { developer: "gpt-strong" });
    const resolution = resolveWith(s.repo);
    assert.equal(resolution.roles.developer.alias, "gpt-strong");
    assert.equal(resolution.roles.developer.source, "override");
    assert.equal(resolution.roles.architect.source, "profile");
  });

  test("assign rejects an unknown role, an unknown alias and a provider the profile forbids", async () => {
    const s = setup();
    assert.equal(await s.run(["assign", "wizard", "gpt-strong"]), 2);
    assert.equal(await s.run(["assign", "developer", "nope"]), 2);
    assert.equal(await s.run(["use", "gpt-only"]), 0);
    assert.equal(await s.run(["assign", "developer", "claude-strong"]), 2);
  });

  test("assign --clear removes one role or all roles", async () => {
    const s = setup();
    await s.run(["assign", "developer", "gpt-strong"]);
    await s.run(["assign", "qa", "claude-standard"]);
    assert.equal(await s.run(["assign", "--clear", "developer"]), 0);
    let local = JSON.parse(readFileSync(join(s.repo.root, ".opencode", "local.json"), "utf8"));
    assert.deepEqual(local.roleOverrides, { qa: "claude-standard" });
    assert.equal(await s.run(["assign", "--clear"]), 0);
    local = JSON.parse(readFileSync(join(s.repo.root, ".opencode", "local.json"), "utf8"));
    assert.deepEqual(local.roleOverrides, {});
  });

  test("AI_ROLE_OVERRIDES assigns roles without touching local.json", () => {
    const s = setup();
    const resolution = resolveWith(s.repo, { AI_ROLE_OVERRIDES: "qa=claude-standard,bad=zzz" });
    assert.equal(resolution.roles.qa.alias, "claude-standard");
    assert.equal(resolution.roles.qa.source, "override");
  });

  test("an override to a provider that is down falls back like a profile choice", async () => {
    const s = setup();
    await s.run(["assign", "developer", "gpt-strong"]);
    await s.run(["provider", "disable", "gpt"]);
    const resolution = resolveWith(s.repo);
    assert.equal(resolution.roles.developer.provider, "claude");
    assert.equal(resolution.roles.developer.primary, false);
  });
});

describe("providers come from the registry, not from the code", () => {
  test("a provider added to providers.json can be disabled by name and by ENV", async () => {
    const s = setup();
    editJson(s.repo.root, ".opencode/config/providers.json", (data) => {
      data.providers.local = {
        opencode: "localai",
        family: "Local test provider",
        login: "opencode providers login localai",
        enabledEnv: "AI_LOCALAI_ENABLED",
      };
    });
    assert.equal(await s.run(["provider", "disable", "localai"]), 0);
    const local = JSON.parse(readFileSync(join(s.repo.root, ".opencode", "local.json"), "utf8"));
    assert.deepEqual(local.disabledProviders, ["local"]);
    const { settings } = resolveSettings(s.repo.ctx({ AI_LOCALAI_ENABLED: "0" }));
    assert.ok(settings.disabledProviders.includes("local"));
    assert.equal(await s.run(["provider", "enable", "local"]), 0);
  });
});

describe("settings migration and environment forwarding", () => {
  test("old openaiEnabled and anthropicEnabled flags in local.json still disable the provider", () => {
    const s = setup();
    writeFileSync(
      join(s.repo.root, ".opencode", "local.json"),
      JSON.stringify({ openaiEnabled: false, anthropicEnabled: true }),
    );
    const { settings } = resolveSettings(s.repo.ctx());
    assert.deepEqual(settings.disabledProviders, ["gpt"]);
  });

  test("use refuses a profile that conflicts with a manual assignment and changes nothing", async () => {
    const s = setup();
    assert.equal(await s.run(["assign", "developer", "claude-strong"]), 0);
    assert.equal(await s.run(["use", "gpt-only"]), 2);
    assert.ok(s.lines.some((l) => /assign --clear/.test(l)));
    const local = JSON.parse(readFileSync(join(s.repo.root, ".opencode", "local.json"), "utf8"));
    assert.equal(local.profile, undefined);
  });

  test("only manager settings are forwarded to WSL, never other variables", () => {
    const env = withForwardedSettings({
      AI_STATS: "1",
      AI_MAX_AGENTS: "3",
      AI_OPENAI_ENABLED: "0",
      AI_SECRET_KEY: "x",
      AI_OPENCODE_BIN: "C:\\x",
      OPENAI_API_KEY: "x",
      WSLENV: "FOO/p",
    });
    const names = env.WSLENV.split(":");
    assert.deepEqual(names.sort(), ["AI_MAX_AGENTS", "AI_OPENAI_ENABLED", "AI_STATS", "FOO/p"]);
  });

  test("a provider enabledEnv that is not an AI_<NAME>_ENABLED name is rejected", async () => {
    const s = setup();
    editJson(s.repo.root, ".opencode/config/providers.json", (data) => {
      data.providers.gpt.enabledEnv = "OPENAI_API_KEY";
    });
    assert.equal(await s.run(["validate"]), 1);
    assert.ok(s.lines.some((l) => /enabledEnv/.test(l)));
  });
});

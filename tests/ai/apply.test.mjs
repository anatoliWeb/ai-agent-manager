import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyConfiguration } from "../../scripts/ai/lib/apply.mjs";
import { readJson } from "../../scripts/ai/lib/fsutil.mjs";
import { MARKER } from "../../scripts/ai/lib/render.mjs";
import { readState, updateState } from "../../scripts/ai/lib/state.mjs";
import { editJson, load, makeRepo, NOW, openProvider } from "./helpers.mjs";

function withRepo(body) {
  return async () => {
    const repo = makeRepo();
    try {
      await body(repo);
    } finally {
      repo.cleanup();
    }
  };
}

const models = (config) => Object.values(config.agent).map((entry) => entry.model);

async function openClaude(repo, cls = "quota") {
  const ctx = repo.ctx();
  const { settings } = load(ctx);
  await updateState(ctx, (state) => {
    openProvider(state, "claude", cls, settings, NOW);
  });
}

test(
  "a fresh repository gets a marked overlay and a marked root default",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    const result = await applyConfiguration(ctx);
    assert.equal(result.ok, true);
    assert.equal(result.overlay.written, true);
    assert.equal(result.root.written, true);
    for (const path of [ctx.paths.overlay, ctx.paths.rootConfig]) {
      assert.ok(readFileSync(path, "utf8").includes(MARKER), path);
    }
    const state = readState(ctx);
    assert.equal(state.configuredProfile, "hybrid");
    assert.equal(state.effectiveProfile, "hybrid");
    assert.equal(state.lastSwitch, null);
    assert.equal(result.resolution.effectiveProfile, "hybrid");
    assert.deepEqual(result.warnings, []);
  }),
);

test(
  "the overlay and the root default agree when nothing is degraded",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    await applyConfiguration(ctx);
    assert.deepEqual(readJson(ctx.paths.overlay), readJson(ctx.paths.rootConfig));
  }),
);

test(
  "a second apply with nothing changed rewrites nothing",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    await applyConfiguration(ctx);
    const overlay = readFileSync(ctx.paths.overlay);
    const root = readFileSync(ctx.paths.rootConfig);
    for (let i = 0; i < 2; i += 1) {
      const again = await applyConfiguration(ctx);
      assert.deepEqual(again.overlay, { written: false, reason: "unchanged" });
      assert.deepEqual(again.root, { written: false, reason: "unchanged" });
    }
    assert.ok(readFileSync(ctx.paths.overlay).equals(overlay));
    assert.ok(readFileSync(ctx.paths.rootConfig).equals(root));
  }),
);

test(
  "a foreign root opencode.jsonc stays byte-identical",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    const foreign = '{\n  // my own file\n  "theme": "mine"\n}\n';
    writeFileSync(ctx.paths.rootConfig, foreign);
    const result = await applyConfiguration(ctx);
    assert.equal(result.ok, true);
    assert.equal(result.root.written, false);
    assert.match(result.root.reason, /foreign file/);
    assert.equal(readFileSync(ctx.paths.rootConfig, "utf8"), foreign);
    assert.equal(result.overlay.written, true);
  }),
);

test(
  "a foreign overlay is never overwritten and blocks the run because the limits cannot be enforced",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    writeFileSync(ctx.paths.overlay, "{}\n");
    const result = await applyConfiguration(ctx);
    assert.equal(result.ok, false);
    assert.match(result.errors.join(" "), /cannot be enforced/);
    assert.equal(readFileSync(ctx.paths.overlay, "utf8"), "{}\n");
    const forced = await applyConfiguration(ctx, { force: true });
    assert.equal(forced.ok, true);
    assert.equal(forced.overlay.written, false);
    assert.equal(readFileSync(ctx.paths.overlay, "utf8"), "{}\n");
  }),
);

test(
  "an invalid numeric setting stops apply before anything is written",
  withRepo(async (repo) => {
    const ctx = repo.ctx({ AI_MAX_RETRIES: "many" });
    const result = await applyConfiguration(ctx);
    assert.equal(result.ok, false);
    assert.match(result.errors.join(" "), /maxRetries/);
    assert.equal(existsSync(ctx.paths.overlay), false);
  }),
);

test(
  "writeRoot false leaves the tracked root file alone",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    const result = await applyConfiguration(ctx, { writeRoot: false });
    assert.equal(result.ok, true);
    assert.equal(result.root.written, false);
    assert.equal(existsSync(ctx.paths.rootConfig), false);
    assert.equal(result.overlay.written, true);
  }),
);

test(
  "with Claude open the overlay moves to GPT while the root default still describes hybrid",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    await applyConfiguration(ctx);
    const rootBefore = readFileSync(ctx.paths.rootConfig);
    await openClaude(repo);
    const result = await applyConfiguration(ctx);
    assert.equal(result.resolution.effectiveProfile, "gpt-only");
    assert.equal(result.resolution.configuredProfile, "hybrid");
    assert.equal(result.overlay.written, true);
    assert.ok(models(readJson(ctx.paths.overlay)).every((model) => model.startsWith("openai/")));
    assert.deepEqual(result.root, { written: false, reason: "unchanged" });
    assert.ok(readFileSync(ctx.paths.rootConfig).equals(rootBefore));
    const root = readJson(ctx.paths.rootConfig);
    assert.equal(root.agent.architect.model, "anthropic/claude-opus-5-5");
    assert.deepEqual(root.enabled_providers, ["openai", "anthropic"]);
  }),
);

test(
  "a change of the effective profile is recorded in state and in the log",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    await applyConfiguration(ctx);
    await openClaude(repo);
    await applyConfiguration(ctx);
    const state = readState(ctx);
    assert.equal(state.effectiveProfile, "gpt-only");
    assert.equal(state.configuredProfile, "hybrid");
    assert.equal(state.lastSwitch.from, "hybrid");
    assert.equal(state.lastSwitch.to, "gpt-only");
    assert.equal(state.lastSwitch.at, NOW);
    assert.match(state.lastSwitch.reason, /claude: open \(quota\)/);
    const events = readFileSync(ctx.paths.log, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const switched = events.filter((event) => event.event === "effective-profile-changed");
    assert.equal(switched.length, 1);
    assert.equal(switched[0].from, "hybrid");
    assert.equal(switched[0].to, "gpt-only");
  }),
);

test(
  "applying again in the degraded state does not log another switch",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    await applyConfiguration(ctx);
    await openClaude(repo);
    await applyConfiguration(ctx);
    const again = await applyConfiguration(ctx);
    assert.deepEqual(again.overlay, { written: false, reason: "unchanged" });
    const lines = readFileSync(ctx.paths.log, "utf8").trim().split("\n");
    assert.equal(lines.length, 1);
  }),
);

test(
  "after the cooldown the original assignment returns and the overlay matches the first one",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    await applyConfiguration(ctx);
    const original = readFileSync(ctx.paths.overlay);
    await openClaude(repo);
    await applyConfiguration(ctx);
    const later = repo.ctx({}, NOW + 300000);
    const result = await applyConfiguration(later);
    assert.equal(result.resolution.effectiveProfile, "hybrid");
    assert.equal(readState(ctx).lastSwitch.to, "hybrid");
    assert.ok(readFileSync(ctx.paths.overlay).equals(original));
  }),
);

test(
  "both providers open pause the work and keep the repository defaults",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    await applyConfiguration(ctx);
    const { settings } = load(ctx);
    await updateState(ctx, (state) => {
      openProvider(state, "claude", "quota", settings, NOW);
      openProvider(state, "gpt", "quota", settings, NOW);
    });
    const result = await applyConfiguration(ctx);
    assert.equal(result.resolution.effectiveProfile, "paused");
    assert.deepEqual(readJson(ctx.paths.overlay).agent, {});
    assert.equal(
      readJson(ctx.paths.rootConfig).agent.developer.model,
      "anthropic/claude-sonnet-5-5",
    );
  }),
);

test(
  "AI_PROFILE changes the overlay only",
  withRepo(async (repo) => {
    const ctx = repo.ctx({ AI_PROFILE: "gpt-only" });
    await applyConfiguration(ctx);
    assert.deepEqual(readJson(ctx.paths.overlay).enabled_providers, ["openai"]);
    assert.equal(readState(ctx).configuredProfile, "gpt-only");
    assert.deepEqual(readJson(ctx.paths.rootConfig).enabled_providers, ["openai", "anthropic"]);
  }),
);

test(
  "a provider disabled by environment keeps its models out of the overlay",
  withRepo(async (repo) => {
    const ctx = repo.ctx({ AI_ANTHROPIC_ENABLED: "0" });
    await applyConfiguration(ctx);
    const overlay = readJson(ctx.paths.overlay);
    assert.deepEqual(overlay.enabled_providers, ["openai"]);
    assert.ok(models(overlay).every((model) => model.startsWith("openai/")));
  }),
);

test(
  "an invalid registry returns the errors and writes nothing",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    rmSync(join(repo.root, ".opencode", "agents", "qa.md"));
    const result = await applyConfiguration(ctx);
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((message) => /role qa: role file .*qa\.md is missing/.test(message)),
    );
    assert.equal(existsSync(ctx.paths.overlay), false);
    assert.equal(existsSync(ctx.paths.rootConfig), false);
    assert.equal(existsSync(ctx.paths.state), false);
    assert.equal(existsSync(ctx.paths.log), false);
  }),
);

test(
  "force proceeds despite registry errors",
  withRepo(async (repo) => {
    const ctx = repo.ctx();
    editJson(repo.root, ".opencode/profiles/gpt-only.json", (profile) => {
      profile.id = "renamed";
    });
    assert.equal((await applyConfiguration(ctx)).ok, false);
    const forced = await applyConfiguration(ctx, { force: true });
    assert.equal(forced.ok, true);
    assert.equal(existsSync(ctx.paths.overlay), true);
    assert.equal(existsSync(ctx.paths.rootConfig), true);
  }),
);

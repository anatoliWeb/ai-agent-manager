import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, stripJsonc } from "../../scripts/ai/lib/fsutil.mjs";
import { emptyState } from "../../scripts/ai/lib/health.mjs";
import {
  buildOpenCodeConfig,
  isManaged,
  MARKER,
  removeManaged,
  renderJsonc,
  writeManaged,
} from "../../scripts/ai/lib/render.mjs";
import { resolveProfile } from "../../scripts/ai/lib/router.mjs";
import { editJson, load, makeRepo, NOW, PROFILES, stateWithOpen } from "./helpers.mjs";

const repo = makeRepo();
after(() => repo.cleanup());

const { registry, settings } = load(repo.ctx());
const ALLOWED_KEYS = [
  "$schema",
  "enabled_providers",
  "default_agent",
  "model",
  "small_model",
  "agent",
  "provider",
];

function build(
  profileName,
  { patch = {}, state = emptyState(), loaded = { registry, settings } } = {},
) {
  const effective = { ...loaded.settings, ...patch };
  const resolution = resolveProfile({
    registry: loaded.registry,
    settings: effective,
    state,
    profileName,
    now: NOW,
  });
  return buildOpenCodeConfig({ registry: loaded.registry, settings: effective, resolution });
}

for (const name of PROFILES) {
  test(`${name}: the configuration uses V1 keys only`, () => {
    const config = build(name);
    for (const key of Object.keys(config)) assert.ok(ALLOWED_KEYS.includes(key), key);
    for (const forbidden of ["agents", "permissions", "policies"]) {
      assert.ok(!(forbidden in config), forbidden);
    }
    assert.ok(!JSON.stringify(config).includes("#"));
    assert.ok(!("default_agent" in config), "the manager must not change the default agent");
    assert.ok(!("model" in config), "the manager must not change the default model");
    assert.equal(Object.keys(config.agent).length, 14);
  });
}

test("every agent has a separate model and variant field", () => {
  const config = build("hybrid");
  for (const [role, entry] of Object.entries(config.agent)) {
    assert.match(entry.model, /^(openai|anthropic)\/[\w.-]+$/, role);
    assert.ok(typeof entry.variant === "string" && entry.variant.length > 0, role);
    assert.deepEqual(Object.keys(entry).sort(), ["model", "variant"], role);
  }
  assert.deepEqual(config.agent.architect, { model: "anthropic/claude-opus-5-5", variant: "high" });
  assert.deepEqual(config.agent.backend, { model: "openai/gpt-6.1-terra", variant: "medium" });
});

test("the small model follows the provider of the primary role", () => {
  const small = (roles) => {
    const own = makeRepo();
    try {
      editJson(own.root, ".opencode/profiles/hybrid.json", (profile) => {
        Object.assign(profile.roles, roles);
      });
      return build("hybrid", { loaded: load(own.ctx()) }).small_model;
    } finally {
      own.cleanup();
    }
  };
  const gptEconomyRoles = { qa: "gpt-economy", documentation: "gpt-economy" };
  const unassigned = {
    qa: "gpt-standard",
    documentation: "gpt-standard",
    "git-manager": "gpt-standard",
    "openspec-manager": "gpt-standard",
  };
  assert.equal(small({ ...unassigned, qa: "gpt-mini" }), "openai/gpt-5.4-mini");
  assert.equal(small({ ...unassigned, ...gptEconomyRoles }), "openai/gpt-5.6-luna");
  assert.equal(
    small({ ...unassigned, documentation: "gpt-mini", qa: "gpt-economy" }),
    "openai/gpt-5.6-luna",
  );
  assert.equal(small(unassigned), undefined, "an economy role of the other provider is not used");
  assert.equal(build("claude-only").small_model, "anthropic/claude-haiku-5-5");
});

test("hybrid enables both providers, gpt-only only openai, claude-only only anthropic", () => {
  assert.deepEqual(build("hybrid").enabled_providers, ["openai", "anthropic"]);
  assert.deepEqual(build("gpt-only").enabled_providers, ["openai"]);
  assert.deepEqual(build("claude-only").enabled_providers, ["anthropic"]);
});

test("a provider disabled in settings is not enabled in the configuration", () => {
  assert.deepEqual(
    build("hybrid", { patch: { disabledProviders: ["claude"] } }).enabled_providers,
    ["openai"],
  );
});

test("blocked providers never appear in enabled providers or provider options", () => {
  for (const name of PROFILES) {
    const config = build(name);
    const used = [...config.enabled_providers, ...Object.keys(config.provider ?? {})];
    for (const blocked of registry.providers.blocked)
      assert.ok(!used.includes(blocked), `${name}: ${blocked}`);
    for (const entry of Object.values(config.agent)) {
      assert.doesNotMatch(entry.model, /^(openrouter|opencode|opencode-go|ollama)\//);
    }
  }
});

test("provider timeouts come from settings and are omitted without them", () => {
  const withTimeouts = { ...settings.openCode, providerTimeoutMs: 60000, chunkTimeoutMs: 30000 };
  const config = build("hybrid", { patch: { openCode: withTimeouts } });
  assert.deepEqual(config.provider.openai.options, { timeout: 60000, chunkTimeout: 30000 });
  assert.deepEqual(Object.keys(config.provider).sort(), ["anthropic", "openai"]);
  const onlyRequest = build("hybrid", {
    patch: { openCode: { ...withTimeouts, chunkTimeoutMs: 0 } },
  });
  assert.deepEqual(onlyRequest.provider.openai.options, { timeout: 60000 });
  const none = { ...withTimeouts, providerTimeoutMs: 0, chunkTimeoutMs: 0 };
  assert.ok(!("provider" in build("hybrid", { patch: { openCode: none } })));
});

test("with Claude open the overlay assigns only GPT models", () => {
  const config = build("hybrid", { state: stateWithOpen(settings, ["claude"]) });
  assert.ok(Object.values(config.agent).every((entry) => entry.model.startsWith("openai/")));
  assert.equal(config.agent.architect.model, "openai/gpt-6.3-astra");
});

test("a paused resolution writes no model assignments", () => {
  const config = build("hybrid", { state: stateWithOpen(settings, ["gpt", "claude"]) });
  assert.deepEqual(config.agent, {});
  assert.ok(!("model" in config));
  assert.ok(!("small_model" in config));
});

test("the rendered text starts with the marker and parses as JSONC", () => {
  const config = build("hybrid");
  const text = renderJsonc(config, "note for the test");
  assert.ok(text.startsWith(`// ${MARKER}`));
  assert.ok(text.includes("// note for the test"));
  assert.deepEqual(JSON.parse(stripJsonc(text)), config);
  assert.ok(text.endsWith("\n"));
});

test("writeManaged creates a marked file and a second write changes nothing", () => {
  const path = join(repo.root, "managed.jsonc");
  const config = build("hybrid");
  assert.equal(isManaged(path), null);
  assert.deepEqual(writeManaged(path, config, "note"), { written: true });
  assert.equal(isManaged(path), true);
  const first = readFileSync(path);
  assert.deepEqual(writeManaged(path, config, "note"), { written: false, reason: "unchanged" });
  assert.ok(readFileSync(path).equals(first));
  assert.deepEqual(readJson(path), config);
});

test("writeManaged rewrites a managed file when the content changes", () => {
  const path = join(repo.root, "changing.jsonc");
  writeManaged(path, build("hybrid"), "note");
  assert.deepEqual(writeManaged(path, build("gpt-only"), "note"), { written: true });
  assert.deepEqual(readJson(path).enabled_providers, ["openai"]);
});

test("writeManaged refuses to overwrite a foreign file", () => {
  const path = join(repo.root, "foreign.jsonc");
  const original = '{\n  "theme": "mine"\n}\n';
  writeFileSync(path, original);
  const result = writeManaged(path, build("hybrid"), "note");
  assert.equal(result.written, false);
  assert.match(result.reason, /foreign file/);
  assert.equal(readFileSync(path, "utf8"), original);
  assert.equal(isManaged(path), false);
});

test("removeManaged deletes only marked files", () => {
  const managed = join(repo.root, "to-remove.jsonc");
  const foreign = join(repo.root, "to-keep.jsonc");
  writeManaged(managed, build("hybrid"), "note");
  writeFileSync(foreign, "{}\n");
  assert.equal(removeManaged(managed), true);
  assert.equal(existsSync(managed), false);
  assert.equal(removeManaged(foreign), false);
  assert.equal(readFileSync(foreign, "utf8"), "{}\n");
  assert.equal(removeManaged(join(repo.root, "never-existed.jsonc")), false);
});

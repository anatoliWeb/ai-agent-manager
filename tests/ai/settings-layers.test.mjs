import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  resolveSettings,
  runtimeSettings,
  validateSettings,
} from "../../scripts/ai/lib/context.mjs";
import { resetOverrides, setOverride, settingRows } from "../../scripts/ai/lib/config-store.mjs";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { editJson, makeRepo } from "./helpers.mjs";

function localJson(repo) {
  return JSON.parse(readFileSync(`${repo.root}/.opencode/local.json`, "utf8"));
}

function cli(repo, env, argv) {
  const out = [];
  const err = [];
  const io = { out: (line) => out.push(line), err: (line) => err.push(line) };
  const run = runCli(["--root", repo.root, ...argv], { io, env, deps: {} });
  return run.then((code) => ({ code, out: out.join("\n"), err: err.join("\n") }));
}

describe("settings layers", () => {
  it("uses the built-in values when no file or variable says otherwise", () => {
    const repo = makeRepo();
    try {
      const { settings, details } = resolveSettings(repo.ctx());
      assert.equal(settings.stats.enabled, true);
      assert.equal(settings.web.enabled, false);
      assert.equal(settings.web.port, 8095);
      assert.equal(settings.web.host, "127.0.0.1");
      assert.equal(settings.web.autoPort, true);
      assert.equal(settings.language, "auto");
      assert.equal(details["stats.enabled"], "builtin");
      assert.ok(["defaults", "builtin"].includes(details["web.port"]));
    } finally {
      repo.cleanup();
    }
  });

  it("ignores the legacy stats.enabled placeholder of defaults.json", () => {
    const repo = makeRepo();
    try {
      editJson(repo.root, ".opencode/config/defaults.json", (data) => {
        data.stats = { ...data.stats, enabled: false };
      });
      assert.equal(resolveSettings(repo.ctx()).settings.stats.enabled, true);
    } finally {
      repo.cleanup();
    }
  });

  it("keeps the v0.1.0 order for existing keys: defaults, local file, environment", () => {
    const repo = makeRepo();
    try {
      writeFileSync(`${repo.root}/.opencode/local.json`, JSON.stringify({ maxAgents: 3 }));
      assert.equal(resolveSettings(repo.ctx()).settings.maxAgents, 3);
      const env = repo.ctx({ AI_MAX_AGENTS: "4" });
      const resolved = resolveSettings(env);
      assert.equal(resolved.settings.maxAgents, 4);
      assert.equal(resolved.details.maxAgents, "env AI_MAX_AGENTS");
    } finally {
      repo.cleanup();
    }
  });

  it("applies a user override over the environment and reports its source", () => {
    const repo = makeRepo();
    try {
      const ctx = repo.ctx({ AI_MAX_AGENTS: "4" });
      assert.deepEqual(setOverride(ctx, "maxAgents", "2"), {
        ok: true,
        key: "maxAgents",
        value: 2,
      });
      const resolved = resolveSettings(ctx);
      assert.equal(resolved.settings.maxAgents, 2);
      assert.equal(resolved.details.maxAgents, "override");
      assert.equal(runtimeSettings(ctx).maxAgents, 2);
      assert.equal(ctx.env.AI_MAX_AGENTS, "4");
    } finally {
      repo.cleanup();
    }
  });

  it("keeps the other keys of local.json when it writes an override", () => {
    const repo = makeRepo();
    try {
      writeFileSync(`${repo.root}/.opencode/local.json`, JSON.stringify({ profile: "gpt-only" }));
      setOverride(repo.ctx(), "web.port", 9001);
      const saved = localJson(repo);
      assert.equal(saved.profile, "gpt-only");
      assert.deepEqual(saved.overrides, { web: { port: 9001 } });
      assert.equal(resolveSettings(repo.ctx()).settings.profile, "gpt-only");
    } finally {
      repo.cleanup();
    }
  });

  it("rejects unknown keys and invalid values without writing anything", () => {
    const repo = makeRepo();
    try {
      for (const [key, value] of [
        ["web.host", "0.0.0.0"],
        ["disabledProviders", "claude"],
        ["maxAgents", "99"],
        ["maxAgents", "2.5"],
        ["stats.enabled", "maybe"],
        ["language", "fr"],
        ["web.port", "70000"],
        ["stats.maxMegabytes", ""],
      ]) {
        assert.equal(setOverride(repo.ctx(), key, value).ok, false, `${key}=${value}`);
      }
      assert.throws(() => localJson(repo));
    } finally {
      repo.cleanup();
    }
  });

  it("does not let an override enable a component that the environment switched off", () => {
    const repo = makeRepo();
    try {
      const ctx = repo.ctx({ AI_STATS: "0", AI_WEB_ENABLED: "0" });
      const stats = setOverride(ctx, "stats.enabled", "true");
      const web = setOverride(ctx, "web.enabled", "true");
      assert.equal(stats.ok, false);
      assert.equal(web.ok, false);
      assert.match(stats.error, /locked off by env AI_STATS=0/);
      const { settings, locks } = resolveSettings(ctx);
      assert.equal(settings.stats.enabled, false);
      assert.equal(settings.web.enabled, false);
      assert.deepEqual(Object.keys(locks).sort(), ["stats.enabled", "web.enabled"]);
    } finally {
      repo.cleanup();
    }
  });

  it("ignores a stored override that tries to bypass a lock", () => {
    const repo = makeRepo();
    try {
      writeFileSync(
        `${repo.root}/.opencode/local.json`,
        JSON.stringify({ overrides: { stats: { enabled: true } } }),
      );
      const resolved = resolveSettings(repo.ctx({ AI_STATS: "0" }));
      assert.equal(resolved.settings.stats.enabled, false);
      assert.equal(resolved.locks["stats.enabled"], "env AI_STATS=0");
    } finally {
      repo.cleanup();
    }
  });

  it("lets an override or AI_STATS=0 turn statistics off but keeps ENV=1 from being locked", () => {
    const repo = makeRepo();
    try {
      assert.equal(setOverride(repo.ctx({ AI_STATS: "1" }), "stats.enabled", "false").ok, true);
      assert.equal(resolveSettings(repo.ctx({ AI_STATS: "1" })).settings.stats.enabled, false);
      assert.deepEqual(resolveSettings(repo.ctx({ AI_STATS: "1" })).locks, {});
    } finally {
      repo.cleanup();
    }
  });

  it("ignores an invalid stored override and falls back to the lower layer", () => {
    const repo = makeRepo();
    try {
      writeFileSync(
        `${repo.root}/.opencode/local.json`,
        JSON.stringify({ overrides: { maxAgents: 99, web: { port: "abc" } } }),
      );
      const { settings, details } = resolveSettings(repo.ctx());
      assert.equal(settings.maxAgents, 5);
      assert.equal(details.maxAgents, "defaults");
      assert.equal(runtimeSettings(repo.ctx()).web.port, 8095);
    } finally {
      repo.cleanup();
    }
  });

  it("resets one override or all of them", () => {
    const repo = makeRepo();
    try {
      setOverride(repo.ctx(), "maxAgents", 2);
      setOverride(repo.ctx(), "web.port", 9001);
      assert.deepEqual(resetOverrides(repo.ctx(), ["maxAgents"]).removed, ["maxAgents"]);
      assert.deepEqual(localJson(repo).overrides, { web: { port: 9001 } });
      assert.deepEqual(resetOverrides(repo.ctx(), []).removed, ["web.port"]);
      assert.deepEqual(localJson(repo).overrides, {});
      assert.equal(resolveSettings(repo.ctx()).settings.maxAgents, 5);
    } finally {
      repo.cleanup();
    }
  });

  it("lists every settable key with its source", () => {
    const repo = makeRepo();
    try {
      const rows = settingRows(repo.ctx({ AI_WEB_PORT: "8200" }));
      const port = rows.find((row) => row.key === "web.port");
      assert.equal(port.value, 8200);
      assert.equal(port.source, "env AI_WEB_PORT");
      const host = rows.find((row) => row.key === "web.host");
      assert.equal(host.editable, false);
      assert.ok(rows.length >= 14);
    } finally {
      repo.cleanup();
    }
  });

  it("validates the web settings and refuses a non-loopback host", () => {
    const repo = makeRepo();
    try {
      const bad = validateSettings(resolveSettings(repo.ctx({ AI_WEB_HOST: "0.0.0.0" })).settings);
      assert.ok(bad.errors.some((message) => message.includes("web.host")));
      const ok = validateSettings(resolveSettings(repo.ctx()).settings);
      assert.deepEqual(ok.errors, []);
    } finally {
      repo.cleanup();
    }
  });
});

describe("config command", () => {
  it("lists, sets, gets and resets with confirmation", async () => {
    const repo = makeRepo();
    try {
      const list = await cli(repo, {}, ["config", "list"]);
      assert.equal(list.code, 0);
      assert.match(list.out, /stats\.enabled\s+true\s+builtin/);

      const set = await cli(repo, {}, ["config", "set", "maxAgents", "3"]);
      assert.equal(set.code, 0);
      assert.match(set.out, /saved override maxAgents = 3/);

      const get = await cli(repo, {}, ["config", "get", "maxAgents"]);
      assert.match(get.out, /maxAgents = 3 \(override\)/);

      const refused = await cli(repo, {}, ["config", "reset", "--all"]);
      assert.equal(refused.code, 2);
      assert.equal((await cli(repo, {}, ["config", "reset", "--all", "--yes"])).code, 0);
      assert.match((await cli(repo, {}, ["config", "get", "maxAgents"])).out, /5 \(defaults\)/);

      const bad = await cli(repo, {}, ["config", "set", "web.host", "0.0.0.0"]);
      assert.equal(bad.code, 2);
    } finally {
      repo.cleanup();
    }
  });

  it("prints Ukrainian text when AI_LANG=uk and keeps --json machine readable", async () => {
    const repo = makeRepo();
    try {
      const uk = await cli(repo, { AI_LANG: "uk" }, ["config", "list"]);
      assert.match(uk.out, /ключ\s+значення\s+джерело/);
      const json = await cli(repo, { AI_LANG: "uk" }, ["--json", "config", "list"]);
      const data = JSON.parse(json.out);
      assert.equal(data.ok, true);
      assert.ok(data.settings.some((row) => row.key === "stats.enabled"));
    } finally {
      repo.cleanup();
    }
  });
});

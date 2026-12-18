import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename } from "node:path";
import { test } from "node:test";
import { modelsData, providersData } from "../../scripts/ai/lib/cli/inspect.mjs";
import { resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { readLeases, readSlots, registerAgent, acquireLease } from "../../scripts/ai/lib/slots.mjs";
import { recordUsage } from "../../scripts/ai/lib/stats.mjs";
import { makeRepo, NOW } from "./helpers.mjs";
import { fakeOpenCode, get, offlineLauncher, openPanel, panelDeps, post } from "./web-helpers.mjs";

async function withPanel(options, run) {
  const repo = makeRepo();
  const panel = await openPanel(repo, options);
  try {
    await run(panel, repo);
  } finally {
    await panel.close();
    repo.cleanup();
  }
}

const localFile = (repo) => JSON.parse(readFileSync(`${repo.root}/.opencode/local.json`, "utf8"));

test("every read endpoint answers with real data and no secret", async () => {
  const secrets = {
    AI_FAKE_API_KEY: "sk-test-AAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    AI_OPENAI_API_KEY: "key-value-1234567890",
    OPENAI_API_KEY: "openai-secret-value-xyz",
    ANTHROPIC_API_KEY: "anthropic-secret-value-xyz",
    AI_ACCESS_TOKEN: "token-secret-value-xyz",
    OPENCODE_SERVER_PASSWORD: "server-password-value-xyz",
  };
  await withPanel({ env: secrets }, async (panel, repo) => {
    await recordUsage(panel.ctx, {
      kind: "message",
      provider: "gpt",
      model: "gpt-5",
      agent: "developer",
      tokens: { input: 10, output: 5 },
    });
    await registerAgent(panel.ctx, { sessionId: "ses_1", agent: "developer" });
    const paths = [
      "/health",
      "/overview",
      "/opencode",
      "/agents",
      "/profiles",
      "/stats",
      "/stats/export?format=json",
      "/stats/export?format=csv",
      "/slots",
      "/settings",
    ];
    for (const path of paths) {
      const response = await get(panel, path);
      assert.equal(response.status, 200, path);
      for (const value of Object.values(secrets)) assert.ok(!response.text.includes(value), path);
      assert.ok(!response.text.includes(panel.token), path);
      assert.ok(!response.text.includes(homedir()), path);
      assert.ok(!response.text.includes(repo.root), path);
    }
    const overview = (await get(panel, "/overview")).json();
    assert.deepEqual(overview.project, { name: basename(repo.root) });
    assert.equal(overview.agents.max, 5);
    assert.equal(overview.agents.active, 1);
    assert.equal(overview.profile.configured, "hybrid");
    assert.equal(overview.mode, "lite");
    assert.ok(overview.providers.length >= 2);
    assert.equal(overview.stats.available, true);
    assert.equal(overview.stats.totals.messages, 1);
    assert.equal(typeof overview.version, "string");
  });
});

test("OpenCode data comes from the injected helpers and is cached for 60 seconds", async () => {
  const calls = { count: 0 };
  let clock = 1_000_000;
  const deps = panelDeps({ ...fakeOpenCode(calls), now: () => clock });
  await withPanel({ deps }, async (panel) => {
    const first = (await get(panel, "/opencode")).json();
    assert.equal(first.providers.available, true);
    assert.equal(first.providers.items.find((item) => item.key === "gpt").loggedIn, true);
    assert.equal(first.providers.items.find((item) => item.key === "claude").loggedIn, false);
    assert.equal(first.models.available, true);
    assert.ok(
      first.models.items.some(
        (item) => item.model === "openai/gpt-6.3-astra" && item.listed === true,
      ),
    );
    await get(panel, "/opencode");
    assert.equal(calls.count, 1);
    clock += 59_000;
    await get(panel, "/opencode");
    assert.equal(calls.count, 1);
    clock += 2_000;
    await get(panel, "/opencode");
    assert.equal(calls.count, 2);
  });
});

test("an unreachable OpenCode is reported as not available with a reason", async () => {
  const repo = makeRepo();
  const deps = panelDeps({
    queryOpenCode: async (ctx) => {
      throw new Error(`cannot start ${ctx.root}`);
    },
  });
  const panel = await openPanel(repo, { deps });
  try {
    const data = (await get(panel, "/opencode")).json();
    assert.equal(data.providers.available, false);
    assert.equal(data.models.available, false);
    assert.match(data.providers.reason, /cannot start <project>/);
    assert.ok(!JSON.stringify(data).includes(repo.root));
  } finally {
    await panel.close();
    repo.cleanup();
  }
});

test("a launcher that is not found gives available false", async () => {
  await withPanel(
    {
      deps: panelDeps({
        queryOpenCode: async (ctx) => {
          const deps = { resolveLauncher: offlineLauncher };
          return {
            providers: providersData(ctx, { check: true, deps }),
            models: modelsData(ctx, { check: true, deps }),
          };
        },
      }),
    },
    async (panel) => {
      const data = (await get(panel, "/opencode")).json();
      assert.deepEqual(data.providers, {
        available: false,
        reason: "opencode was not found in PATH",
      });
      assert.equal(data.models.available, false);
    },
  );
});

test("agents lists real roles, fallbacks and only models the profile allows", async () => {
  await withPanel({}, async (panel) => {
    assert.equal((await post(panel, "/profiles/use", { name: "gpt-only" })).status, 200);
    const data = (await get(panel, "/agents")).json();
    assert.equal(data.profile, "gpt-only");
    const developer = data.active.find((role) => role.id === "developer");
    assert.ok(developer.assigned);
    assert.equal(developer.effective.state, "ok");
    assert.ok(data.allowed.length > 0);
    assert.ok(data.allowed.every((item) => item.provider === "gpt"));
    assert.ok(Array.isArray(developer.fallback));
    assert.ok(data.inactive.length >= 0);
  });
});

test("manual assignment uses the CLI validation", async () => {
  await withPanel({}, async (panel, repo) => {
    await post(panel, "/profiles/use", { name: "gpt-only" });
    const before = (await get(panel, "/agents")).json();
    const claudeAlias = "claude-strong";
    const gptAlias = before.allowed[0].alias;
    const refused = await post(panel, "/agents/assign", { role: "developer", alias: claudeAlias });
    assert.equal(refused.status, 400);
    assert.match(JSON.stringify(refused.json()), /does not allow/);
    assert.equal(localFile(repo).roleOverrides, undefined);
    const unknownRole = await post(panel, "/agents/assign", { role: "nobody", alias: gptAlias });
    assert.equal(unknownRole.status, 400);
    const accepted = await post(panel, "/agents/assign", { role: "developer", alias: gptAlias });
    assert.equal(accepted.status, 200);
    assert.equal(localFile(repo).roleOverrides.developer, gptAlias);
    const after = (await get(panel, "/agents")).json();
    assert.equal(after.active.find((role) => role.id === "developer").manual, gptAlias);
    const cleared = await post(panel, "/agents/assign", { role: "developer", clear: true });
    assert.equal(cleared.status, 200);
    assert.deepEqual(localFile(repo).roleOverrides, {});
  });
});

test("an environment variable that wins is reported", async () => {
  await withPanel(
    {
      env: {
        AI_PROFILE: "economy",
        AI_ROLE_OVERRIDES: "developer=gpt-economy",
        AI_DISABLED_PROVIDERS: "claude",
      },
    },
    async (panel) => {
      const profiles = (await get(panel, "/profiles")).json();
      assert.equal(profiles.configured, "economy");
      assert.deepEqual(profiles.lockedBy, {
        profile: "AI_PROFILE",
        providers: "AI_DISABLED_PROVIDERS",
      });
      assert.equal((await get(panel, "/agents")).json().lockedBy, "AI_ROLE_OVERRIDES");
      const switched = await post(panel, "/profiles/use", { name: "quality" });
      assert.equal(switched.status, 200);
      assert.match(JSON.stringify(switched.json().warnings), /AI_PROFILE/);
      assert.equal(resolveSettings(panel.ctx).settings.profile, "economy");
    },
  );
});

test("profile switching validates the name", async () => {
  await withPanel({}, async (panel, repo) => {
    assert.equal((await post(panel, "/profiles/use", { name: "missing" })).status, 400);
    assert.equal((await post(panel, "/profiles/use", {})).status, 400);
    assert.equal((await post(panel, "/profiles/use", { name: "../x" })).status, 400);
    assert.equal((await post(panel, "/profiles/use", { name: "claude-only" })).status, 200);
    assert.equal(localFile(repo).profile, "claude-only");
  });
});

test("the panel cannot widen provider permissions", async () => {
  await withPanel({ env: { AI_DISABLED_PROVIDERS: "gpt" } }, async (panel) => {
    assert.ok(resolveSettings(panel.ctx).settings.disabledProviders.includes("gpt"));
    const enable = await post(panel, "/providers/set", { action: "enable", name: "gpt" });
    assert.equal(enable.status, 200);
    assert.ok(resolveSettings(panel.ctx).settings.disabledProviders.includes("gpt"));
    const providers = (await get(panel, "/profiles")).json().providers;
    assert.equal(providers.find((item) => item.key === "gpt").enabled, false);
    assert.equal(
      (await post(panel, "/providers/set", { action: "enable", name: "unknown" })).status,
      400,
    );
    assert.equal(
      (await post(panel, "/providers/set", { action: "delete", name: "gpt" })).status,
      400,
    );
  });
  await withPanel({ env: { AI_OPENAI_ENABLED: "0" } }, async (panel) => {
    const response = await post(panel, "/providers/set", { action: "enable", name: "gpt" });
    assert.equal(response.status, 200);
    assert.ok(resolveSettings(panel.ctx).settings.disabledProviders.includes("gpt"));
    const provider = (await get(panel, "/profiles"))
      .json()
      .providers.find((item) => item.key === "gpt");
    assert.equal(provider.lockedBy, "AI_OPENAI_ENABLED");
  });
  await withPanel({}, async (panel) => {
    assert.equal(
      (await post(panel, "/providers/set", { action: "disable", name: "claude" })).status,
      200,
    );
    assert.ok(resolveSettings(panel.ctx).settings.disabledProviders.includes("claude"));
    assert.equal(
      (await post(panel, "/providers/set", { action: "enable", name: "claude" })).status,
      200,
    );
    assert.ok(!resolveSettings(panel.ctx).settings.disabledProviders.includes("claude"));
  });
});

test("settings accept only the whitelist and validate the range", async () => {
  await withPanel({}, async (panel, repo) => {
    const rows = (await get(panel, "/settings")).json();
    const keys = rows.rows.map((row) => row.key);
    assert.ok(keys.includes("maxAgents") && keys.includes("web.port") && keys.includes("web.host"));
    assert.equal(rows.rows.find((row) => row.key === "web.host").editable, false);
    assert.equal(rows.schema.maxAgents.max, 10);
    for (const key of [
      "web.host",
      "profile",
      "disabledProviders",
      "openCode.bin",
      "__proto__",
      "stats",
    ]) {
      const response = await post(panel, "/settings/set", { key, value: "x" });
      assert.equal(response.status, 400, key);
    }
    assert.equal(resolveSettings(panel.ctx).settings.web.host, "127.0.0.1");
    assert.equal((await post(panel, "/settings/set", { key: "maxAgents", value: 99 })).status, 400);
    assert.equal(
      (await post(panel, "/settings/set", { key: "maxAgents", value: { a: 1 } })).status,
      400,
    );
    const saved = await post(panel, "/settings/set", { key: "maxAgents", value: 3 });
    assert.equal(saved.status, 200);
    assert.equal(saved.json().restartNeeded, false);
    assert.equal(localFile(repo).overrides.maxAgents, 3);
    assert.equal(resolveSettings(panel.ctx).settings.maxAgents, 3);
    const web = await post(panel, "/settings/set", { key: "web.autoPort", value: false });
    assert.equal(web.json().restartNeeded, true);
    const reverted = await post(panel, "/settings/reset", { key: "maxAgents" });
    assert.equal(reverted.status, 200);
    assert.deepEqual(reverted.json().removed, ["maxAgents"]);
    assert.equal(resolveSettings(panel.ctx).settings.maxAgents, 5);
    assert.equal((await post(panel, "/settings/reset", { key: "profile" })).status, 400);
  });
});

test("a lock from the environment cannot be bypassed", async () => {
  await withPanel({ env: { AI_STATS: "0", AI_MAX_AGENTS: "2" } }, async (panel, repo) => {
    const rows = (await get(panel, "/settings")).json().rows;
    const stats = rows.find((row) => row.key === "stats.enabled");
    assert.match(stats.lock, /AI_STATS/);
    assert.equal(stats.value, false);
    const enable = await post(panel, "/settings/set", { key: "stats.enabled", value: true });
    assert.equal(enable.status, 409);
    assert.match(enable.json().error, /locked/);
    assert.equal(resolveSettings(panel.ctx).settings.stats.enabled, false);
    const disable = await post(panel, "/settings/set", { key: "stats.enabled", value: false });
    assert.equal(disable.status, 200);
    const max = rows.find((row) => row.key === "maxAgents");
    assert.equal(max.source, "env AI_MAX_AGENTS");
    await post(panel, "/settings/set", { key: "maxAgents", value: 4 });
    assert.equal(resolveSettings(panel.ctx).settings.maxAgents, 4);
    assert.equal(localFile(repo).overrides.maxAgents, 4);
  });
  await withPanel({ env: { AI_WEB_ENABLED: "0" } }, async (panel) => {
    const response = await post(panel, "/settings/set", { key: "web.enabled", value: "true" });
    assert.equal(response.status, 409);
  });
});

test("resetting every override needs a confirmation", async () => {
  await withPanel({}, async (panel, repo) => {
    await post(panel, "/settings/set", { key: "maxAgents", value: 2 });
    await post(panel, "/settings/set", { key: "language", value: "uk" });
    const unconfirmed = await post(panel, "/settings/reset", {});
    assert.equal(unconfirmed.status, 400);
    assert.equal(unconfirmed.json().confirmRequired, true);
    assert.equal(localFile(repo).overrides.maxAgents, 2);
    const confirmed = await post(panel, "/settings/reset", { confirm: "yes" });
    assert.equal(confirmed.status, 200);
    assert.deepEqual(confirmed.json().removed.sort(), ["language", "maxAgents"]);
  });
});

test("statistics: views, filters, groups, export and clear with confirmation", async () => {
  await withPanel({}, async (panel) => {
    const at = NOW - 3_600_000;
    for (const record of [
      { provider: "gpt", model: "gpt-5", agent: "developer", tokens: { input: 100, output: 20 } },
      { provider: "gpt", model: "gpt-5", agent: "reviewer", tokens: { input: 50, output: 10 } },
      { provider: "claude", model: "opus", agent: "developer", tokens: { input: 7, output: 3 } },
    ]) {
      await recordUsage(panel.ctx, { kind: "message", at, ...record });
    }
    await recordUsage(panel.ctx, {
      kind: "retry",
      at,
      provider: "gpt",
      model: "gpt-5",
      attempt: 1,
    });
    const byModel = (await get(panel, "/stats?since=7d&by=model")).json();
    assert.equal(byModel.enabled, true);
    assert.equal(byModel.matched, 4);
    assert.equal(byModel.rows.find((row) => row.key === "gpt-5").input, 150);
    assert.equal(byModel.rows.find((row) => row.key === "gpt-5").reasoning, null);
    assert.ok(byModel.groups.includes("task"));
    assert.deepEqual(byModel.options.provider, ["claude", "gpt"]);
    const filtered = (await get(panel, "/stats?by=agent&provider=gpt")).json();
    assert.equal(filtered.matched, 3);
    assert.deepEqual(filtered.rows.map((row) => row.key).sort(), [
      "developer",
      "reviewer",
      "unknown",
    ]);
    assert.equal((await get(panel, "/stats?by=nothing")).status, 400);
    assert.equal((await get(panel, "/stats?since=yesterday")).status, 400);
    const empty = (await get(panel, "/stats?since=1m")).json();
    assert.equal(empty.matched, 0);

    const csv = await get(panel, "/stats/export?format=csv&by=provider");
    assert.match(csv.headers["content-type"], /^text\/csv/);
    assert.match(csv.headers["content-disposition"], /attachment; filename="statistics\.csv"/);
    assert.match(csv.text, /^key,messages,input,output/);
    const json = await get(panel, "/stats/export?format=json&by=provider");
    assert.match(json.headers["content-type"], /^application\/json/);
    assert.equal(JSON.parse(json.text).meta.by, "provider");

    const refused = await post(panel, "/stats/clear", {});
    assert.equal(refused.status, 400);
    assert.equal((await post(panel, "/stats/clear", { confirm: "true" })).status, 400);
    assert.ok(existsSync(panel.ctx.paths.stats));
    const cleared = await post(panel, "/stats/clear", { confirm: "yes" });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json().cleared, true);
    assert.equal(existsSync(panel.ctx.paths.stats), false);
  });
});

test("statistics switched off by the environment are reported as locked", async () => {
  await withPanel({ env: { AI_STATS: "0" } }, async (panel) => {
    const data = (await get(panel, "/stats")).json();
    assert.equal(data.enabled, false);
    assert.match(data.lockedBy, /AI_STATS/);
    const overview = (await get(panel, "/overview")).json();
    assert.equal(overview.stats.enabled, false);
  });
});

test("slots, queue and leases are read-only data; clearing needs a confirmation", async () => {
  await withPanel({}, async (panel) => {
    await registerAgent(panel.ctx, { sessionId: "ses_busy", agent: "developer", root: true });
    await acquireLease(panel.ctx, { sessionId: "ses_busy", agent: "developer", file: "src/a.txt" });
    const data = (await get(panel, "/slots")).json();
    assert.equal(data.limit, 5);
    assert.equal(data.active.length, 1);
    assert.equal(data.active[0].agent, "developer");
    assert.deepEqual(
      data.leases.map((lease) => lease.key),
      ["src/a.txt"],
    );
    assert.ok(!JSON.stringify(data).includes(panel.ctx.root));
    assert.equal(data.session, null);
    assert.deepEqual(data.blocks.providers, []);

    const refused = await post(panel, "/slots/clear", {});
    assert.equal(refused.status, 400);
    assert.equal((await readSlots(panel.ctx)).active.length, 1);
    assert.equal((await readLeases(panel.ctx)).length, 1);
    const cleared = await post(panel, "/slots/clear", { confirm: "yes" });
    assert.equal(cleared.status, 200);
    assert.deepEqual(cleared.json().removed, { active: 1, queue: 0, leases: 1 });
    assert.equal((await readSlots(panel.ctx)).active.length, 0);
  });
});

test("writes are applied one after another", async () => {
  await withPanel({}, async (panel, repo) => {
    const keys = [
      ["maxAgents", 2],
      ["agentQueueSeconds", 10],
      ["leaseSeconds", 30],
      ["stats.retentionDays", 9],
      ["autoRecovery", false],
    ];
    const results = await Promise.all(
      keys.map(([key, value]) => post(panel, "/settings/set", { key, value })),
    );
    assert.deepEqual(
      results.map((response) => response.status),
      [200, 200, 200, 200, 200],
    );
    const stored = localFile(repo).overrides;
    assert.equal(stored.maxAgents, 2);
    assert.equal(stored.agentQueueSeconds, 10);
    assert.equal(stored.leaseSeconds, 30);
    assert.equal(stored.stats.retentionDays, 9);
    assert.equal(stored.autoRecovery, false);
  });
});

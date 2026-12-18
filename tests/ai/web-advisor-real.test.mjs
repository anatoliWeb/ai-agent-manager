import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { recordOutcome } from "../../scripts/ai/lib/outcomes.mjs";
import { registerAgent } from "../../scripts/ai/lib/slots.mjs";
import { recordUsage } from "../../scripts/ai/lib/stats.mjs";
import { makeRepo, NOW } from "./helpers.mjs";
import { get, openPanel, panelDeps, post } from "./web-helpers.mjs";

const MODELS = [
  "anthropic/claude-sonnet-5-5",
  "anthropic/claude-opus-5-5",
  "anthropic/claude-haiku-5-5",
  "openai/gpt-6.1-terra",
  "openai/gpt-6.3-astra",
  "openai/gpt-5.4-mini",
];

async function seed(ctx, prefix, provider, model, tokens, durationMs) {
  for (let index = 0; index < 6; index += 1) {
    const task = `${prefix}-${index}`;
    const at = NOW - (index + 1) * 3_600_000;
    await recordUsage(ctx, {
      kind: "message",
      at,
      provider,
      model,
      agent: "developer",
      task,
      tokens: { input: tokens, output: 100 },
      durationMs,
    });
    await recordOutcome(ctx, { kind: "task-start", task, at: at - 1000 });
    await recordOutcome(ctx, { kind: "task-result", task, result: "accepted", at: at + 1000 });
  }
}

async function withRealAdvisor(run) {
  const repo = makeRepo();
  const deps = panelDeps({
    resolveLauncher: () => ({
      ok: true,
      mode: "native",
      command: "fake",
      prefix: [],
      source: "fake",
    }),
    openCodeModels: async () => ({ models: MODELS }),
    listAdvisorModels: async () => ({ known: new Set(MODELS) }),

    runModel: async () => ({ text: "{}" }),
  });
  const panel = await openPanel(repo, { env: { AI_ADVISOR_ENABLED: "1" }, deps });
  try {
    await seed(panel.ctx, "cur", "anthropic", "claude-sonnet-5-5", 1000, 8000);
    await seed(panel.ctx, "alt", "openai", "gpt-6.1-terra", 500, 4000);
    await run(panel, repo);
  } finally {
    await panel.close();
    repo.cleanup();
  }
}

const localFile = (repo) => {
  const path = join(repo.root, ".opencode", "local.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
};

test("real advisor module: status, models, recommendations, proposal, preview", async () => {
  await withRealAdvisor(async (panel) => {
    const status = (await get(panel, "/advisor/status")).json();
    assert.equal(status.enabled, true);
    assert.equal(status.available, true);
    assert.equal(status.activeAgents.agents, 0);

    const models = (await get(panel, "/advisor/models")).json();
    assert.equal(models.openCodeAvailable, true);
    assert.ok(models.models.some((item) => item.id === "openai/gpt-6.3-astra"));
    assert.ok(models.models.every((item) => item.available));

    const recommendations = (await get(panel, "/advisor/recommendations?minSample=5")).json();
    assert.equal(recommendations.status, "ok");
    assert.equal(recommendations.recommendations[0].proposed.alias, "gpt-standard");

    const created = (await post(panel, "/advisor/propose", {})).json();
    assert.equal(created.status, "ok");
    assert.match(created.proposal.id, /^adv-\d{8}T\d{6}Z-[0-9a-f]{4}$/);
    const id = created.proposal.id;

    const list = (await get(panel, "/advisor/proposals")).json();
    assert.equal(list.proposals[0].id, id);
    assert.equal(list.proposals[0].status, "pending");
    assert.equal(typeof list.proposals[0].changes, "number");

    const preview = (await get(panel, `/advisor/proposals/${id}/preview`)).json();
    assert.equal(preview.canApply, true);
    assert.deepEqual(preview.affects, ["developer"]);
    assert.equal(preview.changes[0].from.alias, "claude-standard");
    assert.equal(preview.changes[0].to.alias, "gpt-standard");
    assert.equal(preview.activeAgents.agents, 0);
  });
});

test("real advisor module: apply needs a confirmation, conflicts with active agents, then rolls back", async () => {
  await withRealAdvisor(async (panel, repo) => {
    const { proposal } = (await post(panel, "/advisor/propose", {})).json();
    const url = `/advisor/proposals/${proposal.id}`;
    assert.equal((await post(panel, `${url}/apply`, {})).status, 400);
    assert.equal(localFile(repo).roleOverrides, undefined);

    await registerAgent(panel.ctx, { sessionId: "ses_busy", agent: "developer", root: true });
    const conflict = await post(panel, `${url}/apply`, { confirm: "yes" });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json().code, "active-agents");
    assert.equal(localFile(repo).roleOverrides, undefined);

    const applied = await post(panel, `${url}/apply`, { confirm: "yes", allowActive: true });
    assert.equal(applied.status, 200, applied.text);
    assert.equal(applied.json().status, "applied");
    assert.match(applied.json().backup, /^advisor-\d{8}T\d{6}Z$/);
    assert.equal(applied.json().runningSessionsKeepModel, true);
    assert.equal(localFile(repo).roleOverrides.developer, "gpt-standard");
    assert.ok(!applied.text.includes(repo.root));

    const again = await post(panel, `${url}/apply`, { confirm: "yes", allowActive: true });
    assert.equal(again.status, 409);
    assert.equal(again.json().code, "already-applied");

    assert.equal((await post(panel, `${url}/rollback`, {})).status, 400);
    const rolled = await post(panel, `${url}/rollback`, { confirm: "yes" });
    assert.equal(rolled.status, 200, rolled.text);
    assert.equal(rolled.json().status, "rolled-back");
    assert.equal(localFile(repo).roleOverrides.developer, undefined);
    assert.equal(
      (await get(panel, "/advisor/proposals")).json().proposals[0].status,
      "rolled-back",
    );
    assert.equal(resolveSettings(panel.ctx).settings.roleOverrides.developer, undefined);
  });
});

test("real advisor module: reject, unknown id and a stale proposal", async () => {
  await withRealAdvisor(async (panel) => {
    const { proposal } = (await post(panel, "/advisor/propose", {})).json();
    const url = `/advisor/proposals/${proposal.id}`;
    assert.equal((await post(panel, `${url}/reject`)).status, 200);
    const again = await post(panel, `${url}/reject`);
    assert.equal(again.status, 409);
    assert.equal(again.json().code, "not-pending");
    const apply = await post(panel, `${url}/apply`, { confirm: "yes" });
    assert.equal(apply.status, 409);
    const missing = await get(panel, "/advisor/proposals/adv-20200101T000000Z-aaaa");
    assert.equal(missing.status, 404);
    assert.equal(missing.json().code, "not-found");
  });
});

test("real advisor module: no proposal when there is nothing to recommend", async () => {
  const repo = makeRepo();
  const panel = await openPanel(repo, {
    env: { AI_ADVISOR_ENABLED: "1" },
    deps: panelDeps({
      resolveLauncher: () => ({
        ok: true,
        mode: "native",
        command: "fake",
        prefix: [],
        source: "fake",
      }),
      openCodeModels: async () => ({ models: MODELS }),
      listAdvisorModels: async () => ({ known: new Set(MODELS) }),

      runModel: async () => ({ text: "{}" }),
    }),
  });
  try {
    const data = (await post(panel, "/advisor/propose", {})).json();
    assert.equal(data.ok, true);
    assert.equal(data.proposal, null);
    assert.equal(data.status, "insufficient_data");
    assert.deepEqual((await get(panel, "/advisor/proposals")).json().proposals, []);
  } finally {
    await panel.close();
    repo.cleanup();
  }
});

test("real advisor module: an offline OpenCode gives an empty list, and a run is refused", async () => {
  const repo = makeRepo();
  const panel = await openPanel(repo, {
    env: { AI_ADVISOR_ENABLED: "1" },
    deps: panelDeps({
      openCodeModels: async () => ({ error: "opencode was not found in PATH" }),
      listAdvisorModels: async () => ({ known: null, reason: "opencode was not found in PATH" }),

      runModel: async () => ({ text: "{}" }),
    }),
  });
  try {
    const models = (await get(panel, "/advisor/models")).json();
    assert.equal(models.openCodeAvailable, false);
    assert.deepEqual(models.models, []);
    assert.equal(models.storedAvailable, null);
    const run = await post(panel, "/advisor/run", {
      action: "analyze",
      model: "openai/gpt-6.3-astra",
    });
    const code = run.json().code;
    assert.match(code, /^(model|environment)-unavailable$/);
    assert.equal(run.status, code === "environment-unavailable" ? 503 : 422);
  } finally {
    await panel.close();
    repo.cleanup();
  }
});

const onlineDeps = (extra = {}) =>
  panelDeps({
    resolveLauncher: () => ({
      ok: true,
      mode: "native",
      command: "fake",
      prefix: [],
      source: "fake",
    }),
    openCodeModels: async () => ({ models: MODELS }),
    listAdvisorModels: async () => ({ known: new Set(MODELS) }),

    runModel: async () => ({ text: "{}" }),
    ...extra,
  });

async function seededRepo() {
  const repo = makeRepo();
  const seeder = openPanel(repo, { env: { AI_ADVISOR_ENABLED: "1" }, deps: onlineDeps() });
  const panel = await seeder;
  await seed(panel.ctx, "cur", "anthropic", "claude-sonnet-5-5", 1000, 8000);
  await seed(panel.ctx, "alt", "openai", "gpt-6.1-terra", 500, 4000);
  return { repo, panel };
}

test("real advisor module: an AI run is refused with stats-disabled and the lock reason", async () => {
  const repo = makeRepo();
  const panel = await openPanel(repo, {
    env: { AI_ADVISOR_ENABLED: "1", AI_STATS: "0" },
    deps: onlineDeps(),
  });
  try {
    const run = await post(panel, "/advisor/run", {
      action: "analyze",
      model: "openai/gpt-6.3-astra",
    });
    assert.equal(run.status, 403, run.text);
    assert.equal(run.json().code, "stats-disabled");
    assert.match(run.json().lock, /AI_STATS/);
    assert.equal(run.json().key, "stats.enabled");
  } finally {
    await panel.close();
    repo.cleanup();
  }
});

test("real advisor module: AI_ROLE_OVERRIDES blocks apply with env-override and canApply false", async () => {
  const { repo, panel: seeder } = await seededRepo();
  let panel;
  try {
    const { proposal } = (await post(seeder, "/advisor/propose", {})).json();
    await seeder.close();
    panel = await openPanel(repo, {
      env: { AI_ADVISOR_ENABLED: "1", AI_ROLE_OVERRIDES: "developer=gpt-economy" },
      deps: onlineDeps(),
    });
    const url = `/advisor/proposals/${proposal.id}`;
    assert.equal((await get(panel, "/advisor/status")).json().envOverride, "AI_ROLE_OVERRIDES");
    const preview = (await get(panel, `${url}/preview`)).json();
    assert.equal(preview.envOverride, "AI_ROLE_OVERRIDES");
    assert.equal(preview.canApply, false);
    const apply = await post(panel, `${url}/apply`, { confirm: "yes" });
    assert.equal(apply.status, 409);
    assert.equal(apply.json().code, "env-override");
    assert.equal(apply.json().variable, "AI_ROLE_OVERRIDES");
    assert.equal(readLocalRoles(repo), undefined);
  } finally {
    await panel?.close();
    repo.cleanup();
  }
});

test("real advisor module: an exception while applying restores the settings and answers 500", async () => {
  const { repo, panel: seeder } = await seededRepo();
  let panel;
  try {
    const { proposal } = (await post(seeder, "/advisor/propose", {})).json();
    await seeder.close();
    panel = await openPanel(repo, {
      env: { AI_ADVISOR_ENABLED: "1" },
      deps: onlineDeps({
        assignRole: async () => {
          throw new Error("disk exploded");
        },
      }),
    });
    const apply = await post(panel, `/advisor/proposals/${proposal.id}/apply`, { confirm: "yes" });
    assert.equal(apply.status, 500, apply.text);
    const body = apply.json();
    assert.equal(body.code, "apply-failed");
    assert.match(body.detail, /disk exploded/);
    assert.equal(body.restore.restored, true);
    assert.match(body.backup, /^advisor-\d{8}T\d{6}Z$/);
    assert.equal(readLocalRoles(repo), undefined);
    const stored = (await get(panel, `/advisor/proposals/${proposal.id}`)).json().proposal;
    assert.equal(stored.status, "pending");
  } finally {
    await panel?.close();
    repo.cleanup();
  }
});

test("real advisor module: with the advisor off, proposals can still be listed, rejected and rolled back", async () => {
  const { repo, panel: seeder } = await seededRepo();
  let off;
  try {
    const first = (await post(seeder, "/advisor/propose", {})).json().proposal;
    const applied = await post(seeder, `/advisor/proposals/${first.id}/apply`, { confirm: "yes" });
    assert.equal(applied.status, 200, applied.text);
    assert.equal(readLocalRoles(repo).developer, "gpt-standard");
    await seeder.close();

    off = await openPanel(repo, { env: {}, deps: onlineDeps() });
    assert.equal((await get(off, "/features")).json().advisor.enabled, false);
    const list = (await get(off, "/advisor/proposals")).json();
    assert.equal(list.proposals.find((item) => item.id === first.id).status, "applied");
    assert.equal((await get(off, `/advisor/proposals/${first.id}`)).status, 200);
    for (const [method, path] of [
      ["get", "/advisor/status"],
      ["get", "/advisor/models"],
      ["get", "/advisor/recommendations"],
      ["get", `/advisor/proposals/${first.id}/preview`],
      ["post", "/advisor/run"],
      ["post", "/advisor/propose"],
      ["post", `/advisor/proposals/${first.id}/apply`],
    ]) {
      const response =
        method === "get"
          ? await get(off, path)
          : await post(off, path, { action: "analyze", confirm: "yes" });
      assert.equal(response.status, 403, path);
      assert.equal(response.json().code, "advisor_disabled", path);
    }
    assert.equal((await post(off, `/advisor/proposals/${first.id}/rollback`, {})).status, 400);
    const rolled = await post(off, `/advisor/proposals/${first.id}/rollback`, { confirm: "yes" });
    assert.equal(rolled.status, 200, rolled.text);
    assert.equal(rolled.json().status, "rolled-back");
    assert.equal(readLocalRoles(repo)?.developer, undefined);
  } finally {
    await off?.close();
    repo.cleanup();
  }
});

test("real advisor module: a pending proposal can be rejected while the advisor is off", async () => {
  const { repo, panel: seeder } = await seededRepo();
  let off;
  try {
    const { proposal } = (await post(seeder, "/advisor/propose", {})).json();
    await seeder.close();
    off = await openPanel(repo, { env: {}, deps: onlineDeps() });
    const rejected = await post(off, `/advisor/proposals/${proposal.id}/reject`);
    assert.equal(rejected.status, 200, rejected.text);
    assert.equal(rejected.json().status, "rejected");
    assert.equal((await get(off, "/advisor/proposals")).json().proposals[0].status, "rejected");
  } finally {
    await off?.close();
    repo.cleanup();
  }
});

function readLocalRoles(repo) {
  const path = join(repo.root, ".opencode", "local.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).roleOverrides : undefined;
}

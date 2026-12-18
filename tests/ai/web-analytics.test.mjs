import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { setOverride } from "../../scripts/ai/lib/config-store.mjs";
import { recordOutcome } from "../../scripts/ai/lib/outcomes.mjs";
import { registerAgent } from "../../scripts/ai/lib/slots.mjs";
import { recordUsage } from "../../scripts/ai/lib/stats.mjs";
import { statusForCode } from "../../scripts/ai/lib/web/respond.mjs";
import { makeRepo, NOW } from "./helpers.mjs";
import { get, openPanel, panelDeps, post } from "./web-helpers.mjs";

const PUBLIC = join(
  resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."),
  "scripts",
  "ai",
  "web",
  "public",
);
const PROPOSAL = "adv-20261218T120000Z-0001";
const ALL_MODELS = [
  "anthropic/claude-sonnet-5-5",
  "anthropic/claude-opus-5-5",
  "openai/gpt-6.1-terra",
  "openai/gpt-6.3-astra",
  "openai/gpt-5.4-mini",
];
const onlineLauncher = () => ({
  ok: true,
  mode: "native",
  command: "fake",
  prefix: [],
  source: "fake",
});

async function seedTasks(ctx, spec) {
  const {
    prefix,
    provider,
    model,
    agent = "developer",
    count,
    accepted,
    tokens,
    durationMs,
    type,
  } = spec;
  for (let index = 0; index < count; index += 1) {
    const task = `${prefix}-${index}`;
    const at = NOW - (index + 1) * 3_600_000;
    await recordUsage(ctx, {
      kind: "message",
      at,
      provider,
      model,
      agent,
      task,
      tokens: { input: tokens, output: 100 },
      durationMs,
    });
    await recordOutcome(ctx, {
      kind: "task-start",
      task,
      at: at - 1000,
      ...(type ? { type } : {}),
    });
    await recordOutcome(ctx, {
      kind: "task-result",
      task,
      result: index < accepted ? "accepted" : "rejected",
      at: at + 1000,
    });
  }
}

function stubAdvisor(log, { active = false, gate = null } = {}) {
  const proposal = {
    id: PROPOSAL,
    createdAt: new Date(NOW).toISOString(),
    source: "deterministic",
    model: null,
    status: "pending",
    summary: "one change",
    changes: [
      {
        type: "assign-role",
        role: "developer",
        from: "claude-standard",
        to: "gpt-standard",
        reason: "test",
      },
    ],
  };
  return {
    advisorStatus: async () => ({ ok: true, enabled: true }),
    allowedAdvisorModels: async (_ctx, deps) => {
      log.push(["models", deps.listModels()?.size ?? null]);
      return {
        ok: true,
        models: [
          { id: "openai/gpt-6.3-astra", available: true },
          { id: "anthropic/claude-opus-5-5", available: false },
        ],
      };
    },
    runAdvisor: async (_ctx, request) => {
      log.push(["run", request]);
      if (gate) await gate;
      return {
        ok: true,
        text: "<img src=x onerror=alert(1)> read <b>this</b>",
        usage: { input: 10, output: 5 },
      };
    },
    createDeterministicProposal: async (_ctx, opts) => {
      log.push(["propose", opts]);
      return { ok: true, proposal };
    },
    listProposals: async () => ({
      ok: true,
      proposals: [
        {
          id: PROPOSAL,
          createdAt: proposal.createdAt,
          source: "deterministic",
          status: "pending",
          summary: "one change",
          changes: 1,
          roles: ["developer"],
        },
      ],
    }),
    getProposal: async (_ctx, id) =>
      id === PROPOSAL
        ? { ok: true, proposal }
        : { ok: false, code: "not-found", error: `proposal ${id} does not exist` },
    previewProposal: async (_ctx, id) => ({ ok: true, id, changes: proposal.changes, active }),
    applyProposal: async (_ctx, id, options) => {
      log.push(["apply", id, options]);
      if (active && !options.allowActive) {
        return { ok: false, code: "active-agents", error: "agents are running; use allowActive" };
      }
      return { ok: true, id, validation: { ok: true }, backup: "advisor-20261218T120000Z" };
    },
    rejectProposal: async (_ctx, id) => {
      log.push(["reject", id]);
      return { ok: true, id, status: "rejected" };
    },
    rollbackProposal: async (_ctx, id, options) => {
      log.push(["rollback", id, options]);
      return { ok: true, id, status: "rolled-back" };
    },
  };
}

async function withPanel(options, run) {
  const repo = makeRepo();
  const log = [];
  const deps = panelDeps({
    resolveLauncher: onlineLauncher,
    openCodeModels: async () => ({ models: ALL_MODELS }),
    advisor: stubAdvisor(log, options.stub),
    ...options.deps,
  });
  const panel = await openPanel(repo, { env: options.env, deps });
  try {
    await run(panel, repo, log);
  } finally {
    await panel.close();
    repo.cleanup();
  }
}

const ADVISOR_ON = { AI_ADVISOR_ENABLED: "1" };

test("features reflect the settings and their locks", async () => {
  await withPanel({}, async (panel) => {
    const data = (await get(panel, "/features")).json();
    assert.deepEqual(data.analytics, { enabled: true, lockedBy: null });
    assert.deepEqual(data.advisor, { enabled: false, lockedBy: null });
  });
  await withPanel({ env: { ...ADVISOR_ON, AI_ANALYTICS: "0" } }, async (panel) => {
    const data = (await get(panel, "/features")).json();
    assert.equal(data.analytics.enabled, false);
    assert.match(data.analytics.lockedBy, /AI_ANALYTICS/);
    assert.equal(data.advisor.enabled, true);
  });
  await withPanel({ env: { AI_ADVISOR_ENABLED: "0" } }, async (panel) => {
    const data = (await get(panel, "/features")).json();
    assert.equal(data.advisor.enabled, false);
    assert.match(data.advisor.lockedBy, /AI_ADVISOR_ENABLED/);
  });
});

test("the navigation shows a page only when its feature is on", () => {
  const app = readFileSync(join(PUBLIC, "app.js"), "utf8");
  assert.match(app, /\["analytics", analytics, "analytics"\]/);
  assert.match(app, /\["advisor", advisor, "advisor"\]/);
  assert.match(app, /!feature \|\| features\[feature\]\.enabled/);
});

test("analytics answers with rows, filters and the insufficient_data status", async () => {
  await withPanel({}, async (panel) => {
    await seedTasks(panel.ctx, {
      prefix: "big",
      provider: "openai",
      model: "gpt-6.1-terra",
      count: 6,
      accepted: 5,
      tokens: 500,
      durationMs: 4000,
    });
    await seedTasks(panel.ctx, {
      prefix: "small",
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      count: 2,
      accepted: 2,
      tokens: 900,
      durationMs: 6000,
    });
    const data = (await get(panel, "/analytics?by=model&since=30d")).json();
    assert.equal(data.ok, true);
    assert.equal(data.enabled, true);
    const big = data.rows.find((row) => row.key === "gpt-6.1-terra");
    assert.equal(big.status, "ok");
    assert.equal(big.successRate, 83.3);
    assert.equal(big.tokensPerTask, 600);
    assert.equal(big.tokensPerAccepted, 720);
    const small = data.rows.find((row) => row.key === "claude-sonnet-5-5");
    assert.equal(small.status, "insufficient_data");
    assert.equal(small.successRate, null);
    assert.equal(data.meta.minSample, 5);
    assert.ok(Array.isArray(data.series) && data.series.length > 0);
    assert.equal(data.advisorUsage.messages, 0);

    const filtered = (await get(panel, "/analytics?by=agent&provider=openai")).json();
    assert.equal(filtered.meta.tasks, 6);
    assert.deepEqual(filtered.meta.filters, { provider: "openai" });
    const lowered = (await get(panel, "/analytics?by=model&minSample=2")).json();
    assert.equal(lowered.rows.find((row) => row.key === "claude-sonnet-5-5").status, "ok");
    for (const by of ["agent", "provider", "type", "day"]) {
      assert.equal((await get(panel, `/analytics?by=${by}`)).status, 200, by);
    }
  });
});

test("analytics rejects bad queries", async () => {
  await withPanel({}, async (panel) => {
    for (const query of [
      "by=cost",
      "since=yesterday",
      "until=soon",
      "minSample=0",
      "minSample=x",
      "minSample=5000",
    ]) {
      assert.equal((await get(panel, `/analytics?${query}`)).status, 400, query);
    }
  });
});

test("the type filter is offered only when a task has a type", async () => {
  await withPanel({}, async (panel) => {
    await seedTasks(panel.ctx, {
      prefix: "plain",
      provider: "openai",
      model: "gpt-6.1-terra",
      count: 2,
      accepted: 1,
      tokens: 100,
      durationMs: 1000,
    });
    const none = (await get(panel, "/analytics?options=1")).json();
    assert.deepEqual(none.options.type, []);
    assert.deepEqual(none.options.model, ["gpt-6.1-terra"]);
    assert.equal(none.available.type, false);
    await seedTasks(panel.ctx, {
      prefix: "typed",
      provider: "openai",
      model: "gpt-6.1-terra",
      count: 2,
      accepted: 1,
      tokens: 100,
      durationMs: 1000,
      type: "bugfix",
    });
    const typed = (await get(panel, "/analytics?options=1&type=bugfix")).json();
    assert.deepEqual(typed.options.type, ["bugfix"]);
    assert.equal(typed.meta.tasks, 2);
  });
});

test("switching analytics off answers 403 and leaves every other page working", async () => {
  await withPanel({ env: { ...ADVISOR_ON, AI_ANALYTICS: "0" } }, async (panel) => {
    const response = await get(panel, "/analytics");
    assert.equal(response.status, 403);
    assert.equal(response.json().code, "analytics_disabled");
    assert.match(response.json().lockedBy, /AI_ANALYTICS/);
    for (const path of ["/advisor/status", "/advisor/models", "/advisor/recommendations"]) {
      const refused = await get(panel, path);
      assert.equal(refused.status, 403, path);
      assert.equal(refused.json().code, "analytics_disabled", path);
    }
    assert.equal((await get(panel, "/advisor/proposals")).status, 200);
    for (const path of [
      "/overview",
      "/agents",
      "/profiles",
      "/stats",
      "/slots",
      "/settings",
      "/opencode",
      "/features",
    ]) {
      assert.equal((await get(panel, path)).status, 200, path);
    }
    assert.equal((await post(panel, "/profiles/use", { name: "claude-only" })).status, 200);
  });
});

test("every advisor endpoint answers 403 while the advisor is off and never calls the module", async () => {
  await withPanel({}, async (panel, _repo, log) => {
    const reads = [
      "/advisor/status",
      "/advisor/models",
      "/advisor/recommendations",
      `/advisor/proposals/${PROPOSAL}/preview`,
    ];
    for (const path of reads) {
      const response = await get(panel, path);
      assert.equal(response.status, 403, path);
      assert.equal(response.json().code, "advisor_disabled", path);
    }
    const writes = [
      [
        "/advisor/simulate",
        { agent: "developer", current: "claude-standard", alternative: "gpt-standard", tasks: 5 },
      ],
      ["/advisor/run", { action: "analyze" }],
      ["/advisor/propose", {}],
      [`/advisor/proposals/${PROPOSAL}/apply`, { confirm: "yes" }],
    ];
    for (const [path, body] of writes) {
      const response = await post(panel, path, body);
      assert.equal(response.status, 403, path);
      assert.equal(response.json().code, "advisor_disabled", path);
    }
    assert.deepEqual(log, []);
    assert.equal((await get(panel, "/analytics")).status, 200);
  });
});

test("proposals stay readable, rejectable and reversible while the advisor is off", async () => {
  await withPanel({}, async (panel, _repo, log) => {
    const list = await get(panel, "/advisor/proposals");
    assert.equal(list.status, 200);
    assert.equal(list.json().proposals[0].id, PROPOSAL);
    assert.equal((await get(panel, `/advisor/proposals/${PROPOSAL}`)).status, 200);
    assert.equal((await post(panel, `/advisor/proposals/${PROPOSAL}/reject`)).status, 200);
    assert.equal((await post(panel, `/advisor/proposals/${PROPOSAL}/rollback`, {})).status, 400);
    assert.equal(
      (await post(panel, `/advisor/proposals/${PROPOSAL}/rollback`, { confirm: "yes" })).status,
      200,
    );
    assert.deepEqual(
      log.map((entry) => entry[0]),
      ["reject", "rollback"],
    );
    assert.equal((await get(panel, `/advisor/proposals/${PROPOSAL}/preview`)).status, 403);
  });
});

test("an advisor locked off by the environment says why and cannot be enabled", async () => {
  await withPanel({ env: { AI_ADVISOR_ENABLED: "0" } }, async (panel) => {
    const response = await post(panel, "/advisor/run", { action: "analyze" });
    assert.equal(response.status, 403);
    assert.match(response.json().lockedBy, /AI_ADVISOR_ENABLED/);
    const enable = await post(panel, "/settings/set", { key: "advisor.enabled", value: true });
    assert.equal(enable.status, 409);
    assert.equal(resolveSettings(panel.ctx).settings.advisor.enabled, false);
  });
});

test("settings list the analytics and advisor keys and validate the advisor model", async () => {
  await withPanel({}, async (panel) => {
    const data = (await get(panel, "/settings")).json();
    const keys = data.rows.map((row) => row.key);
    for (const key of ["analytics.enabled", "advisor.enabled", "advisor.model"])
      assert.ok(keys.includes(key), key);
    assert.equal(typeof data.schema["advisor.model"].pattern, "string");
    assert.equal(
      (await post(panel, "/settings/set", { key: "advisor.enabled", value: true })).status,
      200,
    );
    assert.equal(
      (await post(panel, "/settings/set", { key: "advisor.model", value: "bad model!" })).status,
      400,
    );
    assert.equal(
      (await post(panel, "/settings/set", { key: "advisor.model", value: "openai/gpt-6.3-astra" }))
        .status,
      200,
    );
    assert.equal((await get(panel, "/features")).json().advisor.enabled, true);
    assert.equal(
      (await post(panel, "/settings/set", { key: "advisor.model", value: "" })).status,
      200,
    );
  });
});

test("the simulator validates its input and passes the module status through", async () => {
  await withPanel({ env: ADVISOR_ON }, async (panel) => {
    await seedTasks(panel.ctx, {
      prefix: "cur",
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      count: 6,
      accepted: 6,
      tokens: 1000,
      durationMs: 8000,
    });
    await seedTasks(panel.ctx, {
      prefix: "alt",
      provider: "openai",
      model: "gpt-6.1-terra",
      count: 6,
      accepted: 6,
      tokens: 500,
      durationMs: 4000,
    });
    const body = {
      agent: "developer",
      current: "claude-standard",
      alternative: "gpt-standard",
      tasks: 10,
    };
    const bad = [
      {},
      { ...body, agent: "" },
      { ...body, tasks: 0 },
      { ...body, tasks: 2.5 },
      { ...body, tasks: "10" },
      { ...body, tasks: 1_000_000 },
      { ...body, alternative: body.current },
      { ...body, minSample: 0 },
      { ...body, since: "yesterday" },
      { ...body, current: "x".repeat(200) },
    ];
    for (const payload of bad)
      assert.equal(
        (await post(panel, "/advisor/simulate", payload)).status,
        400,
        JSON.stringify(payload).slice(0, 60),
      );

    const ok = (await post(panel, "/advisor/simulate", body)).json();
    assert.equal(ok.ok, true);
    assert.equal(ok.status, "ok");
    assert.equal(ok.forecast.tasks, 10);
    assert.equal(ok.forecast.tokens.savedPercent, 45.5);
    assert.equal(ok.actual.current.alias, "claude-standard");
    assert.ok(!JSON.stringify(ok).includes("$"));

    const unknown = await post(panel, "/advisor/simulate", {
      ...body,
      alternative: "no-such-alias",
    });
    assert.equal(unknown.status, 200);
    assert.equal(unknown.json().status, "insufficient_data");
    assert.equal(unknown.json().reason, "unknown-alias");
    const thin = (await post(panel, "/advisor/simulate", { ...body, minSample: 50 })).json();
    assert.equal(thin.status, "insufficient_data");
    assert.equal(thin.forecast, null);
  });
});

test("recommendations come from the history without an AI call and become proposals on request", async () => {
  await withPanel({ env: ADVISOR_ON }, async (panel, _repo, log) => {
    const empty = (await get(panel, "/advisor/recommendations")).json();
    assert.equal(empty.status, "insufficient_data");
    await seedTasks(panel.ctx, {
      prefix: "cur",
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      count: 6,
      accepted: 6,
      tokens: 1000,
      durationMs: 8000,
    });
    await seedTasks(panel.ctx, {
      prefix: "alt",
      provider: "openai",
      model: "gpt-6.1-terra",
      count: 6,
      accepted: 6,
      tokens: 500,
      durationMs: 4000,
    });
    const data = (await get(panel, "/advisor/recommendations?minSample=5")).json();
    assert.equal(data.status, "ok");
    const found = data.recommendations.find((item) => item.agent === "developer");
    assert.equal(found.current.alias, "claude-standard");
    assert.equal(found.proposed.alias, "gpt-standard");
    assert.equal(found.expected.tokensSavedPercent, 45.5);
    assert.equal(found.confidence, "low");
    assert.deepEqual(
      log.filter((entry) => entry[0] === "run"),
      [],
    );

    const created = await post(panel, "/advisor/propose", {});
    assert.equal(created.status, 200);
    assert.equal(created.json().proposal.id, PROPOSAL);
    assert.deepEqual(log.find((entry) => entry[0] === "propose")[1], {});
    assert.equal((await post(panel, "/advisor/propose", { minSample: 0 })).status, 400);
  });
});

test("the advisor model list comes from the module and marks an unavailable stored model", async () => {
  await withPanel({ env: ADVISOR_ON }, async (panel, _repo, log) => {
    setOverride(panel.ctx, "advisor.model", "anthropic/claude-opus-5-5");
    const data = (await get(panel, "/advisor/models")).json();
    assert.deepEqual(
      data.models.map((item) => [item.id, item.available]),
      [
        ["openai/gpt-6.3-astra", true],
        ["anthropic/claude-opus-5-5", false],
      ],
    );
    assert.equal(data.stored, "anthropic/claude-opus-5-5");
    assert.equal(data.storedAvailable, false);
    assert.equal(data.openCodeAvailable, true);
    assert.equal(log.filter((entry) => entry[0] === "models").length, 1);
  });
});

test("an AI run needs the advisor, a valid action and model, and runs one at a time", async () => {
  let release;
  const gate = new Promise((resolveGate) => {
    release = resolveGate;
  });
  after(() => release());
  await withPanel({ env: ADVISOR_ON, stub: { gate } }, async (panel, _repo, log) => {
    assert.equal((await post(panel, "/advisor/run", {})).status, 400);
    assert.equal((await post(panel, "/advisor/run", { action: "compare" })).status, 400);
    assert.equal(
      (await post(panel, "/advisor/run", { action: "analyze", model: "no-slash" })).status,
      400,
    );
    assert.equal(
      (await post(panel, "/advisor/run", { action: "analyze", model: "../../x" })).status,
      400,
    );
    assert.deepEqual(log, []);
    const first = post(panel, "/advisor/run", { action: "analyze", model: "openai/gpt-6.3-astra" });
    for (let waited = 0; !log.some((entry) => entry[0] === "run") && waited < 200; waited += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 5));
    }
    assert.ok(
      log.some((entry) => entry[0] === "run"),
      "the run did not start",
    );
    const second = await post(panel, "/advisor/run", { action: "recommend" });
    assert.equal(second.status, 409);
    assert.equal(second.json().code, "advisor_busy");
    release();
    const done = await first;
    assert.equal(done.status, 200);
    assert.deepEqual(log.find((entry) => entry[0] === "run")[1], {
      action: "analyze",
      model: "openai/gpt-6.3-astra",
    });
    assert.equal((await post(panel, "/advisor/run", { action: "recommend" })).status, 200);
  });
});

test("the model answer is returned as plain data and the panel never builds HTML from it", async () => {
  await withPanel({ env: ADVISOR_ON }, async (panel) => {
    const response = await post(panel, "/advisor/run", { action: "analyze" });
    assert.match(response.headers["content-type"], /^application\/json/);
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    assert.equal(response.json().text, "<img src=x onerror=alert(1)> read <b>this</b>");
  });
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (name === "vendor") continue;
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".js")) files.push(path);
    }
  };
  walk(PUBLIC);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(
      text,
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/,
      file,
    );
  }
});

test("proposals: ids are checked, apply and rollback need a confirmation, active agents conflict", async () => {
  await withPanel({ env: ADVISOR_ON, stub: { active: true } }, async (panel, _repo, log) => {
    await registerAgent(panel.ctx, { sessionId: "ses_a", agent: "developer", root: true });
    const list = (await get(panel, "/advisor/proposals")).json();
    assert.equal(list.proposals[0].id, PROPOSAL);
    assert.equal(list.activeAgents.agents, 1);
    assert.equal((await get(panel, `/advisor/proposals/${PROPOSAL}`)).json().proposal.id, PROPOSAL);
    assert.equal(
      (await get(panel, `/advisor/proposals/${PROPOSAL}/preview`)).json().activeAgents.agents,
      1,
    );
    const missing = await get(panel, "/advisor/proposals/adv-missing");
    assert.equal(missing.status, 404);
    assert.equal(missing.json().code, "not-found");
    for (const id of ["a..b", "a%20b", ".hidden", "x".repeat(90)]) {
      assert.equal((await get(panel, `/advisor/proposals/${id}`)).status, 400, id);
    }

    const unconfirmed = await post(panel, `/advisor/proposals/${PROPOSAL}/apply`, {});
    assert.equal(unconfirmed.status, 400);
    assert.equal(unconfirmed.json().confirmRequired, true);
    assert.equal(
      (await post(panel, `/advisor/proposals/${PROPOSAL}/apply`, { confirm: true })).status,
      400,
    );
    assert.equal(log.filter((entry) => entry[0] === "apply").length, 0);

    const conflict = await post(panel, `/advisor/proposals/${PROPOSAL}/apply`, { confirm: "yes" });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json().code, "active-agents");
    const allowed = await post(panel, `/advisor/proposals/${PROPOSAL}/apply`, {
      confirm: "yes",
      allowActive: true,
    });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.json().backup, "advisor-20261218T120000Z");
    assert.deepEqual(log.filter((entry) => entry[0] === "apply").at(-1), [
      "apply",
      PROPOSAL,
      { confirm: true, allowActive: true },
    ]);

    assert.equal((await post(panel, `/advisor/proposals/${PROPOSAL}/rollback`, {})).status, 400);
    assert.equal(
      (await post(panel, `/advisor/proposals/${PROPOSAL}/rollback`, { confirm: "yes" })).status,
      200,
    );
    assert.equal((await post(panel, `/advisor/proposals/${PROPOSAL}/reject`)).status, 200);
    assert.equal((await get(panel, `/advisor/proposals/${PROPOSAL}/apply`)).status, 405);
  });
});

test("module failures map to the right HTTP status", () => {
  const table = {
    disabled: 403,
    locked: 403,
    "analytics-disabled": 403,
    "confirm-required": 400,
    "active-agents": 409,
    "not-found": 404,
    "invalid-proposal": 422,
    "validation-failed": 422,
    "unsupported-change": 422,
    "model-unavailable": 422,
    "stats-disabled": 403,
    "advisor-unsafe": 403,
    "environment-unavailable": 503,
    "config-too-large": 422,
    "env-override": 409,
    "apply-failed": 500,
    "needs-confirmation": 400,
    "already-applied": 409,
    "something-else": 400,
  };
  for (const [code, status] of Object.entries(table))
    assert.equal(statusForCode(code), status, code);
  assert.equal(statusForCode(undefined), 400);
});

test("analytics and advisor responses carry no secret and no absolute path", async () => {
  const secrets = {
    AI_FAKE_API_KEY: "sk-test-AAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    OPENAI_API_KEY: "openai-secret-value-xyz",
    OPENCODE_SERVER_PASSWORD: "server-password-value-xyz",
  };
  const deps = {
    advisor: {
      ...stubAdvisor([]),
      getProposal: async (ctx) => ({
        ok: false,
        code: "invalid-proposal",
        error: `cannot read ${ctx.root}\\x.json, C:\\Users\\x\\proj\\a.json, \\\\host\\share\\b.json and /home/x/proj/c.json`,
      }),
    },
  };
  await withPanel({ env: { ...ADVISOR_ON, ...secrets }, deps }, async (panel, repo) => {
    await seedTasks(panel.ctx, {
      prefix: "s",
      provider: "openai",
      model: "gpt-6.1-terra",
      count: 3,
      accepted: 2,
      tokens: 10,
      durationMs: 100,
    });
    const paths = [
      "/analytics?options=1",
      "/advisor/status",
      "/advisor/models",
      "/advisor/recommendations",
      "/advisor/proposals",
      `/advisor/proposals/${PROPOSAL}/preview`,
      `/advisor/proposals/${PROPOSAL}`,
    ];
    for (const path of paths) {
      const response = await get(panel, path);
      for (const value of Object.values(secrets)) assert.ok(!response.text.includes(value), path);
      assert.ok(!response.text.includes(panel.token), path);
      assert.ok(!response.text.includes(repo.root), path);
      assert.ok(!response.text.includes(homedir()), path);
    }
    const broken = (await get(panel, `/advisor/proposals/${PROPOSAL}`)).json();
    assert.equal(broken.status, undefined);
    assert.match(broken.error, /^cannot read <project>/);
    for (const leak of ["C:\\Users", "Users\\x", "/home/x", "host\\share", "/proj/", "\\proj\\"]) {
      assert.ok(!broken.error.includes(leak), leak);
    }
    assert.match(broken.error, /<path>.*<path>.*<path>/);
  });
});

test("the advisor passes the stats-disabled, env-override and apply-failed answers through", async () => {
  const advisor = {
    ...stubAdvisor([]),
    runAdvisor: async () => ({
      ok: false,
      code: "stats-disabled",
      error: "the AI analysis does not run while statistics are off",
      key: "stats.enabled",
      lock: "env AI_STATS=0",
    }),
    applyProposal: async (_ctx, id, options) =>
      options.allowActive
        ? {
            ok: false,
            code: "apply-failed",
            error: "the change failed; the previous settings were restored",
            id,
            detail: "write failed in C:\\Users\\x\\p\\local.json",
            restore: { restored: true, regenerated: true, errors: [] },
            backup: ".opencode/runtime/backups/advisor-20261218T120000Z",
          }
        : {
            ok: false,
            code: "env-override",
            error: "AI_ROLE_OVERRIDES is set in the environment",
            id,
            variable: "AI_ROLE_OVERRIDES",
          },
    previewProposal: async (_ctx, id) => ({
      ok: true,
      id,
      changes: [],
      envOverride: "AI_ROLE_OVERRIDES",
      canApply: false,
    }),
  };
  await withPanel(
    { env: { ...ADVISOR_ON, AI_ROLE_OVERRIDES: "developer=gpt-standard" }, deps: { advisor } },
    async (panel) => {
      const stats = await post(panel, "/advisor/run", { action: "analyze" });
      assert.equal(stats.status, 403);
      assert.equal(stats.json().code, "stats-disabled");
      assert.equal(stats.json().lock, "env AI_STATS=0");
      const url = `/advisor/proposals/${PROPOSAL}`;
      const env = await post(panel, `${url}/apply`, { confirm: "yes" });
      assert.equal(env.status, 409);
      assert.equal(env.json().code, "env-override");
      assert.equal(env.json().variable, "AI_ROLE_OVERRIDES");
      const failed = await post(panel, `${url}/apply`, { confirm: "yes", allowActive: true });
      assert.equal(failed.status, 500);
      assert.equal(failed.json().code, "apply-failed");
      assert.equal(failed.json().restore.restored, true);
      assert.equal(failed.json().backup, "advisor-20261218T120000Z");
      assert.ok(!failed.json().detail.includes("C:"));
      const preview = (await get(panel, `${url}/preview`)).json();
      assert.equal(preview.canApply, false);
      assert.equal(preview.envOverride, "AI_ROLE_OVERRIDES");
      assert.equal((await get(panel, "/advisor/status")).json().envOverride, "AI_ROLE_OVERRIDES");
    },
  );
});

test("the Advisor page keeps the proposal actions when the advisor is off and explains the new codes", () => {
  const page = readFileSync(join(PUBLIC, "pages", "advisor.js"), "utf8");
  assert.match(page, /const usable = off === null/);
  assert.match(page, /if \(!usable\)/);
  assert.match(page, /usable \? button\("advisor\.previewButton"/);
  assert.match(page, /button\("advisor\.reject"/);
  assert.match(page, /button\("advisor\.rollback"/);
  for (const code of ["stats-disabled", "env-override", "apply-failed"]) {
    assert.ok(page.includes(code), code);
  }
});

function runStub(result) {
  return { ...stubAdvisor([]), runAdvisor: async () => result };
}

test("the advisor refusals advisor-unsafe, environment-unavailable and config-too-large keep their status and fields", async () => {
  const cases = [
    [
      {
        ok: false,
        code: "advisor-unsafe",
        error: "a tool or permission event appeared in the run",
        session: { id: "ses_TESTSESSION01", deleted: true },
      },
      403,
    ],
    [
      {
        ok: false,
        code: "environment-unavailable",
        error: "the OpenCode configuration could not be read",
        reason: "spawn failed",
      },
      503,
    ],
    [{ ok: false, code: "config-too-large", error: "too large", size: 70000, limit: 65536 }, 422],
  ];
  for (const [result, status] of cases) {
    await withPanel({ env: ADVISOR_ON, deps: { advisor: runStub(result) } }, async (panel) => {
      const response = await post(panel, "/advisor/run", { action: "analyze" });
      assert.equal(response.status, status, result.code);
      const body = response.json();
      assert.equal(body.code, result.code);
      for (const key of ["reason", "size", "limit"])
        if (key in result) assert.equal(body[key], result[key], key);
    });
  }
});

test("the advisor session of a run is passed on as a small, safe object", async () => {
  const answer = { ok: true, text: "fine", tokens: { input: 1 } };
  const sessions = [
    [
      { id: "ses_TESTSESSION01", deleted: true },
      { id: "ses_TESTSESSION01", deleted: true },
    ],
    [
      { id: "ses_TESTSESSION02", deleted: false, reason: "timed out" },
      { id: "ses_TESTSESSION02", deleted: false, reason: "timed out" },
    ],
    [
      { id: "x; rm -rf /", deleted: false, reason: "a\n\nb" },
      { deleted: false, reason: "a b" },
    ],
    [{ id: "ses_short", deleted: "yes" }, { deleted: false }],
    ["not an object", undefined],
  ];
  for (const [given, expected] of sessions) {
    await withPanel(
      { env: ADVISOR_ON, deps: { advisor: runStub({ ...answer, session: given }) } },
      async (panel) => {
        const body = (await post(panel, "/advisor/run", { action: "analyze" })).json();
        assert.deepEqual(body.session, expected, JSON.stringify(given));
      },
    );
  }
  await withPanel({ env: ADVISOR_ON, deps: { advisor: runStub(answer) } }, async (panel) => {
    assert.ok(!("session" in (await post(panel, "/advisor/run", { action: "analyze" })).json()));
  });
});

test("a failed run reports the session that could not be deleted", async () => {
  const failed = {
    ok: false,
    code: "advisor-unsafe",
    error: "unsafe",
    session: { id: "ses_TESTSESSION03", deleted: false, reason: "delete failed" },
  };
  await withPanel({ env: ADVISOR_ON, deps: { advisor: runStub(failed) } }, async (panel) => {
    const response = await post(panel, "/advisor/run", { action: "recommend" });
    assert.equal(response.status, 403);
    assert.deepEqual(response.json().session, failed.session);
  });
});

test("nothing in the panel uses the removed mcpUnknown field", () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (name === "vendor") continue;
      if (statSync(path).isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(PUBLIC);
  walk(join(dirname(PUBLIC), "..", "lib", "web"));
  for (const file of files) assert.doesNotMatch(readFileSync(file, "utf8"), /mcpUnknown/, file);
});

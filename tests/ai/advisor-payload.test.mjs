import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { setLocal } from "../../scripts/ai/lib/context.mjs";
import { editJson } from "./helpers.mjs";
import { runAdvisor } from "../../scripts/ai/lib/advisor/index.mjs";
import { buildPayload, buildPrompt } from "../../scripts/ai/lib/advisor/payload.mjs";
import { makeAdvisorRepo, makeDeps, recommendation, row, viewFor } from "./advisor-helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

const SECRETS = {
  anthropicKey: "sk-ant-api03-Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0LmNb",
  shortKey: "sk-abcdef1234567890abcd",
  githubToken: "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
  windowsPath: "C:\\Users\\someone\\private\\project",
  windowsSlashPath: "C:/Users/someone/private/project",
  posixPath: "/home/someone/.ssh/id_rsa",
  envValue: "planted-env-value-4b1f9c7e2a",
  note: "password=hunter2-planted",
  prompt: "please read my secrets file",
};

function plantedViews() {
  return [
    viewFor("type", [
      row("feature"),
      row("bug-fix"),
      row(SECRETS.anthropicKey),
      row(SECRETS.shortKey),
      row(SECRETS.windowsPath),
      row(SECRETS.posixPath),
      row("has space"),
      row("x".repeat(65)),
      {
        ...row("refactor"),
        note: SECRETS.note,
        prompt: SECRETS.prompt,
        taskIds: [SECRETS.windowsPath],
        env: { PLANTED: SECRETS.envValue },
        sessions: [SECRETS.githubToken],
        tokens: {
          input: 10,
          output: 2,
          reasoning: null,
          cacheRead: null,
          cacheWrite: null,
          total: 12,
          file: SECRETS.posixPath,
        },
      },
    ]),
    viewFor("model", [
      row("claude-sonnet-5-5"),
      row(SECRETS.windowsSlashPath),
      row(SECRETS.githubToken),
    ]),
  ];
}

function plantedRecommendations(registry) {
  return [
    recommendation(registry, {
      id: SECRETS.anthropicKey,
      reason: `use ${SECRETS.windowsPath} and ${SECRETS.note}`,
      unavailable: [SECRETS.posixPath, { alias: "claude-economy", why: SECRETS.note }],
      note: SECRETS.note,
    }),
    recommendation(registry, { id: "rec-2", agent: SECRETS.windowsPath }),
    recommendation(registry, { id: "rec-3", proposed: { alias: SECRETS.posixPath } }),
  ];
}

function setup() {
  const s = makeAdvisorRepo({
    env: { PLANTED_ENV: SECRETS.envValue, OPENAI_API_KEY: SECRETS.envValue },
  });
  repos.push(s);
  return s;
}

const leaked = (text) =>
  Object.entries(SECRETS)
    .filter(
      ([, value]) => text.includes(value) || text.includes(JSON.stringify(value).slice(1, -1)),
    )
    .map(([name]) => name);

describe("payload", () => {
  test("is built field by field and carries no planted secret, path, note or environment value", () => {
    const s = setup();
    const payload = buildPayload(s.ctx(), {
      views: plantedViews(),
      recommendations: plantedRecommendations(s.registry),
      known: s.known,
    });
    const text = JSON.stringify(payload);
    assert.deepEqual(leaked(text), []);
    assert.deepEqual(Object.keys(payload).sort(), [
      "analytics",
      "models",
      "profile",
      "recommendations",
      "roles",
      "schema",
      "withheld",
    ]);
    const [typeView, modelView] = payload.analytics;
    assert.deepEqual(
      typeView.rows.map((item) => item.key),
      [
        "feature",
        "bug-fix",
        "withheld-1",
        "withheld-2",
        "withheld-3",
        "withheld-4",
        "withheld-5",
        "withheld-6",
        "refactor",
      ],
    );
    assert.deepEqual(
      modelView.rows.map((item) => item.key),
      ["claude-sonnet-5-5", "withheld-7", "withheld-8"],
    );
    assert.equal(payload.withheld, 8);
  });

  test("rows keep only aggregate numbers", () => {
    const s = setup();
    const payload = buildPayload(s.ctx(), { views: plantedViews(), known: s.known });
    const refactor = payload.analytics[0].rows.at(-1);
    assert.deepEqual(Object.keys(refactor).sort(), [
      "abandoned",
      "accepted",
      "decided",
      "failed",
      "key",
      "mixed",
      "open",
      "providerFailures",
      "rejected",
      "retries",
      "retriesPerTask",
      "reviews",
      "status",
      "successRate",
      "switches",
      "tasks",
      "tests",
      "time",
      "tokens",
      "tokensPerAccepted",
      "tokensPerTask",
    ]);
    assert.deepEqual(Object.keys(refactor.tokens).sort(), [
      "cacheRead",
      "cacheWrite",
      "input",
      "output",
      "reasoning",
      "total",
    ]);
    for (const value of Object.values(refactor)) {
      assert.notEqual(typeof value, "function");
    }
  });

  test("a recommendation keeps only registry roles and aliases", () => {
    const s = setup();
    const payload = buildPayload(s.ctx(), {
      views: [],
      recommendations: plantedRecommendations(s.registry),
      known: s.known,
    });
    assert.equal(payload.recommendations.length, 1);
    const [rec] = payload.recommendations;
    assert.equal(rec.role, "developer");
    assert.match(rec.id, /^rec-1$/);
    assert.deepEqual(rec.unavailable, ["claude-economy"]);
    assert.equal("reason" in rec, false);
  });

  test("registry lookups ignore names that every object has", () => {
    const s = setup();
    const payload = buildPayload(s.ctx(), {
      views: [],
      recommendations: [
        recommendation(s.registry, { proposed: { alias: "constructor" } }),
        recommendation(s.registry, { current: { alias: "__proto__" } }),
        recommendation(s.registry, { unavailable: ["toString", "claude-economy"] }),
      ],
      known: s.known,
    });
    assert.equal(payload.recommendations.length, 1);
    assert.deepEqual(payload.recommendations[0].unavailable, ["claude-economy"]);
    const text = JSON.stringify(payload);
    for (const name of ["constructor", "__proto__", "toString"])
      assert.equal(text.includes(name), false, name);
  });

  test("a role override with such a name is not reported as an assignment", () => {
    const s = setup();
    setLocal(s.ctx(), { roleOverrides: { developer: "constructor" } });
    const payload = buildPayload(s.ctx(), { views: [], known: s.known });
    const developer = payload.roles.find((item) => item.role === "developer");
    assert.deepEqual(developer, { role: "developer", alias: "claude-standard", source: "profile" });
  });

  test("a registry alias whose fields are not safe identifiers is left out of the models", () => {
    const s = setup();
    editJson(s.root, ".opencode/config/models.json", (data) => {
      data.aliases["gpt-standard"].model = "C:/Users/someone/secret/model";
      data.aliases["gpt-economy"].tier = SECRETS.anthropicKey;
    });
    const payload = buildPayload(s.ctx(), { views: [], known: s.known });
    assert.equal(
      payload.models.some((item) => item.alias === "gpt-standard"),
      false,
    );
    assert.equal(payload.models.find((item) => item.alias === "gpt-economy").tier, "unknown");
    assert.deepEqual(leaked(JSON.stringify(payload)), []);
    assert.equal(JSON.stringify(payload).includes("secret/model"), false);
  });

  test("describes the profile, the role assignments and the available models", () => {
    const s = setup();
    const payload = buildPayload(s.ctx(), { views: [], known: s.known });
    assert.equal(payload.profile.name, "hybrid");
    assert.deepEqual(payload.profile.allowedProviders, ["gpt", "claude"]);
    const developer = payload.roles.find((item) => item.role === "developer");
    assert.deepEqual(developer, { role: "developer", alias: "claude-standard", source: "profile" });
    const standard = payload.models.find((item) => item.alias === "gpt-standard");
    assert.equal(standard.available, true);
    assert.equal(
      standard.model,
      `${s.registry.providers.providers.gpt.opencode}/${s.registry.models.aliases["gpt-standard"].model}`,
    );
  });

  test("a model that OpenCode does not list is marked unavailable", () => {
    const s = setup();
    const copy = new Set(s.known);
    copy.delete(
      `${s.registry.providers.providers.gpt.opencode}/${s.registry.models.aliases["gpt-economy"].model}`,
    );
    const payload = buildPayload(s.ctx(), { views: [], known: copy });
    assert.equal(payload.models.find((item) => item.alias === "gpt-economy").available, false);
    const unverified = buildPayload(s.ctx(), { views: [], known: null });
    assert.ok(unverified.models.every((item) => item.available === false));
  });

  test("the prompt asks for JSON only and contains no planted secret", () => {
    const s = setup();
    const payload = buildPayload(s.ctx(), {
      views: plantedViews(),
      recommendations: plantedRecommendations(s.registry),
      known: s.known,
    });
    for (const action of ["analyze", "recommend"]) {
      const { prompt } = buildPrompt(action, payload);
      assert.deepEqual(leaked(prompt), []);
      assert.match(prompt, /exactly one JSON object and nothing else/);
    }
    assert.match(buildPrompt("recommend", payload).prompt, /"assign-role"/);
    assert.equal(buildPrompt("analyze", payload).prompt.includes('"assign-role"'), false);
  });

  test("the request that reaches the model carries none of it either", async () => {
    const s = setup();
    const { deps, calls } = makeDeps(s, {
      analytics: async (_ctx, opts) =>
        plantedViews().find((view) => view.meta.by === opts.by) ?? plantedViews()[1],
      recommend: async () => ({
        status: "ok",
        recommendations: plantedRecommendations(s.registry),
        skipped: [],
      }),
    });
    const result = await runAdvisor(
      s.ctx({ PLANTED_ENV: SECRETS.envValue }),
      { action: "analyze", model: s.advisorModel },
      deps,
    );
    assert.equal(result.ok, true);
    assert.equal(calls.runModel.length, 1);
    assert.deepEqual(leaked(JSON.stringify(calls.runModel[0])), []);
    assert.equal(calls.runModel[0].prompt.includes(s.root), false);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setOverride } from "../../scripts/ai/lib/config-store.mjs";
import { loadRegistry } from "../../scripts/ai/lib/registry.mjs";
import { fullModelId } from "../../scripts/ai/lib/router.mjs";
import { makeRepo } from "./helpers.mjs";

export const NATIVE_LAUNCHER = {
  ok: true,
  mode: "native",
  command: "opencode-test",
  prefix: [],
  shell: false,
  source: "opencode-test",
};

export function makeAdvisorRepo({ enable = true, env = {} } = {}) {
  const repo = makeRepo();
  const registry = loadRegistry(repo.ctx());
  const aliasModels = Object.keys(registry.models.aliases).map((alias) =>
    fullModelId(registry, alias),
  );
  const advisorModel = `${registry.providers.providers.gpt.opencode}/advisor-test-model`;
  const known = new Set([...aliasModels, advisorModel, "other-vendor/some-model"]);
  const ctx = (extraEnv = {}) => repo.ctx({ ...env, ...extraEnv });
  if (enable) setOverride(ctx(), "advisor.enabled", true);
  return { repo, ctx, registry, known, advisorModel, root: repo.root, cleanup: repo.cleanup };
}

export function viewFor(by, rows) {
  return {
    enabled: true,
    statsEnabled: true,
    lockedBy: null,
    meta: {
      since: Date.UTC(2026, 10, 18),
      until: Date.UTC(2026, 11, 18),
      by,
      minSample: 5,
      records: 40,
      outcomes: 12,
      tasks: 10,
    },
    rows,
    totals: {},
    series: [],
    available: {},
  };
}

export function row(key, extra = {}) {
  return {
    key,
    tasks: 8,
    decided: 7,
    accepted: 5,
    rejected: 1,
    failed: 1,
    abandoned: 0,
    open: 1,
    mixed: 0,
    successRate: 71.4,
    status: "ok",
    tokens: {
      input: 1000,
      output: 400,
      reasoning: null,
      cacheRead: null,
      cacheWrite: null,
      total: 1400,
    },
    tokensPerTask: 175,
    tokensPerAccepted: 280,
    time: { meanMs: 3000, medianMs: 2800, perAcceptedMs: 4200 },
    retries: 2,
    retriesPerTask: 0.25,
    providerFailures: 0,
    switches: 0,
    tests: { passed: 3, failed: 1 },
    reviews: null,
    ...extra,
  };
}

export function recommendation(registry, extra = {}) {
  return {
    id: "rec-1",
    agent: "developer",
    current: { alias: "claude-standard", model: fullModelId(registry, "claude-standard") },
    proposed: { alias: "gpt-standard", model: fullModelId(registry, "gpt-standard") },
    reason: "higher success rate with fewer tokens",
    confidence: "medium",
    sample: { current: 12, candidate: 14, from: 1, to: 2, comparable: 26 },
    expected: {
      successDelta: 8.5,
      tokensSavedPercent: 21,
      timeSavedPercent: null,
      retriesDelta: -0.1,
    },
    unavailable: [],
    ...extra,
  };
}

export function makeDeps(setup, overrides = {}) {
  const calls = { runModel: [], listModels: 0 };
  const rows = [row("claude-sonnet-5-5"), row("gpt-6.1-terra")];
  const deps = {
    resolveLauncher: () => NATIVE_LAUNCHER,
    version: () => null,
    listModels: () => {
      calls.listModels += 1;
      return setup.known;
    },
    analytics: async (_ctx, opts) => viewFor(opts.by ?? "model", rows),
    recommend: async () => ({
      status: "ok",
      recommendations: [recommendation(setup.registry)],
      skipped: [],
    }),
    runModel: async (request) => {
      calls.runModel.push(request);
      return {
        text: JSON.stringify({ summary: "no change", changes: [] }),
        tokens: { input: 900, output: 80 },
        durationMs: 1500,
        provider: request.model.split("/")[0],
        modelId: request.model.split("/").slice(1).join("/"),
      };
    },
    ...overrides,
  };
  return { deps, calls };
}

export function readLocal(root) {
  return JSON.parse(readFileSync(join(root, ".opencode", "local.json"), "utf8"));
}

export function answerWith(changes, extra = {}) {
  return async (request) => ({
    text: JSON.stringify({ summary: "Proposed by the test model", changes, ...extra }),
    tokens: { input: 500, output: 60 },
    durationMs: 900,
    provider: request.model.split("/")[0],
    modelId: request.model.split("/").slice(1).join("/"),
  });
}

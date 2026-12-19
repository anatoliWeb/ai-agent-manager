import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { NOW, editJson } from "./helpers.mjs";

export const DAY = 86_400_000;

export const CURRENT = { agent: "backend", provider: "openai", model: "gpt-6.1-terra" };
export const ECONOMY = { agent: "backend", provider: "openai", model: "gpt-5.6-luna" };
export const CLAUDE = { agent: "backend", provider: "anthropic", model: "claude-sonnet-5-5" };

const PINNED_MODELS = {
  "gpt-standard": "gpt-6.1-terra",
  "gpt-economy": "gpt-5.6-luna",
  "claude-standard": "claude-sonnet-5-5",
};

export function pinAssignments(repo) {
  editJson(repo.root, ".opencode/profiles/hybrid.json", (profile) => {
    profile.roles.backend = "gpt-standard";
  });
  editJson(repo.root, ".opencode/config/models.json", (models) => {
    for (const [alias, model] of Object.entries(PINNED_MODELS)) models.aliases[alias].model = model;
  });
}

const jsonl = (records) =>
  records.length ? `${records.map((r) => JSON.stringify(r)).join("\n")}\n` : "";

export function taskRecords(spec, index, now) {
  const {
    id,
    type,
    result,
    agent = CURRENT.agent,
    provider = CURRENT.provider,
    model = CURRENT.model,
    messages = 1,
    tokens = { input: 100, output: 50 },
    durationMs = 1000,
    retries = 0,
    errors = 0,
    switches = 0,
    tests = [],
    reviews = [],
    started = true,
    split,
  } = spec;
  const base = now - 5 * DAY + index * 60_000;
  const stats = [];
  for (let k = 0; k < messages; k += 1) {
    const side = split ? split[k % split.length] : { agent, provider, model };
    const record = {
      kind: "message",
      at: base + k * 10,
      id: `m:${id}-${k}`,
      task: id,
      agent: side.agent,
      provider: side.provider,
      model: side.model,
    };
    if (tokens) record.tokens = tokens;
    if (durationMs !== null) record.durationMs = durationMs;
    stats.push(record);
  }
  for (let k = 0; k < retries; k += 1) {
    stats.push({ kind: "retry", at: base + 500 + k, id: `r:${id}:${k}`, task: id, attempt: k + 1 });
  }
  for (let k = 0; k < errors; k += 1) {
    stats.push({ kind: "error", at: base + 600 + k, id: `e:${id}-${k}`, task: id, class: "quota" });
  }
  for (let k = 0; k < switches; k += 1) {
    stats.push({ kind: "switch", at: base + 700 + k, id: `s:${id}:${k}`, task: id });
  }
  const outcome = (kind, offset, extra) => ({
    kind,
    at: base + offset,
    id: `o:${kind}:${id}:${base + offset}`,
    task: id,
    source: "cli",
    ...extra,
  });
  const outcomes = [];
  if (started) outcomes.push(outcome("task-start", 0, type ? { type } : {}));
  if (result) outcomes.push(outcome("task-result", 1000, { result }));
  tests.forEach((passed, k) => outcomes.push(outcome("test", 2000 + k, { passed })));
  reviews.forEach((review, k) =>
    outcomes.push(
      outcome("review", 3000 + k, {
        verdict: review.verdict,
        ...(review.fixes === undefined ? {} : { fixes: review.fixes }),
      }),
    ),
  );
  return { stats, outcomes };
}

export function seed(ctx, specs, { extraStats = [], extraOutcomes = [] } = {}) {
  const stats = [...extraStats];
  const outcomes = [...extraOutcomes];
  specs.forEach((spec, index) => {
    const records = taskRecords(spec, index, ctx.now());
    stats.push(...records.stats);
    outcomes.push(...records.outcomes);
  });
  mkdirSync(dirname(ctx.paths.stats), { recursive: true });
  writeFileSync(ctx.paths.stats, jsonl(stats));
  writeFileSync(ctx.paths.outcomes, jsonl(outcomes));
}

export function batch(prefix, count, accepted, template = {}) {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i + 1}`,
    result: i < accepted ? "accepted" : "rejected",
    ...template,
  }));
}

export const DEPS = {
  resolveLauncher: () => ({ ok: true }),
  listModels: () =>
    new Set([
      "openai/gpt-6.3-astra",
      "openai/gpt-6.1-terra",
      "openai/gpt-5.6-luna",
      "openai/gpt-5.4-mini",
      "anthropic/claude-opus-5-5",
      "anthropic/claude-sonnet-5-5",
      "anthropic/claude-haiku-5-5",
    ]),
};

export { NOW };

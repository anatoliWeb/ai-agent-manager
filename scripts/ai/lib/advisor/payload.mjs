import { activeRoles } from "../registry.mjs";
import { fullModelId } from "../router.mjs";
import {
  aliasEntry,
  availableAliases,
  currentAssignments,
  fail,
  loadContext,
  safeModelKey,
  safeToken,
} from "./common.mjs";

const MAX_ROWS = 50;
const MAX_RECOMMENDATIONS = 30;
const CONFIDENCE = ["low", "medium", "high"];
const COUNT_FIELDS = [
  "tasks",
  "decided",
  "accepted",
  "rejected",
  "failed",
  "abandoned",
  "open",
  "mixed",
  "tokensPerTask",
  "tokensPerAccepted",
  "retries",
  "retriesPerTask",
  "providerFailures",
  "switches",
];
const TOKEN_FIELDS = ["input", "output", "reasoning", "cacheRead", "cacheWrite", "total"];
const TIME_FIELDS = ["meanMs", "medianMs", "perAcceptedMs"];
const TEST_FIELDS = ["passed", "failed"];
const REVIEW_FIELDS = ["approved", "changesRequested", "fixes"];
const SAMPLE_FIELDS = ["current", "candidate", "comparable"];
const EXPECTED_FIELDS = ["successDelta", "tokensSavedPercent", "timeSavedPercent", "retriesDelta"];

const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

function numbers(source, keys) {
  const out = {};
  for (const key of keys) out[key] = number(source?.[key]);
  return out;
}

function group(source, keys) {
  return source && typeof source === "object" ? numbers(source, keys) : null;
}

function iso(value) {
  return typeof value === "number" && Number.isFinite(value) ? new Date(value).toISOString() : null;
}

function rowOf(row, key) {
  return {
    key,
    ...numbers(row, COUNT_FIELDS),
    successRate: number(row.successRate),
    status: row.status === "ok" ? "ok" : "insufficient_data",
    tokens: group(row.tokens, TOKEN_FIELDS),
    time: group(row.time, TIME_FIELDS),
    tests: group(row.tests, TEST_FIELDS),
    reviews: group(row.reviews, REVIEW_FIELDS),
  };
}

function viewOf(view, counter) {
  const by = ["model", "agent", "provider", "type", "day"].includes(view?.meta?.by)
    ? view.meta.by
    : null;
  if (!by) return null;
  const pick = by === "model" ? safeModelKey : safeToken;
  const rows = (Array.isArray(view.rows) ? view.rows : []).slice(0, MAX_ROWS).map((row) => {
    const key = pick(row?.key);
    if (key) return rowOf(row, key);
    counter.withheld += 1;
    return rowOf(row ?? {}, `withheld-${counter.withheld}`);
  });
  return {
    by,
    period: { since: iso(view.meta.since), until: iso(view.meta.until) },
    counts: numbers(view.meta, ["records", "outcomes", "tasks", "minSample"]),
    rows,
  };
}

function recommendationOf(rec, index, registry, roles) {
  const alias = (value) => (aliasEntry(registry, value) && safeToken(value) ? value : null);
  const current = alias(rec?.current?.alias);
  const proposed = alias(rec?.proposed?.alias);
  if (!roles.includes(rec?.agent) || !current || !proposed) return null;
  const unavailable = (Array.isArray(rec.unavailable) ? rec.unavailable : [])
    .map((item) => alias(typeof item === "string" ? item : item?.alias))
    .filter(Boolean);
  return {
    id: safeToken(rec.id) ?? `rec-${index + 1}`,
    role: rec.agent,
    current: { alias: current, model: fullModelId(registry, current) },
    proposed: { alias: proposed, model: fullModelId(registry, proposed) },
    confidence: CONFIDENCE.includes(rec.confidence) ? rec.confidence : "low",
    sample: group(rec.sample, SAMPLE_FIELDS),
    expected: group(rec.expected, EXPECTED_FIELDS),
    unavailable,
  };
}

export function buildPayload(ctx, { views = [], recommendations = [], known = null } = {}) {
  const loaded = loadContext(ctx);
  if (!loaded.ok) throw new Error(loaded.error);
  const { registry, settings, profile } = loaded;
  const roles = activeRoles(registry);
  const counter = { withheld: 0 };
  const assignments = currentAssignments(registry, settings, profile);
  const usable = new Set(availableAliases(registry, settings, profile, known));
  const models = Object.keys(registry.models.aliases)
    .filter((alias) => profile.allowedProviders.includes(aliasEntry(registry, alias)?.provider))
    .map((alias) => ({
      alias: safeToken(alias),
      provider: safeToken(aliasEntry(registry, alias).provider),
      model: safeModelKey(fullModelId(registry, alias)),
      tier: safeToken(aliasEntry(registry, alias).tier) ?? "unknown",
      available: usable.has(alias),
    }))
    .filter((item) => item.alias && item.provider && item.model);
  return {
    schema: 1,
    profile: {
      name: safeToken(settings.profile) ?? "profile",
      allowedProviders: profile.allowedProviders.filter((key) => safeToken(key)),
    },
    roles: roles
      .filter((role) => safeToken(role) && safeToken(assignments[role].alias))
      .map((role) => ({
        role,
        alias: assignments[role].alias,
        source: assignments[role].source === "override" ? "override" : "profile",
      })),
    models,
    analytics: views.map((view) => viewOf(view, counter)).filter(Boolean),
    recommendations: recommendations
      .slice(0, MAX_RECOMMENDATIONS)
      .map((rec, index) => recommendationOf(rec, index, registry, roles))
      .filter(Boolean),
    withheld: counter.withheld,
  };
}

const SCHEMAS = {
  analyze: '{"summary": "<text>", "findings": ["<text>"]}',
  recommend:
    '{"summary": "<text>", "changes": [{"type": "assign-role", "role": "<role>", "to": "<alias>", "reason": "<text>", "expected": "<text>"}]}',
};

export function buildPrompt(action, payload) {
  const schema = SCHEMAS[action];
  if (!schema) return fail("unknown-action", `unknown action "${action}"`);
  const task =
    action === "analyze"
      ? "Analyze the aggregated statistics below and describe findings about the model use of each role. Do not propose changes."
      : 'Propose changes to the model assignment of roles. The only allowed change type is "assign-role". Use only roles listed in "roles" and aliases listed in "models" with available true. Propose a change only when the numbers support it; with too little data return an empty "changes" array.';
  return {
    ok: true,
    prompt: [
      "You review how AI models are assigned to agent roles of a software project.",
      task,
      "The data is aggregated. It contains no code, no files and no conversation text. Do not invent numbers that are not in the data.",
      "Answer with exactly one JSON object and nothing else: no prose before or after it, no code fence.",
      `Answer schema: ${schema}`,
      "Keep every text field short (at most 300 characters) and plain: no markdown, no links.",
      "DATA:",
      JSON.stringify(payload),
    ].join("\n"),
  };
}

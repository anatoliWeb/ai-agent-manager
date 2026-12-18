import { resolveSettings } from "../context.mjs";
import { parseAnswer, readAnalysis, readRecommendation, validateChanges } from "./answer.mjs";
import { applyProposal, previewProposal, rejectProposal, rollbackProposal } from "./apply.mjs";
import {
  CHANGE_TYPE,
  MODEL_PATTERN,
  cleanText,
  fail,
  gate,
  listKnownModels,
  loadContext,
  providerAccess,
  safeToken,
  splitModel,
  withDefaults,
} from "./common.mjs";
import { callModel, createOpenCodeRunner } from "./model.mjs";
import { buildPayload, buildPrompt } from "./payload.mjs";
import { createProposal, listStoredProposals, readProposal } from "./proposals.mjs";

export { applyProposal, previewProposal, rejectProposal, rollbackProposal };
export { buildPayload, buildPrompt } from "./payload.mjs";
export { createOpenCodeRunner } from "./model.mjs";

const ACTIONS = ["analyze", "recommend"];
const MAX_LISTED_MODELS = 500;
const MAX_SUMMARY = 500;

export async function advisorStatus(ctx, _deps) {
  const { settings, locks } = resolveSettings(ctx);
  const enabled = settings.advisor?.enabled === true;
  const analyticsEnabled = settings.analytics?.enabled === true;
  const stored = listStoredProposals(ctx);
  return {
    ok: true,
    enabled,
    analyticsEnabled,
    available: enabled && analyticsEnabled,
    statsEnabled: settings.stats?.enabled === true,
    model: settings.advisor?.model || null,
    locks: {
      advisor: locks["advisor.enabled"] ?? null,
      analytics: locks["analytics.enabled"] ?? null,
    },
    pending: stored.proposals.filter((proposal) => proposal.status === "pending").length,
    damaged: stored.damaged.length,
  };
}

export async function allowedAdvisorModels(ctx, deps) {
  const opened = gate(ctx);
  if (!opened.ok) return opened;
  const loaded = loadContext(ctx);
  if (!loaded.ok) return loaded;
  const { registry, settings, profile } = loaded;
  const listing = await listKnownModels(ctx, settings, withDefaults(deps));
  if (!listing.known) {
    return fail("models-unavailable", "OpenCode did not list its models", {
      reason: listing.reason,
    });
  }
  const models = [];
  for (const id of [...listing.known].sort()) {
    const access = providerAccess(registry, settings, profile, splitModel(id).provider);
    if (access.ok) models.push({ id, provider: access.key });
    if (models.length >= MAX_LISTED_MODELS) break;
  }
  return { ok: true, profile: settings.profile, selected: settings.advisor?.model || null, models };
}

function chooseModel(requested, { registry, settings, profile }, listing) {
  const model = String(requested ?? settings.advisor?.model ?? "").trim();
  if (!model) return fail("model-required", "no advisor model is chosen");
  if (!MODEL_PATTERN.test(model))
    return fail("model-invalid", "the model id is invalid", { model });
  if (!listing.known) {
    return fail("model-unavailable", "the selected model is not available", {
      model,
      reason: listing.reason,
    });
  }
  if (!listing.known.has(model)) {
    return fail("model-unavailable", "the selected model is not available", {
      model,
      reason: "not-listed",
    });
  }
  const access = providerAccess(registry, settings, profile, splitModel(model).provider);
  if (!access.ok) {
    return fail("model-not-allowed", "the selected model is not allowed by the profile", {
      model,
      profile: settings.profile,
      reason: access.reason,
    });
  }
  return { ok: true, model };
}

async function collect(ctx, opts, d, known) {
  const analyticsFn = d.analytics ?? (await import("../analytics.mjs")).analytics;
  const recommendFn = d.recommend ?? (await import("./recommend.mjs")).recommend;
  const range = Object.fromEntries(
    ["since", "until", "minSample"]
      .filter((key) => opts[key] !== undefined)
      .map((key) => [key, opts[key]]),
  );
  const views = [];
  for (const by of ["model", "agent"]) views.push(await analyticsFn(ctx, { ...range, by }));
  if (!views[0] || (views[0].rows ?? []).length === 0) {
    return fail("no-data", "there are no statistics to analyze");
  }
  const result = await recommendFn(ctx, {
    ...range,
    deps: { ...d, listModels: () => known, knownModels: known },
  });
  return { ok: true, views, recommendations: result?.recommendations ?? [] };
}

export async function runAdvisor(
  ctx,
  { action, model, since, until, minSample, signal } = {},
  deps,
) {
  if (!ACTIONS.includes(action)) return fail("unknown-action", `unknown action "${action}"`);
  const opened = gate(ctx);
  if (!opened.ok) return opened;
  if (opened.settings.stats?.enabled !== true) {
    return fail("stats-disabled", "the AI analysis does not run while statistics are off", {
      key: "stats.enabled",
      lock: resolveSettings(ctx).locks["stats.enabled"] ?? null,
    });
  }
  const loaded = loadContext(ctx);
  if (!loaded.ok) return loaded;
  const d = withDefaults(deps);
  const listing = await listKnownModels(ctx, loaded.settings, d);
  const chosen = chooseModel(model, loaded, listing);
  if (!chosen.ok) return chosen;
  const inputs = await collect(ctx, { since, until, minSample }, d, listing.known);
  if (!inputs.ok) return inputs;
  const payload = buildPayload(ctx, {
    views: inputs.views,
    recommendations: inputs.recommendations,
    known: listing.known,
  });
  const { prompt } = buildPrompt(action, payload);
  const runModel =
    d.runModel ??
    createOpenCodeRunner(ctx, {
      launcher: d.resolveLauncher(loaded.settings, ctx.env),
      ...d.runnerOptions,
    });
  const called = await callModel(ctx, {
    model: chosen.model,
    prompt,
    signal: signal ?? d.signal,
    runModel,
  });
  if (!called.ok) return called;
  const meta = {
    action,
    model: chosen.model,
    usage: called.usage,
    tokens: called.tokens,
    durationMs: called.durationMs,
  };
  const parsed = parseAnswer(called.text);
  if (!parsed.ok) return { ...parsed, ...meta };
  if (action === "analyze") {
    const analysis = readAnalysis(parsed.value);
    return analysis.ok ? { ok: true, ...meta, text: analysis.text } : { ...analysis, ...meta };
  }
  const { summary, items } = readRecommendation(parsed.value);
  const { changes, rejected } = validateChanges(items, { ...loaded, known: listing.known });
  if (changes.length === 0) return { ok: true, ...meta, summary, proposal: null, rejected };
  const proposal = createProposal(ctx, {
    source: "ai",
    model: chosen.model,
    summary,
    changes,
    rejected,
    profile: loaded.settings.profile,
  });
  return { ok: true, ...meta, summary, proposal, rejected };
}

const finite = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

function analyticsExpectation(rec) {
  return {
    source: "analytics",
    recommendation: safeToken(rec.id),
    confidence: ["low", "medium", "high"].includes(rec.confidence) ? rec.confidence : "low",
    successDelta: finite(rec.expected?.successDelta),
    tokensSavedPercent: finite(rec.expected?.tokensSavedPercent),
    timeSavedPercent: finite(rec.expected?.timeSavedPercent),
    retriesDelta: finite(rec.expected?.retriesDelta),
    sample: {
      current: finite(rec.sample?.current),
      candidate: finite(rec.sample?.candidate),
    },
  };
}

export async function createDeterministicProposal(ctx, opts = {}, deps) {
  const opened = gate(ctx);
  if (!opened.ok) return opened;
  const loaded = loadContext(ctx);
  if (!loaded.ok) return loaded;
  const d = withDefaults(deps);
  const listing = await listKnownModels(ctx, loaded.settings, d);
  const recommendFn = d.recommend ?? (await import("./recommend.mjs")).recommend;
  const range = Object.fromEntries(
    ["since", "until", "minSample"]
      .filter((key) => opts[key] !== undefined)
      .map((key) => [key, opts[key]]),
  );
  const result = await recommendFn(ctx, {
    ...range,
    deps: { ...d, listModels: () => listing.known, knownModels: listing.known },
  });
  const recs = Array.isArray(result?.recommendations) ? result.recommendations : [];
  const status = result?.status ?? "insufficient_data";
  if (status !== "ok" || recs.length === 0) {
    return { ok: true, status, proposal: null, rejected: [], skipped: result?.skipped ?? [] };
  }
  const items = recs.map((rec) => ({
    type: CHANGE_TYPE,
    role: rec?.agent,
    to: rec?.proposed?.alias,
    reason: rec?.reason,
  }));
  const checked = validateChanges(items, { ...loaded, known: listing.known });
  const byRole = new Map(recs.map((rec) => [rec?.agent, rec]));
  const changes = [];
  const rejected = [...checked.rejected];
  for (const change of checked.changes) {
    const rec = byRole.get(change.role);
    if (rec?.current?.alias !== change.from) {
      rejected.push({
        index: items.findIndex((item) => item.role === change.role),
        code: "stale",
        type: CHANGE_TYPE,
        role: change.role,
        to: change.to,
      });
      continue;
    }
    changes.push({ ...change, expected: analyticsExpectation(rec) });
  }
  if (changes.length === 0) {
    return { ok: true, status, proposal: null, rejected, skipped: result?.skipped ?? [] };
  }
  const proposal = createProposal(ctx, {
    source: "deterministic",
    model: null,
    summary: cleanText(`Deterministic recommendations: ${changes.length}`, MAX_SUMMARY),
    changes,
    rejected,
    profile: loaded.settings.profile,
  });
  return { ok: true, status, proposal, rejected, skipped: result?.skipped ?? [] };
}

export function listProposals(ctx) {
  return { ok: true, ...listStoredProposals(ctx) };
}

export function getProposal(ctx, id) {
  return readProposal(ctx, id);
}

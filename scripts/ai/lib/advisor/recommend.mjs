import {
  DEFAULT_MIN_SAMPLE,
  collectTasks,
  compareSides,
  figuresOf,
  identityOf,
  wilsonLower,
} from "../analytics.mjs";
import { computeResolution } from "../apply.mjs";
import { resolveSettings } from "../context.mjs";
import { defaultDeps } from "../doctor.mjs";
import { isModelAvailable } from "../health.mjs";
import { activeRoles } from "../registry.mjs";
import { fullModelId, providerEnabledBySettings, validateOverrides } from "../router.mjs";

export const MIN_SAVING_PERCENT = 10;
export const MEDIUM_CONFIDENCE_FROM = 10;
export const HIGH_CONFIDENCE_FROM = 30;

const EPSILON = 1e-9;

const percent = (value, digits = 1) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

function savedPercent(current, candidate) {
  if (current === null || candidate === null || current <= 0) return null;
  return ((current - candidate) / current) * 100;
}

export function confidenceOf(current, candidate) {
  const smallest = Math.min(current.decided, candidate.decided);
  let level = 0;
  if (smallest >= HIGH_CONFIDENCE_FROM) level = 2;
  else if (smallest >= MEDIUM_CONFIDENCE_FROM) level = 1;
  const weaker =
    wilsonLower(candidate.accepted, candidate.decided) <
    wilsonLower(current.accepted, current.decided);
  return ["low", "medium", "high"][weaker ? Math.max(0, level - 1) : level];
}

function readKnownModels(ctx, settings, deps) {
  try {
    const launcher = deps.resolveLauncher ? deps.resolveLauncher(settings, ctx.env) : { ok: true };
    if (!launcher?.ok) return null;
    return deps.listModels(launcher, ctx.root) ?? null;
  } catch {
    return null;
  }
}

function unavailableReason({ registry, settings, resolution, state, now, known }, alias) {
  const entry = registry.models.aliases[alias];
  const opencode = registry.providers.providers[entry.provider].opencode;
  if (!providerEnabledBySettings(settings, entry.provider)) return "provider-disabled";
  if ((registry.providers.blocked ?? []).includes(opencode)) return "provider-blocked";
  if (!resolution.providers[entry.provider]?.usable) return "provider-unavailable";
  if (!isModelAvailable(state, fullModelId(registry, alias), now)) return "model-unavailable";
  if (known === null) return "unverified";
  if (!known.has(fullModelId(registry, alias))) return "not-listed";
  return null;
}

function baseAlias(registry, settings, profile, role) {
  const wanted = settings.roleOverrides?.[role];
  const valid = wanted && validateOverrides(registry, profile, { [role]: wanted }).length === 0;
  return valid ? wanted : profile.roles[role];
}

function describeReason(expected) {
  const parts = [];
  if (expected.tokensSavedPercent !== null && expected.tokensSavedPercent >= MIN_SAVING_PERCENT) {
    parts.push(`${expected.tokensSavedPercent}% fewer tokens per accepted task`);
  }
  if (expected.timeSavedPercent !== null && expected.timeSavedPercent >= MIN_SAVING_PERCENT) {
    parts.push(`${expected.timeSavedPercent}% less time per accepted task`);
  }
  return `success rate not lower (${expected.successDelta >= 0 ? "+" : ""}${expected.successDelta} pp); ${parts.join(", ")}`;
}

export function recommend(ctx, { since, until, minSample = DEFAULT_MIN_SAMPLE, deps = {} } = {}) {
  const sample = Number.isInteger(minSample) && minSample >= 1 ? minSample : DEFAULT_MIN_SAMPLE;
  const empty = (reason) => ({
    status: "insufficient_data",
    reason,
    recommendations: [],
    skipped: [],
    meta: { since: since ?? null, until: until ?? null, minSample: sample },
  });
  const { settings } = resolveSettings(ctx);
  if (!settings.analytics?.enabled) return empty("disabled");
  const merged = { ...defaultDeps, ...deps };
  const { registry, state, resolution } = computeResolution(ctx);
  const profile = registry.profiles[settings.profile];
  if (!profile) return empty("no-profile");

  const collected = collectTasks(ctx, { since, until });
  const now = ctx.now();
  const environment = { registry, settings, resolution, state, now, known: undefined };
  const recommendations = [];
  const skipped = [];
  let evaluated = false;

  for (const role of activeRoles(registry)) {
    const currentAlias = baseAlias(registry, settings, profile, role);
    const current = identityOf(registry, currentAlias);
    if (!current) continue;
    const candidates = Object.keys(registry.models.aliases).filter((alias) => {
      if (alias === currentAlias) return false;
      if (validateOverrides(registry, profile, { [role]: alias }).length > 0) return false;
      const other = identityOf(registry, alias);
      return other && !(other.provider === current.provider && other.model === current.model);
    });
    const unavailable = [];
    const qualified = [];
    for (const alias of candidates) {
      if (environment.known === undefined) {
        environment.known = readKnownModels(ctx, settings, merged);
      }
      const reason = unavailableReason(environment, alias);
      if (reason) {
        unavailable.push({ alias, reason });
        skipped.push({ agent: role, alias, reason });
        continue;
      }
      const candidate = identityOf(registry, alias);
      const sides = compareSides(collected.tasks, role, current, candidate);
      const skip = (reason) => skipped.push({ agent: role, alias, reason });
      if (sides.comparable.length === 0) {
        skip("no-comparable-tasks");
        continue;
      }
      const left = figuresOf(sides.left);
      const right = figuresOf(sides.right);
      if (left.decided < sample || right.decided < sample) {
        skip("insufficient-sample");
        continue;
      }
      evaluated = true;
      if (right.accepted * left.decided < left.accepted * right.decided) {
        skip("lower-success");
        continue;
      }
      if (right.retriesPerTask !== null && left.retriesPerTask !== null) {
        if (right.retriesPerTask > left.retriesPerTask + EPSILON) {
          skip("more-retries");
          continue;
        }
      }
      if (right.fixesPerTask !== null && left.fixesPerTask !== null) {
        if (right.fixesPerTask > left.fixesPerTask + EPSILON) {
          skip("more-fixes");
          continue;
        }
      }
      const tokens = savedPercent(left.tokensPerAccepted, right.tokensPerAccepted);
      const time = savedPercent(left.timePerAccepted, right.timePerAccepted);
      const enough = (value) => value !== null && value >= MIN_SAVING_PERCENT - EPSILON;
      if (!enough(tokens) && !enough(time)) {
        skip("not-enough-saving");
        continue;
      }
      qualified.push({
        alias,
        candidate,
        left,
        right,
        tokens,
        time,
        comparable: sides.comparable,
        best: Math.max(enough(tokens) ? tokens : 0, enough(time) ? time : 0),
      });
    }
    qualified.sort((a, b) => b.best - a.best || a.alias.localeCompare(b.alias));
    for (const loser of qualified.slice(1)) {
      skipped.push({ agent: role, alias: loser.alias, reason: "better-candidate-exists" });
    }
    const winner = qualified[0];
    if (!winner) continue;
    const expected = {
      successDelta: percent((winner.right.successRate - winner.left.successRate) * 100),
      tokensSavedPercent: winner.tokens === null ? null : percent(winner.tokens),
      timeSavedPercent: winner.time === null ? null : percent(winner.time),
      retriesDelta:
        winner.right.retriesPerTask === null || winner.left.retriesPerTask === null
          ? null
          : percent(winner.right.retriesPerTask - winner.left.retriesPerTask, 2),
    };
    recommendations.push({
      id: `rec:${role}:${currentAlias}:${winner.alias}`,
      agent: role,
      current: { alias: currentAlias, model: fullModelId(registry, currentAlias) },
      proposed: { alias: winner.alias, model: fullModelId(registry, winner.alias) },
      reason: describeReason(expected),
      confidence: confidenceOf(winner.left, winner.right),
      sample: {
        current: winner.left.decided,
        candidate: winner.right.decided,
        from: collected.since,
        to: until ?? now,
        comparable: winner.comparable,
      },
      expected,
      unavailable,
    });
  }
  return {
    status: evaluated ? "ok" : "insufficient_data",
    reason: evaluated ? null : "insufficient-sample",
    recommendations,
    skipped,
    meta: { since: collected.since, until: until ?? null, minSample: sample },
  };
}

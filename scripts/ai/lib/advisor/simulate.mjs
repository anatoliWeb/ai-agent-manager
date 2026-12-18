import {
  DEFAULT_MIN_SAMPLE,
  collectTasks,
  compareSides,
  figuresOf,
  identityOf,
} from "../analytics.mjs";
import { resolveSettings } from "../context.mjs";
import { loadRegistry } from "../registry.mjs";

const RETRY_BAND_RELATIVE = 0.1;
const RETRY_BAND_ABSOLUTE = 0.05;

const round = (value, digits = 0) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const orNull = (value, digits) => (value === null ? null : round(value, digits));

function sideOf(identity, tasks, enough) {
  const figures = figuresOf(tasks);
  const known = (value, digits) => (enough ? orNull(value, digits) : null);
  return {
    alias: identity.alias,
    model: `${identity.provider}/${identity.model}`,
    decided: figures.decided,
    accepted: figures.accepted,
    successRate: known(figures.successRate === null ? null : figures.successRate * 100, 1),
    tokensPerTask: known(figures.tokensPerTask, 0),
    tokensPerAccepted: known(figures.tokensPerAccepted, 0),
    timeMsPerTask: known(figures.timePerTask, 0),
    timeMsPerAccepted: known(figures.timePerAccepted, 0),
    retriesPerTask: known(figures.retriesPerTask, 2),
  };
}

function projected(perTask, tasks) {
  return perTask === null ? null : round(perTask * tasks);
}

function difference(currentPerTask, alternativePerTask, tasks) {
  const current = projected(currentPerTask, tasks);
  const alternative = projected(alternativePerTask, tasks);
  if (current === null || alternative === null) {
    return { current, alternative, difference: null, savedPercent: null };
  }
  return {
    current,
    alternative,
    difference: current - alternative,
    savedPercent: current > 0 ? round(((current - alternative) / current) * 100, 1) : null,
  };
}

function retryRisk(current, alternative) {
  if (current === null || alternative === null) return "unknown";
  const band = Math.max(RETRY_BAND_RELATIVE * current, RETRY_BAND_ABSOLUTE);
  const delta = alternative - current;
  if (delta <= -band) return "lower";
  if (delta >= band) return "higher";
  return "similar";
}

export function simulate(
  ctx,
  { agent, current, alternative, tasks, minSample = DEFAULT_MIN_SAMPLE, since, until } = {},
) {
  const sample = Number.isInteger(minSample) && minSample >= 1 ? minSample : DEFAULT_MIN_SAMPLE;
  const refuse = (reason, actual = { current: null, alternative: null }, comparable = []) => ({
    status: "insufficient_data",
    reason,
    comparable,
    actual,
    forecast: null,
  });
  const { settings } = resolveSettings(ctx);
  if (!settings.analytics?.enabled) return refuse("disabled");
  const registry = loadRegistry(ctx);
  if (!registry.agents.agents[agent]?.active) return refuse("unknown-agent");
  const left = identityOf(registry, current);
  const right = identityOf(registry, alternative);
  if (!left || !right) return refuse("unknown-alias");
  if (left.provider === right.provider && left.model === right.model) return refuse("same-model");
  if (tasks !== undefined && !(Number.isInteger(tasks) && tasks >= 1)) {
    return refuse("invalid-tasks");
  }

  const sides = compareSides(collectTasks(ctx, { since, until }).tasks, agent, left, right);
  if (sides.comparable.length === 0) {
    return refuse(
      "no-comparable-tasks",
      {
        current: sideOf(left, sides.leftAll, false),
        alternative: sideOf(right, sides.rightAll, false),
      },
      [],
    );
  }
  const enough = sides.left.length >= sample && sides.right.length >= sample;
  const actual = {
    current: sideOf(left, sides.left, enough),
    alternative: sideOf(right, sides.right, enough),
  };
  if (!enough) return refuse("insufficient-sample", actual, sides.comparable);

  const count = tasks ?? actual.current.decided;
  const rate = (side) => side.successRate;
  const before = figuresOf(sides.left);
  const after = figuresOf(sides.right);
  return {
    status: "ok",
    reason: null,
    comparable: sides.comparable,
    actual,
    forecast: {
      tasks: count,
      tokens: difference(before.tokensPerTask, after.tokensPerTask, count),
      timeMs: difference(before.timePerTask, after.timePerTask, count),
      successRate: {
        current: rate(actual.current),
        alternative: rate(actual.alternative),
        delta: round(rate(actual.alternative) - rate(actual.current), 1),
      },
      retryRisk: retryRisk(before.retriesPerTask, after.retriesPerTask),
    },
  };
}

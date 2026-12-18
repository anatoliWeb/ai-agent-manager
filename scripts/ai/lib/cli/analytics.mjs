import { recommend } from "../advisor/recommend.mjs";
import { simulate } from "../advisor/simulate.mjs";
import { BY_FIELDS, DEFAULT_MIN_SAMPLE, FILTER_KEYS, analytics } from "../analytics.mjs";
import { resolveSettings } from "../context.mjs";
import { translator } from "../i18n/index.mjs";
import { loadRegistry } from "../registry.mjs";
import { parseSince, parseUntil } from "../stats.mjs";
import { formatDuration, table } from "./format.mjs";

const cell = (value) => (value === null || value === undefined ? "-" : String(value));
const duration = (ms) => (ms === null || ms === undefined ? "-" : formatDuration(ms));
const signed = (value) => (value === null ? "-" : `${value > 0 ? "+" : ""}${value}`);

function fail(message, data = {}) {
  return { code: 2, data: { ok: false, error: message, ...data }, lines: [`error: ${message}`] };
}

function selection(ctx, flags, t) {
  const by = flags.by ?? "model";
  if (!BY_FIELDS.includes(by)) {
    return { error: t("stats.invalidBy", { value: by, groups: BY_FIELDS.join("|") }) };
  }
  const now = ctx.now();
  let since;
  let until;
  try {
    since = flags.since ? parseSince(flags.since, now) : undefined;
  } catch {
    return { error: t("stats.invalidSince", { value: flags.since }) };
  }
  try {
    until = flags.until ? parseUntil(flags.until, now) : undefined;
  } catch {
    return { error: t("stats.invalidUntil", { value: flags.until }) };
  }
  if (since !== undefined && until !== undefined && until < since) {
    return { error: t("stats.periodReversed") };
  }
  const filters = Object.fromEntries(
    FILTER_KEYS.filter((key) => flags[key]).map((key) => [key, flags[key]]),
  );
  return { by, since, until, filters };
}

function disabled(t, view) {
  const reason = view.lockedBy ?? t("analytics.offReasonSetting");
  return fail(t("analytics.disabled", { reason }), { enabled: false, lockedBy: view.lockedBy });
}

const KEY_LABELS = {
  total: "analytics.row.total",
  unknown: "analytics.row.unknown",
  mixed: "analytics.mixed",
};

const keyLabel = (key, t) => (KEY_LABELS[key] ? t(KEY_LABELS[key]) : key);

function rowCells(row, t) {
  return [
    keyLabel(row.key, t),
    row.tasks,
    row.decided,
    row.accepted,
    row.rejected,
    row.failed,
    row.abandoned,
    row.open,
    row.mixed,
    row.status === "ok" ? `${row.successRate}%` : t("analytics.notEnough"),
    cell(row.tokensPerAccepted),
    duration(row.time.perAcceptedMs),
    cell(row.retries),
    cell(row.providerFailures),
    cell(row.switches),
    row.tests ? `${row.tests.passed}/${row.tests.failed}` : "-",
    row.reviews
      ? `${row.reviews.approved}/${row.reviews.changesRequested}/${row.reviews.fixes}`
      : "-",
  ];
}

function overview(ctx, t, chosen) {
  const view = analytics(ctx, chosen);
  if (!view.enabled) return disabled(t, view);
  const lines = [
    t("analytics.head", {
      by: t(`analytics.by.${view.meta.by}`),
      tasks: view.meta.tasks,
      records: view.meta.records,
      outcomes: view.meta.outcomes,
      since: new Date(view.meta.since).toISOString().slice(0, 10),
    }),
  ];
  if (!view.statsEnabled) {
    lines.push(
      t("analytics.statsOff", { reason: view.statsLockedBy ?? t("task.offReasonSetting") }),
    );
  }
  if (view.meta.tasks === 0) {
    lines.push(t("analytics.noTasks"));
  } else {
    const names = [
      "key",
      "tasks",
      "decided",
      "accepted",
      "rejected",
      "failed",
      "abandoned",
      "open",
      "mixed",
      "success",
      "tokensPerAccepted",
      "timePerAccepted",
      "retries",
      "failures",
      "switches",
      "tests",
      "reviews",
    ];
    lines.push(
      ...table(
        [
          names.map((name) => t(`analytics.col.${name}`)),
          ...view.rows.map((row) => rowCells(row, t)),
          rowCells(view.totals, t),
        ],
        "",
      ),
      t("analytics.minSample", { min: view.meta.minSample }),
    );
  }
  const advisor = view.advisorUsage;
  if (advisor.messages > 0) {
    lines.push(
      t("stats.advisorUsage", {
        calls: advisor.messages,
        input: cell(advisor.input),
        output: cell(advisor.output),
      }),
    );
  }
  return { code: 0, data: view, lines };
}

function recommendation(item, t) {
  const { expected, sample } = item;
  return t("analytics.rec.line", {
    agent: item.agent,
    current: item.current.alias,
    proposed: item.proposed.alias,
    confidence: t(`analytics.confidence.${item.confidence}`),
    success: signed(expected.successDelta),
    tokens: expected.tokensSavedPercent === null ? "-" : `-${expected.tokensSavedPercent}%`,
    time: expected.timeSavedPercent === null ? "-" : `-${expected.timeSavedPercent}%`,
    retries: signed(expected.retriesDelta),
    currentTasks: sample.current,
    candidateTasks: sample.candidate,
  });
}

function recommendations(ctx, t, chosen, deps) {
  const settings = resolveSettings(ctx).settings;
  if (!settings.analytics?.enabled) return disabled(t, analytics(ctx));
  const data = recommend(ctx, { since: chosen.since, until: chosen.until, deps });
  const lines = [t("analytics.rec.head", { count: data.recommendations.length })];
  if (data.status === "insufficient_data") {
    lines.push(t("analytics.rec.insufficient", { min: DEFAULT_MIN_SAMPLE }));
  } else if (data.recommendations.length === 0) {
    lines.push(t("analytics.rec.none"));
  }
  for (const item of data.recommendations) lines.push(recommendation(item, t));
  for (const item of data.skipped) {
    lines.push(
      t("analytics.rec.skipped", {
        agent: item.agent,
        alias: item.alias,
        reason: t(`analytics.skip.${item.reason}`),
      }),
    );
  }
  return { code: 0, data, lines };
}

function sideLine(side, t) {
  return t("analytics.sim.actual", {
    alias: side.alias,
    decided: side.decided,
    success: side.successRate === null ? t("analytics.notEnough") : `${side.successRate}%`,
    tokens: cell(side.tokensPerTask),
    time: duration(side.timeMsPerTask),
    retries: cell(side.retriesPerTask),
  });
}

function percentChange(block, absolute) {
  const percent = block.savedPercent === null ? null : `${signed(-block.savedPercent || 0)}%`;
  if (!absolute) return percent ?? "-";
  const change = signed(-block.difference || 0);
  return percent === null ? change : `${change}, ${percent}`;
}

function simulation(ctx, t, chosen, flags) {
  const { analytics: settingsAnalytics } = resolveSettings(ctx).settings;
  if (!settingsAnalytics?.enabled) return disabled(t, analytics(ctx));
  const agent = flags.agent;
  const current = flags.from;
  const alternative = flags.to;
  if (!agent || !current || !alternative) return fail(t("analytics.sim.needs"));
  let tasks;
  if (flags.tasks !== undefined) {
    if (!/^\d+$/.test(String(flags.tasks)) || Number(flags.tasks) < 1) {
      return fail(t("analytics.sim.invalidTasks"));
    }
    tasks = Number(flags.tasks);
  }
  const registry = loadRegistry(ctx);
  if (!registry.agents.agents[agent]?.active)
    return fail(t("analytics.sim.unknownAgent", { agent }));
  for (const alias of [current, alternative]) {
    if (!registry.models.aliases[alias]) return fail(t("analytics.sim.unknownAlias", { alias }));
  }
  const data = simulate(ctx, {
    agent,
    current,
    alternative,
    tasks,
    since: chosen.since,
    until: chosen.until,
  });
  const lines = [t("analytics.sim.head", { agent, from: current, to: alternative })];
  if (data.actual.current) lines.push(sideLine(data.actual.current, t));
  if (data.actual.alternative) lines.push(sideLine(data.actual.alternative, t));
  if (data.status !== "ok") {
    lines.push(t("analytics.sim.refused", { reason: t(`analytics.simReason.${data.reason}`) }));
    return { code: 0, data, lines };
  }
  const { forecast } = data;
  const part = (block, format, absolute) =>
    block.difference === null
      ? "-"
      : `${format(block.current)} -> ${format(block.alternative)} (${percentChange(block, absolute)})`;
  lines.push(
    t("analytics.sim.forecastHead", { tasks: forecast.tasks }),
    t("analytics.sim.tokens", { value: part(forecast.tokens, cell, true) }),
    t("analytics.sim.time", { value: part(forecast.timeMs, duration, false) }),
    t("analytics.sim.success", {
      current: `${forecast.successRate.current}%`,
      alternative: `${forecast.successRate.alternative}%`,
      delta: signed(forecast.successRate.delta),
    }),
    t("analytics.sim.retry", { risk: t(`analytics.risk.${forecast.retryRisk}`) }),
  );
  return { code: 0, data, lines };
}

export async function analyticsCommand(ctx, parsed, deps) {
  const t = translator(ctx);
  const [action] = parsed.positionals;
  if (action !== undefined && action !== "recommend" && action !== "simulate") {
    return fail(t("analytics.unknownAction", { action }));
  }
  const chosen = selection(ctx, parsed.flags, t);
  if (chosen.error) return fail(chosen.error);
  if (action === "recommend") return recommendations(ctx, t, chosen, deps);
  if (action === "simulate") return simulation(ctx, t, chosen, parsed.flags);
  return overview(ctx, t, chosen);
}

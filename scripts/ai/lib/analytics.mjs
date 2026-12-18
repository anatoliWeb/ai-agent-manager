import { resolveSettings, runtimeSettings } from "./context.mjs";
import { DAY_MS } from "./ledger.mjs";
import { readOutcomes, summarizeOutcomes } from "./outcomes.mjs";
import { advisorUsageOf, readStats } from "./stats.mjs";

export const BY_FIELDS = ["model", "agent", "provider", "type", "day"];
export const FILTER_KEYS = ["agent", "model", "provider", "type"];
export const DEFAULT_MIN_SAMPLE = 5;
export const MIXED_THRESHOLD_PERCENT = 60;

const TOKEN_KEYS = ["input", "output", "reasoning", "cacheRead", "cacheWrite"];
const DECISIONS = ["accepted", "rejected", "failed", "abandoned"];
const AUTO_TASK = /^task-\d{10,}$/;

const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);
const sum = (values) => values.reduce((total, value) => total + value, 0);
const mean = (values) => (values.length > 0 ? sum(values) / values.length : null);

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function attributionOf(messages) {
  if (messages.length === 0) return { attribution: null, mixed: false };
  const groups = new Map();
  for (const message of messages) {
    const triple = {
      agent: message.agent ?? "unknown",
      model: message.model ?? "unknown",
      provider: message.provider ?? "unknown",
    };
    const key = JSON.stringify(triple);
    const group = groups.get(key) ?? { triple, count: 0 };
    group.count += 1;
    groups.set(key, group);
  }
  const top = [...groups.values()].sort((a, b) => b.count - a.count)[0];
  if (top.count * 100 >= messages.length * MIXED_THRESHOLD_PERCENT) {
    return { attribution: top.triple, mixed: false };
  }
  return { attribution: null, mixed: true };
}

function tokensOf(messages) {
  const tokens = {};
  for (const key of TOKEN_KEYS) {
    const values = messages.map((m) => m.tokens?.[key]).filter((v) => typeof v === "number");
    if (values.length > 0) tokens[key] = sum(values);
  }
  return Object.keys(tokens).length > 0 ? tokens : null;
}

function buildTask(id, outcome, records) {
  const messages = records.filter((record) => record.kind === "message");
  const { attribution, mixed } = attributionOf(messages);
  const tokens = tokensOf(messages);
  const durations = messages.map((m) => m.durationMs).filter((v) => typeof v === "number");
  const tests = outcome?.tests ?? [];
  const reviews = outcome?.reviews ?? [];
  const starts = [outcome?.firstAt, ...records.map((record) => record.at)].filter(
    (at) => typeof at === "number",
  );
  return {
    id,
    type: outcome?.type ?? null,
    openspec: outcome?.openspec ?? null,
    status: outcome?.result ?? "open",
    resultAt: outcome?.resultAt ?? null,
    note: outcome?.note ?? null,
    attribution,
    mixed,
    messages: messages.length,
    tokens,
    tokenTotal: tokens ? sum(Object.values(tokens)) : null,
    timeMs: durations.length > 0 ? sum(durations) : null,
    observed: records.length > 0,
    retries: records.filter((record) => record.kind === "retry").length,
    providerFailures: records.filter((record) => record.kind === "error").length,
    switches: records.filter((record) => record.kind === "switch").length,
    tests:
      tests.length > 0
        ? {
            passed: tests.filter((test) => test.passed).length,
            failed: tests.filter((test) => !test.passed).length,
          }
        : null,
    reviews:
      reviews.length > 0
        ? {
            approved: reviews.filter((review) => review.verdict === "approved").length,
            changesRequested: reviews.filter((review) => review.verdict === "changes_requested")
              .length,
            fixes: sum(reviews.map((review) => review.fixes ?? 0)),
            fixesReported: reviews.some((review) => typeof review.fixes === "number"),
          }
        : null,
    firstAt: Math.min(...starts),
    records,
  };
}

export function collectTasks(ctx, { since, until } = {}) {
  const { stats } = runtimeSettings(ctx);
  const from = since ?? ctx.now() - stats.retentionDays * DAY_MS;
  const inPeriod = (record) => record.at >= from && (until === undefined || record.at <= until);
  const allStats = readStats(ctx).filter((record) => record.kind !== "advisor");
  const outcomeRecords = readOutcomes(ctx);
  const outcomes = summarizeOutcomes(outcomeRecords);
  const byTask = new Map();
  for (const record of allStats) {
    if (typeof record.task !== "string" || record.task === "") continue;
    byTask.set(record.task, [...(byTask.get(record.task) ?? []), record]);
  }
  const active = new Set();
  for (const [id, records] of byTask) if (records.some(inPeriod)) active.add(id);
  for (const record of outcomeRecords) if (inPeriod(record)) active.add(record.task);
  const tasks = [...active]
    .filter((id) => outcomes.has(id) || !AUTO_TASK.test(id))
    .map((id) => buildTask(id, outcomes.get(id), byTask.get(id) ?? []))
    .sort((a, b) => a.firstAt - b.firstAt || a.id.localeCompare(b.id));
  return {
    tasks,
    since: from,
    until: until ?? null,
    records: allStats.filter(inPeriod).length,
    outcomes: outcomeRecords.filter(inPeriod).length,
  };
}

export function publicTask(task) {
  const internal = new Set(["records", "tokenTotal", "observed"]);
  const rest = Object.fromEntries(Object.entries(task).filter(([key]) => !internal.has(key)));
  const reviews = task.reviews
    ? {
        approved: task.reviews.approved,
        changesRequested: task.reviews.changesRequested,
        fixes: task.reviews.fixes,
      }
    : null;
  return { ...rest, reviews };
}

export function filterTasks(tasks, filters = {}) {
  return tasks.filter((task) => {
    for (const key of ["agent", "model", "provider"]) {
      if (filters[key] && task.attribution?.[key] !== filters[key]) return false;
    }
    return !filters.type || task.type === filters.type;
  });
}

function sharedModelNames(tasks) {
  const providers = new Map();
  for (const task of tasks) {
    if (!task.attribution) continue;
    const { model, provider } = task.attribution;
    providers.set(model, new Set([...(providers.get(model) ?? []), provider]));
  }
  return new Set([...providers].filter(([, names]) => names.size > 1).map(([model]) => model));
}

function keyOf(task, by, shared) {
  if (by === "type") return task.type ?? "unknown";
  if (by === "day") return dayOf(task.firstAt);
  if (task.mixed) return "mixed";
  const value = task.attribution?.[by] ?? "unknown";
  return by === "model" && shared.has(value) ? `${task.attribution.provider}/${value}` : value;
}

function tokenSummary(tasks) {
  const withTokens = tasks.filter((task) => task.tokens);
  if (withTokens.length === 0) return null;
  const tokens = {};
  for (const key of TOKEN_KEYS) {
    const values = withTokens.map((task) => task.tokens[key]).filter((v) => v !== undefined);
    tokens[key] = values.length > 0 ? sum(values) : null;
  }
  tokens.total = sum(Object.values(tokens).filter((value) => value !== null));
  return tokens;
}

function perAccepted(decidedTasks, field) {
  const measured = decidedTasks.filter((task) => task[field] !== null);
  const accepted = measured.filter((task) => task.status === "accepted").length;
  return accepted > 0 ? sum(measured.map((task) => task[field])) / accepted : null;
}

export function figuresOf(decidedTasks) {
  const accepted = decidedTasks.filter((task) => task.status === "accepted").length;
  const observed = decidedTasks.filter((task) => task.observed);
  const reviewed = decidedTasks.filter((task) => task.reviews?.fixesReported);
  return {
    decided: decidedTasks.length,
    accepted,
    successRate: decidedTasks.length > 0 ? accepted / decidedTasks.length : null,
    tokensPerTask: mean(decidedTasks.map((task) => task.tokenTotal).filter((v) => v !== null)),
    tokensPerAccepted: perAccepted(decidedTasks, "tokenTotal"),
    timePerTask: mean(decidedTasks.map((task) => task.timeMs).filter((v) => v !== null)),
    timePerAccepted: perAccepted(decidedTasks, "timeMs"),
    retriesPerTask:
      observed.length > 0 ? sum(observed.map((task) => task.retries)) / observed.length : null,
    fixesPerTask:
      reviewed.length > 0
        ? sum(reviewed.map((task) => task.reviews.fixes)) / reviewed.length
        : null,
  };
}

export function decidedOf(tasks) {
  return tasks.filter((task) => !task.mixed && task.status !== "open");
}

export function identityOf(registry, alias) {
  const entry = registry.models.aliases[alias];
  if (!entry) return null;
  const provider = registry.providers.providers[entry.provider]?.opencode;
  return provider ? { alias, provider, model: entry.model } : null;
}

export function wilsonLower(accepted, decided, z = 1.96) {
  if (decided === 0) return 0;
  const p = accepted / decided;
  const z2 = z * z;
  const centre = p + z2 / (2 * decided);
  const margin = z * Math.sqrt((p * (1 - p)) / decided + z2 / (4 * decided * decided));
  return (centre - margin) / (1 + z2 / decided);
}

const typeOf = (task) => task.type ?? "unknown";

export function compareSides(tasks, agent, left, right) {
  const decided = decidedOf(tasks).filter((task) => task.attribution?.agent === agent);
  const on = (identity) =>
    decided.filter(
      (task) =>
        task.attribution.provider === identity.provider &&
        task.attribution.model === identity.model,
    );
  const leftAll = on(left);
  const rightAll = on(right);
  const rightTypes = new Set(rightAll.map(typeOf));
  const comparable = [...new Set(leftAll.map(typeOf))]
    .filter((type) => rightTypes.has(type))
    .sort();
  const within = (list) => list.filter((task) => comparable.includes(typeOf(task)));
  return {
    comparable,
    left: within(leftAll),
    right: within(rightAll),
    leftAll,
    rightAll,
  };
}

export function rowOf(key, tasks, minSample) {
  const counts = { accepted: 0, rejected: 0, failed: 0, abandoned: 0, open: 0 };
  let mixed = 0;
  for (const task of tasks) {
    if (task.mixed) mixed += 1;
    else counts[task.status] += 1;
  }
  const decidedTasks = decidedOf(tasks);
  const decided = decidedTasks.length;
  const enough = decided >= minSample;
  const figures = figuresOf(decidedTasks);
  const observed = tasks.filter((task) => task.observed);
  const times = tasks.map((task) => task.timeMs).filter((value) => value !== null);
  const tokenTasks = tasks.map((task) => task.tokenTotal).filter((value) => value !== null);
  const tested = tasks.filter((task) => task.tests);
  const reviewed = tasks.filter((task) => task.reviews);
  const count = (field) => (observed.length > 0 ? sum(observed.map((task) => task[field])) : null);
  const rounded = (value, digits = 0) => (value === null ? null : round(value, digits));
  return {
    key,
    tasks: tasks.length,
    decided,
    accepted: counts.accepted,
    rejected: counts.rejected,
    failed: counts.failed,
    abandoned: counts.abandoned,
    open: counts.open,
    mixed,
    successRate: enough ? round((counts.accepted / decided) * 100, 1) : null,
    status: enough ? "ok" : "insufficient_data",
    tokens: tokenSummary(tasks),
    tokensPerTask: rounded(mean(tokenTasks)),
    tokensPerAccepted: rounded(figures.tokensPerAccepted),
    time: {
      meanMs: rounded(mean(times)),
      medianMs: rounded(median(times)),
      perAcceptedMs: rounded(figures.timePerAccepted),
    },
    retries: count("retries"),
    retriesPerTask: rounded(
      observed.length > 0 ? sum(observed.map((task) => task.retries)) / observed.length : null,
      2,
    ),
    providerFailures: count("providerFailures"),
    switches: count("switches"),
    tests:
      tested.length > 0
        ? {
            passed: sum(tested.map((task) => task.tests.passed)),
            failed: sum(tested.map((task) => task.tests.failed)),
          }
        : null,
    reviews:
      reviewed.length > 0
        ? {
            approved: sum(reviewed.map((task) => task.reviews.approved)),
            changesRequested: sum(reviewed.map((task) => task.reviews.changesRequested)),
            fixes: sum(reviewed.map((task) => task.reviews.fixes)),
          }
        : null,
  };
}

function seriesOf(tasks, { from, until }) {
  const inPeriod = (at) => at >= from && (until === null || at <= until);
  const days = new Map();
  const entry = (at) => {
    const key = dayOf(at);
    if (!days.has(key)) {
      days.set(key, {
        day: key,
        started: 0,
        accepted: 0,
        rejected: 0,
        failed: 0,
        abandoned: 0,
        messages: 0,
        tokens: null,
        retries: 0,
        providerFailures: 0,
        switches: 0,
      });
    }
    return days.get(key);
  };
  for (const task of tasks) {
    if (inPeriod(task.firstAt)) entry(task.firstAt).started += 1;
    if (!task.mixed && DECISIONS.includes(task.status) && inPeriod(task.resultAt)) {
      entry(task.resultAt)[task.status] += 1;
    }
    for (const record of task.records.filter((item) => inPeriod(item.at))) {
      const day = entry(record.at);
      if (record.kind === "message") {
        day.messages += 1;
        const values = TOKEN_KEYS.map((key) => record.tokens?.[key]).filter(
          (value) => typeof value === "number",
        );
        if (values.length > 0) day.tokens = (day.tokens ?? 0) + sum(values);
      }
      if (record.kind === "retry") day.retries += 1;
      if (record.kind === "error") day.providerFailures += 1;
      if (record.kind === "switch") day.switches += 1;
    }
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

function availabilityOf(tasks) {
  return {
    tokens: tasks.some((task) => task.tokens !== null),
    time: tasks.some((task) => task.timeMs !== null),
    retries: tasks.some((task) => task.observed),
    tests: tasks.some((task) => task.tests !== null),
    reviews: tasks.some((task) => task.reviews !== null),
    type: tasks.some((task) => task.type !== null),
    decisions: tasks.some((task) => !task.mixed && task.status !== "open"),
  };
}

function validMinSample(value) {
  return Number.isInteger(value) && value >= 1 ? value : DEFAULT_MIN_SAMPLE;
}

export function analytics(
  ctx,
  { since, until, by = "model", filters = {}, minSample = DEFAULT_MIN_SAMPLE } = {},
) {
  if (!BY_FIELDS.includes(by)) {
    throw new Error(`invalid --by "${by}" (use ${BY_FIELDS.join("|")})`);
  }
  const { settings, locks } = resolveSettings(ctx);
  const enabled = Boolean(settings.analytics?.enabled);
  const sample = validMinSample(minSample);
  const base = {
    enabled,
    statsEnabled: Boolean(settings.stats?.enabled),
    lockedBy: locks["analytics.enabled"] ?? null,
    statsLockedBy: locks["stats.enabled"] ?? null,
  };
  const collected = enabled
    ? collectTasks(ctx, { since, until })
    : { tasks: [], since: since ?? null, until: until ?? null, records: 0, outcomes: 0 };
  const tasks = filterTasks(collected.tasks, filters);
  const groups = new Map();
  const shared = by === "model" ? sharedModelNames(tasks) : new Set();
  for (const task of tasks) {
    const key = keyOf(task, by, shared);
    groups.set(key, [...(groups.get(key) ?? []), task]);
  }
  const rows = [...groups].map(([key, members]) => rowOf(key, members, sample));
  rows.sort((a, b) =>
    by === "day" ? a.key.localeCompare(b.key) : b.tasks - a.tasks || a.key.localeCompare(b.key),
  );
  const from = collected.since;
  const activeFilters = Object.fromEntries(
    FILTER_KEYS.filter((key) => filters[key]).map((key) => [key, filters[key]]),
  );
  return {
    ...base,
    meta: {
      since: from,
      until: collected.until,
      by,
      minSample: sample,
      filters: activeFilters,
      records: collected.records,
      outcomes: collected.outcomes,
      tasks: tasks.length,
    },
    rows,
    totals: rowOf("total", tasks, sample),
    series: enabled ? seriesOf(tasks, { from, until: collected.until }) : [],
    available: availabilityOf(tasks),
    advisorUsage: advisorUsageOf(
      enabled
        ? readStats(ctx, { since: from, until }).filter((record) => record.kind === "advisor")
        : [],
    ),
  };
}

import { get } from "../api.js";
import { chartOptions, chartsReady, createChartSet, dataset, palette } from "../charts.js";
import {
  add,
  dataTable,
  duration,
  facts,
  fill,
  h,
  notAvailable,
  num,
  section,
  unavailableBlock,
} from "../dom.js";
import { createThrottle } from "../events.js";
import { currentLanguage, t } from "../i18n.js";
import { CHART_INTERVAL_MS } from "../live-map.js";
import { morphChildren, remember } from "../morph.js";
import { renderOff } from "./off.js";

const PERIODS = ["7d", "30d", "90d", "all"];
const GROUPS = ["model", "agent", "provider"];
const SECOND = 1000;
const TOKEN_LABELS = {
  input: "stats.col.input",
  output: "stats.col.output",
  reasoning: "stats.col.reasoning",
  total: "analytics.col.totalTokens",
};

export const seconds = (ms) => (typeof ms === "number" ? Number((ms / SECOND).toFixed(2)) : null);

function successCell(row, minSample) {
  if (row.status === "insufficient_data") {
    return h(
      "span",
      { class: "na", title: t("analytics.needs", { min: minSample, have: row.decided ?? 0 }) },
      t("analytics.notEnough"),
    );
  }
  return typeof row.successRate === "number" ? `${row.successRate.toFixed(1)}%` : notAvailable();
}

function timeCell(value) {
  return typeof value === "number" ? duration(value) : notAvailable();
}

function recorded(value, render) {
  return value ? render(value) : h("span", { class: "na" }, t("analytics.notRecorded"));
}

function rowCells(row, minSample) {
  return [
    row.key,
    num(row.tasks),
    num(row.decided),
    num(row.accepted),
    successCell(row, minSample),
    num(row.tokensPerTask),
    num(row.tokensPerAccepted),
    timeCell(row.time?.meanMs),
    timeCell(row.time?.medianMs),
    timeCell(row.time?.perAcceptedMs),
    num(row.retries),
    num(row.providerFailures),
    num(row.switches),
    recorded(row.tests, (tests) =>
      t("analytics.testsValue", { passed: tests.passed ?? 0, failed: tests.failed ?? 0 }),
    ),
    recorded(row.reviews, (reviews) =>
      t("analytics.reviewsValue", {
        approved: reviews.approved ?? 0,
        changes: reviews.changesRequested ?? 0,
        fixes: reviews.fixes ?? 0,
      }),
    ),
  ];
}

function groupTable(data, group) {
  const minSample = data.meta?.minSample ?? 5;
  return dataTable({
    caption: t("analytics.tableCaption", { group: t(`analytics.group.${group}`) }),
    head: [
      t(`analytics.group.${group}`),
      t("analytics.col.tasks"),
      t("analytics.col.decided"),
      t("analytics.col.accepted"),
      t("analytics.col.successRate"),
      t("analytics.col.tokensPerTask"),
      t("analytics.col.tokensPerAccepted"),
      t("analytics.col.meanTime"),
      t("analytics.col.medianTime"),
      t("analytics.col.timePerAccepted"),
      t("analytics.col.retries"),
      t("analytics.col.providerFailures"),
      t("analytics.col.switches"),
      t("analytics.col.tests"),
      t("analytics.col.reviews"),
    ],
    rows: data.rows.map((row) => rowCells(row, minSample)),
    empty: t("analytics.empty"),
  });
}

function advisorUsage(usage) {
  const tokens = usage?.tokens ?? usage;
  const parts = ["input", "output", "reasoning", "total"]
    .filter((key) => typeof tokens?.[key] === "number")
    .map((key) => `${t(TOKEN_LABELS[key])} ${tokens[key].toLocaleString(currentLanguage())}`);
  const calls = typeof usage?.calls === "number" ? usage.calls : null;
  if (parts.length === 0 && calls === null)
    return h("p", { class: "muted" }, t("analytics.advisorNone"));
  return h(
    "p",
    {},
    t("analytics.advisorUsage"),
    " ",
    parts.join(", "),
    calls === null ? "" : `; ${t("analytics.advisorCalls", { count: calls })}`,
  );
}

function tokenPoint(point) {
  const tokens = point.tokens ?? point;
  const cache =
    typeof tokens.cache === "number"
      ? tokens.cache
      : typeof tokens.cacheRead === "number" || typeof tokens.cacheWrite === "number"
        ? (tokens.cacheRead ?? 0) + (tokens.cacheWrite ?? 0)
        : null;
  return {
    day: point.day ?? point.key,
    input: tokens.input ?? null,
    output: tokens.output ?? null,
    reasoning: tokens.reasoning ?? null,
    total: typeof point.tokens === "number" ? point.tokens : null,
    cache,
  };
}

function chartBlock(title, canvas, note) {
  return h(
    "figure",
    { class: "chart" },
    h("figcaption", {}, title),
    h("div", { class: "chart-box" }, canvas),
    note ?? null,
  );
}

export function hasValues(values) {
  return values.some((value) => typeof value === "number" && Number.isFinite(value));
}

function emptyChart(title, reason) {
  return h("figure", { class: "chart" }, h("figcaption", {}, title), unavailableBlock({ reason }));
}

export async function render(root, ctx) {
  const feature = ctx.features.analytics;
  if (!feature.enabled) {
    renderOff(root, "analytics", feature);
    return;
  }
  const state = {
    since: "30d",
    group: "model",
    agent: "",
    model: "",
    provider: "",
    type: "",
    options: null,
    compare: ["", ""],
  };
  const chartSet = createChartSet();
  const canvases = new Map();
  let specs = [];
  let last = null;
  let closed = false;
  const chartTimer = createThrottle(() => applyCharts(), CHART_INTERVAL_MS);
  const result = h("div", {});
  const selects = {};
  const select = (name, onchange) => {
    selects[name] = h("select", {
      id: `analytics-${name}`,
      onchange: (event) => {
        onchange(event.target.value);
        load();
      },
    });
    return selects[name];
  };
  const field = (name, label, control) =>
    h(
      "div",
      { class: "field", id: `field-${name}` },
      h("label", { for: `analytics-${name}` }, label),
      control,
    );

  const periodSelect = select("since", (value) => {
    state.since = value;
    state.options = null;
  });
  fill(
    periodSelect,
    ...PERIODS.map((value) =>
      h("option", { value, selected: value === state.since }, t(`analytics.period.${value}`)),
    ),
  );
  const groupSelect = select("group", (value) => {
    state.group = value;
  });
  fill(
    groupSelect,
    ...GROUPS.map((value) =>
      h("option", { value, selected: value === state.group }, t(`analytics.group.${value}`)),
    ),
  );
  const filterControls = ["agent", "model", "provider", "type"].map((name) =>
    field(
      name,
      t(`analytics.filter.${name}`),
      select(name, (value) => {
        state[name] = value;
      }),
    ),
  );
  const typeNote = h("p", { class: "muted", hidden: true }, t("analytics.typeUnavailable"));
  const filterSignatures = new Map();

  function fillFilters() {
    for (const name of ["agent", "model", "provider", "type"]) {
      const values = state.options?.[name] ?? [];
      const current = state[name];
      const known = current && !values.includes(current) ? [current] : [];
      const signature = JSON.stringify([values, current]);
      if (filterSignatures.get(name) !== signature) {
        filterSignatures.set(name, signature);
        fill(
          selects[name],
          h("option", { value: "" }, t("analytics.any")),
          ...[...values, ...known].map((value) =>
            h("option", { value, selected: value === current }, value),
          ),
        );
      }
    }
    const hasTypes = (state.options?.type ?? []).length > 0;
    filterControls[3].hidden = !hasTypes;
    typeNote.hidden = hasTypes;
  }

  function query(by, withOptions) {
    return {
      since: state.since === "all" ? "0" : state.since,
      by,
      agent: state.agent,
      model: state.model,
      provider: state.provider,
      type: state.type,
      options: withOptions ? "1" : undefined,
    };
  }

  async function fetchAll() {
    const needOptions = state.options === null;
    const base = query("day", false);
    const [byModel, byAgent, byProvider, daily] = await Promise.all([
      ...GROUPS.map((by, index) => get("/analytics", query(by, needOptions && index === 0))),
      state.type
        ? Promise.resolve(null)
        : get("/stats", {
            since: base.since,
            by: "day",
            agent: state.agent,
            model: state.model,
            provider: state.provider,
          }).catch(() => null),
    ]);
    if (needOptions) state.options = byModel.options ?? {};
    return { sets: { model: byModel, agent: byAgent, provider: byProvider }, daily };
  }

  async function load() {
    try {
      const { sets, daily } = await fetchAll();
      fillFilters();
      draw(sets, daily);
    } catch (error) {
      chartTimer.cancel();
      chartSet.destroy();
      specs = [];
      fill(result, h("p", { class: "error", role: "alert" }, error.data?.error ?? error.message));
    }
  }

  async function refresh(guard) {
    const { sets, daily } = await fetchAll();
    if (guard.closed) return;
    fillFilters();
    draw(sets, daily, { inPlace: true });
  }

  function applyCharts() {
    if (closed) return;
    chartSet.apply(
      specs.map((spec) => {
        const colors = palette();
        return {
          key: spec.key,
          canvas: spec.canvas,
          type: spec.type,
          labels: spec.labels,
          datasets: spec.datasets(colors),
          options: chartOptions(colors, spec.options),
        };
      }),
    );
  }

  function canvasFor(key, label) {
    if (!canvases.has(key)) canvases.set(key, h("canvas", { role: "img", "data-live-keep": "" }));
    const element = canvases.get(key);
    element.setAttribute("aria-label", label);
    return element;
  }

  function draw(sets, daily, { inPlace = false } = {}) {
    last = { sets, daily };
    specs = [];
    const main = sets[state.group];
    const totals = main.totals ?? {};
    const figure = (key, title, chart, note, values) => {
      if (!chartsReady()) return emptyChart(title, t("analytics.noCharts"));
      if (values && !hasValues(values)) return emptyChart(title, t("analytics.noChartData"));
      const element = canvasFor(key, title);
      specs.push({ key, canvas: element, ...chart });
      return chartBlock(title, element, note);
    };
    const keys = main.rows.map((row) => row.key);
    const stacked = Array.isArray(daily?.series) && daily.series.length > 0;
    const days = (stacked ? daily.series : (sets.model.series ?? [])).map(tokenPoint);
    const enough = sets.model.rows.filter(
      (row) => row.status !== "insufficient_data" && typeof row.successRate === "number",
    );
    const lacking = sets.model.rows.filter((row) => row.status === "insufficient_data");
    const bars = (rows, pick, label, index) => ({
      type: "bar",
      labels: rows.map((row) => row.key),
      datasets: (colors) => [dataset(label, rows.map(pick), colors, index)],
      options: {},
    });
    const compareRows = sets.model.rows;
    const [first, second] = state.compare.map((key) => compareRows.find((row) => row.key === key));
    const metric = (pick, labelKey) => ({
      type: "bar",
      labels: [t(labelKey)],
      datasets: (colors) =>
        [first, second].map((row, index) =>
          dataset(row?.key ?? "", [row ? pick(row) : null], colors, index === 0 ? 0 : 1),
        ),
      options: {},
    });

    const compareSelect = (index) =>
      h(
        "div",
        { class: "field" },
        h(
          "label",
          { for: `compare-${index}` },
          t(`analytics.compare.${index === 0 ? "first" : "second"}`),
        ),
        h(
          "select",
          {
            id: `compare-${index}`,
            onchange: (event) => {
              state.compare[index] = event.target.value;
              draw(last.sets, last.daily);
            },
          },
          h("option", { value: "" }, t("analytics.compare.pick")),
          compareRows.map((row) =>
            h("option", { value: row.key, selected: row.key === state.compare[index] }, row.key),
          ),
        ),
      );

    const compareBlock =
      compareRows.length < 2
        ? h("p", { class: "muted" }, t("analytics.compare.needTwo"))
        : h(
            "div",
            {},
            h("div", { class: "filters" }, compareSelect(0), compareSelect(1)),
            first && second
              ? h(
                  "div",
                  { class: "charts" },
                  figure(
                    "compareTokens",
                    t("analytics.chart.compareTokens"),
                    metric(
                      (row) => row.tokensPerAccepted ?? null,
                      "analytics.col.tokensPerAccepted",
                    ),
                    null,
                    [first.tokensPerAccepted, second.tokensPerAccepted],
                  ),
                  figure(
                    "compareTime",
                    t("analytics.chart.compareTime"),
                    metric(
                      (row) => seconds(row.time?.perAcceptedMs),
                      "analytics.col.timePerAccepted",
                    ),
                    null,
                    [first.time?.perAcceptedMs, second.time?.perAcceptedMs],
                  ),
                )
              : h("p", { class: "muted" }, t("analytics.compare.choose")),
          );

    const nodes = [
      main.statsEnabled === false ? h("p", { class: "note" }, t("analytics.statsOff")) : null,
      facts([
        [t("analytics.col.tasks"), num(totals.tasks ?? main.meta?.tasks ?? null)],
        [t("analytics.col.decided"), num(totals.decided ?? null)],
        [t("analytics.col.accepted"), num(totals.accepted ?? null)],
        [t("analytics.minSample"), num(main.meta?.minSample ?? null)],
      ]),
      advisorUsage(main.advisorUsage ?? sets.model.advisorUsage),
      section(
        t("analytics.tableCaption", { group: t(`analytics.group.${state.group}`) }),
        groupTable(main, state.group),
      ),
      section(
        t("analytics.charts"),
        main.rows.length === 0
          ? h("p", { class: "muted" }, t("analytics.empty"))
          : h(
              "div",
              { class: "charts" },
              figure(
                "tokensByDay",
                t("analytics.chart.tokensByDay"),
                {
                  type: "bar",
                  labels: days.map((point) => point.day),
                  datasets: (colors) =>
                    stacked
                      ? ["input", "output", "reasoning", "cache"].map((key, index) =>
                          dataset(
                            t(key === "cache" ? "analytics.cache" : `stats.col.${key}`),
                            days.map((point) => point[key]),
                            colors,
                            index,
                          ),
                        )
                      : [
                          dataset(
                            t("analytics.col.totalTokens"),
                            days.map((point) => point.total),
                            colors,
                            0,
                          ),
                        ],
                  options: { stacked: true },
                },
                null,
                days.flatMap((point) => [
                  point.input,
                  point.output,
                  point.reasoning,
                  point.cache,
                  point.total,
                ]),
              ),
              ...["model", "agent", "provider"].map((by) =>
                figure(
                  `usageBy-${by}`,
                  t("analytics.chart.usageBy", { group: t(`analytics.group.${by}`) }),
                  bars(
                    sets[by].rows,
                    (row) => row.tokens?.total ?? null,
                    t("analytics.col.totalTokens"),
                    0,
                  ),
                  null,
                  sets[by].rows.map((row) => row.tokens?.total),
                ),
              ),
              figure(
                "successByModel",
                t("analytics.chart.successByModel"),
                bars(enough, (row) => row.successRate, t("analytics.col.successRate"), 0),
                lacking.length
                  ? h(
                      "p",
                      { class: "muted" },
                      `${t("analytics.notEnough")}: ${lacking.map((row) => row.key).join(", ")}`,
                    )
                  : null,
                enough.map((row) => row.successRate),
              ),
              figure(
                "meanMedian",
                t("analytics.chart.meanMedian"),
                {
                  type: "bar",
                  labels: keys,
                  datasets: (colors) => [
                    dataset(
                      t("analytics.col.meanTime"),
                      main.rows.map((row) => seconds(row.time?.meanMs)),
                      colors,
                      0,
                    ),
                    dataset(
                      t("analytics.col.medianTime"),
                      main.rows.map((row) => seconds(row.time?.medianMs)),
                      colors,
                      1,
                    ),
                  ],
                  options: {},
                },
                null,
                main.rows.flatMap((row) => [row.time?.meanMs, row.time?.medianMs]),
              ),
              figure(
                "retries",
                t("analytics.chart.retries"),
                bars(main.rows, (row) => row.retries ?? null, t("analytics.col.retries"), 0),
                null,
                main.rows.map((row) => row.retries),
              ),
              figure(
                "tokensPerAccepted",
                t("analytics.chart.tokensPerAccepted"),
                bars(
                  main.rows,
                  (row) => row.tokensPerAccepted ?? null,
                  t("analytics.col.tokensPerAccepted"),
                  0,
                ),
                null,
                main.rows.map((row) => row.tokensPerAccepted),
              ),
              figure(
                "timePerAccepted",
                t("analytics.chart.timePerAccepted"),
                bars(
                  main.rows,
                  (row) => seconds(row.time?.perAcceptedMs),
                  t("analytics.col.timePerAccepted"),
                  1,
                ),
                null,
                main.rows.map((row) => row.time?.perAcceptedMs),
              ),
            ),
      ),
      section(t("analytics.chart.compare"), compareBlock),
    ];
    if (inPlace) {
      morphChildren(result, nodes.filter(Boolean));
      if (chartSet.size === 0 && specs.length > 0) {
        chartTimer.cancel();
        applyCharts();
        chartTimer.mark();
      } else chartTimer.call();
      return;
    }
    chartTimer.cancel();
    fill(result, ...nodes);
    remember(result);
    applyCharts();
    chartTimer.mark();
  }

  add(
    root,
    h("p", { class: "note" }, t("analytics.note"), " ", t("analytics.noteHow")),
    h(
      "form",
      { class: "filters", onsubmit: (event) => event.preventDefault() },
      field("since", t("analytics.period"), periodSelect),
      field("group", t("analytics.groupBy"), groupSelect),
      filterControls,
    ),
    typeNote,
    result,
  );
  await load();
  const unwatch = ctx.live?.watch("analytics", (_topics, guard) => refresh(guard));
  return () => {
    closed = true;
    unwatch?.();
    chartTimer.cancel();
    chartSet.destroy();
  };
}

import { exportUrl, get, post } from "../api.js";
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
import { chartOptions, createChartSet, palette } from "../charts.js";
import { createThrottle } from "../events.js";
import { t } from "../i18n.js";
import { CHART_INTERVAL_MS } from "../live-map.js";
import { morphChildren, remember } from "../morph.js";

const PERIODS = ["24h", "7d", "30d", "90d", "all"];
const FILTERS = ["provider", "model", "agent", "project", "task", "session"];
const BAR_LIMIT = 12;

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function tokenDatasets(source, colors, keys) {
  return keys.map((key, index) => ({
    label: t(`stats.col.${key}`),
    data: source.map((row) => row[key]),
    backgroundColor: colors.series[index],
    borderColor: colors.series[index],
  }));
}

export function chartSpecs(data, canvases) {
  if (!data.available.tokens || data.matched === 0) return [];
  const colors = palette();
  const rows = data.rows.slice(0, BAR_LIMIT);
  const keys = ["input", "output", "reasoning"].filter((key) =>
    data.rows.some((row) => row[key] !== null),
  );
  const specs = [];
  if (rows.length > 0) {
    specs.push({
      key: "bars",
      canvas: canvases.bars,
      type: "bar",
      labels: rows.map((row) => row.key),
      datasets: tokenDatasets(rows, colors, keys),
      options: chartOptions(colors, { stacked: true }),
    });
  }
  if (data.series.length > 0) {
    specs.push({
      key: "days",
      canvas: canvases.days,
      type: "line",
      labels: data.series.map((point) => point.day),
      datasets: tokenDatasets(data.series, colors, keys.slice(0, 2)),
      options: chartOptions(colors, { stacked: false }),
    });
  }
  return specs;
}

function chartBlock(title, canvas) {
  return h(
    "figure",
    { class: "chart" },
    h("figcaption", {}, title),
    h("div", { class: "chart-box" }, canvas),
  );
}

function tableRows(data) {
  const cells = (row) => [
    row.key,
    num(row.messages),
    num(row.input),
    num(row.output),
    num(row.reasoning),
    num(row.cacheRead),
    num(row.cacheWrite),
    duration(row.durationMs),
    row.avgDurationMs === null ? notAvailable() : duration(row.avgDurationMs),
    num(row.retries),
    num(row.errors),
    num(row.switches),
  ];
  return [...data.rows.map(cells), cells({ ...data.totals, key: t("stats.total") })];
}

function summary(data) {
  return h(
    "div",
    {},
    data.enabled
      ? null
      : h(
          "p",
          {},
          t("stats.off"),
          data.lockedBy ? ` (${t("stats.lockedBy", { reason: data.lockedBy })})` : "",
          " ",
          t("stats.offKept"),
        ),
    facts([
      [t("stats.records"), `${num(data.matched)} / ${num(data.records)}`],
      [t("stats.size"), formatBytes(data.bytes)],
      [
        t("stats.retention"),
        t("stats.retentionValue", { days: data.retentionDays, mb: data.maxMegabytes }),
      ],
    ]),
  );
}

export async function render(root, ctx) {
  const state = { since: "30d", by: "model", filters: {} };
  const chartSet = createChartSet();
  const canvases = {
    bars: h("canvas", { role: "img", "data-live-keep": "" }),
    days: h("canvas", { role: "img", "data-live-keep": "" }),
  };
  const optionSignatures = new Map();
  let latest = null;
  let closed = false;
  const chartTimer = createThrottle(() => applyCharts(latest), CHART_INTERVAL_MS);
  const result = h("div", {});
  const filterSelects = Object.fromEntries(
    FILTERS.map((field) => [
      field,
      h("select", {
        id: `filter-${field}`,
        onchange: (event) => {
          state.filters[field] = event.target.value;
          reload();
        },
      }),
    ]),
  );
  const period = h(
    "select",
    {
      id: "period",
      onchange: (event) => {
        state.since = event.target.value;
        reload();
      },
    },
    PERIODS.map((value) =>
      h("option", { value, selected: value === state.since }, t(`stats.period.${value}`)),
    ),
  );
  const groupSelect = h("select", {
    id: "group",
    onchange: (event) => {
      state.by = event.target.value;
      reload();
    },
  });
  const jsonLink = h("a", { class: "button", download: "" }, t("stats.exportJson"));
  const csvLink = h("a", { class: "button", download: "" }, t("stats.exportCsv"));
  const clear = h(
    "button",
    {
      type: "button",
      class: "danger",
      onclick: async () => {
        if (!confirm(t("stats.confirmFirst"))) return;
        if (!confirm(t("stats.confirmSecond"))) return;
        try {
          await post("/stats/clear", { confirm: "yes" });
          ctx.notify(t("stats.cleared"));
          reload();
        } catch (error) {
          ctx.notify(error.message, true);
        }
      },
    },
    t("stats.clear"),
  );

  const field = (id, label, control) =>
    h("div", { class: "field" }, h("label", { for: id }, label), control);

  function params() {
    const since = state.since === "all" ? "0" : state.since;
    return { since, by: state.by, ...state.filters };
  }

  function setOptions(name, select, options, current) {
    const signature = JSON.stringify([options, current]);
    if (optionSignatures.get(name) === signature) return;
    optionSignatures.set(name, signature);
    fill(
      select,
      ...options.map(([value, text]) => h("option", { value, selected: value === current }, text)),
    );
  }

  function syncControls(data) {
    setOptions(
      "group",
      groupSelect,
      data.groups.map((group) => [group, t(`stats.group.${group}`)]),
      state.by,
    );
    for (const name of FILTERS) {
      const select = filterSelects[name];
      const values = data.options[name] ?? [];
      const current = state.filters[name] ?? "";
      const known = current && !values.includes(current) ? [current] : [];
      setOptions(
        name,
        select,
        [["", t("stats.any")], ...[...values, ...known].map((value) => [value, value])],
        current,
      );
      select.closest(".field").hidden = values.length === 0 && !current;
    }
    jsonLink.href = exportUrl({ ...params(), format: "json" });
    csvLink.href = exportUrl({ ...params(), format: "csv" });
  }

  function resultNodes(data) {
    const noTokens = !data.available.tokens;
    canvases.bars.setAttribute(
      "aria-label",
      t("stats.chartBars", { group: t(`stats.group.${data.by}`) }),
    );
    canvases.days.setAttribute("aria-label", t("stats.chartDays"));
    return [
      summary(data),
      data.matched === 0
        ? h("p", { class: "muted" }, t("stats.empty"))
        : h(
            "div",
            {},
            noTokens
              ? unavailableBlock({ reason: t("stats.noTokens") })
              : h(
                  "div",
                  { class: "charts" },
                  chartBlock(
                    t("stats.chartBars", { group: t(`stats.group.${data.by}`) }),
                    canvases.bars,
                  ),
                  chartBlock(t("stats.chartDays"), canvases.days),
                ),
            section(
              t("stats.table", { group: t(`stats.group.${data.by}`) }),
              h("p", { class: "muted" }, t("stats.dashNote")),
              dataTable({
                caption: t("stats.table", { group: t(`stats.group.${data.by}`) }),
                head: [
                  t(`stats.group.${data.by}`),
                  t("stats.col.messages"),
                  t("stats.col.input"),
                  t("stats.col.output"),
                  t("stats.col.reasoning"),
                  t("stats.col.cacheRead"),
                  t("stats.col.cacheWrite"),
                  t("stats.col.time"),
                  t("stats.col.avgTime"),
                  t("stats.col.retries"),
                  t("stats.col.errors"),
                  t("stats.col.switches"),
                ],
                rows: tableRows(data),
              }),
            ),
          ),
    ];
  }

  function applyCharts(data) {
    if (closed || !data) return;
    chartSet.apply(typeof Chart === "undefined" ? [] : chartSpecs(data, canvases));
  }

  function drawResult(data, { inPlace = false } = {}) {
    latest = data;
    if (inPlace) {
      morphChildren(result, resultNodes(data));
      const created =
        chartSet.size === 0 &&
        typeof Chart !== "undefined" &&
        chartSpecs(data, canvases).length > 0;
      if (created) {
        chartTimer.cancel();
        applyCharts(data);
        chartTimer.mark();
      } else chartTimer.call();
      return;
    }
    chartTimer.cancel();
    fill(result, ...resultNodes(data));
    remember(result);
    applyCharts(data);
    chartTimer.mark();
  }

  async function reload() {
    try {
      const data = await get("/stats", params());
      syncControls(data);
      drawResult(data);
    } catch (error) {
      chartTimer.cancel();
      chartSet.destroy();
      fill(result, h("p", { class: "error", role: "alert" }, error.message));
    }
  }

  async function refresh(guard) {
    const data = await get("/stats", params());
    if (guard.closed) return;
    syncControls(data);
    drawResult(data, { inPlace: true });
  }
  add(
    root,
    h(
      "form",
      { class: "filters", onsubmit: (event) => event.preventDefault() },
      field("period", t("stats.period"), period),
      field("group", t("stats.groupBy"), groupSelect),
      FILTERS.map((name) =>
        h(
          "div",
          { class: "field", hidden: true },
          h("label", { for: `filter-${name}` }, t(`stats.group.${name}`)),
          filterSelects[name],
        ),
      ),
    ),
    h("div", { class: "actions" }, jsonLink, csvLink, clear),
    result,
  );
  await reload();
  const unwatch = ctx.live?.watch("stats", (_topics, guard) => refresh(guard));
  return () => {
    closed = true;
    unwatch?.();
    chartTimer.cancel();
    chartSet.destroy();
  };
}

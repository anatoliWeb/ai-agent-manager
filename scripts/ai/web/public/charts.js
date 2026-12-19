export const chartsReady = () => typeof Chart !== "undefined";

export function palette() {
  const style = getComputedStyle(document.documentElement);
  const read = (name) => style.getPropertyValue(name).trim();
  return {
    series: [read("--chart-1"), read("--chart-2"), read("--chart-3"), read("--chart-4")],
    ink: read("--ink"),
    grid: read("--line"),
  };
}

export function chartOptions(colors, { stacked = false, max, horizontal = false } = {}) {
  const scale = { ticks: { color: colors.ink }, grid: { color: colors.grid } };
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    indexAxis: horizontal ? "y" : "x",
    plugins: { legend: { position: "top", labels: { color: colors.ink } } },
    scales: {
      x: { ...scale, stacked },
      y: { ...scale, stacked, beginAtZero: true, ...(max === undefined ? {} : { max }) },
    },
  };
}

export function dataset(label, data, colors, index) {
  return {
    label,
    data,
    backgroundColor: colors.series[index],
    borderColor: colors.series[index],
  };
}

export function drawChart(charts, canvas, type, labels, datasets, options = {}) {
  const colors = palette();
  charts.push(
    new Chart(canvas, {
      type,
      data: { labels, datasets: datasets(colors) },
      options: chartOptions(colors, options),
    }),
  );
}

export function destroyCharts(charts) {
  while (charts.length) charts.pop().destroy();
}

export function createChartSet(resolveChart = () => globalThis.Chart) {
  const charts = new Map();

  function destroy(key) {
    charts.get(key)?.chart.destroy();
    charts.delete(key);
  }

  return {
    apply(specs) {
      const wanted = new Set(specs.map((spec) => spec.key));
      for (const key of [...charts.keys()]) if (!wanted.has(key)) destroy(key);
      for (const spec of specs) {
        const existing = charts.get(spec.key);
        const sameShape =
          existing &&
          existing.canvas === spec.canvas &&
          existing.type === spec.type &&
          existing.chart.data.datasets.length === spec.datasets.length;
        if (sameShape) {
          existing.chart.data.labels = spec.labels;
          spec.datasets.forEach((next, index) => {
            Object.assign(existing.chart.data.datasets[index], next);
          });
          existing.chart.update("none");
          continue;
        }
        destroy(spec.key);
        const Chart = resolveChart();
        const chart = new Chart(spec.canvas, {
          type: spec.type,
          data: { labels: spec.labels, datasets: spec.datasets },
          options: spec.options,
        });
        charts.set(spec.key, { chart, canvas: spec.canvas, type: spec.type });
      }
    },
    destroy() {
      for (const key of [...charts.keys()]) destroy(key);
    },
    get size() {
      return charts.size;
    },
  };
}

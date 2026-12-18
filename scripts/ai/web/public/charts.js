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

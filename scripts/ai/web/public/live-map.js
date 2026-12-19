export const TOPICS = [
  "agents",
  "slots",
  "stats",
  "outcomes",
  "errors",
  "fallback",
  "settings",
  "proposals",
  "session",
];

export const PAGE_TOPICS = {
  dashboard: ["slots", "agents", "fallback", "session", "stats", "errors", "settings"],
  agents: ["agents", "settings", "fallback", "slots"],
  profiles: ["agents", "settings"],
  stats: ["stats", "errors", "fallback"],
  analytics: ["stats", "outcomes"],
  settings: ["settings"],
  sessions: ["slots", "session", "fallback"],
  advisor: ["proposals"],
};

export const CHART_INTERVAL_MS = 5000;
export const REFRESH_INTERVAL_MS = 1000;

export function topicsFor(page) {
  return PAGE_TOPICS[page] ?? [];
}

export function pagesFor(topic) {
  return Object.entries(PAGE_TOPICS)
    .filter(([, topics]) => topics.includes(topic))
    .map(([page]) => page);
}

export function unusedTopics() {
  return TOPICS.filter((topic) => pagesFor(topic).length === 0);
}

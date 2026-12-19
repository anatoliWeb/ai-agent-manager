import { createBus, createLiveClient, createThrottle } from "./events.js";
import { REFRESH_INTERVAL_MS, topicsFor } from "./live-map.js";

export function formatClock(ms, language) {
  return new Date(ms).toLocaleTimeString(language, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function indicatorText(mode, updatedAt, { t, language }) {
  return {
    state: t(`live.state.${mode}`),
    help: t(`live.help.${mode}`),
    updated:
      updatedAt === null ? "" : t("live.updated", { time: formatClock(updatedAt, language) }),
  };
}

export const ICON_MODES = ["unknown", "connecting", "live", "reconnecting", "polling", "offline"];

const RING = { cx: 8, cy: 8, r: 5.5, fill: "none", stroke: "currentColor", "stroke-width": 2 };
const ICONS = {
  unknown: {
    tone: "unknown",
    shape: "dotted-ring",
    parts: [
      ["circle", { ...RING, "stroke-dasharray": "0.1 3.1", "stroke-linecap": "round" }],
      ["line", { x1: 5.5, y1: 8, x2: 10.5, y2: 8, stroke: "currentColor", "stroke-width": 2 }],
    ],
  },
  connecting: { tone: "warn", shape: "ring", parts: [["circle", RING]] },
  live: {
    tone: "ok",
    shape: "disc",
    parts: [["circle", { cx: 8, cy: 8, r: 6, fill: "currentColor" }]],
  },
  reconnecting: {
    tone: "warn",
    shape: "dashed-ring",
    parts: [["circle", { ...RING, "stroke-dasharray": "3 2.3" }]],
  },
  polling: {
    tone: "warn",
    shape: "ring-dot",
    parts: [
      ["circle", RING],
      ["circle", { cx: 8, cy: 8, r: 2, fill: "currentColor" }],
    ],
  },
  offline: {
    tone: "bad",
    shape: "ring-cross",
    parts: [
      ["circle", RING],
      ["line", { x1: 5.6, y1: 5.6, x2: 10.4, y2: 10.4, stroke: "currentColor", "stroke-width": 2 }],
      ["line", { x1: 10.4, y1: 5.6, x2: 5.6, y2: 10.4, stroke: "currentColor", "stroke-width": 2 }],
    ],
  },
};

export function iconSpec(mode) {
  const spec = ICONS[mode] ?? ICONS.unknown;
  return { mode: ICONS[mode] ? mode : "unknown", ...spec };
}

export function drawIcon(svg, mode) {
  const spec = iconSpec(mode);
  const doc = svg.ownerDocument;
  svg.setAttribute("class", `live-icon live-icon--${spec.tone}`);
  svg.setAttribute("data-shape", spec.shape);
  svg.replaceChildren(
    ...spec.parts.map(([tag, attributes]) => {
      const node = doc.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [name, value] of Object.entries(attributes))
        node.setAttribute(name, String(value));
      return node;
    }),
  );
  return spec;
}

export function latencyText(ms, t) {
  return typeof ms === "number" ? t("live.latency", { ms }) : "-";
}

export function popoverContent(snapshot, { t, language }) {
  const clock = (value) => (typeof value === "number" ? formatClock(value, language) : "-");
  const transport = snapshot.transport ? t(`live.transport.${snapshot.transport}`) : "-";
  return {
    title: t("live.pop.title"),
    rows: [
      [t("live.pop.state"), t(`live.state.${snapshot.mode}`)],
      [t("live.pop.transport"), transport],
      [t("live.pop.latency"), latencyText(snapshot.latencyMs, t)],
      [t("live.pop.heartbeat"), clock(snapshot.lastHeartbeat)],
      [t("live.pop.updated"), clock(snapshot.updatedAt)],
      [t("live.pop.version"), snapshot.version ?? "-"],
    ],
    note: t("live.pop.note"),
  };
}

export function popoverReducer(state, event) {
  switch (event) {
    case "enter":
    case "focus":
      return { ...state, open: true };
    case "leave":
      return state.pinned ? state : { open: false, pinned: false };
    case "click":
      return state.pinned ? { open: false, pinned: false } : { open: true, pinned: true };
    case "blur":
    case "escape":
    case "outside":
      return { open: false, pinned: false };
    default:
      return state;
  }
}

export function createLive(env) {
  const { fetchImpl, token, refreshToken, document: doc, now = () => Date.now() } = env;
  const bus = createBus();
  const listeners = new Set();
  let updatedAt = null;
  let started = false;

  const publish = () => {
    for (const listener of [...listeners]) listener();
  };
  const client = createLiveClient({
    fetchImpl,
    token,
    refreshToken,
    bus,
    now,
    onState: publish,
    onUpdate: publish,
    isVisible: () => doc.visibilityState !== "hidden",
    ...env.client,
  });

  function touch() {
    updatedAt = now();
    publish();
  }

  function watch(page, handler) {
    const topics = topicsFor(page);
    const queue = new Set();
    const guard = { closed: false };
    let running = false;

    async function run() {
      if (guard.closed || running || queue.size === 0) return;
      if (doc.visibilityState === "hidden") return;
      running = true;
      const changed = [...queue];
      queue.clear();
      try {
        await handler(changed, guard);
        if (!guard.closed) touch();
      } catch {
        // the page keeps what it shows; the next change tries again
      } finally {
        running = false;
        if (queue.size > 0 && !guard.closed) throttle.call();
      }
    }

    const throttle = createThrottle(run, REFRESH_INTERVAL_MS, env.throttle);
    const off = bus.subscribe(topics, (changed) => {
      for (const topic of changed) queue.add(topic);
      throttle.call();
    });
    const onVisible = () => {
      if (doc.visibilityState === "visible" && queue.size > 0) throttle.call();
    };
    doc.addEventListener("visibilitychange", onVisible);
    return () => {
      guard.closed = true;
      off();
      throttle.cancel();
      doc.removeEventListener("visibilitychange", onVisible);
    };
  }

  return {
    bus,
    client,
    watch,
    touch,
    start() {
      started = true;
      client.start();
      publish();
    },
    measure: (options) => client.measure(options),
    snapshot() {
      return {
        mode: started ? client.mode : "unknown",
        transport: client.transport,
        latencyMs: client.mode === "live" || client.mode === "polling" ? client.latencyMs : null,
        lastHeartbeat: client.lastHeartbeat,
        updatedAt,
        version: client.version,
      };
    },
    stop: () => client.stop(),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get mode() {
      return started ? client.mode : "unknown";
    },
    get updatedAt() {
      return updatedAt;
    },
  };
}

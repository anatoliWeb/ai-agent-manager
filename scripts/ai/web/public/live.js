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

export function createLive(env) {
  const { fetchImpl, token, refreshToken, document: doc, now = () => Date.now() } = env;
  const bus = createBus();
  const listeners = new Set();
  let updatedAt = null;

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
    start: () => client.start(),
    stop: () => client.stop(),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get mode() {
      return client.mode;
    },
    get updatedAt() {
      return updatedAt;
    },
  };
}

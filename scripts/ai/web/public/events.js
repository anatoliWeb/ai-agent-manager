export const STATES = ["connecting", "live", "reconnecting", "polling", "offline"];
export const BACKOFF_MS = [1000, 2000, 5000, 10000, 30000];
export const POLL_MS = 10_000;
export const POLL_AFTER_FAILURES = 3;
export const HIDDEN_PAUSE_MS = 60_000;
export const SILENCE_MS = 45_000;
export const LATENCY_EVERY_MS = 30_000;
export const LATENCY_OPEN_MS = 5_000;
export const GAP_FACTOR = 2.5;
export const STALE_AFTER_MS = 40_000;
export const MAX_FRAME_BYTES = 1024 * 1024;
const JITTER = 0.2;

export function createFrameParser(
  onFrame,
  { maxBytes = MAX_FRAME_BYTES, onError = () => {} } = {},
) {
  let buffer = "";
  let failed = false;
  let dataBytes = 0;
  let skipLineFeed = false;
  let data = [];
  let event = "";
  let id;
  let retry;
  let hasFields = false;

  function fail(reason) {
    failed = true;
    buffer = "";
    data = [];
    dataBytes = 0;
    onError(new Error(reason));
  }

  function dispatch() {
    if (hasFields) {
      onFrame({
        event: event || "message",
        data: data.join("\n"),
        ...(id === undefined ? {} : { id }),
        ...(retry === undefined ? {} : { retry }),
      });
    }
    data = [];
    dataBytes = 0;
    event = "";
    retry = undefined;
    hasFields = false;
  }

  function line(text) {
    if (text.length > maxBytes) return fail("line too long");
    if (text === "") return dispatch();
    if (text.startsWith(":")) return onFrame({ comment: text.slice(1).trim() });
    const colon = text.indexOf(":");
    const name = colon === -1 ? text : text.slice(0, colon);
    let value = colon === -1 ? "" : text.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (name === "data") {
      dataBytes += value.length + 1;
      if (dataBytes > maxBytes) return fail("frame too large");
      data.push(value);
      hasFields = true;
    } else if (name === "event") {
      event = value;
      hasFields = true;
    } else if (name === "id") {
      if (!value.includes("\0")) id = value;
      hasFields = true;
    } else if (name === "retry" && /^\d+$/.test(value)) {
      retry = Number(value);
      hasFields = true;
    }
  }

  return {
    get failed() {
      return failed;
    },
    get buffered() {
      return buffer.length;
    },
    push(chunk) {
      if (failed) return;
      let text = buffer + chunk;
      if (skipLineFeed && text.startsWith("\n")) text = text.slice(1);
      skipLineFeed = false;
      let start = 0;
      for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if (char !== "\n" && char !== "\r") continue;
        line(text.slice(start, index));
        if (failed) return;
        if (char === "\r") {
          if (text[index + 1] === "\n") index += 1;
          else if (index + 1 === text.length) skipLineFeed = true;
        }
        start = index + 1;
      }
      buffer = text.slice(start);
      if (buffer.length > maxBytes) fail("line too long");
    },
  };
}

export function backoffDelay(attempt, random = Math.random) {
  const base = BACKOFF_MS[Math.min(Math.max(attempt, 0), BACKOFF_MS.length - 1)];
  const spread = (random() * 2 - 1) * JITTER;
  return Math.max(0, Math.round(base * (1 + spread)));
}

export function createThrottle(run, intervalMs, tools = {}) {
  const now = tools.now ?? (() => Date.now());
  const setTimer = tools.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = tools.clearTimer ?? ((timer) => clearTimeout(timer));
  let last = -Infinity;
  let timer = null;
  let pending = false;

  function fire() {
    timer = null;
    pending = false;
    last = now();
    return run();
  }

  return {
    call() {
      const wait = last + intervalMs - now();
      if (wait <= 0) {
        if (timer !== null) clearTimer(timer);
        return fire();
      }
      pending = true;
      timer ??= setTimer(fire, wait);
      return undefined;
    },
    flush() {
      if (!pending) return undefined;
      if (timer !== null) clearTimer(timer);
      return fire();
    },
    cancel() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      pending = false;
    },
    mark() {
      last = now();
    },
    get pending() {
      return pending;
    },
  };
}

export function initialConnection() {
  return {
    open: false,
    failures: 0,
    everOpen: false,
    unsupported: false,
    pollOk: false,
    stopped: false,
    online: true,
  };
}

export function reduceConnection(state, event) {
  switch (event) {
    case "open":
      return {
        ...state,
        open: true,
        everOpen: true,
        failures: 0,
        stopped: false,
        unsupported: false,
        pollOk: false,
      };
    case "fail":
      return { ...state, open: false, failures: state.failures + 1 };
    case "unsupported":
      return { ...state, open: false, unsupported: true };
    case "pollOk":
      return { ...state, pollOk: true };
    case "pollFail":
      return { ...state, pollOk: false };
    case "shutdown":
      return { ...state, open: false, stopped: true, failures: state.failures + 1 };
    case "online":
      return { ...state, online: true };
    case "offline":
      return { ...state, online: false };
    case "reset":
      return { ...initialConnection(), online: state.online };
    default:
      return state;
  }
}

export function connectionMode(state) {
  if (!state.online) return "offline";
  if (state.open) return "live";
  if (state.stopped) return "offline";
  if (state.failures === 0 && !state.unsupported && !state.everOpen) return "connecting";
  const falling = state.unsupported || state.failures >= POLL_AFTER_FAILURES;
  if (falling && state.pollOk) return "polling";
  return "reconnecting";
}

export function changedTopics(known, next) {
  return Object.keys(next).filter((topic) => next[topic] !== known?.[topic]);
}

export function isGap(previousTick, currentTick, expectedMs, factor = GAP_FACTOR) {
  if (previousTick === null || previousTick === undefined) return false;
  return currentTick - previousTick > expectedMs * factor;
}

export function createLatencySampler({
  fetchImpl,
  path,
  perf,
  now,
  onBody = () => {},
  onDone = () => {},
}) {
  let ms = null;
  let sampledAt = null;
  let inflight = null;
  const history = [];

  function record(value) {
    ms = Math.max(0, Math.round(value));
    sampledAt = now();
    history.push(ms);
    if (history.length > 5) history.shift();
  }

  function fail() {
    ms = null;
    sampledAt = now();
  }

  return {
    record,
    fail,
    sample({ minAgeMs = 0 } = {}) {
      if (inflight) return inflight;
      if (sampledAt !== null && now() - sampledAt < minAgeMs) return Promise.resolve(ms);
      const started = perf();
      inflight = (async () => {
        try {
          const response = await fetchImpl(path, { cache: "no-store" });
          const elapsed = perf() - started;
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          record(elapsed);
          onBody(await response.json().catch(() => null));
        } catch {
          fail();
        } finally {
          inflight = null;
        }
        onDone();
        return ms;
      })();
      return inflight;
    },
    due(everyMs = LATENCY_EVERY_MS) {
      return inflight === null && (sampledAt === null || now() - sampledAt >= everyMs);
    },
    get ms() {
      return ms;
    },
    get sampledAt() {
      return sampledAt;
    },
    get median() {
      if (history.length === 0) return null;
      const sorted = [...history].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    },
    get inflight() {
      return inflight !== null;
    },
  };
}

export function createBus() {
  const subscriptions = new Set();
  let queued = new Set();
  let scheduled = false;

  function deliver() {
    scheduled = false;
    const topics = queued;
    queued = new Set();
    for (const subscription of [...subscriptions]) {
      const mine = subscription.topics.filter((topic) => topics.has(topic));
      if (mine.length === 0) continue;
      try {
        const result = subscription.handler(mine);
        result?.catch?.(() => {});
      } catch {
        // one failing page must not stop the others
      }
    }
  }

  return {
    subscribe(topics, handler) {
      const subscription = { topics: [...topics], handler };
      subscriptions.add(subscription);
      return () => subscriptions.delete(subscription);
    },
    emit(topics) {
      for (const topic of topics) queued.add(topic);
      if (queued.size === 0 || scheduled) return;
      scheduled = true;
      queueMicrotask(deliver);
    },
    get size() {
      return subscriptions.size;
    },
  };
}

function headersFor(token, extra = {}) {
  return { "X-AAM-Token": token, Accept: "text/event-stream", ...extra };
}

const tokenOf = (token) => (typeof token === "function" ? token() : token);

export function createLiveClient(options) {
  const {
    fetchImpl,
    token,
    bus,
    refreshToken = async () => false,
    onState = () => {},
    onUpdate = () => {},
    now = () => Date.now(),
    random = Math.random,
    timers = {
      set: (fn, ms) => setTimeout(fn, ms),
      clear: (timer) => clearTimeout(timer),
    },
    streamPath = "/api/events",
    changesPath = "/api/changes",
    healthPath = "/api/health",
    perf = () => performance.now(),
    isVisible = () => true,
    pollMs = POLL_MS,
    silenceMs = SILENCE_MS,
    hiddenPauseMs = HIDDEN_PAUSE_MS,
  } = options;

  let connection = initialConnection();
  let mode = "connecting";
  let controller = null;
  let reconnectTimer = null;
  let pollTimer = null;
  let silenceTimer = null;
  let hiddenTimer = null;
  let started = false;
  let paused = false;
  let pollRunning = false;
  let tokenRetried = false;
  let lastEventId;
  let instance;
  let versions = null;
  let lastActivity = 0;
  let generation = 0;
  let lastHeartbeat = null;
  let version = null;
  let tickAt = null;
  const latency = createLatencySampler({
    fetchImpl,
    path: healthPath,
    perf,
    now,
    onBody: (body) => {
      if (body?.version) version = String(body.version);
    },
    onDone: () => onUpdate(),
  });

  function apply(event) {
    connection = reduceConnection(connection, event);
    const next = connectionMode(connection);
    if (next !== mode) {
      mode = next;
      onState(mode);
    }
  }

  function learn(snapshotInstance, topics) {
    const first = versions === null;
    const foreign = instance !== undefined && instance !== snapshotInstance;
    const changed = first ? [] : foreign ? Object.keys(topics) : changedTopics(versions, topics);
    instance = snapshotInstance;
    if (foreign) lastEventId = undefined;
    versions = { ...topics };
    if (changed.length > 0) bus.emit(changed);
  }

  function invalidate(payload) {
    if (!payload || !Array.isArray(payload.topics)) return;
    const stale = payload.topics.filter(
      (topic) => (payload.versions?.[topic] ?? Infinity) > (versions?.[topic] ?? 0),
    );
    versions = { ...versions, ...payload.versions };
    if (stale.length > 0) bus.emit(stale);
  }

  function handleFrame(frame, mine) {
    if (mine !== generation) return;
    lastActivity = now();
    lastHeartbeat = lastActivity;
    if (frame.comment !== undefined) {
      onUpdate();
      return;
    }
    if (frame.id !== undefined && /^\d+$/.test(frame.id)) lastEventId = frame.id;
    let payload;
    try {
      payload = frame.data ? JSON.parse(frame.data) : undefined;
    } catch {
      return;
    }
    if (frame.event === "hello" && payload) {
      learn(payload.instance, payload.topics ?? {});
      if (payload.version) version = String(payload.version);
      apply("open");
      stopPolling();
      latency.sample();
    } else if (frame.event === "invalidate") {
      invalidate(payload);
    } else if (frame.event === "resync") {
      bus.emit(Object.keys(versions ?? {}));
    } else if (frame.event === "shutdown") {
      apply("shutdown");
    }
  }

  function clearTimers() {
    for (const timer of [reconnectTimer, silenceTimer]) if (timer !== null) timers.clear(timer);
    reconnectTimer = silenceTimer = null;
  }

  function stopPolling() {
    if (pollTimer !== null) timers.clear(pollTimer);
    pollTimer = null;
  }

  function schedulePoll() {
    if (pollTimer !== null || !started || paused) return;
    pollTimer = timers.set(async () => {
      pollTimer = null;
      const current = now();
      const gap = isGap(tickAt, current, pollMs);
      tickAt = current;
      if (gap) return wake();
      await poll();
      if (!connection.open) schedulePoll();
    }, pollMs);
  }

  async function poll() {
    if (!started || paused || pollRunning) return;
    pollRunning = true;
    try {
      const sentAt = perf();
      const response = await fetchImpl(changesPath, {
        headers: { "X-AAM-Token": tokenOf(token) },
        cache: "no-store",
      });
      const elapsed = perf() - sentAt;
      if (response.status === 403) await refreshToken();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (!connection.open) {
        latency.record(elapsed);
        onUpdate();
      }
      const body = await response.json();
      if (connection.open) return;
      learn(body.instance, body.topics ?? {});
      apply("pollOk");
    } catch {
      apply("pollFail");
    } finally {
      pollRunning = false;
    }
  }

  function afterFailure(event) {
    apply(event);
    if (!started || paused) return;
    if (connection.unsupported || connection.failures >= POLL_AFTER_FAILURES) {
      if (pollTimer === null) {
        poll().then(() => {
          if (!connection.open) schedulePoll();
        });
      }
    }
    const delay = connection.unsupported
      ? backoffDelay(BACKOFF_MS.length - 1, random)
      : backoffDelay(connection.failures - 1, random);
    reconnectTimer = timers.set(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function watchSilence(mine) {
    const every = Math.max(1000, Math.floor(silenceMs / 3));
    const check = () => {
      silenceTimer = null;
      if (mine !== generation || !connection.open) return;
      const current = now();
      const gap = isGap(tickAt, current, every);
      tickAt = current;
      if (gap) {
        wake();
        return;
      }
      if (current - lastActivity > silenceMs) {
        controller?.abort();
        return;
      }
      if (isVisible() && latency.due()) latency.sample();
      silenceTimer = timers.set(check, every);
    };
    tickAt = now();
    silenceTimer = timers.set(check, every);
  }

  function wake() {
    if (!started || paused) return;
    generation += 1;
    controller?.abort();
    clearTimers();
    stopPolling();
    tokenRetried = false;
    connection = reduceConnection(connection, "reset");
    apply("fail");
    connect();
  }

  async function connect() {
    if (!started || paused) return;
    generation += 1;
    const mine = generation;
    clearTimers();
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    const extra = {};
    if (lastEventId !== undefined) extra["Last-Event-ID"] = lastEventId;
    if (instance !== undefined) extra["X-AAM-Instance"] = instance;
    let response;
    try {
      response = await fetchImpl(streamPath, {
        headers: headersFor(tokenOf(token), extra),
        cache: "no-store",
        signal,
      });
    } catch {
      if (mine === generation && !signal.aborted) afterFailure("fail");
      return;
    }
    if (mine !== generation) return;
    if (response.status === 403 && !tokenRetried) {
      tokenRetried = true;
      let renewed = false;
      try {
        renewed = await refreshToken();
      } catch {
        renewed = false;
      }
      if (mine !== generation) return;
      if (renewed) return connect();
    }
    const type = response.headers?.get?.("content-type") ?? "text/event-stream";
    if (!response.ok || !/^text\/event-stream/i.test(type)) {
      afterFailure("fail");
      return;
    }
    if (response.ok) tokenRetried = false;
    if (!response.body || typeof response.body.getReader !== "function") {
      afterFailure("unsupported");
      return;
    }
    const decoder = new TextDecoder();
    let parseFailed = false;
    const parser = createFrameParser((frame) => handleFrame(frame, mine), {
      onError: () => {
        parseFailed = true;
      },
    });
    const reader = response.body.getReader();
    lastActivity = now();
    watchSilence(mine);
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
        if (parseFailed) {
          reader.cancel().catch(() => {});
          break;
        }
      }
    } catch {
      // the connection ended; handled below
    }
    if (mine !== generation) return;
    if (silenceTimer !== null) timers.clear(silenceTimer);
    silenceTimer = null;
    if (signal.aborted && paused) return;
    afterFailure(connection.stopped && !connection.open ? "none" : "fail");
  }

  function pause() {
    if (paused || !started) return;
    paused = true;
    generation += 1;
    controller?.abort();
    clearTimers();
    stopPolling();
  }

  function resume() {
    if (!paused || !started) return;
    paused = false;
    connection = reduceConnection(connection, "reset");
    mode = "connecting";
    onState(mode);
    connect();
  }

  return {
    start() {
      if (started) return;
      started = true;
      apply("reset");
      connect();
    },
    stop() {
      started = false;
      generation += 1;
      controller?.abort();
      clearTimers();
      stopPolling();
      if (hiddenTimer !== null) timers.clear(hiddenTimer);
      hiddenTimer = null;
    },
    hidden() {
      if (hiddenTimer !== null || !started) return;
      hiddenTimer = timers.set(() => {
        hiddenTimer = null;
        pause();
      }, hiddenPauseMs);
    },
    visible() {
      if (hiddenTimer !== null) timers.clear(hiddenTimer);
      hiddenTimer = null;
      if (paused) return resume();
      if (connection.open && now() - lastActivity > STALE_AFTER_MS) return wake();
      if (connection.open && latency.due()) latency.sample();
      return undefined;
    },
    setOnline(online) {
      apply(online ? "online" : "offline");
      if (online) wake();
    },
    wake,
    measure({ minAgeMs = LATENCY_OPEN_MS } = {}) {
      if (!started || paused) return Promise.resolve(latency.ms);
      return latency.sample({ minAgeMs: version === null ? 0 : minAgeMs });
    },
    get latencyMs() {
      return latency.ms;
    },
    get latencyMedian() {
      return latency.median;
    },
    get lastHeartbeat() {
      return lastHeartbeat;
    },
    get version() {
      return version;
    },
    get instance() {
      return instance ?? null;
    },
    get transport() {
      if (mode === "live") return "sse";
      return mode === "polling" ? "polling" : null;
    },
    get mode() {
      return mode;
    },
    get versions() {
      return versions ? { ...versions } : null;
    },
    get paused() {
      return paused;
    },
  };
}

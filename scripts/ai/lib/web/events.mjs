import { closeSync, openSync, readSync, readdirSync, statSync, watch } from "node:fs";
import { join } from "node:path";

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

export const DEFAULTS = {
  heartbeatMs: 15_000,
  debounceMs: 200,
  coalesceMs: 500,
  pollMs: 5_000,
  idleMs: 30_000,
  minScanMs: 1_000,
  ringSize: 200,
  maxStreams: 8,
  retryMs: 3_000,
  maxPendingBytes: 256 * 1024,
};

const MAX_TAIL_BYTES = 64 * 1024;
const MAX_PROPOSAL_FILES = 200;
const IGNORED = /(\.tmp|\.lock)(\.|$)|\.tmp$|\.lock$/i;
const FILE_TOPICS = {
  "slots.json": ["slots"],
  "leases.json": ["slots"],
  "state.json": ["agents", "fallback"],
  "session.json": ["session"],
  "task-current.json": ["session"],
  "stats.jsonl": ["stats"],
  "outcomes.jsonl": ["outcomes"],
  "log.jsonl": ["fallback"],
};
const FAILURE_KINDS = /"kind"\s*:\s*"(error|retry|switch)"/g;

function signatureOf(path) {
  try {
    const info = statSync(path);
    return `${Math.trunc(info.mtimeMs)}:${info.size}`;
  } catch {
    return "-";
  }
}

export function proposalsSignature(dir) {
  try {
    const names = readdirSync(dir)
      .filter((name) => !IGNORED.test(name))
      .sort();
    if (names.length === 0) return "-";
    const newest = names.slice(-MAX_PROPOSAL_FILES);
    return `${names.length}|${newest.map((name) => `${name}:${signatureOf(join(dir, name))}`).join("|")}`;
  } catch {
    return "-";
  }
}

function directoryId(dir) {
  try {
    const info = statSync(dir);
    return `${info.dev}:${info.ino}`;
  } catch {
    return null;
  }
}

export function frameOf({ id, event, data, retry }) {
  let text = "";
  if (retry !== undefined) text += `retry: ${retry}\n`;
  if (id !== undefined) text += `id: ${id}\n`;
  if (event) text += `event: ${event}\n`;
  if (data !== undefined) text += `data: ${JSON.stringify(data)}\n`;
  return `${text}\n`;
}

export function createHub(ctx, options = {}) {
  const config = { ...DEFAULTS, ...options.timing };
  const watchFn = options.watch ?? watch;
  const now = options.now ?? (() => Date.now());
  const instance = options.instance ?? "";
  const version = options.version ?? "";
  const runtimeDir = ctx.paths.runtime;
  const dotDir = ctx.paths.dot;
  const proposalsDir = join(runtimeDir, "advisor", "proposals");
  const files = Object.keys(FILE_TOPICS).map((name) => [name, join(runtimeDir, name)]);

  const versions = Object.fromEntries(TOPICS.map((topic) => [topic, 0]));
  const signatures = new Map();
  const lastEmit = new Map();
  const pending = new Set();
  const ring = [];
  const clients = new Set();
  const watchers = new Map();
  const watched = new Map();
  let seq = 0;
  let statsSize = 0;
  let primed = false;
  let active = false;
  let closed = false;
  let lastScanAt = -Infinity;
  let debounceTimer = null;
  let flushTimer = null;
  let pollTimer = null;
  let heartbeatTimer = null;
  let idleTimer = null;

  const signatureFor = (key, path) =>
    key === "proposals" ? proposalsSignature(path) : signatureOf(path);
  const tracked = () => [...files, ["local.json", ctx.paths.local], ["proposals", proposalsDir]];

  function readAppended(from, size) {
    const start = Math.max(from, size - MAX_TAIL_BYTES);
    const length = size - start;
    if (length <= 0) return "";
    let descriptor;
    try {
      descriptor = openSync(ctx.paths.stats, "r");
      const buffer = Buffer.alloc(length);
      const read = readSync(descriptor, buffer, 0, length, start);
      return buffer.subarray(0, read).toString("utf8");
    } catch {
      return "";
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
    }
  }

  function statsTopics(topics) {
    topics.add("stats");
    let size;
    try {
      size = statSync(ctx.paths.stats).size;
    } catch {
      statsSize = 0;
      return;
    }
    if (size > statsSize) {
      const text = readAppended(statsSize, size);
      for (const match of text.matchAll(FAILURE_KINDS)) {
        topics.add("errors");
        if (match[1] === "switch") topics.add("fallback");
      }
    }
    statsSize = size;
  }

  function prime() {
    if (primed) return;
    primed = true;
    for (const [key, path] of tracked()) signatures.set(key, signatureFor(key, path));
    try {
      statsSize = statSync(ctx.paths.stats).size;
    } catch {
      statsSize = 0;
    }
  }

  function scan() {
    prime();
    lastScanAt = now();
    const topics = new Set();
    for (const [key, path] of tracked()) {
      const next = signatureFor(key, path);
      if (next === signatures.get(key)) continue;
      signatures.set(key, next);
      if (key === "stats.jsonl") statsTopics(topics);
      else if (key === "local.json") ["settings", "agents"].forEach((topic) => topics.add(topic));
      else if (key === "proposals") topics.add("proposals");
      else for (const topic of FILE_TOPICS[key]) topics.add(topic);
    }
    if (topics.size > 0) mark([...topics]);
    if (active) {
      closeStaleWatchers();
      ensureWatchers();
    }
    return topics.size;
  }

  function mark(topics) {
    for (const topic of topics) {
      if (!(topic in versions)) continue;
      versions[topic] += 1;
      pending.add(topic);
    }
    scheduleFlush();
  }

  function snapshot() {
    return { instance, seq, topics: { ...versions }, at: now() };
  }

  function write(client, text) {
    if (client.closed) return;
    try {
      client.res.write(text);
      if (client.res.writableLength > config.maxPendingBytes) drop(client);
    } catch {
      drop(client);
    }
  }

  function broadcast(text) {
    for (const client of [...clients]) write(client, text);
  }

  function emit(topics) {
    seq += 1;
    const event = {
      seq,
      topics,
      versions: Object.fromEntries(topics.map((topic) => [topic, versions[topic]])),
      at: now(),
    };
    ring.push(event);
    if (ring.length > config.ringSize) ring.shift();
    broadcast(frameOf({ id: seq, event: "invalidate", data: event }));
  }

  function flush() {
    flushTimer = null;
    if (closed) return;
    const at = now();
    const due = [];
    let wait = Infinity;
    for (const topic of pending) {
      const remaining = (lastEmit.get(topic) ?? -Infinity) + config.coalesceMs - at;
      if (remaining <= 0) due.push(topic);
      else wait = Math.min(wait, remaining);
    }
    if (due.length > 0) {
      for (const topic of due) {
        pending.delete(topic);
        lastEmit.set(topic, at);
      }
      emit(due);
    }
    if (pending.size > 0 && Number.isFinite(wait)) {
      flushTimer = setTimeout(flush, Math.max(wait, 10));
      flushTimer.unref?.();
    }
  }

  function scheduleFlush() {
    if (flushTimer || closed) return;
    flushTimer = setTimeout(flush, 0);
    flushTimer.unref?.();
  }

  function scheduleScan() {
    if (debounceTimer || closed) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      scan();
    }, config.debounceMs);
    debounceTimer.unref?.();
  }

  function attachWatcher(key, dir) {
    if (watchers.has(key)) return;
    try {
      const watcher = watchFn(dir, { persistent: false }, (_kind, name) => {
        if (name && IGNORED.test(String(name))) return;
        scheduleScan();
      });
      watcher.on?.("error", () => {
        try {
          watcher.close();
        } catch {
          // already closed
        }
        watchers.delete(key);
      });
      watchers.set(key, watcher);
      watched.set(key, directoryId(dir));
    } catch {
      // missing folder, EMFILE or an unsupported file system: the periodic check still runs
    }
  }

  function closeStaleWatchers() {
    for (const [key, dir] of [
      ["runtime", runtimeDir],
      ["dot", dotDir],
      ["proposals", proposalsDir],
    ]) {
      if (!watchers.has(key) || directoryId(dir) === watched.get(key)) continue;
      try {
        watchers.get(key).close();
      } catch {
        // already closed
      }
      watchers.delete(key);
      watched.delete(key);
    }
  }

  function ensureWatchers() {
    attachWatcher("runtime", runtimeDir);
    attachWatcher("dot", dotDir);
    attachWatcher("proposals", proposalsDir);
  }

  function start() {
    if (active || closed) return;
    active = true;
    prime();
    ensureWatchers();
    pollTimer = setInterval(scan, config.pollMs);
    pollTimer.unref?.();
    heartbeatTimer = setInterval(() => broadcast(": ping\n\n"), config.heartbeatMs);
    heartbeatTimer.unref?.();
  }

  function stop() {
    active = false;
    clearTimeout(debounceTimer);
    clearTimeout(idleTimer);
    debounceTimer = idleTimer = null;
    clearInterval(pollTimer);
    clearInterval(heartbeatTimer);
    pollTimer = heartbeatTimer = null;
    for (const watcher of watchers.values()) {
      try {
        watcher.close();
      } catch {
        // already closed
      }
    }
    watchers.clear();
    watched.clear();
  }

  function drop(client) {
    if (client.closed) return;
    client.closed = true;
    clients.delete(client);
    client.res.off("close", client.onGone);
    client.res.off("error", client.onGone);
    try {
      if (!client.res.writableEnded) client.res.destroy();
    } catch {
      // the socket is gone
    }
    if (clients.size === 0 && active && !closed) {
      idleTimer = setTimeout(stop, config.idleMs);
      idleTimer.unref?.();
    }
  }

  function hasRoom() {
    return !closed && clients.size < config.maxStreams;
  }

  function attach(res, { lastEventId, knownInstance } = {}) {
    if (!hasRoom()) return false;
    const client = { res, closed: false };
    client.onGone = () => drop(client);
    res.on("close", client.onGone);
    res.on("error", client.onGone);
    clients.add(client);
    clearTimeout(idleTimer);
    idleTimer = null;
    start();
    prime();
    scan();
    const hello = {
      instance,
      version,
      seq,
      topics: { ...versions },
      heartbeatSeconds: Math.round(config.heartbeatMs / 1000),
    };
    write(client, frameOf({ retry: config.retryMs }));
    write(client, frameOf({ id: seq, event: "hello", data: hello }));
    if (lastEventId !== undefined) replay(client, lastEventId, knownInstance);
    return true;
  }

  function replay(client, lastEventId, knownInstance) {
    const oldest = ring.length > 0 ? ring[0].seq : seq + 1;
    const foreign = knownInstance !== instance;
    if (foreign || lastEventId > seq || lastEventId < oldest - 1) {
      write(client, frameOf({ id: seq, event: "resync", data: { seq, at: now() } }));
      return;
    }
    for (const event of ring) {
      if (event.seq > lastEventId)
        write(client, frameOf({ id: event.seq, event: "invalidate", data: event }));
    }
  }

  function refresh() {
    if (!closed && now() - lastScanAt >= config.minScanMs) scan();
    return snapshot();
  }

  async function shutdown() {
    if (closed) return;
    closed = true;
    const ending = [...clients].map(
      (client) =>
        new Promise((resolve) => {
          if (client.closed) return resolve();
          const timer = setTimeout(resolve, 300);
          timer.unref?.();
          try {
            client.res.end(
              frameOf({ id: seq, event: "shutdown", data: { seq, at: now() } }),
              () => {
                clearTimeout(timer);
                resolve();
              },
            );
          } catch {
            resolve();
          }
        }),
    );
    await Promise.all(ending);
    for (const client of [...clients]) drop(client);
    clearTimeout(flushTimer);
    flushTimer = null;
    pending.clear();
    stop();
  }

  return {
    prime,
    scan,
    refresh,
    snapshot,
    attach,
    hasRoom,
    shutdown,
    close: shutdown,
    mark,
    get clientCount() {
      return clients.size;
    },
    get watching() {
      return active;
    },
    get watcherCount() {
      return watchers.size;
    },
    config,
  };
}

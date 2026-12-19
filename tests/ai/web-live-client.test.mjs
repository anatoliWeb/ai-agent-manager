import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { before } from "node:test";
import { TOPICS as SERVER_TOPICS } from "../../scripts/ai/lib/web/events.mjs";
import { PUBLIC, installDom, installFetch, loadPublic } from "./web-dom-stub.mjs";

installDom();
installFetch({});

let events;
let map;
let live;
let chartsModule;
let i18n;

before(async () => {
  events = await loadPublic("events.js");
  map = await loadPublic("live-map.js");
  live = await loadPublic("live.js");
  chartsModule = await loadPublic("charts.js");
  i18n = await loadPublic("i18n.js");
  await i18n.loadLanguage();
});

const catalog = (lang) => JSON.parse(readFileSync(join(PUBLIC, "i18n", `${lang}.json`), "utf8"));
const settle = () => new Promise((resolve) => setImmediate(resolve));

function parseAll(parser, chunks) {
  const frames = [];
  const instance = parser(frames);
  for (const chunk of chunks) instance.push(chunk);
  return frames;
}

const parser = (frames) => events.createFrameParser((frame) => frames.push(frame));

test("frame parser: complete frames, comments and the retry field", () => {
  const frames = parseAll(parser, [
    'retry: 3000\n\n: ping\n\nid: 4\nevent: invalidate\ndata: {"seq":4}\n\n',
  ]);
  assert.deepEqual(frames, [
    { event: "message", data: "", retry: 3000 },
    { comment: "ping" },
    { event: "invalidate", data: '{"seq":4}', id: "4" },
  ]);
});

test("frame parser: chunks split anywhere give the same frames", () => {
  const text =
    'id: 1\nevent: hello\ndata: {"a":1}\n\n: ping\n\nid: 2\nevent: invalidate\ndata: {"b":2}\n\n';
  const whole = parseAll(parser, [text]);
  for (let size = 1; size < text.length; size += 3) {
    const chunks = [];
    for (let at = 0; at < text.length; at += size) chunks.push(text.slice(at, at + size));
    assert.deepEqual(parseAll(parser, chunks), whole, `chunk size ${size}`);
  }
  assert.equal(whole.length, 3);
});

test("frame parser: multi-line data, CRLF and lone CR line ends", () => {
  const frames = parseAll(parser, [
    "event: x\r\ndata: one\r\ndata: two\r\n\r\n",
    "data: a\rdata: b\r\r",
  ]);
  assert.deepEqual(frames, [
    { event: "x", data: "one\ntwo" },
    { event: "message", data: "a\nb" },
  ]);
  const split = parseAll(parser, ["data: a\r", "\ndata: b\r\n\r", "\n"]);
  assert.deepEqual(split, [{ event: "message", data: "a\nb" }]);
});

test("frame parser: a missing space after the colon and unknown fields are tolerated", () => {
  const frames = parseAll(parser, ["data:tight\nunknown: x\n\n", "event\n\n", "data\n\n"]);
  assert.deepEqual(frames[0], { event: "message", data: "tight" });
});

test("F7: a 3 MiB line without a line end is dropped, reported once, and memory stays bounded", () => {
  const frames = [];
  const errors = [];
  const instance = events.createFrameParser((frame) => frames.push(frame), {
    onError: (error) => errors.push(error.message),
  });
  const chunk = "x".repeat(64 * 1024);
  let largest = 0;
  for (let index = 0; index < 48; index += 1) {
    instance.push(chunk);
    largest = Math.max(largest, instance.buffered);
  }
  assert.equal(errors.length, 1);
  assert.equal(instance.failed, true);
  assert.equal(instance.buffered, 0);
  assert.ok(largest <= events.MAX_FRAME_BYTES, `buffered ${largest}`);
  instance.push("data: later\n\n");
  assert.deepEqual(frames, [], "a failed parser ignores later input");
});

test("F7: a frame with endless data lines is dropped at 1 MiB, a normal one still passes", () => {
  const errors = [];
  const frames = [];
  const instance = events.createFrameParser((frame) => frames.push(frame), {
    onError: (error) => errors.push(error.message),
  });
  const line = `data: ${"y".repeat(1000)}\n`;
  for (let index = 0; index < 1200 && !instance.failed; index += 1) instance.push(line);
  assert.equal(errors.length, 1);
  assert.equal(frames.length, 0);
  assert.equal(instance.buffered, 0);

  const small = [];
  const fine = events.createFrameParser((frame) => small.push(frame), {
    onError: () => assert.fail(),
  });
  fine.push(`data: ${"z".repeat(900 * 1024)}\n\n`);
  assert.equal(small.length, 1);
  assert.equal(small[0].data.length, 900 * 1024);

  const wholeChunk = [];
  const single = events.createFrameParser(() => {}, {
    onError: (error) => wholeChunk.push(error.message),
  });
  single.push(`data: ${"q".repeat(3 * 1024 * 1024)}\n\n`);
  assert.equal(wholeChunk.length, 1);
});

test("F7: an oversized stream makes the client reconnect", async () => {
  const server = fakeServer();
  const { client, timers } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1 });
  await settle();
  assert.equal(client.mode, "live");
  server.streams[0].push("x".repeat(1024 * 1024 + 10));
  await settle();
  await settle();
  assert.equal(client.mode, "reconnecting");
  timers.advance(1000);
  await settle();
  assert.equal(server.streams.length, 2, "the stream is opened again");
  client.stop();
});
test("backoff follows 1, 2, 5, 10, 30 seconds and stays inside the jitter bounds", () => {
  const base = [1000, 2000, 5000, 10000, 30000, 30000, 30000];
  base.forEach((expected, attempt) => {
    assert.equal(
      events.backoffDelay(attempt, () => 0.5),
      expected,
    );
    const low = events.backoffDelay(attempt, () => 0);
    const high = events.backoffDelay(attempt, () => 1);
    assert.equal(low, Math.round(expected * 0.8));
    assert.equal(high, Math.round(expected * 1.2));
    for (let index = 0; index < 50; index += 1) {
      const value = events.backoffDelay(attempt);
      assert.ok(value >= low && value <= high, `${attempt}: ${value}`);
    }
  });
  assert.equal(
    events.backoffDelay(-4, () => 0.5),
    1000,
  );
});

function fakeTimers() {
  const list = [];
  let clock = 0;
  return {
    now: () => clock,
    set(fn, ms) {
      const timer = { fn, ms, due: clock + ms, active: true };
      list.push(timer);
      return timer;
    },
    clear(timer) {
      if (timer) timer.active = false;
    },
    advance(ms) {
      clock += ms;
      for (const timer of list.filter((item) => item.active && item.due <= clock)) {
        timer.active = false;
        timer.fn();
      }
    },
    get active() {
      return list.filter((timer) => timer.active);
    },
    list,
  };
}

test("throttle: runs at once, then at most once per interval, with a trailing run", () => {
  const timers = fakeTimers();
  const runs = [];
  const throttle = events.createThrottle(() => runs.push(timers.now()), 5000, {
    now: timers.now,
    setTimer: timers.set,
    clearTimer: timers.clear,
  });
  throttle.call();
  assert.deepEqual(runs, [0]);
  for (let index = 0; index < 20; index += 1) {
    timers.advance(100);
    throttle.call();
  }
  assert.deepEqual(runs, [0]);
  assert.equal(throttle.pending, true);
  timers.advance(3000);
  assert.deepEqual(runs, [0, 5000]);
  assert.equal(throttle.pending, false);
  timers.advance(6000);
  throttle.call();
  assert.deepEqual(runs, [0, 5000, 11000]);
});

test("throttle: cancel drops the trailing run, mark counts a direct draw, flush runs it now", () => {
  const timers = fakeTimers();
  const runs = [];
  const throttle = events.createThrottle(() => runs.push(timers.now()), 1000, {
    now: timers.now,
    setTimer: timers.set,
    clearTimer: timers.clear,
  });
  throttle.mark();
  throttle.call();
  assert.deepEqual(runs, []);
  assert.equal(throttle.pending, true);
  throttle.cancel();
  timers.advance(5000);
  assert.deepEqual(runs, []);
  throttle.call();
  timers.advance(10);
  throttle.call();
  throttle.flush();
  assert.equal(runs.length, 2);
});

test("connection state machine: the five modes", () => {
  const run = (...steps) =>
    steps.reduce((state, step) => events.reduceConnection(state, step), events.initialConnection());
  const mode = (state) => events.connectionMode(state);
  assert.equal(mode(run()), "connecting");
  assert.equal(mode(run("open")), "live");
  assert.equal(mode(run("open", "fail")), "reconnecting");
  assert.equal(mode(run("fail")), "reconnecting");
  assert.equal(mode(run("fail", "fail", "pollOk")), "reconnecting");
  assert.equal(mode(run("fail", "fail", "fail", "pollOk")), "polling");
  assert.equal(mode(run("fail", "fail", "fail", "pollOk", "pollFail")), "reconnecting");
  assert.equal(mode(run("unsupported", "pollOk")), "polling");
  assert.equal(mode(run("unsupported")), "reconnecting");
  assert.equal(mode(run("fail", "fail", "fail", "pollOk", "open")), "live");
  assert.equal(mode(run("open", "shutdown")), "offline");
  assert.equal(mode(run("open", "shutdown", "fail")), "offline");
  assert.equal(mode(run("open", "shutdown", "open")), "live");
  assert.equal(mode(run("open", "offline")), "offline");
  assert.equal(mode(run("open", "offline", "online")), "live");
  assert.deepEqual(events.STATES, ["connecting", "live", "reconnecting", "polling", "offline"]);
});

test("changedTopics compares counters", () => {
  assert.deepEqual(events.changedTopics({ a: 1, b: 2 }, { a: 1, b: 3, c: 1 }), ["b", "c"]);
  assert.deepEqual(events.changedTopics(null, { a: 0 }), ["a"]);
  assert.deepEqual(events.changedTopics({ a: 1 }, { a: 1 }), []);
});

test("bus: merges one tick into one call, filters by subscription, survives a failing page", async () => {
  const bus = events.createBus();
  const calls = [];
  bus.subscribe(["stats", "errors"], (topics) => calls.push(["stats-page", topics]));
  bus.subscribe(["settings"], () => {
    throw new Error("broken page");
  });
  const off = bus.subscribe(["settings", "agents"], (topics) =>
    calls.push(["settings-page", topics]),
  );
  bus.emit(["stats"]);
  bus.emit(["errors", "settings"]);
  bus.emit([]);
  await settle();
  assert.deepEqual(calls, [
    ["stats-page", ["stats", "errors"]],
    ["settings-page", ["settings"]],
  ]);
  off();
  assert.equal(bus.size, 2);
  bus.emit(["settings"]);
  await settle();
  assert.equal(calls.length, 2);
});

function fakeServer() {
  const requests = [];
  const streams = [];
  const polls = { responses: [], fail: false };
  const health = { requests: 0, fail: false, version: "9.9.9" };
  const server = {
    requests,
    streams,
    polls,
    health,
    streamRequests: () => requests.filter((request) => request.url === "/api/events"),
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, headers: options.headers ?? {}, signal: options.signal });
      if (url === "/api/health") {
        health.requests += 1;
        if (health.fail) return { ok: false, status: 500, headers: new Headers() };
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ ok: true, instance: "i1", version: health.version }),
        };
      }
      if (url === "/api/changes") {
        if (polls.fail) throw new TypeError("network");
        const body = polls.responses.shift() ?? { ok: true, instance: "i1", topics: { stats: 1 } };
        return { ok: true, status: 200, json: async () => body, headers: new Headers() };
      }
      if (server.refuse) {
        if (server.refuse === "throw") throw new TypeError("network");
        return { ok: false, status: server.refuse, headers: new Headers() };
      }
      if (server.noBody) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "text/event-stream" }),
        };
      }
      let controller;
      const body = new ReadableStream({
        start(c) {
          controller = c;
        },
      });
      options.signal?.addEventListener("abort", () => {
        try {
          controller.error(new DOMException("aborted", "AbortError"));
        } catch {
          // already closed
        }
      });
      const encoder = new TextEncoder();
      const stream = {
        push: (text) => {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            // the request was aborted
          }
        },
        end: () => controller.close(),
        hello: (instance, topics, seq = 0) =>
          stream.push(
            `id: ${seq}\nevent: hello\ndata: ${JSON.stringify({ instance, seq, topics })}\n\n`,
          ),
        invalidate: (seq, topics, versions) =>
          stream.push(
            `id: ${seq}\nevent: invalidate\ndata: ${JSON.stringify({ seq, topics, versions })}\n\n`,
          ),
      };
      streams.push(stream);
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/event-stream; charset=utf-8" }),
        body,
      };
    },
  };
  return server;
}

let perfClock = 0;

async function elapse(timers, server, totalMs, { pingEveryMs = 15000, stepMs = 5000 } = {}) {
  for (let spent = 0; spent < totalMs; spent += stepMs) {
    timers.advance(stepMs);
    if ((spent + stepMs) % pingEveryMs === 0) server.streams.at(-1)?.push(": ping\n\n");
    await settle();
  }
}

function makeClient(server, extra = {}) {
  const timers = fakeTimers();
  const bus = events.createBus();
  const states = [];
  const topicLog = [];
  bus.subscribe(map.TOPICS, (topics) => topicLog.push(topics));
  const client = events.createLiveClient({
    fetchImpl: server.fetchImpl,
    token: "secret-token",
    bus,
    onState: (mode) => states.push(mode),
    now: timers.now,
    perf: () => (perfClock += 7),
    random: () => 0.5,
    timers,
    ...extra,
  });
  return { client, timers, states, topicLog, bus };
}

test("client: the stream request carries the token only in a header", async () => {
  const server = fakeServer();
  const { client } = makeClient(server);
  client.start();
  await settle();
  assert.equal(server.requests[0].url, "/api/events");
  assert.equal(server.requests[0].headers["X-AAM-Token"], "secret-token");
  assert.equal(server.requests[0].headers["Last-Event-ID"], undefined);
  assert.ok(!server.requests[0].url.includes("secret-token"));
  client.stop();
});

test("client: hello makes it live, an invalidation refreshes only the changed topics", async () => {
  const server = fakeServer();
  const { client, states, topicLog } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1, settings: 1 });
  await settle();
  assert.equal(client.mode, "live");
  assert.deepEqual(states, ["live"]);
  assert.deepEqual(topicLog, []);
  server.streams[0].invalidate(1, ["stats"], { stats: 2 });
  await settle();
  assert.deepEqual(topicLog, [["stats"]]);
  server.streams[0].invalidate(1, ["stats"], { stats: 2 });
  await settle();
  assert.equal(topicLog.length, 1, "a repeated or replayed event does not refresh again");
  client.stop();
});

test("client: a lost stream reconnects with Last-Event-ID and refreshes what changed", async () => {
  const server = fakeServer();
  const { client, timers, states, topicLog } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1, settings: 1 });
  server.streams[0].invalidate(7, ["stats"], { stats: 2 });
  await settle();
  topicLog.length = 0;
  server.streams[0].end();
  await settle();
  assert.equal(client.mode, "reconnecting");
  assert.equal(timers.active.length, 1);
  assert.equal(timers.active[0].ms, 1000);
  timers.advance(1000);
  await settle();
  assert.equal(server.streamRequests().at(-1).headers["Last-Event-ID"], "7");
  assert.equal(server.streamRequests().at(-1).headers["X-AAM-Instance"], "i1");
  server.streams[1].hello("i1", { stats: 2, settings: 5 }, 9);
  await settle();
  assert.equal(client.mode, "live");
  assert.deepEqual(topicLog, [["settings"]]);
  assert.deepEqual(states, ["live", "reconnecting", "live"]);
  client.stop();
});

test("client: another instance after a server restart refreshes every topic", async () => {
  const server = fakeServer();
  const { client, timers, topicLog } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("old", { stats: 4, settings: 2 });
  await settle();
  server.streams[0].end();
  await settle();
  timers.advance(1000);
  await settle();
  server.streams[1].hello("new", { stats: 1, settings: 1 });
  await settle();
  assert.deepEqual(topicLog.flat().sort(), ["settings", "stats"]);
  assert.equal(server.streamRequests().at(-1).headers["Last-Event-ID"], "0");
  client.stop();
});

test("client: three failed attempts start polling of /api/changes while the stream keeps retrying", async () => {
  const server = fakeServer();
  server.refuse = "throw";
  server.polls.responses.push({ ok: true, instance: "i1", topics: { stats: 1 } });
  const { client, timers, states, topicLog } = makeClient(server);
  client.start();
  await settle();
  assert.equal(client.mode, "reconnecting");
  assert.deepEqual(
    timers.active.map((timer) => timer.ms),
    [1000],
  );
  timers.advance(1000);
  await settle();
  assert.deepEqual(
    timers.active.map((timer) => timer.ms),
    [2000],
  );
  assert.equal(server.requests.filter((request) => request.url === "/api/changes").length, 0);
  timers.advance(2000);
  await settle();
  await settle();
  assert.equal(server.requests.filter((request) => request.url === "/api/changes").length, 1);
  assert.equal(client.mode, "polling");
  assert.ok(states.includes("polling"));
  const delays = timers.active.map((timer) => timer.ms).sort((a, b) => a - b);
  assert.deepEqual(delays, [5000, 10000]);

  server.polls.responses.push({ ok: true, instance: "i1", topics: { stats: 3 } });
  timers.advance(10000);
  await settle();
  await settle();
  assert.deepEqual(topicLog, [["stats"]]);
  assert.equal(client.mode, "polling");

  server.refuse = undefined;
  timers.advance(10000);
  await settle();
  server.streams.at(-1).hello("i1", { stats: 3 });
  await settle();
  assert.equal(client.mode, "live");
  assert.equal(timers.active.filter((timer) => timer.ms === 10000).length, 0, "polling stopped");
  client.stop();
});

test("client: an unreachable server shows Reconnecting, never Polling, and recovers", async () => {
  const server = fakeServer();
  server.refuse = "throw";
  server.polls.fail = true;
  const { client, timers } = makeClient(server);
  client.start();
  for (let index = 0; index < 6; index += 1) {
    await settle();
    timers.advance(40000);
  }
  await settle();
  assert.equal(client.mode, "reconnecting");
  server.refuse = undefined;
  server.polls.fail = false;
  timers.advance(40000);
  await settle();
  server.streams.at(-1).hello("i2", { stats: 1 });
  await settle();
  assert.equal(client.mode, "live");
  client.stop();
});

test("client: a refusal such as 403 or 429 counts as a failed attempt", async () => {
  for (const status of [403, 429, 500]) {
    const server = fakeServer();
    server.refuse = status;
    const { client } = makeClient(server);
    client.start();
    await settle();
    assert.equal(client.mode, "reconnecting", String(status));
    client.stop();
  }
});

test("client: after a panel restart the old token is refused once, a new one is read and the stream opens", async () => {
  const server = fakeServer();
  let current = "old-token";
  const original = server.fetchImpl;
  server.fetchImpl = async (url, options = {}) => {
    if (url === "/api/events" && options.headers["X-AAM-Token"] !== "new-token") {
      server.requests.push({ url, headers: options.headers });
      return { ok: false, status: 403, headers: new Headers() };
    }
    return original(url, options);
  };
  let renewals = 0;
  const { client } = makeClient(server, {
    token: () => current,
    refreshToken: async () => {
      renewals += 1;
      current = "new-token";
      return true;
    },
  });
  client.start();
  await settle();
  server.streams[0].hello("fresh", { stats: 1 });
  await settle();
  assert.equal(client.mode, "live");
  assert.equal(renewals, 1);
  assert.deepEqual(
    server.requests
      .filter((request) => request.url === "/api/events")
      .map((r) => r.headers["X-AAM-Token"]),
    ["old-token", "new-token"],
  );
  client.stop();
});

test("client: a refused token that cannot be renewed counts as a failed attempt", async () => {
  const server = fakeServer();
  server.refuse = 403;
  const { client } = makeClient(server, { refreshToken: async () => false });
  client.start();
  await settle();
  assert.equal(client.mode, "reconnecting");
  client.stop();
});

test("client: a response without a readable body falls back to polling", async () => {
  const server = fakeServer();
  server.noBody = true;
  const { client, timers } = makeClient(server);
  client.start();
  await settle();
  await settle();
  assert.equal(client.mode, "polling");
  assert.equal(server.requests.filter((request) => request.url === "/api/changes").length, 1);
  assert.ok(
    timers.active.some((timer) => timer.ms >= 24000),
    "the stream is retried in the background",
  );
  client.stop();
});

test("client: the shutdown event shows Offline and a restarted panel brings it back", async () => {
  const server = fakeServer();
  const { client, timers, topicLog } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1 });
  server.streams[0].push('id: 3\nevent: shutdown\ndata: {"seq":3}\n\n');
  server.streams[0].end();
  await settle();
  assert.equal(client.mode, "offline");
  timers.advance(1000);
  await settle();
  server.streams[1].hello("i9", { stats: 1 });
  await settle();
  assert.equal(client.mode, "live");
  assert.deepEqual(topicLog.flat(), ["stats"]);
  client.stop();
});

test("client: a silent stream is dropped and reopened", async () => {
  const server = fakeServer();
  const { client, timers } = makeClient(server, { silenceMs: 6000 });
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1 });
  await settle();
  timers.advance(2000);
  server.streams[0].push(": ping\n\n");
  await settle();
  timers.advance(2000);
  assert.equal(client.mode, "live");
  timers.advance(6000);
  await settle();
  assert.equal(client.mode, "reconnecting");
  timers.advance(1000);
  await settle();
  assert.equal(server.streams.length, 2);
  client.stop();
});

test("client: a tab hidden for over 60 seconds closes the stream and resyncs when visible", async () => {
  const server = fakeServer();
  const { client, timers, topicLog } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1, settings: 1 });
  await settle();
  client.hidden();
  await elapse(timers, server, 30000);
  assert.equal(client.paused, false);
  client.visible();
  assert.equal(server.streams.length, 1, "a short absence keeps the stream");
  client.hidden();
  await elapse(timers, server, 65000);
  assert.equal(client.paused, true);
  assert.equal(server.requests[0].signal.aborted, true);
  const before = server.requests.length;
  timers.advance(60000);
  await settle();
  assert.equal(server.requests.length, before, "no request while paused");
  client.visible();
  await settle();
  server.streams[1].hello("i1", { stats: 5, settings: 1 });
  await settle();
  assert.equal(client.mode, "live");
  assert.deepEqual(topicLog, [["stats"]]);
  client.stop();
});

test("client: stop aborts the request and clears every timer", async () => {
  const server = fakeServer();
  const { client, timers } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1 });
  await settle();
  client.hidden();
  client.stop();
  assert.equal(server.requests[0].signal.aborted, true);
  assert.equal(timers.active.length, 0);
});

test("client: browser offline and online switch the mode", async () => {
  const server = fakeServer();
  const { client } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1 });
  await settle();
  client.setOnline(false);
  assert.equal(client.mode, "offline");
  client.setOnline(true);
  assert.equal(client.mode, "reconnecting", "the old stream is dropped after the network returns");
  await settle();
  assert.equal(server.streams.length, 2);
  server.streams[1].hello("i1", { stats: 1 });
  await settle();
  assert.equal(client.mode, "live");
  client.stop();
});

test("the page map: every page and the advisor list declare topics, every server topic is used", () => {
  const pages = [
    "dashboard",
    "agents",
    "profiles",
    "stats",
    "analytics",
    "settings",
    "sessions",
    "advisor",
  ];
  assert.deepEqual(Object.keys(map.PAGE_TOPICS).sort(), [...pages].sort());
  for (const page of pages) assert.ok(map.topicsFor(page).length > 0, page);
  assert.deepEqual(map.unusedTopics(), []);
  assert.deepEqual([...map.TOPICS].sort(), [...SERVER_TOPICS].sort());
  for (const topics of Object.values(map.PAGE_TOPICS)) {
    for (const topic of topics) assert.ok(SERVER_TOPICS.includes(topic), topic);
  }
  const expected = {
    dashboard: ["slots", "agents", "fallback", "session", "stats", "errors", "settings"],
    agents: ["agents", "settings", "fallback", "slots"],
    profiles: ["agents", "settings"],
    stats: ["stats", "errors", "fallback"],
    analytics: ["stats", "outcomes"],
    settings: ["settings"],
    sessions: ["slots", "session", "fallback"],
    advisor: ["proposals"],
  };
  for (const [page, topics] of Object.entries(expected)) {
    assert.deepEqual([...map.topicsFor(page)].sort(), [...topics].sort(), page);
  }
  assert.deepEqual(map.pagesFor("outcomes"), ["analytics"]);
  assert.deepEqual(map.pagesFor("proposals"), ["advisor"]);
  assert.deepEqual(map.topicsFor("nowhere"), []);
});

test("every page module subscribes to its own entry of the map", () => {
  for (const page of Object.keys(map.PAGE_TOPICS)) {
    const text = readFileSync(
      join(PUBLIC, "pages", `${page === "sessions" ? "sessions" : page}.js`),
      "utf8",
    );
    assert.match(text, new RegExp(`live\\??\\.watch\\("${page}"`), page);
  }
});

test("live indicator text is localized and shows the last update in local time", () => {
  for (const lang of ["en", "uk"]) {
    i18n.setLanguage(lang);
    const names = new Set();
    for (const mode of events.STATES) {
      const text = live.indicatorText(mode, null, { t: i18n.t, language: lang });
      assert.equal(text.state, catalog(lang)[`live.state.${mode}`]);
      assert.equal(text.help, catalog(lang)[`live.help.${mode}`]);
      assert.equal(text.updated, "");
      names.add(text.state);
    }
    assert.equal(names.size, 5, "every state has its own words, not only a colour");
    const at = new Date(2026, 11, 19, 8, 5, 9).getTime();
    const text = live.indicatorText("live", at, { t: i18n.t, language: lang });
    assert.match(text.updated, /08:05:09/);
    assert.equal(text.updated, i18n.t("live.updated", { time: live.formatClock(at, lang) }));
  }
  i18n.setLanguage("en");
});

test("the new keys exist with identical names and placeholders in both catalogs", () => {
  const en = catalog("en");
  const uk = catalog("uk");
  const keys = [
    "live.label",
    ...events.STATES.flatMap((mode) => [`live.state.${mode}`, `live.help.${mode}`]),
    "live.updated",
    "settings.changedElsewhere",
    "settings.reload",
    "dashboard.leases",
  ];
  for (const key of keys) {
    assert.ok(key in en && key in uk, key);
    const holders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    assert.deepEqual(holders(uk[key]), holders(en[key]), key);
    assert.notEqual(uk[key], en[key], `${key} is translated`);
  }
});

test("the live watcher refreshes once per interval, only when visible, and releases on stop", async () => {
  const timers = fakeTimers();
  const doc = globalThis.document;
  const calls = [];
  const handle = live.createLive({
    fetchImpl: async () => {
      throw new Error("no network in this test");
    },
    token: "t",
    document: doc,
    now: timers.now,
    throttle: { now: timers.now, setTimer: timers.set, clearTimer: timers.clear },
  });
  const stop = handle.watch("stats", async (topics) => {
    calls.push(topics);
  });
  handle.bus.emit(["stats"]);
  await settle();
  assert.deepEqual(calls, [["stats"]]);
  assert.equal(handle.updatedAt, 0);
  handle.bus.emit(["errors"]);
  handle.bus.emit(["fallback"]);
  await settle();
  assert.equal(calls.length, 1, "inside the interval nothing runs");
  timers.advance(1000);
  await settle();
  assert.deepEqual(calls[1].sort(), ["errors", "fallback"]);

  doc.visibilityState = "hidden";
  handle.bus.emit(["stats"]);
  timers.advance(2000);
  await settle();
  assert.equal(calls.length, 2, "a hidden page does not refresh");
  doc.visibilityState = "visible";
  doc.fire("visibilitychange");
  timers.advance(1000);
  await settle();
  assert.equal(calls.length, 3);

  stop();
  handle.bus.emit(["stats"]);
  timers.advance(5000);
  await settle();
  assert.equal(calls.length, 3);
  assert.equal(handle.bus.size, 0);
});

test("the live watcher keeps the page when a refresh fails and never overlaps two refreshes", async () => {
  const timers = fakeTimers();
  const handle = live.createLive({
    fetchImpl: async () => ({}),
    token: "t",
    document: globalThis.document,
    now: timers.now,
    throttle: { now: timers.now, setTimer: timers.set, clearTimer: timers.clear },
  });
  let running = 0;
  let overlap = 0;
  let release;
  let attempts = 0;
  handle.watch("settings", async () => {
    attempts += 1;
    running += 1;
    overlap = Math.max(overlap, running);
    await new Promise((resolve) => {
      release = resolve;
    });
    running -= 1;
    if (attempts === 1) throw new Error("server hiccup");
  });
  handle.bus.emit(["settings"]);
  await settle();
  handle.bus.emit(["settings"]);
  timers.advance(2000);
  await settle();
  assert.equal(attempts, 1);
  release();
  await settle();
  timers.advance(2000);
  await settle();
  assert.equal(attempts, 2, "the queued change ran after the first refresh");
  release();
  await settle();
  assert.equal(overlap, 1);
  assert.notEqual(handle.updatedAt, null);
});

test("chart set: updates the same chart in place and recreates it only when the shape changes", () => {
  const created = [];
  class FakeChart {
    constructor(canvas, config) {
      this.canvas = canvas;
      this.data = config.data;
      this.config = config;
      this.updates = [];
      this.destroyed = false;
      created.push(this);
    }

    update(mode) {
      this.updates.push(mode);
    }

    destroy() {
      this.destroyed = true;
    }
  }
  const set = chartsModule.createChartSet(() => FakeChart);
  const canvas = {};
  const spec = (values, extra = {}) => ({
    key: "bars",
    canvas,
    type: "bar",
    labels: values.map((_, index) => `k${index}`),
    datasets: [{ label: "in", data: values }],
    options: {},
    ...extra,
  });
  set.apply([spec([1, 2])]);
  assert.equal(created.length, 1);
  set.apply([spec([3, 4, 5])]);
  assert.equal(created.length, 1, "same chart object");
  assert.deepEqual(created[0].data.datasets[0].data, [3, 4, 5]);
  assert.deepEqual(created[0].data.labels, ["k0", "k1", "k2"]);
  assert.deepEqual(created[0].updates, ["none"]);
  set.apply([spec([1], { type: "line" })]);
  assert.equal(created.length, 2);
  assert.equal(created[0].destroyed, true);
  set.apply([]);
  assert.equal(created[1].destroyed, true);
  assert.equal(set.size, 0);
  set.apply([spec([1])]);
  set.destroy();
  assert.equal(created.at(-1).destroyed, true);
});

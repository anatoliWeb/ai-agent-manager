import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { before, mock } from "node:test";
import { PUBLIC, installDom, installFetch, loadPublic } from "./web-dom-stub.mjs";

const { document } = installDom();
installFetch({});

let events;
let live;
let i18n;

before(async () => {
  events = await loadPublic("events.js");
  live = await loadPublic("live.js");
  i18n = await loadPublic("i18n.js");
  await i18n.loadLanguage();
});

const catalog = (lang) => JSON.parse(readFileSync(join(PUBLIC, "i18n", `${lang}.json`), "utf8"));
const settle = () => new Promise((resolve) => setImmediate(resolve));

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
    get created() {
      return list.length;
    },
  };
}

function fakeServer() {
  const requests = [];
  const streams = [];
  const state = { health: { requests: 0, fail: false, version: "0.2.4" }, refuse: false, polls: 0 };
  const server = {
    requests,
    streams,
    state,
    count: (url) => requests.filter((request) => request.url === url).length,
    async fetchImpl(url, options = {}) {
      requests.push({ url, headers: options.headers ?? {}, signal: options.signal });
      if (url === "/api/health") {
        state.health.requests += 1;
        if (state.health.fail) throw new TypeError("network");
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ ok: true, instance: "i1", version: state.health.version }),
        };
      }
      if (url === "/api/changes") {
        state.polls += 1;
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ ok: true, instance: "i1", topics: { stats: 1 } }),
        };
      }
      if (state.refuse) return { ok: false, status: 500, headers: new Headers() };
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
          // closed
        }
      });
      const encoder = new TextEncoder();
      const stream = {
        push(text) {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            // aborted
          }
        },
        hello: (instance, topics, version = "0.2.4") =>
          stream.push(
            `id: 0\nevent: hello\ndata: ${JSON.stringify({ instance, version, seq: 0, topics })}\n\n`,
          ),
      };
      streams.push(stream);
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/event-stream" }),
        body,
      };
    },
  };
  return server;
}

let perfClock = 0;

function makeClient(server, extra = {}) {
  const timers = fakeTimers();
  const bus = events.createBus();
  const topicLog = [];
  const states = [];
  bus.subscribe(["stats", "settings"], (topics) => topicLog.push(topics));
  const client = events.createLiveClient({
    fetchImpl: server.fetchImpl,
    token: "t",
    bus,
    onState: (mode) => states.push(mode),
    now: timers.now,
    perf: () => (perfClock += 7),
    random: () => 0.5,
    timers,
    ...extra,
  });
  return { client, timers, topicLog, states };
}

async function elapse(timers, server, totalMs, { pingEveryMs = 15000, stepMs = 5000 } = {}) {
  for (let spent = 0; spent < totalMs; spent += stepMs) {
    timers.advance(stepMs);
    if ((spent + stepMs) % pingEveryMs === 0) server.streams.at(-1)?.push(": ping\n\n");
    await settle();
  }
}

test("icon: tone and shape per state, five states plus unknown, shape differs from colour", () => {
  const expectedTone = {
    live: "ok",
    connecting: "warn",
    reconnecting: "warn",
    polling: "warn",
    offline: "bad",
    unknown: "unknown",
  };
  const shapes = new Set();
  for (const [mode, tone] of Object.entries(expectedTone)) {
    const spec = live.iconSpec(mode);
    assert.equal(spec.tone, tone, mode);
    assert.equal(spec.mode, mode);
    assert.ok(spec.parts.length > 0, mode);
    shapes.add(spec.shape);
  }
  assert.equal(shapes.size, 6, "every state has its own shape, not only its own colour");
  const warn = ["connecting", "reconnecting", "polling"].map((mode) => live.iconSpec(mode).shape);
  assert.equal(new Set(warn).size, 3, "the three yellow states differ by shape");
  assert.equal(live.iconSpec("nonsense").mode, "unknown");
  assert.deepEqual(live.ICON_MODES.slice().sort(), Object.keys(expectedTone).sort());
});

test("icon: drawIcon builds SVG children and the tone class", () => {
  for (const mode of live.ICON_MODES) {
    const svg = document.createElement("svg");
    const spec = live.drawIcon(svg, mode);
    assert.equal(svg.getAttribute("class"), `live-icon live-icon--${spec.tone}`);
    assert.equal(svg.getAttribute("data-shape"), spec.shape);
    assert.equal(svg.childNodes.length, spec.parts.length);
    assert.ok(svg.childNodes.every((node) => ["CIRCLE", "LINE"].includes(node.nodeName)));
  }
});

function luminance(hex) {
  const channels = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("icon colours keep at least 3:1 against the page in the light and the dark theme", () => {
  const css = readFileSync(join(PUBLIC, "styles.css"), "utf8");
  const dark = css.slice(css.indexOf("prefers-color-scheme: dark"));
  const light = css.slice(0, css.indexOf("prefers-color-scheme: dark"));
  const read = (text, name) => new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(text)?.[1];
  for (const [label, scope] of [
    ["light", light],
    ["dark", dark],
  ]) {
    const background = read(scope, "bg") ?? read(light, "bg");
    for (const tone of ["ok", "warn", "bad", "unknown"]) {
      const colour = read(scope, `ind-${tone}`);
      assert.ok(colour, `${label} ${tone}`);
      assert.ok(
        contrast(colour, background) >= 3,
        `${label} ${tone}: ${contrast(colour, background)}`,
      );
    }
  }
});

test("latency sampler: one request in flight, throttled, a failure is unknown and not Online", async () => {
  let clock = 0;
  let perfNow = 0;
  let calls = 0;
  let fail = false;
  const sampler = events.createLatencySampler({
    path: "/api/health",
    now: () => clock,
    perf: () => perfNow,
    fetchImpl: async () => {
      calls += 1;
      perfNow += 12;
      if (fail) throw new TypeError("down");
      return { ok: true, json: async () => ({ version: "1" }) };
    },
  });
  const first = sampler.sample();
  const second = sampler.sample();
  assert.equal(first, second, "the same promise");
  assert.equal(sampler.inflight, true);
  assert.equal(await first, 12);
  assert.equal(calls, 1, "no parallel duplicate request");
  assert.equal(sampler.inflight, false);

  clock = 3000;
  await sampler.sample({ minAgeMs: 5000 });
  assert.equal(calls, 1, "a fresh sample is reused");
  clock = 6000;
  await sampler.sample({ minAgeMs: 5000 });
  assert.equal(calls, 2);
  assert.equal(sampler.due(30000), false);
  clock = 40000;
  assert.equal(sampler.due(30000), true);

  fail = true;
  assert.equal(await sampler.sample(), null);
  assert.equal(sampler.ms, null, "unknown after a failure, never a stale or invented value");
  fail = false;
  await sampler.sample();
  assert.equal(sampler.median, 12);
});

test("latency is never derived from the heartbeat or from event arrival times", async () => {
  const server = fakeServer();
  server.state.health.fail = true;
  const { client, timers } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1 });
  await settle();
  assert.equal(client.mode, "live", "a failed health request does not change the state");
  await elapse(timers, server, 45000);
  assert.ok(client.lastHeartbeat !== null, "pings are seen");
  assert.equal(client.latencyMs, null, "pings and events give no latency");
  server.state.health.fail = false;
  await client.measure({ minAgeMs: 0 });
  assert.equal(client.latencyMs, 7, "only the round trip of the health request");
  assert.equal(client.version, "0.2.4");
  client.stop();
});

test("a failed or successful health request never switches the state to Online", async () => {
  const server = fakeServer();
  server.state.refuse = true;
  const { client } = makeClient(server);
  client.start();
  await settle();
  assert.equal(client.mode, "reconnecting");
  await client.measure({ minAgeMs: 0 });
  assert.equal(client.mode, "reconnecting", "a working health endpoint is not an open stream");
  assert.equal(client.transport, null);
  client.stop();
});

test("heartbeat: a ping comment and any event update lastHeartbeat", async () => {
  const server = fakeServer();
  const { client, timers } = makeClient(server);
  client.start();
  await settle();
  assert.equal(client.lastHeartbeat, null);
  server.streams[0].hello("i1", { stats: 1 });
  await settle();
  const afterHello = client.lastHeartbeat;
  assert.equal(afterHello, 0);
  timers.advance(5000);
  server.streams[0].push(": ping\n\n");
  await settle();
  assert.equal(client.lastHeartbeat, 5000);
  timers.advance(2000);
  server.streams[0].push(
    'id: 1\nevent: invalidate\ndata: {"seq":1,"topics":["stats"],"versions":{"stats":2}}\n\n',
  );
  await settle();
  assert.equal(client.lastHeartbeat, 7000);
  client.stop();
});

test("sleep gap: a late tick is a gap only above 2.5 times the interval", () => {
  assert.equal(events.GAP_FACTOR, 2.5);
  assert.equal(events.isGap(null, 100000, 15000), false);
  assert.equal(events.isGap(0, 15000, 15000), false);
  assert.equal(events.isGap(0, 37500, 15000), false);
  assert.equal(events.isGap(0, 37501, 15000), true);
  assert.equal(events.isGap(1000, 600000, 10000), true);
  assert.equal(events.isGap(0, 24999, 10000), false);
  assert.equal(events.isGap(0, 25001, 10000), true);
});

test("sleep and wake: a gap drops the stale stream, resyncs the topics and measures again", async () => {
  const server = fakeServer();
  const { client, timers, topicLog, states } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1, settings: 1 });
  await settle();
  const healthBefore = server.count("/api/health");
  timers.advance(300000);
  await settle();
  assert.equal(server.requests[0].signal.aborted, true, "the stale stream is aborted");
  assert.equal(client.mode, "reconnecting");
  assert.equal(server.streams.length, 2, "a new stream is opened at once");
  server.streams[1].hello("i1", { stats: 4, settings: 1 });
  await settle();
  assert.equal(client.mode, "live");
  assert.deepEqual(topicLog, [["stats"]], "only the topic that changed while asleep");
  assert.equal(server.count("/api/health"), healthBefore + 1, "latency is measured again");
  assert.deepEqual(states, ["live", "reconnecting", "live"]);
  client.stop();
});

test("online, pageshow and a stale visible tab all use the same wake", async () => {
  const server = fakeServer();
  const { client, timers } = makeClient(server);
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1 });
  await settle();
  client.wake();
  await settle();
  assert.equal(server.streams.length, 2);
  server.streams[1].hello("i1", { stats: 1 });
  await settle();
  timers.advance(10000);
  client.visible();
  assert.equal(server.streams.length, 2, "a tab shown soon after keeps its stream");
  timers.advance(41000);
  client.visible();
  await settle();
  assert.equal(server.streams.length, 3, "a tab shown after a long silence resyncs");
  client.stop();
});

test("sixty seconds in Live: at most 3 health requests, one open stream, no new interval", async () => {
  const intervals = mock.method(globalThis, "setInterval");
  const server = fakeServer();
  const { client, timers } = makeClient(server);
  try {
    client.start();
    await settle();
    server.streams[0].hello("i1", { stats: 1 });
    await settle();
    await elapse(timers, server, 60000);
    assert.equal(client.mode, "live");
    assert.ok(server.state.health.requests >= 2 && server.state.health.requests <= 3);
    assert.equal(server.count("/api/events"), 1, "exactly one SSE connection");
    assert.equal(server.requests[0].signal.aborted, false);
    assert.equal(server.count("/api/changes"), 0, "no polling while the stream is open");
    assert.equal(intervals.mock.callCount(), 0, "no setInterval");
    assert.ok(timers.created <= 1 + 60000 / 15000 + 1, `timers created: ${timers.created}`);
    assert.equal(timers.active.length, 1, "only the existing watchdog timer is pending");
    assert.equal(client.latencyMs, 7);
  } finally {
    intervals.mock.restore();
    client.stop();
  }
});

test("a hidden tab takes no latency samples", async () => {
  const server = fakeServer();
  let visible = true;
  const { client, timers } = makeClient(server, { isVisible: () => visible });
  client.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1 });
  await settle();
  visible = false;
  const before = server.state.health.requests;
  await elapse(timers, server, 55000);
  assert.equal(server.state.health.requests, before);
  visible = true;
  await elapse(timers, server, 15000);
  assert.equal(server.state.health.requests, before + 1);
  client.stop();
});

test("Polling reuses the poll request for latency and adds no health request", async () => {
  const server = fakeServer();
  server.state.refuse = true;
  const { client, timers } = makeClient(server);
  client.start();
  await settle();
  timers.advance(1000);
  await settle();
  timers.advance(2000);
  await settle();
  await settle();
  assert.equal(client.mode, "polling");
  assert.equal(client.transport, "polling");
  assert.equal(client.latencyMs, 7, "the timing of the /api/changes request itself");
  assert.equal(server.state.health.requests, 0);
  client.stop();
});

test("popover content: every field, localized, a dash when unknown", () => {
  const at = new Date(2026, 11, 19, 9, 8, 7).getTime();
  const full = {
    mode: "live",
    transport: "sse",
    latencyMs: 12,
    lastHeartbeat: at,
    updatedAt: at + 1000,
    version: "0.2.4",
  };
  const unknown = {
    mode: "unknown",
    transport: null,
    latencyMs: null,
    lastHeartbeat: null,
    updatedAt: null,
    version: null,
  };
  for (const lang of ["en", "uk"]) {
    i18n.setLanguage(lang);
    const words = catalog(lang);
    const content = live.popoverContent(full, { t: i18n.t, language: lang });
    assert.equal(content.title, words["live.pop.title"]);
    assert.deepEqual(
      content.rows.map(([label]) => label),
      ["state", "transport", "latency", "heartbeat", "updated", "version"].map(
        (key) => words[`live.pop.${key}`],
      ),
    );
    const values = Object.fromEntries(content.rows.map(([label, value]) => [label, value]));
    assert.equal(values[words["live.pop.state"]], words["live.state.live"]);
    assert.equal(values[words["live.pop.transport"]], "SSE");
    assert.equal(values[words["live.pop.latency"]], words["live.latency"].replace("{ms}", "12"));
    assert.match(values[words["live.pop.heartbeat"]], /09:08:07/);
    assert.match(values[words["live.pop.updated"]], /09:08:08/);
    assert.equal(values[words["live.pop.version"]], "0.2.4");
    assert.equal(content.note, words["live.pop.note"]);
    assert.match(content.note, /Claude/);

    const empty = live.popoverContent(unknown, { t: i18n.t, language: lang });
    assert.deepEqual(
      empty.rows.map(([, value]) => value),
      [words["live.state.unknown"], "-", "-", "-", "-", "-"],
    );
    const polling = live.popoverContent(
      { ...full, mode: "polling", transport: "polling" },
      { t: i18n.t, language: lang },
    );
    assert.equal(polling.rows[1][1], words["live.transport.polling"]);
  }
  i18n.setLanguage("en");
  assert.equal(live.latencyText(null, i18n.t), "-");
  assert.equal(live.latencyText(0, i18n.t), "0 ms");
});

test("popover state: hover and focus open, click pins, Escape and outside close", () => {
  const { popoverReducer: step } = live;
  const start = { open: false, pinned: false };
  assert.deepEqual(step(start, "enter"), { open: true, pinned: false });
  assert.deepEqual(step({ open: true, pinned: false }, "leave"), start);
  assert.deepEqual(step(start, "focus"), { open: true, pinned: false });
  const pinned = step({ open: true, pinned: false }, "click");
  assert.deepEqual(pinned, { open: true, pinned: true });
  assert.deepEqual(step(pinned, "leave"), pinned, "a pinned popover survives the pointer");
  assert.deepEqual(step(pinned, "click"), start, "a second click closes it");
  for (const event of ["escape", "outside", "blur"]) {
    assert.deepEqual(step(pinned, event), start, event);
  }
  assert.deepEqual(step(start, "unknown"), start);
});

test("live handle: unknown before start, then the state of the client; snapshot has every field", async () => {
  const server = fakeServer();
  const handle = live.createLive({
    fetchImpl: server.fetchImpl,
    token: "t",
    document,
    client: { perf: () => (perfClock += 7) },
  });
  let changes = 0;
  handle.onChange(() => {
    changes += 1;
  });
  assert.equal(handle.snapshot().mode, "unknown");
  assert.deepEqual(Object.keys(handle.snapshot()).sort(), [
    "lastHeartbeat",
    "latencyMs",
    "mode",
    "transport",
    "updatedAt",
    "version",
  ]);
  handle.start();
  await settle();
  assert.equal(handle.snapshot().mode, "connecting");
  server.streams[0].hello("i1", { stats: 1 });
  await settle();
  await settle();
  const snapshot = handle.snapshot();
  assert.equal(snapshot.mode, "live");
  assert.equal(snapshot.transport, "sse");
  assert.equal(snapshot.latencyMs, 7);
  assert.equal(snapshot.version, "0.2.4");
  assert.ok(changes >= 3, "the header is told about state, heartbeat and latency");
  assert.equal(server.count("/api/events"), 1);
  handle.stop();
});

test("the new keys exist in both catalogs with the same placeholders", () => {
  const en = catalog("en");
  const uk = catalog("uk");
  const keys = [
    ...[...live.ICON_MODES].flatMap((mode) => [`live.state.${mode}`, `live.help.${mode}`]),
    "live.latency",
    "live.transport.sse",
    "live.transport.polling",
    ...["title", "state", "transport", "latency", "heartbeat", "updated", "version", "note"].map(
      (name) => `live.pop.${name}`,
    ),
  ];
  const holders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  for (const key of keys) {
    assert.ok(key in en && key in uk, key);
    assert.deepEqual(holders(uk[key]), holders(en[key]), key);
    assert.ok(en[key].trim() !== "" && uk[key].trim() !== "", key);
  }
  assert.notEqual(en["live.pop.note"], uk["live.pop.note"]);
  assert.match(en["live.pop.note"], /does not show whether Claude, GPT/);
});

test("the index page has the popover button, the logo and both favicon links", () => {
  const html = readFileSync(join(PUBLIC, "index.html"), "utf8");
  assert.match(html, /<link\s+rel="icon"\s+type="image\/svg\+xml"\s+href="\/favicon\.svg"/);
  assert.match(html, /<link\s+rel="alternate icon"\s+href="\/favicon\.ico"/);
  assert.match(
    html,
    /id="live-button"[\s\S]*aria-expanded="false"[\s\S]*aria-controls="live-popover"/,
  );
  assert.match(html, /<img\s+class="logo"\s+src="\/favicon\.svg"\s+alt=""/);
  assert.doesNotMatch(html, /https?:\/\//);
});

test("logo: favicon.svg and the README logo use only blue and green, five nodes, no gradient", () => {
  const root = join(PUBLIC, "..", "..", "..", "..");
  for (const path of [join(PUBLIC, "favicon.svg"), join(root, "docs", "assets", "logo.svg")]) {
    const svg = readFileSync(path, "utf8");
    assert.equal(svg.match(/<circle/g).length, 5, path);
    assert.equal(svg.match(/<line/g).length, 4, path);
    assert.match(svg, /#2563eb/);
    assert.match(svg, /#16a34a/);
    assert.match(svg, /prefers-color-scheme: dark/);
    assert.doesNotMatch(svg, /gradient|filter|blur|shadow|<image|href=/i, path);
    assert.deepEqual(
      [...new Set(svg.match(/#[0-9a-fA-F]{6}/g).map((value) => value.toLowerCase()))].sort(),
      ["#2563eb", "#16a34a", "#475569", "#94a3b8"].sort(),
      path,
    );
  }
});

test("logo: favicon.ico holds real 16, 32 and 48 pixel PNG images", () => {
  const ico = readFileSync(join(PUBLIC, "favicon.ico"));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 3);
  const sizes = [];
  for (let index = 0; index < 3; index += 1) {
    const at = 6 + index * 16;
    const size = ico[at];
    const length = ico.readUInt32LE(at + 8);
    const offset = ico.readUInt32LE(at + 12);
    const image = ico.subarray(offset, offset + length);
    assert.equal(image.length, length);
    assert.deepEqual([...image.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(image.readUInt32BE(16), size, "IHDR width");
    assert.equal(image.readUInt32BE(20), size, "IHDR height");
    assert.equal(image.toString("ascii", image.length - 8, image.length - 4), "IEND");
    sizes.push(size);
  }
  assert.deepEqual(sizes, [16, 32, 48]);
});

test("the READMEs start with the language line, then the logo", () => {
  const root = join(PUBLIC, "..", "..", "..", "..");
  for (const name of ["README.md", "README.uk.md"]) {
    const lines = readFileSync(join(root, name), "utf8").split(/\r?\n/);
    assert.match(lines[0], /English\]?\(?.*README|\[English\]\(README\.md\)|README\.uk\.md/, name);
    assert.match(
      lines.slice(1, 5).join("\n"),
      /<img src="docs\/assets\/logo\.svg" width="96" alt="AI Agent Manager logo">/,
      name,
    );
  }
});

test("popover: while Offline or Reconnecting transport and latency are unknown, not stale", async () => {
  const server = fakeServer();
  const handle = live.createLive({
    fetchImpl: server.fetchImpl,
    token: "t",
    document,
    client: { perf: () => (perfClock += 7) },
  });
  handle.start();
  await settle();
  server.streams[0].hello("i1", { stats: 1 });
  await settle();
  await settle();
  assert.equal(handle.snapshot().transport, "sse");
  assert.equal(handle.snapshot().latencyMs, 7);
  handle.client.setOnline(false);
  assert.equal(handle.snapshot().mode, "offline");
  assert.equal(handle.snapshot().transport, null);
  assert.equal(handle.snapshot().latencyMs, null);
  assert.equal(handle.snapshot().version, "0.2.4", "the version stays known");
  handle.stop();
});

test("opening the popover in Polling asks /api/health once when the version is still unknown", async () => {
  const server = fakeServer();
  server.state.refuse = true;
  const { client, timers } = makeClient(server);
  client.start();
  await settle();
  timers.advance(1000);
  await settle();
  timers.advance(2000);
  await settle();
  await settle();
  assert.equal(client.mode, "polling");
  assert.equal(client.version, null);
  assert.equal(server.state.health.requests, 0);
  await client.measure({ minAgeMs: 5000 });
  await client.measure({ minAgeMs: 5000 });
  assert.equal(server.state.health.requests, 1, "one request, then the version is known");
  assert.equal(client.version, "0.2.4");
  client.stop();
});

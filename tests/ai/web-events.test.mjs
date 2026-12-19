import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { after, before, mock, test } from "node:test";
import { setOverride } from "../../scripts/ai/lib/config-store.mjs";
import { registerAgent } from "../../scripts/ai/lib/slots.mjs";
import { recordUsage } from "../../scripts/ai/lib/stats.mjs";
import {
  createHub,
  frameOf,
  proposalsSignature,
  TOPICS,
} from "../../scripts/ai/lib/web/events.mjs";
import { makeRepo } from "./helpers.mjs";
import { get, panelDeps, send } from "./web-helpers.mjs";
import { FAST, openLive, openStream, parseFrames, sleep } from "./web-events-helpers.mjs";

const repo = makeRepo();
let live;

before(async () => {
  live = await openLive(repo);
});

after(async () => {
  await live.close();
  repo.cleanup();
});

const record = (extra = {}) => ({
  kind: "message",
  session: "ses-1",
  agent: "coder",
  provider: "gpt",
  model: "gpt-mini",
  tokens: { input: 10, output: 5 },
  ...extra,
});

const invalidations = (stream) => stream.events("invalidate");
const topicsOf = (stream) => invalidations(stream).flatMap((frame) => frame.data.topics);

test("the stream refuses every request without the header token and opens none", async () => {
  const wrong = { "X-AAM-Token": "wrong" };
  const cases = [
    ["no token", { headers: { "X-AAM-Token": "" } }],
    ["wrong token", { headers: wrong }],
    [
      "token only in the query",
      { path: `/api/events?token=${live.token}`, headers: { "X-AAM-Token": "" } },
    ],
    ["valid header plus a token in the query", { path: `/api/events?token=${live.token}` }],
    ["foreign host", { host: "evil.example" }],
    ["cross-site", { headers: { "Sec-Fetch-Site": "cross-site" } }],
    ["same-site", { headers: { "Sec-Fetch-Site": "same-site" } }],
    ["foreign origin", { headers: { Origin: "http://evil.example" } }],
  ];
  for (const [name, options] of cases) {
    const stream = await openStream(live, options);
    await stream.waitFor(() => stream.ended);
    assert.equal(stream.status, 403, name);
    assert.notEqual(stream.headers["content-type"], "text/event-stream; charset=utf-8", name);
    assert.ok(!stream.text.includes(live.token), name);
  }
  assert.equal(live.panel.hub.clientCount, 0);
});

test("the stream accepts only GET", async () => {
  const response = await send(`${live.url}/api/events`, {
    method: "POST",
    headers: { "X-AAM-Token": live.token, "Content-Type": "application/json" },
    body: {},
  });
  assert.equal(response.status, 405);
  assert.equal(live.panel.hub.clientCount, 0);
});

test("an authorized stream sends the headers, hello and a heartbeat", async () => {
  const stream = await openStream(live);
  try {
    assert.equal(stream.status, 200);
    assert.equal(stream.headers["content-type"], "text/event-stream; charset=utf-8");
    assert.equal(stream.headers["cache-control"], "no-store");
    assert.equal(stream.headers["x-accel-buffering"], "no");
    assert.equal(stream.headers["x-content-type-options"], "nosniff");
    await stream.waitFor((all, text) => all.length >= 2 && text.includes(": ping"));
    const frames = stream.frames;
    assert.equal(frames[0].retry, 3000);
    const hello = frames.find((frame) => frame.event === "hello");
    assert.equal(hello.data.instance, live.instance);
    assert.equal(hello.data.seq, 0);
    assert.deepEqual(Object.keys(hello.data.topics).sort(), [...TOPICS].sort());
    assert.ok(hello.data.heartbeatSeconds >= 0);
    assert.ok(!stream.text.includes(live.token));
  } finally {
    stream.close();
  }
});

test("a statistics record produces one stats invalidation and nothing sensitive", async () => {
  const stream = await openStream(live);
  try {
    await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
    await recordUsage(live.ctx, record({ id: "evt-1" }));
    await stream.waitFor(() => invalidations(stream).length >= 1);
    await sleep(400);
    const events = invalidations(stream);
    assert.equal(events.length, 1, stream.text);
    assert.deepEqual(events[0].data.topics, ["stats"]);
    assert.equal(events[0].id, String(events[0].data.seq));
    assert.deepEqual(Object.keys(events[0].data).sort(), ["at", "seq", "topics", "versions"]);
    for (const secret of ["ses-1", "coder", "gpt-mini", live.ctx.root, live.token]) {
      assert.ok(!stream.text.includes(secret), secret);
    }
  } finally {
    stream.close();
  }
});

test("error, retry and switch records add the errors and fallback topics", async () => {
  const stream = await openStream(live);
  try {
    await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
    await recordUsage(live.ctx, { kind: "error", provider: "gpt", class: "quota", status: 429 });
    await stream.waitFor(() => topicsOf(stream).includes("errors"));
    assert.ok(topicsOf(stream).includes("stats"));
    await sleep(200);
    await recordUsage(live.ctx, {
      kind: "switch",
      provider: "gpt",
      from: "a",
      to: "b",
      reason: "q",
    });
    await stream.waitFor(() => topicsOf(stream).includes("fallback"));
  } finally {
    stream.close();
  }
});

test("a setting change produces settings and agents invalidations", async () => {
  const stream = await openStream(live);
  try {
    await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
    const result = setOverride(live.ctx, "maxAgents", 3);
    assert.equal(result.ok, true, JSON.stringify(result));
    await stream.waitFor(() => topicsOf(stream).includes("settings"));
    assert.ok(topicsOf(stream).includes("agents"));
  } finally {
    stream.close();
  }
});

test("slots, outcomes, session and proposals files map to their topics", async () => {
  const stream = await openStream(live);
  try {
    await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
    await registerAgent(live.ctx, { sessionId: "ses-slot", agent: "coder", root: true });
    await stream.waitFor(() => topicsOf(stream).includes("slots"));
    writeFileSync(live.ctx.paths.outcomes, `${JSON.stringify({ kind: "task", at: 1 })}\n`);
    await stream.waitFor(() => topicsOf(stream).includes("outcomes"));
    writeFileSync(live.ctx.paths.session, JSON.stringify({ status: "idle" }));
    await stream.waitFor(() => topicsOf(stream).includes("session"));
    const dir = join(live.ctx.paths.runtime, "advisor", "proposals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "p-1.json"), "{}");
    await stream.waitFor(() => topicsOf(stream).includes("proposals"));
    writeFileSync(live.ctx.paths.log, `${JSON.stringify({ event: "x" })}\n`);
    await stream.waitFor(() => topicsOf(stream).includes("fallback"));
    for (const frame of invalidations(stream)) {
      for (const topic of frame.data.topics) assert.ok(TOPICS.includes(topic), topic);
    }
  } finally {
    stream.close();
  }
});

test("a burst of records is coalesced into a bounded number of events", async () => {
  const stream = await openStream(live);
  try {
    await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
    for (let index = 0; index < 40; index += 1) {
      await recordUsage(live.ctx, record({ id: `burst-${index}` }));
    }
    await stream.waitFor(() => invalidations(stream).length >= 1);
    await sleep(700);
    const count = invalidations(stream).filter((frame) =>
      frame.data.topics.includes("stats"),
    ).length;
    assert.ok(count >= 1 && count <= 3, `got ${count} events for 40 records`);
    const all = invalidations(stream);
    const gaps = all
      .map((frame) => frame.data.at)
      .slice(1)
      .map((at, index) => at - all[index].data.at);
    for (const gap of gaps) assert.ok(gap >= FAST.coalesceMs - 30, `gap ${gap}`);
  } finally {
    stream.close();
  }
});

test("a steady stream of records is limited to one stats event per coalescing window", async () => {
  const stream = await openStream(live);
  try {
    await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
    const startedAt = Date.now();
    for (let index = 0; index < 20; index += 1) {
      await recordUsage(live.ctx, record({ id: `steady-${index}` }));
      await sleep(35);
    }
    await sleep(400);
    const elapsed = Date.now() - startedAt;
    const stamps = invalidations(stream)
      .filter((frame) => frame.data.topics.includes("stats"))
      .map((frame) => frame.data.at);
    const allowed = Math.ceil(elapsed / FAST.coalesceMs) + 1;
    assert.ok(stamps.length >= 2, `only ${stamps.length} events`);
    assert.ok(stamps.length <= allowed, `${stamps.length} events in ${elapsed} ms for 20 records`);
    for (let index = 1; index < stamps.length; index += 1) {
      assert.ok(stamps[index] - stamps[index - 1] >= FAST.coalesceMs - 30);
    }
  } finally {
    stream.close();
  }
});

test("Last-Event-ID resumes from the ring buffer and resyncs when it is too old or foreign", async () => {
  const first = await openStream(live);
  await first.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
  await recordUsage(live.ctx, record({ id: "resume-1" }));
  await first.waitFor(() => invalidations(first).length >= 1);
  const seen = Number(invalidations(first).at(-1).id);
  first.close();
  await sleep(100);

  await recordUsage(live.ctx, record({ id: "resume-2" }));
  await sleep(100);
  const resumed = await openStream(live, {
    headers: { "Last-Event-ID": String(seen), "X-AAM-Instance": live.instance },
  });
  try {
    await resumed.waitFor(() => invalidations(resumed).length >= 1);
    assert.ok(invalidations(resumed).every((frame) => Number(frame.id) > seen));
    assert.equal(resumed.events("resync").length, 0);
  } finally {
    resumed.close();
  }

  const future = await openStream(live, { headers: { "Last-Event-ID": "999999" } });
  try {
    await future.waitFor(() => future.events("resync").length === 1);
  } finally {
    future.close();
  }

  const foreign = await openStream(live, {
    headers: { "Last-Event-ID": String(seen), "X-AAM-Instance": "another-instance" },
  });
  try {
    await foreign.waitFor(() => foreign.events("resync").length === 1);
    assert.equal(invalidations(foreign).length, 0);
  } finally {
    foreign.close();
  }

  const garbage = await openStream(live, { headers: { "Last-Event-ID": "not-a-number" } });
  try {
    await garbage.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
    assert.equal(garbage.events("resync").length, 0);
  } finally {
    garbage.close();
  }
});

test("the ring buffer holds at most its size and an older id gets a resync", async () => {
  const hub = createHub(fakeCtx(), {
    instance: "inst",
    timing: { ringSize: 3, coalesceMs: 0, pollMs: 100_000, heartbeatMs: 100_000 },
    watch: () => ({ close() {}, on() {} }),
  });
  const keeper = fakeResponse([]);
  assert.equal(hub.attach(keeper), true);
  for (let index = 0; index < 6; index += 1) {
    hub.mark(["stats"]);
    await sleep(25);
  }
  const attachAt = (lastEventId) => {
    const writes = [];
    hub.attach(fakeResponse(writes), { lastEventId, knownInstance: "inst" });
    return parseFrames(writes.join(""));
  };
  const ids = (frames) => frames.filter((frame) => frame.event === "invalidate").map((f) => f.id);
  assert.deepEqual(ids(attachAt(3)), ["4", "5", "6"]);
  assert.deepEqual(ids(attachAt(5)), ["6"]);
  assert.deepEqual(ids(attachAt(6)), []);
  const old = attachAt(2);
  assert.deepEqual(ids(old), []);
  assert.equal(old.filter((frame) => frame.event === "resync").length, 1);
  assert.equal(attachAt(7).filter((frame) => frame.event === "resync").length, 1);
  await hub.close();
});

test("the number of open streams is capped and a rejected request gets a clear 429", async () => {
  const capped = await scratch({ timing: { ...FAST, maxStreams: 2 } });
  const streams = [];
  try {
    for (let index = 0; index < 2; index += 1) streams.push(await openStream(capped));
    for (const stream of streams) assert.equal(stream.status, 200);
    const refused = await openStream(capped);
    await refused.waitFor(() => refused.ended);
    assert.equal(refused.status, 429);
    assert.equal(JSON.parse(refused.text).ok, false);
    assert.match(JSON.parse(refused.text).error, /too many/);
    assert.equal(refused.headers["retry-after"], "5");
    assert.equal(capped.panel.hub.clientCount, 2);
    streams[0].close();
    await sleep(150);
    const again = await openStream(capped);
    assert.equal(again.status, 200);
    again.close();
  } finally {
    for (const stream of streams) stream.close();
    await capped.close();
  }
});

test("a closed client is removed and the watchers stop after the idle delay", async () => {
  const quiet = await scratch({ timing: { ...FAST, idleMs: 120 } });
  try {
    const hub = quiet.panel.hub;
    assert.equal(hub.watching, false);
    const stream = await openStream(quiet);
    await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
    assert.equal(hub.clientCount, 1);
    assert.equal(hub.watching, true);
    stream.close();
    for (let index = 0; index < 50 && hub.clientCount > 0; index += 1) await sleep(20);
    assert.equal(hub.clientCount, 0);
    for (let index = 0; index < 50 && hub.watching; index += 1) await sleep(20);
    assert.equal(hub.watching, false);
    assert.equal(hub.watcherCount, 0);
    const next = await openStream(quiet);
    await next.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
    assert.equal(hub.watching, true);
    next.close();
  } finally {
    await quiet.close();
  }
});

test("closing the panel sends shutdown and ends every stream", async () => {
  const closing = await scratch();
  const streams = [await openStream(closing), await openStream(closing)];
  for (const stream of streams) {
    await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
  }
  await closing.close();
  for (const stream of streams) {
    await stream.waitFor(() => stream.ended);
    assert.equal(stream.events("shutdown").length, 1);
  }
  assert.equal(closing.panel.hub.clientCount, 0);
  assert.equal(closing.panel.hub.watching, false);
});

test("the shutdown request over HTTP also ends the streams", async () => {
  const stopping = await scratch();
  const stream = await openStream(stopping);
  await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
  const answer = await send(`${stopping.url}/api/shutdown`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AAM-Token": stopping.token },
    body: {},
  });
  assert.equal(answer.status, 200);
  await stream.waitFor(() => stream.ended);
  assert.equal(stream.events("shutdown").length, 1);
  await stopping.panel.closed;
});

test("heartbeats keep arriving on an open stream with no data changes", async () => {
  const stream = await openStream(live);
  try {
    await stream.waitFor((_frames, text) => (text.match(/: ping/g) ?? []).length >= 3);
  } finally {
    stream.close();
  }
});

test("/api/changes is cheap, needs no secrets and mirrors the topic counters", async () => {
  const before = (await get(live, "/changes")).json();
  assert.equal(before.ok, true);
  assert.equal(before.instance, live.instance);
  assert.deepEqual(Object.keys(before.topics).sort(), [...TOPICS].sort());
  assert.equal(typeof before.seq, "number");
  assert.equal(typeof before.at, "number");
  await recordUsage(live.ctx, record({ id: "changes-1" }));
  await sleep(10);
  const after = (await get(live, "/changes")).json();
  assert.ok(after.topics.stats > before.topics.stats);
  const text = JSON.stringify(after);
  for (const secret of [live.token, live.ctx.root, "ses-1", "gpt-mini"]) {
    assert.ok(!text.includes(secret), secret);
  }
  const foreign = await send(`${live.url}/api/changes`, { host: "evil.example" });
  assert.equal(foreign.status, 403);
  const cross = await send(`${live.url}/api/changes`, {
    headers: { "Sec-Fetch-Site": "cross-site" },
  });
  assert.equal(cross.status, 403);
});

test("events never start a process or ask OpenCode", async () => {
  const calls = { count: 0 };
  const deps = panelDeps();
  const inner = deps.queryOpenCode;
  deps.queryOpenCode = async (...args) => {
    calls.count += 1;
    return inner(...args);
  };
  const names = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"];
  const spies = names.map((name) => mock.method(childProcess, name, () => assert.fail(name)));
  syncBuiltinESMExports();
  const watched = await scratch({ deps });
  try {
    const stream = await openStream(watched);
    await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
    await recordUsage(watched.ctx, record({ id: "spy-1" }));
    setOverride(watched.ctx, "maxAgents", 4);
    await registerAgent(watched.ctx, { sessionId: "ses-spy", agent: "coder", root: true });
    await stream.waitFor(() => topicsOf(stream).includes("settings"));
    await get(watched, "/changes");
    stream.close();
    assert.equal(calls.count, 0);
    for (const spy of spies) assert.equal(spy.mock.callCount(), 0, spy.mock.name);
  } finally {
    await watched.close();
    mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("the v0.2.3 endpoints answer as before next to the stream", async () => {
  const stream = await openStream(live);
  try {
    for (const path of [
      "/health",
      "/features",
      "/overview",
      "/agents",
      "/profiles",
      "/slots",
      "/settings",
    ]) {
      const response = await get(live, path);
      assert.equal(response.status, 200, path);
      assert.equal(response.json().ok, true, path);
    }
    assert.equal((await get(live, "/nothing")).status, 404);
  } finally {
    stream.close();
  }
});

test("frames are well formed: id, event and one JSON line of data", () => {
  const text = frameOf({ id: 4, event: "invalidate", data: { seq: 4, topics: ["stats"] } });
  assert.equal(text, 'id: 4\nevent: invalidate\ndata: {"seq":4,"topics":["stats"]}\n\n');
  assert.deepEqual(parseFrames(text)[0].data, { seq: 4, topics: ["stats"] });
  assert.equal(frameOf({ retry: 3000 }), "retry: 3000\n\n");
});

async function scratch(options) {
  const own = makeRepo();
  const panel = await openLive(own, options);
  const close = panel.close;
  panel.close = async () => {
    await close();
    own.cleanup();
  };
  return panel;
}

function fakeCtx() {
  return {
    paths: {
      runtime: join(repo.root, ".opencode", "runtime"),
      dot: join(repo.root, ".opencode"),
      local: join(repo.root, ".opencode", "local.json"),
      stats: join(repo.root, ".opencode", "runtime", "stats.jsonl"),
    },
  };
}

function fakeResponse(writes) {
  const handlers = new Map();
  return {
    writableEnded: false,
    writableLength: 0,
    write: (text) => writes.push(text),
    end(text, callback) {
      this.writableEnded = true;
      if (text) writes.push(text);
      callback?.();
    },
    destroyed: false,
    destroy() {
      this.destroyed = true;
    },
    on: (name, handler) => handlers.set(name, handler),
    off: (name) => handlers.delete(name),
  };
}

test("F1: a client that cannot keep up is destroyed, not ended (fake response)", () => {
  const hub = createHub(fakeCtx(), {
    timing: { maxPendingBytes: 100, pollMs: 100_000, heartbeatMs: 100_000 },
    watch: () => ({ close() {}, on() {} }),
  });
  const res = fakeResponse([]);
  Object.defineProperty(res, "writableLength", { value: 5000 });
  hub.attach(res);
  assert.equal(hub.clientCount, 0);
  assert.equal(res.destroyed, true);
  assert.equal(res.writableEnded, false);
  hub.close();
});

test("F1: a client that never reads is cut off and its socket is released", async () => {
  const slow = await scratch({
    timing: { ...FAST, coalesceMs: 0, maxPendingBytes: 2048, heartbeatMs: 100_000 },
  });
  let socket;
  try {
    const hub = slow.panel.hub;
    let serverSide;
    slow.panel.server.on("connection", (accepted) => {
      serverSide = accepted;
    });
    const url = new URL(slow.url);
    socket = connect(Number(url.port), url.hostname);
    socket.on("error", () => {});
    socket.write(
      `GET /api/events HTTP/1.1\r\nHost: ${url.host}\r\nX-AAM-Token: ${slow.token}\r\n\r\n`,
    );
    socket.pause();
    for (let index = 0; index < 100 && hub.clientCount === 0; index += 1) await sleep(10);
    assert.equal(hub.clientCount, 1);
    const started = Date.now();
    while (hub.clientCount > 0 && Date.now() - started < 40_000) {
      hub.mark([...TOPICS]);
      await sleep(1);
    }
    assert.equal(hub.clientCount, 0, "the slow client was dropped");
    for (let index = 0; index < 100 && !serverSide.destroyed; index += 1) await sleep(20);
    assert.equal(serverSide.destroyed, true, "the server socket is destroyed");
  } finally {
    socket?.destroy();
    await slow.close();
  }
});

test("F3: only a plain decimal Last-Event-ID counts; everything else means no id", async () => {
  const warm = await openStream(live);
  await recordUsage(live.ctx, record({ id: "f3-1" }));
  await warm.waitFor(() => warm.events("invalidate").length > 0);
  warm.close();
  await sleep(100);
  for (const value of ["", "0x10", "1e3", "-1", "1.5", "+3", "abc", "99999999999999999999"]) {
    const stream = await openStream(live, {
      headers: { "Last-Event-ID": value, "X-AAM-Instance": live.instance },
    });
    try {
      await stream.waitFor((frames) => frames.some((frame) => frame.event === "hello"));
      await sleep(80);
      assert.equal(stream.events("invalidate").length, 0, JSON.stringify(value));
      assert.equal(stream.events("resync").length, 0, JSON.stringify(value));
    } finally {
      stream.close();
    }
  }
  const good = await openStream(live, {
    headers: { "Last-Event-ID": "0", "X-AAM-Instance": live.instance },
  });
  try {
    await good.waitFor(
      () => good.events("invalidate").length > 0 || good.events("resync").length > 0,
    );
  } finally {
    good.close();
  }
});

test("F4: Last-Event-ID without X-AAM-Instance gets a resync, never a replay", async () => {
  await recordUsage(live.ctx, record({ id: "f4-1" }));
  await sleep(250);
  const stream = await openStream(live, { headers: { "Last-Event-ID": "0" } });
  try {
    await stream.waitFor(() => stream.events("resync").length === 1);
    assert.equal(stream.events("invalidate").length, 0);
  } finally {
    stream.close();
  }
});

test("F5: a watched folder that is removed and created again gets a new watcher", async () => {
  const own = makeRepo();
  const opened = [];
  const hub = createHub(own.ctx(), {
    timing: { pollMs: 100_000, heartbeatMs: 100_000, idleMs: 100_000 },
    watch: (dir) => {
      if (!existsSync(dir)) throw Object.assign(new Error("gone"), { code: "ENOENT" });
      const watcher = {
        dir,
        closed: false,
        close() {
          this.closed = true;
        },
        on() {},
      };
      opened.push(watcher);
      return watcher;
    },
  });
  const proposals = join(own.ctx().paths.runtime, "advisor", "proposals");
  try {
    mkdirSync(proposals, { recursive: true });
    hub.attach(fakeResponse([]));
    assert.equal(opened.filter((item) => item.dir === proposals).length, 1);
    const first = opened.find((item) => item.dir === proposals);
    rmSync(join(own.root, ".opencode", "runtime", "advisor"), { recursive: true, force: true });
    hub.scan();
    assert.equal(first.closed, true, "the watcher of the removed folder is closed");
    assert.equal(hub.watcherCount, 2, "nothing is watched while the folder is missing");
    mkdirSync(proposals, { recursive: true });
    hub.scan();
    assert.equal(hub.watcherCount, 3);
    assert.equal(opened.filter((item) => item.dir === proposals).length, 2);
  } finally {
    await hub.close();
    own.cleanup();
  }
});

test("F6: the proposals signature sees a new file among more than 200 and costs 200 stats", () => {
  const own = makeRepo();
  const dir = join(own.root, "proposals");
  mkdirSync(dir, { recursive: true });
  try {
    for (let index = 1; index <= 250; index += 1) {
      writeFileSync(join(dir, `adv-${String(index).padStart(4, "0")}.json`), "{}");
    }
    const before = proposalsSignature(dir);
    writeFileSync(join(dir, "adv-0251.json"), "{}");
    const added = proposalsSignature(dir);
    assert.notEqual(added, before, "a file beyond the first 200 names changes the signature");
    writeFileSync(join(dir, "adv-0251.json"), '{"status":"applied"}');
    assert.notEqual(proposalsSignature(dir), added, "a change of the newest file is seen");
    assert.equal(added.split("|").length, 201, "the count plus the 200 newest names");
    writeFileSync(join(dir, "adv-0100.json.tmp"), "x");
    assert.equal(proposalsSignature(dir).split("|")[0], "251", "temporary files are not counted");
    assert.equal(proposalsSignature(join(dir, "missing")), "-");
  } finally {
    own.cleanup();
  }
});

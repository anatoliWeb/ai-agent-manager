import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import {
  acquireLease,
  acquireLeases,
  acquireSlot,
  leaseConflictMessage,
  normalizeLeasePath,
  readLeases,
  readSlots,
  registerAgent,
  releaseAgent,
  releaseLease,
  releaseSessionLeases,
  slotTimeoutMessage,
  touchAgent,
  touchAgents,
} from "../../scripts/ai/lib/slots.mjs";
import { NOW, makeRepo } from "./helpers.mjs";

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fast = { pollMs: 5, sleep: pause };

function deadPid() {
  return spawnSync(process.execPath, ["-e", ""]).pid;
}

function writeRaw(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function fresh(env = {}, now = NOW) {
  const own = makeRepo();
  return { own, ctx: own.ctx(env, now) };
}

describe("agent slots", () => {
  test("never admits more than the limit and finishes everyone", async () => {
    const { own, ctx } = fresh({ AI_MAX_AGENTS: "3" });
    let running = 0;
    let peak = 0;
    const done = [];
    await Promise.all(
      Array.from({ length: 8 }, async (_, index) => {
        const sessionId = `s${index}`;
        const result = await acquireSlot(ctx, { sessionId, agent: "dev", waitMs: 20000, ...fast });
        assert.equal(result.ok, true);
        running += 1;
        peak = Math.max(peak, running);
        await pause(15);
        running -= 1;
        await releaseAgent(ctx, sessionId);
        done.push(sessionId);
      }),
    );
    assert.ok(peak <= 3, `peak ${peak}`);
    assert.equal(done.length, 8);
    assert.deepEqual((await readSlots(ctx)).active, []);
    own.cleanup();
  });

  test("admits waiting agents in arrival order", async () => {
    const { own, ctx } = fresh({ AI_MAX_AGENTS: "1" });
    await acquireSlot(ctx, { sessionId: "first", agent: "dev", ...fast });
    const order = [];
    const waiters = ["a", "b", "c"].map(async (name, index) => {
      await pause(index * 40);
      const result = await acquireSlot(ctx, {
        sessionId: name,
        agent: "dev",
        waitMs: 20000,
        ...fast,
      });
      assert.equal(result.ok, true);
      order.push(name);
      await releaseAgent(ctx, name);
    });
    await pause(160);
    assert.equal((await readSlots(ctx)).queue.length, 3);
    await releaseAgent(ctx, "first");
    await Promise.all(waiters);
    assert.deepEqual(order, ["a", "b", "c"]);
    own.cleanup();
  });

  test("returns a timeout result and removes the ticket", async () => {
    let now = NOW;
    const own = makeRepo();
    const ctx = own.ctx({ AI_MAX_AGENTS: "1" }, 0);
    ctx.now = () => now;
    await acquireSlot(ctx, { sessionId: "holder", agent: "dev", ...fast });
    const result = await acquireSlot(ctx, {
      sessionId: "late",
      agent: "qa",
      waitMs: 1000,
      pollMs: 400,
      sleep: async (ms) => {
        now += ms;
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, "timeout");
    assert.equal(result.limit, 1);
    assert.equal(result.active, 1);
    assert.ok(result.waitedMs >= 1000);
    assert.deepEqual((await readSlots(ctx)).queue, []);
    assert.match(slotTimeoutMessage(result), /1 agent slots are in use/);
    own.cleanup();
  });

  test("zero wait fails immediately when full", async () => {
    const { own, ctx } = fresh({ AI_MAX_AGENTS: "1" });
    await acquireSlot(ctx, { sessionId: "holder", agent: "dev" });
    const result = await acquireSlot(ctx, { sessionId: "other", agent: "dev", waitMs: 0 });
    assert.equal(result.ok, false);
    own.cleanup();
  });

  test("root agent registers above the limit and counts", async () => {
    const { own, ctx } = fresh({ AI_MAX_AGENTS: "1" });
    await acquireSlot(ctx, { sessionId: "child", agent: "dev" });
    await registerAgent(ctx, { sessionId: "root", agent: "coordinator", root: true });
    await registerAgent(ctx, { sessionId: "root", agent: "coordinator", root: true });
    const view = await readSlots(ctx);
    assert.equal(view.active.length, 2);
    assert.equal(view.active.find((entry) => entry.sessionId === "root").root, true);
    const blocked = await acquireSlot(ctx, { sessionId: "more", agent: "dev", waitMs: 0 });
    assert.equal(blocked.ok, false);
    own.cleanup();
  });

  test("acquiring again for an active session is idempotent", async () => {
    const { own, ctx } = fresh({ AI_MAX_AGENTS: "2" });
    await acquireSlot(ctx, { sessionId: "x", agent: "dev" });
    const again = await acquireSlot(ctx, { sessionId: "x", agent: "dev" });
    assert.equal(again.ok, true);
    assert.equal(again.active, 1);
    own.cleanup();
  });

  test("a release unblocks the next waiter", async () => {
    const { own, ctx } = fresh({ AI_MAX_AGENTS: "1" });
    await acquireSlot(ctx, { sessionId: "one", agent: "dev" });
    const waiting = acquireSlot(ctx, { sessionId: "two", agent: "dev", waitMs: 5000, ...fast });
    await pause(30);
    assert.equal(await releaseAgent(ctx, "one"), true);
    assert.equal((await waiting).ok, true);
    assert.equal(await releaseAgent(ctx, "unknown"), false);
    own.cleanup();
  });

  test("sweeps entries of dead processes and very old entries", async () => {
    const { own, ctx } = fresh({ AI_MAX_AGENTS: "5" });
    const entry = (sessionId, extra) => ({
      sessionId,
      agent: "dev",
      root: false,
      parentId: null,
      pid: process.pid,
      os: process.platform,
      at: NOW,
      since: NOW,
      ...extra,
    });
    writeRaw(
      ctx.paths.slots,
      JSON.stringify({
        active: [
          entry("alive"),
          entry("dead", { pid: deadPid() }),
          entry("old", { at: NOW - 5 * 3600 * 1000 }),
          entry("other-os", { os: "other", pid: 1, at: NOW - 1000 }),
          entry("other-os-old", { os: "other", pid: 1, at: NOW - 5 * 3600 * 1000 }),
        ],
        queue: [entry("dead-ticket", { pid: deadPid() })],
      }),
    );
    const view = await readSlots(ctx);
    assert.deepEqual(view.active.map((item) => item.sessionId).sort(), ["alive", "other-os"]);
    assert.deepEqual(view.queue, []);
    own.cleanup();
  });

  test("touchAgent refreshes the heartbeat", async () => {
    const { own, ctx } = fresh();
    await registerAgent(ctx, { sessionId: "t", agent: "dev" });
    ctx.now = () => NOW + 1000;
    assert.equal(await touchAgent(ctx, "t"), true);
    assert.equal(await touchAgent(ctx, "missing"), false);
    own.cleanup();
  });

  test("recovers from a corrupt file", async () => {
    const { own, ctx } = fresh({ AI_MAX_AGENTS: "2" });
    writeRaw(ctx.paths.slots, "{not json");
    writeRaw(ctx.paths.leases, "\u0000\u0000");
    assert.deepEqual((await readSlots(ctx)).active, []);
    assert.equal((await acquireSlot(ctx, { sessionId: "a", agent: "dev" })).ok, true);
    assert.equal(
      (await acquireLease(ctx, { sessionId: "a", agent: "dev", file: "x.txt" })).held,
      "new",
    );
    own.cleanup();
  });
});

describe("file leases", () => {
  test("same session may re-acquire", async () => {
    const { own, ctx } = fresh();
    const first = await acquireLease(ctx, { sessionId: "a", agent: "dev", file: "src/a.js" });
    const second = await acquireLease(ctx, { sessionId: "a", agent: "dev", file: "src/a.js" });
    assert.equal(first.held, "new");
    assert.equal(second.held, "same");
    assert.equal((await readLeases(ctx)).length, 1);
    own.cleanup();
  });

  test("another session is blocked, then granted after release", async () => {
    const { own, ctx } = fresh();
    await acquireLease(ctx, { sessionId: "a", agent: "dev", file: "src/a.js" });
    const blocked = await acquireLease(ctx, {
      sessionId: "b",
      agent: "qa",
      file: "src/a.js",
      waitMs: 0,
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, "held");
    assert.equal(blocked.holder.agent, "dev");
    assert.equal(blocked.holder.sessionId, "a");
    assert.match(leaseConflictMessage(blocked), /"dev" agent/);
    const waiting = acquireLease(ctx, {
      sessionId: "b",
      agent: "qa",
      file: "src/a.js",
      waitMs: 5000,
      ...fast,
    });
    await pause(30);
    assert.equal(await releaseLease(ctx, { sessionId: "a", file: "src/a.js" }), true);
    const granted = await waiting;
    assert.equal(granted.ok, true);
    assert.equal(granted.held, "new");
    assert.equal(await releaseLease(ctx, { sessionId: "a", file: "src/a.js" }), false);
    own.cleanup();
  });

  test("expires after leaseSeconds without refresh", async () => {
    const { own, ctx } = fresh({ AI_LEASE_SECONDS: "60" });
    await acquireLease(ctx, { sessionId: "a", agent: "dev", file: "a.js" });
    ctx.now = () => NOW + 30_000;
    assert.equal(
      (await acquireLease(ctx, { sessionId: "b", agent: "qa", file: "a.js", waitMs: 0 })).ok,
      false,
    );
    ctx.now = () => NOW + 61_000;
    const taken = await acquireLease(ctx, { sessionId: "b", agent: "qa", file: "a.js", waitMs: 0 });
    assert.equal(taken.ok, true);
    assert.equal((await readLeases(ctx))[0].sessionId, "b");
    own.cleanup();
  });

  test("takes over a lease of a dead process", async () => {
    const { own, ctx } = fresh();
    writeRaw(
      ctx.paths.leases,
      JSON.stringify({
        leases: [
          {
            key: "a.js",
            file: "a.js",
            sessionId: "ghost",
            agent: "dev",
            pid: deadPid(),
            os: process.platform,
            at: NOW,
          },
        ],
      }),
    );
    const result = await acquireLease(ctx, {
      sessionId: "b",
      agent: "qa",
      file: "a.js",
      waitMs: 0,
    });
    assert.equal(result.ok, true);
    own.cleanup();
  });

  test("paths outside the root and escaping with .. need no lease", async () => {
    const { own, ctx } = fresh();
    const outside = process.platform === "win32" ? "C:\\elsewhere\\x.txt" : "/elsewhere/x.txt";
    for (const file of [outside, "../x.txt", "src/../../x.txt"]) {
      assert.equal(normalizeLeasePath(ctx, file).inside, false, file);
      const result = await acquireLease(ctx, { sessionId: "a", agent: "dev", file });
      assert.equal(result.held, "outside");
    }
    assert.equal((await readLeases(ctx)).length, 0);
    assert.deepEqual(normalizeLeasePath(ctx, "src/./b/../a.js"), { inside: true, key: "src/a.js" });
    assert.equal(normalizeLeasePath(ctx, `${ctx.root}/src/a.js`).key, "src/a.js");
    own.cleanup();
  });

  test("keys are case-insensitive on win32 only", () => {
    const { own, ctx } = fresh();
    const upper = normalizeLeasePath(ctx, "Src/A.js").key;
    assert.equal(upper, process.platform === "win32" ? "src/a.js" : "Src/A.js");
    own.cleanup();
  });

  test("disabled flag skips the file", async () => {
    const { own, ctx } = fresh({ AI_FILE_LEASES: "0" });
    const result = await acquireLease(ctx, { sessionId: "a", agent: "dev", file: "a.js" });
    assert.deepEqual(result, { ok: true, key: null, held: "disabled" });
    assert.equal((await readLeases(ctx)).length, 0);
    own.cleanup();
  });

  test("releaseSessionLeases and releaseAgent drop all leases of a session", async () => {
    const { own, ctx } = fresh();
    for (const file of ["a.js", "b.js"]) {
      await acquireLease(ctx, { sessionId: "a", agent: "dev", file });
    }
    await acquireLease(ctx, { sessionId: "z", agent: "qa", file: "c.js" });
    assert.equal(await releaseSessionLeases(ctx, "a"), 2);
    assert.deepEqual(
      (await readLeases(ctx)).map((lease) => lease.sessionId),
      ["z"],
    );
    await registerAgent(ctx, { sessionId: "z", agent: "qa" });
    await releaseAgent(ctx, "z");
    assert.equal((await readLeases(ctx)).length, 0);
    own.cleanup();
  });

  test("ten sessions racing for one file hold it one at a time", async () => {
    const { own, ctx } = fresh();
    let holders = 0;
    let peak = 0;
    let completed = 0;
    await Promise.all(
      Array.from({ length: 10 }, async (_, index) => {
        const sessionId = `s${index}`;
        const result = await acquireLease(ctx, {
          sessionId,
          agent: "dev",
          file: "shared.js",
          waitMs: 30000,
          ...fast,
        });
        assert.equal(result.ok, true);
        holders += 1;
        peak = Math.max(peak, holders);
        await pause(5);
        holders -= 1;
        completed += 1;
        await releaseLease(ctx, { sessionId, file: "shared.js" });
      }),
    );
    assert.equal(peak, 1);
    assert.equal(completed, 10);
    own.cleanup();
  });
});

describe("review fixes", () => {
  test("invalid ENV values fall back to finite defaults", async () => {
    let now = NOW;
    const own = makeRepo();
    const ctx = own.ctx({ AI_MAX_AGENTS: "abc", AI_AGENT_QUEUE_SECONDS: "abc" }, 0);
    ctx.now = () => now;
    assert.equal((await readSlots(ctx)).limit, 5);
    const full = own.ctx({ AI_MAX_AGENTS: "1", AI_AGENT_QUEUE_SECONDS: "abc" }, 0);
    full.now = () => now;
    await acquireSlot(full, { sessionId: "holder", agent: "dev" });
    const result = await acquireSlot(full, {
      sessionId: "late",
      agent: "dev",
      pollMs: 100_000,
      sleep: async (ms) => {
        now += ms;
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, "timeout");
    assert.ok(result.waitedMs >= 300_000 && result.waitedMs < 400_000);
    own.cleanup();
  });

  test("a throwing sleep removes the ticket and the caller never becomes active", async () => {
    const { own, ctx } = fresh({ AI_MAX_AGENTS: "1" });
    await acquireSlot(ctx, { sessionId: "holder", agent: "dev" });
    await assert.rejects(
      acquireSlot(ctx, {
        sessionId: "cancelled",
        agent: "dev",
        waitMs: 5000,
        sleep: async () => {
          throw new Error("parent ended");
        },
      }),
      /parent ended/,
    );
    assert.deepEqual((await readSlots(ctx)).queue, []);
    await releaseAgent(ctx, "holder");
    const view = await readSlots(ctx);
    assert.deepEqual(view.active, []);
    own.cleanup();
  });

  test("touchAgents refreshes many sessions in one call", async () => {
    const { own, ctx } = fresh();
    await registerAgent(ctx, { sessionId: "a", agent: "dev" });
    await registerAgent(ctx, { sessionId: "b", agent: "dev" });
    assert.equal(await touchAgents(ctx, ["a", "b", "missing"]), 2);
    assert.equal(await touchAgents(ctx, []), 0);
    assert.equal(await touchAgent(ctx, "a"), true);
    own.cleanup();
  });

  test("releasing twice or an unknown id is harmless", async () => {
    const { own, ctx } = fresh();
    await registerAgent(ctx, { sessionId: "a", agent: "dev" });
    await acquireLease(ctx, { sessionId: "a", agent: "dev", file: "a.js" });
    assert.equal(await releaseAgent(ctx, "a"), true);
    assert.equal(await releaseAgent(ctx, "a"), false);
    assert.equal(await releaseSessionLeases(ctx, "a"), 0);
    assert.equal(await releaseSessionLeases(ctx, "nobody"), 0);
    assert.equal(await releaseAgent(ctx, "nobody"), false);
    own.cleanup();
  });

  test("acquireLeases rolls back new leases when a later file is busy", async () => {
    const { own, ctx } = fresh();
    await acquireLease(ctx, { sessionId: "other", agent: "qa", file: "b.js" });
    await acquireLease(ctx, { sessionId: "me", agent: "dev", file: "keep.js" });
    const result = await acquireLeases(ctx, {
      sessionId: "me",
      agent: "dev",
      files: ["b.js", "a.js", "keep.js", "A.js", "../outside.js"],
      waitMs: 0,
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, "held");
    assert.equal(result.key, "b.js");
    assert.equal(result.holder.agent, "qa");
    const keys = (await readLeases(ctx)).map((lease) => `${lease.key}:${lease.sessionId}`).sort();
    assert.deepEqual(keys, ["b.js:other", "keep.js:me"]);
    own.cleanup();
  });

  test("acquireLeases grants everything and keeps leases already held", async () => {
    const { own, ctx } = fresh();
    await acquireLease(ctx, { sessionId: "me", agent: "dev", file: "keep.js" });
    const result = await acquireLeases(ctx, {
      sessionId: "me",
      agent: "dev",
      files: ["z.js", "keep.js", "keep.js", "a.js"],
      waitMs: 0,
    });
    assert.deepEqual(result, { ok: true, keys: ["a.js", "keep.js", "z.js"] });
    assert.equal((await readLeases(ctx)).length, 3);
    own.cleanup();
  });

  test("acquireLeases shares one deadline across files", async () => {
    let now = NOW;
    const own = makeRepo();
    const ctx = own.ctx({}, 0);
    ctx.now = () => now;
    await acquireLease(ctx, { sessionId: "o", agent: "qa", file: "b.js" });
    await acquireLease(ctx, { sessionId: "o", agent: "qa", file: "c.js" });
    const result = await acquireLeases(ctx, {
      sessionId: "me",
      agent: "dev",
      files: ["b.js", "c.js"],
      waitMs: 1000,
      pollMs: 400,
      sleep: async (ms) => {
        now += ms;
      },
    });
    assert.equal(result.ok, false);
    assert.ok(result.waitedMs >= 1000 && result.waitedMs < 1500);
    own.cleanup();
  });

  test("acquireLeases with leases disabled does nothing", async () => {
    const { own, ctx } = fresh({ AI_FILE_LEASES: "0" });
    assert.deepEqual(await acquireLeases(ctx, { sessionId: "a", agent: "d", files: ["x"] }), {
      ok: true,
      keys: [],
    });
    own.cleanup();
  });

  test("symlinks are canonicalized for lease keys", (t) => {
    const { own, ctx } = fresh();
    const outsideDir = makeRepo();
    try {
      mkdirSync(join(own.root, "src"), { recursive: true });
      writeFileSync(join(own.root, "src", "real.js"), "x");
      writeFileSync(join(outsideDir.root, "secret.js"), "x");
      symlinkSync(join(own.root, "src"), join(own.root, "alias"), "junction");
      symlinkSync(outsideDir.root, join(own.root, "escape"), "junction");
    } catch (error) {
      outsideDir.cleanup();
      own.cleanup();
      if (error.code === "EPERM" || error.code === "EACCES") {
        t.skip("symlinks are not permitted here");
        return;
      }
      throw error;
    }
    assert.equal(
      normalizeLeasePath(ctx, "alias/real.js").key,
      normalizeLeasePath(ctx, "src/real.js").key,
    );
    assert.equal(normalizeLeasePath(ctx, "alias/new-file.js").key, "src/new-file.js");
    assert.equal(normalizeLeasePath(ctx, "escape/secret.js").inside, false);
    assert.equal(normalizeLeasePath(ctx, "escape/missing/deep.js").inside, false);
    outsideDir.cleanup();
    own.cleanup();
  });
});

describe("ai-agent slots", () => {
  async function run(args, env = {}) {
    const out = [];
    const err = [];
    const code = await runCli(["--root", ctxRoot.own.root, ...args], {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env,
    });
    return { code, out, err };
  }

  let ctxRoot;
  before(() => {
    ctxRoot = fresh({ AI_MAX_AGENTS: "2" }, Date.now());
  });
  after(() => ctxRoot.own.cleanup());

  test("prints slots, queue, leases and settings", async () => {
    const env = { AI_MAX_AGENTS: "2" };
    const ctx = { ...ctxRoot.ctx, env, now: () => Date.now() };
    await registerAgent(ctx, {
      sessionId: "ses_coordinator_1234567",
      agent: "coordinator",
      root: true,
    });
    await acquireSlot(ctx, { sessionId: "child-1", agent: "developer", parentId: "x", waitMs: 0 });
    await acquireLease(ctx, { sessionId: "child-1", agent: "developer", file: "src/a.js" });
    const { code, out } = await run(["slots"], env);
    assert.equal(code, 0);
    assert.equal(out[0], "agent slots: 2 of 2 in use");
    assert.ok(out.some((line) => /ses_coordinato….*coordinator\s+root/.test(line)));
    assert.ok(out.some((line) => /developer\s+child/.test(line)));
    assert.ok(out.includes("queue: none"));
    assert.ok(out.some((line) => /src\/a\.js\s+->\s+developer\s+\(child-1,/.test(line)));
    assert.ok(
      out.includes("settings: maxAgents=2, queue wait=300s, file leases on, lease ttl=900s"),
    );
  });

  test("--json prints structured data", async () => {
    const { code, out } = await run(["slots", "--json"], { AI_MAX_AGENTS: "2" });
    assert.equal(code, 0);
    const data = JSON.parse(out.join("\n"));
    assert.equal(data.limit, 2);
    assert.equal(data.active.length, 2);
    assert.equal(data.leases.length, 1);
    assert.equal(data.settings.fileLeases, true);
  });

  test("clear without --yes changes nothing and exits 2", async () => {
    const { code, out } = await run(["slots", "clear"], { AI_MAX_AGENTS: "2" });
    assert.equal(code, 2);
    assert.match(out[0], /would remove 2 active agents, 0 queued, 1 file leases/);
    const view = await run(["slots", "--json"], { AI_MAX_AGENTS: "2" });
    assert.equal(JSON.parse(view.out.join("\n")).active.length, 2);
  });

  test("clear --yes empties both files", async () => {
    const { code, out } = await run(["slots", "clear", "--yes"], { AI_MAX_AGENTS: "2" });
    assert.equal(code, 0);
    assert.match(out[0], /cleared 2 active agents, 0 queued, 1 file leases/);
    const view = await run(["slots"], { AI_MAX_AGENTS: "2" });
    assert.equal(view.out[0], "agent slots: 0 of 2 in use");
    assert.ok(view.out.includes("file leases: none"));
  });

  test("rejects an unknown action", async () => {
    const { code } = await run(["slots", "wipe"]);
    assert.equal(code, 2);
  });
});

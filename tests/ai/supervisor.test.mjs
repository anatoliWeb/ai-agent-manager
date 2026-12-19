import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createContext } from "../../scripts/ai/lib/context.mjs";
import { readState, readSession } from "../../scripts/ai/lib/state.mjs";
import { readStats } from "../../scripts/ai/lib/stats.mjs";
import {
  isMarked,
  markStep,
  resumeSession,
  runSupervised,
} from "../../scripts/ai/lib/supervisor.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const fake = join(here, "supervisor", "fake-opencode.mjs");
const temps = [];

function makeRepo({
  behavior = {},
  local = {},
  profileFile = null,
  nowRef = { value: 1_800_000_000_000 },
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "aam-sup-"));
  temps.push(root);
  mkdirSync(join(root, ".opencode"), { recursive: true });
  for (const dir of ["config", "profiles", "agents"]) {
    cpSync(join(repoRoot, ".opencode", dir), join(root, ".opencode", dir), { recursive: true });
  }
  if (profileFile) {
    writeFileSync(
      join(root, ".opencode", "profiles", `${profileFile.id}.json`),
      JSON.stringify(profileFile),
    );
  }
  const behaviorFile = join(root, "behavior.json");
  const logFile = join(root, "fake.log");
  writeFileSync(behaviorFile, JSON.stringify(behavior));
  writeFileSync(
    join(root, ".opencode", "local.json"),
    JSON.stringify({ openCode: { bin: fake, startupSeconds: 20, stallSeconds: 60 }, ...local }),
  );
  const ctx = createContext({
    root,
    now: () => nowRef.value,
    env: { ...process.env, FAKE_LOG: logFile, FAKE_BEHAVIOR_FILE: behaviorFile },
  });
  const lines = [];
  const io = { out: (l) => lines.push(l), err: (l) => lines.push(l) };
  const prompts = () =>
    existsSync(logFile)
      ? readFileSync(logFile, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l))
          .filter((e) => e.type === "prompt")
      : [];
  const events = () =>
    existsSync(ctx.paths.log)
      ? readFileSync(ctx.paths.log, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [];
  const setBehavior = (value) => writeFileSync(behaviorFile, JSON.stringify(value));
  return { root, ctx, io, lines, prompts, events, setBehavior, nowRef, logFile };
}

const noSleep = () => Promise.resolve();

after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

describe("supervised headless run against a fake OpenCode server", () => {
  it("runs the orchestrator on its primary model and finishes", async () => {
    const r = makeRepo();
    const hybrid = join(r.root, ".opencode", "profiles", "hybrid.json");
    const profile = JSON.parse(readFileSync(hybrid, "utf8"));
    profile.roles.orchestrator = "gpt-strong";
    writeFileSync(hybrid, JSON.stringify(profile));
    const out = await runSupervised(r.ctx, { prompt: "hello", io: r.io, sleep: noSleep });
    assert.equal(out.status, "done");
    const sent = r.prompts();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].providerID, "openai");
    assert.equal(sent[0].agent, "orchestrator");
    assert.equal(sent[0].variant, "high");
    assert.equal(readState(r.ctx).effectiveProfile, "hybrid");
    assert.equal(readSession(r.ctx).status, "done");
  });

  it("switches the main agent to Claude on an authentication error and keeps the session", async () => {
    const r = makeRepo({ behavior: { openai: "401" } });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "done");
    const sent = r.prompts();
    assert.deepEqual(
      sent.map((p) => p.providerID),
      ["openai", "anthropic"],
    );
    assert.equal(sent[0].sessionID, sent[1].sessionID);
    assert.match(sent[1].text, /Continue the interrupted task/);
    const state = readState(r.ctx);
    assert.equal(state.configuredProfile, "hybrid");
    assert.equal(state.effectiveProfile, "claude-only");
    assert.equal(state.providers.gpt.state, "open");
    assert.equal(out.switches.length, 1);
    assert.ok(r.events().some((e) => e.event === "model-switch"));
  });

  it("records the switch with an id and the task of the run when statistics are on", async () => {
    const r = makeRepo({ behavior: { openai: "401" } });
    r.ctx.env.AI_STATS = "";
    const out = await runSupervised(r.ctx, {
      prompt: "task",
      taskId: "T-9",
      io: r.io,
      sleep: noSleep,
    });
    assert.equal(out.status, "done");
    const records = readStats(r.ctx).filter((record) => record.kind === "switch");
    assert.equal(records.length, 1);
    assert.equal(records[0].task, "T-9");
    assert.equal(records[0].id, `s:${records[0].session}:${records[0].at}`);
    assert.equal(records[0].agent, "orchestrator");
  });

  it("tags the switch with the current task only when the run has no --task", async () => {
    const own = makeRepo({ behavior: { openai: "401" } });
    own.ctx.env.AI_STATS = "";
    mkdirSync(own.ctx.paths.runtime, { recursive: true });
    writeFileSync(own.ctx.paths.taskCurrent, JSON.stringify({ task: "T-7", at: 1 }));
    await runSupervised(own.ctx, { prompt: "task", io: own.io, sleep: noSleep });
    const [generated] = readStats(own.ctx).filter((record) => record.kind === "switch");
    assert.equal(generated.task, "T-7");
    assert.equal(readSession(own.ctx).taskGiven, false);

    const given = makeRepo({ behavior: { openai: "401" } });
    given.ctx.env.AI_STATS = "";
    mkdirSync(given.ctx.paths.runtime, { recursive: true });
    writeFileSync(given.ctx.paths.taskCurrent, JSON.stringify({ task: "T-7", at: 1 }));
    await runSupervised(given.ctx, { prompt: "task", taskId: "T-9", io: given.io, sleep: noSleep });
    const [explicit] = readStats(given.ctx).filter((record) => record.kind === "switch");
    assert.equal(explicit.task, "T-9");
    assert.equal(readSession(given.ctx).taskGiven, true);
  });

  it("stores no task on the switch when there is neither --task nor a current task", async () => {
    const r = makeRepo({ behavior: { openai: "401" } });
    r.ctx.env.AI_STATS = "";
    await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    const [record] = readStats(r.ctx).filter((entry) => entry.kind === "switch");
    assert.equal("task" in record, false);
  });

  it("records no switch when AI_STATS=0", async () => {
    const r = makeRepo({ behavior: { openai: "401" } });
    r.ctx.env.AI_STATS = "0";
    await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(existsSync(r.ctx.paths.stats), false);
  });

  it("gives up an endless rate-limit retry loop and switches provider", async () => {
    const r = makeRepo({ behavior: { openai: "429" } });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "done");
    assert.deepEqual(
      r.prompts().map((p) => p.providerID),
      ["openai", "anthropic"],
    );
    assert.equal(readState(r.ctx).providers.gpt.lastClass, "rate_limit");
  });

  it("treats a silent model as stalled and switches", async () => {
    const r = makeRepo({ behavior: { openai: "hang" } });
    const out = await runSupervised(r.ctx, {
      prompt: "task",
      io: r.io,
      sleep: noSleep,
      stallSeconds: 1.2,
    });
    assert.equal(out.status, "done");
    assert.deepEqual(
      r.prompts().map((p) => p.providerID),
      ["openai", "anthropic"],
    );
    assert.equal(readState(r.ctx).providers.gpt.lastClass, "timeout");
  });

  it("pauses when both providers fail and never returns to the first one", async () => {
    const r = makeRepo({ behavior: { openai: "401", anthropic: "401" } });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "paused");
    assert.deepEqual(
      r.prompts().map((p) => p.providerID),
      ["openai", "anthropic"],
    );
    const session = readSession(r.ctx);
    assert.equal(session.status, "paused");
    assert.ok(session.sessionId);
    assert.equal(readState(r.ctx).effectiveProfile, "paused");
  });

  it("gpt-only never sends a request to Claude, even when GPT is down", async () => {
    const r = makeRepo({ behavior: { openai: "401" }, local: { profile: "gpt-only" } });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "paused");
    assert.deepEqual(
      r.prompts().map((p) => p.providerID),
      ["openai"],
    );
  });

  it("claude-only never sends a request to GPT, even when Claude is down", async () => {
    const r = makeRepo({ behavior: { anthropic: "401" }, local: { profile: "claude-only" } });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "paused");
    assert.deepEqual(
      r.prompts().map((p) => p.providerID),
      ["anthropic"],
    );
  });

  it("does not switch when automatic fallback is off", async () => {
    const r = makeRepo({ behavior: { openai: "401" }, local: { autoFallback: false } });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "failed");
    assert.equal(r.prompts().length, 1);
  });

  it("records a subagent failure against the subagent's provider and moves all roles", async () => {
    const r = makeRepo({ behavior: { openai: "child-429-first:anthropic" } });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "done");
    const state = readState(r.ctx);
    assert.equal(state.providers.claude.state, "open");
    assert.equal(state.providers.gpt?.state ?? "closed", "closed");
    assert.equal(state.effectiveProfile, "gpt-only");
    assert.ok(r.events().some((e) => e.event === "provider-failure" && e.provider === "anthropic"));
  });

  it("pauses instead of looping when a subagent provider fails again after exclusion", async () => {
    const r = makeRepo({ behavior: { openai: "child-429:anthropic" } });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "paused");
    assert.ok(r.prompts().length <= 3);
  });

  it("handles several subagents at once: only the failing one is charged", async () => {
    const r = makeRepo({ behavior: { openai: "children-mixed:anthropic" } });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "done");
    const state = readState(r.ctx);
    assert.equal(state.providers.claude.state, "open");
    assert.equal(state.providers.gpt?.state ?? "closed", "closed");
    assert.equal(state.effectiveProfile, "gpt-only");
  });

  it("allows only one supervised run at a time and keeps the state valid", async () => {
    const r = makeRepo({ behavior: { openai: "401" } });
    const runs = await Promise.all([
      runSupervised(r.ctx, { prompt: "one", io: r.io, sleep: noSleep }),
      runSupervised(r.ctx, { prompt: "two", io: r.io, sleep: noSleep }),
    ]);
    const statuses = runs.map((run) => run.status).sort();
    assert.deepEqual(statuses, ["done", "failed"]);
    const refused = runs.find((run) => run.status === "failed");
    assert.match(refused.message, /another run is active/);
    assert.equal(r.prompts().length, 2);
    const state = readState(r.ctx);
    assert.equal(state.providers.gpt.state, "open");
    assert.doesNotThrow(() => JSON.parse(readFileSync(r.ctx.paths.state, "utf8")));
  });

  it("a new run starts a clean task record instead of inheriting the previous one", async () => {
    const r = makeRepo({ behavior: { openai: "401", anthropic: "401" } });
    const first = await runSupervised(r.ctx, {
      prompt: "task A",
      cycle: "cycle-A",
      io: r.io,
      sleep: noSleep,
    });
    assert.equal(first.status, "paused");
    await markStep(r.ctx, "commit:from-task-a");
    const before = readSession(r.ctx);
    assert.ok(before.sessionId);
    r.setBehavior({ openai: "401", anthropic: "401" });
    const second = await runSupervised(r.ctx, {
      prompt: "task B",
      cycle: "cycle-B",
      io: r.io,
      sleep: noSleep,
    });
    assert.equal(second.status, "paused");
    const session = readSession(r.ctx);
    assert.equal(session.cycle, "cycle-B");
    assert.deepEqual(session.completed, []);
    assert.equal(await isMarked(r.ctx, "commit:from-task-a"), false);
    assert.notEqual(session.sessionId, before.sessionId);
  });

  it("does not charge a provider for a subagent whose model is unknown", async () => {
    const r = makeRepo({ behavior: { openai: "child-unknown" } });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "failed");
    assert.match(out.message, /no provider was charged/);
    const state = readState(r.ctx);
    assert.equal(Object.keys(state.providers).length, 0);
    assert.equal(r.prompts().length, 1);
  });

  it("a tool that never finishes is reported without opening the provider", async () => {
    const r = makeRepo({
      behavior: { openai: "hung-tool" },
      local: {
        openCode: { bin: fake, startupSeconds: 20, stallSeconds: 60, toolStallSeconds: 1 },
      },
    });
    const out = await runSupervised(r.ctx, {
      prompt: "task",
      io: r.io,
      sleep: noSleep,
      stallSeconds: 1,
    });
    assert.equal(out.status, "failed");
    assert.match(out.message, /tool did not finish/);
    assert.equal(readState(r.ctx).providers.gpt, undefined);
    assert.equal(r.prompts().length, 1);
  });

  it("leaves no signal listener behind after a run", async () => {
    const r = makeRepo();
    const before = [process.listeners("SIGINT").length, process.listeners("SIGTERM").length];
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "done");
    assert.deepEqual(
      [process.listeners("SIGINT").length, process.listeners("SIGTERM").length],
      before,
    );
  });

  it("does not treat a long running tool as a stalled model", async () => {
    const r = makeRepo({ behavior: { openai: "slow-tool" } });
    const out = await runSupervised(r.ctx, {
      prompt: "task",
      io: r.io,
      sleep: noSleep,
      stallSeconds: 1,
    });
    assert.equal(out.status, "done");
    assert.deepEqual(
      r.prompts().map((p) => p.providerID),
      ["openai"],
    );
  });

  it("refuses an OpenCode version that has no adapter and sends nothing", async () => {
    const r = makeRepo();
    r.ctx.env.FAKE_VERSION = "2.0.1";
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "failed");
    assert.match(out.message, /no adapter/);
    assert.equal(r.prompts().length, 0);
  });

  it("refuses to bind the OpenCode server outside loopback", async () => {
    const r = makeRepo({
      local: { openCode: { bin: fake, startupSeconds: 20, serverHostname: "0.0.0.0" } },
    });
    const out = await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(out.status, "failed");
    assert.match(out.message, /only loopback/);
    assert.equal(r.prompts().length, 0);
  });

  it("stops on the first rejected permission without provider fallback or repeated replies", async () => {
    const r = makeRepo({ behavior: { openai: "permission" } });
    const out = await runSupervised(r.ctx, {
      prompt: "task",
      io: r.io,
      sleep: noSleep,
      stallSeconds: 5,
    });
    assert.equal(out.status, "failed");
    assert.match(out.message, /not a provider fault/);
    const log = readFileSync(r.logFile, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    assert.equal(
      log.filter((entry) => entry.type === "permission-reply" && entry.response === "reject")
        .length,
      1,
    );
    assert.equal(log.filter((entry) => entry.type === "abort").length, 1);
    assert.equal(r.events().filter((event) => event.event === "permission-rejected").length, 1);
    assert.ok(!r.events().some((event) => event.event === "provider-failure"));
    assert.ok(!r.events().some((event) => event.event === "model-switch"));
  });
});

describe("resume and recovery", () => {
  it("resumes a paused session after the cooldown without repeating completed steps", async () => {
    const r = makeRepo({ behavior: { openai: "401", anthropic: "401" } });
    const first = await runSupervised(r.ctx, {
      prompt: "build the thing",
      io: r.io,
      sleep: noSleep,
    });
    assert.equal(first.status, "paused");
    await markStep(r.ctx, "commit:abc123", "first commit made");
    assert.equal(await isMarked(r.ctx, "commit:abc123"), true);
    assert.equal(await isMarked(r.ctx, "commit:other"), false);

    r.setBehavior({});
    r.nowRef.value += 7200 * 1000;
    const second = await resumeSession(r.ctx, { io: r.io, sleep: noSleep });
    assert.equal(second.status, "done");
    const sent = r.prompts();
    const last = sent[sent.length - 1];
    assert.equal(last.sessionID, first.sessionId);
    assert.match(last.text, /Continue the interrupted task/);
    assert.match(last.text, /Steps recorded as completed: commit:abc123/);
    const state = readState(r.ctx);
    assert.equal(state.effectiveProfile, "hybrid");
    assert.equal(state.providers.gpt.state, "closed");
    assert.ok(r.events().some((e) => e.event === "provider-recovered"));
  });

  it("returns to the configured assignment on the next run after the cooldown", async () => {
    const r = makeRepo({ behavior: { openai: "401" } });
    await runSupervised(r.ctx, { prompt: "task", io: r.io, sleep: noSleep });
    assert.equal(readState(r.ctx).effectiveProfile, "claude-only");
    r.setBehavior({});
    r.nowRef.value += 7200 * 1000;
    const out = await runSupervised(r.ctx, { prompt: "next", io: r.io, sleep: noSleep });
    assert.equal(out.status, "done");
    const sent = r.prompts();
    assert.equal(sent[sent.length - 1].providerID, "openai");
    assert.equal(readState(r.ctx).effectiveProfile, "hybrid");
  });

  it("resumes after the supervisor process died and repeats no recorded step", async () => {
    const r = makeRepo();
    mkdirSync(join(r.root, ".opencode", "runtime"), { recursive: true });
    writeFileSync(
      join(r.root, ".opencode", "runtime", "session.json"),
      JSON.stringify({
        version: 1,
        status: "running",
        pid: 2147483000,
        os: process.platform,
        sessionId: "ses_old",
        agent: "orchestrator",
        reason: "interrupted",
        completed: [{ id: "commit:abc123", note: "done before the crash", at: 1 }],
      }),
    );
    const out = await resumeSession(r.ctx, { io: r.io, sleep: noSleep });
    assert.equal(out.status, "done");
    const sent = r.prompts();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].sessionID, "ses_old");
    assert.match(sent[0].text, /Continue the interrupted task/);
    assert.equal(await isMarked(r.ctx, "commit:abc123"), true);
  });

  it("resumes a run that never got a session from its prompt file and keeps the markers", async () => {
    const r = makeRepo();
    mkdirSync(join(r.root, ".opencode", "runtime"), { recursive: true });
    const promptFile = join(r.root, "prompt.txt");
    writeFileSync(promptFile, "original task text");
    writeFileSync(
      join(r.root, ".opencode", "runtime", "session.json"),
      JSON.stringify({
        version: 1,
        status: "paused",
        sessionId: null,
        agent: "orchestrator",
        promptFile,
        completed: [{ id: "migration:42", note: "", at: 1 }],
      }),
    );
    const out = await resumeSession(r.ctx, { io: r.io, sleep: noSleep });
    assert.equal(out.status, "done");
    assert.equal(r.prompts()[0].text, "original task text");
    assert.equal(await isMarked(r.ctx, "migration:42"), true);
  });

  it("refuses to resume while another run is active", async () => {
    const r = makeRepo();
    mkdirSync(join(r.root, ".opencode", "runtime"), { recursive: true });
    writeFileSync(
      join(r.root, ".opencode", "runtime", "session.json"),
      JSON.stringify({
        version: 1,
        status: "running",
        pid: process.pid,
        os: process.platform,
        sessionId: "ses_x",
        completed: [],
      }),
    );
    const out = await resumeSession(r.ctx, { io: r.io, sleep: noSleep });
    assert.equal(out.status, "failed");
    assert.match(out.message, /another run is active/);
  });

  it("reports nothing to resume without a record", async () => {
    const r = makeRepo();
    const out = await resumeSession(r.ctx, { io: r.io, sleep: noSleep });
    assert.equal(out.status, "failed");
  });
});

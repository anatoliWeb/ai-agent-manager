import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import aiAgentManager from "../../.opencode/plugins/ai-agent-manager.js";
import { makeRepo } from "./helpers.mjs";

const KEYS = [
  "AI_MAX_AGENTS",
  "AI_AGENT_QUEUE_SECONDS",
  "AI_FILE_LEASES",
  "AI_STATS",
  "AI_AGENT_SUPERVISED",
];

async function withPlugin(env, fn) {
  const repo = makeRepo();
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, env);
  try {
    const plugin = await aiAgentManager({ directory: repo.root, worktree: "/" });
    await fn({ plugin, repo });
  } finally {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    repo.cleanup();
  }
}

const emit = (plugin, type, properties) => plugin.event({ event: { type, properties } });
const busy = (plugin, sessionID) =>
  emit(plugin, "session.status", { sessionID, status: { type: "busy" } });
const idle = (plugin, sessionID) =>
  emit(plugin, "session.status", { sessionID, status: { type: "idle" } });
const taskBefore = (plugin, sessionID, callID) =>
  plugin["tool.execute.before"](
    { tool: "task", sessionID, callID },
    { args: { description: "d", prompt: "p", subagent_type: "worker" } },
  );
const taskDone = (plugin, sessionID, callID, status = "completed") =>
  emit(plugin, "message.part.updated", {
    part: { type: "tool", tool: "task", sessionID, callID, state: { status } },
  });
const editBefore = (plugin, sessionID, filePath, tool = "edit") =>
  plugin["tool.execute.before"]({ tool, sessionID, callID: "c" }, { args: { filePath } });

test("a delegated task above the agent limit waits until a slot is released", async () => {
  await withPlugin({ AI_MAX_AGENTS: "2", AI_AGENT_QUEUE_SECONDS: "20" }, async ({ plugin }) => {
    await busy(plugin, "ses_root");
    await taskBefore(plugin, "ses_root", "t1");
    const order = [];
    const second = taskBefore(plugin, "ses_root", "t2").then(() => order.push("t2"));
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.deepEqual(order, []);
    order.push("release");
    await taskDone(plugin, "ses_root", "t1");
    await second;
    assert.deepEqual(order, ["release", "t2"]);
  });
});

test("a task slot is also released when the task ends with an error", async () => {
  await withPlugin({ AI_MAX_AGENTS: "2", AI_AGENT_QUEUE_SECONDS: "20" }, async ({ plugin }) => {
    await busy(plugin, "ses_root");
    await taskBefore(plugin, "ses_root", "t1");
    await taskDone(plugin, "ses_root", "t1", "error");
    await taskBefore(plugin, "ses_root", "t2");
  });
});

test("the same call id in two sessions holds two separate slots", async () => {
  await withPlugin({ AI_MAX_AGENTS: "3", AI_AGENT_QUEUE_SECONDS: "1" }, async ({ plugin }) => {
    await busy(plugin, "ses_a");
    await taskBefore(plugin, "ses_a", "call_1");
    await taskBefore(plugin, "ses_b", "call_1");
    await taskDone(plugin, "ses_a", "call_1");
    await taskBefore(plugin, "ses_c", "call_1");
    await assert.rejects(taskBefore(plugin, "ses_d", "call_1"), /agent|slot|limit/i);
  });
});

test("a wait for a slot ends when the delegating session ends", async () => {
  await withPlugin({ AI_MAX_AGENTS: "2", AI_AGENT_QUEUE_SECONDS: "30" }, async ({ plugin }) => {
    await busy(plugin, "ses_root");
    await taskBefore(plugin, "ses_root", "t1");
    const waiting = taskBefore(plugin, "ses_root", "t2");
    const outcome = assert.rejects(waiting, /ended|cancelled/i);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await idle(plugin, "ses_root");
    await outcome;
    await busy(plugin, "ses_other");
    await taskBefore(plugin, "ses_other", "t3");
  });
});

test("a failed multi-file patch leaves no lease of its own behind", async () => {
  await withPlugin({ AI_AGENT_QUEUE_SECONDS: "1" }, async ({ plugin, repo }) => {
    const second = join(repo.root, "b.txt");
    await editBefore(plugin, "ses_a", second);
    const patchText =
      "*** Begin Patch\n*** Update File: a.txt\n*** Update File: b.txt\n*** End Patch";
    await assert.rejects(
      plugin["tool.execute.before"](
        { tool: "apply_patch", sessionID: "ses_b", callID: "p" },
        { args: { patchText } },
      ),
      /ses_a|another|agent/i,
    );
    await editBefore(plugin, "ses_c", join(repo.root, "a.txt"));
  });
});

test("the queue gives up after the wait limit and the model gets a readable error", async () => {
  await withPlugin({ AI_MAX_AGENTS: "1", AI_AGENT_QUEUE_SECONDS: "1" }, async ({ plugin }) => {
    await busy(plugin, "ses_root");
    await assert.rejects(taskBefore(plugin, "ses_root", "t1"), /agent|slot|limit/i);
  });
});

test("two agents cannot edit the same file at the same time", async () => {
  await withPlugin({ AI_AGENT_QUEUE_SECONDS: "1" }, async ({ plugin, repo }) => {
    const file = join(repo.root, "src", "a.txt");
    await editBefore(plugin, "ses_a", file);
    await editBefore(plugin, "ses_a", file, "write");
    await assert.rejects(editBefore(plugin, "ses_b", file), /ses_a|another|worker|agent/i);
    await editBefore(plugin, "ses_b", join(repo.root, "src", "other.txt"));
    await idle(plugin, "ses_a");
    await editBefore(plugin, "ses_b", file);
  });
});

test("apply_patch paths are protected and relative paths resolve against the directory", async () => {
  await withPlugin({ AI_AGENT_QUEUE_SECONDS: "1" }, async ({ plugin, repo }) => {
    const patch = (name) => ({
      args: { patchText: `*** Begin Patch\n*** Update File: ${name}\n@@\n-a\n+b\n*** End Patch` },
    });
    await plugin["tool.execute.before"](
      { tool: "apply_patch", sessionID: "ses_a", callID: "p1" },
      patch("docs/x.md"),
    );
    await assert.rejects(
      editBefore(plugin, "ses_b", join(repo.root, "docs", "x.md")),
      /another|agent|ses_a/i,
    );
    await assert.rejects(
      plugin["tool.execute.before"](
        { tool: "apply_patch", sessionID: "ses_b", callID: "p2" },
        patch("docs/x.md"),
      ),
      /another|agent|ses_a/i,
    );
  });
});

test("a delegating parent hands its files to the child", async () => {
  await withPlugin({ AI_AGENT_QUEUE_SECONDS: "1" }, async ({ plugin, repo }) => {
    const file = join(repo.root, "a.txt");
    await editBefore(plugin, "ses_parent", file);
    await taskBefore(plugin, "ses_parent", "t1");
    await editBefore(plugin, "ses_child", file);
  });
});

test("paths outside the repository and a disabled lease switch need no lease", async () => {
  await withPlugin({ AI_AGENT_QUEUE_SECONDS: "1" }, async ({ plugin, repo }) => {
    const outside = join(repo.root, "..", "outside-file.txt");
    await editBefore(plugin, "ses_a", outside);
    await editBefore(plugin, "ses_b", outside);
  });
  await withPlugin({ AI_FILE_LEASES: "0" }, async ({ plugin, repo }) => {
    const file = join(repo.root, "a.txt");
    await editBefore(plugin, "ses_a", file);
    await editBefore(plugin, "ses_b", file);
    assert.equal(existsSync(join(repo.root, ".opencode", "runtime", "leases.json")), false);
  });
});

test("tools that are not tracked pass through untouched", async () => {
  await withPlugin({}, async ({ plugin }) => {
    await plugin["tool.execute.before"](
      { tool: "bash", sessionID: "ses_a", callID: "b1" },
      { args: { command: "ls" } },
    );
    await plugin["tool.execute.before"]({ tool: "read", sessionID: "ses_a", callID: "r1" }, {});
  });
});

const completedMessage = (overrides = {}) => ({
  info: {
    id: "msg_1",
    role: "assistant",
    sessionID: "ses_a",
    agent: "worker",
    providerID: "openai",
    modelID: "model-x",
    tokens: { input: 80, output: 23, reasoning: 7, cache: { read: 40, write: 0 } },
    time: { created: 1000, completed: 2500 },
    cost: 0.42,
    ...overrides,
  },
});

function readRecords(repo) {
  const file = join(repo.root, ".opencode", "runtime", "stats.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
}

test("statistics count a completed message once and keep only factual fields", async () => {
  await withPlugin({ AI_STATS: "1" }, async ({ plugin, repo }) => {
    await emit(plugin, "message.updated", {
      info: { ...completedMessage().info, time: { created: 1000 }, tokens: undefined },
    });
    await emit(plugin, "message.updated", completedMessage());
    await emit(plugin, "message.updated", completedMessage());
    const records = readRecords(repo);
    assert.equal(records.length, 1);
    const [record] = records;
    assert.equal(record.kind, "message");
    assert.equal(record.agent, "worker");
    assert.equal(record.provider, "openai");
    assert.equal(record.model, "model-x");
    assert.equal(record.session, "ses_a");
    assert.equal(record.durationMs, 1500);
    assert.deepEqual(record.tokens, {
      input: 80,
      output: 23,
      reasoning: 7,
      cacheRead: 40,
      cacheWrite: 0,
    });
    assert.equal("cost" in record, false);
  });
});

test("statistics record errors and retries", async () => {
  await withPlugin({ AI_STATS: "1" }, async ({ plugin, repo }) => {
    await emit(
      plugin,
      "message.updated",
      completedMessage({
        id: "msg_err",
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        error: { name: "APIError", data: { message: "rate limit", statusCode: 429 } },
      }),
    );
    await emit(plugin, "session.status", {
      sessionID: "ses_a",
      status: { type: "retry", attempt: 2, message: "rate limit" },
    });
    const records = readRecords(repo);
    assert.deepEqual(records.map((r) => r.kind).sort(), ["error", "retry"]);
    const error = records.find((r) => r.kind === "error");
    assert.equal(error.class, "rate_limit");
    assert.equal(error.status, 429);
    assert.equal(records.find((r) => r.kind === "retry").attempt, 2);
  });
});

test("with statistics off the plugin creates no statistics file", async () => {
  await withPlugin({}, async ({ plugin, repo }) => {
    await emit(plugin, "message.updated", completedMessage());
    assert.equal(existsSync(join(repo.root, ".opencode", "runtime", "stats.jsonl")), false);
  });
});

test("the supervised mode still collects statistics but skips provider failure recording", async () => {
  await withPlugin({ AI_STATS: "1", AI_AGENT_SUPERVISED: "1" }, async ({ plugin, repo }) => {
    await emit(
      plugin,
      "message.updated",
      completedMessage({
        error: { name: "APIError", data: { message: "bad key", statusCode: 401 } },
      }),
    );
    assert.equal(readRecords(repo).length, 1);
    assert.equal(existsSync(join(repo.root, ".opencode", "runtime", "state.json")), false);
  });
});

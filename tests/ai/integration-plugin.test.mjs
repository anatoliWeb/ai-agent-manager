import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { applyConfiguration } from "../../scripts/ai/lib/apply.mjs";
import {
  buildTempRepo,
  detectHost,
  makeScenario,
  removeDir,
  runOpenCode,
  saveDepsCache,
  setAliasModel,
  toWslPath,
} from "./integration/harness.mjs";
import { startMockProvider } from "./integration/mock-provider.mjs";

const enabled = process.env.AI_INTEGRATION === "1";
const skip = enabled ? false : "set AI_INTEGRATION=1 to run the real OpenCode integration tests";
const MINUTE = 60_000;
const WORKER_MS = 1500;
const LEASE_PATTERN = /is being edited by the "[^"]+" agent/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readJsonFile = (path, fallback) =>
  existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback;

async function until(check, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return true;
    await sleep(250);
  }
  return check();
}

const delegateTo = (prompts) => (request) =>
  request.info.hasToolResult
    ? { text: "all delegated work finished" }
    : {
        tools: prompts.map((prompt, index) => ({
          id: `call_task_${index + 1}`,
          name: "task",
          args: { description: `work ${index + 1}`, prompt, subagent_type: "developer" },
        })),
      };

describe("manager plugin inside a real OpenCode with a local mock provider", { skip }, () => {
  let mock;
  let root;
  let scratch;

  const runtimePath = (name) => join(root, ".opencode", "runtime", name);
  const statsPath = () => runtimePath("stats.jsonl");
  const readStats = () =>
    existsSync(statsPath())
      ? readFileSync(statsPath(), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];

  async function runScenario({ env, orchestrator, workers, timeoutMs = 3 * MINUTE }) {
    const s = makeScenario({ root, mock });
    mock.setScript("mk_gpt", orchestrator);
    mock.setScript("mk_claude", workers);
    await applyConfiguration(s.ctx, {});
    const run = await runOpenCode(
      root,
      ["run", "--agent", "orchestrator", "--format", "json", "go"],
      { env, timeoutMs },
    );
    return { s, run };
  }

  const workerRequests = (s) => {
    const starts = s
      .requests()
      .filter((r) => r.provider === "mk_claude" && r.kind === "main")
      .sort((a, b) => a.t - b.t);
    const ends = s.requests().filter((r) => r.provider === "mk_claude" && r.kind === "end");
    return starts.map((start) => ({
      start: start.t,
      end: ends.find((e) => e.userText === start.userText)?.t,
      prompt: start.userText,
    }));
  };

  before(
    async () => {
      scratch = mkdtempSync(join(tmpdir(), "ai-agent-int-plugin-"));
      const host = detectHost();
      mock = await startMockProvider({
        host,
        logFile: join(scratch, "requests.jsonl"),
        controlFile: join(scratch, "control.json"),
      });
      root = buildTempRepo({ host, port: mock.port });
      const warm = await runOpenCode(root, ["debug", "config"], { timeoutMs: 8 * MINUTE });
      assert.equal(warm.status, 0, `warm-up failed: ${warm.stderr.slice(0, 400)}`);
      saveDepsCache(root);
    },
    { timeout: 10 * MINUTE },
  );

  afterEach(() => {
    mock.setScript("mk_gpt", null);
    mock.setScript("mk_claude", null);
    setAliasModel(root, "m1");
  });

  after(async () => {
    await mock?.close();
    await removeDir(root);
    await removeDir(scratch);
  });

  for (const [limit, parallel] of [
    [3, true],
    [2, false],
  ]) {
    it(
      `1) AI_MAX_AGENTS=${limit}: the third subagent waits for a free slot${parallel ? "" : " (the coordinator takes one, so subagents run one by one)"}`,
      { timeout: 4 * MINUTE },
      async (t) => {
        const { s, run } = await runScenario({
          env: { AI_MAX_AGENTS: limit, AI_AGENT_QUEUE_SECONDS: 60 },
          orchestrator: delegateTo(["WORKER 1", "WORKER 2", "WORKER 3"]),
          workers: async () => ({ delayMs: WORKER_MS, text: "worker finished" }),
        });
        const workers = workerRequests(s);
        t.diagnostic(
          `exit=${run.status} ${run.ms}ms; ${workers.map((w) => `${w.prompt}: ${w.start}-${w.end}ms`).join(", ")}`,
        );
        assert.equal(run.status, 0, run.stderr.slice(0, 500));
        assert.equal(workers.length, 3, "all three subagents must run");
        assert.ok(
          workers.every((w) => w.end !== undefined),
          "every subagent must finish",
        );
        const [first, second, third] = workers;
        assert.ok(
          third.start >= Math.min(first.end, second.end),
          `the third subagent started at ${third.start} before any other finished (${first.end}, ${second.end})`,
        );
        if (parallel) {
          assert.ok(
            second.start < first.end,
            `the first two subagents must overlap (${second.start} vs ${first.end})`,
          );
        } else {
          assert.ok(second.start >= first.end, "with two slots the subagents run one by one");
        }
        const main = s.requests().filter((r) => r.provider === "mk_gpt" && r.kind === "main");
        assert.equal(main.at(-1).toolResults.length, 3, "the coordinator must see three results");
        assert.ok(
          await until(
            () => (readJsonFile(runtimePath("slots.json"), {}).active ?? []).length === 0,
          ),
          `slots.json still has active entries: ${readFileSync(runtimePath("slots.json"), "utf8")}`,
        );
        assert.deepEqual(readJsonFile(runtimePath("slots.json"), {}).queue ?? [], []);
      },
    );
  }

  for (const maxAgents of [5, undefined]) {
    it(
      `1b) AI_MAX_AGENTS ${maxAgents === undefined ? "unset (default 5)" : "=5"}: four of five subagents run together and the fifth waits`,
      { timeout: 4 * MINUTE },
      async (t) => {
        const { s, run } = await runScenario({
          env: { AI_MAX_AGENTS: maxAgents, AI_AGENT_QUEUE_SECONDS: 60 },
          orchestrator: delegateTo(["WORKER 1", "WORKER 2", "WORKER 3", "WORKER 4", "WORKER 5"]),
          workers: async () => ({ delayMs: WORKER_MS, text: "worker finished" }),
        });
        const workers = workerRequests(s);
        t.diagnostic(
          `exit=${run.status} ${run.ms}ms; ${workers.map((w) => `${w.prompt}: ${w.start}-${w.end}ms`).join(", ")}`,
        );
        assert.equal(run.status, 0, run.stderr.slice(0, 500));
        assert.equal(workers.length, 5, "all five subagents must run");
        assert.ok(
          workers.every((w) => w.end !== undefined),
          "every subagent must finish",
        );
        const firstFour = workers.slice(0, 4);
        const fifth = workers[4];
        assert.ok(
          firstFour[3].start - firstFour[0].start <= 2000,
          `the first four subagents must start together: ${firstFour.map((w) => w.start)}`,
        );
        assert.ok(
          fifth.start >= Math.min(...firstFour.map((w) => w.end)),
          `the fifth subagent started at ${fifth.start} before any other finished (${firstFour.map((w) => w.end)})`,
        );
        const overlap = (at) => workers.filter((w) => w.start <= at && at < w.end).length;
        const peak = Math.max(...workers.map((w) => overlap(w.start)));
        assert.ok(peak >= 2, "subagents must overlap");
        assert.ok(peak <= 4, `at most four subagents may overlap, saw ${peak}`);
        const main = s.requests().filter((r) => r.provider === "mk_gpt" && r.kind === "main");
        assert.equal(main.at(-1).toolResults.length, 5, "the coordinator must see five results");
        assert.ok(
          await until(
            () => (readJsonFile(runtimePath("slots.json"), {}).active ?? []).length === 0,
          ),
          `slots.json still has active entries: ${readFileSync(runtimePath("slots.json"), "utf8")}`,
        );
        assert.deepEqual(readJsonFile(runtimePath("slots.json"), {}).queue ?? [], []);
      },
    );
  }

  for (const [tool, model] of [
    ["edit", "m1"],
    ["apply_patch", "gpt-m1"],
  ]) {
    it(
      `2) two subagents change the same file with ${tool}: one gets a lease error`,
      { timeout: 4 * MINUTE },
      async (t) => {
        setAliasModel(root, model);
        const file = join(root, "shared.txt");
        writeFileSync(file, "alpha\n");
        const target = `${toWslPath(root)}/shared.txt`;
        const change = (word) =>
          tool === "edit"
            ? { filePath: target, oldString: "alpha", newString: word }
            : {
                patchText: `*** Begin Patch\n*** Update File: shared.txt\n@@\n-alpha\n+${word}\n*** End Patch`,
              };
        const { s, run } = await runScenario({
          env: { AI_MAX_AGENTS: 5, AI_FILE_LEASES: 1, AI_AGENT_QUEUE_SECONDS: 3 },
          orchestrator: delegateTo(["CHANGE beta", "CHANGE gamma"]),
          workers: async ({ info }) => {
            if (!info.hasToolResult) {
              const word = info.userText.includes("beta") ? "beta" : "gamma";
              return { tools: [{ id: "call_change", name: tool, args: change(word) }] };
            }
            const conflict = LEASE_PATTERN.test(info.toolResults.join("\n"));
            return conflict ? { text: "conflict reported" } : { delayMs: 6000, text: "changed" };
          },
        });
        const workerMain = s
          .requests()
          .filter((r) => r.provider === "mk_claude" && r.kind === "main");
        const results = workerMain
          .filter((r) => r.hasToolResult)
          .map((r) => r.toolResults.join("\n"));
        t.diagnostic(
          `exit=${run.status} ${run.ms}ms; tools=${workerMain[0]?.tools.join(",")}; results=${JSON.stringify(results)}`,
        );
        assert.equal(run.status, 0, run.stderr.slice(0, 500));
        assert.ok(workerMain[0].tools.includes(tool), `${tool} is not offered to the model`);
        assert.equal(results.length, 2);
        assert.equal(
          results.filter((text) => LEASE_PATTERN.test(text)).length,
          1,
          `exactly one call must hit the lease: ${JSON.stringify(results)}`,
        );
        assert.ok(["beta\n", "gamma\n"].includes(readFileSync(file, "utf8")));
        assert.ok(
          await until(
            () => (readJsonFile(runtimePath("leases.json"), null)?.leases ?? [1]).length === 0,
          ),
          `leases.json is not empty: ${readFileSync(runtimePath("leases.json"), "utf8")}`,
        );
      },
    );
  }

  describe("3) usage statistics", () => {
    const delegateOnce = delegateTo(["WORKER 1"]);
    const workers = async () => ({ text: "worker finished" });

    it("records one message per completed assistant message by default and no cost", async (t) => {
      const { s, run } = await runScenario({
        env: {},
        orchestrator: delegateOnce,
        workers,
      });
      assert.equal(run.status, 0, run.stderr.slice(0, 500));
      const main = s.requests().filter((r) => r.kind === "main");
      assert.equal(main.length, 3, "the coordinator makes two requests and the subagent one");
      await until(() => readStats().filter((r) => r.kind === "message").length >= main.length);
      const records = readStats();
      const messages = records.filter((r) => r.kind === "message");
      t.diagnostic(`exit=${run.status}; records=${records.length}; ${JSON.stringify(messages[0])}`);
      assert.equal(messages.length, main.length, JSON.stringify(records));
      assert.equal(messages.filter((r) => r.provider === "mk_gpt").length, 2);
      assert.equal(messages.filter((r) => r.provider === "mk_claude").length, 1);
      assert.equal(new Set(messages.map((r) => r.id)).size, messages.length, "ids must be unique");
      for (const record of messages) {
        assert.match(record.id, /^m:msg_[A-Za-z0-9]+$/);
        assert.equal("task" in record, false, "an interactive run has no supervisor task");
        assert.equal(record.model, "m1");
        assert.ok(record.agent, "agent is missing");
        assert.ok(record.session, "session is missing");
        assert.ok(record.project, "project is missing");
        assert.ok(Number.isFinite(record.durationMs), "durationMs is missing");
        assert.deepEqual(record.tokens, {
          input: 80,
          output: 23,
          reasoning: 7,
          cacheRead: 40,
          cacheWrite: 0,
        });
      }
      const child = messages.find((r) => r.provider === "mk_claude");
      const parent = messages.find((r) => r.provider === "mk_gpt");
      assert.equal(child.parentSession, parent.session);
      assert.equal(child.agent, "developer");
      assert.equal(parent.agent, "orchestrator");
      assert.doesNotMatch(readFileSync(statsPath(), "utf8"), /cost/i);
    });

    it("records a retry after a 429 and an error after a 401", async (t) => {
      const retried = await runScenario({
        env: {},
        orchestrator: ({ count }) => (count === 1 ? { fail: 429 } : { text: "recovered" }),
        workers,
      });
      assert.equal(retried.run.status, 0, retried.run.stderr.slice(0, 500));
      await until(() => readStats().some((r) => r.kind === "retry"));
      const afterRetry = readStats();
      t.diagnostic(`429: ${JSON.stringify(afterRetry)}`);
      const retry = afterRetry.find((r) => r.kind === "retry");
      assert.ok(retry, "no retry record");
      assert.ok(retry.attempt >= 1);
      assert.equal(retry.provider, "mk_gpt");
      assert.match(retry.id, /^r:ses_[A-Za-z0-9]+:msg_[A-Za-z0-9]+:\d+$/);
      assert.equal(afterRetry.filter((r) => r.kind === "message").length, 1);

      const rejected = await runScenario({
        env: {},
        orchestrator: () => ({ fail: 401 }),
        workers,
      });
      assert.notEqual(rejected.run.status, 0);
      await until(() => readStats().some((r) => r.kind === "error"));
      const afterError = readStats();
      t.diagnostic(`401: ${JSON.stringify(afterError)}`);
      const error = afterError.find((r) => r.kind === "error");
      assert.ok(error, "no error record");
      assert.equal(error.status, 401);
      assert.equal(error.class, "auth");
      assert.equal(error.provider, "mk_gpt");
      for (const text of [JSON.stringify(afterRetry), JSON.stringify(afterError)]) {
        assert.doesNotMatch(text, /cost/i);
      }
    });

    it("writes nothing when AI_STATS=0", async () => {
      const { run } = await runScenario({
        env: { AI_STATS: 0 },
        orchestrator: delegateOnce,
        workers,
      });
      assert.equal(run.status, 0, run.stderr.slice(0, 500));
      await sleep(1500);
      assert.equal(existsSync(statsPath()), false, "stats.jsonl must not be created");
    });
  });
});

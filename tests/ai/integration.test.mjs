import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { applyConfiguration } from "../../scripts/ai/lib/apply.mjs";
import { readSession, readState } from "../../scripts/ai/lib/state.mjs";
import { resumeSession, runSupervised } from "../../scripts/ai/lib/supervisor.mjs";
import {
  buildTempRepo,
  detectHost,
  makeScenario,
  parseJsonOutput,
  removeDir,
  runOpenCode,
  saveDepsCache,
} from "./integration/harness.mjs";
import { startMockProvider } from "./integration/mock-provider.mjs";

const enabled = process.env.AI_INTEGRATION === "1";
const skip = enabled ? false : "set AI_INTEGRATION=1 to run the real OpenCode integration tests";
const MINUTE = 60_000;

const providersOf = (requests) => [...new Set(requests.map((r) => r.provider))];
const sequence = (s) =>
  s
    .requests()
    .map((r) => `${r.provider}/${r.kind}@${Math.round(r.t / 100) / 10}s`)
    .join(" ");
const mainProviders = (s) => providersOf(s.mainRequests());
const eventNames = (s) => s.events().map((e) => e.event);

describe("supervisor against a real OpenCode server and a local mock provider", { skip }, () => {
  let mock;
  let root;
  let scratch;

  before(
    async () => {
      scratch = mkdtempSync(join(tmpdir(), "ai-agent-int-mock-"));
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

  after(async () => {
    await mock?.close();
    await removeDir(root);
    await removeDir(scratch);
  });

  it(
    "a) both providers healthy: the orchestrator runs on GPT only",
    { timeout: 5 * MINUTE },
    async (t) => {
      const s = makeScenario({ root, mock });
      const started = Date.now();
      const out = await runSupervised(s.ctx, { prompt: "say hello", io: s.io });
      t.diagnostic(`a) ${out.status} in ${Date.now() - started} ms; ${sequence(s)}`);
      assert.equal(out.status, "done", s.lines.join("\n"));
      assert.ok(s.lines.join("\n").includes("OK from m1"), "the answer was not printed");
      assert.deepEqual(providersOf(s.requests()), ["mk_gpt"]);
      const main = s.mainRequests();
      assert.ok(main.length >= 1);
      assert.equal(main[0].reasoningEffort, "medium");
      const state = readState(s.ctx);
      assert.equal(state.effectiveProfile, "hybrid");
      assert.equal(readSession(s.ctx).status, "done");
    },
  );

  it(
    "b) GPT answers 401: the supervisor opens GPT and continues the same session on Claude",
    { timeout: 5 * MINUTE },
    async (t) => {
      const s = makeScenario({ root, mock, modes: { mk_gpt: "401" } });
      const started = Date.now();
      const out = await runSupervised(s.ctx, { prompt: "say hello", io: s.io });
      t.diagnostic(`b) ${out.status} in ${Date.now() - started} ms; ${sequence(s)}`);
      assert.equal(out.status, "done", s.lines.join("\n"));
      assert.equal(out.switches.length, 1);
      const state = readState(s.ctx);
      assert.equal(state.configuredProfile, "hybrid");
      assert.equal(state.effectiveProfile, "claude-only");
      assert.equal(state.providers.gpt.state, "open");
      assert.equal(state.providers.gpt.lastClass, "auth");
      const main = s.mainRequests();
      const gpt = main.filter((r) => r.provider === "mk_gpt");
      const claude = main.filter((r) => r.provider === "mk_claude");
      assert.equal(gpt.length, 1);
      assert.ok(claude.length >= 1);
      assert.ok(
        claude[0].messages > gpt[0].messages,
        `history was not carried over (${claude[0].messages} <= ${gpt[0].messages})`,
      );
      assert.ok(eventNames(s).includes("model-switch"));
    },
  );

  it(
    "c) GPT answers 429 forever: the supervisor sees the retry status, aborts and switches",
    { timeout: 5 * MINUTE },
    async (t) => {
      const s = makeScenario({ root, mock, modes: { mk_gpt: "429" } });
      const started = Date.now();
      const out = await runSupervised(s.ctx, { prompt: "say hello", io: s.io });
      const total = Date.now() - started;
      t.diagnostic(`c) ${out.status} in ${total} ms; ${sequence(s)}`);
      assert.equal(out.status, "done", s.lines.join("\n"));
      const state = readState(s.ctx);
      assert.equal(state.providers.gpt.state, "open");
      assert.equal(state.providers.gpt.lastClass, "rate_limit");
      assert.equal(state.effectiveProfile, "claude-only");
      assert.ok(mainProviders(s).includes("mk_claude"));
      assert.ok(total < 2 * MINUTE, `switching took ${total} ms`);
    },
  );

  it(
    "d) GPT never answers: the stall watchdog switches to Claude",
    { timeout: 6 * MINUTE },
    async (t) => {
      const s = makeScenario({
        root,
        mock,
        modes: { mk_gpt: "hang" },
        local: { openCode: { stallSeconds: 25 } },
      });
      const started = Date.now();
      const out = await runSupervised(s.ctx, { prompt: "say hello", io: s.io });
      t.diagnostic(`d) ${out.status} in ${Date.now() - started} ms; ${sequence(s)}`);
      assert.equal(out.status, "done", s.lines.join("\n"));
      const state = readState(s.ctx);
      assert.equal(state.providers.gpt.state, "open");
      assert.equal(state.providers.gpt.lastClass, "timeout");
      assert.ok(mainProviders(s).includes("mk_claude"));
    },
  );

  it(
    "e) both providers fail: pause without a loop, then resume after the cooldown on GPT",
    { timeout: 8 * MINUTE },
    async (t) => {
      const s = makeScenario({ root, mock, modes: { mk_gpt: "401", mk_claude: "401" } });
      const started = Date.now();
      const first = await runSupervised(s.ctx, { prompt: "say hello", io: s.io });
      t.diagnostic(`e) first run ${first.status} in ${Date.now() - started} ms`);
      assert.equal(first.status, "paused", s.lines.join("\n"));
      const session = readSession(s.ctx);
      assert.equal(session.status, "paused");
      assert.ok(session.sessionId, "the session id is missing in session.json");
      assert.equal(readState(s.ctx).effectiveProfile, "paused");
      const sentBefore = s.mainRequests().length;
      assert.deepEqual(providersOf(s.mainRequests()).sort(), ["mk_claude", "mk_gpt"]);

      s.setModes({});
      s.nowRef.value += 2 * 3600 * 1000;
      const resumedAt = Date.now();
      const second = await resumeSession(s.ctx, { io: s.io });
      t.diagnostic(`e) resume ${second.status} in ${Date.now() - resumedAt} ms`);
      assert.equal(second.status, "done", s.lines.join("\n"));
      assert.equal(second.sessionId, first.sessionId);
      const resumed = s.mainRequests().slice(sentBefore);
      assert.equal(resumed[0].provider, "mk_gpt");
      assert.ok(resumed[0].messages > 2, "the resumed session lost its history");
      const state = readState(s.ctx);
      assert.equal(state.providers.gpt.state, "closed");
      assert.equal(state.effectiveProfile, "hybrid");
      assert.ok(eventNames(s).includes("provider-recovered"));
    },
  );

  it(
    "f) a subagent fails on Claude: the failure is recorded against Claude and all roles move to GPT",
    { timeout: 6 * MINUTE },
    async (t) => {
      const s = makeScenario({ root, mock, modes: { mk_gpt: "ok-delegate", mk_claude: "429" } });
      const started = Date.now();
      const out = await runSupervised(s.ctx, { prompt: "delegate the work", io: s.io });
      t.diagnostic(`f) ${out.status} in ${Date.now() - started} ms; ${sequence(s)}`);
      assert.equal(out.status, "done", s.lines.join("\n"));
      const state = readState(s.ctx);
      assert.equal(state.providers.claude.state, "open");
      assert.equal(state.providers.gpt?.state ?? "closed", "closed");
      assert.equal(state.effectiveProfile, "gpt-only");
      const failure = s
        .events()
        .find((e) => e.event === "provider-failure" && e.provider === "mk_claude");
      assert.ok(failure, "no provider-failure event for the subagent's provider");
    },
  );

  it(
    "g) a tool call that needs permission is rejected once in headless mode and the run fails without a provider switch",
    { timeout: 5 * MINUTE },
    async (t) => {
      const s = makeScenario({
        root,
        mock,
        modes: { mk_gpt: "ok-webfetch" },
        local: { openCode: { stallSeconds: 15 } },
      });
      const started = Date.now();
      const out = await runSupervised(s.ctx, { prompt: "fetch a page", io: s.io });
      t.diagnostic(`g) ${out.status} in ${Date.now() - started} ms; ${sequence(s)}`);
      assert.ok(
        eventNames(s).includes("permission-rejected"),
        "the permission request was ignored",
      );
      assert.equal(out.status, "failed", s.lines.join("\n"));
      assert.equal(out.switches.length, 0, "a rejected permission must not switch the provider");
      assert.equal(
        eventNames(s).filter((name) => name === "permission-rejected").length,
        1,
        "the permission request was rejected more than once",
      );
      assert.equal(readState(s.ctx).providers.gpt?.state ?? "closed", "closed");
      assert.deepEqual(mainProviders(s), ["mk_gpt"]);
    },
  );

  it(
    "i) the OpenCode plugin records the failure of an unsupervised session",
    { timeout: 5 * MINUTE },
    async () => {
      const s = makeScenario({ root, mock, modes: { mk_gpt: "401" } });
      await applyConfiguration(s.ctx, {});
      const run = await runOpenCode(root, [
        "run",
        "--agent",
        "orchestrator",
        "--format",
        "json",
        "hello",
      ]);
      assert.notEqual(run.status, 0, run.stdout.slice(0, 300));
      const state = readState(s.ctx);
      assert.equal(state.providers.gpt?.state, "open", run.stderr.slice(0, 300));
      assert.ok(s.events().some((e) => e.event === "provider-failure" && e.provider === "mk_gpt"));
    },
  );

  it("h) the generated overlay is valid for OpenCode", { timeout: 5 * MINUTE }, async () => {
    const s = makeScenario({ root, mock });
    const applied = await applyConfiguration(s.ctx, {});
    assert.equal(applied.ok, true);
    const config = parseJsonOutput((await runOpenCode(root, ["debug", "config"])).stdout);
    assert.deepEqual([...config.enabled_providers].sort(), ["mk_claude", "mk_gpt"]);
    assert.ok(!("default_agent" in config), "the overlay must not change the default agent");
    const agent = parseJsonOutput(
      (await runOpenCode(root, ["debug", "agent", "orchestrator"])).stdout,
    );
    assert.equal(agent.model.providerID, "mk_gpt");
    assert.equal(agent.model.modelID, "m1");
    assert.equal(agent.variant, "medium");
    const developer = parseJsonOutput(
      (await runOpenCode(root, ["debug", "agent", "developer"])).stdout,
    );
    assert.equal(developer.model.providerID, "mk_claude");
    assert.equal(developer.variant, "medium");
  });

  for (const [profile, provider, other] of [
    ["gpt-only", "mk_gpt", "mk_claude"],
    ["claude-only", "mk_claude", "mk_gpt"],
  ]) {
    it(
      `j) ${profile}: the overlay replaces the provider list and hides the other provider`,
      { timeout: 5 * MINUTE },
      async () => {
        const s = makeScenario({ root, mock, local: { profile } });
        const applied = await applyConfiguration(s.ctx, {});
        assert.equal(applied.ok, true);
        const config = parseJsonOutput((await runOpenCode(root, ["debug", "config"])).stdout);
        assert.deepEqual(config.enabled_providers, [provider]);
        const listed = (await runOpenCode(root, ["models"])).stdout
          .split(/\r?\n/)
          .map((line) => line.trim().split("/")[0])
          .filter(Boolean);
        assert.ok(listed.includes(provider), `${provider} must be listed`);
        assert.ok(!listed.includes(other), `${other} must be hidden`);
        for (const role of ["orchestrator", "developer", "reviewer"]) {
          const agent = parseJsonOutput((await runOpenCode(root, ["debug", "agent", role])).stdout);
          assert.equal(agent.model.providerID, provider, role);
        }
      },
    );
  }
});

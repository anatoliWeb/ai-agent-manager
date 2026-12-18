import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  advisorStatus,
  allowedAdvisorModels,
  createDeterministicProposal,
  listProposals,
  runAdvisor,
} from "../../scripts/ai/lib/advisor/index.mjs";
import { callModel } from "../../scripts/ai/lib/advisor/model.mjs";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { setLocal } from "../../scripts/ai/lib/context.mjs";
import { setOverride } from "../../scripts/ai/lib/config-store.mjs";
import { readStats } from "../../scripts/ai/lib/stats.mjs";
import { answerWith, makeAdvisorRepo, makeDeps, readLocal } from "./advisor-helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

function setup(options) {
  const advisor = makeAdvisorRepo(options);
  repos.push(advisor);
  return advisor;
}

const proposalFiles = (root) => {
  const dir = join(root, ".opencode", "runtime", "advisor", "proposals");
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".json")) : [];
};

describe("gating", () => {
  test("every action refuses while the advisor is off and says how to enable it", async () => {
    const s = setup({ enable: false });
    const { deps, calls } = makeDeps(s);
    const ctx = s.ctx();
    for (const result of [
      await runAdvisor(ctx, { action: "analyze", model: s.advisorModel }, deps),
      await runAdvisor(ctx, { action: "recommend", model: s.advisorModel }, deps),
      await createDeterministicProposal(ctx, {}, deps),
      await allowedAdvisorModels(ctx, deps),
    ]) {
      assert.equal(result.ok, false);
      assert.equal(result.code, "disabled");
      assert.equal(result.key, "advisor.enabled");
      assert.match(result.error, /ai-agent config set advisor\.enabled true/);
    }
    assert.equal(calls.runModel.length, 0);
    assert.equal(calls.listModels, 0);
  });

  test("the analytics switch gates the advisor too", async () => {
    const s = setup();
    setOverride(s.ctx(), "analytics.enabled", false);
    const { deps } = makeDeps(s);
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.code, "disabled");
    assert.equal(result.key, "analytics.enabled");
  });

  test("an environment value locks the advisor off", async () => {
    const s = setup({ env: { AI_ADVISOR_ENABLED: "0" } });
    const { deps } = makeDeps(s);
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.code, "locked");
    assert.match(result.lock, /AI_ADVISOR_ENABLED/);
    const status = await advisorStatus(s.ctx());
    assert.equal(status.available, false);
    assert.match(status.locks.advisor, /AI_ADVISOR_ENABLED/);
  });

  test("status works while the advisor is off", async () => {
    const s = setup({ enable: false });
    const status = await advisorStatus(s.ctx());
    assert.deepEqual(
      { ok: status.ok, enabled: status.enabled, available: status.available, model: status.model },
      { ok: true, enabled: false, available: false, model: null },
    );
  });

  test("the command exits with 2 and a localized hint in both languages", async () => {
    const s = setup({ enable: false });
    const lines = [];
    const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
    const { deps } = makeDeps(s);
    const run = (lang) =>
      runCli(["--root", s.root, "advisor", "analyze"], { io, env: { AI_LANG: lang }, deps });
    assert.equal(await run("en"), 2);
    assert.ok(
      lines.some((line) =>
        /Turn it on with `ai-agent config set advisor\.enabled true`/.test(line),
      ),
    );
    lines.length = 0;
    assert.equal(await run("uk"), 2);
    assert.ok(
      lines.some((line) =>
        /Увімкніть його командою `ai-agent config set advisor\.enabled true`/.test(line),
      ),
    );
  });

  test("the command names the environment lock", async () => {
    const s = setup({ env: { AI_ADVISOR_ENABLED: "0" } });
    const lines = [];
    const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
    const code = await runCli(["--root", s.root, "advisor", "analyze"], {
      io,
      env: { AI_LANG: "en", AI_ADVISOR_ENABLED: "0" },
      deps: makeDeps(s).deps,
    });
    assert.equal(code, 2);
    assert.ok(lines.some((line) => /locked off by env AI_ADVISOR_ENABLED=0/.test(line)));
  });

  test("nothing in the advisor starts by itself", () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts", "ai", "lib");
    const sources = [
      ...readdirSync(join(dir, "advisor")).map((name) => join(dir, "advisor", name)),
      join(dir, "cli", "advisor.mjs"),
    ].filter((file) => file.endsWith(".mjs"));
    for (const file of sources) {
      const text = readFileSync(file, "utf8");
      assert.doesNotMatch(text, /setInterval|\.unref\(|process\.on\(/, file);
      if (!/(model|environment|process)\.mjs$/.test(file))
        assert.doesNotMatch(text, /child_process/, file);
    }
  });
});

describe("model choice", () => {
  async function recommend(s, options, depsOverride = {}) {
    const { deps, calls } = makeDeps(s, depsOverride);
    const result = await runAdvisor(s.ctx(), { action: "analyze", ...options }, deps);
    return { result, calls };
  }

  test("a listed and allowed model runs, with nothing but model, prompt and signal passed", async () => {
    const s = setup();
    const { result, calls } = await recommend(s, { model: s.advisorModel });
    assert.equal(result.ok, true);
    assert.equal(calls.runModel.length, 1);
    assert.deepEqual(Object.keys(calls.runModel[0]).sort(), ["model", "prompt", "signal"]);
    assert.equal(calls.runModel[0].model, s.advisorModel);
  });

  test("the model comes from the advisor.model setting when no flag is given", async () => {
    const s = setup();
    setOverride(s.ctx(), "advisor.model", s.advisorModel);
    const { calls } = await recommend(s, {});
    assert.equal(calls.runModel[0].model, s.advisorModel);
  });

  test("no model at all is refused before any call", async () => {
    const s = setup();
    const { result, calls } = await recommend(s, {});
    assert.equal(result.code, "model-required");
    assert.equal(calls.runModel.length, 0);
  });

  test("a model that OpenCode does not list is unavailable", async () => {
    const s = setup();
    const provider = s.advisorModel.split("/")[0];
    const { result, calls } = await recommend(s, { model: `${provider}/not-listed` });
    assert.equal(result.code, "model-unavailable");
    assert.equal(result.reason, "not-listed");
    assert.equal(calls.runModel.length, 0);
  });

  test("an unreadable model list makes every model unavailable", async () => {
    const s = setup();
    const { result } = await recommend(
      s,
      { model: s.advisorModel },
      {
        listAdvisorModels: async () => ({ known: null, reason: "opencode models failed" }),
      },
    );
    assert.equal(result.code, "model-unavailable");
    assert.match(result.reason, /opencode models/);
  });

  test("a listed model of a provider outside the registry is not allowed", async () => {
    const s = setup();
    const { result, calls } = await recommend(s, { model: "other-vendor/some-model" });
    assert.equal(result.code, "model-not-allowed");
    assert.equal(result.reason, "provider-unknown");
    assert.equal(calls.runModel.length, 0);
  });

  test("a provider that the active profile does not allow is refused", async () => {
    const s = setup();
    setLocal(s.ctx(), { profile: "gpt-only" });
    const claude = [...s.known].find((id) =>
      id.startsWith(`${s.registry.providers.providers.claude.opencode}/`),
    );
    const { result } = await recommend(s, { model: claude });
    assert.equal(result.code, "model-not-allowed");
    assert.equal(result.reason, "not-in-profile");
    assert.equal(result.profile, "gpt-only");
  });

  test("a disabled provider is refused", async () => {
    const s = setup();
    setLocal(s.ctx(), { disabledProviders: ["gpt"] });
    const { result } = await recommend(s, { model: s.advisorModel });
    assert.equal(result.code, "model-not-allowed");
    assert.equal(result.reason, "disabled");
  });

  test("a blocked provider is refused even when OpenCode lists it", async () => {
    const s = setup();
    s.known.add("ollama/qwen");
    const { result } = await recommend(s, { model: "ollama/qwen" });
    assert.equal(result.code, "model-not-allowed");
  });

  test("a malformed id is refused", async () => {
    const s = setup();
    const { result } = await recommend(s, { model: "no-slash" });
    assert.equal(result.code, "model-invalid");
  });

  test("the list of allowed models keeps only allowed providers", async () => {
    const s = setup();
    const { deps } = makeDeps(s);
    const result = await allowedAdvisorModels(s.ctx(), deps);
    assert.equal(result.ok, true);
    assert.ok(result.models.some((item) => item.id === s.advisorModel));
    assert.ok(!result.models.some((item) => item.id.startsWith("other-vendor/")));
  });
});

describe("model answers", () => {
  async function ask(s, answer, action = "recommend", extra = {}) {
    const { deps } = makeDeps(s, { runModel: answer });
    return runAdvisor(s.ctx(), { action, model: s.advisorModel, ...extra }, deps);
  }
  const textAnswer = (text) => async (request) => ({
    text,
    tokens: { input: 10, output: 5 },
    durationMs: 10,
    provider: request.model.split("/")[0],
    modelId: "x",
  });
  const valid = {
    type: "assign-role",
    role: "developer",
    to: "gpt-standard",
    reason: "cheaper and as accurate",
    expected: "about 20% fewer tokens",
  };

  test("a valid answer becomes a pending proposal and writes no setting", async () => {
    const s = setup();
    const result = await ask(s, answerWith([valid]));
    assert.equal(result.ok, true);
    assert.equal(result.proposal.status, "pending");
    assert.equal(result.proposal.source, "ai");
    assert.equal(result.proposal.model, s.advisorModel);
    assert.deepEqual(
      result.proposal.changes.map(({ role, from, to }) => ({ role, from, to })),
      [{ role: "developer", from: "claude-standard", to: "gpt-standard" }],
    );
    assert.deepEqual(result.proposal.changes[0].expected, {
      source: "model",
      text: "about 20% fewer tokens",
    });
    assert.deepEqual(result.rejected, []);
    assert.equal(proposalFiles(s.root).length, 1);
    assert.equal(readLocal(s.root).roleOverrides, undefined);
  });

  test("text that is not JSON is rejected and creates nothing", async () => {
    const s = setup();
    const result = await ask(s, textAnswer("I think you should use another model."));
    assert.equal(result.code, "invalid-answer");
    assert.equal(result.reason, "not-json");
    assert.equal(proposalFiles(s.root).length, 0);
  });

  test("text around the JSON object is rejected", async () => {
    const s = setup();
    const body = JSON.stringify({ summary: "x", changes: [valid] });
    for (const text of [`Here is the answer: ${body}`, `${body}\nHope this helps.`]) {
      const result = await ask(s, textAnswer(text));
      assert.equal(result.code, "invalid-answer");
      assert.equal(result.reason, "extra-text");
    }
    assert.equal(proposalFiles(s.root).length, 0);
  });

  test("a JSON array, a number and an empty answer are rejected", async () => {
    const s = setup();
    assert.equal((await ask(s, textAnswer("[1,2]"))).reason, "not-object");
    assert.equal((await ask(s, textAnswer("42"))).reason, "not-object");
    assert.equal((await ask(s, textAnswer("  "))).reason, "empty");
  });

  test("one code fence around the object is accepted", async () => {
    const s = setup();
    const body = JSON.stringify({ summary: "fenced", changes: [valid] });
    const result = await ask(s, textAnswer(`\`\`\`json\n${body}\n\`\`\``));
    assert.equal(result.ok, true);
    assert.equal(result.proposal.changes.length, 1);
  });

  test("unsupported change types are dropped and listed", async () => {
    const s = setup();
    const result = await ask(
      s,
      answerWith([{ type: "set-effort", role: "developer", to: "high" }, valid, "not an object"]),
    );
    assert.equal(result.ok, true);
    assert.equal(result.proposal.changes.length, 1);
    assert.deepEqual(
      result.rejected.map(({ index, code }) => ({ index, code })),
      [
        { index: 0, code: "unsupported-type" },
        { index: 2, code: "not-object" },
      ],
    );
  });

  test("an alias that the profile does not allow is rejected", async () => {
    const s = setup();
    setLocal(s.ctx(), { profile: "gpt-only" });
    const result = await ask(s, answerWith([{ ...valid, role: "architect", to: "claude-strong" }]));
    assert.equal(result.ok, true);
    assert.equal(result.proposal, null);
    assert.equal(result.rejected[0].code, "not-allowed");
    assert.equal(proposalFiles(s.root).length, 0);
  });

  test("a model that OpenCode does not list is rejected", async () => {
    const s = setup();
    const missing = `${s.registry.providers.providers.gpt.opencode}/${s.registry.models.aliases["gpt-standard"].model}`;
    s.known.delete(missing);
    const result = await ask(s, answerWith([valid]));
    assert.equal(result.proposal, null);
    assert.equal(result.rejected[0].code, "model-unlisted");
  });

  test("unknown roles and aliases, repeated roles and no-op changes are rejected", async () => {
    const s = setup();
    const result = await ask(
      s,
      answerWith([
        { ...valid, role: "wizard" },
        { ...valid, to: "no-such-alias" },
        valid,
        { ...valid, to: "gpt-economy" },
        { ...valid, role: "qa", to: "gpt-standard" },
      ]),
    );
    assert.deepEqual(
      result.rejected.map((item) => item.code),
      ["unknown-role", "unknown-alias", "duplicate-role", "no-change"],
    );
    assert.deepEqual(
      result.proposal.changes.map((change) => change.role),
      ["developer"],
    );
  });

  test("names that exist on every object are not model aliases", async () => {
    const s = setup();
    for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
      const result = await ask(s, answerWith([{ ...valid, to: name }]));
      assert.equal(result.ok, true, name);
      assert.equal(result.proposal, null, name);
      assert.equal(result.rejected[0].code, "unknown-alias", name);
      assert.equal(result.rejected[0].to, name);
    }
    const role = await ask(s, answerWith([{ ...valid, role: "constructor" }]));
    assert.equal(role.rejected[0].code, "unknown-role");
    const roleProto = await ask(s, answerWith([{ ...valid, role: "__proto__" }]));
    assert.equal(roleProto.rejected[0].code, "unknown-role");
    assert.equal(proposalFiles(s.root).length, 0);
  });

  test("a recommendation that names such an alias is dropped from the proposal", async () => {
    const s = setup();
    const { deps } = makeDeps(s, {
      recommend: async () => ({
        status: "ok",
        recommendations: [
          {
            id: "rec-1",
            agent: "developer",
            current: { alias: "claude-standard" },
            proposed: { alias: "constructor" },
            reason: "x",
            confidence: "low",
          },
        ],
        skipped: [],
      }),
    });
    const result = await createDeterministicProposal(s.ctx(), {}, deps);
    assert.equal(result.proposal, null);
    assert.equal(result.rejected[0].code, "unknown-alias");
  });

  test("a proposal never carries values the model invented beyond the schema", async () => {
    const s = setup();
    const result = await ask(
      s,
      answerWith([{ ...valid, from: "something", command: "rm -rf /", path: "C:/x" }]),
    );
    assert.deepEqual(Object.keys(result.proposal.changes[0]).sort(), [
      "expected",
      "from",
      "reason",
      "role",
      "to",
      "type",
    ]);
    assert.equal(result.proposal.changes[0].from, "claude-standard");
  });

  test("an analysis is plain bounded text without links or HTML", async () => {
    const s = setup();
    const long = "word ".repeat(2000);
    const result = await ask(
      s,
      textAnswer(
        JSON.stringify({
          summary: "# Heading with [a link](https://example.invalid/x) and <b>bold</b>",
          findings: ["**First** see https://example.invalid/page", long, 42],
          changes: [valid],
        }),
      ),
      "analyze",
    );
    assert.equal(result.ok, true);
    assert.ok(result.text.length <= 4000);
    assert.doesNotMatch(result.text, /https?:|<b>|\]\(|\*\*|^#/m);
    assert.match(result.text, /Heading with a link and bold/);
    assert.equal(result.proposal, undefined);
    assert.equal(proposalFiles(s.root).length, 0);
  });

  test("a failing or slow model reports a code and records no usage", async () => {
    const s = setup();
    const refuse = (code, message) => async () => {
      throw Object.assign(new Error(message), { code });
    };
    const failed = await ask(s, refuse("model-error", "boom"));
    assert.equal(failed.code, "model-failed");
    const slow = await ask(s, refuse("timeout", "no answer within 120 s"));
    assert.equal(slow.code, "timeout");
    const aborted = await ask(s, refuse("aborted", "cancelled"));
    assert.equal(aborted.code, "aborted");
    assert.equal(readStats(s.ctx()).length, 0);
  });

  test("an error message from the model keeps neither addresses nor paths", async () => {
    const s = setup();
    const result = await ask(s, async () => {
      throw Object.assign(
        new Error(
          "The key expired. See https://console.example.invalid/keys?x=1 and C:\\Users\\someone\\auth.json or /home/someone/auth.json",
        ),
        {
          code: "model-error",
        },
      );
    });
    assert.equal(result.code, "model-failed");
    assert.equal(result.error, "The key expired. See [url] and [path] or [path]");
  });

  test("an empty list of statistics stops before the model call", async () => {
    const s = setup();
    const { deps, calls } = makeDeps(s, {
      analytics: async (_ctx, opts) => ({ meta: { by: opts.by }, rows: [] }),
    });
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.code, "no-data");
    assert.equal(calls.runModel.length, 0);
  });
});

describe("usage records", () => {
  test("a model call writes one advisor record without text or cost", async () => {
    const s = setup();
    const { deps } = makeDeps(s);
    const result = await runAdvisor(s.ctx(), { action: "recommend", model: s.advisorModel }, deps);
    assert.deepEqual(result.usage, { recorded: true });
    const records = readStats(s.ctx());
    assert.equal(records.length, 1);
    const [record] = records;
    assert.equal(record.kind, "advisor");
    assert.equal(record.agent, "ai-advisor");
    assert.equal(record.provider, s.advisorModel.split("/")[0]);
    assert.equal(record.model, "advisor-test-model");
    assert.deepEqual(record.tokens, { input: 900, output: 80 });
    assert.equal(record.durationMs, 1500);
    const raw = JSON.stringify(record);
    assert.doesNotMatch(raw, /summary|changes|prompt|cost/i);
  });

  test("unreported tokens stay unavailable", async () => {
    const s = setup();
    const { deps } = makeDeps(s, {
      runModel: async () => ({
        text: JSON.stringify({ summary: "x", changes: [] }),
        durationMs: 5,
      }),
    });
    const result = await runAdvisor(s.ctx(), { action: "recommend", model: s.advisorModel }, deps);
    assert.equal(result.tokens, null);
    assert.equal(readStats(s.ctx())[0].tokens, undefined);
  });

  test("the usage line says that statistics are off when the record is refused", async () => {
    const s = setup();
    setOverride(s.ctx(), "stats.enabled", false);
    const called = await callModel(s.ctx(), {
      model: s.advisorModel,
      prompt: "p",
      runModel: answerWith([]),
    });
    assert.deepEqual(called.usage, { recorded: false, reason: "disabled" });
    assert.equal(existsSync(s.ctx().paths.stats), false);
  });
});

describe("statistics switch", () => {
  const cli = (s, lang = "en") => {
    const lines = [];
    const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
    const { deps, calls } = makeDeps(s, { runModel: answerWith([]) });
    const run = (args, env = {}) =>
      runCli(["--root", s.root, ...args], { io, env: { AI_LANG: lang, ...env }, deps });
    return { lines, run, calls, deps };
  };

  test("AI actions are refused while statistics are off, before any model call", async () => {
    const s = setup();
    setOverride(s.ctx(), "stats.enabled", false);
    const { deps, calls } = makeDeps(s);
    for (const action of ["analyze", "recommend"]) {
      const result = await runAdvisor(s.ctx(), { action, model: s.advisorModel }, deps);
      assert.equal(result.ok, false);
      assert.equal(result.code, "stats-disabled");
      assert.equal(result.key, "stats.enabled");
    }
    assert.equal(calls.runModel.length, 0);
    assert.equal(calls.listModels, 0);
    assert.equal(existsSync(s.ctx().paths.stats), false);
  });

  test("an environment lock on statistics is reported", async () => {
    const s = setup({ env: { AI_STATS: "0" } });
    const { deps } = makeDeps(s);
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.code, "stats-disabled");
    assert.match(result.lock, /AI_STATS/);
  });

  test("the command exits with 2 and a localized message", async () => {
    const s = setup();
    setOverride(s.ctx(), "stats.enabled", false);
    const en = cli(s, "en");
    assert.equal(await en.run(["advisor", "recommend", "--model", s.advisorModel]), 2);
    assert.ok(
      en.lines.some((line) =>
        /The AI analysis is not run while statistics are off \(stats\.enabled\)/.test(line),
      ),
      en.lines.join("\n"),
    );
    assert.equal(en.calls.runModel.length, 0);
    const uk = cli(s, "uk");
    assert.equal(await uk.run(["advisor", "analyze", "--model", s.advisorModel]), 2);
    assert.ok(
      uk.lines.some((line) => /AI-аналіз не запускається, поки статистика вимкнена/.test(line)),
      uk.lines.join("\n"),
    );
  });

  test("deterministic proposals and existing proposals stay available", async () => {
    const s = setup();
    const c = cli(s);
    assert.equal(await c.run(["advisor", "propose"]), 0);
    setOverride(s.ctx(), "stats.enabled", false);
    c.lines.length = 0;
    assert.equal(await c.run(["advisor", "propose"]), 0);
    assert.equal(await c.run(["advisor", "list"]), 0);
    assert.equal(listProposals(s.ctx()).proposals.length, 2);
  });
});

describe("deterministic proposal", () => {
  test("is created from the recommendations without any model call", async () => {
    const s = setup();
    const { deps, calls } = makeDeps(s);
    const result = await createDeterministicProposal(s.ctx(), {}, deps);
    assert.equal(result.ok, true);
    assert.equal(calls.runModel.length, 0);
    assert.equal(result.proposal.source, "deterministic");
    assert.equal(result.proposal.model, null);
    assert.equal(result.proposal.status, "pending");
    const [change] = result.proposal.changes;
    assert.equal(change.role, "developer");
    assert.equal(change.from, "claude-standard");
    assert.equal(change.to, "gpt-standard");
    assert.equal(change.expected.source, "analytics");
    assert.equal(change.expected.tokensSavedPercent, 21);
    assert.equal(change.expected.confidence, "medium");
    assert.equal(readStats(s.ctx()).length, 0);
  });

  test("insufficient data creates no proposal", async () => {
    const s = setup();
    const { deps } = makeDeps(s, {
      recommend: async () => ({ status: "insufficient_data", recommendations: [], skipped: [] }),
    });
    const result = await createDeterministicProposal(s.ctx(), {}, deps);
    assert.equal(result.ok, true);
    assert.equal(result.proposal, null);
    assert.equal(result.status, "insufficient_data");
  });

  test("a recommendation that is stale or not allowed is dropped", async () => {
    const s = setup();
    const { deps } = makeDeps(s, {
      recommend: async () => ({
        status: "ok",
        recommendations: [
          {
            id: "rec-1",
            agent: "developer",
            current: { alias: "gpt-economy" },
            proposed: { alias: "gpt-standard" },
            reason: "x",
            confidence: "low",
          },
        ],
        skipped: [],
      }),
    });
    const result = await createDeterministicProposal(s.ctx(), {}, deps);
    assert.equal(result.proposal, null);
    assert.equal(result.rejected[0].code, "stale");
  });
});

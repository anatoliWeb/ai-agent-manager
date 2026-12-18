import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { allowedAdvisorModels, runAdvisor } from "../../scripts/ai/lib/advisor/index.mjs";
import { MAX_INLINE_BYTES } from "../../scripts/ai/lib/advisor/environment.mjs";
import { setOverride } from "../../scripts/ai/lib/config-store.mjs";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { readStats } from "../../scripts/ai/lib/stats.mjs";
import {
  NATIVE_LAUNCHER,
  fakeProcess,
  finishLine,
  makeAdvisorRepo,
  makeDeps,
  safeAgent,
  textLine,
} from "./advisor-helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

const LITERAL = "sk-live-0123456789abcdef0123456789abcdef";
const ANSWER = JSON.stringify({ summary: "No change is needed.", changes: [] });
const KINDS = (fake) => fake.calls.map((call) => call.kind);

function setup({ project = true, optIn = true, handler = () => undefined } = {}) {
  const s = makeAdvisorRepo();
  repos.push(s);
  if (project) {
    writeFileSync(
      join(s.root, "opencode.json"),
      JSON.stringify({
        provider: {
          gateway: {
            options: { baseURL: "https://gateway.example.invalid/v1", apiKey: "{env:GATEWAY_KEY}" },
          },
          leaky: { options: { apiKey: LITERAL } },
        },
      }),
    );
  }
  if (optIn) setOverride(s.ctx(), "advisor.projectProviders", true);
  const fake = fakeProcess((call) => {
    const custom = handler(call);
    if (custom !== undefined) return custom;
    if (call.kind === "debug-config") {
      return { stdout: '{"mcp":{"alpha":{"type":"local"},"beta":{}},"provider":{"ollama":{}}}' };
    }
    if (call.kind === "models") {
      const inline = call.config !== null;
      const known = [
        s.advisorModel,
        "other-vendor/some-model",
        ...(inline ? ["gateway/fast"] : []),
      ];
      return { stdout: `${known.join("\n")}\n` };
    }
    if (call.kind === "run") {
      return { stdout: [textLine(ANSWER), finishLine({ input: 70, output: 9 })].join("\n") };
    }
    return undefined;
  });
  const { deps, calls } = makeDeps(s, {
    spawnFn: fake.spawnFn,
    resolveLauncher: () => NATIVE_LAUNCHER,
  });
  delete deps.runModel;
  delete deps.listAdvisorModels;
  return { s, fake, deps, calls };
}

describe("the default path against a fake OpenCode", () => {
  test("reads the configuration, lists models, checks the agent, runs and deletes the session", async () => {
    const { s, fake, deps, calls } = setup();
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(KINDS(fake), [
      "debug-config",
      "models",
      "models",
      "agent",
      "run",
      "session-delete",
    ]);
    assert.equal(calls.listModels, 1, "the project list is read once, for the aliases");
    for (const call of fake.calls) {
      assert.deepEqual(call.cwdEntries, [], `${call.kind} starts in an empty folder`);
      assert.equal(call.env.OPENCODE_DISABLE_PROJECT_CONFIG, "1");
      assert.equal("OPENCODE_CONFIG_DIR" in call.env, false);
    }
    const [discovery, base, listing, agent, run, removal] = fake.calls;
    assert.equal(discovery.config, null);
    assert.equal(base.config, null, "the base list is the user's own");
    for (const config of [listing.config, run.config]) {
      assert.deepEqual(Object.keys(config.provider), ["gateway"]);
      assert.equal(config.provider.gateway.options.apiKey, "{env:GATEWAY_KEY}");
      assert.deepEqual(config.mcp, { alpha: { enabled: false }, beta: { enabled: false } });
      assert.deepEqual(config.permission, { "*": "deny" });
    }
    assert.match(run.config.default_agent, /^ai-advisor-[0-9a-f]{8}$/);
    assert.equal(agent.tail[2], run.config.default_agent);
    assert.equal(agent.env.OPENCODE_CONFIG_CONTENT, run.env.OPENCODE_CONFIG_CONTENT);
    assert.deepEqual(removal.tail, ["session", "delete", "ses_abcdef1234567890"]);
    assert.deepEqual(result.environment, {
      mcpDisabled: ["alpha", "beta"],
      projectProvidersEnabled: true,
      skippedProviders: [
        { name: "leaky", reason: "literal-credential", field: "leaky.options.apiKey" },
      ],
      projectProviders: ["gateway"],
    });
    assert.deepEqual(result.session, { id: "ses_abcdef1234567890", deleted: true });
    assert.equal(JSON.stringify(fake.calls.map((call) => call.env)).includes(LITERAL), false);
    assert.deepEqual(result.tokens, { input: 70, output: 9 });
    assert.deepEqual(readStats(s.ctx())[0].tokens, { input: 70, output: 9 });
  });

  test("without the opt-in the project providers are neither read nor passed", async () => {
    const { s, fake, deps } = setup({ optIn: false });
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(KINDS(fake), ["debug-config", "models", "agent", "run", "session-delete"]);
    for (const call of fake.of("models").concat(fake.of("run"))) {
      assert.equal("provider" in call.config, false);
    }
    assert.equal(result.environment.projectProvidersEnabled, false);
    assert.deepEqual(result.environment.skippedProviders, []);
    assert.equal(fake.of("models")[0].env.GATEWAY_KEY, undefined);
  });

  test("the model must be listed by the advisor's environment, not only by the project", async () => {
    const { s, fake, deps } = setup();
    const gone = `${s.advisorModel.split("/")[0]}/only-in-project`;
    s.known.add(gone);
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: gone }, deps);
    assert.equal(result.code, "model-unavailable");
    assert.equal(result.reason, "not-listed");
    assert.equal(fake.of("run").length, 0);
    assert.equal(fake.of("agent").length, 0);
  });

  test("a model that the advisor's environment lists is chosen although the project list lacks it", async () => {
    const { s, fake, deps } = setup();
    s.known.delete(s.advisorModel);
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(fake.of("run").length, 1);
  });

  test("a missing model is refused before any process starts", async () => {
    const { s, fake, deps } = setup();
    const result = await runAdvisor(s.ctx(), { action: "analyze" }, deps);
    assert.equal(result.code, "model-required");
    assert.equal(fake.calls.length, 0);
  });

  test("the list of allowed models comes from the advisor's environment", async () => {
    const { s, deps } = setup();
    const result = await allowedAdvisorModels(s.ctx(), deps);
    assert.equal(result.ok, true);
    assert.deepEqual(
      result.models.map((item) => item.id),
      [s.advisorModel],
      "gateway and other-vendor are not providers of the registry",
    );
  });

  test("a failed model list is reported without paths", async () => {
    const { s, fake, deps } = setup({
      handler: (call) => (call.kind === "models" ? { stdout: "", status: 1 } : undefined),
    });
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.code, "model-unavailable");
    assert.match(result.reason, /opencode models failed/);
    assert.equal(fake.of("run").length, 0);
  });

  test("a listing reason from a custom lister is scrubbed", async () => {
    const { s, deps } = setup();
    deps.runModel = async () => ({ text: ANSWER });
    deps.listAdvisorModels = async () => ({
      known: null,
      reason: "failed at C:\\Users\\someone\\x and https://example.invalid/a",
    });
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.reason, "failed at [path] and [url]");
    const listed = await allowedAdvisorModels(s.ctx(), deps);
    assert.equal(listed.reason, "failed at [path] and [url]");
  });
});

describe("failing closed", () => {
  const unreadable = (call) =>
    call.kind === "debug-config" ? { stdout: "not json", status: 0 } : undefined;

  test("an unreadable OpenCode configuration stops the run before anything else", async () => {
    const { s, fake, deps } = setup({ handler: unreadable });
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.ok, false);
    assert.equal(result.code, "environment-unavailable");
    assert.match(result.reason, /debug config/);
    assert.deepEqual(KINDS(fake), ["debug-config"]);
    assert.equal(readStats(s.ctx()).length, 0);
  });

  test("the list of models is refused the same way", async () => {
    const { s, deps } = setup({ handler: unreadable });
    const result = await allowedAdvisorModels(s.ctx(), deps);
    assert.equal(result.code, "environment-unavailable");
  });

  test("a crashing discovery does the same and shows no path", async () => {
    const s = makeAdvisorRepo();
    repos.push(s);
    const { deps } = makeDeps(s, {
      spawnFn: () => {
        throw new Error("cannot start C:\\Users\\someone\\bin\\opencode.exe");
      },
    });
    delete deps.runModel;
    delete deps.listAdvisorModels;
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.code, "environment-unavailable");
    assert.equal(result.reason.includes("someone"), false);
  });

  test("an agent that cannot be confirmed stops the run before the request", async () => {
    const { s, fake, deps } = setup({
      handler: (call) =>
        call.kind === "agent"
          ? {
              stdout: JSON.stringify({
                ...safeAgent(call.tail[2]),
                tools: { ...safeAgent("x").tools, bash: true },
              }),
            }
          : undefined,
    });
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.code, "advisor-unsafe");
    assert.equal(result.error, "tool-enabled:bash");
    assert.equal(fake.of("run").length, 0);
    assert.equal(readStats(s.ctx()).length, 0);
  });

  test("an inline configuration that is too large is refused with the numbers", async () => {
    const big = "A long description of this model with spaces. ".repeat(700);
    const { s, fake, deps } = setup({ project: false });
    writeFileSync(
      join(s.root, "opencode.json"),
      JSON.stringify({
        provider: { huge: { name: "Huge", options: {}, models: { m: { name: big } } } },
      }),
    );
    const result = await runAdvisor(s.ctx(), { action: "analyze", model: s.advisorModel }, deps);
    assert.equal(result.code, "config-too-large");
    assert.equal(result.limit, MAX_INLINE_BYTES);
    assert.ok(result.size > MAX_INLINE_BYTES);
    assert.equal(fake.of("run").length, 0);
    assert.equal(
      fake.of("models").length <= 1,
      true,
      "the listing with the large configuration never runs",
    );
  });
});

describe("the command reports what it did and left out", () => {
  async function run(lang, options = {}, args = ["analyze"]) {
    const { s, deps, fake } = setup(options);
    const lines = [];
    const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
    const code = await runCli(["--root", s.root, "advisor", ...args, "--model", s.advisorModel], {
      io,
      env: { AI_LANG: lang },
      deps,
    });
    return { code, lines, fake };
  }

  test("skipped project providers and switched-off MCP servers, in English", async () => {
    const { code, lines } = await run("en");
    assert.equal(code, 0, lines.join("\n"));
    assert.ok(
      lines.includes(
        "Project provider leaky was not passed to the advisor: it holds a literal credential; use {env:NAME} or {file:PATH} instead (leaky.options.apiKey).",
      ),
      lines.join("\n"),
    );
    assert.ok(
      lines.includes("MCP servers switched off for this run: alpha, beta."),
      lines.join("\n"),
    );
    assert.equal(lines.join("\n").includes(LITERAL), false);
  });

  test("and in Ukrainian", async () => {
    const { code, lines } = await run("uk");
    assert.equal(code, 0, lines.join("\n"));
    assert.ok(
      lines.some((line) => /^Провайдер проєкту leaky не передано Advisor: /.test(line)),
      lines.join("\n"),
    );
    assert.ok(
      lines.includes("MCP-сервери, вимкнені для цього запуску: alpha, beta."),
      lines.join("\n"),
    );
  });

  test("a session that could not be deleted is named with the command that removes it", async () => {
    const handler = (call) =>
      call.kind === "session-delete" ? { stdout: "", status: 1 } : undefined;
    const en = await run("en", { handler });
    assert.equal(en.code, 0);
    assert.ok(
      en.lines.includes(
        "The OpenCode session ses_abcdef1234567890 of this run could not be deleted (opencode exited with code 1). Delete it with: opencode session delete ses_abcdef1234567890",
      ),
      en.lines.join("\n"),
    );
    const uk = await run("uk", { handler });
    assert.ok(
      uk.lines.some((line) =>
        /^Сесію OpenCode ses_abcdef1234567890 цього запуску не вдалося видалити/.test(line),
      ),
      uk.lines.join("\n"),
    );
  });

  test("an unreadable configuration exits with 1 and asks to retry", async () => {
    const handler = (call) =>
      call.kind === "debug-config" ? { stdout: "", status: 1 } : undefined;
    const en = await run("en", { handler });
    assert.equal(en.code, 1);
    assert.ok(
      en.lines.some((line) =>
        /^The OpenCode configuration could not be read \(opencode debug config gave no readable answer\), so the advisor was not started\. Retry\.$/.test(
          line,
        ),
      ),
      en.lines.join("\n"),
    );
    const uk = await run("uk", { handler });
    assert.equal(uk.code, 1);
    assert.ok(
      uk.lines.some((line) => /Конфігурацію OpenCode прочитати не вдалося/.test(line)),
      uk.lines.join("\n"),
    );
  });

  test("an unconfirmed tool-less agent exits with 1", async () => {
    const handler = (call) => (call.kind === "agent" ? { stdout: "", status: 1 } : undefined);
    const en = await run("en", { handler }, ["recommend"]);
    assert.equal(en.code, 1);
    assert.ok(
      en.lines.some((line) =>
        /^The advisor was stopped because it could not be confirmed that it runs without tools \(inline-configuration-not-applied\)\. Nothing was changed\.$/.test(
          line,
        ),
      ),
      en.lines.join("\n"),
    );
    const uk = await run("uk", { handler }, ["recommend"]);
    assert.ok(
      uk.lines.some((line) => /^Advisor зупинено, бо не вдалося підтвердити/.test(line)),
      uk.lines.join("\n"),
    );
    assert.equal(en.fake.of("run").length, 0);
  });
});

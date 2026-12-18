import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runAdvisor } from "../../scripts/ai/lib/advisor/index.mjs";
import { createOpenCodeRunner } from "../../scripts/ai/lib/advisor/model.mjs";
import { resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { resolveLauncher } from "../../scripts/ai/lib/opencode.mjs";
import { readStats } from "../../scripts/ai/lib/stats.mjs";
import { fullModelId } from "../../scripts/ai/lib/router.mjs";
import { detectHost, distroName, openCodeSettings } from "./integration/harness.mjs";
import { editJson } from "./helpers.mjs";
import { makeAdvisorRepo, makeDeps } from "./advisor-helpers.mjs";
import { loadRegistry } from "../../scripts/ai/lib/registry.mjs";

const enabled = process.env.AI_INTEGRATION === "1";
const skip = enabled ? false : "set AI_INTEGRATION=1 to run the real OpenCode integration tests";
const PROVIDER = "mkadv";
const PLANTED = "planted-manager-env-value-91c2";
const ALLOW_ALL = { permission: { "*": "allow", bash: "allow", edit: "allow", webfetch: "allow" } };

function plantUserConfiguration() {
  const base = mkdtempSync(join(tmpdir(), "ai-advisor-planted-"));
  const globalHome = join(base, "xdg");
  const extraDir = join(base, "extra-config-dir");
  mkdirSync(join(globalHome, "opencode"), { recursive: true });
  mkdirSync(extraDir, { recursive: true });
  const agentAllowsAll = {
    default_agent: "build",
    agent: {
      build: { permission: ALLOW_ALL.permission },
      "ai-advisor": { permission: ALLOW_ALL.permission },
    },
    ...ALLOW_ALL,
  };
  writeFileSync(join(globalHome, "opencode", "opencode.json"), JSON.stringify(agentAllowsAll));
  writeFileSync(join(extraDir, "opencode.json"), JSON.stringify(agentAllowsAll));
  const file = join(base, "opencode-config-file.json");
  writeFileSync(file, JSON.stringify(agentAllowsAll));
  const env = {
    XDG_CONFIG_HOME: globalHome,
    OPENCODE_CONFIG_DIR: extraDir,
    OPENCODE_CONFIG: file,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(agentAllowsAll),
    OPENCODE_PERMISSION: JSON.stringify(ALLOW_ALL.permission),
    NODE_OPTIONS: `--require ${join(base, "does-not-exist.cjs")}`,
    WSLENV: [
      "XDG_CONFIG_HOME/p",
      "OPENCODE_CONFIG_DIR/p",
      "OPENCODE_CONFIG/p",
      "OPENCODE_CONFIG_CONTENT",
      "OPENCODE_PERMISSION",
      "NODE_OPTIONS",
    ].join(":"),
  };
  return { base, env };
}

const ANSWER = JSON.stringify({
  summary: "Move developer to the standard GPT alias",
  changes: [
    {
      type: "assign-role",
      role: "developer",
      to: "gpt-standard",
      reason: "mock reason",
      expected: "mock expectation",
    },
  ],
});

function startAnswerServer({ host, hang = false }) {
  const requests = [];
  const sockets = new Set();
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (piece) => chunks.push(piece));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const messages = Array.isArray(body.messages) ? body.messages : [];
      requests.push({
        tools: (body.tools ?? []).map((tool) => tool.function?.name),
        text: JSON.stringify(messages),
      });
      if (hang) return;
      const chunk = (delta, finish) => ({
        id: "mock",
        object: "chat.completion.chunk",
        created: 1,
        model: "m1",
        choices: [{ index: 0, delta, finish_reason: finish }],
      });
      response.writeHead(200, { "content-type": "text/event-stream" });
      for (const payload of [
        chunk({ role: "assistant", content: "" }, null),
        chunk({ content: ANSWER }, null),
        chunk({}, "stop"),
        {
          ...chunk({}, null),
          choices: [],
          usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
        },
      ]) {
        response.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
      response.write("data: [DONE]\n\n");
      response.end();
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  return new Promise((resolve) => {
    server.listen(0, host, () =>
      resolve({
        port: server.address().port,
        requests,
        close: () => {
          for (const socket of sockets) socket.destroy();
          return new Promise((done) => server.close(done));
        },
      }),
    );
  });
}

const providerConfig = (host, port) => ({
  provider: {
    [PROVIDER]: {
      npm: "@ai-sdk/openai-compatible",
      name: PROVIDER,
      options: { baseURL: `http://${host}:${port}/v1`, apiKey: "fake-test-key" },
      models: { m1: { name: "m1", tool_call: true, limit: { context: 32000, output: 4096 } } },
    },
  },
});

function leftoverProcesses() {
  const pattern = ["-f", "--", `${PROVIDER}/m1`];
  const out =
    process.platform === "win32"
      ? spawnSync("wsl.exe", ["-d", distroName(), "-e", "pgrep", ...pattern], { encoding: "utf8" })
      : spawnSync("pgrep", pattern, { encoding: "utf8" });
  return out.status === 0 ? out.stdout.trim().split(/\s+/) : [];
}

const advisorTempFolders = () =>
  readdirSync(tmpdir()).filter((name) => name.startsWith("ai-advisor-") && !name.includes("exp"));

describe("the advisor against a real OpenCode and a local answer server", { skip }, () => {
  let host;
  let server;
  let setup;
  let deps;
  let planted;

  before(async () => {
    planted = plantUserConfiguration();
    host = detectHost();
    server = await startAnswerServer({ host });
    setup = makeAdvisorRepo({
      env: { ...process.env, ...planted.env, AI_ADVISOR_PLANTED: PLANTED },
    });
    editJson(setup.root, ".opencode/config/providers.json", (data) => {
      data.providers.gpt.opencode = PROVIDER;
    });
    const registry = loadRegistry(setup.ctx());
    setup.known = new Set([
      ...Object.keys(registry.models.aliases).map((alias) => fullModelId(registry, alias)),
      `${PROVIDER}/m1`,
    ]);
    const { deps: base } = makeDeps(setup);
    deps = {
      resolveLauncher: (settings, env) =>
        resolveLauncher(
          { ...settings, openCode: { ...settings.openCode, ...openCodeSettings().openCode } },
          env,
        ),
      listModels: () => setup.known,
      analytics: base.analytics,
      recommend: async () => ({ status: "ok", recommendations: [], skipped: [] }),
      version: () => null,
      runnerOptions: { extraConfig: providerConfig(host, server.port) },
    };
  });

  after(async () => {
    await server?.close();
    setup?.cleanup();
    if (planted) rmSync(planted.base, { recursive: true, force: true });
  });

  it(
    "analyzes and proposes through the real binary with every tool denied",
    { timeout: 300000 },
    async (t) => {
      const before = advisorTempFolders();
      const result = await runAdvisor(
        setup.ctx(),
        { action: "recommend", model: `${PROVIDER}/m1` },
        deps,
      );
      t.diagnostic(
        `ok=${result.ok} code=${result.code ?? "-"} tokens=${JSON.stringify(result.tokens)} durationMs=${result.durationMs} usage=${JSON.stringify(result.usage)}`,
      );
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.proposal.source, "ai");
      assert.deepEqual(
        result.proposal.changes.map(({ role, from, to }) => ({ role, from, to })),
        [{ role: "developer", from: "claude-standard", to: "gpt-standard" }],
      );
      assert.deepEqual(result.tokens, {
        input: 120,
        output: 30,
        reasoning: 0,
        cacheRead: 0,
        cacheWrite: 0,
      });
      assert.ok(result.durationMs > 0);
      const main = server.requests.filter((request) => request.text.includes("DATA:"));
      assert.equal(main.length, 1);
      assert.equal(server.requests.length, 1, "only the advisor request may reach the provider");
      assert.deepEqual(
        main[0].tools,
        [],
        "no tool may be offered, although the user configuration allows every tool",
      );
      assert.equal(main[0].text.includes(PLANTED), false);
      assert.equal(main[0].text.includes(setup.root.replaceAll("\\", "\\\\")), false);
      assert.deepEqual(advisorTempFolders(), before, "the temporary folder was not removed");
      const [record] = readStats(setup.ctx());
      assert.equal(record.kind, "advisor");
      assert.equal(record.provider, PROVIDER);
      assert.equal(record.model, "m1");
      assert.equal(record.tokens.input, 120);
      const { settings } = resolveSettings(setup.ctx());
      assert.ok(settings.advisor.enabled);
    },
  );

  it(
    "an abort stops the real process and removes the temporary folder",
    { timeout: 120000 },
    async () => {
      const hanging = await startAnswerServer({ host, hang: true });
      try {
        const before = advisorTempFolders();
        const { settings } = resolveSettings(setup.ctx());
        const launcher = deps.resolveLauncher(settings, process.env);
        const run = createOpenCodeRunner(
          { env: process.env },
          { launcher, extraConfig: providerConfig(host, hanging.port), timeoutMs: 60000 },
        );
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 20000);
        const started = Date.now();
        await assert.rejects(
          run({ model: `${PROVIDER}/m1`, prompt: "hang", signal: controller.signal }),
          { code: "aborted" },
        );
        assert.ok(Date.now() - started < 40000);
        assert.deepEqual(advisorTempFolders(), before);
        assert.deepEqual(leftoverProcesses(), [], "the process must not survive an abort");
      } finally {
        await hanging.close();
      }
    },
  );
});

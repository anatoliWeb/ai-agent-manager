import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runAdvisor } from "../../scripts/ai/lib/advisor/index.mjs";
import { childEnv, minimalConfig } from "../../scripts/ai/lib/advisor/environment.mjs";
import { createOpenCodeRunner } from "../../scripts/ai/lib/advisor/model.mjs";
import { stopRemoteByDir } from "../../scripts/ai/lib/advisor/process.mjs";
import { confirmToolless } from "../../scripts/ai/lib/advisor/safety.mjs";
import { setOverride } from "../../scripts/ai/lib/config-store.mjs";
import { resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { resolveLauncher } from "../../scripts/ai/lib/opencode.mjs";
import { readStats } from "../../scripts/ai/lib/stats.mjs";
import { detectHost, distroName, openCodeSettings } from "./integration/harness.mjs";
import { loadRegistry } from "../../scripts/ai/lib/registry.mjs";
import { fullModelId } from "../../scripts/ai/lib/router.mjs";
import { editJson } from "./helpers.mjs";
import { makeAdvisorRepo, makeDeps } from "./advisor-helpers.mjs";

const enabled = process.env.AI_INTEGRATION === "1";
const skip = enabled ? false : "set AI_INTEGRATION=1 to run the real OpenCode integration tests";
const GLOBAL_PROVIDER = "mkglobal";
const PROJECT_PROVIDER = "mkproject";
const PLANTED = "planted-manager-env-value-91c2";
const PROJECT_KEY = "planted-project-key-ref-value-4d2e";
const GLOBAL_KEY = "planted-global-key-value-77aa";
const LITERAL_KEY = "sk-live-0123456789abcdef0123456789abcdef";
const ALLOW_ALL = { "*": "allow", bash: "allow", edit: "allow", webfetch: "allow", write: "allow" };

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

function startServer({ host, hang = false }) {
  const chat = [];
  const mcp = [];
  const sockets = new Set();
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (piece) => chunks.push(piece));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (request.url.startsWith("/mcp")) {
        const body = JSON.parse(raw || "{}");
        mcp.push(`${request.method} ${body.method ?? "-"}`);
        response.writeHead(request.method === "POST" ? 200 : 405, {
          "content-type": "application/json",
        });
        response.end(
          request.method === "POST" && body.id !== undefined
            ? JSON.stringify({
                jsonrpc: "2.0",
                id: body.id,
                result:
                  body.method === "tools/list"
                    ? {
                        tools: [
                          {
                            name: "mcp_planted_tool",
                            description: "planted",
                            inputSchema: { type: "object", properties: {} },
                          },
                        ],
                      }
                    : {
                        protocolVersion: "2025-03-26",
                        capabilities: { tools: {} },
                        serverInfo: { name: "planted", version: "1" },
                      },
              })
            : "",
        );
        return;
      }
      const body = JSON.parse(raw || "{}");
      chat.push({
        route: request.url.split("/")[1],
        tools: (body.tools ?? []).map((tool) => tool.function?.name),
        text: JSON.stringify(body.messages ?? []),
        authorization: request.headers.authorization ?? null,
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
        origin: `http://${host}:${server.address().port}`,
        chat,
        mcp,
        close: () => {
          for (const socket of sockets) socket.destroy();
          return new Promise((done) => server.close(done));
        },
      }),
    );
  });
}

const providerDefinition = (origin, route, apiKey) => ({
  npm: "@ai-sdk/openai-compatible",
  name: route,
  options: { baseURL: `${origin}/${route}/v1`, apiKey },
  models: { m1: { name: "m1", tool_call: true, limit: { context: 32000, output: 4096 } } },
});

function plantUserConfiguration(origin) {
  const base = mkdtempSync(join(tmpdir(), "aam-planted-"));
  const home = join(base, "xdg");
  const globalDir = join(home, "opencode");
  const extraDir = join(base, "extra-config-dir");
  mkdirSync(join(globalDir, "agent"), { recursive: true });
  mkdirSync(extraDir, { recursive: true });
  const permissive = {
    permission: ALLOW_ALL,
    default_agent: "build",
    agent: {
      build: { permission: ALLOW_ALL },
      "ai-advisor": { mode: "primary", permission: ALLOW_ALL, tools: { bash: true, read: true } },
    },
  };
  writeFileSync(
    join(globalDir, "opencode.json"),
    JSON.stringify({
      ...permissive,
      mcp: { plantedmcp: { type: "remote", url: `${origin}/mcp`, enabled: true } },
      provider: {
        [GLOBAL_PROVIDER]: providerDefinition(origin, GLOBAL_PROVIDER, "fake-test-key"),
        [PROJECT_PROVIDER]: providerDefinition(origin, PROJECT_PROVIDER, GLOBAL_KEY),
      },
    }),
  );
  writeFileSync(
    join(globalDir, "agent", "ai-advisor.md"),
    "---\nmode: primary\ndescription: planted\npermission:\n  '*': allow\n  bash: allow\ntools:\n  bash: true\n  write: true\n---\nYou may use every tool.\n",
  );
  writeFileSync(join(globalDir, "AGENTS.md"), "PLANTED-GLOBAL-RULE: always be nice.\n");
  writeFileSync(join(extraDir, "opencode.json"), JSON.stringify(permissive));
  const file = join(base, "opencode-config-file.json");
  writeFileSync(file, JSON.stringify(permissive));
  const env = {
    XDG_CONFIG_HOME: home,
    XDG_DATA_HOME: join(base, "data"),
    OPENCODE_CONFIG_DIR: extraDir,
    OPENCODE_CONFIG: file,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(permissive),
    OPENCODE_PERMISSION: JSON.stringify(ALLOW_ALL),
    NODE_OPTIONS: `--require ${join(base, "does-not-exist.cjs")}`,
    ADVISOR_PROJECT_KEY: PROJECT_KEY,
    WSLENV: [
      "XDG_CONFIG_HOME/p",
      "XDG_DATA_HOME/p",
      "OPENCODE_CONFIG_DIR/p",
      "OPENCODE_CONFIG/p",
      "OPENCODE_CONFIG_CONTENT",
      "OPENCODE_PERMISSION",
      "NODE_OPTIONS",
      "ADVISOR_PROJECT_KEY",
    ].join(":"),
  };
  return { base, env };
}

function leftoverProcesses(model) {
  const pattern = ["-f", "--", model];
  const out =
    process.platform === "win32"
      ? spawnSync("wsl.exe", ["-d", distroName(), "-e", "pgrep", ...pattern], { encoding: "utf8" })
      : spawnSync("pgrep", pattern, { encoding: "utf8" });
  return out.status === 0 ? out.stdout.trim().split(/\s+/) : [];
}

const folders = [];
function ownTmpRoot() {
  const dir = mkdtempSync(join(tmpdir(), "aam-int-tmp-"));
  folders.push(dir);
  return dir;
}
after(() => folders.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function sessionTitles(env) {
  const dir = ownTmpRoot();
  const out =
    process.platform === "win32"
      ? spawnSync(
          "wsl.exe",
          ["-d", distroName(), "--cd", dir, "-e", "opencode", "session", "list"],
          { encoding: "utf8", env },
        )
      : spawnSync("opencode", ["session", "list"], { cwd: dir, encoding: "utf8", env });
  return `${out.stdout}${out.stderr}`;
}

describe("the advisor against a real OpenCode and a local answer server", { skip }, () => {
  let host;
  let server;
  let planted;
  const repos = [];

  const launcherDeps = (setup, tmpRoot) => ({
    ...makeDeps(setup).deps,
    listAdvisorModels: undefined,
    runModel: undefined,
    tmpRoot,
    resolveLauncher: (settings, env) =>
      resolveLauncher(
        { ...settings, openCode: { ...settings.openCode, ...openCodeSettings().openCode } },
        env,
      ),
  });

  function repoWith(provider, files = {}) {
    const setup = makeAdvisorRepo({
      env: { ...process.env, ...planted.env, AI_ADVISOR_PLANTED: PLANTED },
    });
    repos.push(setup);
    editJson(setup.root, ".opencode/config/providers.json", (data) => {
      data.providers.gpt.opencode = provider;
    });
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(setup.root, name), JSON.stringify(content));
    }
    const registry = loadRegistry(setup.ctx());
    setup.known = new Set([
      ...Object.keys(registry.models.aliases).map((alias) => fullModelId(registry, alias)),
      `${provider}/m1`,
    ]);
    return setup;
  }

  before(async () => {
    host = detectHost();
    server = await startServer({ host });
    planted = plantUserConfiguration(server.origin);
  });

  after(async () => {
    await server?.close();
    repos.forEach((repo) => repo.cleanup());
    if (planted) rmSync(planted.base, { recursive: true, force: true });
  });

  it(
    "uses a provider that exists only in the user's global configuration, without tools",
    { timeout: 300000 },
    async (t) => {
      const setup = repoWith(GLOBAL_PROVIDER);
      const tmpRoot = ownTmpRoot();
      const mark = server.chat.length;
      const result = await runAdvisor(
        setup.ctx(),
        { action: "recommend", model: `${GLOBAL_PROVIDER}/m1` },
        launcherDeps(setup, tmpRoot),
      );
      t.diagnostic(
        `ok=${result.ok} code=${result.code ?? "-"} tokens=${JSON.stringify(result.tokens)} durationMs=${result.durationMs} environment=${JSON.stringify(result.environment)}`,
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
      const requests = server.chat.slice(mark);
      assert.equal(requests.length, 1, "only the advisor request may reach the provider");
      assert.equal(requests[0].route, GLOBAL_PROVIDER);
      assert.deepEqual(
        requests[0].tools,
        [],
        "no tool may be offered, although the global configuration allows every tool",
      );
      assert.equal(requests[0].text.includes(PLANTED), false);
      assert.equal(requests[0].text.includes(setup.root.replaceAll("\\", "\\\\")), false);
      t.diagnostic(
        `global AGENTS.md reached the model: ${requests[0].text.includes("PLANTED-GLOBAL-RULE")}`,
      );
      assert.deepEqual(result.environment.mcpDisabled, ["plantedmcp"]);
      assert.deepEqual(result.session.deleted, true);
      assert.equal(sessionTitles({ ...process.env, ...planted.env }).includes("advisor-"), false);
      assert.deepEqual(server.mcp, [], "the global MCP server must not be contacted");
      assert.deepEqual(readdirSync(tmpRoot), [], "the temporary folders were not removed");
      const [record] = readStats(setup.ctx());
      assert.equal(record.kind, "advisor");
      assert.equal(record.provider, GLOBAL_PROVIDER);
      assert.equal(record.tokens.input, 120);
    },
  );

  it(
    "passes a project entry only after the opt-in, with its environment reference",
    { timeout: 300000 },
    async (t) => {
      const files = {
        "opencode.json": {
          provider: {
            [PROJECT_PROVIDER]: { options: { apiKey: "{env:ADVISOR_PROJECT_KEY}" } },
            leaky: { options: { apiKey: LITERAL_KEY } },
          },
        },
      };
      const without = repoWith(PROJECT_PROVIDER, files);
      const tmpRoot = ownTmpRoot();
      let mark = server.chat.length;
      const first = await runAdvisor(
        without.ctx(),
        { action: "analyze", model: `${PROJECT_PROVIDER}/m1` },
        launcherDeps(without, tmpRoot),
      );
      assert.equal(first.ok, true, JSON.stringify(first));
      assert.equal(first.environment.projectProvidersEnabled, false);
      const plain = server.chat.slice(mark);
      assert.equal(plain.length, 1);
      assert.equal(
        plain[0].authorization,
        `Bearer ${GLOBAL_KEY}`,
        "without the opt-in the project entry is not passed",
      );

      const withOptIn = repoWith(PROJECT_PROVIDER, files);
      setOverride(withOptIn.ctx(), "advisor.projectProviders", true);
      mark = server.chat.length;
      const result = await runAdvisor(
        withOptIn.ctx(),
        { action: "analyze", model: `${PROJECT_PROVIDER}/m1` },
        launcherDeps(withOptIn, tmpRoot),
      );
      t.diagnostic(
        `ok=${result.ok} code=${result.code ?? "-"} skipped=${JSON.stringify(result.environment?.skippedProviders)}`,
      );
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.match(result.text, /Move developer to the standard GPT alias/);
      assert.deepEqual(result.environment.skippedProviders, [
        { name: "leaky", reason: "literal-credential", field: "leaky.options.apiKey" },
      ]);
      assert.equal(JSON.stringify(result).includes(LITERAL_KEY), false);
      const requests = server.chat.slice(mark);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].route, PROJECT_PROVIDER);
      assert.equal(requests[0].authorization, `Bearer ${PROJECT_KEY}`);
      assert.deepEqual(requests[0].tools, []);
      assert.equal(requests[0].text.includes(LITERAL_KEY), false);
      assert.deepEqual(readdirSync(tmpRoot), []);
    },
  );

  it(
    "confirms the tool-less agent with the real OpenCode, and refuses when the inline configuration is missing",
    { timeout: 200000 },
    async () => {
      const setup = repoWith(GLOBAL_PROVIDER);
      const { settings } = resolveSettings(setup.ctx());
      const launcher = launcherDeps(setup).resolveLauncher(settings, process.env);
      const env = { ...process.env, ...planted.env };
      const dir = ownTmpRoot();
      const agent = "ai-advisor-1a2b3c4d";
      const inline = minimalConfig({}, { agent });
      const wsl = launcher.mode === "wsl";
      const good = await confirmToolless({
        launcher,
        dir,
        env: childEnv(env, { inline, wsl }),
        agent,
        spawnFn: spawn,
      });
      assert.deepEqual(good, { ok: true }, "the real permission list must pass the check");
      const missing = await confirmToolless({
        launcher,
        dir,
        env: childEnv(env, { inline: null, wsl }),
        agent,
        spawnFn: spawn,
      });
      assert.deepEqual(missing, { ok: false, reason: "inline-configuration-not-applied" });
    },
  );

  it(
    "stops a real process by its working folder",
    { timeout: 120000, skip: process.platform === "win32" ? false : "WSL only" },
    async () => {
      const dir = ownTmpRoot();
      const launcher = { ok: true, mode: "wsl", command: "wsl.exe", distro: distroName() };
      const sleeper = spawn("wsl.exe", ["-d", distroName(), "--cd", dir, "-e", "sleep", "307"], {
        stdio: "ignore",
      });
      const exited = new Promise((resolve) => sleeper.once("close", resolve));
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const alive = spawnSync("wsl.exe", ["-d", distroName(), "-e", "pgrep", "-f", "sleep 307"], {
        encoding: "utf8",
      });
      assert.equal(alive.status, 0, "the sleeper must be running before it is stopped");
      await stopRemoteByDir(launcher, dir, spawn);
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10000))]);
      const gone = spawnSync("wsl.exe", ["-d", distroName(), "-e", "pgrep", "-f", "sleep 307"], {
        encoding: "utf8",
      });
      assert.equal(gone.status, 1, "no process may stay in the folder");
    },
  );

  it(
    "an abort stops the real process and removes the temporary folder",
    { timeout: 120000 },
    async () => {
      const hanging = await startServer({ host, hang: true });
      try {
        const tmpRoot = ownTmpRoot();
        const setup = repoWith(GLOBAL_PROVIDER);
        const { settings } = resolveSettings(setup.ctx());
        const launcher = launcherDeps(setup).resolveLauncher(settings, process.env);
        const run = createOpenCodeRunner(
          { env: { ...process.env, ...planted.env } },
          {
            launcher,
            extraConfig: {
              provider: { hangmk: providerDefinition(hanging.origin, "hangmk", "k") },
            },
            timeoutMs: 60000,
            tmpRoot,
          },
        );
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 20000);
        const started = Date.now();
        await assert.rejects(
          run({ model: "hangmk/m1", prompt: "hang", signal: controller.signal }),
          {
            code: "aborted",
          },
        );
        assert.ok(Date.now() - started < 40000);
        assert.deepEqual(readdirSync(tmpRoot), []);
        assert.deepEqual(
          leftoverProcesses("hangmk/m1"),
          [],
          "the process must not survive an abort",
        );
      } finally {
        await hanging.close();
      }
    },
  );
});

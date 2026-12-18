import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, describe, test } from "node:test";
import {
  RunError,
  childEnv,
  createOpenCodeRunner,
  minimalConfig,
  parseRunOutput,
} from "../../scripts/ai/lib/advisor/model.mjs";
import { NATIVE_LAUNCHER, agentReply } from "./advisor-helpers.mjs";

const scratch = mkdtempSync(join(tmpdir(), "ai-advisor-runner-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const event = (type, extra) => JSON.stringify({ type, timestamp: 1, sessionID: "s", ...extra });
const textEvent = (text) => event("text", { part: { type: "text", text } });
const finishEvent = (tokens) => event("step_finish", { part: { type: "step-finish", tokens } });

function fakeSpawn(script, { agent = agentReply } = {}) {
  const spawned = [];
  const aux = [];
  const spawnFn = (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      setImmediate(() => child.emit("close", null));
    };
    const record = {
      command,
      args,
      options,
      stdin: "",
      child,
      config: null,
      dirExisted: typeof options.cwd === "string" && existsSync(options.cwd),
    };
    record.cwdEntries =
      typeof options.cwd === "string" && existsSync(options.cwd) ? readdirSync(options.cwd) : null;
    try {
      record.config = JSON.parse(options.env?.OPENCODE_CONFIG_CONTENT ?? "null");
    } catch {
      record.config = null;
    }
    const tail = args.includes("opencode") ? args.slice(args.indexOf("opencode") + 1) : args;
    const isAgent = tail[0] === "debug" && tail[1] === "agent";
    const isSession = tail[0] === "session" && tail[1] === "delete";
    if (args.includes("pkill") || args.includes("-c")) setImmediate(() => child.emit("close", 0));
    child.stdin.on("data", (chunk) => (record.stdin += chunk));
    child.stdin.on("end", () => {
      if (isAgent || isSession) {
        const out = isAgent ? agent(tail[2]) : { stdout: "" };
        child.stdout.end(out.stdout ?? "");
        child.emit("close", out.status ?? 0);
        return;
      }
      script(child, record);
    });
    (isAgent || isSession ? aux : spawned).push(record);
    return child;
  };
  return { spawnFn, spawned, aux };
}

const answer =
  (lines, status = 0) =>
  (child) => {
    child.stdout.write(`${lines.join("\n")}\n`);
    child.stdout.end();
    child.emit("close", status);
  };

function runner(ctxEnv, script, options = {}) {
  const fake = fakeSpawn(script);
  const run = createOpenCodeRunner(
    { env: ctxEnv },
    { launcher: NATIVE_LAUNCHER, spawnFn: fake.spawnFn, tmpRoot: scratch, ...options },
  );
  return { run, ...fake };
}

describe("the OpenCode runner", () => {
  test("starts a non-interactive run in an empty temporary folder with every tool denied", async () => {
    const { run, spawned } = runner(
      {
        PATH: "/bin",
        PROVIDER_KEY: "kept",
        AI_ADVISOR_MODEL: "x/y",
        AI_STATS: "1",
        AI_SDK_FLAG: "kept",
      },
      answer([
        textEvent('{"summary":"ok"}'),
        finishEvent({
          total: 150,
          input: 120,
          output: 30,
          reasoning: 0,
          cache: { read: 4, write: 2 },
        }),
      ]),
    );
    const result = await run({ model: "vendor/model-1", prompt: "PROMPT TEXT" });
    assert.equal(result.text, '{"summary":"ok"}');
    assert.deepEqual(result.tokens, {
      input: 120,
      output: 30,
      reasoning: 0,
      cacheRead: 4,
      cacheWrite: 2,
    });
    assert.equal(result.provider, "vendor");
    assert.equal(result.modelId, "model-1");
    assert.equal(typeof result.durationMs, "number");
    const [call] = spawned;
    assert.equal(call.command, "opencode-test");
    assert.deepEqual(call.args.slice(0, 6), [
      "run",
      "--format",
      "json",
      "-m",
      "vendor/model-1",
      "--title",
    ]);
    assert.equal(call.stdin, "PROMPT TEXT");
    assert.equal(call.dirExisted, true);
    assert.deepEqual(call.cwdEntries, [], "the working folder must be empty");
    assert.deepEqual(call.config.permission, { "*": "deny" });
    assert.equal(call.config.share, "disabled");
    assert.equal(call.config.autoupdate, false);
    assert.equal(call.options.cwd.startsWith(scratch), true);
    assert.deepEqual(readdirSync(scratch), []);
  });

  test("passes no manager variable to OpenCode and keeps the rest", async () => {
    const { run, spawned } = runner(
      {
        PATH: "/bin",
        PROVIDER_KEY: "kept",
        AI_ADVISOR_MODEL: "x/y",
        AI_OPENCODE_BIN: "z",
        AI_STATS: "1",
        AI_SDK_FLAG: "kept",
        ai_lower: "x",
      },
      answer([textEvent("{}")]),
    );
    await run({ model: "vendor/model-1", prompt: "p" });
    const { env } = spawned[0].options;
    assert.equal(env.OPENCODE_DISABLE_CLAUDE_CODE, "1");
    const rest = Object.entries(env).filter(([name]) => !/^OPENCODE_/.test(name));
    assert.deepEqual(Object.fromEntries(rest), {
      PATH: "/bin",
      PROVIDER_KEY: "kept",
      AI_SDK_FLAG: "kept",
    });
  });

  test("removes manager names from the WSL forwarding list", () => {
    const env = childEnv({ WSLENV: "AI_STATS/u:KEEP/p:AI_MAX_AGENTS", KEEP: "1" });
    assert.equal(env.WSLENV, "KEEP/p");
  });

  test("a project setting cannot widen the permissions", () => {
    const config = minimalConfig({
      permission: { "*": "allow" },
      provider: { local: { name: "x" } },
    });
    assert.deepEqual(config.permission, { "*": "deny" });
    assert.deepEqual(config.provider, { local: { name: "x" } });
  });

  test("uses the WSL launcher form of the manager", async () => {
    const fake = fakeSpawn(answer([textEvent("{}")]));
    const run = createOpenCodeRunner(
      { env: {} },
      {
        launcher: {
          ok: true,
          mode: "wsl",
          command: "wsl.exe",
          distro: "Distro",
          source: "settings",
        },
        spawnFn: fake.spawnFn,
        tmpRoot: scratch,
      },
    );
    await run({ model: "vendor/model-1", prompt: "p" });
    const [call] = fake.spawned;
    assert.equal(call.command, "wsl.exe");
    assert.deepEqual(call.args.slice(0, 2), ["-d", "Distro"]);
    assert.equal(call.args[2], "--cd");
    assert.equal(call.args[3], call.options.cwd);
    assert.deepEqual(call.args.slice(4, 8), ["-e", "opencode", "run", "--format"]);
  });

  test("tokens stay unavailable when OpenCode reports none", async () => {
    const { run } = runner({}, answer([textEvent("{}")]));
    const result = await run({ model: "vendor/model-1", prompt: "p" });
    assert.equal(result.tokens, undefined);
  });

  test("an error event, a failed exit and an empty answer reject", async () => {
    const failing = runner(
      {},
      answer([event("error", { error: { name: "X", data: { message: "bad key" } } })], 1),
    );
    await assert.rejects(failing.run({ model: "vendor/model-1", prompt: "p" }), (error) => {
      assert.equal(error.code, "model-error");
      assert.equal(error.message, "bad key");
      return true;
    });
    const crashed = runner({}, answer([textEvent("{}")], 3));
    await assert.rejects(crashed.run({ model: "vendor/model-1", prompt: "p" }), /code 3/);
    const empty = runner({}, answer([finishEvent({ input: 1, output: 0 })]));
    await assert.rejects(empty.run({ model: "vendor/model-1", prompt: "p" }), {
      code: "empty-answer",
    });
    assert.deepEqual(readdirSync(scratch), []);
  });

  test("a timeout kills the process and removes the folder", async () => {
    const { run, spawned } = runner({}, () => {}, { timeoutMs: 40 });
    await assert.rejects(run({ model: "vendor/model-1", prompt: "p" }), { code: "timeout" });
    assert.equal(spawned[0].child.killed, true);
    assert.deepEqual(readdirSync(scratch), []);
  });

  test("an abort signal kills the process and removes the folder", async () => {
    const { run, spawned } = runner({}, () => {});
    const controller = new AbortController();
    const pending = run({ model: "vendor/model-1", prompt: "p", signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    await assert.rejects(pending, { code: "aborted" });
    assert.equal(spawned[0].child.killed, true);
    assert.deepEqual(readdirSync(scratch), []);
  });

  test("a signal that is already aborted never starts a process", async () => {
    const { run, spawned } = runner({}, () => {});
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(run({ model: "vendor/model-1", prompt: "p", signal: controller.signal }), {
      code: "aborted",
    });
    assert.equal(spawned.length, 0);
    assert.deepEqual(readdirSync(scratch), []);
  });

  test("an invalid model id and a missing launcher are refused before any process", async () => {
    const fake = fakeSpawn(() => {});
    const bad = createOpenCodeRunner(
      { env: {} },
      { launcher: NATIVE_LAUNCHER, spawnFn: fake.spawnFn, tmpRoot: scratch },
    );
    await assert.rejects(bad({ model: "x; rm -rf /", prompt: "p" }), RunError);
    const none = createOpenCodeRunner(
      { env: {} },
      { launcher: { ok: false, reason: "not found" }, spawnFn: fake.spawnFn, tmpRoot: scratch },
    );
    await assert.rejects(none({ model: "vendor/model-1", prompt: "p" }), {
      code: "launcher-missing",
    });
    assert.equal(fake.spawned.length, 0);
  });

  test("a failure to start is reported", async () => {
    const run = createOpenCodeRunner(
      { env: {} },
      {
        launcher: NATIVE_LAUNCHER,
        spawnFn: () => {
          throw new Error("ENOENT");
        },
        tmpRoot: scratch,
      },
    );
    await assert.rejects(run({ model: "vendor/model-1", prompt: "p" }), { code: "advisor-unsafe" });
    assert.deepEqual(readdirSync(scratch), []);
  });
});

describe("safety through the inline configuration", () => {
  const PLANTED = {
    PATH: "/bin",
    XDG_DATA_HOME: "/data/home",
    XDG_CONFIG_HOME: "/user/config",
    OPENCODE_CONFIG: "/user/opencode.json",
    OPENCODE_CONFIG_CONTENT: '{"permission":{"bash":"allow"}}',
    OPENCODE_CONFIG_DIR: "/user/config-dir",
    OPENCODE_PERMISSION: '{"bash":"allow"}',
    OPENCODE_TUI_CONFIG: "/user/tui.json",
    NODE_OPTIONS: "--require /user/hook.js",
    NODE_PATH: "/user/node",
    BUN_OPTIONS: "--preload /user/hook.js",
    OPENCODE_SERVER_PASSWORD: "kept-for-opencode",
    WSLENV:
      "XDG_CONFIG_HOME/p:OPENCODE_PERMISSION:OPENCODE_CONFIG_DIR/p:NODE_OPTIONS:PATH/l:XDG_DATA_HOME/p",
  };
  const OPTIONS = { launcher: NATIVE_LAUNCHER, tmpRoot: scratch };

  async function launch(env, options = {}) {
    const fake = fakeSpawn(answer([textEvent("{}")]));
    const run = createOpenCodeRunner({ env }, { ...OPTIONS, ...options, spawnFn: fake.spawnFn });
    await run({ model: "vendor/model-1", prompt: "p" });
    return fake.spawned[0];
  }

  test("leaves the user's global configuration alone and removes only the inherited overrides", async () => {
    const { env } = (await launch(PLANTED)).options;
    assert.equal(env.XDG_CONFIG_HOME, "/user/config");
    assert.equal(env.XDG_DATA_HOME, "/data/home");
    assert.equal(env.OPENCODE_SERVER_PASSWORD, "kept-for-opencode");
    assert.equal(env.PATH, "/bin");
    for (const name of [
      "OPENCODE_CONFIG",
      "OPENCODE_CONFIG_DIR",
      "OPENCODE_PERMISSION",
      "OPENCODE_TUI_CONFIG",
      "NODE_OPTIONS",
      "NODE_PATH",
      "BUN_OPTIONS",
    ]) {
      assert.equal(name in env, false, name);
    }
  });

  test("sets the inline configuration itself and turns the project configuration off", async () => {
    const call = await launch(PLANTED);
    const { env } = call.options;
    assert.notEqual(env.OPENCODE_CONFIG_CONTENT, PLANTED.OPENCODE_CONFIG_CONTENT);
    assert.deepEqual(JSON.parse(env.OPENCODE_CONFIG_CONTENT), call.config);
    assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, "1");
    assert.equal(env.OPENCODE_DISABLE_CLAUDE_CODE, "1");
    assert.equal(env.OPENCODE_DISABLE_EXTERNAL_SKILLS, "1");
    assert.equal(call.config.permission["*"], "deny");
    assert.deepEqual(call.config.tools, { "*": false });
  });

  test("forwards the inline configuration through WSL and drops the inherited names", async () => {
    const wsl = { ok: true, mode: "wsl", command: "wsl.exe", distro: "D", source: "settings" };
    const call = await launch(PLANTED, { launcher: wsl });
    const names = call.options.env.WSLENV.split(":");
    for (const name of [
      "OPENCODE_CONFIG_CONTENT",
      "OPENCODE_DISABLE_PROJECT_CONFIG",
      "OPENCODE_DISABLE_CLAUDE_CODE",
      "XDG_CONFIG_HOME/p",
      "XDG_DATA_HOME/p",
      "PATH/l",
    ]) {
      assert.ok(names.includes(name), name);
    }
    for (const name of ["OPENCODE_PERMISSION", "OPENCODE_CONFIG_DIR/p", "NODE_OPTIONS"]) {
      assert.equal(names.includes(name), false, name);
    }
    assert.equal(names.filter((name) => name === "OPENCODE_CONFIG_CONTENT").length, 1);
  });

  test("outside WSL no forwarding list is invented", async () => {
    const call = await launch({ PATH: "/bin" });
    assert.equal("WSLENV" in call.options.env, false);
    const plain = await launch({ WSLENV: "OPENCODE_PERMISSION:KEEP/p" });
    assert.equal(plain.options.env.WSLENV, "KEEP/p");
  });

  test("runs a dedicated agent with a name that no global agent can share", async () => {
    const first = await launch(PLANTED);
    const second = await launch(PLANTED);
    const name = first.config.default_agent;
    assert.match(name, /^ai-advisor-[0-9a-f]{8}$/);
    assert.notEqual(name, second.config.default_agent);
    assert.deepEqual(Object.keys(first.config.agent), [name]);
    assert.deepEqual(first.config.agent[name].permission, { "*": "deny" });
    assert.deepEqual(first.config.agent[name].tools, { "*": false });
    assert.equal(first.config.agent[name].mode, "primary");
    assert.equal(first.args[first.args.indexOf("--agent") + 1], name);
  });

  test("an extra configuration cannot replace the agent, permission, tools or MCP settings", async () => {
    const call = await launch(PLANTED, {
      extraConfig: {
        default_agent: "build",
        agent: { build: {} },
        permission: { bash: "allow" },
        tools: { bash: true },
        mcp: { planted: { enabled: true } },
        provider: { local: { name: "x" } },
      },
    });
    const name = call.config.default_agent;
    assert.match(name, /^ai-advisor-/);
    assert.deepEqual(Object.keys(call.config.agent), [name]);
    assert.deepEqual(call.config.permission, { "*": "deny" });
    assert.deepEqual(call.config.tools, { "*": false });
    assert.equal("mcp" in call.config, false);
    assert.deepEqual(call.config.provider, { local: { name: "x" } });
  });

  test("disables the MCP servers that were found, by name", async () => {
    const flat = await launch(PLANTED, { mcp: { names: ["alpha", "beta"], shape: "flat" } });
    assert.deepEqual(flat.config.mcp, { alpha: { enabled: false }, beta: { enabled: false } });
    const nested = await launch(PLANTED, { mcp: { names: ["alpha"], shape: "servers" } });
    assert.deepEqual(nested.config.mcp, { servers: { alpha: { enabled: false } } });
    const none = await launch(PLANTED, { mcp: { names: [], shape: "flat" } });
    assert.equal("mcp" in none.config, false);
  });

  test("the run works in an empty folder under a name that every run changes", async () => {
    const call = await launch(PLANTED);
    assert.deepEqual(call.cwdEntries, []);
    assert.equal(minimalConfig({}).default_agent, "ai-advisor");
  });
});

describe("stopping a run that lives in WSL", () => {
  const wsl = { ok: true, mode: "wsl", command: "wsl.exe", distro: "Distro", source: "settings" };

  test("an abort also stops the Linux process, found by the unique title of the run", async () => {
    const fake = fakeSpawn(() => {});
    const run = createOpenCodeRunner(
      { env: {} },
      { launcher: wsl, spawnFn: fake.spawnFn, tmpRoot: scratch, earlyKillWaitsMs: [0, 5, 5] },
    );
    const controller = new AbortController();
    const pending = run({ model: "vendor/model-1", prompt: "p", signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    await assert.rejects(pending, { code: "aborted" });
    const title = fake.spawned[0].args[fake.spawned[0].args.indexOf("--title") + 1];
    assert.match(title, /^advisor-[0-9a-f]{8}$/);
    const killers = fake.spawned.slice(1);
    assert.equal(
      killers.length,
      3,
      "a run that has just started may not be visible yet, so it is tried again",
    );
    for (const killer of killers) {
      assert.deepEqual(killer.args, ["-d", "Distro", "-e", "pkill", "-f", "--", title]);
    }
    assert.deepEqual(readdirSync(scratch), []);
  });

  test("a run that has been going for a while is stopped with one attempt", async () => {
    const fake = fakeSpawn(() => {});
    const run = createOpenCodeRunner(
      { env: {} },
      { launcher: wsl, spawnFn: fake.spawnFn, tmpRoot: scratch, earlyStopMs: 0 },
    );
    const controller = new AbortController();
    const pending = run({ model: "vendor/model-1", prompt: "p", signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    await assert.rejects(pending, { code: "aborted" });
    assert.equal(fake.spawned.length, 2);
  });

  test("a timeout does the same and the titles differ between runs", async () => {
    const fake = fakeSpawn(() => {});
    const run = createOpenCodeRunner(
      { env: {} },
      {
        launcher: wsl,
        spawnFn: fake.spawnFn,
        tmpRoot: scratch,
        timeoutMs: 30,
        earlyKillWaitsMs: [0, 5],
      },
    );
    await assert.rejects(run({ model: "vendor/model-1", prompt: "p" }), { code: "timeout" });
    await assert.rejects(run({ model: "vendor/model-1", prompt: "p" }), { code: "timeout" });
    const killers = fake.spawned.filter((call) => call.args.includes("pkill"));
    assert.equal(killers.length, 4);
    assert.equal(killers[0].args.at(-1), killers[1].args.at(-1));
    assert.notEqual(killers[0].args.at(-1), killers[2].args.at(-1));
  });

  test("a native launcher needs no second process", async () => {
    const { run, spawned } = runner({}, () => {});
    const controller = new AbortController();
    const pending = run({ model: "vendor/model-1", prompt: "p", signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    await assert.rejects(pending, { code: "aborted" });
    assert.equal(spawned.length, 1);
  });
});

describe("run output", () => {
  test("joins text parts, sums the tokens of every step and ignores other lines", () => {
    const parsed = parseRunOutput(
      [
        "log line",
        textEvent("one"),
        finishEvent({ input: 10, output: 2, reasoning: 1, cache: { read: 0, write: 0 } }),
        textEvent("two"),
        finishEvent({ input: 5, output: 3, cache: {} }),
        "{broken",
      ].join("\n"),
    );
    assert.equal(parsed.text, "one\ntwo");
    assert.deepEqual(parsed.tokens, {
      input: 15,
      output: 5,
      reasoning: 1,
      cacheRead: 0,
      cacheWrite: 0,
    });
    assert.equal(parsed.error, null);
  });
});

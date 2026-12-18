import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  MAX_INLINE_BYTES,
  childEnv,
  discoverMcp,
  listAdvisorModels,
} from "../../scripts/ai/lib/advisor/environment.mjs";
import { callModel, createOpenCodeRunner } from "../../scripts/ai/lib/advisor/model.mjs";
import { evaluateAgent, wildcard } from "../../scripts/ai/lib/advisor/safety.mjs";
import { toWslPath } from "../../scripts/ai/lib/opencode.mjs";
import { readStats } from "../../scripts/ai/lib/stats.mjs";
import {
  HANG,
  NATIVE_LAUNCHER,
  SHELL_LAUNCHER,
  WSL_LAUNCHER,
  fakeProcess,
  finishLine,
  makeAdvisorRepo,
  safeAgent,
  streamEvent,
  textLine,
} from "./advisor-helpers.mjs";

const scratch = mkdtempSync(join(tmpdir(), "ai-advisor-safety-"));
const repos = [];
after(() => {
  rmSync(scratch, { recursive: true, force: true });
  repos.forEach((repo) => repo.cleanup());
});

const ANSWER = '{"summary":"ok","changes":[]}';
const okRun = () => ({
  stdout: [textLine(ANSWER), finishLine({ input: 5, output: 2 })].join("\n"),
});

function runnerOf(respond, { launcher = NATIVE_LAUNCHER, env = {}, ...options } = {}) {
  const fake = fakeProcess(respond);
  const run = createOpenCodeRunner(
    { env },
    { launcher, spawnFn: fake.spawnFn, tmpRoot: scratch, ...options },
  );
  return { run, ...fake };
}

const ask = (run, extra = {}) => run({ model: "vendor/model-1", prompt: "p", ...extra });

describe("the tool-less check before the model call", () => {
  test("asks OpenCode for the agent with the same environment and sends the request afterwards", async () => {
    const { run, calls, of } = runnerOf((call) => (call.kind === "run" ? okRun() : undefined));
    const result = await ask(run);
    assert.equal(result.text, ANSWER);
    assert.deepEqual(
      calls.map((call) => call.kind),
      ["agent", "run", "session-delete"],
    );
    const [check] = of("agent");
    const [request] = of("run");
    assert.equal(check.tail[2], request.config.default_agent);
    assert.equal(request.args[request.args.indexOf("--agent") + 1], request.config.default_agent);
    assert.equal(check.env.OPENCODE_CONFIG_CONTENT, request.env.OPENCODE_CONFIG_CONTENT);
    assert.deepEqual(check.cwdEntries, []);
    assert.equal(check.cwd, request.cwd);
    assert.deepEqual(readdirSync(scratch), []);
  });

  const unsafe = {
    "a later rule allows a tool": (name) => ({
      stdout: JSON.stringify({
        ...safeAgent(name),
        permission: [
          ...safeAgent(name).permission,
          { permission: "bash", action: "allow", pattern: "*" },
        ],
      }),
    }),
    "a later wildcard allows everything": (name) => ({
      stdout: JSON.stringify({
        ...safeAgent(name),
        permission: [
          ...safeAgent(name).permission,
          { permission: "*", action: "allow", pattern: "*" },
        ],
      }),
    }),
    "no rule denies the wildcard": (name) => ({
      stdout: JSON.stringify({
        ...safeAgent(name),
        permission: [{ permission: "*", action: "ask", pattern: "*" }],
      }),
    }),
    "a tool is on": (name) => ({
      stdout: JSON.stringify({
        ...safeAgent(name),
        tools: { ...safeAgent(name).tools, bash: true },
      }),
    }),
    "the tool list is missing": (name) => {
      const { tools, ...rest } = safeAgent(name);
      void tools;
      return { stdout: JSON.stringify(rest) };
    },
    "the rules are missing": (name) => {
      const { permission, ...rest } = safeAgent(name);
      void permission;
      return { stdout: JSON.stringify(rest) };
    },
    "another agent answers": () => ({ stdout: JSON.stringify(safeAgent("build")) }),
    "the answer is not JSON": () => ({ stdout: "not json" }),
    "OpenCode does not know the agent": () => ({ stdout: "", status: 1 }),
  };

  for (const [title, reply] of Object.entries(unsafe)) {
    test(`is refused and nothing is sent when ${title}`, async () => {
      const { run, of } = runnerOf((call) => {
        if (call.kind === "agent") return reply(call.tail[2]);
        return okRun();
      });
      await assert.rejects(ask(run), (error) => {
        assert.equal(error.code, "advisor-unsafe");
        return true;
      });
      assert.equal(of("run").length, 0, "no request may be sent");
      assert.deepEqual(readdirSync(scratch), []);
    });
  }

  test("a process that cannot start counts as unconfirmed", async () => {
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
    await assert.rejects(ask(run), { code: "advisor-unsafe" });
  });

  test("the call result carries the code and records no usage", async () => {
    const s = makeAdvisorRepo();
    repos.push(s);
    const { run } = runnerOf((call) =>
      call.kind === "agent" ? { stdout: "", status: 1 } : okRun(),
    );
    const result = await callModel(s.ctx(), {
      model: "vendor/model-1",
      prompt: "p",
      runModel: run,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, "advisor-unsafe");
    assert.equal(result.error, "inline-configuration-not-applied");
    assert.equal(readStats(s.ctx()).length, 0);
  });

  test("a tool, tool part or permission event in the stream fails the call and discards the answer", async () => {
    const streams = {
      "tool_use event": streamEvent("tool_use", { part: { type: "tool", tool: "bash" } }),
      "tool part": streamEvent("message.part.updated", { part: { type: "tool", tool: "read" } }),
      "permission ask": streamEvent("permission.asked", { permission: "bash" }),
    };
    for (const [title, line] of Object.entries(streams)) {
      const { run, of } = runnerOf((call) =>
        call.kind === "run" ? { stdout: [textLine(ANSWER), line].join("\n") } : undefined,
      );
      await assert.rejects(ask(run), (error) => {
        assert.equal(error.code, "advisor-unsafe", title);
        assert.equal(error.session.deleted, true, title);
        return true;
      });
      assert.equal(of("session-delete").length, 1, title);
    }
  });

  test("a tool-less run with ordinary events passes", async () => {
    const lines = [
      streamEvent("step_start", { part: { type: "step-start" } }),
      textLine(ANSWER),
      finishLine({ input: 1, output: 1 }),
    ];
    const { run } = runnerOf((call) =>
      call.kind === "run" ? { stdout: lines.join("\n") } : undefined,
    );
    assert.equal((await ask(run)).text, ANSWER);
  });
});

describe("the agent rules", () => {
  test("a rule list that ends with an allowed tool-output folder is still safe", () => {
    assert.deepEqual(evaluateAgent(safeAgent("a"), "a"), { ok: true });
  });

  test("matching uses the last rule and the wildcard on both fields", () => {
    assert.equal(wildcard("*", "bash"), true);
    assert.equal(wildcard("read", "bash"), false);
    assert.equal(wildcard("/data/*", "*"), false);
    assert.equal(wildcard("*.env", "*"), false);
    assert.equal(wildcard("a.b", "aXb"), false);
  });

  test("every unsafe shape names its reason", () => {
    const base = safeAgent("a");
    assert.equal(evaluateAgent(null, "a").reason, "agent-mismatch");
    assert.equal(evaluateAgent({ ...base, name: "b" }, "a").reason, "agent-mismatch");
    assert.equal(evaluateAgent({ ...base, permission: "x" }, "a").reason, "no-permission-rules");
    assert.match(
      evaluateAgent(
        {
          ...base,
          permission: [...base.permission, { permission: "edit", action: "allow", pattern: "*" }],
        },
        "a",
      ).reason,
      /^permission-not-denied:edit$/,
    );
    assert.equal(evaluateAgent({ ...base, tools: [] }, "a").reason, "no-tool-list");
    assert.equal(
      evaluateAgent({ ...base, tools: { write: true } }, "a").reason,
      "tool-enabled:write",
    );
  });
});

describe("the launcher modes", () => {
  test("a shell launcher gets the inline configuration through the forwarding list too", async () => {
    const { run, of } = runnerOf((call) => (call.kind === "run" ? okRun() : undefined), {
      launcher: SHELL_LAUNCHER,
      env: { PATH: "x" },
    });
    await ask(run);
    for (const call of [...of("agent"), ...of("run")]) {
      const names = call.env.WSLENV.split(":");
      assert.ok(names.includes("OPENCODE_CONFIG_CONTENT"), call.kind);
      assert.ok(names.includes("OPENCODE_DISABLE_PROJECT_CONFIG"), call.kind);
    }
  });

  test("a launcher that does not pass the variable on is refused before any request", async () => {
    const { run, of } = runnerOf(
      (call) => (call.kind === "agent" ? { stdout: "", status: 1 } : okRun()),
      { launcher: SHELL_LAUNCHER },
    );
    await assert.rejects(ask(run), { code: "advisor-unsafe" });
    assert.equal(of("run").length, 0);
  });
});

describe("the environment of the child", () => {
  const names = (env) => Object.keys(env).sort();

  test("drops credentials that have nothing to do with the model", () => {
    const env = childEnv({
      PATH: "/bin",
      HOME: "/home/u",
      HTTPS_PROXY: "http://proxy.example.invalid",
      OPENAI_API_KEY: "k1",
      ANTHROPIC_API_KEY: "k2",
      OPENROUTER_API_KEY: "k3",
      AI_SDK_LOG_WARNINGS: "1",
      AI_GATEWAY_API_KEY: "k4",
      OPENCODE_SERVER_PASSWORD: "k5",
      GITHUB_TOKEN: "x",
      GH_TOKEN: "x",
      GITLAB_API_KEY: "x",
      NPM_TOKEN: "x",
      AWS_ACCESS_KEY_ID: "x",
      AZURE_CLIENT_SECRET: "x",
      GOOGLE_APPLICATION_CREDENTIALS: "x",
      DOCKER_PASSWORD: "x",
      SSH_AUTH_SOCK: "x",
      SLACK_BOT_TOKEN: "x",
      STRIPE_API_KEY: "x",
      TWILIO_AUTH_TOKEN: "x",
      SENTRY_DSN: "x",
      MYAPP_TOKEN: "x",
      DB_PASSWORD: "x",
      DEPLOY_SECRET: "x",
      AI_ADVISOR_MODEL: "x",
    });
    assert.deepEqual(
      names(env).filter((name) => !name.startsWith("OPENCODE_DISABLE")),
      [
        "AI_GATEWAY_API_KEY",
        "AI_SDK_LOG_WARNINGS",
        "ANTHROPIC_API_KEY",
        "HOME",
        "HTTPS_PROXY",
        "OPENAI_API_KEY",
        "OPENCODE_SERVER_PASSWORD",
        "OPENROUTER_API_KEY",
        "PATH",
      ],
    );
  });

  test("keeps a variable that an allowed provider entry refers to", () => {
    const inline = { provider: { gateway: { options: { apiKey: "{env:GATEWAY_TOKEN}" } } } };
    const env = childEnv({ GATEWAY_TOKEN: "t", OTHER_TOKEN: "t" }, { inline });
    assert.equal(env.GATEWAY_TOKEN, "t");
    assert.equal("OTHER_TOKEN" in env, false);
  });

  test("handles names without regard to case, as Windows does", () => {
    const env = childEnv({
      github_token: "x",
      opencode_permission: "{}",
      Opencode_Config: "/x",
      node_options: "--x",
      opencode_disable_share: "0",
      Ai_Stats: "1",
      Path: "C:/x",
    });
    assert.deepEqual(
      names(env).filter((name) => !name.startsWith("OPENCODE_DISABLE")),
      ["Path"],
    );
    assert.equal(env.OPENCODE_DISABLE_SHARE, "1");
    assert.equal(
      Object.keys(env).filter((name) => /^opencode_disable_share$/i.test(name)).length,
      1,
    );
  });

  test("removes forwarding entries of dropped names in any case", () => {
    const env = childEnv(
      { WSLENV: "github_token/u:Keep/p:opencode_permission:AI_STATS" },
      { wsl: true },
    );
    const forwarded = env.WSLENV.split(":");
    assert.ok(forwarded.includes("Keep/p"));
    for (const name of ["github_token/u", "opencode_permission", "AI_STATS"]) {
      assert.equal(forwarded.includes(name), false, name);
    }
  });

  test("refuses an inline configuration that is too large for the environment block", () => {
    const inline = { provider: { big: { description: "x".repeat(MAX_INLINE_BYTES) } } };
    assert.throws(() => childEnv({}, { inline }), { code: "config-too-large" });
  });

  test("the runner reports the size problem before any process starts", async () => {
    const { run, calls } = runnerOf(() => undefined, {
      extraConfig: { provider: { big: { description: "x".repeat(MAX_INLINE_BYTES) } } },
    });
    await assert.rejects(ask(run), { code: "config-too-large" });
    assert.equal(calls.length, 0);
    const s = makeAdvisorRepo();
    repos.push(s);
    const result = await callModel(s.ctx(), {
      model: "vendor/model-1",
      prompt: "p",
      runModel: run,
    });
    assert.equal(result.code, "config-too-large");
  });
});

describe("the OpenCode session of the run", () => {
  test("is deleted afterwards with the same environment", async () => {
    const { run, of } = runnerOf((call) => (call.kind === "run" ? okRun() : undefined));
    const result = await ask(run);
    assert.deepEqual(result.session, { id: "ses_abcdef1234567890", deleted: true });
    const [request] = of("run");
    const [removal] = of("session-delete");
    assert.deepEqual(removal.tail, ["session", "delete", "ses_abcdef1234567890"]);
    assert.equal(removal.env.OPENCODE_CONFIG_CONTENT, request.env.OPENCODE_CONFIG_CONTENT);
  });

  test("a failed deletion is reported with the command that deletes it by hand", async () => {
    const { run } = runnerOf((call) => {
      if (call.kind === "run") return okRun();
      if (call.kind === "session-delete") return { stdout: "", status: 1 };
      return undefined;
    });
    const result = await ask(run);
    assert.deepEqual(result.session, {
      id: "ses_abcdef1234567890",
      deleted: false,
      reason: "opencode exited with code 1",
    });
    const s = makeAdvisorRepo();
    repos.push(s);
    const called = await callModel(s.ctx(), {
      model: "vendor/model-1",
      prompt: "p",
      runModel: async () => result,
    });
    assert.equal(called.session.deleted, false);
  });

  test("an id that does not look like a session id is never passed to a command", async () => {
    for (const id of ["s", "../x", "ses_x; rm -rf /", "ses_short"]) {
      const { run, of } = runnerOf((call) =>
        call.kind === "run"
          ? {
              stdout: [
                JSON.stringify({ type: "text", sessionID: id, part: { text: ANSWER } }),
              ].join("\n"),
            }
          : undefined,
      );
      const result = await ask(run);
      assert.equal(result.session, null, id);
      assert.equal(of("session-delete").length, 0, id);
    }
  });

  test("a failed model call still deletes the session and reports it", async () => {
    const { run, of } = runnerOf((call) =>
      call.kind === "run"
        ? { stdout: streamEvent("error", { error: { data: { message: "quota" } } }), status: 1 }
        : undefined,
    );
    await assert.rejects(ask(run), (error) => {
      assert.equal(error.code, "model-error");
      assert.deepEqual(error.session, { id: "ses_abcdef1234567890", deleted: true });
      return true;
    });
    assert.equal(of("session-delete").length, 1);
    const s = makeAdvisorRepo();
    repos.push(s);
    const failed = await callModel(s.ctx(), {
      model: "vendor/model-1",
      prompt: "p",
      runModel: run,
    });
    assert.equal(failed.session.deleted, true);
  });

  test("a timeout deletes the session that the partial output named", async () => {
    const { run, of } = runnerOf(
      (call) => {
        if (call.kind !== "run") return undefined;
        call.child.stdout.write(`${textLine("part")}\n`);
        return HANG;
      },
      { timeoutMs: 40 },
    );
    await assert.rejects(ask(run), (error) => {
      assert.equal(error.code, "timeout");
      assert.equal(error.session.deleted, true);
      return true;
    });
    assert.equal(of("session-delete").length, 1);
  });
});

describe("cleaning up after a helper command in WSL", () => {
  const folderKill = (call) => call.kind === "kill-folder";

  async function abortAfter(task, ms = 20) {
    const controller = new AbortController();
    const pending = task(controller.signal);
    setTimeout(() => controller.abort(), ms);
    return pending;
  }

  test("a stopped opencode debug config is killed by its working folder", async () => {
    const fake = fakeProcess(() => HANG);
    const found = await abortAfter((signal) =>
      discoverMcp(
        { env: {} },
        { launcher: WSL_LAUNCHER, spawnFn: fake.spawnFn, tmpRoot: scratch, signal },
      ),
    );
    assert.equal(found.ok, false);
    const [helper] = fake.calls;
    const [killer] = fake.calls.filter(folderKill);
    assert.ok(killer, "the Linux process must be stopped");
    assert.deepEqual(killer.args.slice(0, 5), ["-d", "Distro", "-e", "sh", "-c"]);
    assert.equal(killer.args.at(-2), "sh");
    assert.equal(killer.args.at(-1), toWslPath(helper.cwd));
    assert.deepEqual(readdirSync(scratch), []);
  });

  test("a stopped opencode models is handled the same way", async () => {
    const fake = fakeProcess(() => HANG);
    const listing = await abortAfter((signal) =>
      listAdvisorModels(
        { env: {} },
        { launcher: WSL_LAUNCHER, spawnFn: fake.spawnFn, tmpRoot: scratch, signal },
      ),
    );
    assert.equal(listing.known, null);
    const killer = fake.calls.find(folderKill);
    assert.equal(killer.args.at(-1), toWslPath(fake.calls[0].cwd));
  });

  test("a stopped tool-less check is handled the same way", async () => {
    const fake = fakeProcess((call) => (call.kind === "agent" ? HANG : undefined));
    const run = createOpenCodeRunner(
      { env: {} },
      { launcher: WSL_LAUNCHER, spawnFn: fake.spawnFn, tmpRoot: scratch },
    );
    await assert.rejects(
      abortAfter((signal) => ask(run, { signal })),
      { code: "aborted" },
    );
    assert.ok(fake.calls.find(folderKill));
    assert.equal(fake.calls.filter((call) => call.kind === "run").length, 0);
  });

  test("a native launcher starts no second process", async () => {
    const fake = fakeProcess(() => HANG);
    await abortAfter((signal) =>
      discoverMcp(
        { env: {} },
        { launcher: NATIVE_LAUNCHER, spawnFn: fake.spawnFn, tmpRoot: scratch, signal },
      ),
    );
    assert.equal(fake.calls.length, 1);
  });
});

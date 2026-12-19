import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_ADAPTER,
  resolveAdapter,
  selectAdapter,
} from "../../scripts/ai/lib/adapter/index.mjs";
import * as v1 from "../../scripts/ai/lib/adapter/v1.mjs";
import { classifyError } from "../../scripts/ai/lib/classify.mjs";
import {
  isLoopbackHost,
  resolveSettings,
  validateSettings,
} from "../../scripts/ai/lib/context.mjs";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { makeRepo } from "./helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

describe("OpenCode adapter selection", () => {
  test("the V1 adapter supports 1.x only", () => {
    assert.equal(v1.supports({ major: 1, minor: 18, patch: 3, raw: "1.18.3" }), true);
    assert.equal(v1.supports({ major: 2, minor: 0, patch: 1, raw: "2.0.1" }), false);
    assert.equal(v1.supports(null), false);
  });

  test("a supported version selects the V1 adapter", () => {
    const picked = resolveAdapter({ version: { major: 1, minor: 18, patch: 3, raw: "1.18.3" } });
    assert.equal(picked.ok, true);
    assert.equal(picked.adapter, DEFAULT_ADAPTER);
  });

  test("an unknown version falls back to the default adapter with a warning", () => {
    const picked = resolveAdapter({ version: null });
    assert.equal(picked.ok, true);
    assert.match(picked.warning, /unknown/);
  });

  test("an unsupported major version is refused and no upgrade is suggested", () => {
    const picked = resolveAdapter({ version: { major: 2, minor: 0, patch: 1, raw: "2.0.1" } });
    assert.equal(picked.ok, false);
    assert.match(picked.reason, /2\.0\.1 has no adapter/);
    assert.match(picked.reason, /Do not upgrade or downgrade/);
  });

  test("an explicit adapter override is honored and validated", () => {
    assert.equal(selectAdapter(null, "opencode-v1"), v1);
    assert.equal(selectAdapter(null, "opencode-v9"), null);
    assert.equal(resolveAdapter({ version: null, override: "nope" }).ok, false);
  });
});

describe("V1 event normalization", () => {
  test("the permission request of OpenCode 1.18.3 (permission.asked)", () => {
    const event = v1.normalizeEvent({
      type: "permission.asked",
      properties: {
        id: "per_1",
        sessionID: "ses_1",
        permission: "webfetch",
        patterns: ["https://example.invalid/fake"],
        always: ["*"],
        tool: { messageID: "msg_1", callID: "call_1" },
      },
    });
    assert.deepEqual(event, {
      kind: "permission",
      id: "per_1",
      sessionId: "ses_1",
      permission: "webfetch",
      patterns: ["https://example.invalid/fake"],
    });
  });

  test("the older permission.updated event maps to the same kind", () => {
    const event = v1.normalizeEvent({
      type: "permission.updated",
      properties: { id: "per_2", sessionID: "ses_1", type: "bash" },
    });
    assert.equal(event.kind, "permission");
    assert.equal(event.permission, "bash");
  });

  test("retry status carries the attempt and the message", () => {
    const event = v1.normalizeEvent({
      type: "session.status",
      properties: {
        sessionID: "ses_1",
        status: { type: "retry", attempt: 3, message: "rate limit", next: 1 },
      },
    });
    assert.deepEqual(event, {
      kind: "retry",
      sessionId: "ses_1",
      attempt: 3,
      message: "rate limit",
    });
  });

  test("busy, idle and session.idle", () => {
    const status = (type) => ({
      type: "session.status",
      properties: { sessionID: "ses_1", status: { type } },
    });
    assert.equal(v1.normalizeEvent(status("busy")).kind, "busy");
    assert.equal(v1.normalizeEvent(status("idle")).kind, "idle");
    assert.equal(
      v1.normalizeEvent({ type: "session.idle", properties: { sessionID: "ses_1" } }).kind,
      "idle",
    );
  });

  test("a provider error becomes a plain error that the classifier understands", () => {
    const event = v1.normalizeEvent({
      type: "session.error",
      properties: {
        sessionID: "ses_1",
        error: {
          name: "APIError",
          data: { message: "invalid key", statusCode: 401, isRetryable: false },
        },
      },
    });
    assert.equal(event.kind, "error");
    assert.equal(event.error.status, 401);
    assert.equal(event.error.retryable, false);
    assert.equal(classifyError(event.error).class, "auth");
  });

  test("an assistant message with a model and an error", () => {
    const event = v1.normalizeEvent({
      type: "message.updated",
      properties: {
        info: {
          role: "assistant",
          sessionID: "ses_1",
          providerID: "openai",
          modelID: "m",
          error: { name: "APIError", data: { message: "x", statusCode: 429 } },
        },
      },
    });
    assert.equal(event.kind, "assistant");
    assert.equal(event.providerID, "openai");
    assert.equal(classifyError(event.error).class, "rate_limit");
  });

  test("user messages, unknown events and heartbeats", () => {
    assert.equal(
      v1.normalizeEvent({ type: "message.updated", properties: { info: { role: "user" } } }).kind,
      "other",
    );
    assert.equal(v1.normalizeEvent({ type: "something.new", properties: {} }).kind, "other");
    assert.equal(v1.normalizeEvent({ type: "server.heartbeat", properties: {} }).kind, "heartbeat");
    assert.equal(v1.normalizeEvent(undefined).kind, "other");
  });

  test("a child session and a running tool", () => {
    assert.deepEqual(
      v1.normalizeEvent({
        type: "session.created",
        properties: { info: { id: "ses_c", parentID: "ses_p" } },
      }),
      { kind: "session-created", sessionId: "ses_c", parentId: "ses_p" },
    );
    const tool = v1.normalizeEvent({
      type: "message.part.updated",
      properties: {
        part: {
          type: "tool",
          tool: "task",
          sessionID: "ses_1",
          callID: "c1",
          state: { status: "running" },
        },
      },
    });
    assert.deepEqual(tool, {
      kind: "tool",
      sessionId: "ses_1",
      callId: "c1",
      tool: "task",
      status: "running",
    });
  });
});

describe("settings: mode and server binding", () => {
  test("loopback hosts are accepted, others are not", () => {
    for (const host of ["127.0.0.1", "127.1.2.3", "localhost", "::1"]) {
      assert.equal(isLoopbackHost(host), true, host);
    }
    for (const host of ["0.0.0.0", "192.168.1.5", "192.0.2.1", "", undefined]) {
      assert.equal(isLoopbackHost(host), false, String(host));
    }
  });

  test("the shipped defaults are lite and loopback", () => {
    const repo = makeRepo();
    repos.push(repo);
    const { settings } = resolveSettings(repo.ctx());
    assert.equal(settings.mode, "lite");
    assert.equal(settings.openCode.serverHostname, "127.0.0.1");
    assert.deepEqual(validateSettings(settings), { errors: [], warnings: [] });
  });

  test("AI_AGENT_MODE and AI_OPENCODE_SERVER_HOST come from the environment", () => {
    const repo = makeRepo();
    repos.push(repo);
    const { settings, sources } = resolveSettings(
      repo.ctx({ AI_AGENT_MODE: "supervised", AI_OPENCODE_SERVER_HOST: "0.0.0.0" }),
    );
    assert.equal(settings.mode, "supervised");
    assert.equal(sources.mode, "env AI_AGENT_MODE");
    const checked = validateSettings(settings);
    assert.equal(checked.errors.length, 0);
    assert.match(checked.warnings[0], /not a loopback address/);
  });

  test("an invalid mode is an error", () => {
    const checked = validateSettings({ mode: "turbo", openCode: { serverHostname: "127.0.0.1" } });
    assert.match(checked.errors[0], /mode "turbo" is invalid/);
  });
});

describe("lite and supervised modes in the command line", () => {
  function setup(env = {}, preflight = { ok: true, issues: [], warnings: [] }) {
    const repo = makeRepo();
    repos.push(repo);
    const calls = [];
    const supervisor = {
      interactiveRun: async (_ctx, opts) => {
        calls.push(["interactive", opts]);
        return 0;
      },
      runSupervised: async (_ctx, opts) => {
        calls.push(["supervised", opts]);
        return { status: "done", sessionId: "ses_x", switches: [], message: "done" };
      },
      resumeSession: async () => {
        calls.push(["resume"]);
        return { status: "done", sessionId: "ses_x", switches: [], message: "done" };
      },
    };
    const lines = [];
    const io = { out: (l) => lines.push(l), err: (l) => lines.push(l) };
    const deps = {
      loadSupervisor: async () => supervisor,
      resolveLauncher: () => ({ ok: false, reason: "no launcher in this test" }),
      preflight: async () => preflight,
      io,
    };
    const run = (args) =>
      runCli(["--root", repo.root, ...args], {
        io,
        env: { ...process.env, AI_AGENT_MODE: "", ...env },
        deps,
      });
    return { run, calls, lines, repo };
  }

  test("lite mode (default) starts the interactive session", async () => {
    const s = setup();
    assert.equal(await s.run(["run"]), 0);
    assert.deepEqual(
      s.calls.map((c) => c[0]),
      ["interactive"],
    );
  });

  test("an interactive run never writes the tracked root opencode.jsonc", async () => {
    const s = setup();
    assert.equal(await s.run(["run"]), 0);
    assert.equal(existsSync(join(s.repo.root, "opencode.jsonc")), false);
    assert.equal(existsSync(join(s.repo.root, ".opencode", "opencode.jsonc")), true);
    assert.equal(await s.run(["apply"]), 0);
    assert.equal(existsSync(join(s.repo.root, "opencode.jsonc")), true);
  });

  test("lite mode refuses supervised-only options and resume", async () => {
    const s = setup();
    assert.equal(await s.run(["run", "--prompt-file", "x.txt"]), 2);
    assert.equal(await s.run(["resume"]), 2);
    assert.equal(s.calls.length, 0);
  });

  test("AI_AGENT_MODE=supervised runs the supervisor with the prompt", async () => {
    const s = setup({ AI_AGENT_MODE: "supervised" });
    assert.equal(await s.run(["run", "--", "fix", "the", "bug"]), 0);
    assert.equal(s.calls[0][0], "supervised");
    assert.equal(s.calls[0][1].prompt, "fix the bug");
  });

  test("a failed preflight blocks the supervised run before the supervisor is loaded", async () => {
    const s = setup(
      { AI_AGENT_MODE: "supervised" },
      {
        ok: false,
        issues: [{ key: "run.preflight.missingTool", params: { tool: "git" } }],
        warnings: [],
      },
    );
    assert.equal(await s.run(["run", "--", "fix", "the", "bug"]), 2);
    assert.equal(s.calls.length, 0);
    assert.ok(s.lines.some((line) => /missing.*git/.test(line)));
  });

  test("a supervised run without a prompt is a usage error", async () => {
    const s = setup({ AI_AGENT_MODE: "supervised" });
    assert.equal(await s.run(["run"]), 2);
    assert.equal(s.calls.length, 0);
  });

  test("--supervised and the old --headless force supervision in lite mode", async () => {
    const s = setup();
    assert.equal(await s.run(["run", "--supervised", "--", "go"]), 0);
    assert.equal(await s.run(["run", "--headless", "--", "go"]), 0);
    assert.deepEqual(
      s.calls.map((c) => c[0]),
      ["supervised", "supervised"],
    );
  });

  test("--interactive forces lite even when the environment says supervised", async () => {
    const s = setup({ AI_AGENT_MODE: "supervised" });
    assert.equal(await s.run(["run", "--interactive"]), 0);
    assert.deepEqual(
      s.calls.map((c) => c[0]),
      ["interactive"],
    );
    assert.equal(await s.run(["run", "--interactive", "--supervised"]), 2);
  });

  test("resume needs the supervised mode", async () => {
    const lite = setup();
    assert.equal(await lite.run(["resume", "--supervised"]), 0);
    assert.deepEqual(
      lite.calls.map((c) => c[0]),
      ["resume"],
    );
    const supervised = setup({ AI_AGENT_MODE: "supervised" });
    assert.equal(await supervised.run(["resume"]), 0);
  });

  test("an escalation reaches the interactive run", async () => {
    const s = setup();
    assert.equal(await s.run(["run", "--escalate", "architect,security"]), 0);
    assert.deepEqual(s.calls[0][1].escalate, ["architect", "security"]);
  });

  test("status shows the mode and validate rejects an invalid mode", async () => {
    const s = setup();
    assert.equal(await s.run(["status"]), 0);
    assert.ok(s.lines.some((line) => line === "mode: lite"));
    const bad = setup({ AI_AGENT_MODE: "turbo" });
    assert.equal(await bad.run(["validate"]), 1);
    assert.ok(bad.lines.some((line) => /mode "turbo" is invalid/.test(line)));
  });
});

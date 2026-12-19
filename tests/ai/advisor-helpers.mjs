import { EventEmitter } from "node:events";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setOverride } from "../../scripts/ai/lib/config-store.mjs";
import { loadRegistry } from "../../scripts/ai/lib/registry.mjs";
import { fullModelId } from "../../scripts/ai/lib/router.mjs";
import { editJson, makeRepo } from "./helpers.mjs";

export const NATIVE_LAUNCHER = {
  ok: true,
  mode: "native",
  command: "opencode-test",
  prefix: [],
  shell: false,
  source: "opencode-test",
};

export const PINNED_ROLES = {
  orchestrator: "gpt-strong",
  architect: "claude-strong",
  planner: "gpt-strong",
  developer: "claude-standard",
  frontend: "claude-standard",
  backend: "gpt-standard",
  researcher: "claude-standard",
  reviewer: "gpt-strong",
  security: "claude-strong",
  qa: "gpt-standard",
  documentation: "gpt-economy",
  "git-manager": "gpt-economy",
  "openspec-manager": "gpt-standard",
  devops: "claude-standard",
};

export function makeAdvisorRepo({ enable = true, env = {} } = {}) {
  const repo = makeRepo();
  editJson(repo.root, ".opencode/profiles/hybrid.json", (profile) => {
    profile.roles = { ...PINNED_ROLES };
  });
  const registry = loadRegistry(repo.ctx());
  const aliasModels = Object.keys(registry.models.aliases).map((alias) =>
    fullModelId(registry, alias),
  );
  const advisorModel = `${registry.providers.providers.gpt.opencode}/advisor-test-model`;
  const known = new Set([...aliasModels, advisorModel, "other-vendor/some-model"]);
  const ctx = (extraEnv = {}) => repo.ctx({ ...env, ...extraEnv });
  if (enable) setOverride(ctx(), "advisor.enabled", true);
  return { repo, ctx, registry, known, advisorModel, root: repo.root, cleanup: repo.cleanup };
}

export function viewFor(by, rows) {
  return {
    enabled: true,
    statsEnabled: true,
    lockedBy: null,
    meta: {
      since: Date.UTC(2026, 10, 18),
      until: Date.UTC(2026, 11, 18),
      by,
      minSample: 5,
      records: 40,
      outcomes: 12,
      tasks: 10,
    },
    rows,
    totals: {},
    series: [],
    available: {},
  };
}

export function row(key, extra = {}) {
  return {
    key,
    tasks: 8,
    decided: 7,
    accepted: 5,
    rejected: 1,
    failed: 1,
    abandoned: 0,
    open: 1,
    mixed: 0,
    successRate: 71.4,
    status: "ok",
    tokens: {
      input: 1000,
      output: 400,
      reasoning: null,
      cacheRead: null,
      cacheWrite: null,
      total: 1400,
    },
    tokensPerTask: 175,
    tokensPerAccepted: 280,
    time: { meanMs: 3000, medianMs: 2800, perAcceptedMs: 4200 },
    retries: 2,
    retriesPerTask: 0.25,
    providerFailures: 0,
    switches: 0,
    tests: { passed: 3, failed: 1 },
    reviews: null,
    ...extra,
  };
}

export function recommendation(registry, extra = {}) {
  return {
    id: "rec-1",
    agent: "developer",
    current: { alias: "claude-standard", model: fullModelId(registry, "claude-standard") },
    proposed: { alias: "gpt-standard", model: fullModelId(registry, "gpt-standard") },
    reason: "higher success rate with fewer tokens",
    confidence: "medium",
    sample: { current: 12, candidate: 14, from: 1, to: 2, comparable: 26 },
    expected: {
      successDelta: 8.5,
      tokensSavedPercent: 21,
      timeSavedPercent: null,
      retriesDelta: -0.1,
    },
    unavailable: [],
    ...extra,
  };
}

export function makeDeps(setup, overrides = {}) {
  const calls = { runModel: [], listModels: 0, listAdvisorModels: 0 };
  const rows = [row("claude-sonnet-5-5"), row("gpt-6.1-terra")];
  const deps = {
    resolveLauncher: () => NATIVE_LAUNCHER,
    version: () => null,
    listModels: () => {
      calls.listModels += 1;
      return setup.known;
    },
    listAdvisorModels: async () => {
      calls.listAdvisorModels += 1;
      return { known: setup.known };
    },
    analytics: async (_ctx, opts) => viewFor(opts.by ?? "model", rows),
    recommend: async () => ({
      status: "ok",
      recommendations: [recommendation(setup.registry)],
      skipped: [],
    }),
    runModel: async (request) => {
      calls.runModel.push(request);
      return {
        text: JSON.stringify({ summary: "no change", changes: [] }),
        tokens: { input: 900, output: 80 },
        durationMs: 1500,
        provider: request.model.split("/")[0],
        modelId: request.model.split("/").slice(1).join("/"),
      };
    },
    ...overrides,
  };
  return { deps, calls };
}

export function readLocal(root) {
  return JSON.parse(readFileSync(join(root, ".opencode", "local.json"), "utf8"));
}

export function answerWith(changes, extra = {}) {
  return async (request) => ({
    text: JSON.stringify({ summary: "Proposed by the test model", changes, ...extra }),
    tokens: { input: 500, output: 60 },
    durationMs: 900,
    provider: request.model.split("/")[0],
    modelId: request.model.split("/").slice(1).join("/"),
  });
}

export const SHELL_LAUNCHER = {
  ok: true,
  mode: "shell",
  command: "C:\\Tools\\bin\\opencode.cmd",
  prefix: [],
  shell: true,
  source: "C:\\Tools\\bin\\opencode.cmd",
};

export const WSL_LAUNCHER = {
  ok: true,
  mode: "wsl",
  command: "wsl.exe",
  distro: "Distro",
  source: "settings",
};

export function safeAgent(name) {
  return {
    name,
    mode: "primary",
    permission: [
      { permission: "*", action: "allow", pattern: "*" },
      { permission: "doom_loop", action: "ask", pattern: "*" },
      { permission: "external_directory", pattern: "*", action: "ask" },
      { permission: "read", pattern: "*", action: "allow" },
      { permission: "read", pattern: "*.env", action: "ask" },
      { permission: "*", action: "deny", pattern: "*" },
      { permission: "*", action: "deny", pattern: "*" },
      { permission: "external_directory", pattern: "/data/tool-output/*", action: "allow" },
    ],
    tools: {
      invalid: false,
      question: false,
      bash: false,
      read: false,
      glob: false,
      grep: false,
      task: false,
      webfetch: false,
      todowrite: false,
      websearch: false,
      skill: false,
      apply_patch: false,
    },
    options: {},
    native: false,
  };
}

export const agentReply = (name) => ({ stdout: JSON.stringify(safeAgent(name), null, 2) });

export const HANG = Symbol("hang");

export function fakeProcess(respond = () => undefined) {
  const calls = [];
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
    const tail = args.includes("opencode") ? args.slice(args.indexOf("opencode") + 1) : args;
    const kind = args.includes("pkill")
      ? "kill-title"
      : args.includes("-c")
        ? "kill-folder"
        : tail[0] === "debug" && tail[1] === "agent"
          ? "agent"
          : tail[0] === "debug"
            ? "debug-config"
            : tail[0] === "session"
              ? "session-delete"
              : tail[0];
    const inline = options.env?.OPENCODE_CONFIG_CONTENT;
    const record = {
      kind,
      command,
      args,
      tail,
      options,
      env: options.env,
      cwd: options.cwd,
      cwdEntries:
        typeof options.cwd === "string" && existsSync(options.cwd)
          ? readdirSync(options.cwd)
          : null,
      config: inline ? JSON.parse(inline) : null,
      stdin: "",
      child,
    };
    calls.push(record);
    if (kind.startsWith("kill")) setImmediate(() => child.emit("close", 0));
    child.stdin.on("data", (chunk) => (record.stdin += chunk));
    child.stdin.on("end", () => {
      let out = respond(record);
      if (out === HANG) return;
      if (out === undefined) {
        if (kind === "agent") out = agentReply(tail[2]);
        else if (kind === "session-delete") out = { stdout: "" };
        else out = { stdout: "", status: 1 };
      }
      child.stdout.end(out.stdout ?? "");
      child.emit("close", out.status ?? 0);
    });
    return child;
  };
  const of = (kind) => calls.filter((call) => call.kind === kind);
  return { spawnFn, calls, of };
}

export const streamEvent = (type, extra = {}) =>
  JSON.stringify({ type, timestamp: 1, sessionID: "ses_abcdef1234567890", ...extra });
export const textLine = (text) => streamEvent("text", { part: { type: "text", text } });
export const finishLine = (tokens) =>
  streamEvent("step_finish", { part: { type: "step-finish", tokens } });

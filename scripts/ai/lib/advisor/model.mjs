import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { buildInvocation } from "../opencode.mjs";
import { recordUsage } from "../stats.mjs";
import { MODEL_PATTERN, fail, scrubMessage, splitModel } from "./common.mjs";

export const RUN_TIMEOUT_MS = 120000;
export const AGENT_NAME = "ai-advisor";
const MAX_OUTPUT_BYTES = 1024 * 1024;
const KILL_GRACE_MS = 3000;
const REMOVE_ATTEMPTS = 20;
const REMOVE_DELAY_MS = 500;
const RUN_MESSAGE = "Answer the request on stdin.";
const ADVISOR_PROMPT =
  "You review how AI models are assigned to agent roles. You have no tools and cannot read files or run commands. Answer with exactly one JSON object and nothing else.";
const TOKEN_KEYS = ["input", "output", "reasoning", "cacheRead", "cacheWrite"];

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function removeFolder(dir) {
  for (let attempt = 0; attempt < REMOVE_ATTEMPTS; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await pause(REMOVE_DELAY_MS);
    }
  }
}

export class RunError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

export function minimalConfig(extra = {}) {
  return {
    $schema: "https://opencode.ai/config.json",
    autoupdate: false,
    share: "disabled",
    snapshot: false,
    ...extra,
    default_agent: AGENT_NAME,
    agent: {
      [AGENT_NAME]: {
        description: "Answers with one JSON object. Has no tools.",
        mode: "primary",
        prompt: ADVISOR_PROMPT,
        tools: { "*": false },
        permission: { "*": "deny" },
      },
    },
    permission: { "*": "deny" },
  };
}

const INHERITED_CONFIG = [
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_CONTENT",
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_PERMISSION",
  "OPENCODE_TUI_CONFIG",
  "OPENCODE_TEST_MANAGED_CONFIG_DIR",
  "OPENCODE_TEST_HOME",
  "XDG_CONFIG_HOME",
  "NODE_OPTIONS",
  "NODE_PATH",
  "BUN_OPTIONS",
];
const FIXED_FLAGS = {
  OPENCODE_DISABLE_CLAUDE_CODE: "1",
  OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_DISABLE_SHARE: "1",
};

export function childEnv(env, { configHome, configDir, wsl = false } = {}) {
  const isManager = (name) => /^AI_(?!SDK_)/i.test(name);
  const dropped = (name) =>
    isManager(name) || INHERITED_CONFIG.includes(name.toUpperCase()) || name in FIXED_FLAGS;
  const out = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !dropped(name)) out[name] = value;
  }
  const added = { ...FIXED_FLAGS };
  const forwarded = Object.keys(FIXED_FLAGS);
  if (configHome) {
    added.XDG_CONFIG_HOME = configHome;
    forwarded.push("XDG_CONFIG_HOME/p");
  }
  if (configDir) {
    added.OPENCODE_CONFIG_DIR = configDir;
    forwarded.push("OPENCODE_CONFIG_DIR/p");
  }
  Object.assign(out, added);
  const key = Object.keys(out).find((name) => name.toUpperCase() === "WSLENV") ?? "WSLENV";
  const kept = String(out[key] ?? "")
    .split(":")
    .filter((item) => item && !dropped(item.split("/")[0]));
  const list = wsl ? [...kept, ...forwarded] : kept;
  if (list.length > 0) out[key] = list.join(":");
  else delete out[key];
  return out;
}

const finite = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

export function parseRunOutput(stdout) {
  const texts = [];
  const sums = {};
  let error = null;
  for (const line of String(stdout).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let event;
    try {
      event = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (event?.type === "text" && typeof event.part?.text === "string") {
      texts.push(event.part.text);
    } else if (event?.type === "step_finish" && event.part?.tokens) {
      const { tokens } = event.part;
      const found = {
        input: finite(tokens.input),
        output: finite(tokens.output),
        reasoning: finite(tokens.reasoning),
        cacheRead: finite(tokens.cache?.read),
        cacheWrite: finite(tokens.cache?.write),
      };
      for (const key of TOKEN_KEYS) {
        if (found[key] !== undefined) sums[key] = (sums[key] ?? 0) + found[key];
      }
    } else if (event?.type === "error") {
      const detail = event.error?.data?.message ?? event.error?.message ?? event.error?.name;
      error = typeof detail === "string" ? detail : "the model call failed";
    }
  }
  return {
    text: texts.join("\n"),
    tokens: Object.keys(sums).length > 0 ? sums : undefined,
    error,
  };
}

function stopRemote(launcher, marker, spawnFn) {
  if (launcher.mode !== "wsl") return Promise.resolve();
  const distro = launcher.distro ? ["-d", launcher.distro] : [];
  return new Promise((resolve) => {
    try {
      const killer = spawnFn(launcher.command, [...distro, "-e", "pkill", "-f", "--", marker], {
        stdio: "ignore",
        windowsHide: true,
      });
      const timer = setTimeout(resolve, KILL_GRACE_MS);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      killer.once("error", done);
      killer.once("close", done);
    } catch {
      resolve();
    }
  });
}

function execute(invocation, { prompt, signal, timeoutMs, env, spawnFn, onStop }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new RunError("aborted", "the request was cancelled"));
      return;
    }
    let child;
    try {
      child = spawnFn(invocation.command, invocation.args, {
        ...invocation.options,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      reject(new RunError("spawn-failed", error.message));
      return;
    }
    let stdout = "";
    let size = 0;
    let settled = false;
    let pending = null;
    let grace = null;
    let cleanup = Promise.resolve();
    const finish = (settle, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      signal?.removeEventListener("abort", onAbort);
      settle(value);
    };
    const stop = (error) => {
      if (pending) return;
      pending = error;
      child.kill();
      cleanup = Promise.resolve(onStop?.()).catch(() => {});
      grace = setTimeout(() => cleanup.then(() => finish(reject, pending)), KILL_GRACE_MS);
    };
    const timer = setTimeout(
      () => stop(new RunError("timeout", `no answer within ${Math.round(timeoutMs / 1000)} s`)),
      timeoutMs,
    );
    const onAbort = () => stop(new RunError("aborted", "the request was cancelled"));
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_OUTPUT_BYTES)
        stop(new RunError("output-too-large", "the output is too large"));
      else stdout += chunk;
    });
    child.stderr.on("data", () => {});
    child.stdin.on("error", () => {});
    child.once("error", (error) => finish(reject, new RunError("spawn-failed", error.message)));
    child.once("close", (status) => {
      if (pending) cleanup.then(() => finish(reject, pending));
      else finish(resolve, { status, stdout });
    });
    child.stdin.end(prompt);
  });
}

export function createOpenCodeRunner(
  ctx,
  {
    launcher,
    extraConfig = {},
    timeoutMs = RUN_TIMEOUT_MS,
    spawnFn = spawn,
    tmpRoot = tmpdir(),
  } = {},
) {
  return async ({ model, prompt, signal }) => {
    if (!MODEL_PATTERN.test(model)) throw new RunError("model-invalid", "the model id is invalid");
    if (!launcher?.ok) {
      throw new RunError("launcher-missing", launcher?.reason ?? "opencode was not found");
    }
    const dir = mkdtempSync(join(tmpRoot, "ai-advisor-"));
    try {
      const configHome = join(dir, "xdg-config");
      const configDir = join(dir, "opencode-config");
      mkdirSync(configHome);
      mkdirSync(configDir);
      writeFileSync(join(dir, "opencode.json"), JSON.stringify(minimalConfig(extraConfig)));
      const marker = `advisor-${randomBytes(4).toString("hex")}`;
      const args = [
        "run",
        "--format",
        "json",
        "-m",
        model,
        "--title",
        marker,
        "--agent",
        AGENT_NAME,
        RUN_MESSAGE,
      ];
      const started = performance.now();
      const raw = await execute(buildInvocation(launcher, args, { cwd: dir }), {
        prompt,
        signal,
        timeoutMs,
        env: childEnv(ctx.env, { configHome, configDir, wsl: launcher.mode === "wsl" }),
        spawnFn,
        onStop: () => stopRemote(launcher, marker, spawnFn),
      });
      const durationMs = Math.round(performance.now() - started);
      const parsed = parseRunOutput(raw.stdout);
      if (parsed.error) throw new RunError("model-error", parsed.error);
      if (raw.status !== 0)
        throw new RunError("model-error", `opencode exited with code ${raw.status}`);
      if (parsed.text.trim() === "")
        throw new RunError("empty-answer", "the model returned no text");
      const { provider, modelId } = splitModel(model);
      return { text: parsed.text, tokens: parsed.tokens, durationMs, provider, modelId };
    } finally {
      await removeFolder(dir);
    }
  };
}

const FAILURE_CODES = { timeout: "timeout", aborted: "aborted" };

export async function callModel(ctx, { model, prompt, signal, runModel }) {
  let result;
  try {
    result = await runModel({ model, prompt, signal });
  } catch (error) {
    const code = FAILURE_CODES[error?.code] ?? "model-failed";
    const message = scrubMessage(error?.message);
    return fail(code, message || "the model call failed", { model });
  }
  if (typeof result?.text !== "string") {
    return fail("model-failed", "the model returned no text", { model });
  }
  const parts = splitModel(model);
  const usage = await recordUsage(ctx, {
    kind: "advisor",
    provider: result.provider ?? parts.provider,
    model: result.modelId ?? parts.modelId,
    agent: AGENT_NAME,
    tokens: result.tokens,
    durationMs: result.durationMs,
  });
  return {
    ok: true,
    text: result.text,
    tokens: result.tokens ?? null,
    durationMs: typeof result.durationMs === "number" ? result.durationMs : null,
    usage: usage.recorded ? { recorded: true } : { recorded: false, reason: usage.reason },
  };
}

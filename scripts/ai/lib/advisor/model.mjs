import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import { buildInvocation } from "../opencode.mjs";
import { recordUsage } from "../stats.mjs";
import { MODEL_PATTERN, fail, scrubMessage, splitModel } from "./common.mjs";
import { AGENT_NAME, childEnv, forwardsEnvironment, minimalConfig } from "./environment.mjs";
import { RunError, execute, stopRemote, stopRemoteByDir, withTempFolder } from "./process.mjs";
import { confirmToolless } from "./safety.mjs";

export { AGENT_NAME, RunError, childEnv, minimalConfig };
export const RUN_TIMEOUT_MS = 120000;
export const EARLY_STOP_MS = 10000;
export const EARLY_KILL_WAITS_MS = [0, 1000, 1000];
const RUN_MESSAGE = "Answer the request on stdin.";
const TOKEN_KEYS = ["input", "output", "reasoning", "cacheRead", "cacheWrite"];

const finite = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

const SESSION_ID = /^ses_[A-Za-z0-9]{8,64}$/;
const TOOL_EVENT = /^(?:tool|permission)/i;

function isToolEvent(event) {
  if (typeof event?.type === "string" && TOOL_EVENT.test(event.type)) return true;
  const partType = event?.part?.type;
  return partType === "tool" || partType === "tool-invocation" || partType === "tool-call";
}

export function parseRunOutput(stdout) {
  const texts = [];
  const sums = {};
  let error = null;
  let sessionId = null;
  let toolEvents = 0;
  for (const line of String(stdout).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let event;
    try {
      event = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (sessionId === null && SESSION_ID.test(String(event?.sessionID ?? ""))) {
      sessionId = event.sessionID;
    }
    if (isToolEvent(event)) toolEvents += 1;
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
    sessionId,
    toolEvents,
  };
}

const SESSION_TIMEOUT_MS = 30000;

async function deleteSession({ launcher, dir, env, id, spawnFn }) {
  if (!id) return null;
  try {
    const raw = await execute(buildInvocation(launcher, ["session", "delete", id], { cwd: dir }), {
      timeoutMs: SESSION_TIMEOUT_MS,
      env,
      spawnFn,
      onStop: () => stopRemoteByDir(launcher, dir, spawnFn),
    });
    return raw.status === 0
      ? { id, deleted: true }
      : { id, deleted: false, reason: `opencode exited with code ${raw.status}` };
  } catch (error) {
    return { id, deleted: false, reason: scrubMessage(error.message) };
  }
}

export function createOpenCodeRunner(
  ctx,
  {
    launcher,
    extraConfig = {},
    mcp = null,
    timeoutMs = RUN_TIMEOUT_MS,
    spawnFn = spawn,
    tmpRoot = tmpdir(),
    earlyStopMs = EARLY_STOP_MS,
    earlyKillWaitsMs = EARLY_KILL_WAITS_MS,
  } = {},
) {
  return async ({ model, prompt, signal }) => {
    if (!MODEL_PATTERN.test(model)) throw new RunError("model-invalid", "the model id is invalid");
    if (!launcher?.ok) {
      throw new RunError("launcher-missing", launcher?.reason ?? "opencode was not found");
    }
    return withTempFolder(tmpRoot, async (dir) => {
      const marker = `advisor-${randomBytes(4).toString("hex")}`;
      const agent = `${AGENT_NAME}-${randomBytes(4).toString("hex")}`;
      const inline = minimalConfig(extraConfig, { agent, mcp });
      const env = childEnv(ctx.env, { inline, wsl: forwardsEnvironment(launcher) });
      const safe = await confirmToolless({ launcher, dir, env, agent, spawnFn, signal });
      if (!safe.ok) throw new RunError("advisor-unsafe", safe.reason);
      const args = [
        "run",
        "--format",
        "json",
        "-m",
        model,
        "--title",
        marker,
        "--agent",
        agent,
        RUN_MESSAGE,
      ];
      const started = performance.now();
      let raw;
      try {
        raw = await execute(buildInvocation(launcher, args, { cwd: dir }), {
          prompt,
          signal,
          timeoutMs,
          env,
          spawnFn,
          onStop: () =>
            stopRemote(
              launcher,
              marker,
              spawnFn,
              performance.now() - started < earlyStopMs ? earlyKillWaitsMs : [0],
            ),
        });
      } catch (error) {
        const known = parseRunOutput(error.stdout ?? "");
        error.session = await deleteSession({ launcher, dir, env, id: known.sessionId, spawnFn });
        throw error;
      }
      const durationMs = Math.round(performance.now() - started);
      const parsed = parseRunOutput(raw.stdout);
      const session = await deleteSession({ launcher, dir, env, id: parsed.sessionId, spawnFn });
      const refuse = (code, message) => Object.assign(new RunError(code, message), { session });
      if (parsed.toolEvents > 0) {
        throw refuse("advisor-unsafe", "a tool or permission event appeared in the run");
      }
      if (parsed.error) throw refuse("model-error", parsed.error);
      if (raw.status !== 0) throw refuse("model-error", `opencode exited with code ${raw.status}`);
      if (parsed.text.trim() === "") throw refuse("empty-answer", "the model returned no text");
      const { provider, modelId } = splitModel(model);
      return { text: parsed.text, tokens: parsed.tokens, durationMs, provider, modelId, session };
    });
  };
}

const FAILURE_CODES = {
  timeout: "timeout",
  aborted: "aborted",
  "advisor-unsafe": "advisor-unsafe",
  "config-too-large": "config-too-large",
};

export async function callModel(ctx, { model, prompt, signal, runModel }) {
  let result;
  try {
    result = await runModel({ model, prompt, signal });
  } catch (error) {
    const code = FAILURE_CODES[error?.code] ?? "model-failed";
    const message = scrubMessage(error?.message);
    return fail(code, message || "the model call failed", {
      model,
      ...(error?.session ? { session: error.session } : {}),
    });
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
    session: result.session ?? null,
    usage: usage.recorded ? { recorded: true } : { recorded: false, reason: usage.reason },
  };
}

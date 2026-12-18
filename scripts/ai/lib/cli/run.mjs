import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { applyConfiguration } from "../apply.mjs";
import { resolveSettings } from "../context.mjs";
import { checkVersionGate } from "../doctor.mjs";
import { parsePositiveInt } from "./args.mjs";

export const EXIT_BY_STATUS = { done: 0, paused: 3, failed: 1, stopped: 4 };

const usageError = (message) => ({
  code: 2,
  data: { ok: false, error: message },
  lines: [`error: ${message}`],
});

export function formatRunResult(result) {
  const switches = Array.isArray(result.switches) ? result.switches.length : (result.switches ?? 0);
  const lines = [`result: ${result.status}`];
  if (result.sessionId) lines.push(`session: ${result.sessionId}`);
  if (result.effectiveProfile) lines.push(`effective profile: ${result.effectiveProfile}`);
  lines.push(`switches: ${switches}`);
  if (result.message) lines.push(result.message);
  return lines;
}

function toExit(result) {
  return { code: EXIT_BY_STATUS[result.status] ?? 1, data: result, lines: formatRunResult(result) };
}

function readPrompt({ flags, rest }) {
  const words = rest.join(" ").trim();
  if (flags["prompt-file"]) {
    if (words) return { error: "give the prompt as words or with --prompt-file, not both" };
    const path = resolve(flags["prompt-file"]);
    if (!existsSync(path)) return { error: `prompt file not found: ${flags["prompt-file"]}` };
    const text = readFileSync(path, "utf8")
      .replace(/^\uFEFF/, "")
      .trim();
    return text ? { text, path } : { error: "the prompt file is empty" };
  }
  return words
    ? { text: words }
    : { error: "headless run needs a prompt: words after -- or --prompt-file" };
}

export async function runCommand(ctx, parsed, deps) {
  const { flags, rest, positionals } = parsed;
  if (positionals.length > 0) {
    return usageError(`unexpected argument "${positionals[0]}"; put the prompt after --`);
  }
  const stall = parsePositiveInt(flags["stall-seconds"], "stall-seconds");
  if (stall.error) return usageError(stall.error);
  const escalate = flags.escalate
    ? flags.escalate
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    : [];

  if (flags.interactive && (flags.supervised || flags.headless)) {
    return usageError("--interactive cannot be combined with --supervised or --headless");
  }
  const { settings } = resolveSettings(ctx);
  const supervised = flags.interactive
    ? false
    : Boolean(flags.supervised || flags.headless || settings.mode === "supervised");

  if (!supervised) {
    if (flags["prompt-file"]) {
      return usageError(
        "--prompt-file needs supervised mode (AI_AGENT_MODE=supervised or --supervised)",
      );
    }
    const gate = checkVersionGate(ctx, { live: false, deps });
    if (!gate.ok) return usageError(gate.message);
    const applied = await applyConfiguration(ctx, { escalate, writeRoot: false });
    if (!applied.ok) {
      return {
        code: 1,
        data: { ok: false, errors: applied.errors },
        lines: applied.errors.map((message) => `error: ${message}`),
      };
    }
    const supervisor = await deps.loadSupervisor();
    const args = flags.session ? ["-s", flags.session, ...rest] : rest;
    const code = await supervisor.interactiveRun(ctx, {
      role: flags.role,
      args,
      escalate,
      io: deps.io,
    });
    const exit = Number.isInteger(code) ? code : 0;
    return { code: exit, data: { mode: "interactive", exitCode: exit }, lines: [] };
  }

  const prompt = readPrompt({ flags, rest });
  if (prompt.error) return usageError(prompt.error);
  const supervisor = await deps.loadSupervisor();
  const result = await supervisor.runSupervised(ctx, {
    role: flags.role,
    prompt: prompt.text,
    promptFile: prompt.path,
    sessionId: flags.session,
    taskId: flags.task,
    cycle: flags.cycle,
    escalate,
    io: deps.io,
    stallSeconds: stall.value,
  });
  return toExit(result);
}

export async function resumeCommand(ctx, parsed, deps) {
  const stall = parsePositiveInt(parsed.flags["stall-seconds"], "stall-seconds");
  if (stall.error) return usageError(stall.error);
  const { settings } = resolveSettings(ctx);
  if (!parsed.flags.supervised && settings.mode !== "supervised") {
    return usageError("resume needs supervised mode (AI_AGENT_MODE=supervised or --supervised)");
  }
  const supervisor = await deps.loadSupervisor();
  const result = await supervisor.resumeSession(ctx, { io: deps.io, stallSeconds: stall.value });
  return toExit(result);
}

export async function markCommand(ctx, parsed, deps) {
  const [id] = parsed.positionals;
  if (!id) return usageError("mark needs a step id");
  const supervisor = await deps.loadSupervisor();
  await supervisor.markStep(ctx, id, parsed.flags.note);
  return { code: 0, data: { id, marked: true }, lines: [`marked: ${id}`] };
}

export async function markedCommand(ctx, parsed, deps) {
  const [id] = parsed.positionals;
  if (!id) return usageError("marked needs a step id");
  const supervisor = await deps.loadSupervisor();
  const marked = Boolean(await supervisor.isMarked(ctx, id));
  return {
    code: marked ? 0 : 1,
    data: { id, marked },
    lines: [marked ? `marked: ${id}` : `not marked: ${id}`],
  };
}

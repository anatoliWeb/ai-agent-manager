import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { applyConfiguration } from "../apply.mjs";
import { resolveSettings } from "../context.mjs";
import { checkVersionGate } from "../doctor.mjs";
import { translator } from "../i18n/index.mjs";
import { english, known } from "../i18n/localized.mjs";
import { parsePositiveInt } from "./args.mjs";
import { failure, localizeParseError } from "./format.mjs";

export const EXIT_BY_STATUS = { done: 0, paused: 3, failed: 1, stopped: 4 };

function preflightLines(report, t) {
  const lines = report.ok ? [t("run.preflight.passed")] : [t("run.preflight.failed")];
  for (const warning of report.warnings ?? []) {
    lines.push(`warning: ${t(warning.key, warning.params)}`);
  }
  for (const issue of report.issues ?? []) {
    lines.push(`error: ${t(issue.key, issue.params)}`);
  }
  return lines;
}

const gateFailure = (t, gate) => ({
  code: 2,
  data: { ok: false, error: gate.message },
  lines: [`error: ${gate.render(t)}`],
});

const parseFailure = (t, message) => ({
  code: 2,
  data: { ok: false, error: message },
  lines: [`error: ${localizeParseError(t, message)}`],
});

export function formatRunResult(result, t = english) {
  const switches = Array.isArray(result.switches) ? result.switches.length : (result.switches ?? 0);
  const lines = [t("run.result", { status: result.status })];
  if (result.sessionId) lines.push(t("run.session", { id: result.sessionId }));
  if (result.effectiveProfile) {
    lines.push(t("common.profile.effective", { name: result.effectiveProfile }));
  }
  lines.push(t("run.switches", { count: switches }));
  if (result.message) lines.push(result.render ? result.render(t) : known(t, result.message));
  return lines;
}

function toExit(result, t) {
  return {
    code: EXIT_BY_STATUS[result.status] ?? 1,
    data: result,
    lines: formatRunResult(result, t),
  };
}

function readPrompt({ flags, rest }) {
  const words = rest.join(" ").trim();
  if (flags["prompt-file"]) {
    if (words) return { error: ["run.err.promptBoth"] };
    const path = resolve(flags["prompt-file"]);
    if (!existsSync(path)) {
      return { error: ["run.err.promptFileMissing", { file: flags["prompt-file"] }] };
    }
    const text = readFileSync(path, "utf8")
      .replace(/^\uFEFF/, "")
      .trim();
    return text ? { text, path } : { error: ["run.err.promptFileEmpty"] };
  }
  return words ? { text: words } : { error: ["run.err.promptNeeded"] };
}

export async function runCommand(ctx, parsed, deps) {
  const t = translator(ctx);
  const { flags, rest, positionals } = parsed;
  if (positionals.length > 0) {
    return failure(t, "run.err.unexpectedArg", { arg: positionals[0] });
  }
  const stall = parsePositiveInt(flags["stall-seconds"], "stall-seconds");
  if (stall.error) return parseFailure(t, stall.error);
  const escalate = flags.escalate
    ? flags.escalate
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    : [];

  if (flags.interactive && (flags.supervised || flags.headless)) {
    return failure(t, "run.err.interactiveConflict");
  }
  const { settings } = resolveSettings(ctx);
  const supervised = flags.interactive
    ? false
    : Boolean(flags.supervised || flags.headless || settings.mode === "supervised");

  if (!supervised) {
    if (flags["prompt-file"]) return failure(t, "run.err.promptFileNeedsSupervised");
    const gate = checkVersionGate(ctx, { live: true, deps });
    if (!gate.ok) return gateFailure(t, gate);
    const applied = await applyConfiguration(ctx, { escalate, writeRoot: false });
    if (!applied.ok) {
      return {
        code: 1,
        data: { ok: false, errors: applied.errors },
        lines: applied.errors.map((message) => `error: ${known(t, message)}`),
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
  if (prompt.error) return failure(t, ...prompt.error);
  const preflight = await deps.preflight(ctx, { role: flags.role });
  if (!preflight.ok) {
    return {
      code: 2,
      data: { ok: false, preflight },
      lines: preflightLines(preflight, t),
    };
  }
  for (const line of preflightLines(preflight, t)) deps.io.err(line);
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
  return toExit(result, t);
}

export async function preflightCommand(ctx, parsed, deps) {
  const report = await deps.preflight(ctx, { role: parsed.flags.role });
  return {
    code: report.ok ? 0 : 2,
    data: report,
    lines: preflightLines(report, translator(ctx)),
  };
}

export async function resumeCommand(ctx, parsed, deps) {
  const t = translator(ctx);
  const stall = parsePositiveInt(parsed.flags["stall-seconds"], "stall-seconds");
  if (stall.error) return parseFailure(t, stall.error);
  const { settings } = resolveSettings(ctx);
  if (!parsed.flags.supervised && settings.mode !== "supervised") {
    return failure(t, "run.err.resumeNeedsSupervised");
  }
  const preflight = await deps.preflight(ctx, {});
  if (!preflight.ok) {
    return {
      code: 2,
      data: { ok: false, preflight },
      lines: preflightLines(preflight, t),
    };
  }
  for (const line of preflightLines(preflight, t)) deps.io.err(line);
  const supervisor = await deps.loadSupervisor();
  const result = await supervisor.resumeSession(ctx, { io: deps.io, stallSeconds: stall.value });
  return toExit(result, t);
}

export async function markCommand(ctx, parsed, deps) {
  const t = translator(ctx);
  const [id] = parsed.positionals;
  if (!id) return failure(t, "run.err.markNeedsId");
  const supervisor = await deps.loadSupervisor();
  await supervisor.markStep(ctx, id, parsed.flags.note);
  return { code: 0, data: { id, marked: true }, lines: [t("run.marked", { id })] };
}

export async function markedCommand(ctx, parsed, deps) {
  const t = translator(ctx);
  const [id] = parsed.positionals;
  if (!id) return failure(t, "run.err.markedNeedsId");
  const supervisor = await deps.loadSupervisor();
  const marked = Boolean(await supervisor.isMarked(ctx, id));
  return {
    code: marked ? 0 : 1,
    data: { id, marked },
    lines: [t(marked ? "run.marked" : "run.notMarked", { id })],
  };
}

import {
  CLASSES,
  gitStatus,
  planUntrack,
  untrackFiles,
  verifyPinnedSource,
} from "../git-integration.mjs";
import { translator } from "../i18n/index.mjs";
import { failure } from "../install-from.mjs";
import { usageFailure } from "./lifecycle.mjs";

const STATES = ["tracked", "modified", "untracked", "ignored"];

function statusLines(t, status) {
  const lines = [
    status.mode ? t("git.status.mode", { mode: status.mode }) : t("git.status.noLock"),
  ];
  for (const name of CLASSES) {
    const files = status.files.filter((file) => file.class === name);
    if (files.length === 0) continue;
    lines.push(t(`git.status.class.${name}`, { count: files.length }));
    for (const file of files) {
      lines.push(`  ${t(`git.state.${file.state}`).padEnd(10)} ${file.path}`);
    }
  }
  if (status.files.length === 0) {
    lines.push(t("git.status.none"));
    return lines;
  }
  const states = STATES.filter((state) => status.states[state])
    .map((state) => `${t(`git.state.${state}`)} ${status.states[state]}`)
    .join(", ");
  lines.push(t("git.status.summary", { total: status.files.length, states }));
  return lines;
}

function planLines(t, plan) {
  const lines = [t("git.untrack.title", { count: plan.targets.length })];
  for (const file of plan.targets) lines.push(t("git.untrack.file", { path: file.path }));
  for (const path of plan.keptTracked) lines.push(t("git.untrack.keptTracked", { path }));
  lines.push(t("git.untrack.keeps"));
  return lines;
}

function untrackCommand(ctx, t, { yes, from }) {
  const plan = planUntrack(ctx);
  const data = {
    ok: false,
    dryRun: !yes,
    mode: plan.mode,
    untrack: plan.targets.map(({ path, class: kind }) => ({ path, class: kind })),
    keptTracked: plan.keptTracked,
    problems: plan.problems.map((problem) => problem.message),
  };
  if (plan.mode === "submodule") {
    return { code: 0, data: { ...data, ok: true }, lines: [t("git.untrack.submoduleMode")] };
  }
  if (plan.problems.length > 0) {
    const reasons = plan.problems.map((problem) =>
      t("git.untrack.refused", { reason: problem.localize(t) }),
    );
    return { code: 2, data, lines: [...planLines(t, plan), ...reasons] };
  }
  if (plan.mode === "pinned" && plan.targets.length === 0) {
    return { code: 0, data: { ...data, ok: true }, lines: [t("git.untrack.nothing")] };
  }
  const lines = planLines(t, plan);
  if (!yes) return { code: 2, data, lines: [...lines, t("git.untrack.dryRun")] };

  const verified = verifyPinnedSource(ctx, { from });
  if (!verified.ok) {
    const details = verified.details.split(/\r?\n/).map((line) => `  ${line}`);
    return {
      code: 1,
      data: { ...data, verified: false },
      lines: [t("git.untrack.verifyFailed"), ...details],
    };
  }
  const done = untrackFiles(ctx, plan);
  return {
    code: 0,
    data: { ...data, ok: true, verified: true, backup: done.backup, gitMode: "pinned" },
    lines: [
      t("git.untrack.verified"),
      t("git.untrack.done", { count: plan.targets.length }),
      t("git.untrack.backup", { path: done.backup }),
      t("git.untrack.lock"),
      t("git.untrack.ignore", { action: t(`install.action.${done.ignoreBlock.action}`) }),
      t("git.untrack.notCommitted"),
    ],
  };
}

export function gitCommand(ctx, parsed) {
  const t = translator(ctx);
  const [action] = parsed.positionals;
  try {
    if (action === "status") {
      const status = gitStatus(ctx);
      return { code: 0, data: status, lines: statusLines(t, status) };
    }
    if (action === "untrack") {
      return untrackCommand(ctx, t, { yes: Boolean(parsed.flags.yes), from: parsed.flags.from });
    }
    throw failure("git.err.action", { action });
  } catch (error) {
    return usageFailure(error, t);
  }
}

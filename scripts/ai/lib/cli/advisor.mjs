import {
  applyProposal,
  createDeterministicProposal,
  getProposal,
  listProposals,
  previewProposal,
  rejectProposal,
  rollbackProposal,
  runAdvisor,
} from "../advisor/index.mjs";
import { translate, translator } from "../i18n/index.mjs";
import { formatDuration, table } from "./format.mjs";

const ACTIONS = [
  "analyze",
  "recommend",
  "propose",
  "list",
  "show",
  "preview",
  "apply",
  "reject",
  "rollback",
];
const NEEDS_ID = ["show", "preview", "apply", "reject", "rollback"];
const EXIT_ONE = [
  "validation-failed",
  "apply-failed",
  "advisor-unsafe",
  "environment-unavailable",
  "model-failed",
  "timeout",
  "aborted",
  "invalid-answer",
];

const present = (value, t) =>
  value === null || value === undefined ? t("advisor.unavailable") : value;

function tokensText(tokens, t) {
  if (!tokens) return t("advisor.unavailable");
  const parts = ["input", "output", "reasoning"]
    .filter((key) => typeof tokens[key] === "number")
    .map((key) => `${key} ${tokens[key]}`);
  return parts.length > 0 ? parts.join(", ") : t("advisor.unavailable");
}

function usageLine(result, t) {
  if (!result.usage) return [];
  const time =
    typeof result.durationMs === "number"
      ? formatDuration(result.durationMs)
      : t("advisor.unavailable");
  if (result.usage.recorded) {
    return [t("advisor.usage.recorded", { tokens: tokensText(result.tokens, t), time })];
  }
  return [
    result.usage.reason === "disabled"
      ? t("advisor.usage.statsOff")
      : t("advisor.usage.notRecorded", { reason: result.usage.reason ?? "?" }),
  ];
}

function problemText(t, code) {
  const key = `advisor.problem.${code}`;
  const text = t(key);
  return text === key ? code : text;
}

function environmentLines(t, environment) {
  if (!environment) return [];
  const lines = [];
  for (const item of environment.skippedProviders ?? []) {
    const key = `advisor.environment.reason.${item.reason}`;
    const text = t(key);
    lines.push(
      t("advisor.environment.skipped", {
        name: item.name,
        field: item.field || "-",
        reason: text === key ? item.reason : text,
      }),
    );
  }
  if ((environment.mcpDisabled ?? []).length > 0) {
    lines.push(t("advisor.environment.mcpDisabled", { names: environment.mcpDisabled.join(", ") }));
  }
  return lines;
}

function sessionLines(t, session) {
  if (!session || session.deleted !== false) return [];
  return [t("advisor.session.notDeleted", { id: session.id, reason: session.reason ?? "?" })];
}

function rejectedLines(t, rejected = []) {
  if (rejected.length === 0) return [];
  return [
    t("advisor.rejected.title", { count: rejected.length }),
    ...rejected.map((item) =>
      t("advisor.rejected.item", {
        index: item.index + 1,
        item: [item.type, item.role, item.to].filter(Boolean).join(" ") || "-",
        reason: problemText(t, item.code),
      }),
    ),
  ];
}

function aliasText(side) {
  return side.model ? `${side.alias} (${side.model})` : String(side.alias);
}

function expectedLines(t, expected) {
  if (!expected) return [];
  if (expected.source === "model") {
    return [t("advisor.expected.model", { text: expected.text })];
  }
  const figure = (value, unit) =>
    typeof value === "number" ? `${value}${unit}` : t("advisor.unavailable");
  return [
    t("advisor.expected.analytics", {
      success: figure(expected.successDelta, " pp"),
      tokens: figure(expected.tokensSavedPercent, "%"),
      time: figure(expected.timeSavedPercent, "%"),
      retries: figure(expected.retriesDelta, ""),
      confidence: expected.confidence ?? t("advisor.unavailable"),
      current: present(expected.sample?.current, t),
      candidate: present(expected.sample?.candidate, t),
    }),
  ];
}

function previewLines(t, preview) {
  const lines = [t("advisor.preview.title", { id: preview.id, status: preview.status })];
  if (preview.summary) lines.push(t("advisor.preview.summary", { summary: preview.summary }));
  for (const change of preview.changes) {
    lines.push(`  ${change.role}: ${aliasText(change.from)} -> ${aliasText(change.to)}`);
    if (change.reason) lines.push(t("advisor.preview.reason", { reason: change.reason }));
    lines.push(...expectedLines(t, change.expected).map((line) => `    ${line}`));
    for (const problem of change.problems ?? []) {
      lines.push(`    ! ${problemText(t, problem)}`);
    }
  }
  lines.push(t("advisor.preview.affects", { roles: preview.affects.join(", ") }));
  if (preview.verified === false) lines.push(t("advisor.preview.unverified"));
  if (preview.envOverride) {
    lines.push(t("advisor.preview.envOverride", { variable: preview.envOverride }));
  }
  return lines;
}

function rollbackPreviewLines(t, preview) {
  return [
    t("advisor.rollback.title", { id: preview.id }),
    ...preview.changes.map((change) =>
      change.restore === null
        ? t("advisor.rollback.clear", { role: change.role, current: change.current })
        : `  ${change.role}: ${change.current} -> ${change.restore}`,
    ),
  ];
}

function refusal(t, result) {
  const lines = [];
  const { code } = result;
  const params = {
    detail: "",
    ...result,
    error: result.error ?? "",
    reason: reasonText(t, result.reason),
    agents: result.activity?.agents ?? 0,
    session: result.activity?.session ? t("advisor.yes") : t("advisor.no"),
  };
  const key =
    code === "stats-disabled" && result.lock ? "advisor.code.locked" : `advisor.code.${code}`;
  const message = t(key, params);
  lines.push(message === key ? params.error || code : message);
  if (code === "needs-confirmation" && result.preview) {
    const { preview } = result;
    lines.unshift(
      ...(preview.kind === "rollback"
        ? rollbackPreviewLines(t, preview)
        : previewLines(t, preview)),
    );
  }
  if (code === "active-agents" && result.preview) lines.unshift(...previewLines(t, result.preview));
  for (const item of result.problems ?? []) {
    lines.push(`  ${item.role ?? "-"} -> ${item.to ?? "-"}: ${problemText(t, item.problem)}`);
  }
  for (const item of result.changed ?? []) {
    lines.push(
      t("advisor.problem.changedRole", {
        role: item.role,
        expected: item.expected,
        current: item.current ?? t("advisor.none"),
      }),
    );
  }
  if (code === "validation-failed" || code === "apply-failed") {
    lines.push(...(result.errors ?? []).map((error) => t("advisor.error.line", { error })));
    if (result.restore && result.restore.restored === false) {
      lines.push(t("advisor.restore.failed", { errors: result.restore.errors.join("; ") }));
    }
  }
  if (code === "invalid-proposal") {
    lines.push(...(result.errors ?? []).map((error) => t("advisor.error.line", { error })));
  }
  return { code: EXIT_ONE.includes(code) ? 1 : 2, data: result, lines };
}

function reasonText(t, reason) {
  if (reason === undefined || reason === null) return "";
  const key = `advisor.reason.${reason}`;
  const text = t(key);
  return text === key ? String(reason) : text;
}

function success(data, lines) {
  return { code: 0, data, lines };
}

function listLines(t, result) {
  const lines = [];
  if (result.proposals.length === 0) lines.push(t("advisor.list.none"));
  else {
    lines.push(t("advisor.list.title", { count: result.proposals.length }));
    lines.push(
      ...table(
        result.proposals.map((proposal) => [
          proposal.id,
          proposal.status,
          proposal.source,
          proposal.roles.join(","),
          proposal.createdAt,
        ]),
      ),
    );
  }
  for (const item of result.damaged) {
    lines.push(t("advisor.list.damaged", { file: item.file, error: item.error }));
  }
  return lines;
}

function showLines(t, proposal) {
  const lines = [
    t("advisor.show.title", {
      id: proposal.id,
      status: proposal.status,
      source: proposal.source,
      created: proposal.createdAt,
    }),
  ];
  if (proposal.model) lines.push(t("advisor.show.model", { model: proposal.model }));
  if (proposal.summary) lines.push(t("advisor.show.summary", { summary: proposal.summary }));
  for (const change of proposal.changes) {
    lines.push(`  ${change.role}: ${change.from ?? "-"} -> ${change.to}`);
    if (change.reason) lines.push(t("advisor.preview.reason", { reason: change.reason }));
    lines.push(...expectedLines(t, change.expected).map((line) => `    ${line}`));
  }
  lines.push(...rejectedLines(t, proposal.rejectedChanges));
  if (proposal.applied) {
    lines.push(
      t("advisor.show.applied", { at: proposal.applied.at, backup: proposal.applied.backup }),
    );
  }
  if (proposal.rolledBack) lines.push(t("advisor.show.rolledBack", { at: proposal.rolledBack.at }));
  return lines;
}

async function withAbort(task) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  try {
    return await task(controller.signal);
  } finally {
    process.off("SIGINT", stop);
  }
}

async function runAi(ctx, t, action, flags, deps) {
  const result = await withAbort((signal) =>
    runAdvisor(ctx, { action, model: flags.model, signal }, deps),
  );
  if (!result.ok) {
    const out = refusal(t, result);
    out.lines.push(...sessionLines(t, result.session), ...usageLine(result, t));
    return out;
  }
  if (action === "analyze") {
    return success(result, [
      t("advisor.analyze.title", { model: result.model }),
      ...result.text.split("\n"),
      ...environmentLines(t, result.environment),
      ...sessionLines(t, result.session),
      ...usageLine(result, t),
    ]);
  }
  const lines = [t("advisor.recommend.title", { model: result.model })];
  if (result.summary) lines.push(result.summary);
  if (result.proposal) {
    lines.push(
      t("advisor.proposal.created", {
        id: result.proposal.id,
        count: result.proposal.changes.length,
      }),
      t("advisor.proposal.next", { id: result.proposal.id }),
    );
  } else {
    lines.push(t("advisor.recommend.none"));
  }
  lines.push(
    ...rejectedLines(t, result.rejected),
    ...environmentLines(t, result.environment),
    ...sessionLines(t, result.session),
    ...usageLine(result, t),
  );
  return success(result, lines);
}

async function propose(ctx, t, deps) {
  const result = await createDeterministicProposal(ctx, {}, deps);
  if (!result.ok) return refusal(t, result);
  const lines = [];
  if (!result.proposal) {
    lines.push(
      result.status === "ok"
        ? t("advisor.propose.none")
        : t("advisor.propose.insufficient", { status: result.status }),
    );
  } else {
    lines.push(
      t("advisor.proposal.created", {
        id: result.proposal.id,
        count: result.proposal.changes.length,
      }),
      t("advisor.proposal.next", { id: result.proposal.id }),
    );
  }
  lines.push(...rejectedLines(t, result.rejected));
  return success(result, lines);
}

async function apply(ctx, t, id, flags, deps) {
  const result = await applyProposal(
    ctx,
    id,
    { confirm: flags.yes === true, allowActive: flags["allow-active"] === true },
    deps,
  );
  if (!result.ok) {
    const out = refusal(t, result);
    if (result.code === "needs-confirmation")
      out.lines.push(t("advisor.apply.confirmHint", { id }));
    return out;
  }
  const lines = [
    t("advisor.apply.done", { id, count: result.proposal.changes.length }),
    ...result.proposal.applied.changes.map(
      (change) => `  ${change.role}: ${change.from ?? "-"} -> ${change.to}`,
    ),
    t("advisor.apply.backup", { backup: result.backup }),
  ];
  if (result.runningSessionsKeepModel) lines.push(t("advisor.apply.keepModel"));
  lines.push(...result.warnings.map((warning) => t("advisor.warning.line", { warning })));
  lines.push(t("advisor.apply.rollbackHint", { id }));
  return success(result, lines);
}

async function rollback(ctx, t, id, flags, deps) {
  const result = await rollbackProposal(ctx, id, { confirm: flags.yes === true }, deps);
  if (!result.ok) {
    const out = refusal(t, result);
    if (result.code === "needs-confirmation") {
      out.lines.push(t("advisor.rollback.confirmHint", { id }));
    }
    return out;
  }
  const lines = [
    t("advisor.rollback.done", { id }),
    ...result.restored.map((item) =>
      item.to === null
        ? t("advisor.rollback.removed", { role: item.role })
        : t("advisor.rollback.restored", { role: item.role, to: item.to }),
    ),
    t("advisor.apply.backup", { backup: result.backup }),
    ...result.warnings.map((warning) => t("advisor.warning.line", { warning })),
  ];
  return success(result, lines);
}

export async function advisorCommand(ctx, parsed, deps) {
  const t = translator(ctx);
  const [action, id] = parsed.positionals;
  const usage = (key, params) => ({
    code: 2,
    data: { ok: false, error: translate("en", key, params) },
    lines: [t(key, params)],
  });
  if (!ACTIONS.includes(action))
    return usage("advisor.err.unknownAction", { action: action ?? "" });
  if (NEEDS_ID.includes(action) && !id) return usage("advisor.err.needsId", { action });
  if (!NEEDS_ID.includes(action) && id !== undefined) {
    return usage("advisor.err.extraArgument", { action });
  }
  const { flags } = parsed;
  switch (action) {
    case "analyze":
    case "recommend":
      return runAi(ctx, t, action, flags, deps);
    case "propose":
      return propose(ctx, t, deps);
    case "list": {
      const result = listProposals(ctx);
      return result.ok ? success(result, listLines(t, result)) : refusal(t, result);
    }
    case "show": {
      const result = getProposal(ctx, id);
      return result.ok ? success(result, showLines(t, result.proposal)) : refusal(t, result);
    }
    case "preview": {
      const result = await previewProposal(ctx, id, deps);
      return result.ok ? success(result, previewLines(t, result)) : refusal(t, result);
    }
    case "apply":
      return apply(ctx, t, id, flags, deps);
    case "reject": {
      const result = await rejectProposal(ctx, id);
      return result.ok ? success(result, [t("advisor.reject.done", { id })]) : refusal(t, result);
    }
    default:
      return rollback(ctx, t, id, flags, deps);
  }
}

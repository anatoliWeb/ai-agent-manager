import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { applyConfiguration } from "../apply.mjs";
import { assignRole } from "../cli/config.mjs";
import { relPath } from "../cli/format.mjs";
import { readJson, writeJsonAtomic } from "../fsutil.mjs";
import { activeRoles, loadRegistry, validateRegistry } from "../registry.mjs";
import {
  CHANGE_TYPE,
  activity,
  aliasProblem,
  currentAssignments,
  describeAlias,
  fail,
  gate,
  listKnownModels,
  loadContext,
  localRoleOverrides,
  scrubMessage,
  withDefaults,
} from "./common.mjs";
import { readProposal, withAdvisorLock, writeProposal } from "./proposals.mjs";

export const BACKUP_KEEP = 5;
const BACKUP_NAME = /^advisor-\d{8}T\d{6}Z$/;
const ROLE_ENV = "AI_ROLE_OVERRIDES";

const PROBLEM_CODES = [
  ["unsupported-type", "invalid-proposal"],
  ["unknown-role", "invalid-proposal"],
  ["unknown-alias", "invalid-proposal"],
  ["model-unlisted", "model-unavailable"],
  ["model-unverified", "model-unavailable"],
  ["not-allowed", "model-not-allowed"],
  ["stale", "stale-proposal"],
];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function roleEnvironment(ctx) {
  const value = ctx.env?.[ROLE_ENV];
  return typeof value === "string" && value.trim() !== "" ? ROLE_ENV : null;
}

async function evaluate(ctx, proposal, deps) {
  const loaded = loadContext(ctx);
  if (!loaded.ok) return loaded;
  const { registry, settings, profile } = loaded;
  const { known, reason } = await listKnownModels(ctx, settings, deps);
  const roles = activeRoles(registry);
  const assignments = currentAssignments(registry, settings, profile);
  const pending = proposal.status === "pending";
  const rows = proposal.changes.map((change, index) => {
    const problems = [];
    const knownRole = roles.includes(change.role);
    if (change.type !== CHANGE_TYPE) problems.push("unsupported-type");
    else if (!knownRole) problems.push("unknown-role");
    else {
      const problem = aliasProblem(registry, settings, profile, known, change.role, change.to);
      if (problem) problems.push(problem);
      if (assignments[change.role].alias !== change.from) problems.push("stale");
    }
    return {
      index,
      role: change.role,
      from: describeAlias(registry, knownRole ? assignments[change.role].alias : change.from),
      to: describeAlias(registry, change.to),
      reason: change.reason,
      expected: change.expected ?? null,
      problems: pending ? problems : [],
    };
  });
  return {
    ok: true,
    registry,
    settings,
    profile,
    known: Boolean(known),
    listingReason: reason,
    rows,
  };
}

function firstProblem(rows) {
  const found = new Set(rows.flatMap((row) => row.problems));
  const code = PROBLEM_CODES.find(([problem]) => found.has(problem));
  return code ? code[1] : null;
}

function describeProblems(rows) {
  return rows.flatMap((row) =>
    row.problems.map((problem) => ({
      index: row.index,
      role: row.role,
      to: row.to.alias,
      problem,
    })),
  );
}

function previewOf(proposal, evaluated, busy) {
  return {
    kind: "apply",
    id: proposal.id,
    status: proposal.status,
    source: proposal.source,
    model: proposal.model,
    summary: proposal.summary,
    verified: evaluated.known,
    changes: evaluated.rows.map((row) => ({
      role: row.role,
      from: row.from,
      to: row.to,
      reason: row.reason,
      expected: row.expected,
      problems: row.problems,
    })),
    affects: [...new Set(evaluated.rows.map((row) => row.role))],
    scope: "new-launches",
    activity: busy,
  };
}

export async function previewProposal(ctx, id, deps) {
  const opened = gate(ctx);
  if (!opened.ok) return opened;
  const read = readProposal(ctx, id);
  if (!read.ok) return read;
  const evaluated = await evaluate(ctx, read.proposal, withDefaults(deps));
  if (!evaluated.ok) return evaluated;
  const busy = await activity(ctx);
  const preview = previewOf(read.proposal, evaluated, busy);
  const problems = describeProblems(evaluated.rows);
  const envOverride = roleEnvironment(ctx);
  return {
    ok: true,
    ...preview,
    problems,
    envOverride,
    canApply: read.proposal.status === "pending" && problems.length === 0 && !envOverride,
  };
}

function stampOf(now) {
  return new Date(now)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
}

function pruneBackups(root) {
  const names = readdirSync(root).filter((name) => BACKUP_NAME.test(name));
  for (const name of names.sort().slice(0, -BACKUP_KEEP)) {
    rmSync(join(root, name), { recursive: true, force: true });
  }
}

function backupLocal(ctx, { kind, proposal, roles }) {
  const root = join(ctx.paths.runtime, "backups");
  mkdirSync(root, { recursive: true });
  let at = Math.floor(ctx.now() / 1000) * 1000;
  while (existsSync(join(root, `advisor-${stampOf(at)}`))) at += 1000;
  const name = `advisor-${stampOf(at)}`;
  const dir = join(root, name);
  mkdirSync(dir);
  const existed = existsSync(ctx.paths.local);
  if (existed) copyFileSync(ctx.paths.local, join(dir, "local.json"));
  writeJsonAtomic(join(dir, "journal.json"), {
    version: 1,
    kind,
    proposal,
    at: new Date(ctx.now()).toISOString(),
    localJson: existed ? "local.json" : null,
    roles,
  });
  pruneBackups(root);
  return { dir, name, existed, path: relPath(ctx.root, dir) };
}

function restoredLocal(ctx, backup, roles) {
  const current = readJson(ctx.paths.local, {});
  const saved = backup.existed ? readJson(join(backup.dir, "local.json"), {}) : {};
  const savedOverrides = isObject(saved.roleOverrides) ? saved.roleOverrides : {};
  const overrides = isObject(current.roleOverrides) ? { ...current.roleOverrides } : {};
  for (const role of roles) {
    if (Object.hasOwn(savedOverrides, role)) overrides[role] = savedOverrides[role];
    else delete overrides[role];
  }
  const next = { ...current };
  if (Object.keys(overrides).length > 0 || Object.hasOwn(saved, "roleOverrides")) {
    next.roleOverrides = overrides;
  } else {
    delete next.roleOverrides;
  }
  return next;
}

async function restoreBackup(ctx, backup, roles) {
  try {
    const next = restoredLocal(ctx, backup, roles);
    if (!backup.existed && Object.keys(next).length === 0) rmSync(ctx.paths.local, { force: true });
    else writeJsonAtomic(ctx.paths.local, next);
    const applied = await applyConfiguration(ctx, { writeRoot: false });
    return { restored: true, regenerated: applied.ok === true, errors: applied.errors ?? [] };
  } catch (error) {
    return { restored: false, regenerated: false, errors: [scrubMessage(error.message)] };
  }
}

function errorsOf(result) {
  const { data } = result;
  if (Array.isArray(data?.errors)) return data.errors;
  return data?.error ? [data.error] : [];
}

async function runAssignments(ctx, steps, deps) {
  const assign = deps.assignRole ?? assignRole;
  const warnings = [];
  for (const step of steps) {
    const result = await assign(ctx, { ...step, deps });
    if (result.code !== 0) return { ok: false, errors: errorsOf(result) };
    warnings.push(...(result.data.warnings ?? []));
  }
  return { ok: true, warnings };
}

function postCheck(ctx, deps) {
  const check = deps.validateRegistry ?? validateRegistry;
  return check(ctx, loadRegistry(ctx)).errors;
}

async function transact(ctx, { kind, id, roles, steps, deps, failure, commit }) {
  let backup;
  try {
    backup = backupLocal(ctx, { kind, proposal: id, roles });
  } catch (error) {
    return fail("apply-failed", "the backup could not be written; nothing was changed", {
      id,
      detail: scrubMessage(error.message),
      restore: null,
    });
  }
  try {
    const outcome = await runAssignments(ctx, steps, deps);
    const errors = outcome.ok ? postCheck(ctx, deps) : outcome.errors;
    if (errors.length > 0) {
      const restore = await restoreBackup(ctx, backup, roles);
      return fail("validation-failed", failure, { errors, restore, backup: backup.path });
    }
    return commit(outcome, backup);
  } catch (error) {
    const restore = await restoreBackup(ctx, backup, roles);
    return fail("apply-failed", "the change failed; the previous settings were restored", {
      id,
      detail: scrubMessage(error?.message),
      restore,
      backup: backup.path,
    });
  }
}

export async function applyProposal(ctx, id, { confirm = false, allowActive = false } = {}, deps) {
  const opened = gate(ctx);
  if (!opened.ok) return opened;
  const d = withDefaults(deps);
  const read = readProposal(ctx, id);
  if (!read.ok) return read;
  const { proposal } = read;
  if (proposal.status === "applied") {
    return fail("already-applied", `proposal ${id} is already applied`, { id });
  }
  if (proposal.status !== "pending") {
    return fail("not-pending", `proposal ${id} is ${proposal.status}`, {
      id,
      status: proposal.status,
    });
  }
  const variable = roleEnvironment(ctx);
  if (variable) {
    return fail(
      "env-override",
      `${variable} is set in the environment and overrides role assignments; unset it before applying`,
      { id, variable },
    );
  }
  const evaluated = await evaluate(ctx, proposal, d);
  if (!evaluated.ok) return evaluated;
  const code = firstProblem(evaluated.rows);
  if (code) {
    return fail(code, `proposal ${id} cannot be applied`, {
      id,
      problems: describeProblems(evaluated.rows),
      ...(evaluated.known ? {} : { reason: evaluated.listingReason }),
    });
  }
  const busy = await activity(ctx);
  const preview = previewOf(proposal, evaluated, busy);
  if (confirm !== true) {
    return fail("needs-confirmation", "applying needs explicit confirmation", { id, preview });
  }
  const active = busy.agents > 0 || busy.session;
  if (active && !allowActive) {
    return fail("active-agents", "agents or a supervised session are active", {
      id,
      activity: busy,
      preview,
    });
  }
  return withAdvisorLock(ctx, async () => {
    const fresh = readProposal(ctx, id);
    if (!fresh.ok) return fresh;
    if (fresh.proposal.status !== "pending") {
      return fail("not-pending", `proposal ${id} is ${fresh.proposal.status}`, { id });
    }
    const local = localRoleOverrides(ctx);
    return transact(ctx, {
      kind: "apply",
      id,
      roles: proposal.changes.map((change) => change.role),
      steps: proposal.changes.map((change) => ({ role: change.role, alias: change.to })),
      deps: d,
      failure: "the change was not applied; the previous settings were restored",
      commit: (outcome, backup) => {
        const next = {
          ...fresh.proposal,
          status: "applied",
          applied: {
            at: new Date(ctx.now()).toISOString(),
            backup: backup.path,
            changes: evaluated.rows.map((row, index) => ({
              role: row.role,
              from: row.from.alias,
              to: row.to.alias,
              before: local[row.role] ?? null,
              after: proposal.changes[index].to,
            })),
          },
        };
        writeProposal(ctx, next);
        return {
          ok: true,
          id,
          status: "applied",
          proposal: next,
          backup: backup.path,
          warnings: outcome.warnings,
          activity: busy,
          runningSessionsKeepModel: active,
        };
      },
    });
  });
}

export async function rollbackProposal(ctx, id, { confirm = false } = {}, deps) {
  const d = withDefaults(deps);
  const read = readProposal(ctx, id);
  if (!read.ok) return read;
  const { proposal } = read;
  if (proposal.status === "rolled-back") {
    return fail("already-rolled-back", `proposal ${id} was already rolled back`, { id });
  }
  if (proposal.status !== "applied") {
    return fail("not-applied", `proposal ${id} is ${proposal.status}, not applied`, {
      id,
      status: proposal.status,
    });
  }
  const local = localRoleOverrides(ctx);
  const changed = proposal.applied.changes
    .filter((change) => (local[change.role] ?? null) !== change.after)
    .map((change) => ({
      role: change.role,
      expected: change.after,
      current: local[change.role] ?? null,
    }));
  if (changed.length > 0) {
    return fail("role-changed", "a role was assigned again after the proposal was applied", {
      id,
      changed,
    });
  }
  const preview = {
    kind: "rollback",
    id,
    status: proposal.status,
    changes: proposal.applied.changes.map((change) => ({
      role: change.role,
      current: change.after,
      restore: change.before,
    })),
    scope: "new-launches",
  };
  if (confirm !== true) {
    return fail("needs-confirmation", "rolling back needs explicit confirmation", { id, preview });
  }
  return withAdvisorLock(ctx, async () => {
    const fresh = readProposal(ctx, id);
    if (!fresh.ok) return fresh;
    if (fresh.proposal.status !== "applied") {
      return fail("not-applied", `proposal ${id} is ${fresh.proposal.status}, not applied`, { id });
    }
    return transact(ctx, {
      kind: "rollback",
      id,
      roles: proposal.applied.changes.map((change) => change.role),
      steps: proposal.applied.changes.map((change) =>
        change.before === null
          ? { role: change.role, clear: true }
          : { role: change.role, alias: change.before },
      ),
      deps: d,
      failure: "the rollback was not applied; the settings were kept",
      commit: (outcome, backup) => {
        const next = {
          ...fresh.proposal,
          status: "rolled-back",
          rolledBack: { at: new Date(ctx.now()).toISOString(), backup: backup.path },
        };
        writeProposal(ctx, next);
        return {
          ok: true,
          id,
          status: "rolled-back",
          proposal: next,
          backup: backup.path,
          restored: proposal.applied.changes.map((change) => ({
            role: change.role,
            to: change.before,
          })),
          warnings: outcome.warnings,
        };
      },
    });
  });
}

export async function rejectProposal(ctx, id) {
  const read = readProposal(ctx, id);
  if (!read.ok) return read;
  return withAdvisorLock(ctx, () => {
    const fresh = readProposal(ctx, id);
    if (!fresh.ok) return fresh;
    if (fresh.proposal.status !== "pending") {
      return fail("not-pending", `proposal ${id} is ${fresh.proposal.status}`, {
        id,
        status: fresh.proposal.status,
      });
    }
    const next = {
      ...fresh.proposal,
      status: "rejected",
      rejectedAt: new Date(ctx.now()).toISOString(),
    };
    writeProposal(ctx, next);
    return { ok: true, id, status: "rejected" };
  });
}

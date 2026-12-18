import { install, uninstall } from "../install.mjs";
import {
  formatInstallFiles,
  formatRollback,
  formatVersion,
  InstallFromError,
  installFiles,
  rollbackInstall,
  versionInfo,
} from "../install-from.mjs";

function actionLine({ action, target, detail }) {
  return `${action}: ${target}${detail ? ` - ${detail}` : ""}`;
}

export async function installCommand(ctx, { force = false, deps } = {}) {
  const result = await install(ctx, { force, deps });
  const lines = result.actions.map(actionLine);
  lines.push(...result.warnings.map((message) => `warning: ${message}`));
  if (result.errors) {
    lines.push(
      "install stopped: the registry is invalid (use --force to write anyway)",
      ...result.errors.map((message) => `error: ${message}`),
    );
  } else if (result.blocked) {
    lines.push(`error: ${result.message}`);
  } else {
    lines.push(
      `effective profile: ${result.resolution.effectiveProfile}`,
      `installed: ${result.actions.filter((a) => a.action === "unchanged").length === result.actions.length ? "nothing changed" : "done"}`,
    );
  }
  const code = result.ok ? 0 : result.blocked ? 2 : 1;
  return { code, data: result, lines };
}

function usageFailure(error) {
  if (!(error instanceof InstallFromError)) throw error;
  return { code: 2, data: { ok: false, error: error.message }, lines: [`error: ${error.message}`] };
}

export async function installFromCommand(ctx, options, deps) {
  const { noSetup = false, dryRun = false, force = false } = options;
  let files;
  try {
    files = installFiles(ctx, options);
  } catch (error) {
    return usageFailure(error);
  }
  const lines = formatInstallFiles(files);
  let code = files.counts.conflicts > 0 ? 1 : 0;
  let setup = null;
  if (!dryRun && !noSetup) {
    setup = await installCommand(ctx, { force: false, deps });
    lines.push(...setup.lines);
    if (setup.code === 2) code = 2;
    else if (setup.code !== 0 && code === 0) code = 1;
  }
  return { code, data: { ok: code === 0, ...files, force, setup: setup?.data ?? null }, lines };
}

export function rollbackCommand(ctx, { backup, force = false }) {
  try {
    const result = rollbackInstall(ctx, { backup, force });
    return { code: 0, data: { ok: true, ...result }, lines: formatRollback(result) };
  } catch (error) {
    return usageFailure(error);
  }
}

export function versionCommand(ctx) {
  try {
    const info = versionInfo(ctx);
    return { code: 0, data: info, lines: formatVersion(info) };
  } catch (error) {
    return usageFailure(error);
  }
}

export function uninstallCommand(ctx, { yes = false } = {}) {
  const result = uninstall(ctx, { yes });
  const { plan } = result;
  if (!yes) {
    const targets = [
      plan.overlay && ".opencode/opencode.jsonc",
      plan.root && "opencode.jsonc",
      plan.gitignoreBlock && ".gitignore managed block",
      plan.runtime && ".opencode/runtime/",
    ].filter(Boolean);
    return {
      code: 2,
      data: result,
      lines: [
        `uninstall would remove: ${targets.join(", ") || "nothing"}`,
        "run again with --yes to remove them",
      ],
    };
  }
  const lines = result.removed.map((target) => `removed: ${target}`);
  lines.push(...result.kept.map((target) => `kept: ${target}`));
  if (lines.length === 0) lines.push("nothing to remove");
  lines.push("kept: registries, roles, profiles, scripts, .opencode/local.json");
  return { code: 0, data: result, lines };
}

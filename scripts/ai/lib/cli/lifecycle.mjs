import { translator } from "../i18n/index.mjs";
import {
  ensureGitignoreBlock,
  ensurePackageScripts,
  install,
  LEFTOVER_KEYS,
  planUninstall,
  uninstall,
} from "../install.mjs";
import { applyManagedRemoval, planManagedRemoval } from "../uninstall-managed.mjs";
import {
  BOOTSTRAP_PATH,
  LAUNCHER_PATH,
  LOCK_PATH,
  formatInstallFiles,
  formatRollback,
  formatVersion,
  InstallFromError,
  installFiles,
  rollbackInstall,
  versionInfo,
} from "../install-from.mjs";

const TARGET_KEYS = {
  ".opencode/runtime/": "install.target.runtime",
  ".gitignore managed block": "install.target.gitignore",
  ".gitattributes managed block": "install.target.gitattributes",
  "generated configuration": "install.target.generated",
};

function targetText(t, target) {
  const script = /^package\.json script (.+)$/.exec(target);
  if (script) return t("install.target.script", { name: script[1] });
  return TARGET_KEYS[target] ? t(TARGET_KEYS[target]) : target;
}

function actionLine(t, { action, target, detail, detailKey, detailParams }) {
  const text = detailKey ? t(detailKey, detailParams) : detail;
  return `${t(`install.action.${action}`)}: ${targetText(t, target)}${text ? ` - ${text}` : ""}`;
}

export async function installCommand(ctx, { force = false, deps } = {}) {
  const t = translator(ctx);
  const result = await install(ctx, { force, deps });
  const lines = result.actions.map((item) => actionLine(t, item));
  lines.push(...result.warnings.map((message) => t("install.line.warning", { message })));
  if (result.errors) {
    lines.push(
      t("install.line.stopped"),
      ...result.errors.map((message) => t("install.line.error", { message })),
    );
  } else if (result.blocked) {
    lines.push(t("install.line.error", { message: result.message }));
  } else {
    const nothing =
      result.actions.filter((a) => a.action === "unchanged").length === result.actions.length;
    lines.push(
      t("install.line.profile", { name: result.resolution.effectiveProfile }),
      t(nothing ? "install.line.installedNothing" : "install.line.installedDone"),
    );
  }
  const code = result.ok ? 0 : result.blocked ? 2 : 1;
  return { code, data: result, lines };
}

export function usageFailure(error, t) {
  if (!(error instanceof InstallFromError)) throw error;
  return {
    code: 2,
    data: { ok: false, error: error.message },
    lines: [t("install.line.error", { message: error.localize(t) })],
  };
}

export async function installFromCommand(ctx, options, deps) {
  const { noSetup = false, dryRun = false, force = false } = options;
  const t = translator(ctx);
  let files;
  try {
    files = installFiles(ctx, options);
  } catch (error) {
    return usageFailure(error, t);
  }
  const lines = formatInstallFiles(files, t);
  let code = files.counts.conflicts > 0 ? 1 : 0;
  if (files.needsConfirm) code = 2;
  let setup = null;
  if (!dryRun && !noSetup && !files.needsConfirm) {
    setup = await installCommand(ctx, { force: false, deps });
    lines.push(...setup.lines);
    if (setup.code === 2) code = 2;
    else if (setup.code !== 0 && code === 0) code = 1;
  }
  return { code, data: { ok: code === 0, ...files, force, setup: setup?.data ?? null }, lines };
}

export function rollbackCommand(ctx, { backup, force = false }) {
  const t = translator(ctx);
  try {
    const result = rollbackInstall(ctx, { backup, force });
    if (result.lock === "lock restored") {
      if (planUninstall(ctx).gitignoreBlock) ensureGitignoreBlock(ctx);
      ensurePackageScripts(ctx, { refresh: true });
    }
    return { code: 0, data: { ok: true, ...result }, lines: formatRollback(result, t) };
  } catch (error) {
    return usageFailure(error, t);
  }
}

export function versionCommand(ctx) {
  const t = translator(ctx);
  try {
    const info = versionInfo(ctx);
    return { code: 0, data: info, lines: formatVersion(info, t) };
  } catch (error) {
    return usageFailure(error, t);
  }
}

function keptLines(t, { plan, leftovers }) {
  const kept = plan.foreign.map((name) => t("install.uninstall.noMarker", { name }));
  if (plan.gitignoreBlock && leftovers.length > 0) {
    kept.push(
      t("install.uninstall.blockKept", {
        list: leftovers.map((name) => t(LEFTOVER_KEYS[name])).join(", "),
      }),
    );
  }
  return kept;
}

function managedLines(t, plan, mode, result) {
  const key = (name) => `install.managed.${mode}.${name}`;
  const done = mode === "done";
  const lines = [];
  if (!done) lines.push(t("install.managed.plan.title"));
  if (plan.exportTo) {
    lines.push(t(key("export"), { path: plan.exportTo }));
  }
  if (plan.files.length > 0) lines.push(t(key("files"), { count: plan.files.length }));
  for (const path of plan.changed) lines.push(t(key("changed"), { path }));
  if (plan.bootstrap) lines.push(t(key("bootstrap"), { path: BOOTSTRAP_PATH }));
  if (plan.launcher) lines.push(t(key("launcher"), { path: LAUNCHER_PATH }));
  if (plan.lock) lines.push(t(key("lock"), { path: LOCK_PATH }));
  for (const path of done ? result.generated : plan.generated) {
    lines.push(t(key("generated"), { path }));
  }
  for (const path of plan.foreign) lines.push(t(key("foreign"), { path }));
  for (const name of plan.scripts) lines.push(t(key("script"), { name }));
  if (plan.gitignoreBlock && (!done || result.gitignoreBlock)) {
    lines.push(t(key("block")));
    if (plan.local) lines.push(t(key("localJson")));
  }
  if (plan.gitattributesBlock && (!done || result.gitattributesBlock)) {
    lines.push(t(key("attributes")));
  }
  if (plan.runtime.exists) {
    const unknown = plan.runtime.unknown.join(", ");
    if (plan.runtime.keep) lines.push(t(key("runtimeKept")));
    else if (done && !result.runtime) lines.push(t(key("unknown"), { list: unknown }));
    else if (!done && unknown) {
      lines.push(t(key("runtime")), t(key("unknown"), { list: unknown }));
    } else lines.push(t(key("runtime")));
  }
  if (done && plan.submodule)
    lines.push(t("install.managed.done.submodule", { path: plan.submodule }));
  lines.push(t(done ? "install.managed.done.committed" : "install.managed.plan.never"));
  return lines;
}

export function uninstallManagedCommand(
  ctx,
  { yes = false, keepRuntime = false, exportStats: exportTo } = {},
) {
  const t = translator(ctx);
  try {
    const plan = planManagedRemoval(ctx, { keepRuntime, exportTo });
    if (!yes) {
      return {
        code: 2,
        data: { ok: false, dryRun: true, plan },
        lines: [...managedLines(t, plan, "plan"), t("install.managed.plan.confirm")],
      };
    }
    const result = applyManagedRemoval(ctx, plan);
    return {
      code: 0,
      data: { ok: true, dryRun: false, plan, result },
      lines: managedLines(t, plan, "done", result),
    };
  } catch (error) {
    const failed = usageFailure(error, t);
    if (error.key === "install.managed.notInstalled") failed.data.alreadyClean = true;
    return failed;
  }
}

export function uninstallCommand(ctx, { yes = false } = {}) {
  const t = translator(ctx);
  const result = uninstall(ctx, { yes });
  const { plan } = result;
  if (!yes) {
    const targets = [
      plan.overlay && ".opencode/opencode.jsonc",
      plan.root && "opencode.jsonc",
      plan.gitignoreBlock && ".gitignore managed block",
      plan.runtime && ".opencode/runtime/",
    ]
      .filter(Boolean)
      .map((target) => targetText(t, target));
    return {
      code: 2,
      data: result,
      lines: [
        t("install.uninstall.would", { targets: targets.join(", ") || t("install.nothing") }),
        t("install.uninstall.confirm"),
      ],
    };
  }
  const lines = result.removed.map((target) =>
    t("install.uninstall.removed", { target: targetText(t, target) }),
  );
  lines.push(...keptLines(t, result).map((target) => t("install.uninstall.kept", { target })));
  if (lines.length === 0) lines.push(t("install.uninstall.nothing"));
  lines.push(t("install.uninstall.keptStatic"));
  return { code: 0, data: result, lines };
}

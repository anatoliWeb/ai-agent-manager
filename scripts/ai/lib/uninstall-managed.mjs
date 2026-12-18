import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { writeFileAtomic } from "./fsutil.mjs";
import {
  RUNTIME_DIRS,
  RUNTIME_FILES,
  hasGitattributesBlock,
  isOwnScript,
  planUninstall,
  removeGitattributesBlock,
  removeGitignoreBlock,
} from "./install.mjs";
import {
  BOOTSTRAP_PATH,
  LAUNCHER_PATH,
  LOCK_PATH,
  assertInsideReal,
  failure,
  gitModeOf,
  isRealInside,
  managedHash,
  readLock,
  removeEmptyParents,
  toFs,
} from "./install-from.mjs";
import { removeManaged as removeGenerated } from "./render.mjs";
import { exportStats } from "./stats.mjs";

const KNOWN_RUNTIME = new Set([...RUNTIME_FILES, ...RUNTIME_DIRS, "backups"]);

function checkExportTarget(ctx, file) {
  const target = resolve(file);
  if (isRealInside(ctx.paths.runtime, target)) {
    throw failure("install.managed.exportInRuntime", { path: file });
  }
  if (existsSync(target)) throw failure("install.managed.exportExists", { path: file });
  return target;
}

function readPackage(root) {
  const path = join(root, "package.json");
  if (!existsSync(path)) return null;
  try {
    const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
    return { path, text, json: JSON.parse(text) };
  } catch {
    return null;
  }
}

export function planManagedRemoval(ctx, { keepRuntime = false, exportTo } = {}) {
  const lock = readLock(ctx.root);
  const base = planUninstall(ctx);
  const attributesBlock = hasGitattributesBlock(ctx);
  if (!lock && !base.gitignoreBlock && !attributesBlock) {
    throw failure("install.managed.notInstalled");
  }
  if (exportTo) checkExportTarget(ctx, exportTo);
  const files = [];
  const changed = [];
  let bootstrap = false;
  let launcher = false;
  for (const [path, entry] of Object.entries(lock?.files ?? {})) {
    if (entry.kind !== "managed" && entry.kind !== "launcher") continue;
    const current = managedHash(ctx.root, path);
    if (current === null) continue;
    if (current !== entry.sha256) changed.push(path);
    else if (path === BOOTSTRAP_PATH) bootstrap = true;
    else if (entry.kind === "launcher") launcher = true;
    else files.push(path);
  }
  const pkg = readPackage(ctx.root);
  const scripts = Object.entries(pkg?.json.scripts ?? {})
    .filter(([name, value]) => isOwnScript(name, value))
    .map(([name]) => name);
  const entries = base.runtime ? readdirSync(ctx.paths.runtime) : [];
  return {
    gitMode: lock ? gitModeOf(lock) : null,
    submodule: lock?.submodule ?? null,
    lock: Boolean(lock),
    files: files.sort(),
    changed: changed.sort(),
    bootstrap,
    launcher,
    generated: [
      ...(base.overlay ? [".opencode/opencode.jsonc"] : []),
      ...(base.root ? ["opencode.jsonc"] : []),
    ],
    foreign: base.foreign,
    scripts,
    gitignoreBlock: base.gitignoreBlock,
    gitattributesBlock: attributesBlock,
    local: existsSync(ctx.paths.local),
    runtime: {
      exists: base.runtime,
      keep: keepRuntime,
      unknown: entries.filter((name) => !KNOWN_RUNTIME.has(name)).sort(),
    },
    exportTo: exportTo ?? null,
  };
}

function removeScripts(root, names) {
  const pkg = readPackage(root);
  if (!pkg || names.length === 0) return;
  for (const name of names) delete pkg.json.scripts[name];
  const indent = /\n([ \t]+)"/.exec(pkg.text)?.[1] ?? "  ";
  const eol = pkg.text.includes("\r\n") ? "\r\n" : "\n";
  writeFileAtomic(pkg.path, `${JSON.stringify(pkg.json, null, indent).replace(/\n/g, eol)}${eol}`);
}

function removeRuntime(ctx) {
  for (const name of RUNTIME_FILES) rmSync(join(ctx.paths.runtime, name), { force: true });
  for (const name of [...RUNTIME_DIRS, "backups"]) {
    rmSync(join(ctx.paths.runtime, name), { recursive: true, force: true });
  }
  if (readdirSync(ctx.paths.runtime).length > 0) return false;
  rmSync(ctx.paths.runtime, { recursive: true, force: true });
  return true;
}

export function applyManagedRemoval(ctx, plan) {
  assertInsideReal(ctx.root, [
    ...plan.files,
    ...plan.generated,
    BOOTSTRAP_PATH,
    LAUNCHER_PATH,
    LOCK_PATH,
    ".opencode/runtime/x",
  ]);
  if (plan.exportTo) {
    const target = checkExportTarget(ctx, plan.exportTo);
    let content;
    try {
      content = exportStats(ctx, { format: "json" });
    } catch (error) {
      throw failure("install.managed.exportFailed", { reason: error.message });
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${content}\n`, { flag: "wx" });
  }
  for (const path of plan.files) {
    rmSync(toFs(ctx.root, path), { force: true });
    removeEmptyParents(ctx.root, path);
  }
  if (plan.bootstrap) rmSync(toFs(ctx.root, BOOTSTRAP_PATH), { force: true });
  if (plan.launcher) {
    rmSync(toFs(ctx.root, LAUNCHER_PATH), { force: true });
    removeEmptyParents(ctx.root, LAUNCHER_PATH);
  }
  const generated = plan.generated.filter((path) => removeGenerated(toFs(ctx.root, path)));
  removeScripts(ctx.root, plan.scripts);
  let blockRemoved = false;
  if (plan.gitignoreBlock) {
    const path = join(ctx.root, ".gitignore");
    const result = removeGitignoreBlock(readFileSync(path, "utf8"));
    if (result.removed) writeFileAtomic(path, result.text);
    blockRemoved = result.removed;
  }
  const attributesRemoved = plan.gitattributesBlock && removeGitattributesBlock(ctx);
  let runtimeRemoved = false;
  if (plan.runtime.exists && !plan.runtime.keep) runtimeRemoved = removeRuntime(ctx);
  if (plan.lock) rmSync(toFs(ctx.root, LOCK_PATH), { force: true });
  removeEmptyParents(ctx.root, LOCK_PATH);
  return {
    files: plan.files.length,
    bootstrap: plan.bootstrap,
    launcher: plan.launcher,
    lock: plan.lock,
    generated,
    scripts: plan.scripts,
    gitignoreBlock: blockRemoved,
    gitattributesBlock: attributesRemoved,
    runtime: runtimeRemoved,
    exported: plan.exportTo,
  };
}

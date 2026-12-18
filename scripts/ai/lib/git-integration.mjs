import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { writeFileAtomic } from "./fsutil.mjs";
import {
  ensureGitattributesBlock,
  ensureGitignoreBlock,
  ensurePackageScripts,
} from "./install.mjs";
import {
  BOOTSTRAP_PATH,
  LOCK_PATH,
  backupStamp,
  failure,
  gitHardening,
  gitModeOf,
  isFetchableRemote,
  jsonText,
  managedHash,
  readLock,
  toFs,
} from "./install-from.mjs";
import { isManaged } from "./render.mjs";

export const CLASSES = ["pinned", "source", "owned", "restorable", "generated", "local"];

const SCOPE = [".opencode", "scripts/ai", "tests/ai", "opencode.jsonc", ".gitattributes"];
const EXCLUDED = [":(exclude).opencode/node_modules", ":(exclude).opencode/runtime"];
const LOCAL_DIRS = [".opencode/runtime", ".opencode/node_modules"];
const LOCAL_PATH =
  /^\.opencode\/(local\.json|package[^/]*\.json|bun\.lock[^/]*|\.gitignore|runtime(\/.*)?|node_modules(\/.*)?)$/;
const RESTORABLE_ROOTS = /^(scripts\/ai\/|tests\/ai\/|\.opencode\/plugins\/ai-agent-manager\.js$)/;
const COMMIT = /^[0-9a-f]{40,64}$/;
const CHECK_TIMEOUT_MS = 10 * 60 * 1000;

function runGit(root, args, { input, literal = false } = {}) {
  const options = literal ? ["--literal-pathspecs"] : [];
  const result = spawnSync("git", [...gitHardening(), ...options, "-C", root, ...args], {
    encoding: "utf8",
    input,
    timeout: 60000,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

const nulList = (text) => text.split("\0").filter(Boolean);

function requireRepository(root) {
  const top = runGit(root, ["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) throw failure("git.err.notRepo", { path: root });
}

export function classify(path, { lock, rootGenerated }) {
  const clean = path.replace(/\/$/, "");
  if (clean === LOCK_PATH || clean === BOOTSTRAP_PATH) return "pinned";
  if (lock?.files[clean]?.kind === "launcher") return "pinned";
  const module = lock?.submodule;
  if (module && (clean === module || clean.startsWith(`${module}/`))) return "source";
  if (LOCAL_PATH.test(clean)) return "local";
  if (clean === ".opencode/opencode.jsonc" || (clean === "opencode.jsonc" && rootGenerated)) {
    return "generated";
  }
  const listed = lock?.files[clean]?.kind === "managed";
  if (listed || (!lock && RESTORABLE_ROOTS.test(clean))) return "restorable";
  return "owned";
}

function scopedPaths(root, args, extra = []) {
  const result = runGit(root, [...args, "-z", "--", ...SCOPE, ...extra, ...EXCLUDED]);
  return result.status === 0 ? nulList(result.stdout) : [];
}

function ignoredAmong(root, paths) {
  if (paths.length === 0) return new Set();
  const result = runGit(root, ["check-ignore", "-z", "--stdin"], { input: paths.join("\0") });
  return new Set(result.status === 0 || result.status === 1 ? nulList(result.stdout) : []);
}

export function listManagerFiles(ctx, lock) {
  const { root } = ctx;
  const extra = lock?.submodule ? [lock.submodule] : [];
  const tracked = new Set(scopedPaths(root, ["ls-files", "--cached"], extra));
  const modified = new Set([
    ...scopedPaths(root, ["ls-files", "--modified"], extra),
    ...scopedPaths(root, ["diff", "--cached", "--name-only", "--relative"], extra),
  ]);
  const others = scopedPaths(root, ["ls-files", "--others"], extra);
  const dirs = LOCAL_DIRS.filter((dir) => existsSync(toFs(root, dir)));
  const ignored = ignoredAmong(root, [...others, ...dirs]);
  const rootGenerated = isManaged(ctx.paths.rootConfig) === true;
  const entry = (path, state) => ({
    path,
    class: classify(path, { lock, rootGenerated }),
    state,
  });
  const files = [
    ...[...tracked].map((path) => entry(path, modified.has(path) ? "modified" : "tracked")),
    ...others
      .filter((path) => !tracked.has(path))
      .map((path) => entry(path, ignored.has(path) ? "ignored" : "untracked")),
    ...dirs.map((dir) => entry(`${dir}/`, ignored.has(dir) ? "ignored" : "untracked")),
  ];
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export function gitStatus(ctx) {
  requireRepository(ctx.root);
  const lock = readLock(ctx.root);
  const files = listManagerFiles(ctx, lock);
  const counts = Object.fromEntries(CLASSES.map((name) => [name, 0]));
  for (const file of files) counts[file.class] += 1;
  const states = {};
  for (const file of files) states[file.state] = (states[file.state] ?? 0) + 1;
  return {
    ok: true,
    mode: lock ? gitModeOf(lock) : null,
    classes: counts,
    states,
    files,
  };
}

function lockProblems(root, lock) {
  const problems = [];
  if (!lock) return [failure("git.err.noLock")];
  if (!(COMMIT.test(lock.commit) && isFetchableRemote(lock.remote) && lock.version)) {
    problems.push(failure("git.err.lockIncomplete"));
  }
  const expected = lock.files[BOOTSTRAP_PATH];
  if (!existsSync(toFs(root, BOOTSTRAP_PATH)) || !expected) {
    problems.push(failure("git.err.noBootstrap", { path: BOOTSTRAP_PATH }));
  } else if (managedHash(root, BOOTSTRAP_PATH) !== expected.sha256) {
    problems.push(failure("git.err.bootstrapChanged", { path: BOOTSTRAP_PATH }));
  }
  return problems;
}

export function planUntrack(ctx) {
  requireRepository(ctx.root);
  const lock = readLock(ctx.root);
  const files = listManagerFiles(ctx, lock);
  const isTracked = (file) => file.state === "tracked" || file.state === "modified";
  const targets = files.filter(
    (file) => isTracked(file) && (file.class === "restorable" || file.class === "generated"),
  );
  const problems = lockProblems(ctx.root, lock);
  if (lock) {
    const changed = targets
      .filter((file) => file.class === "restorable")
      .filter((file) => managedHash(ctx.root, file.path) !== lock.files[file.path].sha256)
      .map((file) => file.path);
    if (changed.length > 0) problems.push(failure("git.err.changed", { list: changed.join(", ") }));
  }
  const unlisted = lock
    ? files.filter(
        (file) => isTracked(file) && RESTORABLE_ROOTS.test(file.path) && file.class === "owned",
      )
    : [];
  return {
    mode: lock ? gitModeOf(lock) : null,
    targets,
    keptTracked: unlisted.map((file) => file.path),
    problems,
    lock,
  };
}

export function verifyPinnedSource(ctx, { from } = {}) {
  const args = [toFs(ctx.root, BOOTSTRAP_PATH), "--verify-source", "--root", ctx.root];
  if (from) args.push("--from", resolve(from));
  const result = spawnSync(process.execPath, args, {
    cwd: ctx.root,
    env: ctx.env,
    encoding: "utf8",
    timeout: CHECK_TIMEOUT_MS,
    windowsHide: true,
  });
  const details = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return { ok: result.status === 0, details };
}

function backupUntrack(ctx, plan) {
  const backupsRoot = join(ctx.paths.runtime, "backups");
  mkdirSync(backupsRoot, { recursive: true });
  const stamp = backupStamp(backupsRoot, ctx.now(), "untrack-");
  const name = `untrack-${stamp}`;
  const dir = join(backupsRoot, name);
  const extras = [LOCK_PATH, ".gitignore", ".gitattributes", "package.json"].filter((path) =>
    existsSync(toFs(ctx.root, path)),
  );
  for (const path of [...plan.targets.map((file) => file.path), ...extras]) {
    const target = join(dir, "files", ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(toFs(ctx.root, path), target);
  }
  writeFileAtomic(
    join(dir, "list.json"),
    jsonText({
      untracked: plan.targets.map(({ path, class: kind }) => ({ path, class: kind })),
      lockBefore: plan.lock,
    }),
  );
  return `.opencode/runtime/backups/${name}`;
}

export function untrackFiles(ctx, plan) {
  const backup = backupUntrack(ctx, plan);
  const input = plan.targets.map((file) => file.path).join("\0");
  const removed = runGit(
    ctx.root,
    ["rm", "--cached", "--quiet", "--pathspec-from-file=-", "--pathspec-file-nul"],
    { input, literal: true },
  );
  if (removed.status !== 0) {
    throw failure("git.err.rmFailed", { reason: removed.stderr.trim() || String(removed.status) });
  }
  writeFileAtomic(toFs(ctx.root, LOCK_PATH), jsonText({ ...plan.lock, gitMode: "pinned" }));
  const ignoreBlock = ensureGitignoreBlock(ctx);
  ensureGitattributesBlock(ctx);
  const scripts = ensurePackageScripts(ctx);
  return { backup, ignoreBlock, scripts };
}

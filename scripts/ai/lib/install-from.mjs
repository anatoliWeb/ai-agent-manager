import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileAtomic } from "./fsutil.mjs";

export const LOCK_PATH = ".opencode/ai-agent-manager.lock.json";
export const MANAGER_NAME = "ai-agent-manager";
export const BACKUP_KEEP = 5;
const BACKUP_PATTERN = /^\d{8}T\d{6}Z$/;
const PLUGIN_NAME = "ai-agent-manager.js";
const PLUGIN_DIRS = [".opencode/plugins", ".opencode/plugin"];
const ENGINE_ENTRY = "scripts/ai/ai-agent.mjs";
const KINDS = { managed: "managed", "managed-optional": "managed", seed: "seed", none: null };

export class InstallFromError extends Error {}

export const engineRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");
const toFs = (root, path) => join(root, ...path.split("/"));
const hashFile = (path) => (existsSync(path) ? sha(readFileSync(path)) : null);

function sortKeys(value) {
  if (Array.isArray(value) || value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys(value[key])]),
  );
}

const jsonText = (value) => `${JSON.stringify(sortKeys(value), null, 2)}\n`;

function samePath(a, b) {
  const norm = (path) => {
    const real = existsSync(path) ? realpathSync(path) : resolve(path);
    return process.platform === "win32" ? real.toLowerCase() : real;
  };
  return norm(a) === norm(b);
}

const ALLOWED_ROOTS = [
  "scripts/ai",
  ".opencode/plugins",
  ".opencode/config",
  ".opencode/profiles",
  ".opencode/agents",
  "tests/ai",
];
const SKIPPED_NAMES = /^(\.env.*|.*\.log|.*\.tmp|Thumbs\.db|\.DS_Store)$/;

function isInside(root, abs) {
  const rel = relative(root, abs);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function checkedPath(raw, { root, label, strict = true, allowLock = false }) {
  const fail = (reason) => {
    throw new InstallFromError(`${label} not allowed: "${raw}" (${reason})`);
  };
  if (typeof raw !== "string" || raw === "") fail("not a path");
  const path = strict ? raw : raw.replace(/\\/g, "/").replace(/\/+$/, "");
  if (/[\0:]/.test(path)) fail("drive letters, streams and NUL bytes are not allowed");
  if (path.includes("\\")) fail("backslashes are not allowed");
  if (path.startsWith("/") || isAbsolute(path)) fail("absolute path");
  if (path.split("/").some((part) => part === "" || part === "." || part === "..")) {
    fail("must be a normalized relative path");
  }
  const allowed =
    ALLOWED_ROOTS.some((base) => path === base || path.startsWith(`${base}/`)) ||
    (allowLock && path === LOCK_PATH);
  if (!allowed) fail("outside the folders the manager owns");
  if (!isInside(root, resolve(root, ...path.split("/")))) fail("outside the project");
  return path;
}

function isExcluded(path) {
  if (SKIPPED_NAMES.test(path.split("/").at(-1))) return true;
  if (path.split("/").includes("node_modules")) return true;
  if (path === ".opencode/runtime" || path.startsWith(".opencode/runtime/")) return true;
  if (
    /^\.opencode\/(local\.json|opencode\.jsonc|package[^/]*\.json|bun\.lock[^/]*|\.gitignore)$/.test(
      path,
    )
  )
    return true;
  return path.endsWith(".log");
}

function walk(base, path, out) {
  if (isExcluded(path)) return;
  const abs = toFs(base, path);
  let stat;
  try {
    stat = lstatSync(abs);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    for (const name of readdirSync(abs).sort()) walk(base, `${path}/${name}`, out);
  } else if (stat.isFile()) {
    out.push(path);
  }
}

function trackedFiles(from, cwd) {
  const text = git(from, cwd, ["ls-files", "-z"], { raw: true });
  const files = text === null ? [] : text.split("\0").filter(Boolean);
  return files.length === 0 ? null : new Set(files);
}

export function loadSource(from, { withTests = false, cwd = tmpdir(), restrictToGit = true } = {}) {
  const manifestPath = join(from, "scripts", "ai", "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new InstallFromError(`not a manager source: ${manifestPath} does not exist`);
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new InstallFromError(`invalid manifest ${manifestPath}: ${error.message}`);
  }
  if (manifest?.name !== MANAGER_NAME) {
    throw new InstallFromError(
      `manifest name must be "${MANAGER_NAME}" (found "${manifest?.name}")`,
    );
  }
  if (typeof manifest.version !== "string" || !manifest.version) {
    throw new InstallFromError("manifest has no version");
  }
  if (!manifest.groups || typeof manifest.groups !== "object") {
    throw new InstallFromError("manifest has no groups");
  }
  const tracked = restrictToGit && isGitTopLevel(from, cwd) ? trackedFiles(from, cwd) : null;
  const files = new Map();
  for (const [name, group] of Object.entries(manifest.groups)) {
    if (!Object.hasOwn(KINDS, group?.install) || !Array.isArray(group.paths)) {
      throw new InstallFromError(`manifest group "${name}" is invalid`);
    }
    const kind = KINDS[group.install];
    if (!kind) continue;
    const entries = group.paths.map((entry) =>
      checkedPath(entry, { root: from, label: "manifest path", strict: false }),
    );
    if (group.install === "managed-optional" && !withTests) continue;
    const found = [];
    for (const entry of entries) walk(from, entry, found);
    for (const path of found) {
      if (files.has(path) || (tracked && !tracked.has(path))) continue;
      const abs = toFs(from, path);
      files.set(path, { kind, abs, sha256: sha(readFileSync(abs)) });
    }
  }
  return { name: manifest.name, version: manifest.version, files };
}

function git(from, cwd, args, { raw = false } = {}) {
  const result = spawnSync("git", ["-C", from, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 3000,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0) return null;
  return raw ? result.stdout : result.stdout.trim() || null;
}

function isGitTopLevel(from, cwd) {
  const top = git(from, cwd, ["rev-parse", "--show-toplevel"]);
  return Boolean(top) && samePath(top, from);
}

export function stripCredentials(url) {
  return url
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, "$1");
}

export function sanitizeRemote(url) {
  if (typeof url !== "string") return null;
  const clean = stripCredentials(url);
  const accepted =
    /^(https?|ssh):\/\/[^\s/]+\/?\S*$/i.test(clean) || /^git@[^\s:/@]+:\S+$/.test(clean);
  return accepted ? clean : null;
}

export function readGitInfo(from, cwd = tmpdir()) {
  if (!isGitTopLevel(from, cwd)) return { commit: null, ref: null, remote: null };
  return {
    commit: git(from, cwd, ["rev-parse", "HEAD"]),
    ref: git(from, cwd, ["describe", "--tags", "--exact-match"]),
    remote: sanitizeRemote(git(from, cwd, ["remote", "get-url", "origin"])),
  };
}

const HEX64 = /^[0-9a-f]{64}$/;
const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function validateLock(lock, root) {
  if (!isPlainObject(lock) || lock.lockVersion !== 1 || !isPlainObject(lock.files)) {
    throw new InstallFromError(`${LOCK_PATH} is invalid: unsupported lock format`);
  }
  for (const [key, entry] of Object.entries(lock.files)) {
    try {
      checkedPath(key, { root, label: "lock key" });
      if (!isPlainObject(entry) || !["managed", "seed"].includes(entry.kind)) {
        throw new InstallFromError(`bad entry for "${key}": kind must be managed or seed`);
      }
      if (typeof entry.sha256 !== "string" || !HEX64.test(entry.sha256)) {
        throw new InstallFromError(`bad entry for "${key}": sha256 must be 64 hex characters`);
      }
    } catch (error) {
      throw new InstallFromError(`${LOCK_PATH} is invalid: ${error.message}`, { cause: error });
    }
  }
  return lock;
}

export function readLock(root) {
  const path = toFs(root, LOCK_PATH);
  if (!existsSync(path)) return null;
  let lock;
  try {
    lock = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new InstallFromError(`${LOCK_PATH} is invalid: ${error.message}`);
  }
  return validateLock(lock, root);
}

export function planFiles({ root, source, lock, force }) {
  const lockFiles = lock?.files ?? {};
  const entries = [];
  const files = {};
  for (const path of [...source.files.keys()].sort()) {
    const { kind, sha256: wanted } = source.files.get(path);
    const current = hashFile(toFs(root, path));
    const recorded = lockFiles[path]?.sha256 ?? null;
    const pristine = recorded !== null && current === recorded;
    const entry = (action, extra = {}) => entries.push({ action, path, kind, ...extra });
    if (current === null) {
      entry("created");
      files[path] = { kind, sha256: wanted };
    } else if (current === wanted) {
      entry("unchanged");
      files[path] = { kind, sha256: wanted };
    } else if (pristine) {
      entry("updated");
      files[path] = { kind, sha256: wanted };
    } else if (kind === "managed" && force) {
      entry("updated", { forced: true });
      files[path] = { kind, sha256: wanted };
    } else {
      entry(kind === "managed" ? "conflict" : "kept", { note: "customized" });
      if (recorded) files[path] = { kind, sha256: recorded };
    }
  }
  for (const path of Object.keys(lockFiles).sort()) {
    if (source.files.has(path)) continue;
    const kind = lockFiles[path].kind;
    const current = hashFile(toFs(root, path));
    if (current === null) continue;
    if (kind === "managed" && current === lockFiles[path].sha256) {
      entries.push({ action: "deleted", path, kind });
    } else {
      entries.push({
        action: "kept",
        path,
        kind,
        note: kind === "managed" ? "removed upstream, modified locally" : "no longer in source",
      });
    }
  }
  return { entries, files };
}

export function guardHost({ root, source, lock, force }) {
  const offenders = [];
  for (const dir of PLUGIN_DIRS) {
    const abs = toFs(root, dir);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) continue;
    for (const name of readdirSync(abs).sort()) {
      const file = join(abs, name);
      if (name === PLUGIN_NAME || !statSync(file).isFile()) continue;
      const text = readFileSync(file, "utf8");
      if (text.includes("ai-agent-manager plugin") || text.includes("scripts/ai/lib/")) {
        offenders.push(`${dir}/${name}`);
      }
    }
  }
  if (offenders.length > 0) {
    throw new InstallFromError(
      `two copies of the plugin would run; remove or rename: ${offenders.join(", ")}`,
    );
  }
  const engine = source.files.get(ENGINE_ENTRY);
  const existing = hashFile(toFs(root, ENGINE_ENTRY));
  if (engine && existing !== null && existing !== engine.sha256 && !lock && !force) {
    throw new InstallFromError(
      `${ENGINE_ENTRY} exists but was not installed by this tool (no ${LOCK_PATH}); rerun with --force to adopt it (a backup is made)`,
    );
  }
}

function backupStamp(backupsRoot, now, prefix = "") {
  for (let at = Math.floor(now / 1000) * 1000; ; at += 1000) {
    const stamp = new Date(at)
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d+Z$/, "Z");
    if (!existsSync(join(backupsRoot, `${prefix}${stamp}`))) return stamp;
  }
}

function pruneBackups(backupsRoot) {
  const names = readdirSync(backupsRoot).filter((name) => BACKUP_PATTERN.test(name));
  for (const name of names.sort().slice(0, -BACKUP_KEEP)) {
    rmSync(join(backupsRoot, name), { recursive: true, force: true });
  }
}

function resolveFrom({ ctx, from }) {
  if (from) return resolve(from);
  const inside = relative(ctx.root, engineRoot);
  if (!inside.startsWith("..") && !isAbsolute(inside)) {
    throw new InstallFromError(
      samePath(ctx.root, engineRoot)
        ? "source and target are the same project"
        : "the running engine is inside the target project; pass --from <clone>",
    );
  }
  return engineRoot;
}

export function describeRef(info) {
  return info.ref ?? (info.commit ? info.commit.slice(0, 7) : "no git");
}

export function installFiles(
  ctx,
  { from, version, withTests = false, dryRun = false, force = false },
) {
  if (!existsSync(ctx.root) || !statSync(ctx.root).isDirectory()) {
    throw new InstallFromError(`target project does not exist: ${ctx.root}`);
  }
  const sourceRoot = resolveFrom({ ctx, from });
  if (!existsSync(sourceRoot)) throw new InstallFromError(`source does not exist: ${sourceRoot}`);
  if (samePath(sourceRoot, ctx.root)) {
    throw new InstallFromError("source and target are the same project");
  }
  const source = loadSource(sourceRoot, { withTests, cwd: ctx.root });
  if (version !== undefined && version !== source.version) {
    throw new InstallFromError(
      `version mismatch: requested ${version}, the source is ${source.version}; check out the matching tag in the clone`,
    );
  }
  const lock = readLock(ctx.root);
  guardHost({ root: ctx.root, source, lock, force });

  const info = readGitInfo(sourceRoot, ctx.root);
  const { entries, files } = planFiles({ root: ctx.root, source, lock, force });
  const newLockText = jsonText({
    lockVersion: 1,
    name: source.name,
    version: source.version,
    ...info,
    withTests,
    files,
  });
  const lockPath = toFs(ctx.root, LOCK_PATH);
  const lockChanged = !existsSync(lockPath) || readFileSync(lockPath, "utf8") !== newLockText;
  const pick = (...actions) =>
    entries.filter((entry) => actions.includes(entry.action)).map((entry) => entry.path);
  const journal = {
    created: pick("created"),
    updated: pick("updated"),
    deleted: pick("deleted"),
    afterSha256: Object.fromEntries(
      [...pick("created"), ...pick("updated")].map((path) => [path, source.files.get(path).sha256]),
    ),
    lockBefore: lock,
    version: source.version,
  };
  const changes = journal.created.length + journal.updated.length + journal.deleted.length;
  const count = (action) => entries.filter((entry) => entry.action === action).length;
  const counts = {
    created: count("created"),
    updated: count("updated"),
    unchanged: count("unchanged"),
    conflicts: count("conflict"),
    kept: count("kept"),
    deleted: count("deleted"),
  };
  let backup = null;
  if (!dryRun && (changes > 0 || lockChanged)) {
    const backupsRoot = join(ctx.paths.runtime, "backups");
    mkdirSync(backupsRoot, { recursive: true });
    const stamp = backupStamp(backupsRoot, ctx.now());
    const dir = join(backupsRoot, stamp);
    for (const path of [...journal.updated, ...journal.deleted]) {
      const target = join(dir, "files", ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(toFs(ctx.root, path), target);
    }
    writeFileAtomic(join(dir, "journal.json"), jsonText(journal));
    for (const path of [...journal.created, ...journal.updated]) {
      writeFileAtomic(toFs(ctx.root, path), readFileSync(source.files.get(path).abs));
    }
    for (const path of journal.deleted) rmSync(toFs(ctx.root, path), { force: true });
    if (lockChanged) writeFileAtomic(lockPath, newLockText);
    pruneBackups(backupsRoot);
    backup = `.opencode/runtime/backups/${stamp}`;
  }
  return {
    source: { name: source.name, version: source.version, ...info },
    entries,
    counts,
    backup,
    dryRun,
    withTests,
  };
}

export function formatInstallFiles(result) {
  const { source, entries, counts, backup, dryRun } = result;
  const lines = [`source: ${source.name} ${source.version} (${describeRef(source)})`];
  for (const entry of entries) {
    if (entry.action === "unchanged") continue;
    if (entry.action === "conflict") {
      lines.push(`conflict (changed in the project): ${entry.path}`);
    } else if (entry.action === "kept") {
      lines.push(`kept (${entry.note}): ${entry.path}`);
    } else {
      lines.push(`${entry.action}${entry.forced ? " (forced)" : ""} ${entry.path}`);
    }
  }
  lines.push(`unchanged: ${counts.unchanged}`);
  lines.push(
    `install --from: created ${counts.created}, updated ${counts.updated}, unchanged ${counts.unchanged}, conflicts ${counts.conflicts}, kept ${counts.kept}, deleted ${counts.deleted}`,
  );
  if (counts.conflicts > 0) {
    lines.push(
      "conflicts skipped: review the files, then rerun with --force to overwrite them (a backup is made) or keep the local changes",
    );
  }
  if (dryRun) lines.push("dry run: nothing written");
  if (backup) lines.push(`backup: ${backup}`);
  return lines;
}

function listBackups(runtime) {
  const dir = join(runtime, "backups");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => BACKUP_PATTERN.test(name))
    .sort();
}

function removeEmptyParents(root, path) {
  for (let dir = dirname(toFs(root, path)); isInside(root, dir); dir = dirname(dir)) {
    try {
      rmdirSync(dir);
    } catch {
      return;
    }
  }
}

function readJournal(path, root) {
  let journal;
  try {
    journal = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InstallFromError(`backup journal is invalid: ${error.message}`);
  }
  const bad = (reason) => new InstallFromError(`backup journal is invalid: ${reason}`);
  if (!isPlainObject(journal)) throw bad("not an object");
  for (const name of ["created", "updated", "deleted"]) {
    if (!Array.isArray(journal[name])) throw bad(`${name} must be a list`);
    for (const entry of journal[name]) {
      checkedPath(entry, { root, label: "journal path", allowLock: true });
    }
  }
  if (journal.lockBefore !== null) {
    if (!isPlainObject(journal.lockBefore)) throw bad("lockBefore must be null or an object");
    validateLock(journal.lockBefore, root);
  }
  if (!isPlainObject(journal.afterSha256)) throw bad("afterSha256 must be an object");
  for (const path of [...journal.created, ...journal.updated]) {
    const hash = journal.afterSha256[path];
    if (typeof hash !== "string" || !HEX64.test(hash)) throw bad(`no valid hash for "${path}"`);
  }
  return journal;
}

export function rollbackInstall(ctx, { backup, force = false } = {}) {
  const names = listBackups(ctx.paths.runtime);
  if (names.length === 0) throw new InstallFromError("no backup to roll back to");
  const stamp = backup ?? names.at(-1);
  if (!names.includes(stamp)) throw new InstallFromError(`backup "${stamp}" does not exist`);
  const dir = join(ctx.paths.runtime, "backups", stamp);
  const journalPath = join(dir, "journal.json");
  if (!existsSync(journalPath)) throw new InstallFromError(`backup "${stamp}" has no journal`);
  const journal = readJournal(journalPath, ctx.root);
  if (journal.rolledBack) {
    throw new InstallFromError(`backup "${stamp}" was already rolled back`);
  }
  const changedAfter = [
    ...[...journal.created, ...journal.updated].filter((path) => {
      const current = hashFile(toFs(ctx.root, path));
      return current !== null && current !== journal.afterSha256[path];
    }),
    ...journal.deleted.filter((path) => existsSync(toFs(ctx.root, path))),
  ];
  if (changedAfter.length > 0 && !force) {
    throw new InstallFromError(
      `files changed after the install: ${changedAfter.join(", ")}; rerun with --force to roll back anyway (the current content is backed up first)`,
    );
  }
  let safety = null;
  if (changedAfter.length > 0) {
    const name = `rollback-${backupStamp(dir, ctx.now(), "rollback-")}`;
    for (const path of changedAfter) {
      const target = join(dir, name, "files", ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(toFs(ctx.root, path), target);
    }
    safety = `.opencode/runtime/backups/${stamp}/${name}`;
  }
  const restored = [];
  const removed = [];
  for (const path of [...journal.updated, ...journal.deleted]) {
    const saved = join(dir, "files", ...path.split("/"));
    if (!existsSync(saved)) continue;
    writeFileAtomic(toFs(ctx.root, path), readFileSync(saved));
    restored.push(path);
  }
  for (const path of journal.created) {
    if (!existsSync(toFs(ctx.root, path))) continue;
    rmSync(toFs(ctx.root, path), { force: true });
    removeEmptyParents(ctx.root, path);
    removed.push(path);
  }
  const lockPath = toFs(ctx.root, LOCK_PATH);
  let lockAction;
  if (journal.lockBefore === null) {
    rmSync(lockPath, { force: true });
    lockAction = "lock removed";
  } else {
    writeFileAtomic(lockPath, jsonText(journal.lockBefore));
    lockAction = "lock restored";
  }
  writeFileAtomic(journalPath, jsonText({ ...journal, rolledBack: true }));
  return { backup: stamp, restored, removed, lock: lockAction, safetyBackup: safety };
}
export function formatRollback(result) {
  return [
    ...result.restored.map((path) => `restored ${path}`),
    ...result.removed.map((path) => `removed ${path}`),
    result.lock,
    ...(result.safetyBackup
      ? [`current content of changed files saved: ${result.safetyBackup}`]
      : []),
    `install --rollback: restored ${result.restored.length}, removed ${result.removed.length}`,
    `backup kept: .opencode/runtime/backups/${result.backup}`,
  ];
}

export function versionInfo(ctx) {
  const manifestPath = join(ctx.root, "scripts", "ai", "manifest.json");
  let version = "unknown";
  try {
    version = JSON.parse(readFileSync(manifestPath, "utf8")).version ?? "unknown";
  } catch {
    version = "unknown";
  }
  const lock = readLock(ctx.root);
  if (!lock) return { version, installed: false, lock: null };
  const kinds = { managed: 0, seed: 0 };
  let modified = 0;
  for (const [path, entry] of Object.entries(lock.files)) {
    kinds[entry.kind] = (kinds[entry.kind] ?? 0) + 1;
    if (entry.kind === "managed" && hashFile(toFs(ctx.root, path)) !== entry.sha256) modified += 1;
  }
  return {
    version,
    installed: true,
    lock: {
      version: lock.version,
      ref: lock.ref ?? null,
      commit: lock.commit ?? null,
      remote: lock.remote ?? null,
      withTests: Boolean(lock.withTests),
      files: kinds,
      locallyModified: modified,
    },
  };
}

export function formatVersion(info) {
  const lines = [`ai-agent-manager ${info.version}`];
  if (!info.installed) {
    lines.push("not installed from a clone (no lock file)");
    return lines;
  }
  const { lock } = info;
  lines.push(
    `ref: ${lock.ref ?? "none"}`,
    `commit: ${lock.commit ?? "none"}`,
    `remote: ${lock.remote ?? "none"}`,
    `files: managed ${lock.files.managed}, seed ${lock.files.seed}`,
    `with tests: ${lock.withTests ? "yes" : "no"}`,
    `locally modified: ${lock.locallyModified}`,
  );
  return lines;
}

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
import { devNull, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileAtomic } from "./fsutil.mjs";
import { translate } from "./i18n/index.mjs";

export const LOCK_PATH = ".opencode/ai-agent-manager.lock.json";
export const BOOTSTRAP_PATH = ".opencode/ai-agent-bootstrap.mjs";
export const MANAGER_NAME = "ai-agent-manager";
export const GIT_MODES = ["vendored", "pinned"];
export const BACKUP_KEEP = 5;
const BACKUP_PATTERN = /^\d{8}T\d{6}Z$/;
const PLUGIN_NAME = "ai-agent-manager.js";
const PLUGIN_DIRS = [".opencode/plugins", ".opencode/plugin"];
const ENGINE_ENTRY = "scripts/ai/ai-agent.mjs";
const KINDS = { managed: "managed", "managed-optional": "managed", seed: "seed", none: null };
const FETCHABLE_REMOTE = /^(https:\/\/|ssh:\/\/)\S+$|^git@[^\s:/@]+:\S+$/i;
const COMMIT = /^[0-9a-f]{40,64}$/;

export const plain = (key, params) => translate("en", key, params);
export const ref = (key) => ({ ref: key });

function render(t, key, params) {
  const resolved = Object.fromEntries(
    Object.entries(params).map(([name, value]) => [
      name,
      value instanceof InstallFromError ? value.localize(t) : value?.ref ? t(value.ref) : value,
    ]),
  );
  return t(key, resolved);
}

export class InstallFromError extends Error {
  constructor(key, params = {}) {
    super(render(plain, key, params));
    this.key = key;
    this.params = params;
  }

  localize(t) {
    return render(t, this.key, this.params);
  }
}

export const failure = (key, params) => new InstallFromError(key, params);

export const engineRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");
export const toFs = (root, path) => join(root, ...path.split("/"));
export const hashFile = (path) => (existsSync(path) ? sha(readFileSync(path)) : null);

const normalizeEol = (buffer) =>
  Buffer.from(buffer.toString("latin1").replace(/\r\n/g, "\n"), "latin1");

export const textHash = (content) => sha(content.includes(0) ? content : normalizeEol(content));

export function managedHash(root, path) {
  const abs = toFs(root, path);
  return existsSync(abs) ? textHash(readFileSync(abs)) : null;
}

export function gitHardening() {
  const file = process.env.AI_AGENT_ALLOW_FILE_PROTOCOL === "1" ? "always" : "user";
  return [
    "-c",
    "core.fsmonitor=false",
    "-c",
    `core.hooksPath=${devNull}`,
    "-c",
    "protocol.ext.allow=never",
    "-c",
    `protocol.file.allow=${file}`,
  ];
}

export function resolveReal(path) {
  const rest = [];
  let probe = resolve(path);
  for (;;) {
    try {
      return join(realpathSync(probe), ...rest);
    } catch (error) {
      const parent = dirname(probe);
      if (parent === probe) throw error;
      rest.unshift(basename(probe));
      probe = parent;
    }
  }
}

export function isRealInside(root, abs) {
  const rel = relative(resolveReal(root), resolveReal(abs));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export function assertInsideReal(root, paths) {
  for (const path of paths) {
    if (!isRealInside(root, dirname(toFs(root, path)))) {
      throw failure("install.err.linkEscape", { path });
    }
  }
}

function sortKeys(value) {
  if (Array.isArray(value) || value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys(value[key])]),
  );
}

export const jsonText = (value) => `${JSON.stringify(sortKeys(value), null, 2)}\n`;

export const gitModeOf = (lock) => lock?.gitMode ?? "vendored";
export const isFetchableRemote = (remote) =>
  typeof remote === "string" && FETCHABLE_REMOTE.test(remote);

export const isRelativePosix = (path) =>
  typeof path === "string" &&
  path !== "" &&
  !/[\0:\\]/.test(path) &&
  !path.startsWith("/") &&
  path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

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
const ALLOWED_FILES = [BOOTSTRAP_PATH];
const SKIPPED_NAMES = /^(\.env.*|.*\.log|.*\.tmp|Thumbs\.db|\.DS_Store)$/;

function isInside(root, abs) {
  const rel = relative(root, abs);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function checkedPath(raw, { root, label, strict = true, allowLock = false }) {
  const fail = (reason) => {
    throw failure("install.err.pathNotAllowed", { label, path: raw, reason: ref(reason) });
  };
  if (typeof raw !== "string" || raw === "") fail("install.reason.notPath");
  const path = strict ? raw : raw.replace(/\\/g, "/").replace(/\/+$/, "");
  if (/[\0:]/.test(path)) fail("install.reason.drive");
  if (path.includes("\\")) fail("install.reason.backslash");
  if (path.startsWith("/") || isAbsolute(path)) fail("install.reason.absolute");
  if (path.split("/").some((part) => part === "" || part === "." || part === "..")) {
    fail("install.reason.normalized");
  }
  const allowed =
    ALLOWED_ROOTS.some((base) => path === base || path.startsWith(`${base}/`)) ||
    ALLOWED_FILES.includes(path) ||
    (allowLock && path === LOCK_PATH);
  if (!allowed) fail("install.reason.unowned");
  if (!isInside(root, resolve(root, ...path.split("/")))) fail("install.reason.outside");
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
    throw failure("install.err.notSource", { path: manifestPath });
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw failure("install.err.manifestInvalid", { path: manifestPath, reason: error.message });
  }
  if (manifest?.name !== MANAGER_NAME) {
    throw failure("install.err.manifestName", { expected: MANAGER_NAME, found: manifest?.name });
  }
  if (typeof manifest.version !== "string" || !manifest.version) {
    throw failure("install.err.manifestVersion");
  }
  if (!manifest.groups || typeof manifest.groups !== "object") {
    throw failure("install.err.manifestGroups");
  }
  const tracked = restrictToGit && isGitTopLevel(from, cwd) ? trackedFiles(from, cwd) : null;
  const files = new Map();
  for (const [name, group] of Object.entries(manifest.groups)) {
    if (!Object.hasOwn(KINDS, group?.install) || !Array.isArray(group.paths)) {
      throw failure("install.err.groupInvalid", { name });
    }
    const kind = KINDS[group.install];
    if (!kind) continue;
    const entries = group.paths.map((entry) =>
      checkedPath(entry, {
        root: from,
        label: ref("install.label.manifestPath"),
        strict: false,
      }),
    );
    if (group.install === "managed-optional" && !withTests) continue;
    const found = [];
    for (const entry of entries) walk(from, entry, found);
    for (const path of found) {
      if (files.has(path) || (tracked && !tracked.has(path))) continue;
      const abs = toFs(from, path);
      files.set(path, { kind, abs, sha256: managedHash(from, path) });
    }
  }
  return { name: manifest.name, version: manifest.version, files };
}

function git(from, cwd, args, { raw = false } = {}) {
  const result = spawnSync("git", [...gitHardening(), "-C", from, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10000,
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
    .replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)@/i, (_, scheme, userinfo) => {
      const user = /^(ssh|git\+ssh):\/\//i.test(scheme) ? userinfo.split(":")[0] : "";
      return user ? `${scheme}${user}@` : scheme;
    });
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
    remote: sanitizeRemote(git(from, cwd, ["config", "--get", "remote.origin.url"])),
  };
}

function isCleanCheckout(from, cwd) {
  return git(from, cwd, ["status", "--porcelain", "--untracked-files=no"], { raw: true }) === "";
}

export function registeredSubmodules(root) {
  if (!existsSync(join(root, ".gitmodules"))) return [];
  const text = git(
    root,
    root,
    ["config", "-f", ".gitmodules", "--null", "--get-regexp", "^submodule\\..*\\.path$"],
    { raw: true },
  );
  return (text ?? "")
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.slice(entry.indexOf("\n") + 1).replace(/\\/g, "/"))
    .filter(isRelativePosix);
}

function detectSubmodule(root, sourceRoot) {
  return registeredSubmodules(root).find((path) => samePath(toFs(root, path), sourceRoot)) ?? null;
}

export function submoduleStatus(root, lock) {
  if (!lock?.submodule) return null;
  const dir = toFs(root, lock.submodule);
  const initialised = existsSync(join(dir, ".git"));
  const head = initialised ? git(dir, root, ["rev-parse", "HEAD"]) : null;
  return {
    path: lock.submodule,
    initialised,
    head,
    matches: head !== null && head === lock.commit,
  };
}

const HEX64 = /^[0-9a-f]{64}$/;
const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const invalidLock = (reason) => failure("install.err.lockInvalid", { lock: LOCK_PATH, reason });

export function validateLock(lock, root) {
  if (!isPlainObject(lock) || lock.lockVersion !== 1 || !isPlainObject(lock.files)) {
    throw invalidLock(failure("install.err.lockUnsupported"));
  }
  if (lock.gitMode !== undefined && !GIT_MODES.includes(lock.gitMode)) {
    throw invalidLock(failure("install.err.lockGitMode"));
  }
  if (lock.gitMode === "pinned" && !(COMMIT.test(lock.commit) && isFetchableRemote(lock.remote))) {
    throw invalidLock(failure("install.err.lockPinned"));
  }
  if (lock.submodule !== undefined && !isRelativePosix(lock.submodule)) {
    throw invalidLock(failure("install.err.lockSubmodule"));
  }
  for (const [key, entry] of Object.entries(lock.files)) {
    try {
      checkedPath(key, { root, label: ref("install.label.lockKey") });
      if (!isPlainObject(entry) || !["managed", "seed"].includes(entry.kind)) {
        throw failure("install.err.lockKind", { key });
      }
      if (typeof entry.sha256 !== "string" || !HEX64.test(entry.sha256)) {
        throw failure("install.err.lockHash", { key });
      }
    } catch (error) {
      throw invalidLock(error);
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
    throw invalidLock(error.message);
  }
  return validateLock(lock, root);
}

export function planFiles({ root, source, lock, force }) {
  const lockFiles = lock?.files ?? {};
  const entries = [];
  const files = {};
  for (const path of [...source.files.keys()].sort()) {
    const { kind, sha256: wanted } = source.files.get(path);
    const current = managedHash(root, path);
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
    const current = managedHash(root, path);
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
    throw failure("install.err.twoPlugins", { list: offenders.join(", ") });
  }
  const engine = source.files.get(ENGINE_ENTRY);
  const existing = managedHash(root, ENGINE_ENTRY);
  if (engine && existing !== null && existing !== engine.sha256 && !lock && !force) {
    throw failure("install.err.unmanagedEngine", { engine: ENGINE_ENTRY, lock: LOCK_PATH });
  }
}

export function backupStamp(backupsRoot, now, prefix = "") {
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
    throw failure(
      samePath(ctx.root, engineRoot) ? "install.err.sameProject" : "install.err.insideTarget",
    );
  }
  return engineRoot;
}

export function describeRef(info, t = plain) {
  return info.ref ?? (info.commit ? info.commit.slice(0, 7) : t("install.noGit"));
}

function pinnedProblem(info, clean) {
  if (!info.commit) return "install.err.pinnedNoCommit";
  if (!isFetchableRemote(info.remote)) return "install.err.pinnedNoRemote";
  if (!clean) return "install.err.pinnedDirty";
  return null;
}

function chooseGitMode({ requested, lock, problem }) {
  if (requested !== undefined && !GIT_MODES.includes(requested)) {
    throw failure("install.err.gitModeUnknown", { mode: requested });
  }
  if (lock) {
    const current = gitModeOf(lock);
    if (requested !== undefined && requested !== current) {
      throw failure("install.err.gitModeSwitch", { current, requested });
    }
    return current;
  }
  return requested ?? (problem ? "vendored" : "pinned");
}

export function installFiles(
  ctx,
  { from, version, withTests = false, dryRun = false, force = false, gitMode },
) {
  if (!existsSync(ctx.root) || !statSync(ctx.root).isDirectory()) {
    throw failure("install.err.noTarget", { path: ctx.root });
  }
  const sourceRoot = resolveFrom({ ctx, from });
  if (!existsSync(sourceRoot)) throw failure("install.err.noSource", { path: sourceRoot });
  if (samePath(sourceRoot, ctx.root)) throw failure("install.err.sameProject");
  const source = loadSource(sourceRoot, { withTests, cwd: ctx.root });
  if (version !== undefined && version !== source.version) {
    throw failure("install.err.versionMismatch", { requested: version, actual: source.version });
  }
  const lock = readLock(ctx.root);
  guardHost({ root: ctx.root, source, lock, force });

  const info = readGitInfo(sourceRoot, ctx.root);
  const problem = pinnedProblem(info, isCleanCheckout(sourceRoot, ctx.root));
  const mode = chooseGitMode({ requested: gitMode, lock, problem });
  if (mode === "pinned" && problem) throw failure(problem);
  const submodule =
    detectSubmodule(ctx.root, sourceRoot) ??
    (lock?.submodule && info.commit === lock.commit ? lock.submodule : null);
  const { entries, files } = planFiles({ root: ctx.root, source, lock, force });
  const newLockText = jsonText({
    lockVersion: 1,
    name: source.name,
    version: source.version,
    ...info,
    withTests,
    gitMode: mode,
    ...(submodule ? { submodule } : {}),
    files,
  });
  const lockPath = toFs(ctx.root, LOCK_PATH);
  const lockChanged =
    !existsSync(lockPath) || readFileSync(lockPath, "utf8").replace(/\r\n/g, "\n") !== newLockText;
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
    assertInsideReal(ctx.root, [
      LOCK_PATH,
      ".opencode/runtime/backups/x",
      ...journal.created,
      ...journal.updated,
      ...journal.deleted,
    ]);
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
    gitMode: mode,
    submodule,
  };
}

const NOTE_KEYS = {
  customized: "install.note.customized",
  "removed upstream, modified locally": "install.note.removedModified",
  "no longer in source": "install.note.noLongerInSource",
};

export function formatInstallFiles(result, t = plain) {
  const { source, entries, counts, backup, dryRun, gitMode, submodule } = result;
  const lines = [
    t("install.line.source", {
      name: source.name,
      version: source.version,
      ref: describeRef(source, t),
    }),
  ];
  for (const entry of entries) {
    if (entry.action === "unchanged") continue;
    if (entry.action === "conflict") {
      lines.push(t("install.line.conflict", { path: entry.path }));
    } else if (entry.action === "kept") {
      lines.push(t("install.line.kept", { note: t(NOTE_KEYS[entry.note]), path: entry.path }));
    } else {
      const forced = entry.forced ? t("install.line.forced") : "";
      lines.push(`${t(`install.action.${entry.action}`)}${forced} ${entry.path}`);
    }
  }
  lines.push(t("install.line.unchanged", { count: counts.unchanged }));
  lines.push(t("install.line.summary", counts));
  if (counts.conflicts > 0) lines.push(t("install.line.conflictsHint"));
  if (submodule) lines.push(t("install.line.submodule", { path: submodule }));
  if (gitMode === "pinned") lines.push(t("install.line.pinned", { bootstrap: BOOTSTRAP_PATH }));
  else if (submodule || (source.commit && source.remote)) {
    lines.push(t("install.line.vendoredHint"));
  }
  if (dryRun) lines.push(t("install.line.dryRun"));
  if (backup) lines.push(t("install.line.backup", { path: backup }));
  return lines;
}

function listBackups(runtime) {
  const dir = join(runtime, "backups");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => BACKUP_PATTERN.test(name))
    .sort();
}

export function removeEmptyParents(root, path) {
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
    throw failure("install.err.journalInvalid", { reason: error.message });
  }
  const bad = (key, params) =>
    failure("install.err.journalInvalid", { reason: failure(key, params) });
  if (!isPlainObject(journal)) throw bad("install.err.journalNotObject");
  for (const name of ["created", "updated", "deleted"]) {
    if (!Array.isArray(journal[name])) throw bad("install.err.journalList", { name });
    for (const entry of journal[name]) {
      checkedPath(entry, {
        root,
        label: ref("install.label.journalPath"),
        allowLock: true,
      });
    }
  }
  if (journal.lockBefore !== null) {
    if (!isPlainObject(journal.lockBefore)) throw bad("install.err.journalLockBefore");
    validateLock(journal.lockBefore, root);
  }
  if (!isPlainObject(journal.afterSha256)) throw bad("install.err.journalAfter");
  for (const path of [...journal.created, ...journal.updated]) {
    const hash = journal.afterSha256[path];
    if (typeof hash !== "string" || !HEX64.test(hash))
      throw bad("install.err.journalHash", { path });
  }
  return journal;
}

export function rollbackInstall(ctx, { backup, force = false } = {}) {
  const names = listBackups(ctx.paths.runtime);
  if (names.length === 0) throw failure("install.err.noBackup");
  const stamp = backup ?? names.at(-1);
  if (!names.includes(stamp)) throw failure("install.err.backupMissing", { stamp });
  const dir = join(ctx.paths.runtime, "backups", stamp);
  const journalPath = join(dir, "journal.json");
  if (!existsSync(journalPath)) throw failure("install.err.backupNoJournal", { stamp });
  const journal = readJournal(journalPath, ctx.root);
  if (journal.rolledBack) {
    throw failure("install.err.alreadyRolledBack", { stamp });
  }
  assertInsideReal(ctx.root, [...journal.created, ...journal.updated, ...journal.deleted]);
  const changedAfter = [
    ...[...journal.created, ...journal.updated].filter((path) => {
      const current = managedHash(ctx.root, path);
      return current !== null && current !== journal.afterSha256[path];
    }),
    ...journal.deleted.filter((path) => existsSync(toFs(ctx.root, path))),
  ];
  if (changedAfter.length > 0 && !force) {
    throw failure("install.err.changedAfter", { list: changedAfter.join(", ") });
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

export function formatRollback(result, t = plain) {
  return [
    ...result.restored.map((path) => t("install.rollback.restored", { path })),
    ...result.removed.map((path) => t("install.rollback.removed", { path })),
    t(
      result.lock === "lock removed"
        ? "install.rollback.lockRemoved"
        : "install.rollback.lockRestored",
    ),
    ...(result.safetyBackup ? [t("install.rollback.safety", { path: result.safetyBackup })] : []),
    t("install.rollback.summary", {
      restored: result.restored.length,
      removed: result.removed.length,
    }),
    t("install.rollback.kept", { backup: result.backup }),
  ];
}

export function lockState(root) {
  const lock = readLock(root);
  if (!lock) return null;
  const modified = [];
  const missing = [];
  for (const [path, entry] of Object.entries(lock.files)) {
    if (entry.kind !== "managed") continue;
    const current = managedHash(root, path);
    if (current === null) missing.push(path);
    else if (current !== entry.sha256) modified.push(path);
  }
  return { lock, modified, missing };
}

export function versionInfo(ctx) {
  const manifestPath = join(ctx.root, "scripts", "ai", "manifest.json");
  let manifest = {};
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    manifest = {};
  }
  const version = manifest.version ?? "unknown";
  const compat = isPlainObject(manifest.compat) ? manifest.compat : null;
  const state = lockState(ctx.root);
  if (!state) return { version, compat, installed: false, lock: null };
  const { lock, modified, missing } = state;
  const kinds = { managed: 0, seed: 0 };
  for (const entry of Object.values(lock.files)) kinds[entry.kind] += 1;
  return {
    version,
    compat,
    installed: true,
    lock: {
      version: lock.version,
      ref: lock.ref ?? null,
      commit: lock.commit ?? null,
      remote: lock.remote ?? null,
      gitMode: gitModeOf(lock),
      submodule: submoduleStatus(ctx.root, lock),
      withTests: Boolean(lock.withTests),
      files: kinds,
      locallyModified: modified.length + missing.length,
    },
  };
}

const yesNo = (t, value) => t(value ? "install.yes" : "install.no");

export function formatVersion(info, t = plain) {
  const lines = [`ai-agent-manager ${info.version}`];
  const none = t("install.none");
  if (!info.installed) {
    lines.push(t("install.version.notInstalled"));
  } else {
    const { lock } = info;
    lines.push(
      t("install.version.ref", { value: lock.ref ?? none }),
      t("install.version.commit", { value: lock.commit ?? none }),
      t("install.version.remote", { value: lock.remote ?? none }),
      t("install.version.gitMode", { value: lock.gitMode }),
    );
    if (lock.submodule) {
      lines.push(
        t("install.version.submodule", {
          path: lock.submodule.path,
          initialised: yesNo(t, lock.submodule.initialised),
          matches: yesNo(t, lock.submodule.matches),
        }),
      );
    }
    lines.push(
      t("install.version.files", lock.files),
      t("install.version.withTests", { value: yesNo(t, lock.withTests) }),
      t("install.version.modified", { count: lock.locallyModified }),
    );
  }
  if (info.compat) {
    lines.push(
      t("install.version.compat", {
        node: info.compat.node ?? none,
        opencode: info.compat.opencode ?? none,
      }),
    );
  }
  return lines;
}

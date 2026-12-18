#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { devNull, homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LOCK = ".opencode/ai-agent-manager.lock.json";
const GIT_HARDENING = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  `core.hooksPath=${devNull}`,
  "-c",
  "protocol.ext.allow=never",
  "-c",
  `protocol.file.allow=${process.env.AI_AGENT_ALLOW_FILE_PROTOCOL === "1" ? "always" : "user"}`,
];
const ENGINE = "scripts/ai/ai-agent.mjs";
const MANIFEST = "scripts/ai/manifest.json";
const COMMIT = /^[0-9a-f]{40,64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const FETCHABLE = /^(https:\/\/|ssh:\/\/)\S+$|^git@[^\s:/@]+:\S+$/i;

const TEXT = {
  en: {
    start: "ai-agent-manager {version} pinned at {commit}",
    upToDate: "up to date: the engine matches the lock",
    source: "source: {dir}",
    submodule: "initialising the submodule {path}",
    cloning: "cloning {remote}",
    verified: "verified: commit, tag, manifest and {count} managed files match the lock",
    checked: "check only: nothing was written to the project",
    installing: "installing from the verified source",
    next: "next: {command} doctor, then validate",
    error: "error: {message}",
  },
  uk: {
    start: "ai-agent-manager {version}, зафіксовано {commit}",
    upToDate: "актуально: рушій збігається з lock-файлом",
    source: "джерело: {dir}",
    submodule: "ініціалізація субмодуля {path}",
    cloning: "клонування {remote}",
    verified:
      "перевірено: коміт, тег, маніфест і {count} керованих файлів збігаються з lock-файлом",
    checked: "лише перевірка: у проєкт нічого не записано",
    installing: "встановлення з перевіреного джерела",
    next: "далі: {command} doctor, потім validate",
    error: "помилка: {message}",
  },
};

const redact = (text) =>
  String(text)
    .replace(/(https?:\/\/)[^\s/?#]*@/gi, "$1***@")
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s/?#:@]*):[^\s/?#@]*@/gi, "$1:***@");

class Stop extends Error {
  constructor(code, message, details = []) {
    super(redact(message));
    this.code = code;
    this.details = details.map(redact);
  }
}

function languageOf(env) {
  for (const name of ["AI_LANG", "LC_ALL", "LC_MESSAGES", "LANG"]) {
    const value = String(env[name] ?? "").toLowerCase();
    if (value && value !== "auto" && value !== "c" && value !== "posix") {
      return value.startsWith("uk") ? "uk" : "en";
    }
  }
  return "en";
}

const inside = (root, path) => join(root, ...path.split("/"));

function hashOf(root, path) {
  const file = inside(root, path);
  if (!existsSync(file)) return null;
  const content = readFileSync(file);
  const text = content.includes(0)
    ? content
    : Buffer.from(content.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
  return createHash("sha256").update(text).digest("hex");
}
const isSafeSubmodule = (path) =>
  typeof path === "string" &&
  /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(path) &&
  path.split("/").every((part) => part !== "." && part !== "..");

function commandOf(root, lock) {
  if (lock.gitMode !== "submodule") return "node scripts/ai/ai-agent.mjs";
  const direct = `node ${lock.submodule}/scripts/ai/ai-agent.mjs --root .`;
  try {
    const scripts = JSON.parse(readFileSync(inside(root, "package.json"), "utf8")).scripts;
    if (scripts?.["ai-agent"] === direct) return "npm run ai-agent --";
  } catch {
    // no readable package.json: use the direct command
  }
  return direct;
}

const isSafePath = (path) =>
  typeof path === "string" &&
  path !== "" &&
  !/[\0:\\]/.test(path) &&
  !path.startsWith("/") &&
  path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

function parseArgs(argv) {
  const options = { check: false, verifySource: false };
  const values = { "--from": "from", "--remote": "remote", "--root": "root" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") options.check = true;
    else if (arg === "--verify-source") options.verifySource = options.check = true;
    else if (values[arg]) {
      const value = argv[(i += 1)];
      if (!value) throw new Stop(2, `option ${arg} needs a value`);
      options[values[arg]] = value;
    } else {
      throw new Stop(
        2,
        `unknown option ${arg}; usage: node .opencode/ai-agent-bootstrap.mjs [--check] [--from <dir>] [--remote <url-or-path>] [--root <dir>]`,
      );
    }
  }
  return options;
}

function readLock(root) {
  const path = inside(root, LOCK);
  if (!existsSync(path)) throw new Stop(2, `${LOCK} not found in ${root}`);
  let lock;
  try {
    lock = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Stop(2, `${LOCK} is not valid JSON: ${error.message}`);
  }
  const text = (key) => typeof lock?.[key] === "string" && lock[key] !== "";
  const complete =
    lock?.lockVersion === 1 &&
    lock.name === "ai-agent-manager" &&
    text("version") &&
    text("remote") &&
    COMMIT.test(lock.commit) &&
    lock.files !== null &&
    typeof lock.files === "object";
  if (!complete) {
    throw new Stop(2, `${LOCK} has no version, commit and remote; reinstall with install --from`);
  }
  for (const [file, entry] of Object.entries(lock.files)) {
    if (!isSafePath(file) || !HEX64.test(entry?.sha256 ?? "")) {
      throw new Stop(2, `${LOCK} has an invalid entry: ${file}`);
    }
  }
  if (
    (lock.gitMode === "submodule" || lock.submodule !== undefined) &&
    !isSafeSubmodule(lock.submodule)
  ) {
    throw new Stop(2, `${LOCK} has an invalid submodule path`);
  }
  return lock;
}

const managedEntries = (lock) =>
  Object.entries(lock.files).filter(([, entry]) => entry.kind === "managed");

function sourceEntries(root, lock) {
  if (lock.gitMode !== "submodule") return managedEntries(lock);
  return Object.entries(lock.files).filter(
    ([path, entry]) =>
      entry.kind === "managed" || (entry.kind === "seed" && hashOf(root, path) === entry.sha256),
  );
}

function isUpToDate(root, lock) {
  if (lock.gitMode === "submodule") {
    const dir = inside(root, lock.submodule);
    const owned = Object.entries(lock.files).filter(([, entry]) => entry.kind !== "seed");
    return (
      existsSync(join(dir, ".git")) &&
      git(dir, ["rev-parse", "HEAD"]) === lock.commit &&
      existsSync(inside(root, ".opencode/opencode.jsonc")) &&
      owned.every(([path, entry]) => hashOf(root, path) === entry.sha256)
    );
  }
  if (!existsSync(inside(root, ENGINE))) return false;
  return managedEntries(lock).every(([path, entry]) => hashOf(root, path) === entry.sha256);
}

function git(dir, args, { raw = false } = {}) {
  const result = spawnSync("git", [...GIT_HARDENING, "-C", dir, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    windowsHide: true,
    timeout: 300000,
  });
  if (result.status !== 0) return null;
  return raw ? result.stdout : result.stdout.trim();
}

function samePath(a, b) {
  const norm = (path) => {
    const real = realpathSync(path);
    return process.platform === "win32" ? real.toLowerCase() : real;
  };
  return norm(a) === norm(b);
}

function verifySource(source, lock, submodule, root) {
  const top = git(source, ["rev-parse", "--show-toplevel"]);
  if (!top || !samePath(top, source)) return ["the source is not the top folder of a Git checkout"];
  const problems = [];
  const head = git(source, ["rev-parse", "HEAD"]);
  if (head !== lock.commit) {
    problems.push(
      submodule
        ? `the submodule ${submodule} is at ${head}, but the lock pins ${lock.commit}; fix: git -C ${submodule} checkout ${lock.commit}, or run install --from ${submodule} to pin the new commit`
        : `commit ${head} is not the pinned ${lock.commit}`,
    );
  }
  if (lock.ref) {
    const tagged = git(source, ["rev-parse", `refs/tags/${lock.ref}^{commit}`]);
    if (tagged !== lock.commit) {
      problems.push(`tag ${lock.ref} points to ${tagged ?? "nothing"}, not to the pinned commit`);
    }
  }
  let manifest = {};
  try {
    manifest = JSON.parse(readFileSync(inside(source, MANIFEST), "utf8").replace(/^\uFEFF/, ""));
  } catch {
    problems.push(`${MANIFEST} is missing or invalid`);
  }
  if (manifest.name !== "ai-agent-manager") problems.push(`manifest name is ${manifest.name}`);
  if (manifest.version !== lock.version) {
    problems.push(`manifest version ${manifest.version} is not the pinned ${lock.version}`);
  }
  for (const [path, entry] of sourceEntries(root, lock)) {
    if (hashOf(source, path) !== entry.sha256) problems.push(`${path} differs from the lock`);
  }
  if (git(source, ["status", "--porcelain", "--untracked-files=no"]) !== "") {
    problems.push("the source has uncommitted changes");
  }
  return problems;
}

function cacheRoot(env) {
  if (env.AI_AGENT_CACHE) return resolve(env.AI_AGENT_CACHE);
  const base =
    process.platform === "win32"
      ? env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
      : env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "ai-agent-manager");
}

function remoteOf(options, lock) {
  if (options.remote) {
    const value = options.remote;
    if (existsSync(value)) return resolve(value);
    if (/^-|^[a-z0-9+.-]*::/i.test(value) || !FETCHABLE.test(value)) {
      throw new Stop(
        2,
        `unusable --remote: ${value}; use an https or ssh address or an existing local folder`,
      );
    }
    return value;
  }
  const clean = stripUrl(lock.remote);
  if (!FETCHABLE.test(clean)) {
    throw new Stop(2, "the lock remote is not an https or ssh address; pass --from or --remote");
  }
  return clean;
}

function cloneSource(remote, lock, target, say) {
  say("cloning", { remote: redact(remote) });
  mkdirSync(dirname(target), { recursive: true });
  rmSync(target, { recursive: true, force: true });
  const cloned = spawnSync(
    "git",
    [...GIT_HARDENING, "clone", "--no-checkout", "--", remote, target],
    {
      encoding: "utf8",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      windowsHide: true,
      timeout: 600000,
    },
  );
  if (cloned.status !== 0) throw new Stop(1, `git clone failed: ${cloned.stderr.trim()}`);
  if (git(target, ["checkout", "--detach", lock.commit]) === null) {
    throw new Stop(1, `the pinned commit ${lock.commit} is not in ${remote}`);
  }
  git(target, ["remote", "set-url", "origin", lock.remote]);
}

const stripUrl = (url) =>
  url
    .trim()
    .replace(/[?#].*$/, "")
    .replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)@/i, (_, scheme, userinfo) => {
      const user = /^(ssh|git\+ssh):\/\//i.test(scheme) ? userinfo.split(":")[0] : "";
      return user ? `${scheme}${user}@` : scheme;
    });

function hasHiddenParts(url) {
  if (/[?#]/.test(url)) return true;
  const authority = /^([a-z][a-z0-9+.-]*):\/\/([^/]*)@/i.exec(url.trim());
  if (!authority) return false;
  return !/^(ssh|git\+ssh)$/i.test(authority[1]) || authority[2].includes(":");
}

function submoduleUrl(root, path) {
  const listed = git(root, ["config", "-f", ".gitmodules", "--null", "--get-regexp", "path$"], {
    raw: true,
  });
  for (const entry of (listed ?? "").split("\0").filter(Boolean)) {
    const [key, value] = entry.split("\n");
    if (/^submodule\..+\.path$/.test(key) && value?.replace(/\\/g, "/") === path) {
      return git(root, ["config", "-f", ".gitmodules", "--get", `${key.slice(0, -4)}url`]);
    }
  }
  return null;
}

function submoduleSource(options, lock, root, say) {
  const path = lock.submodule;
  if (!FETCHABLE.test(lock.remote)) {
    throw new Stop(2, "the lock remote is not an https or ssh address; the submodule is not used");
  }
  const url = submoduleUrl(root, path);
  if (url !== null && hasHiddenParts(url)) {
    throw new Stop(
      1,
      `the .gitmodules url of ${path} has credentials, a query or a fragment; nothing was written`,
      [`fix: use the plain url ${lock.remote} in .gitmodules`],
    );
  }
  if (url === null || url.trim() !== stripUrl(lock.remote)) {
    throw new Stop(
      1,
      `the .gitmodules url of ${path} is ${url ?? "missing"}, but the lock pins ${lock.remote}; nothing was written`,
      [
        `fix: restore the url in .gitmodules, or run install --from ${path} to pin the current remote`,
      ],
    );
  }
  const dir = inside(root, path);
  if (!existsSync(join(dir, ".git"))) {
    if (options.check) {
      throw new Stop(1, `submodule not initialised: run without --check (${path})`);
    }
    say("submodule", { path });
    const updated = spawnSync(
      "git",
      [...GIT_HARDENING, "-C", root, "submodule", "update", "--init", "--", path],
      {
        encoding: "utf8",
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        windowsHide: true,
        timeout: 600000,
      },
    );
    if (updated.status !== 0) {
      throw new Stop(1, `git submodule update failed: ${updated.stderr.trim()}`);
    }
  }
  return { dir, pending: null, submodule: path };
}

function chooseSource(options, lock, env, say, root) {
  if (options.from) return { dir: resolve(options.from), pending: null };
  if (lock.submodule) return submoduleSource(options, lock, root, say);
  const cached = join(cacheRoot(env), lock.commit);
  if (existsSync(cached)) return { dir: cached, pending: null, cache: cached };
  const temp = `${cached}.tmp-${process.pid}`;
  try {
    cloneSource(remoteOf(options, lock), lock, temp, say);
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
  return { dir: temp, pending: cached };
}

function main(argv, env) {
  const messages = TEXT[languageOf(env)];
  const say = (key, params = {}) =>
    console.log(
      messages[key].replace(/\{(\w+)\}/g, (_, name) =>
        name in params ? redact(params[name]) : "",
      ),
    );
  const options = parseArgs(argv);
  const root = resolve(options.root ?? dirname(dirname(fileURLToPath(import.meta.url))));
  const lock = readLock(root);
  say("start", { version: lock.version, commit: lock.commit.slice(0, 7) });
  if (!options.verifySource && isUpToDate(root, lock)) {
    say("upToDate");
    say("next", { command: commandOf(root, lock) });
    return 0;
  }
  const source = chooseSource(options, lock, env, say, root);
  const problems = verifySource(source.dir, lock, source.submodule, root);
  if (problems.length > 0) {
    if (source.pending) rmSync(source.dir, { recursive: true, force: true });
    if (source.cache) {
      problems.push(
        `the cached copy ${source.cache} failed these checks; it is never deleted automatically: delete that folder by hand to fetch a fresh copy`,
      );
    }
    throw new Stop(1, "the source does not match the lock; nothing was written", problems);
  }
  if (source.pending) {
    rmSync(source.pending, { recursive: true, force: true });
    renameSync(source.dir, source.pending);
    source.dir = source.pending;
  }
  say("source", { dir: source.dir });
  say("verified", { count: sourceEntries(root, lock).length });
  if (options.check) {
    say("checked");
    return 0;
  }
  say("installing");
  const installer = spawnSync(
    process.execPath,
    [
      inside(source.dir, ENGINE),
      "--root",
      root,
      "install",
      "--from",
      source.dir,
      "--version",
      lock.version,
      ...(lock.withTests === true ? ["--with-tests"] : []),
    ],
    { stdio: "inherit", windowsHide: true },
  );
  if (installer.status !== 0) throw new Stop(1, `the installer exited with ${installer.status}`);
  say("next", { command: commandOf(root, lock) });
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2), process.env);
} catch (error) {
  const messages = TEXT[languageOf(process.env)];
  console.error(messages.error.replace("{message}", redact(error.message)));
  for (const detail of error.details ?? []) console.error(`  - ${redact(detail)}`);
  process.exitCode = error instanceof Stop ? error.code : 1;
}

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { jsonText, loadSource } from "../../scripts/ai/lib/install-from.mjs";

export const REAL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const LOCK = ".opencode/ai-agent-manager.lock.json";
export const BOOTSTRAP = ".opencode/ai-agent-bootstrap.mjs";
export const MANAGER_REMOTE = "https://example.invalid/ai-agent-manager.git";
export const SUBMODULE = "tools/ai-agent-manager";
export const gitAvailable = spawnSync("git", ["--version"]).status === 0;

const IDENTITY = [
  "-c",
  "user.name=t",
  "-c",
  "user.email=t@example.invalid",
  "-c",
  "commit.gpgsign=false",
];
const directories = [];
const HELPER_ENV = [
  "AI_AGENT_ALLOW_FILE_PROTOCOL",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_KEY_0",
  "GIT_CONFIG_VALUE_0",
  "GIT_CONFIG_KEY_1",
  "GIT_CONFIG_VALUE_1",
];
let savedEnv;

export function restoreEnv() {
  if (!savedEnv) return;
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  savedEnv = undefined;
}

export function cleanup() {
  restoreEnv();
  for (const dir of directories) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

export function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  directories.push(dir);
  return dir;
}

export function gitRun(cwd, ...args) {
  return spawnSync("git", [...IDENTITY, ...args], { cwd, encoding: "utf8" });
}

export function git(cwd, ...args) {
  const result = gitRun(cwd, ...args);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

export const commitAll = (cwd, message) => {
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", message);
};

export const sha = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

export function writeText(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

export function snapshot(root) {
  const out = {};
  const walk = (dir, prefix) => {
    for (const name of readdirSync(dir).sort()) {
      const path = prefix ? `${prefix}/${name}` : name;
      if (path === ".git" || path === ".opencode/runtime") continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, path);
      else out[path] = sha(full);
    }
  };
  walk(root, "");
  return out;
}

let templateDir;

export function managerTemplate() {
  if (templateDir) return templateDir;
  templateDir = tempDir("ai-agent-manager-template-");
  const files = loadSource(REAL_ROOT, { restrictToGit: false, withTests: true }).files;
  for (const path of files.keys()) {
    mkdirSync(dirname(join(templateDir, path)), { recursive: true });
    cpSync(join(REAL_ROOT, path), join(templateDir, path));
  }
  writeFileSync(join(templateDir, ".gitattributes"), "* text=auto eol=lf\n");
  git(templateDir, "init", "-q");
  commitAll(templateDir, "manager");
  const { version } = JSON.parse(
    readFileSync(join(templateDir, "scripts/ai/manifest.json"), "utf8"),
  );
  git(templateDir, "tag", "-a", `v${version}`, "-m", `v${version}`);
  git(templateDir, "remote", "add", "origin", MANAGER_REMOTE);
  return templateDir;
}

function createWorld() {
  const base = tempDir("ai-agent-pinned-");
  const manager = join(base, "manager");
  cpSync(managerTemplate(), manager, { recursive: true });
  const host = join(base, "host");
  mkdirSync(host);
  git(host, "init", "-q");
  writeText(host, ".gitattributes", "* text=auto eol=lf\n");
  writeText(host, "package.json", `${JSON.stringify({ name: "host", scripts: {} }, null, 2)}\n`);
  writeText(host, "AGENTS.md", "project rules\n");
  commitAll(host, "init");
  writeText(base, "fake-opencode.mjs", 'console.log("1.2.3");\n');
  return base;
}

export const hostWorld = () => worldAt(createWorld());

let installedTemplate;

export function copyWorld(template) {
  const base = tempDir("ai-agent-pinned-");
  cpSync(template, base, { recursive: true });
  return worldAt(base);
}

export async function installedWorld() {
  if (!installedTemplate) {
    const first = hostWorld();
    const result = await first.install();
    if (result.code !== 0) throw new Error(result.text);
    first.commit("install the manager");
    installedTemplate = first.base;
  }
  return copyWorld(installedTemplate);
}

let testsTemplate;

export async function installedTestsWorld() {
  if (!testsTemplate) {
    const first = hostWorld();
    const result = await first.install("--with-tests");
    if (result.code !== 0) throw new Error(result.text);
    first.commit("install the manager with tests");
    testsTemplate = first.base;
  }
  return copyWorld(testsTemplate);
}

function setManifestVersion(dir, version) {
  const file = join(dir, "scripts/ai/manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);
}

let remoteDir;

export function submoduleRemote() {
  if (remoteDir) return remoteDir;
  const template = managerTemplate();
  remoteDir = tempDir("ai-agent-remote-");
  cpSync(template, remoteDir, {
    recursive: true,
    filter: (source) => relative(template, source).split(sep)[0] !== ".git",
  });
  setManifestVersion(remoteDir, "0.2.0");
  git(remoteDir, "init", "-q");
  commitAll(remoteDir, "release 0.2.0");
  git(remoteDir, "tag", "-a", "v0.2.0", "-m", "v0.2.0");
  appendFileSync(join(remoteDir, "scripts/ai/lib/render.mjs"), "// release 0.2.1\n");
  setManifestVersion(remoteDir, "0.2.1");
  commitAll(remoteDir, "release 0.2.1");
  git(remoteDir, "tag", "-a", "v0.2.1", "-m", "v0.2.1");
  const local = remoteDir.replace(/\\/g, "/");
  savedEnv ??= Object.fromEntries(HELPER_ENV.map((name) => [name, process.env[name]]));
  Object.assign(process.env, {
    AI_AGENT_ALLOW_FILE_PROTOCOL: "1",
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: `url.${local}.insteadOf`,
    GIT_CONFIG_VALUE_0: MANAGER_REMOTE,
    GIT_CONFIG_KEY_1: "protocol.file.allow",
    GIT_CONFIG_VALUE_1: "always",
  });
  return remoteDir;
}

export function addSubmodule(world, tag = "v0.2.0") {
  git(world.host, "submodule", "add", "-q", MANAGER_REMOTE, SUBMODULE);
  git(world.sub, "checkout", "-q", tag);
}

export function submoduleWorld() {
  submoduleRemote();
  const world = hostWorld();
  addSubmodule(world);
  return world;
}

export async function legacySubmoduleInstall(world, ...args) {
  const plain = join(world.base, "plain-clone");
  git(world.base, "clone", "-q", "--branch", "v0.2.0", remoteDir, plain);
  git(plain, "remote", "set-url", "origin", MANAGER_REMOTE);
  const result = await world.cli(["install", "--from", plain, "--version", "0.2.0", ...args]);
  if (result.code !== 0) throw new Error(result.text);
  const lock = world.lock();
  if (lock.gitMode !== "pinned") throw new Error(`unexpected mode ${lock.gitMode}`);
  world.write(LOCK, jsonText({ ...lock, submodule: SUBMODULE }));
  rmSync(plain, { recursive: true, force: true });
  return result;
}

let submoduleTemplate;

export async function installedSubmoduleWorld() {
  if (!submoduleTemplate) {
    const first = submoduleWorld();
    await legacySubmoduleInstall(first);
    first.commit("install the manager as a pinned host with a submodule");
    submoduleTemplate = first.base;
  }
  return copyWorld(submoduleTemplate);
}

const hostTemplates = new Map();

export async function hostWithEngineCopies(mode) {
  if (!hostTemplates.has(mode)) {
    submoduleRemote();
    const first = hostWorld();
    const plain = join(first.base, "plain-clone");
    git(first.base, "clone", "-q", "--branch", "v0.2.0", remoteDir, plain);
    git(plain, "remote", "set-url", "origin", MANAGER_REMOTE);
    const args = mode === "vendored" ? ["--git-mode", "vendored"] : ["--with-tests"];
    const result = await first.cli(["install", "--from", plain, "--version", "0.2.0", ...args]);
    if (result.code !== 0) throw new Error(result.text);
    rmSync(plain, { recursive: true, force: true });
    first.commit(`install the manager (${mode})`);
    addSubmodule(first);
    first.commit("add the submodule");
    hostTemplates.set(mode, first.base);
  }
  return copyWorld(hostTemplates.get(mode));
}

let submoduleModeTemplate;

export async function installedSubmoduleModeWorld() {
  if (!submoduleModeTemplate) {
    const first = submoduleWorld();
    const result = await first.installSub("--version", "0.2.0");
    if (result.code !== 0) throw new Error(result.text);
    first.commit("install the manager in the submodule mode");
    submoduleModeTemplate = first.base;
  }
  return copyWorld(submoduleModeTemplate);
}

export function worldAt(base) {
  const manager = join(base, "manager");
  const host = join(base, "host");
  const env = {
    ...process.env,
    AI_LANG: "en",
    AI_AGENT_ALLOW_FILE_PROTOCOL: "1",
    AI_AGENT_CACHE: join(base, "cache"),
    AI_OPENCODE_BIN: join(base, "fake-opencode.mjs"),
  };
  const lines = [];
  const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
  const deps = { resolveLauncher: () => ({ ok: false, reason: "no launcher in this test" }), io };
  const cli = async (args, { root = host, extraEnv = {} } = {}) => {
    lines.length = 0;
    const code = await runCli(["--root", root, ...args], {
      io,
      env: { ...env, ...extraEnv },
      deps,
    });
    return { code, text: lines.join("\n") };
  };
  const bootstrap = (args = [], { root = host, extraEnv = {} } = {}) => {
    const result = spawnSync(process.execPath, [join(root, BOOTSTRAP), ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...env, ...extraEnv },
    });
    return { code: result.status, text: `${result.stdout}${result.stderr}` };
  };
  return {
    base,
    manager,
    host,
    env,
    cli,
    bootstrap,
    install: (...extra) => cli(["install", "--from", manager, ...extra]),
    sub: join(host, SUBMODULE),
    installSub: (...extra) => cli(["install", "--from", join(host, SUBMODULE), ...extra]),
    read: (path, root = host) => readFileSync(join(root, path), "utf8"),
    write: (path, text, root = host) => writeText(root, path, text),
    lock: (root = host) => JSON.parse(readFileSync(join(root, LOCK), "utf8")),
    commit: (message, root = host) => commitAll(root, message),
    tracked: (root = host) => git(root, "ls-files").split("\n").filter(Boolean),
    managerCommit: () => git(manager, "rev-parse", "HEAD"),
    exists: (path, root = host) => existsSync(join(root, path)),
  };
}

import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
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
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createContext } from "../../../scripts/ai/lib/context.mjs";
import { withForwardedSettings } from "../../../scripts/ai/lib/opencode.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const REAL_ROOT = resolve(here, "..", "..", "..");
const DEPS = ["node_modules", "package.json", "package-lock.json", ".gitignore"];
const TIER_VARIANT = { strong: "high", standard: "medium", economy: "low" };
const VARIANTS = ["low", "medium", "high"];

export const MOCK_PROVIDERS = { gpt: "mk_gpt", claude: "mk_claude" };

export function distroName(env = process.env) {
  return env.AI_INTEGRATION_DISTRO || "Debian";
}

export function detectHost(env = process.env) {
  if (env.AI_INTEGRATION_HOST) return env.AI_INTEGRATION_HOST;
  if (process.platform !== "win32") return "127.0.0.1";
  const out = spawnSync(
    "wsl.exe",
    ["-d", distroName(env), "-e", "sh", "-c", "ip route | awk '/^default/ {print $3; exit}'"],
    { encoding: "utf8", timeout: 30000 },
  );
  const host = out.stdout?.trim();
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host ?? "")) {
    throw new Error(`cannot detect the WSL gateway address: ${out.stderr || out.stdout}`);
  }
  return host;
}

// fs.cpSync crashes Node 24 on Windows (exit 0xC0000409) for large trees such as node_modules.
export function copyTree(from, to) {
  if (!statSync(from).isDirectory()) {
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    return;
  }
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) copyTree(source, target);
    else if (entry.isFile()) copyFileSync(source, target);
  }
}
function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function providerDefinition(id, host, port) {
  const variants = Object.fromEntries(VARIANTS.map((v) => [v, { reasoningEffort: v }]));
  return {
    npm: "@ai-sdk/openai-compatible",
    name: id,
    options: { baseURL: `http://${host}:${port}/p/${id}/v1`, apiKey: "fake-test-key" },
    models: Object.fromEntries(
      ["m1", "gpt-m1"].map((model) => [
        model,
        { name: model, tool_call: true, limit: { context: 32000, output: 4096 }, variants },
      ]),
    ),
  };
}

function git(root, args) {
  const out = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 60000 });
  if (out.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${out.stderr}`);
}

export async function removeDir(dir) {
  if (!dir || process.env.AI_INTEGRATION_KEEP === "1") return;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

export function depsCacheDir() {
  return join(tmpdir(), "ai-agent-integration-cache");
}

export function buildTempRepo({ host, port }) {
  const root = mkdtempSync(join(tmpdir(), "ai-agent-int-"));
  const dot = join(root, ".opencode");
  mkdirSync(dot, { recursive: true });
  for (const part of ["config", "profiles", "agents", "plugins"]) {
    copyTree(join(REAL_ROOT, ".opencode", part), join(dot, part));
  }
  copyTree(join(REAL_ROOT, "scripts", "ai"), join(root, "scripts", "ai"));

  const providers = readJson(join(dot, "config", "providers.json"));
  for (const [key, id] of Object.entries(MOCK_PROVIDERS)) providers.providers[key].opencode = id;
  writeJson(join(dot, "config", "providers.json"), providers);

  const models = readJson(join(dot, "config", "models.json"));
  for (const entry of Object.values(models.aliases)) {
    entry.model = "m1";
    entry.variants = [...VARIANTS];
    entry.defaultVariant = TIER_VARIANT[entry.tier];
  }
  writeJson(join(dot, "config", "models.json"), models);

  writeJson(join(dot, "opencode.json"), {
    $schema: "https://opencode.ai/config.json",
    snapshot: false,
    autoupdate: false,
    provider: Object.fromEntries(
      Object.values(MOCK_PROVIDERS).map((id) => [id, providerDefinition(id, host, port)]),
    ),
  });

  writeFileSync(
    join(root, ".gitignore"),
    [
      ".opencode/node_modules/",
      ".opencode/runtime/",
      ".opencode/local.json",
      ".opencode/opencode.jsonc",
      ".opencode/package.json",
      ".opencode/package-lock.json",
      ".opencode/.gitignore",
      "node_modules/",
      "",
    ].join("\n"),
  );
  git(root, ["init", "-q"]);
  git(root, ["add", "-A"]);
  git(root, [
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-q",
    "-m",
    "init",
  ]);

  const cache = depsCacheDir();
  const seed = process.env.AI_INTEGRATION_DEPS || cache;
  if (existsSync(join(seed, "node_modules"))) {
    for (const name of DEPS) {
      if (existsSync(join(seed, name))) copyTree(join(seed, name), join(dot, name));
    }
  }
  return root;
}

export function saveDepsCache(root) {
  const cache = depsCacheDir();
  if (existsSync(join(cache, "node_modules")) && existsSync(join(cache, "package.json")))
    return false;
  mkdirSync(cache, { recursive: true });
  for (const name of DEPS) {
    const from = join(root, ".opencode", name);
    if (existsSync(from)) copyTree(from, join(cache, name));
  }
  return true;
}

export function openCodeSettings(extra = {}) {
  const wsl = process.platform === "win32";
  return {
    openCode: {
      bin: wsl ? "wsl" : "",
      wslDistro: wsl ? distroName() : "",
      startupSeconds: 300,
      stallSeconds: 30,
      ...extra.openCode,
    },
    ...Object.fromEntries(Object.entries(extra).filter(([key]) => key !== "openCode")),
  };
}

export function openCodeCommand(root, args) {
  if (process.platform === "win32") {
    return {
      command: "wsl.exe",
      args: ["-d", distroName(), "--cd", root, "-e", "opencode", ...args],
    };
  }
  return { command: "opencode", args };
}

function forwardedEnv(overrides) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^AI_(?!INTEGRATION)/.test(name)) delete env[name];
  }
  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[name];
    else env[name] = String(value);
  }
  return withForwardedSettings(env);
}

export function toWslPath(path) {
  if (process.platform !== "win32") return path;
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(path);
  if (!match) return path.replaceAll("\\", "/");
  return `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll("\\", "/")}`;
}

export function setAliasModel(root, modelId) {
  const path = join(root, ".opencode", "config", "models.json");
  const models = readJson(path);
  for (const entry of Object.values(models.aliases)) entry.model = modelId;
  writeJson(path, models);
}

// Async on purpose: the mock provider runs in this process, a blocking spawn would starve it.
export function runOpenCode(root, args, { timeoutMs = 360000, env } = {}) {
  const inv = openCodeCommand(root, args);
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(inv.command, inv.args, {
      cwd: root,
      env: env ? forwardedEnv(env) : process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.once("close", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr, ms: Date.now() - started });
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      resolve({
        status: -1,
        stdout,
        stderr: `${stderr}${error.message}`,
        ms: Date.now() - started,
      });
    });
  });
}
export function parseJsonOutput(text) {
  const start = text.indexOf("{");
  return JSON.parse(text.slice(start));
}

export function makeScenario({ root, mock, local = {}, modes = {} }) {
  rmSync(join(root, ".opencode", "runtime"), { recursive: true, force: true });
  writeJson(join(root, ".opencode", "local.json"), openCodeSettings(local));
  mock.setModes({ mk_gpt: "ok", mk_claude: "ok", ...modes });
  const nowRef = { value: 1_800_000_000_000 };
  const ctx = createContext({ root, env: { ...process.env }, now: () => nowRef.value });
  const lines = [];
  const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
  const mark = mock.requests().length;
  const readLines = (path) =>
    existsSync(path)
      ? readFileSync(path, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
  return {
    ctx,
    io,
    lines,
    nowRef,
    setModes: (next) => mock.setModes({ mk_gpt: "ok", mk_claude: "ok", ...next }),
    requests: () => mock.requests().slice(mark),
    mainRequests: () =>
      mock
        .requests()
        .slice(mark)
        .filter((r) => r.kind === "main"),
    events: () => readLines(ctx.paths.log),
  };
}

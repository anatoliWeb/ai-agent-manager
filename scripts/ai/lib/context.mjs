import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { readJson, writeJsonAtomic } from "./fsutil.mjs";
import { BUILTIN, OVERRIDE_KEYS, coerceOverride, getPath, lockReason } from "./overrides.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const MARKER_FILE = join(".opencode", "config", "defaults.json");

const LOCK_FILE = join(".opencode", "ai-agent-manager.lock.json");
const MANIFEST_FILE = join("scripts", "ai", "manifest.json");
const SUBMODULE_GITDIR = /(?:^|\/)\.git\/modules\//;
const LINKED_WORKTREE = /\/worktrees\/[^/]+\/?$/;

export function isSubmoduleCheckout(dir) {
  try {
    const gitdir = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(dir, ".git"), "utf8"));
    const target = gitdir?.[1].trim().replaceAll("\\", "/") ?? "";
    return SUBMODULE_GITDIR.test(target) && !LINKED_WORKTREE.test(target);
  } catch {
    return false;
  }
}

function isManagerSubmodule(dir) {
  return (
    isSubmoduleCheckout(dir) &&
    existsSync(join(dir, MANIFEST_FILE)) &&
    !existsSync(join(dir, LOCK_FILE))
  );
}

const hasInstall = (dir) => existsSync(join(dir, LOCK_FILE)) || existsSync(join(dir, MARKER_FILE));

function sameDir(a, b) {
  const real = (path) => {
    const full = existsSync(path) ? realpathSync(path) : resolve(path);
    return process.platform === "win32" ? full.toLowerCase() : full;
  };
  return real(a) === real(b);
}

function superprojectOf(dir) {
  for (let parent = dirname(dir); ; parent = dirname(parent)) {
    if (existsSync(join(parent, ".git"))) return parent;
    if (dirname(parent) === parent) return null;
  }
}

export function findRoot({
  env = process.env,
  cwd = process.cwd(),
  engine = resolve(here, "..", "..", ".."),
} = {}) {
  if (env.AI_AGENT_ROOT) return resolve(env.AI_AGENT_ROOT);
  let inner = null;
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (isManagerSubmodule(dir)) inner ??= dir;
    else if (existsSync(join(dir, MARKER_FILE))) return dir;
    if (dirname(dir) === dir) break;
  }
  inner ??= isManagerSubmodule(engine) ? engine : null;
  const host = inner && superprojectOf(inner);
  return host && (hasInstall(host) || sameDir(inner, engine)) ? host : engine;
}

export function createContext({
  env = process.env,
  root = findRoot({ env }),
  now = () => Date.now(),
} = {}) {
  const dot = join(root, ".opencode");
  const runtime = join(dot, "runtime");
  return {
    root,
    env,
    now,
    paths: {
      dot,
      config: join(dot, "config"),
      agents: join(dot, "agents"),
      profiles: join(dot, "profiles"),
      plugins: join(dot, "plugins"),
      local: join(dot, "local.json"),
      overlay: join(dot, "opencode.jsonc"),
      rootConfig: join(root, "opencode.jsonc"),
      runtime,
      state: join(runtime, "state.json"),
      session: join(runtime, "session.json"),
      log: join(runtime, "log.jsonl"),
      lock: join(runtime, "state.lock"),
      stats: join(runtime, "stats.jsonl"),
      outcomes: join(runtime, "outcomes.jsonl"),
      taskCurrent: join(runtime, "task-current.json"),
      slots: join(runtime, "slots.json"),
      leases: join(runtime, "leases.json"),
    },
  };
}

const ENV_MAP = {
  AI_PROFILE: ["profile", "string"],
  AI_AGENT_MODE: ["mode", "string"],
  AI_AUTO_FALLBACK: ["autoFallback", "bool"],
  AI_AUTO_RECOVERY: ["autoRecovery", "bool"],
  AI_MAX_RETRIES: ["maxRetries", "int"],
  AI_PROVIDER_COOLDOWN_SECONDS: ["providerCooldownSeconds", "int"],
  AI_MAX_AGENTS: ["maxAgents", "int"],
  AI_AGENT_QUEUE_SECONDS: ["agentQueueSeconds", "int"],
  AI_FILE_LEASES: ["fileLeases", "bool"],
  AI_LEASE_SECONDS: ["leaseSeconds", "int"],
  AI_STATS: ["stats.enabled", "bool"],
  AI_STATS_RETENTION_DAYS: ["stats.retentionDays", "int"],
  AI_STATS_MAX_MB: ["stats.maxMegabytes", "number"],
  AI_WEB_ENABLED: ["web.enabled", "bool"],
  AI_WEB_HOST: ["web.host", "string"],
  AI_WEB_PORT: ["web.port", "int"],
  AI_WEB_AUTO_PORT: ["web.autoPort", "bool"],
  AI_ANALYTICS: ["analytics.enabled", "bool"],
  AI_ADVISOR_ENABLED: ["advisor.enabled", "bool"],
  AI_ADVISOR_MODEL: ["advisor.model", "string"],
  AI_ADVISOR_PROJECT_PROVIDERS: ["advisor.projectProviders", "bool"],
  AI_LANG: ["language", "string"],
  AI_DISABLED_PROVIDERS: ["disabledProviders", "list"],
  AI_ROLE_OVERRIDES: ["roleOverrides", "map"],
};

function parseBool(value) {
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

export function parseList(value) {
  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseMap(value) {
  const out = {};
  for (const pair of parseList(value)) {
    const index = pair.indexOf("=");
    if (index > 0) out[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
  }
  return out;
}

function parseValue(raw, kind) {
  if (kind === "bool") return parseBool(raw);
  if (kind === "int") return /^-?\d+$/.test(String(raw).trim()) ? Number(raw) : Number.NaN;
  if (kind === "number") return Number(String(raw).trim());
  if (kind === "list") return parseList(raw);
  if (kind === "map") return parseMap(raw);
  return raw;
}

function setPath(target, path, value) {
  const parts = path.split(".");
  let node = target;
  for (const part of parts.slice(0, -1)) {
    node[part] = { ...node[part] };
    node = node[part];
  }
  node[parts.at(-1)] = value;
}

function withoutEnabled(stats) {
  const rest = { ...stats };
  delete rest.enabled;
  return rest;
}

function detailLabel(path, { defaults, local, overrides }, envName) {
  if (getPath(overrides, path) !== undefined) return "override";
  if (envName) return envName;
  if (getPath(local, path) !== undefined) return "local";
  if (path !== "stats.enabled" && getPath(defaults, path) !== undefined) return "defaults";
  return "builtin";
}

export function resolveSettings(ctx) {
  const defaults = readJson(join(ctx.paths.config, "defaults.json"));
  const { overrides: rawOverrides, ...local } = readJson(ctx.paths.local, {});
  const overrides = rawOverrides && typeof rawOverrides === "object" ? rawOverrides : {};
  const merged = {
    ...BUILTIN,
    ...defaults,
    ...local,
    openCode: { ...defaults.openCode, ...local.openCode, bin: local.openCode?.bin ?? "" },
    stats: { ...BUILTIN.stats, ...withoutEnabled(defaults.stats), ...local.stats },
    web: { ...BUILTIN.web, ...defaults.web, ...local.web },
    analytics: { ...BUILTIN.analytics, ...defaults.analytics, ...local.analytics },
    advisor: { ...BUILTIN.advisor, ...defaults.advisor, ...local.advisor },
    roleOverrides: { ...defaults.roleOverrides, ...local.roleOverrides },
    disabledProviders: [...(local.disabledProviders ?? defaults.disabledProviders ?? [])],
  };
  const sources = {};
  for (const key of Object.keys(merged)) sources[key] = key in local ? "local" : "defaults";
  const envNames = {};
  for (const [name, [path, kind]] of Object.entries(ENV_MAP)) {
    const raw = ctx.env[name];
    if (raw === undefined || raw === "") continue;
    setPath(merged, path, parseValue(raw, kind));
    sources[path.split(".")[0]] = `env ${name}`;
    envNames[path] = `env ${name}`;
  }
  applyLegacyProviderFlags(ctx, local, merged);
  applyProviderFlags(ctx, merged, sources);
  if (ctx.env.AI_OPENCODE_BIN) merged.openCode.bin = ctx.env.AI_OPENCODE_BIN;
  if (ctx.env.AI_OPENCODE_SERVER_HOST)
    merged.openCode.serverHostname = ctx.env.AI_OPENCODE_SERVER_HOST;

  const layers = { defaults, local, overrides };
  const details = {};
  const locks = {};
  for (const key of [...new Set([...OVERRIDE_KEYS, "web.host"])]) {
    details[key] = detailLabel(key, layers, envNames[key]);
  }
  for (const key of OVERRIDE_KEYS) {
    const stored = getPath(overrides, key);
    if (stored === undefined) continue;
    const checked = coerceOverride(key, stored);
    if (checked.error) {
      details[key] = detailLabel(key, { ...layers, overrides: {} }, envNames[key]);
      continue;
    }
    const reason = lockReason(ctx.env, key);
    if (reason && checked.value === true) {
      locks[key] = reason;
      details[key] = reason;
      continue;
    }
    setPath(merged, key, checked.value);
    sources[key.split(".")[0]] = "override";
  }
  for (const key of OVERRIDE_KEYS) {
    const reason = lockReason(ctx.env, key);
    if (reason) locks[key] = reason;
  }
  return { settings: merged, sources, details, locks };
}

const LEGACY_PROVIDER_FLAGS = { openaiEnabled: "openai", anthropicEnabled: "anthropic" };

function applyLegacyProviderFlags(ctx, local, merged) {
  const providers = readJson(join(ctx.paths.config, "providers.json"), { providers: {} });
  for (const [flag, openCodeId] of Object.entries(LEGACY_PROVIDER_FLAGS)) {
    if (local[flag] !== false) continue;
    const key = Object.keys(providers.providers ?? {}).find(
      (name) => providers.providers[name].opencode === openCodeId,
    );
    if (key && !merged.disabledProviders.includes(key)) merged.disabledProviders.push(key);
  }
}

const RUNTIME_LIMITS = [
  ["maxAgents", 1, 10, true],
  ["agentQueueSeconds", 0, 3600, true],
  ["leaseSeconds", 10, 86400, true],
  ["stats.retentionDays", 1, 3650, true],
  ["stats.maxMegabytes", 0.1, 500, false],
  ["web.port", 0, 65535, true],
];

export function runtimeSettings(ctx) {
  const { settings } = resolveSettings(ctx);
  const defaults = readJson(join(ctx.paths.config, "defaults.json"), {});
  const out = {
    ...settings,
    stats: { ...settings.stats },
    web: { ...settings.web },
    analytics: { ...settings.analytics },
    advisor: { ...settings.advisor },
  };
  for (const [path, min, max, integer] of RUNTIME_LIMITS) {
    const parts = path.split(".");
    const read = (source) => parts.reduce((node, part) => node?.[part], source);
    const value = read(out);
    const valid =
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= min &&
      value <= max &&
      (!integer || Number.isInteger(value));
    if (valid) continue;
    const target = parts.length === 1 ? out : out[parts[0]];
    target[parts.at(-1)] = read(defaults) ?? read(BUILTIN);
  }
  return out;
}

export function isManagerEnvName(name) {
  return (
    name === "AI_AGENT_SUPERVISED" ||
    Object.hasOwn(ENV_MAP, name) ||
    /^AI_[A-Z0-9]+_ENABLED$/.test(name)
  );
}

function applyProviderFlags(ctx, merged, sources) {
  const providers = readJson(join(ctx.paths.config, "providers.json"), { providers: {} });
  for (const [key, entry] of Object.entries(providers.providers ?? {})) {
    const name = entry.enabledEnv;
    const raw = name ? ctx.env[name] : undefined;
    if (raw === undefined || raw === "") continue;
    const enabled = parseBool(raw);
    const without = merged.disabledProviders.filter((item) => item !== key);
    merged.disabledProviders = enabled ? without : [...without, key];
    sources.disabledProviders = `env ${name}`;
  }
}

export const MODES = ["lite", "supervised"];

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|::1|\[::1\])$/i;

export function isLoopbackHost(host) {
  return LOOPBACK.test(String(host ?? ""));
}

export function validateSettings(settings) {
  const errors = [];
  const warnings = [];
  if (!MODES.includes(settings.mode)) {
    errors.push(`mode "${settings.mode}" is invalid; use one of: ${MODES.join(", ")}`);
  }
  const number = (name, value, { min = 0, max = Infinity, integer = false } = {}) => {
    const valid =
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= min &&
      value <= max &&
      (!integer || Number.isInteger(value));
    if (!valid)
      errors.push(`${name} "${value}" is invalid (expected a number from ${min} to ${max})`);
  };
  number("maxRetries", settings.maxRetries, { max: 10, integer: true });
  number("providerCooldownSeconds", settings.providerCooldownSeconds, { max: 86400 * 7 });
  number("authCooldownSeconds", settings.authCooldownSeconds, { max: 86400 * 7 });
  number("maxAgents", settings.maxAgents, { min: 1, max: 10, integer: true });
  number("agentQueueSeconds", settings.agentQueueSeconds, { max: 3600, integer: true });
  number("leaseSeconds", settings.leaseSeconds, { min: 10, max: 86400, integer: true });
  number("stats.retentionDays", settings.stats?.retentionDays, {
    min: 1,
    max: 3650,
    integer: true,
  });
  number("stats.maxMegabytes", settings.stats?.maxMegabytes, { min: 0.1, max: 500 });
  number("openCode.stallSeconds", settings.openCode?.stallSeconds, { min: 1, max: 86400 });
  number("openCode.toolStallSeconds", settings.openCode?.toolStallSeconds, { min: 1, max: 86400 });
  number("openCode.startupSeconds", settings.openCode?.startupSeconds, { min: 1, max: 3600 });
  number("web.port", settings.web?.port, { min: 0, max: 65535, integer: true });
  if (!isLoopbackHost(settings.web?.host)) {
    errors.push(
      `web.host "${settings.web?.host}" is not a loopback address; the web panel refuses to start`,
    );
  }
  const host = settings.openCode?.serverHostname;
  if (!isLoopbackHost(host)) {
    warnings.push(
      `serverHostname "${host}" is not a loopback address: the OpenCode server would be reachable from the network; use it only for a test and never in the shared defaults`,
    );
  }
  return { errors, warnings };
}

function withFileLockSync(lockPath, fn, { timeoutMs = 4000, staleMs = 10000 } = {}) {
  const started = Date.now();
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      mkdirSync(dirname(lockPath), { recursive: true });
      writeFileSync(lockPath, String(process.pid), { flag: "wx" });
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let age;
      try {
        age = Date.now() - statSync(lockPath).mtimeMs;
      } catch {
        continue;
      }
      if (age > staleMs) rmSync(lockPath, { force: true });
      else if (Date.now() - started > timeoutMs)
        throw new Error(`lock timeout: ${lockPath}`, { cause: error });
      else Atomics.wait(pause, 0, 0, 15);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lockPath, { force: true });
  }
}

export function setLocal(ctx, patch) {
  return withFileLockSync(`${ctx.paths.local}.lock`, () => {
    const current = readJson(ctx.paths.local, {});
    const next = { ...current, ...patch };
    writeJsonAtomic(ctx.paths.local, next);
    return next;
  });
}
export function readText(path, fallback = "") {
  return existsSync(path) ? readFileSync(path, "utf8").replace(/^\uFEFF/, "") : fallback;
}

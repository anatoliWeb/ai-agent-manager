import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { readJson, writeJsonAtomic } from "./fsutil.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const MARKER_FILE = join(".opencode", "config", "defaults.json");

export function findRoot({ env = process.env, cwd = process.cwd() } = {}) {
  if (env.AI_AGENT_ROOT) return resolve(env.AI_AGENT_ROOT);
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, MARKER_FILE))) return dir;
    if (dirname(dir) === dir) break;
  }
  return resolve(here, "..", "..", "..");
}

export function createContext({
  root = findRoot(),
  env = process.env,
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

export function resolveSettings(ctx) {
  const defaults = readJson(join(ctx.paths.config, "defaults.json"));
  const local = readJson(ctx.paths.local, {});
  const merged = {
    ...defaults,
    ...local,
    openCode: { ...defaults.openCode, ...local.openCode, bin: local.openCode?.bin ?? "" },
    stats: { ...defaults.stats, ...local.stats, enabled: false },
    roleOverrides: { ...defaults.roleOverrides, ...local.roleOverrides },
    disabledProviders: [...(local.disabledProviders ?? defaults.disabledProviders ?? [])],
  };
  const sources = {};
  for (const key of Object.keys(merged)) sources[key] = key in local ? "local" : "defaults";
  for (const [name, [path, kind]] of Object.entries(ENV_MAP)) {
    const raw = ctx.env[name];
    if (raw === undefined || raw === "") continue;
    setPath(merged, path, parseValue(raw, kind));
    sources[path.split(".")[0]] = `env ${name}`;
  }
  applyLegacyProviderFlags(ctx, local, merged);
  applyProviderFlags(ctx, merged, sources);
  if (ctx.env.AI_OPENCODE_BIN) merged.openCode.bin = ctx.env.AI_OPENCODE_BIN;
  if (ctx.env.AI_OPENCODE_SERVER_HOST)
    merged.openCode.serverHostname = ctx.env.AI_OPENCODE_SERVER_HOST;
  return { settings: merged, sources };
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
];

export function runtimeSettings(ctx) {
  const { settings } = resolveSettings(ctx);
  const defaults = readJson(join(ctx.paths.config, "defaults.json"), {});
  const out = { ...settings, stats: { ...settings.stats } };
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
    target[parts.at(-1)] = read(defaults);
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
  const host = settings.openCode?.serverHostname;
  if (!isLoopbackHost(host)) {
    warnings.push(
      `serverHostname "${host}" is not a loopback address: the OpenCode server would be reachable from the network; use it only for a test and never in the shared defaults`,
    );
  }
  return { errors, warnings };
}

export function setLocal(ctx, patch) {
  const current = readJson(ctx.paths.local, {});
  const next = { ...current, ...patch };
  writeJsonAtomic(ctx.paths.local, next);
  return next;
}

export function readText(path, fallback = "") {
  return existsSync(path) ? readFileSync(path, "utf8").replace(/^\uFEFF/, "") : fallback;
}

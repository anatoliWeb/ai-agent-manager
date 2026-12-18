export const LANGUAGES = ["en", "uk"];

export const OVERRIDABLE = {
  language: { kind: "enum", values: ["auto", ...LANGUAGES] },
  maxAgents: { kind: "int", min: 1, max: 10 },
  agentQueueSeconds: { kind: "int", min: 0, max: 3600 },
  fileLeases: { kind: "bool" },
  leaseSeconds: { kind: "int", min: 10, max: 86400 },
  autoFallback: { kind: "bool" },
  autoRecovery: { kind: "bool" },
  "stats.enabled": { kind: "bool" },
  "stats.retentionDays": { kind: "int", min: 1, max: 3650 },
  "stats.maxMegabytes": { kind: "number", min: 0.1, max: 500 },
  "web.enabled": { kind: "bool" },
  "web.port": { kind: "int", min: 0, max: 65535 },
  "web.autoPort": { kind: "bool" },
  "analytics.enabled": { kind: "bool" },
  "advisor.enabled": { kind: "bool" },
  "advisor.projectProviders": { kind: "bool" },
  "advisor.model": {
    kind: "pattern",
    pattern: /^((?!.*\.\.)[A-Za-z0-9_.-]+\/[A-Za-z0-9_.:/-]+)?$/,
  },
};

export const OVERRIDE_KEYS = Object.keys(OVERRIDABLE);

export const BUILTIN = {
  language: "auto",
  stats: { enabled: true, retentionDays: 30, maxMegabytes: 5 },
  web: { enabled: false, host: "127.0.0.1", port: 8095, autoPort: true },
  analytics: { enabled: true },
  advisor: { enabled: false, model: "", projectProviders: false },
};

const TRUE = /^(1|true|yes|on)$/i;
const FALSE = /^(0|false|no|off)$/i;

export function getPath(source, path) {
  return path.split(".").reduce((node, part) => node?.[part], source);
}

export function coerceOverride(key, raw) {
  const rule = OVERRIDABLE[key];
  if (!rule)
    return { error: `"${key}" cannot be set by the user; known keys: ${OVERRIDE_KEYS.join(", ")}` };
  const text = typeof raw === "string" ? raw.trim() : raw;
  if (rule.kind === "bool") {
    if (typeof text === "boolean") return { value: text };
    if (typeof text === "string" && TRUE.test(text)) return { value: true };
    if (typeof text === "string" && FALSE.test(text)) return { value: false };
    return { error: `${key} expects true or false` };
  }
  if (rule.kind === "pattern") {
    return typeof text === "string" && rule.pattern.test(text)
      ? { value: text }
      : { error: `${key} expects provider/model or an empty value` };
  }
  if (rule.kind === "enum") {
    return rule.values.includes(text)
      ? { value: text }
      : { error: `${key} expects one of: ${rule.values.join(", ")}` };
  }
  const number = typeof text === "number" ? text : Number(text);
  const valid =
    (typeof text === "number" || (typeof text === "string" && text !== "")) &&
    Number.isFinite(number) &&
    number >= rule.min &&
    number <= rule.max &&
    (rule.kind !== "int" || Number.isInteger(number));
  return valid
    ? { value: number }
    : {
        error: `${key} expects ${rule.kind === "int" ? "an integer" : "a number"} from ${rule.min} to ${rule.max}`,
      };
}

export function lockReason(env, key) {
  const name = {
    "stats.enabled": "AI_STATS",
    "web.enabled": "AI_WEB_ENABLED",
    "analytics.enabled": "AI_ANALYTICS",
    "advisor.enabled": "AI_ADVISOR_ENABLED",
  }[key];
  if (!name) return null;
  const raw = env[name];
  if (raw === undefined || raw === "") return null;
  return TRUE.test(String(raw).trim()) ? null : `env ${name}=${raw}`;
}

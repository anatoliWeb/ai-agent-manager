import { resolveSettings } from "../context.mjs";
import { defaultDeps } from "../doctor.mjs";
import { readJson } from "../fsutil.mjs";
import { redact } from "../redact.mjs";
import { activeRoles, loadRegistry } from "../registry.mjs";
import { fullModelId, providerEnabledBySettings, validateOverrides } from "../router.mjs";
import { readSession } from "../state.mjs";
import { readSlots } from "../slots.mjs";
import { processAlive } from "../cli/format.mjs";

export const CHANGE_TYPE = "assign-role";
export const MODEL_PATTERN = /^(?!.*\.\.)[A-Za-z0-9_.-]+\/[A-Za-z0-9_.:/-]+$/;
const SAFE_TOKEN = /^[A-Za-z0-9._:-]{1,64}$/;
const SAFE_MODEL = /^[A-Za-z0-9._:-]{1,64}(?:\/[A-Za-z0-9._:-]{1,64})?$/;
const BLOB = /[A-Za-z0-9]{32,}/;
const DRIVE = /^[A-Za-z]:\//;

function stripControl(text) {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0);
    if (char === "\t") out += " ";
    else if (char === "\n" || (code >= 32 && code !== 127 && !(code >= 128 && code <= 159))) {
      out += char;
    }
  }
  return out;
}

export const fail = (code, error, extra = {}) => ({ ok: false, error, code, ...extra });

export const own = (object, key) =>
  typeof key === "string" &&
  object !== null &&
  typeof object === "object" &&
  Object.hasOwn(object, key)
    ? object[key]
    : undefined;

export const aliasEntry = (registry, alias) => own(registry.models.aliases, alias);

export function scrubMessage(message, max = 200) {
  const text = String(message ?? "")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, "[url]")
    .replace(/(?:[A-Za-z]:[\\/]|\/)[^\s'"]+/g, "[path]");
  return cleanText(text, max);
}

export function withDefaults(deps = {}) {
  return { ...defaultDeps, ...deps };
}

function looksSafe(value, pattern) {
  return (
    typeof value === "string" &&
    pattern.test(value) &&
    !BLOB.test(value) &&
    !DRIVE.test(value) &&
    redact(value, 400) === value
  );
}

export const safeToken = (value) => (looksSafe(value, SAFE_TOKEN) ? value : null);
export const safeModelKey = (value) => (looksSafe(value, SAFE_MODEL) ? value : null);

export function cleanText(value, max, { multiline = false } = {}) {
  if (typeof value !== "string") return "";
  const lines = stripControl(value.replace(/\r\n?/g, "\n"))
    .replace(/<[^>]*>/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\bhttps?:\/\/\S+/gi, "")
    .split("\n")
    .map((line) =>
      redact(
        line
          .replace(/^\s{0,3}(?:#{1,6}|>|[-*+])\s+/, "")
          .replace(/[`*~]+/g, "")
          .replace(/\s+/g, " ")
          .trim(),
        max,
      ),
    );
  const text = multiline
    ? lines
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
    : lines.filter(Boolean).join(" ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function gate(ctx) {
  const { settings, locks } = resolveSettings(ctx);
  const keys = [
    ["advisor.enabled", settings.advisor?.enabled],
    ["analytics.enabled", settings.analytics?.enabled],
  ];
  for (const [key, on] of keys) {
    if (on === true) continue;
    const lock = locks[key];
    return lock
      ? fail("locked", `${key} is locked off by ${lock}`, { key, lock })
      : fail("disabled", `${key} is off; enable it with: ai-agent config set ${key} true`, { key });
  }
  return { ok: true, settings };
}

export function splitModel(id) {
  const index = String(id).indexOf("/");
  return index < 0
    ? { provider: null, modelId: String(id) }
    : { provider: id.slice(0, index), modelId: id.slice(index + 1) };
}

export function providerKeyOf(registry, openCodeId) {
  return Object.keys(registry.providers.providers).find(
    (key) => registry.providers.providers[key].opencode === openCodeId,
  );
}

export function providerAccess(registry, settings, profile, openCodeId) {
  const key = providerKeyOf(registry, openCodeId);
  if (!key) return { ok: false, reason: "provider-unknown" };
  if ((registry.providers.blocked ?? []).includes(openCodeId)) {
    return { ok: false, reason: "blocked", key };
  }
  if (!profile.allowedProviders.includes(key)) return { ok: false, reason: "not-in-profile", key };
  if (!providerEnabledBySettings(settings, key)) return { ok: false, reason: "disabled", key };
  return { ok: true, key };
}

export function loadContext(ctx) {
  const registry = loadRegistry(ctx);
  const { settings } = resolveSettings(ctx);
  const profile = own(registry.profiles, settings.profile);
  if (!profile) {
    return fail("unknown-profile", `unknown profile "${settings.profile}"`, {
      profile: settings.profile,
    });
  }
  return { ok: true, registry, settings, profile };
}

export async function listKnownModels(ctx, settings, deps) {
  try {
    const launcher = deps.resolveLauncher(settings, ctx.env);
    if (!launcher.ok) return { known: null, reason: launcher.reason };
    const known = await deps.listModels(launcher, ctx.root);
    return known ? { known } : { known: null, reason: "opencode models failed or timed out" };
  } catch (error) {
    return { known: null, reason: error.message };
  }
}

export function currentAssignments(registry, settings, profile) {
  const out = {};
  for (const role of activeRoles(registry)) {
    const alias = settings.roleOverrides?.[role];
    const entry = aliasEntry(registry, alias);
    const valid = entry && profile.allowedProviders.includes(entry.provider);
    out[role] = valid
      ? { alias, source: "override" }
      : { alias: profile.roles?.[role] ?? null, source: "profile" };
  }
  return out;
}

export function describeAlias(registry, alias) {
  const entry = aliasEntry(registry, alias);
  return { alias: alias ?? null, model: entry ? fullModelId(registry, alias) : null };
}

function aliasUsability(registry, settings, profile, known, alias) {
  const entry = aliasEntry(registry, alias);
  if (!entry) return "unknown-alias";
  const openCodeId = own(registry.providers.providers, entry.provider)?.opencode;
  if (!providerAccess(registry, settings, profile, openCodeId).ok) return "not-allowed";
  if (!known) return "model-unverified";
  if (!known.has(fullModelId(registry, alias))) return "model-unlisted";
  return null;
}

export function aliasProblem(registry, settings, profile, known, role, alias) {
  if (!aliasEntry(registry, alias)) return "unknown-alias";
  if (validateOverrides(registry, profile, { [role]: alias }).length > 0) return "not-allowed";
  return aliasUsability(registry, settings, profile, known, alias);
}

export function availableAliases(registry, settings, profile, known) {
  return Object.keys(registry.models.aliases).filter(
    (alias) => aliasUsability(registry, settings, profile, known, alias) === null,
  );
}

export async function activity(ctx) {
  const slots = await readSlots(ctx);
  let session = null;
  try {
    session = readSession(ctx);
  } catch {
    session = null;
  }
  const pid = session?.pid ?? session?.supervisorPid ?? null;
  const running =
    session?.status === "running" && (typeof pid === "number" ? processAlive(pid) : true);
  return { agents: slots.active.length, session: Boolean(running) };
}

export function localRoleOverrides(ctx) {
  const stored = readJson(ctx.paths.local, {}).roleOverrides;
  return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
}

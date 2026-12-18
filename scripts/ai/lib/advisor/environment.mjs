import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { readJson } from "../fsutil.mjs";
import { buildInvocation, toWslPath } from "../opencode.mjs";
import { redact } from "../redact.mjs";
import { cleanText, scrubMessage } from "./common.mjs";
import { RunError, execute, stopRemoteByDir, withTempFolder } from "./process.mjs";

export const AGENT_NAME = "ai-advisor";
export const ENV_TIMEOUT_MS = 60000;
export const MAX_INLINE_BYTES = 24 * 1024;
const ADVISOR_PROMPT =
  "You review how AI models are assigned to agent roles. You have no tools and cannot read files or run commands. Answer with exactly one JSON object and nothing else.";
const RESERVED = ["default_agent", "agent", "permission", "tools", "mcp"];
const SENSITIVE_WORDS = new Set([
  "auth",
  "authorization",
  "pwd",
  "pass",
  "passwd",
  "password",
  "passphrase",
  "sig",
  "sas",
  "jwt",
  "session",
  "pat",
  "signature",
  "cookie",
  "cookies",
  "bearer",
  "secret",
  "secrets",
  "token",
  "tokens",
  "key",
  "keys",
  "credential",
  "credentials",
  "private",
  "apikey",
  "accesskey",
]);
const PLAIN_TEXT_FIELDS = new Set([
  "name",
  "id",
  "model",
  "modelid",
  "baseurl",
  "url",
  "description",
  "family",
]);
const REFERENCE = /\{(?:env|file):[^{}\r\n]+\}/g;
const BLOB = /[A-Za-z0-9]{32,}/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONG_TOKEN = /^[A-Za-z0-9_.+/=-]{20,}$/;
const USERINFO = /[a-z][a-z0-9+.-]*:\/\/([^\s/?#@]+)@/i;
const SECRET_QUERY =
  /[?&](?:code|api[_-]?key|apikey|subscription[_-]?key|key|token|sig|signature|access[_-]?token|auth|password|secret)=([^&#\s]*)/gi;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_DEPTH = 8;
const PROJECT_FILES = [
  "opencode.json",
  "opencode.jsonc",
  join(".opencode", "opencode.json"),
  join(".opencode", "opencode.jsonc"),
];

const UNRELATED_PREFIXES = [
  "GITHUB",
  "GH",
  "GITLAB",
  "BITBUCKET",
  "NPM",
  "YARN",
  ["PN", "PM"].join(""),
  "AWS",
  "AZURE",
  "GCP",
  "GOOGLE_APPLICATION",
  "DOCKER",
  "SSH",
  "SLACK",
  "STRIPE",
  "TWILIO",
  "SENTRY",
];
export const UNRELATED_ENV = new RegExp(`^(${UNRELATED_PREFIXES.join("|")})_`, "i");
const SECRET_SUFFIX = /_(TOKEN|SECRET|PASSWORD|PASSWD)$/i;
const INHERITED_CONFIG = new Set([
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_CONTENT",
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_PERMISSION",
  "OPENCODE_TUI_CONFIG",
  "OPENCODE_TEST_MANAGED_CONFIG_DIR",
  "OPENCODE_TEST_HOME",
  "NODE_OPTIONS",
  "NODE_PATH",
  "BUN_OPTIONS",
]);
const FIXED_FLAGS = {
  OPENCODE_DISABLE_CLAUDE_CODE: "1",
  OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_DISABLE_SHARE: "1",
  OPENCODE_DISABLE_PROJECT_CONFIG: "1",
};

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function minimalConfig(extra = {}, { agent = AGENT_NAME, mcp = null } = {}) {
  const config = {
    $schema: "https://opencode.ai/config.json",
    autoupdate: false,
    share: "disabled",
    snapshot: false,
    ...Object.fromEntries(Object.entries(extra).filter(([key]) => !RESERVED.includes(key))),
    default_agent: agent,
    agent: {
      [agent]: {
        description: "Answers with one JSON object. Has no tools.",
        mode: "primary",
        prompt: ADVISOR_PROMPT,
        tools: { "*": false },
        permission: { "*": "deny" },
      },
    },
    permission: { "*": "deny" },
    tools: { "*": false },
  };
  if (mcp && mcp.names.length > 0) {
    const disabled = Object.fromEntries(mcp.names.map((name) => [name, { enabled: false }]));
    config.mcp = mcp.shape === "servers" ? { servers: disabled } : disabled;
  }
  return config;
}

function referencedEnvNames(inline) {
  const names = new Set();
  const walk = (value) => {
    if (typeof value === "string") {
      for (const match of value.matchAll(/\{env:([^{}\r\n]+)\}/g))
        names.add(match[1].trim().toUpperCase());
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (isObject(value)) Object.values(value).forEach(walk);
  };
  walk(inline?.provider);
  return names;
}

export function childEnv(env, { inline = null, wsl = false } = {}) {
  const keep = referencedEnvNames(inline);
  const isManager = (name) => /^AI_(?!SDK_|GATEWAY_API_KEY$)/i.test(name);
  const dropped = (name) => {
    const upper = name.toUpperCase();
    if (isManager(name) || INHERITED_CONFIG.has(upper) || upper in FIXED_FLAGS) return true;
    if (upper.startsWith("OPENCODE_") || keep.has(upper)) return false;
    return UNRELATED_ENV.test(upper) || SECRET_SUFFIX.test(upper);
  };
  const out = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !dropped(name)) out[name] = value;
  }
  const added = { ...FIXED_FLAGS };
  const forwarded = Object.keys(FIXED_FLAGS);
  if (inline) {
    const text = JSON.stringify(inline);
    if (Buffer.byteLength(text) > MAX_INLINE_BYTES) {
      throw new RunError(
        "config-too-large",
        `the inline configuration is ${Buffer.byteLength(text)} bytes; the limit is ${MAX_INLINE_BYTES}`,
      );
    }
    added.OPENCODE_CONFIG_CONTENT = text;
    forwarded.push("OPENCODE_CONFIG_CONTENT");
  }
  Object.assign(out, added);
  const key = Object.keys(out).find((name) => name.toUpperCase() === "WSLENV") ?? "WSLENV";
  const kept = String(out[key] ?? "")
    .split(":")
    .filter((item) => item && !dropped(item.split("/")[0]));
  const list = wsl ? [...kept, ...forwarded] : kept;
  if (list.length > 0) out[key] = list.join(":");
  else delete out[key];
  return out;
}

export const forwardsEnvironment = (launcher) =>
  launcher?.mode === "wsl" || launcher?.mode === "shell";

function looksLikeSecret(text) {
  const plain = text.replace(/\s+/g, " ").trim();
  return redact(plain, plain.length + 10) !== plain || BLOB.test(plain);
}

function words(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const isSensitiveName = (name) => words(name).some((word) => SENSITIVE_WORDS.has(word));

function isLocalHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "::1" || host === "::" || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host)) {
    return true;
  }
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return false;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function checkReferences(text, directory, root, wsl) {
  for (const match of text.matchAll(/\{env:([^{}\r\n]+)\}/g)) {
    const name = match[1].trim();
    if (
      !ENV_NAME.test(name) ||
      UNRELATED_ENV.test(name) ||
      /^GOOGLE_APPLICATION_CREDENTIALS$/i.test(name)
    ) {
      return { ok: false, reason: "unsafe-reference" };
    }
  }
  let bad = false;
  const rewritten = text.replace(/\{file:([^{}\r\n]+)\}/g, (match, path) => {
    const target = path.trim();
    const parts = target.split(/[\\/]+/);
    const absolute = resolve(directory, target);
    const inside = relative(root, absolute);
    if (
      target === "" ||
      target.startsWith("~") ||
      isAbsolute(target) ||
      /^[A-Za-z]:/.test(target) ||
      target.startsWith("/") ||
      target.startsWith("\\") ||
      parts.includes("..") ||
      inside.startsWith("..") ||
      isAbsolute(inside)
    ) {
      bad = true;
      return match;
    }
    return `{file:${wsl ? toWslPath(absolute) : absolute}}`;
  });
  return bad ? { ok: false, reason: "unsafe-reference" } : { ok: true, text: rewritten };
}

function label(path) {
  return path
    .map((part) => (looksLikeSecret(String(part)) ? "[name]" : cleanText(String(part), 40)))
    .join(".");
}

function inspectScalar(value, path, context) {
  const field = label(path);
  const literal = { ok: false, field, reason: "literal-credential" };
  const lastKey = String(path.at(-1) ?? "");
  const sensitive = path.some(
    (part, index) =>
      index > 0 && !["models", "variants"].includes(path[index - 1]) && isSensitiveName(part),
  );
  if (typeof value !== "string") {
    return sensitive && typeof value === "number" ? literal : { ok: true, value };
  }
  const references = checkReferences(value, context.directory, context.root, context.wsl);
  if (!references.ok) return { ok: false, field, reason: references.reason };
  const marked = value.replace(REFERENCE, "REF");
  const rest = value.replace(REFERENCE, "").trim();
  if (sensitive && !/^(?:Bearer|Basic|Token)?\s*$/i.test(rest)) return literal;
  const userinfo = USERINFO.exec(marked);
  if (userinfo && userinfo[1].replace(/REF|:/g, "") !== "") return literal;
  for (const match of marked.matchAll(SECRET_QUERY)) {
    if (match[1].replace(/REF/g, "") !== "") return literal;
  }
  if (rest !== "" && looksLikeSecret(rest)) return literal;
  const plain = rest.replace(/^(?:Bearer|Basic|Token)\s+/i, "");
  if (
    !PLAIN_TEXT_FIELDS.has(lastKey.toLowerCase()) &&
    (UUID.test(plain) ||
      (LONG_TOKEN.test(plain) &&
        /\d/.test(plain) &&
        /[A-Za-z]/.test(plain) &&
        !plain.includes("://")))
  ) {
    return literal;
  }
  return { ok: true, value: references.text };
}

function inspectValue(value, path, context, depth = 0) {
  if (depth > MAX_DEPTH) return { ok: false, field: label(path), reason: "too-deep" };
  if (Array.isArray(value)) {
    const items = [];
    for (const [index, item] of value.entries()) {
      const checked = inspectValue(item, [...path, index], context, depth + 1);
      if (!checked.ok) return checked;
      items.push(checked.value);
    }
    return { ok: true, value: items };
  }
  if (isObject(value)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (looksLikeSecret(key)) {
        return { ok: false, field: label([...path, key]), reason: "literal-credential" };
      }
      const checked = inspectValue(item, [...path, key], context, depth + 1);
      if (!checked.ok) return checked;
      out[key] = checked.value;
    }
    return { ok: true, value: out };
  }
  return inspectScalar(value, path, context);
}

function checkProviderEntry(name, entry, existing) {
  if (!isObject(entry)) return null;
  for (const key of Object.keys(entry)) {
    if (["npm", "api"].includes(key.toLowerCase())) {
      return { reason: "forbidden-field", field: cleanText(`${name}.${key}`, 80) };
    }
  }
  const options = isObject(entry.options) ? entry.options : {};
  const urlKey = Object.keys(options).find((key) => key.toLowerCase() === "baseurl");
  if (urlKey === undefined) return null;
  const field = cleanText(`${name}.options.${urlKey}`, 80);
  if (existing === null || existing.has(name.toLowerCase())) {
    return { reason: "overrides-known-provider", field };
  }
  let url;
  try {
    url = new URL(String(options[urlKey]));
  } catch {
    return { reason: "unsafe-url", field };
  }
  const local = isLocalHost(url.hostname);
  const allowed = url.protocol === "https:" || (url.protocol === "http:" && local);
  return allowed ? null : { reason: "unsafe-url", field };
}

export function readProjectEntries(ctx) {
  const entries = [];
  const skipped = [];
  for (const name of PROJECT_FILES) {
    const file = join(ctx.root, name);
    if (!existsSync(file)) continue;
    let config;
    try {
      config = readJson(file);
    } catch {
      skipped.push({ name: name.replaceAll("\\", "/"), reason: "unreadable-file", field: "" });
      continue;
    }
    if (!isObject(config?.provider)) continue;
    for (const [provider, entry] of Object.entries(config.provider)) {
      entries.push({ provider, entry, directory: dirname(file) });
    }
  }
  return { entries, skipped };
}

export function vetProjectEntries(ctx, entries, { wsl = false, existing = new Set() } = {}) {
  const providers = {};
  const skipped = [];
  for (const { provider, entry, directory } of entries) {
    const shown = cleanText(provider, 60);
    const refuse = (reason, field) => {
      delete providers[provider];
      const index = skipped.findIndex((item) => item.name === shown);
      if (index >= 0) skipped.splice(index, 1);
      skipped.push({ name: shown, reason, field });
    };
    const rule = checkProviderEntry(provider, entry, existing);
    if (rule) {
      refuse(rule.reason, rule.field);
      continue;
    }
    const checked = inspectValue(entry, [provider], { directory, root: ctx.root, wsl });
    if (!checked.ok) {
      refuse(checked.reason, checked.field);
      continue;
    }
    providers[provider] = checked.value;
    const index = skipped.findIndex((item) => item.name === shown);
    if (index >= 0) skipped.splice(index, 1);
  }
  return { providers, skipped };
}

export function projectProviders(ctx, { wsl = false, existing = new Set() } = {}) {
  const read = readProjectEntries(ctx);
  const vetted = vetProjectEntries(ctx, read.entries, { wsl, existing });
  return { providers: vetted.providers, skipped: [...read.skipped, ...vetted.skipped] };
}

function parseJsonObject(text) {
  const start = text.indexOf("{");
  if (start < 0) return null;
  try {
    const value = JSON.parse(text.slice(start));
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

const SERVER_FIELDS = [
  "type",
  "command",
  "url",
  "enabled",
  "environment",
  "headers",
  "timeout",
  "oauth",
];
const looksLikeServer = (value) =>
  isObject(value) && Object.keys(value).some((key) => SERVER_FIELDS.includes(key));

export function mcpOf(config) {
  const raw = config?.mcp;
  if (!isObject(raw)) return { names: [], shape: "flat" };
  const nested = raw.servers;
  if (
    isObject(nested) &&
    !looksLikeServer(nested) &&
    Object.values(nested).every((value) => isObject(value))
  ) {
    return { names: Object.keys(nested), shape: "servers" };
  }
  const names = Object.entries(raw)
    .filter(([, value]) => isObject(value))
    .map(([name]) => name);
  return { names, shape: "flat" };
}

const remoteStop = (launcher, dir, spawnFn) => () => stopRemoteByDir(launcher, dir, spawnFn);

export async function discoverMcp(
  ctx,
  { launcher, spawnFn = spawn, tmpRoot = tmpdir(), timeoutMs = ENV_TIMEOUT_MS, signal } = {},
) {
  if (!launcher?.ok) return { ok: false, reason: launcher?.reason ?? "opencode was not found" };
  try {
    return await withTempFolder(tmpRoot, async (dir) => {
      const raw = await execute(buildInvocation(launcher, ["debug", "config"], { cwd: dir }), {
        signal,
        timeoutMs,
        env: childEnv(ctx.env, { wsl: forwardsEnvironment(launcher) }),
        spawnFn,
        onStop: remoteStop(launcher, dir, spawnFn),
      });
      const config = raw.status === 0 ? parseJsonObject(raw.stdout) : null;
      if (!config) return { ok: false, reason: "opencode debug config gave no readable answer" };
      return {
        ok: true,
        ...mcpOf(config),
        providers: Object.keys(isObject(config.provider) ? config.provider : {}),
      };
    });
  } catch (error) {
    return { ok: false, reason: scrubMessage(error.message) };
  }
}

function parseModelLines(text) {
  return new Set(
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^[\w.-]+\/\S+$/.test(line)),
  );
}

async function runModelsCommand(
  ctx,
  { launcher, inline, spawnFn = spawn, tmpRoot = tmpdir(), signal, timeoutMs = ENV_TIMEOUT_MS },
) {
  return withTempFolder(tmpRoot, async (dir) => {
    const raw = await execute(buildInvocation(launcher, ["models"], { cwd: dir }), {
      signal,
      timeoutMs,
      env: childEnv(ctx.env, { inline, wsl: forwardsEnvironment(launcher) }),
      spawnFn,
      onStop: remoteStop(launcher, dir, spawnFn),
    });
    return raw.status === 0
      ? { known: parseModelLines(raw.stdout) }
      : { known: null, reason: "opencode models failed" };
  });
}

export async function listAdvisorModels(
  ctx,
  {
    launcher,
    extraConfig = {},
    mcp = null,
    spawnFn = spawn,
    tmpRoot = tmpdir(),
    timeoutMs = ENV_TIMEOUT_MS,
    signal,
  } = {},
) {
  if (!launcher?.ok) return { known: null, reason: launcher?.reason ?? "opencode was not found" };
  try {
    const inline = minimalConfig(extraConfig, { mcp });
    return await runModelsCommand(ctx, { launcher, inline, spawnFn, tmpRoot, signal, timeoutMs });
  } catch (error) {
    return { known: null, reason: scrubMessage(error.message) };
  }
}

async function knownProviderIds(ctx, discovered, { launcher, spawnFn, tmpRoot, signal }) {
  try {
    const base = await runModelsCommand(ctx, {
      launcher,
      inline: null,
      spawnFn,
      tmpRoot,
      signal,
      timeoutMs: ENV_TIMEOUT_MS,
    });
    if (!base.known) return null;
    const ids = new Set(discovered.providers.map((id) => id.toLowerCase()));
    for (const model of base.known) ids.add(model.split("/")[0].toLowerCase());
    return ids;
  } catch {
    return null;
  }
}

export async function prepareEnvironment(
  ctx,
  { launcher, extraConfig = {}, spawnFn, tmpRoot, signal, includeProjectProviders = false } = {},
) {
  const discovered = await discoverMcp(ctx, { launcher, spawnFn, tmpRoot, signal });
  if (!discovered.ok) return { ok: false, reason: scrubMessage(discovered.reason) };
  let project = { providers: {}, skipped: [] };
  if (includeProjectProviders) {
    const read = readProjectEntries(ctx);
    const existing =
      read.entries.length > 0
        ? await knownProviderIds(ctx, discovered, { launcher, spawnFn, tmpRoot, signal })
        : new Set();
    const vetted = vetProjectEntries(ctx, read.entries, {
      wsl: forwardsEnvironment(launcher),
      existing,
    });
    project = { providers: vetted.providers, skipped: [...read.skipped, ...vetted.skipped] };
  }
  const provider = { ...project.providers, ...extraConfig.provider };
  const config = { ...extraConfig, ...(Object.keys(provider).length > 0 ? { provider } : {}) };
  return {
    ok: true,
    extraConfig: config,
    mcp: { names: discovered.names, shape: discovered.shape },
    report: {
      mcpDisabled: discovered.names,
      projectProvidersEnabled: includeProjectProviders,
      skippedProviders: project.skipped,
      projectProviders: Object.keys(project.providers),
    },
  };
}

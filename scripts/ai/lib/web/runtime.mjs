import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isLoopbackHost } from "../context.mjs";
import { readJson, writeJsonAtomic } from "../fsutil.mjs";
import { processAlive } from "../cli/format.mjs";
import { bareHost, hostForUrl } from "./ports.mjs";

export const runtimeFile = (ctx) => join(ctx.paths.runtime, "web.json");
export const errorFile = (ctx) => join(ctx.paths.runtime, "web-error.json");

export function engineVersion() {
  try {
    const manifest = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "manifest.json");
    return JSON.parse(readFileSync(manifest, "utf8")).version ?? "unknown";
  } catch {
    return "unknown";
  }
}

export function isPanelUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "http:" &&
    parsed.port !== "" &&
    parsed.pathname === "/" &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.search === "" &&
    parsed.hash === "" &&
    isLoopbackHost(bareHost(parsed.hostname))
  );
}

function validInfo(info) {
  return Boolean(
    info &&
    typeof info === "object" &&
    typeof info.instance === "string" &&
    typeof info.token === "string" &&
    typeof info.host === "string" &&
    isLoopbackHost(info.host) &&
    Number.isInteger(info.pid) &&
    info.pid > 0 &&
    Number.isInteger(info.port) &&
    info.port >= 1 &&
    info.port <= 65535 &&
    info.url === `http://${hostForUrl(info.host)}:${info.port}` &&
    typeof info.startedAt === "number",
  );
}

export function readRuntime(ctx) {
  try {
    const info = readJson(runtimeFile(ctx), null);
    return validInfo(info) ? info : null;
  } catch {
    return null;
  }
}

export function writeRuntime(ctx, info) {
  writeJsonAtomic(runtimeFile(ctx), info);
}

export function removeRuntime(ctx, instance) {
  if (instance !== undefined && readRuntime(ctx)?.instance !== instance) return false;
  rmSync(runtimeFile(ctx), { force: true });
  return true;
}

export function writeStartError(ctx, message) {
  writeJsonAtomic(errorFile(ctx), { at: ctx.now(), message });
}

export function takeStartError(ctx) {
  const stored = readJson(errorFile(ctx), null);
  rmSync(errorFile(ctx), { force: true });
  return typeof stored?.message === "string" ? stored.message : null;
}

export async function fetchHealth(url, timeoutMs = 2000) {
  if (!isPanelUrl(url)) return null;
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    const body = await response.json();
    return body && typeof body.instance === "string" ? body : null;
  } catch {
    return null;
  }
}

export async function inspectPanel(ctx, { alive = processAlive, timeoutMs = 2000 } = {}) {
  const present = existsSync(runtimeFile(ctx));
  if (!present) return { state: "none", info: null };
  const info = readRuntime(ctx);
  if (!info) return { state: "dead", info: null };
  const health = await fetchHealth(info.url, timeoutMs);
  if (health?.instance === info.instance) return { state: "running", info, health };
  if (health) return { state: "foreign", info };
  return { state: alive(info.pid) ? "silent" : "dead", info };
}

export async function requestShutdown(info, timeoutMs = 5000) {
  if (!isPanelUrl(info.url)) return false;
  try {
    const response = await fetch(`${info.url}/api/shutdown`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-AAM-Token": info.token },
      body: "{}",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok;
  } catch {
    return false;
  }
}

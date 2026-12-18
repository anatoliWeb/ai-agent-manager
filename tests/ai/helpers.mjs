import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createContext, resolveSettings } from "../../scripts/ai/lib/context.mjs";
import { loadRegistry } from "../../scripts/ai/lib/registry.mjs";
import { emptyState, recordFailure } from "../../scripts/ai/lib/health.mjs";

const REAL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
export const PROFILES = ["hybrid", "gpt-only", "claude-only", "economy", "quality"];

export function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), "ai-agent-test-"));
  for (const part of ["config", "profiles", "agents"]) {
    mkdirSync(join(root, ".opencode", part), { recursive: true });
    cpSync(join(REAL_ROOT, ".opencode", part), join(root, ".opencode", part), { recursive: true });
  }
  return {
    root,
    ctx: (env = {}, now = NOW) => createContext({ root, env, now: () => now }),
    cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 5 }),
  };
}

export function editJson(root, relativePath, mutate) {
  const file = join(root, ...relativePath.split("/"));
  const data = JSON.parse(readFileSync(file, "utf8"));
  mutate(data);
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

export function load(ctx) {
  const registry = loadRegistry(ctx);
  const { settings, sources } = resolveSettings(ctx);
  return { registry, settings, sources };
}

export function openProvider(state, provider, cls, settings, now = NOW, retryAfterMs = undefined) {
  const classification = { class: cls, scope: "provider", message: `${cls} test`, retryAfterMs };
  const threshold = settings.failuresToOpen?.[cls] ?? 2;
  for (let i = 0; i < threshold; i += 1) {
    recordFailure(state, provider, classification, settings, now);
  }
  return state;
}

export function stateWithOpen(settings, providers, cls = "quota", now = NOW) {
  const state = emptyState();
  for (const provider of providers) openProvider(state, provider, cls, settings, now);
  return state;
}

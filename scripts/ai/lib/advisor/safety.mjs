import { buildInvocation } from "../opencode.mjs";
import { ENV_TIMEOUT_MS } from "./environment.mjs";
import { execute, stopRemoteByDir } from "./process.mjs";

const PROBES = [
  "bash",
  "edit",
  "write",
  "read",
  "glob",
  "grep",
  "list",
  "webfetch",
  "websearch",
  "task",
  "todowrite",
  "skill",
  "apply_patch",
  "question",
  "external_directory",
  "mcp_server_tool",
  "zz_unknown_tool",
];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function wildcard(pattern, text) {
  const source = String(pattern)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`).test(text);
}

function lastAction(rules, permission) {
  for (let index = rules.length - 1; index >= 0; index -= 1) {
    const rule = rules[index];
    if (
      isObject(rule) &&
      typeof rule.permission === "string" &&
      typeof rule.pattern === "string" &&
      wildcard(rule.permission, permission) &&
      wildcard(rule.pattern, "*")
    ) {
      return rule.action;
    }
  }
  return null;
}

export function evaluateAgent(agent, name) {
  if (!isObject(agent) || agent.name !== name) return { ok: false, reason: "agent-mismatch" };
  if (!Array.isArray(agent.permission)) return { ok: false, reason: "no-permission-rules" };
  for (const probe of PROBES) {
    if (lastAction(agent.permission, probe) !== "deny") {
      return { ok: false, reason: `permission-not-denied:${probe}` };
    }
  }
  if (!isObject(agent.tools)) return { ok: false, reason: "no-tool-list" };
  const enabled = Object.entries(agent.tools).filter(([, value]) => value !== false);
  if (enabled.length > 0) return { ok: false, reason: `tool-enabled:${enabled[0][0]}` };
  return { ok: true };
}

function parseAgent(text) {
  const start = text.indexOf("{");
  if (start < 0) return null;
  try {
    return JSON.parse(text.slice(start));
  } catch {
    return null;
  }
}

export async function confirmToolless({ launcher, dir, env, agent, spawnFn, signal }) {
  try {
    const raw = await execute(buildInvocation(launcher, ["debug", "agent", agent], { cwd: dir }), {
      signal,
      timeoutMs: ENV_TIMEOUT_MS,
      env,
      spawnFn,
      onStop: () => stopRemoteByDir(launcher, dir, spawnFn),
    });
    if (raw.status !== 0) return { ok: false, reason: "inline-configuration-not-applied" };
    const parsed = parseAgent(raw.stdout);
    return parsed ? evaluateAgent(parsed, agent) : { ok: false, reason: "agent-unreadable" };
  } catch (error) {
    if (error.code === "aborted" || error.code === "timeout") throw error;
    return { ok: false, reason: "agent-check-failed" };
  }
}

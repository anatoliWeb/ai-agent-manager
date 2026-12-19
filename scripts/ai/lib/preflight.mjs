import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { loadRegistry } from "./registry.mjs";
import { resolveSettings } from "./context.mjs";
import { readJson } from "./fsutil.mjs";
import { runCapture, resolveLauncher, toWslPath, withForwardedSettings } from "./opencode.mjs";

const COORDINATOR_COMMANDS = ["git status --short", "git --version"];

export function loadPreflightConfig(ctx) {
  const data = readJson(join(ctx.paths.config, "preflight.json"), {});
  const packageManagers = data.packageManagers ?? [];
  const requiredTools = data.requiredTools ?? [];
  const optionalTools = [
    ...new Set([...(data.optionalTools ?? []), ...packageManagers.map((entry) => entry.tool)]),
  ].filter((tool) => !requiredTools.includes(tool));
  return {
    requiredTools,
    optionalTools,
    packageManagers,
    minNodeMajor: data.minNodeMajor ?? 0,
    safeCommands: data.safeCommands ?? [],
    deniedCommands: data.deniedCommands ?? [],
  };
}

function commandPath(launcher, args, cwd) {
  if (launcher.mode === "wsl") {
    const wslArgs = [];
    if (launcher.distro) wslArgs.push("-d", launcher.distro);
    wslArgs.push("--cd", cwd, "-e", "sh", "-lc", args);
    return { command: launcher.command, args: wslArgs };
  }
  if (process.platform === "win32") {
    return { command: "where.exe", args: [args] };
  }
  return { command: "sh", args: ["-lc", args] };
}

export function parseRuntimeTools(text) {
  const result = {};
  for (const line of String(text).split(/\r?\n/)) {
    const match = /^([a-z_][a-z0-9_-]*)=(.*)$/.exec(line.trim());
    if (!match) continue;
    if (match[1] === "__cwd") result.cwd = match[2] || null;
    else if (match[1] === "__nodemajor") result.nodeMajor = Number(match[2]) || null;
    else if (match[1].startsWith("__broken_")) {
      (result.broken ??= []).push(match[1].slice("__broken_".length));
    } else result[match[1]] = match[2] || null;
  }
  return result;
}

export function permissionAction(rules, permission, pattern) {
  let action = "ask";
  for (const rule of rules ?? []) {
    if (
      (rule.permission === permission || rule.permission === "*") &&
      globMatches(rule.pattern ?? "*", pattern)
    ) {
      action = rule.action;
    }
  }
  return action;
}

function globMatches(glob, value) {
  const source = String(glob)
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${source}$`).test(value);
}

function probeTools(launcher, cwd, env, names) {
  const script = `printf '__cwd=%s\\n' "$(pwd -P)"; for name in ${names.join(" ")}; do path=$(command -v "$name" 2>/dev/null || true); printf '%s=%s\\n' "$name" "$path"; if [ -n "$path" ] && ! "$name" --version >/dev/null 2>&1; then printf '__broken_%s=1\\n' "$name"; fi; done; printf '__nodemajor=%s\\n' "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)"`;
  if (launcher.mode !== "wsl" && process.platform === "win32") {
    const tools = {};
    for (const name of names) {
      const result = spawnSync("where.exe", [name], {
        cwd,
        encoding: "utf8",
        timeout: 5000,
        windowsHide: true,
      });
      tools[name] = result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : null;
    }
    return { ok: true, tools };
  }
  const command = commandPath(launcher, script, cwd);
  const result = spawnSync(command.command, command.args, {
    cwd,
    env: withForwardedSettings(env ?? process.env),
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    return { ok: false, tools: {}, detail: result.error?.message ?? result.stderr?.trim() ?? "" };
  }
  const parsed = parseRuntimeTools(result.stdout);
  return { ok: true, cwd: parsed.cwd, tools: parsed };
}

function readAgent(launcher, cwd, role, env) {
  const result = runCapture(launcher, ["debug", "agent", role], {
    cwd,
    timeoutMs: 30000,
    env: withForwardedSettings(env ?? process.env),
  });
  if (result.status !== 0) return { error: result.stderr || result.stdout || "debug agent failed" };
  try {
    return JSON.parse(result.stdout);
  } catch {
    return { error: "debug agent returned invalid JSON" };
  }
}

export function analyzePreflight({ tools, agents, roles, config, requiredTools, cwd }) {
  const issues = [];
  const warnings = [];
  const required = requiredTools ?? config.requiredTools;
  const optional = [...config.requiredTools, ...config.optionalTools].filter(
    (name) => !required.includes(name),
  );
  for (const name of required) {
    if (!tools[name]) issues.push({ key: "run.preflight.missingTool", params: { tool: name } });
  }
  for (const name of optional) {
    if (!tools[name]) warnings.push({ key: "run.preflight.optionalTool", params: { tool: name } });
  }
  for (const name of tools.broken ?? []) {
    if (required.includes(name)) {
      issues.push({ key: "run.preflight.brokenTool", params: { tool: name } });
    } else {
      warnings.push({ key: "run.preflight.brokenOptionalTool", params: { tool: name } });
    }
  }
  if (tools.node && tools.nodeMajor && tools.nodeMajor < config.minNodeMajor) {
    issues.push({
      key: "run.preflight.nodeVersion",
      params: { found: tools.nodeMajor, required: config.minNodeMajor },
    });
  }
  if (cwd && cwd !== tools.cwd) {
    issues.push({
      key: "run.preflight.cwdMismatch",
      params: { expected: cwd, actual: tools.cwd ?? "unknown" },
    });
  }

  for (const [index, role] of roles.entries()) {
    const agent = agents[role];
    if (!agent || agent.error) {
      issues.push({
        key: "run.preflight.agentConfig",
        params: { role, detail: agent?.error ?? "not found" },
      });
      continue;
    }
    if (agent.tools?.bash === false) {
      issues.push({ key: "run.preflight.bashDisabled", params: { role } });
      continue;
    }
    const commands = index === 0 ? COORDINATOR_COMMANDS : config.safeCommands;
    for (const command of commands) {
      if (permissionAction(agent.permission, "bash", command) !== "allow") {
        issues.push({
          key: "run.preflight.commandPermission",
          params: { role, command },
        });
      }
    }
    for (const command of config.deniedCommands) {
      if (permissionAction(agent.permission, "bash", command) !== "deny") {
        issues.push({
          key: "run.preflight.dangerNotDenied",
          params: { role, command },
        });
      }
    }
    if (
      index > 0 &&
      permissionAction(agent.permission, "edit", "src/preflight-probe.txt") !== "allow"
    ) {
      issues.push({ key: "run.preflight.editPermission", params: { role } });
    }
  }
  const coordinator = agents[roles[0]];
  if (coordinator && !coordinator.error) {
    for (const child of roles.slice(1)) {
      if (permissionAction(coordinator.permission, "task", child) !== "allow") {
        issues.push({
          key: "run.preflight.taskPermission",
          params: { role: roles[0], child },
        });
      }
    }
  }
  return { ok: issues.length === 0, issues, warnings };
}

export function runPreflight(ctx, _options = {}, deps = {}) {
  const { settings } = resolveSettings(ctx);
  const launcher = (deps.resolveLauncher ?? resolveLauncher)(settings, ctx.env);
  if (!launcher.ok) {
    return {
      ok: false,
      issues: [{ key: "run.preflight.launcher", params: { detail: launcher.reason } }],
      warnings: [],
    };
  }
  const config = loadPreflightConfig(ctx);
  const names = [...config.requiredTools, ...config.optionalTools];
  const runtime = (deps.probeTools ?? probeTools)(launcher, ctx.root, ctx.env, names);
  if (!runtime.ok) {
    return {
      ok: false,
      issues: [{ key: "run.preflight.runtimeProbe", params: { detail: runtime.detail ?? "" } }],
      warnings: [],
    };
  }
  const realRoot = realpathSync.native(ctx.root);
  const expectedCwd = launcher.mode === "wsl" ? toWslPath(realRoot) : realRoot;
  const requiredTools = [...config.requiredTools];
  const manager = config.packageManagers.find((entry) =>
    existsSync(join(ctx.root, entry.lockfile)),
  );
  if (manager) requiredTools.push(manager.tool);

  const registry = loadRegistry(ctx);
  const coordinator = registry.agents.roleDefaults.primaryRole;
  const executors = registry.agents.roleDefaults.executorRoles.filter(
    (id) => registry.agents.agents[id]?.active,
  );
  const roles = [coordinator, ...executors.filter((id) => id !== coordinator)];
  const agents = Object.fromEntries(
    roles.map((id) => [id, (deps.readAgent ?? readAgent)(launcher, ctx.root, id, ctx.env)]),
  );
  const result = analyzePreflight({
    tools: runtime.tools,
    agents,
    roles,
    config,
    requiredTools,
    cwd: runtime.cwd ? expectedCwd : undefined,
  });
  result.runtime = runtime.tools;
  return result;
}

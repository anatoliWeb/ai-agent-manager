import { computeResolution } from "../apply.mjs";
import { resolveSettings, validateSettings } from "../context.mjs";
import { providerNameMatches } from "../doctor.mjs";
import { providerStatus, refreshHealth } from "../health.mjs";
import { activeRoles, loadRegistry, validateRegistry } from "../registry.mjs";
import { fullModelId, providerEnabledBySettings } from "../router.mjs";
import { readSession, readState } from "../state.mjs";
import { formatDuration, isoTime, processAlive, table } from "./format.mjs";

const SETTING_KEYS = [
  "profile",
  "mode",
  "disabledProviders",
  "roleOverrides",
  "autoFallback",
  "autoRecovery",
  "maxRetries",
  "providerCooldownSeconds",
  "maxAgents",
  "agentQueueSeconds",
  "fileLeases",
  "stats",
];

export function describeSession(session, alive = processAlive) {
  if (!session || !session.status || session.status === "idle") return null;
  const pid = session.pid ?? session.supervisorPid ?? null;
  let status = session.status;
  if (status === "running" && typeof pid === "number") {
    status = alive(pid) ? "running" : "interrupted";
  }
  return {
    status,
    recordedStatus: session.status,
    pid,
    cycle: session.cycle ?? null,
    task: session.task ?? null,
    agent: session.agent ?? null,
    sessionId: session.sessionId ?? null,
    previousModel: session.previousModel ?? null,
    currentModel: session.currentModel ?? null,
    reason: session.reason ?? null,
    completed: (session.completed ?? []).length,
    pending: (session.pending ?? []).length,
    updatedAt: isoTime(session.updatedAt),
  };
}

export function statusData(ctx, { alive = processAlive } = {}) {
  const { settings, sources } = resolveSettings(ctx);
  const session = describeSession(readSession(ctx), alive);
  let computed;
  try {
    computed = computeResolution(ctx);
  } catch (error) {
    return {
      configuredProfile: settings.profile,
      effectiveProfile: null,
      error: error.message,
      session,
    };
  }
  const { registry, state, resolution } = computed;
  const now = ctx.now();
  const profile = registry.profiles[resolution.configuredProfile];
  const providers = Object.entries(registry.providers.providers).map(([key, entry]) => {
    const health = state.providers[key];
    const status = providerStatus(state, key, now);
    const usable = resolution.providers[key];
    return {
      key,
      opencode: entry.opencode,
      allowed: profile.allowedProviders.includes(key),
      enabled: providerEnabledBySettings(settings, key),
      status,
      cooldownRemainingMs: status === "open" && health?.until ? Math.max(0, health.until - now) : 0,
      lastClass: health?.lastClass ?? null,
      usable: usable?.usable ?? false,
      reason: usable?.reason ?? "not in profile",
    };
  });
  const roles = Object.values(resolution.roles).map((role) => ({
    role: role.role,
    status: role.status,
    alias: role.alias,
    provider: role.provider,
    model: role.model,
    variant: role.variant,
    primary: role.primary,
    source: role.source ?? "profile",
    skipped: role.skipped,
  }));
  const unavailableModels = Object.entries(state.models).map(([model, entry]) => ({
    model,
    reason: entry.reason,
    remainingMs: Math.max(0, entry.until - now),
  }));
  const overrides = {};
  for (const key of SETTING_KEYS)
    if (sources[key] && sources[key] !== "defaults") overrides[key] = sources[key];
  return {
    configuredProfile: resolution.configuredProfile,
    effectiveProfile: resolution.effectiveProfile,
    degraded: resolution.degraded,
    paused: resolution.paused,
    failover: resolution.failover,
    settings: Object.fromEntries(SETTING_KEYS.map((key) => [key, settings[key]])),
    settingsSource: overrides,
    providers,
    roles,
    unavailableModels,
    lastSwitch: state.lastSwitch ? { ...state.lastSwitch, at: isoTime(state.lastSwitch.at) } : null,
    review: {
      state: resolution.review.state,
      uncovered: resolution.review.uncovered,
      requiredByProfile: profile.independentReview !== false,
    },
    session,
  };
}

function providerLine(provider) {
  const parts = [provider.status];
  if (provider.status === "open")
    parts.push(`cooldown ${formatDuration(provider.cooldownRemainingMs)}`);
  if (provider.lastClass) parts.push(`last ${provider.lastClass}`);
  parts.push(provider.enabled ? "enabled" : "disabled");
  if (!provider.allowed) parts.push("not in profile");
  return `  ${provider.key} (${provider.opencode}): ${parts.join(", ")}`;
}

function sessionLine(session) {
  if (!session) return "session: none";
  const parts = [];
  if (session.cycle) parts.push(`cycle ${session.cycle}`);
  if (session.task) parts.push(`task ${session.task}`);
  if (session.agent) parts.push(`agent ${session.agent}`);
  if (session.sessionId) parts.push(`id ${session.sessionId}`);
  if (session.currentModel) parts.push(`model ${session.currentModel}`);
  if (session.updatedAt) parts.push(`updated ${session.updatedAt}`);
  return `session: ${session.status}${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

export function formatStatus(data) {
  const lines = [`configured profile: ${data.configuredProfile}`];
  if (data.error) {
    lines.push("effective profile: unknown", `error: ${data.error}`, sessionLine(data.session));
    return lines;
  }
  lines.push(`effective profile: ${data.effectiveProfile}`);
  lines.push(`mode: ${data.settings.mode}`);
  const down = data.providers.filter((p) => p.allowed && !p.usable);
  if (data.paused) lines.push("state: paused (no usable provider for some roles)");
  else if (data.degraded) {
    lines.push(`state: degraded (${down.map((p) => `${p.key} ${p.reason}`).join(", ")})`);
  }
  const overrides = Object.entries(data.settingsSource).map(([key, from]) => `${key}=${from}`);
  lines.push(`settings source: ${overrides.length ? overrides.join(", ") : "defaults"}`);
  lines.push("providers:", ...data.providers.map(providerLine));
  lines.push("roles:");
  lines.push(
    ...table(
      data.roles.map((role) =>
        role.status === "ok"
          ? [
              role.role,
              role.model,
              role.variant ?? "-",
              role.alias +
                (role.primary ? "" : " (fallback)") +
                (role.source && role.source !== "profile" ? ` [${role.source}]` : ""),
            ]
          : [role.role, "paused", "-", "no usable model"],
      ),
    ),
  );
  if (data.unavailableModels.length === 0) lines.push("unavailable models: none");
  else {
    lines.push("unavailable models:");
    for (const m of data.unavailableModels) {
      lines.push(`  ${m.model}: ${m.reason}, ${formatDuration(m.remainingMs)} left`);
    }
  }
  lines.push(
    data.lastSwitch
      ? `last switch: ${data.lastSwitch.at} ${data.lastSwitch.from} -> ${data.lastSwitch.to} (${data.lastSwitch.reason})`
      : "last switch: none",
  );
  const review = data.review;
  const uncovered = review.uncovered.length ? `; uncovered: ${review.uncovered.join(", ")}` : "";
  const optional = review.requiredByProfile ? "" : "; not required by this profile";
  lines.push(`independent review: ${review.state}${uncovered}${optional}`);
  lines.push(sessionLine(data.session));
  return lines;
}

export function status(ctx) {
  const data = statusData(ctx);
  return { code: data.error ? 1 : 0, data, lines: formatStatus(data) };
}

export function profilesData(ctx) {
  const registry = loadRegistry(ctx);
  const { settings } = resolveSettings(ctx);
  const list = Object.entries(registry.profiles).map(([name, profile]) => ({
    name,
    description: profile.description ?? "",
    allowedProviders: profile.allowedProviders ?? [],
    failover: profile.failover,
    independentReview: profile.independentReview !== false,
    crossProvider: Boolean(profile.fallback?.crossProvider),
    downgrade: Boolean(profile.fallback?.downgrade),
    configured: name === settings.profile,
  }));
  return { configured: settings.profile, profiles: list };
}

export function profiles(ctx) {
  const data = profilesData(ctx);
  const lines = [];
  for (const p of data.profiles) {
    lines.push(
      `${p.configured ? "*" : " "} ${p.name}: providers ${p.allowedProviders.join(", ")}; failover ${p.failover}; cross-provider ${p.crossProvider ? "yes" : "no"}; downgrade ${p.downgrade ? "yes" : "no"}; independent review ${p.independentReview ? "yes" : "no"}`,
      `    ${p.description}`,
    );
  }
  if (!data.profiles.some((p) => p.configured)) {
    lines.push(`configured profile "${data.configured}" does not exist`);
  }
  return { code: 0, data, lines };
}

export function agentsData(ctx) {
  const registry = loadRegistry(ctx);
  const active = activeRoles(registry).map((id) => {
    const agent = registry.agents.agents[id];
    return {
      id,
      name: agent.name,
      description: agent.description,
      mode: agent.mode,
      preset: agent.preset,
      effort: agent.effort,
      tools: agent.tools ?? [],
    };
  });
  const inactive = Object.entries(registry.agents.agents)
    .filter(([, agent]) => !agent.active)
    .map(([id, agent]) => ({
      id,
      name: agent.name,
      description: agent.description,
      coveredBy: agent.coveredBy ?? null,
    }));
  return { active, inactive };
}

export function agents(ctx) {
  const data = agentsData(ctx);
  const lines = ["active roles:"];
  lines.push(
    ...table(data.active.map((a) => [a.id, a.mode, a.preset, a.effort, a.tools.join(", ")])),
  );
  for (const a of data.active) lines.push(`  ${a.id}: ${a.description}`);
  lines.push("inactive roles:");
  lines.push(...table(data.inactive.map((a) => [a.id, `covered by ${a.coveredBy ?? "-"}`])));
  return { code: 0, data, lines };
}

function listLauncher(ctx, deps) {
  const { settings } = resolveSettings(ctx);
  return deps.resolveLauncher(settings, ctx.env);
}

export function modelsData(ctx, { check = false, deps } = {}) {
  const registry = loadRegistry(ctx);
  let known = null;
  let error = null;
  if (check) {
    const launcher = listLauncher(ctx, deps);
    if (!launcher.ok) error = launcher.reason;
    else {
      known = deps.listModels(launcher, ctx.root);
      if (!known) error = "opencode models failed or timed out";
    }
  }
  const aliases = Object.entries(registry.models.aliases).map(([alias, entry]) => ({
    alias,
    provider: entry.provider,
    model: fullModelId(registry, alias),
    tier: entry.tier,
    defaultVariant: entry.defaultVariant ?? null,
    variants: entry.variants ?? [],
    listed: known ? known.has(fullModelId(registry, alias)) : null,
  }));
  return { checked: check, error, aliases, missing: aliases.filter((a) => a.listed === false) };
}

export function models(ctx, { check = false, deps } = {}) {
  const data = modelsData(ctx, { check, deps });
  const rows = data.aliases.map((a) => [
    a.alias,
    a.model,
    a.tier,
    a.defaultVariant ?? "-",
    a.variants.join("/"),
    ...(data.checked && !data.error ? [a.listed ? "listed" : "MISSING"] : []),
  ]);
  const lines = table(rows, "");
  if (data.error) lines.push(`check failed: ${data.error}`);
  else if (data.checked) {
    lines.push(
      data.missing.length === 0
        ? "all registry models are listed by opencode"
        : `${data.missing.length} registry model(s) missing in opencode models`,
    );
  }
  return { code: data.error || data.missing.length ? 1 : 0, data, lines };
}

export function providersData(ctx, { check = false, deps } = {}) {
  const registry = loadRegistry(ctx);
  const { settings } = resolveSettings(ctx);
  const now = ctx.now();
  const state = refreshHealth(readState(ctx), now);
  let loggedIn = null;
  let error = null;
  if (check) {
    const launcher = deps.resolveLauncher(settings, ctx.env);
    if (!launcher.ok) error = launcher.reason;
    else loggedIn = deps.listProviders(launcher, ctx.root);
  }
  const providers = Object.entries(registry.providers.providers).map(([key, entry]) => {
    const health = state.providers[key];
    const status = providerStatus(state, key, now);
    return {
      key,
      opencode: entry.opencode,
      family: entry.family,
      enabledBySettings: providerEnabledBySettings(settings, key),
      status,
      cooldownRemainingMs: status === "open" && health?.until ? Math.max(0, health.until - now) : 0,
      lastClass: health?.lastClass ?? null,
      login: entry.login,
      loggedIn: loggedIn ? loggedIn.some((l) => providerNameMatches(l.name, entry.opencode)) : null,
    };
  });
  const blocked = (registry.providers.blocked ?? []).map((id) => ({
    id,
    loggedIn: loggedIn ? loggedIn.some((l) => providerNameMatches(l.name, id)) : null,
  }));
  return { checked: check, error, providers, blocked, loggedIn };
}

export function providers(ctx, { check = false, deps } = {}) {
  const data = providersData(ctx, { check, deps });
  const lines = [];
  for (const p of data.providers) {
    const parts = [p.status];
    if (p.status === "open") parts.push(`cooldown ${formatDuration(p.cooldownRemainingMs)}`);
    if (p.lastClass) parts.push(`last ${p.lastClass}`);
    parts.push(p.enabledBySettings ? "enabled by settings" : "disabled by settings");
    if (p.loggedIn !== null) parts.push(p.loggedIn ? "logged in" : `not logged in (${p.login})`);
    lines.push(`${p.key} (${p.opencode}): ${parts.join(", ")}`);
  }
  lines.push(
    `blocked: ${data.blocked.map((b) => b.id + (b.loggedIn ? " (connected, ignored)" : "")).join(", ") || "none"}`,
  );
  if (data.error) lines.push(`login check failed: ${data.error}`);
  else if (data.loggedIn) {
    lines.push(
      `logged in: ${data.loggedIn.map((l) => `${l.name} (${l.type})`).join(", ") || "none"}`,
    );
  } else lines.push("logged in: not checked (use --check)");
  return { code: data.error ? 1 : 0, data, lines };
}

export function validate(ctx) {
  const registry = loadRegistry(ctx);
  const checked = validateRegistry(ctx, registry);
  const settingsCheck = validateSettings(resolveSettings(ctx).settings);
  const result = {
    errors: [...checked.errors, ...settingsCheck.errors],
    warnings: [...checked.warnings, ...settingsCheck.warnings],
  };
  const ok = result.errors.length === 0;
  const data = {
    ok,
    errors: result.errors,
    warnings: result.warnings,
    counts: {
      activeRoles: activeRoles(registry).length,
      profiles: Object.keys(registry.profiles).length,
      aliases: Object.keys(registry.models.aliases).length,
    },
  };
  const { counts } = data;
  const lines = [
    `validate: ${ok ? "ok" : "FAILED"} (${counts.activeRoles} active roles, ${counts.profiles} profiles, ${counts.aliases} aliases, ${data.errors.length} errors, ${data.warnings.length} warnings)`,
    ...data.errors.map((message) => `error: ${message}`),
    ...data.warnings.map((message) => `warning: ${message}`),
  ];
  return { code: ok ? 0 : 1, data, lines };
}

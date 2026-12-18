import { computeResolution } from "../apply.mjs";
import { resolveSettings, validateSettings } from "../context.mjs";
import { providerNameMatches } from "../doctor.mjs";
import { providerStatus, refreshHealth } from "../health.mjs";
import { activeRoles, loadRegistry, validateRegistry } from "../registry.mjs";
import { fullModelId, providerEnabledBySettings } from "../router.mjs";
import { translator } from "../i18n/index.mjs";
import { english, known } from "../i18n/localized.mjs";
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

const WORDS = {
  closed: "status.word.closed",
  open: "status.word.open",
  half_open: "status.word.halfOpen",
  ok: "status.word.ok",
  disabled: "status.provider.disabled",
  "failed-in-task": "status.word.failedInTask",
  degraded: "status.word.degraded",
  partial: "status.word.partial",
  unavailable: "status.word.unavailable",
  "not in profile": "status.provider.notInProfile",
  override: "status.source.override",
  escalation: "status.source.escalation",
};

const word = (t, value) => (Object.hasOwn(WORDS, value) ? t(WORDS[value]) : value);

function switchReason(t, reason) {
  if (reason === english("status.reason.allUsable")) return t("status.reason.allUsable");
  return reason
    .split("; ")
    .map((part) =>
      part.replace(/^(\S+): ([^\s(]+)/, (_, key, state) => `${key}: ${word(t, state)}`),
    )
    .join("; ");
}

function providerLine(provider, t) {
  const parts = [word(t, provider.status)];
  if (provider.status === "open") {
    parts.push(
      t("status.provider.cooldown", { duration: formatDuration(provider.cooldownRemainingMs) }),
    );
  }
  if (provider.lastClass) parts.push(t("status.provider.last", { class: provider.lastClass }));
  parts.push(t(provider.enabled ? "status.provider.enabled" : "status.provider.disabled"));
  if (!provider.allowed) parts.push(t("status.provider.notInProfile"));
  return `  ${provider.key} (${provider.opencode}): ${parts.join(", ")}`;
}

function sessionLine(session, t) {
  if (!session) return t("status.session.none");
  const parts = [];
  const add = (key, value) => {
    if (value) parts.push(t(key, { value }));
  };
  add("status.session.cycle", session.cycle);
  add("status.session.task", session.task);
  add("status.session.agent", session.agent);
  add("status.session.id", session.sessionId);
  add("status.session.model", session.currentModel);
  add("status.session.updated", session.updatedAt);
  const head = t("status.session.line", { status: session.status });
  return `${head}${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

export function formatStatus(data, t = english) {
  const lines = [t("common.profile.configured", { name: data.configuredProfile })];
  if (data.error) {
    lines.push(t("status.effectiveUnknown"), `error: ${data.error}`, sessionLine(data.session, t));
    return lines;
  }
  lines.push(t("common.profile.effective", { name: data.effectiveProfile }));
  lines.push(t("status.mode", { mode: data.settings.mode }));
  const down = data.providers.filter((p) => p.allowed && !p.usable);
  if (data.paused) lines.push(t("common.state.paused"));
  else if (data.degraded) {
    const details = down.map((p) => `${p.key} ${word(t, p.reason)}`).join(", ");
    lines.push(t("status.degraded", { details }));
  }
  const overrides = Object.entries(data.settingsSource).map(([key, from]) => `${key}=${from}`);
  lines.push(
    t("status.settingsSource", {
      value: overrides.length ? overrides.join(", ") : t("status.defaults"),
    }),
  );
  lines.push(t("status.header.providers"), ...data.providers.map((p) => providerLine(p, t)));
  lines.push(t("status.header.roles"));
  lines.push(
    ...table(
      data.roles.map((role) =>
        role.status === "ok"
          ? [
              role.role,
              role.model,
              role.variant ?? "-",
              role.alias +
                (role.primary ? "" : ` (${t("status.role.fallback")})`) +
                (role.source && role.source !== "profile" ? ` [${word(t, role.source)}]` : ""),
            ]
          : [role.role, t("status.role.paused"), "-", t("status.role.noModel")],
      ),
    ),
  );
  if (data.unavailableModels.length === 0) lines.push(t("status.unavailable.none"));
  else {
    lines.push(t("status.unavailable.header"));
    for (const m of data.unavailableModels) {
      lines.push(
        `  ${t("status.unavailable.item", {
          model: m.model,
          reason: String(m.reason),
          duration: formatDuration(m.remainingMs),
        })}`,
      );
    }
  }
  lines.push(
    data.lastSwitch
      ? t("status.lastSwitch", {
          at: data.lastSwitch.at,
          from: data.lastSwitch.from,
          to: data.lastSwitch.to,
          reason: switchReason(t, String(data.lastSwitch.reason)),
        })
      : t("status.lastSwitchNone"),
  );
  const review = data.review;
  const details = [];
  if (review.uncovered.length) {
    details.push(t("status.review.uncovered", { list: review.uncovered.join(", ") }));
  }
  if (!review.requiredByProfile) details.push(t("status.review.optional"));
  lines.push(
    t("status.review", {
      state: word(t, review.state),
      details: details.map((part) => `; ${part}`).join(""),
    }),
  );
  lines.push(sessionLine(data.session, t));
  return lines;
}

export function status(ctx) {
  const data = statusData(ctx);
  return { code: data.error ? 1 : 0, data, lines: formatStatus(data, translator(ctx)) };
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
  const t = translator(ctx);
  const data = profilesData(ctx);
  const yesNo = (value) => t(value ? "common.yes" : "common.no");
  const lines = [];
  for (const p of data.profiles) {
    lines.push(
      t("status.profiles.line", {
        mark: p.configured ? "*" : " ",
        name: p.name,
        providers: p.allowedProviders.join(", "),
        failover: p.failover,
        crossProvider: yesNo(p.crossProvider),
        downgrade: yesNo(p.downgrade),
        review: yesNo(p.independentReview),
      }),
      `    ${p.description}`,
    );
  }
  if (!data.profiles.some((p) => p.configured)) {
    lines.push(t("status.profiles.missing", { name: data.configured }));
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
  const t = translator(ctx);
  const data = agentsData(ctx);
  const lines = [t("status.agents.active")];
  lines.push(
    ...table(data.active.map((a) => [a.id, a.mode, a.preset, a.effort, a.tools.join(", ")])),
  );
  for (const a of data.active) lines.push(`  ${a.id}: ${a.description}`);
  lines.push(t("status.agents.inactive"));
  lines.push(
    ...table(
      data.inactive.map((a) => [a.id, t("status.agents.coveredBy", { role: a.coveredBy ?? "-" })]),
    ),
  );
  return { code: 0, data, lines };
}

function listLauncher(ctx, deps) {
  const { settings } = resolveSettings(ctx);
  return deps.resolveLauncher(settings, ctx.env);
}

export function modelsData(ctx, { check = false, deps } = {}) {
  const registry = loadRegistry(ctx);
  let listed = null;
  let error = null;
  if (check) {
    const launcher = listLauncher(ctx, deps);
    if (!launcher.ok) error = launcher.reason;
    else {
      listed = deps.listModels(launcher, ctx.root);
      if (!listed) error = english("doctor.modelsListFailed");
    }
  }
  const aliases = Object.entries(registry.models.aliases).map(([alias, entry]) => ({
    alias,
    provider: entry.provider,
    model: fullModelId(registry, alias),
    tier: entry.tier,
    defaultVariant: entry.defaultVariant ?? null,
    variants: entry.variants ?? [],
    listed: listed ? listed.has(fullModelId(registry, alias)) : null,
  }));
  return { checked: check, error, aliases, missing: aliases.filter((a) => a.listed === false) };
}

export function models(ctx, { check = false, deps } = {}) {
  const t = translator(ctx);
  const data = modelsData(ctx, { check, deps });
  const rows = data.aliases.map((a) => [
    a.alias,
    a.model,
    a.tier,
    a.defaultVariant ?? "-",
    a.variants.join("/"),
    ...(data.checked && !data.error
      ? [t(a.listed ? "status.models.listed" : "status.models.absent")]
      : []),
  ]);
  const lines = table(rows, "");
  if (data.error) lines.push(t("status.models.checkFailed", { error: known(t, data.error) }));
  else if (data.checked) {
    lines.push(
      data.missing.length === 0
        ? t("status.models.allListed")
        : t("status.models.missing", { count: data.missing.length }),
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
  const t = translator(ctx);
  const data = providersData(ctx, { check, deps });
  const lines = [];
  for (const p of data.providers) {
    const parts = [word(t, p.status)];
    if (p.status === "open") {
      parts.push(
        t("status.provider.cooldown", { duration: formatDuration(p.cooldownRemainingMs) }),
      );
    }
    if (p.lastClass) parts.push(t("status.provider.last", { class: p.lastClass }));
    parts.push(
      t(
        p.enabledBySettings
          ? "status.providers.enabledBySettings"
          : "status.providers.disabledBySettings",
      ),
    );
    if (p.loggedIn !== null) {
      parts.push(
        p.loggedIn
          ? t("status.providers.loggedIn")
          : t("status.providers.notLoggedIn", { login: p.login }),
      );
    }
    lines.push(`${p.key} (${p.opencode}): ${parts.join(", ")}`);
  }
  const blocked = data.blocked
    .map((b) => b.id + (b.loggedIn ? ` (${t("status.providers.connectedIgnored")})` : ""))
    .join(", ");
  lines.push(t("status.providers.blocked", { list: blocked || t("common.none") }));
  if (data.error) {
    lines.push(t("status.providers.loginFailed", { error: known(t, data.error) }));
  } else if (data.loggedIn) {
    const list = data.loggedIn.map((l) => `${l.name} (${l.type})`).join(", ");
    lines.push(t("status.providers.loggedInList", { list: list || t("common.none") }));
  } else lines.push(t("status.providers.notChecked"));
  return { code: data.error ? 1 : 0, data, lines };
}

export function validate(ctx) {
  const t = translator(ctx);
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
    t("status.validate.line", {
      result: t(ok ? "status.validate.ok" : "status.validate.failed"),
      roles: counts.activeRoles,
      profiles: counts.profiles,
      aliases: counts.aliases,
      errors: data.errors.length,
      warnings: data.warnings.length,
    }),
    ...data.errors.map((message) => `error: ${known(t, message)}`),
    ...data.warnings.map((message) => `warning: ${known(t, message)}`),
  ];
  return { code: ok ? 0 : 1, data, lines };
}

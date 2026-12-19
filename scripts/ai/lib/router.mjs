import { activeRoles } from "./registry.mjs";
import { isModelAvailable, isProviderAvailable, providerStatus } from "./health.mjs";

export function providerEnabledBySettings(settings, providerKey) {
  return !(settings.disabledProviders ?? []).includes(providerKey);
}

export function validateOverrides(registry, profile, overrides = {}) {
  const errors = [];
  const roles = Object.keys(profile.roles ?? {});
  for (const [role, alias] of Object.entries(overrides)) {
    const entry = Object.hasOwn(registry.models.aliases, alias)
      ? registry.models.aliases[alias]
      : null;
    if (!roles.includes(role)) errors.push(`override: role "${role}" is not an active role`);
    else if (!entry) errors.push(`override: role "${role}" uses unknown alias "${alias}"`);
    else if (!profile.allowedProviders.includes(entry.provider)) {
      errors.push(
        `override: alias "${alias}" belongs to provider "${entry.provider}", which profile "${profile.id}" does not allow`,
      );
    }
  }
  return errors;
}

export function fullModelId(registry, alias) {
  const entry = registry.models.aliases[alias];
  return `${registry.providers.providers[entry.provider].opencode}/${entry.model}`;
}

function tierIndex(registry, tier) {
  return registry.models.tierOrder.indexOf(tier);
}

function aliasFor(registry, provider, tier) {
  return Object.entries(registry.models.aliases).find(
    ([, entry]) => entry.provider === provider && entry.tier === tier,
  )?.[0];
}

export function candidateChain(registry, profile, alias) {
  const start = registry.models.aliases[alias];
  const chain = [alias];
  const providers = profile.allowedProviders;
  const others = providers.filter((p) => p !== start.provider);
  const startTier = tierIndex(registry, start.tier);
  const tiersDown = registry.models.tierOrder.slice(startTier + 1);
  const push = (a) => {
    if (a && !chain.includes(a)) chain.push(a);
  };
  for (const [sibling, entry] of Object.entries(registry.models.aliases)) {
    if (entry.provider === start.provider && entry.tier === start.tier) push(sibling);
  }
  if (profile.fallback?.crossProvider)
    for (const p of others) push(aliasFor(registry, p, start.tier));
  if (profile.fallback?.downgrade) {
    for (const tier of tiersDown) push(aliasFor(registry, start.provider, tier));
    if (profile.fallback?.crossProvider) {
      for (const tier of tiersDown) for (const p of others) push(aliasFor(registry, p, tier));
    }
  }
  return chain.filter((a) => providers.includes(registry.models.aliases[a].provider));
}

export function availability({ profile, settings, state, now, task = null }) {
  const out = {};
  for (const provider of profile.allowedProviders) {
    const enabled = providerEnabledBySettings(settings, provider);
    const recorded = state.providers[provider];
    const stuckOpen = settings.autoRecovery === false && recorded && recorded.state !== "closed";
    const healthOk =
      settings.autoFallback === false
        ? true
        : !stuckOpen && isProviderAvailable(state, provider, now);
    const failedInTask = task ? task.failedProviders.includes(provider) : false;
    out[provider] = {
      enabled,
      status: providerStatus(state, provider, now),
      usable: enabled && healthOk && !failedInTask,
      reason: !enabled ? "disabled" : !healthOk ? "open" : failedInTask ? "failed-in-task" : "ok",
    };
  }
  return out;
}

export function resolveRole({ registry, profile, role, alias, avail, state, now, knownModels }) {
  const queue = candidateChain(registry, profile, alias);
  const skipped = [];
  const preferProviderOf = (skippedAlias) => {
    const provider = registry.models.aliases[skippedAlias].provider;
    const same = queue.filter((a) => registry.models.aliases[a].provider === provider);
    const rest = queue.filter((a) => registry.models.aliases[a].provider !== provider);
    queue.splice(0, queue.length, ...same, ...rest);
  };
  while (queue.length > 0) {
    const candidate = queue.shift();
    const entry = registry.models.aliases[candidate];
    const full = fullModelId(registry, candidate);
    if (!avail[entry.provider]?.usable) {
      skipped.push({
        alias: candidate,
        why: `provider ${entry.provider} ${avail[entry.provider]?.reason ?? "not allowed"}`,
      });
      continue;
    }
    if (!isModelAvailable(state, full, now)) {
      skipped.push({ alias: candidate, why: "model marked unavailable" });
      preferProviderOf(candidate);
      continue;
    }
    if (knownModels && !knownModels.has(full)) {
      skipped.push({ alias: candidate, why: "model not listed by OpenCode" });
      preferProviderOf(candidate);
      continue;
    }
    return {
      role,
      status: "ok",
      alias: candidate,
      provider: entry.provider,
      model: full,
      variant: entry.defaultVariant ?? null,
      primary: candidate === alias,
      skipped,
    };
  }
  return {
    role,
    status: "paused",
    alias: null,
    provider: null,
    model: null,
    variant: null,
    primary: false,
    skipped,
  };
}

export function resolveProfile({
  registry,
  settings,
  state,
  profileName,
  now,
  task = null,
  knownModels = null,
  escalate = [],
}) {
  const profile = registry.profiles[profileName];
  if (!profile) throw new Error(`unknown profile "${profileName}"`);
  const avail = availability({ registry, profile, settings, state, now, task });
  const roles = {};
  const overrides = settings.roleOverrides ?? {};
  const validOverride = (role) => {
    const alias = overrides[role];
    const entry = alias ? registry.models.aliases[alias] : null;
    return entry && profile.allowedProviders.includes(entry.provider) ? alias : null;
  };
  for (const role of activeRoles(registry)) {
    let base = profile.roles[role];
    let source = "profile";
    if (escalate.includes(role) && profile.escalation?.[role]) {
      base = profile.escalation[role];
      source = "escalation";
    } else if (validOverride(role)) {
      base = overrides[role];
      source = "override";
    }
    roles[role] = {
      ...resolveRole({ registry, profile, role, alias: base, avail, state, now, knownModels }),
      source,
    };
  }
  const usable = profile.allowedProviders.filter((p) => avail[p].usable);
  let effectiveProfile = profileName;
  if (usable.length === 0) effectiveProfile = "paused";
  else if (usable.length < profile.allowedProviders.length) {
    effectiveProfile = usable.length === 1 ? `${usable[0]}-only` : profileName;
  }
  const paused = Object.values(roles).some((r) => r.status === "paused");
  return {
    configuredProfile: profileName,
    effectiveProfile: paused && usable.length === 0 ? "paused" : effectiveProfile,
    failover: profile.failover,
    providers: avail,
    roles,
    degraded: effectiveProfile !== profileName,
    paused: usable.length === 0 || paused,
    review: reviewIndependence(registry, roles),
  };
}

export function reviewIndependence(registry, roles) {
  const { reviewRoles, executorRoles } = registry.agents.roleDefaults;
  const reviewers = reviewRoles.map((r) => roles[r]).filter((r) => r && r.status === "ok");
  const executors = executorRoles.map((r) => roles[r]).filter((r) => r && r.status === "ok");
  if (reviewers.length === 0 || executors.length === 0)
    return { state: "unavailable", uncovered: [] };
  const providers = new Set([...reviewers, ...executors].map((r) => r.provider));
  if (providers.size < 2) return { state: "degraded", uncovered: executors.map((e) => e.role) };
  const uncovered = executors
    .filter((e) => !reviewers.some((r) => r.provider !== e.provider))
    .map((e) => e.role);
  return { state: uncovered.length === 0 ? "ok" : "partial", uncovered };
}

export function pickReviewer(registry, roles, executorRole) {
  const executor = roles[executorRole];
  if (!executor || executor.status !== "ok") return null;
  return (
    registry.agents.roleDefaults.reviewRoles.find(
      (r) => roles[r]?.status === "ok" && roles[r].provider !== executor.provider,
    ) ?? null
  );
}

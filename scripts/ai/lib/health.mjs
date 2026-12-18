import { redact } from "./redact.mjs";

export function emptyState() {
  return {
    version: 1,
    providers: {},
    models: {},
    effectiveProfile: null,
    configuredProfile: null,
    lastSwitch: null,
    updatedAt: null,
  };
}

function providerEntry(state, provider) {
  state.providers[provider] ??= {
    state: "closed",
    failures: 0,
    lastClass: null,
    lastMessage: null,
    openedAt: null,
    until: null,
    lastSuccessAt: null,
  };
  return state.providers[provider];
}

export function refreshHealth(state, now) {
  for (const entry of Object.values(state.providers)) {
    if (entry.state === "open" && entry.until !== null && now >= entry.until)
      entry.state = "half_open";
  }
  for (const [key, entry] of Object.entries(state.models)) {
    if (entry.until !== null && now >= entry.until) delete state.models[key];
  }
  return state;
}

export function providerStatus(state, provider, now) {
  const entry = state.providers[provider];
  if (!entry) return "closed";
  if (entry.state === "open" && entry.until !== null && now >= entry.until) return "half_open";
  return entry.state;
}

export function isProviderAvailable(state, provider, now) {
  return providerStatus(state, provider, now) !== "open";
}

export function isModelAvailable(state, fullModel, now) {
  const entry = state.models[fullModel];
  return !entry || (entry.until !== null && now >= entry.until);
}

function cooldownMs(settings, cls, retryAfterMs) {
  if (cls === "auth") return settings.authCooldownSeconds * 1000;
  const base = settings.providerCooldownSeconds * 1000;
  return Math.max(base, retryAfterMs ?? 0);
}

export function recordFailure(
  state,
  provider,
  classification,
  settings,
  now,
  { force = false } = {},
) {
  const entry = providerEntry(state, provider);
  entry.failures += 1;
  entry.lastClass = classification.class;
  entry.lastMessage = redact(classification.message, 200);
  const threshold = settings.failuresToOpen?.[classification.class] ?? 2;
  const wasHalfOpen =
    entry.state === "half_open" || providerStatus(state, provider, now) === "half_open";
  const shouldOpen = entry.failures >= threshold || wasHalfOpen || force;
  let opened = false;
  if (shouldOpen) {
    opened = entry.state !== "open";
    entry.state = "open";
    entry.openedAt = now;
    entry.until = now + cooldownMs(settings, classification.class, classification.retryAfterMs);
  }
  state.updatedAt = now;
  return { opened, failures: entry.failures, threshold, until: entry.until };
}

export function recordSuccess(state, provider, now) {
  const entry = providerEntry(state, provider);
  const recovered = entry.state !== "closed";
  entry.state = "closed";
  entry.failures = 0;
  entry.openedAt = null;
  entry.until = null;
  entry.lastSuccessAt = now;
  state.updatedAt = now;
  return { recovered };
}

export function recordModelFailure(state, fullModel, classification, now, ttlMs = 3600 * 1000) {
  state.models[fullModel] = {
    reason: classification.class,
    message: redact(classification.message, 200),
    since: now,
    until: now + ttlMs,
  };
  state.updatedAt = now;
}

export function clearProvider(state, provider) {
  delete state.providers[provider];
}

export function newTask(id, now) {
  return { id, startedAt: now, failedProviders: [], switches: [] };
}

export function canSwitch(task, settings) {
  return task.switches.length < settings.maxRetries;
}

export function noteSwitch(task, from, to, reason, now) {
  task.switches.push({ from, to, reason, at: now });
}

export function noteProviderFailure(task, provider) {
  if (provider && !task.failedProviders.includes(provider)) task.failedProviders.push(provider);
}

import { join } from "node:path";
import { DEFAULT_ADAPTER } from "./adapter/index.mjs";
import { resolveSettings, validateSettings } from "./context.mjs";
import { readJson } from "./fsutil.mjs";
import { loadRegistry, validateRegistry } from "./registry.mjs";
import { readState, updateState, logEvent } from "./state.mjs";
import { emptyState, refreshHealth } from "./health.mjs";
import { resolveProfile, validateOverrides } from "./router.mjs";
import { buildOpenCodeConfig, isManaged, writeManaged } from "./render.mjs";

export function loadAll(ctx) {
  const registry = loadRegistry(ctx);
  const { settings, sources } = resolveSettings(ctx);
  return { registry, settings, sources };
}

export function computeResolution(
  ctx,
  { task = null, escalate = [], knownModels = null, state = null, profileName = null } = {},
) {
  const { registry, settings, sources } = loadAll(ctx);
  const current = state ?? readState(ctx);
  const now = ctx.now();
  refreshHealth(current, now);
  const name = profileName ?? settings.profile;
  const resolution = resolveProfile({
    registry,
    settings,
    state: current,
    profileName: name,
    now,
    task,
    knownModels,
    escalate,
  });
  return { registry, settings, sources, state: current, resolution };
}

export async function applyConfiguration(
  ctx,
  {
    task = null,
    escalate = [],
    knownModels = null,
    force = false,
    adapter = DEFAULT_ADAPTER,
    writeRoot = true,
  } = {},
) {
  const { registry, settings } = loadAll(ctx);
  const check = validateRegistry(ctx, registry);
  const settingsCheck = validateSettings(settings);
  const errors = [...check.errors, ...settingsCheck.errors];
  const activeProfile = registry.profiles[settings.profile];
  if (activeProfile) {
    errors.push(...validateOverrides(registry, activeProfile, settings.roleOverrides));
  }
  if (isManaged(ctx.paths.overlay) === false) {
    errors.push(
      ".opencode/opencode.jsonc exists without the generated marker: the profile limits cannot be enforced; move or merge it (the manager never overwrites a foreign file)",
    );
  }
  if (errors.length > 0 && !force) {
    return { ok: false, errors };
  }
  const outcome = await updateState(ctx, (state) => {
    const now = ctx.now();
    refreshHealth(state, now);
    const resolution = resolveProfile({
      registry,
      settings,
      state,
      profileName: settings.profile,
      now,
      task,
      knownModels,
      escalate,
    });
    const previous = state.effectiveProfile;
    state.configuredProfile = resolution.configuredProfile;
    state.effectiveProfile = resolution.effectiveProfile;
    if (previous && previous !== resolution.effectiveProfile) {
      state.lastSwitch = {
        at: now,
        from: previous,
        to: resolution.effectiveProfile,
        reason: describeReason(state, resolution),
      };
    }
    return {
      resolution,
      switched: previous && previous !== resolution.effectiveProfile ? state.lastSwitch : null,
    };
  });
  const { resolution } = outcome;
  if (outcome.switched) logEvent(ctx, "effective-profile-changed", outcome.switched);

  const overlay = writeManaged(
    ctx.paths.overlay,
    buildOpenCodeConfig({ registry, settings, resolution, adapter }),
    `Local effective assignment of this computer (configured: ${resolution.configuredProfile}, effective: ${resolution.effectiveProfile}). Ignored by Git.`,
  );

  let root = { written: false, reason: "not requested" };
  if (writeRoot) {
    const defaults = loadDefaultsResolution(ctx, registry, settings);
    root = writeManaged(
      ctx.paths.rootConfig,
      buildOpenCodeConfig({
        registry,
        settings: defaults.settings,
        resolution: defaults.resolution,
        adapter,
      }),
      `Repository default profile "${defaults.resolution.configuredProfile}" with every provider available.`,
    );
  }
  return {
    ok: true,
    resolution,
    overlay,
    root,
    warnings: [...check.warnings, ...settingsCheck.warnings],
  };
}

function loadDefaultsResolution(ctx, registry, settings) {
  const defaults = readJson(join(ctx.paths.config, "defaults.json"));
  const shared = {
    ...settings,
    disabledProviders: [],
    roleOverrides: {},
    autoFallback: true,
    openCode: defaults.openCode,
  };
  const profileName = registry.profiles[defaults.profile] ? defaults.profile : settings.profile;
  const resolution = resolveProfile({
    registry,
    settings: shared,
    state: emptyState(),
    profileName,
    now: ctx.now(),
  });
  return { settings: shared, resolution };
}

function describeReason(state, resolution) {
  const down = Object.entries(resolution.providers)
    .filter(([, v]) => !v.usable)
    .map(
      ([key, v]) =>
        `${key}: ${v.reason}${state.providers[key]?.lastClass ? ` (${state.providers[key].lastClass})` : ""}`,
    );
  return down.length > 0 ? down.join("; ") : "all providers usable";
}

import { applyConfiguration, computeResolution } from "../apply.mjs";
import { resolveSettings, setLocal } from "../context.mjs";
import { checkVersionGate } from "../doctor.mjs";
import { clearProvider } from "../health.mjs";
import { translator } from "../i18n/index.mjs";
import { english, known } from "../i18n/localized.mjs";
import { updateState } from "../state.mjs";
import { loadRegistry, validateRegistry } from "../registry.mjs";
import { readJson } from "../fsutil.mjs";
import { validateOverrides } from "../router.mjs";
import { failure, relPath } from "./format.mjs";

const WRITE_KEYS = {
  written: "common.write.written",
  unchanged: "common.write.unchanged",
  "foreign-skipped": "common.write.foreignSkipped",
};

export function describeWrite(result) {
  if (result.written) return "written";
  if (result.reason === "not requested") return "not-requested";
  return result.reason === "unchanged" ? "unchanged" : "foreign-skipped";
}

const errorLines = (t, errors) => errors.map((message) => `error: ${known(t, message)}`);

function gateFailure(t, gate) {
  return {
    code: 2,
    data: { ok: false, error: gate.message },
    lines: [`error: ${gate.render(t)}`],
  };
}

function resolutionLines(resolution, t) {
  const lines = [
    t("common.profile.configured", { name: resolution.configuredProfile }),
    t("common.profile.effective", { name: resolution.effectiveProfile }),
  ];
  if (resolution.paused) lines.push(t("common.state.paused"));
  return lines;
}

function writeLines(ctx, applied, t) {
  const lines = [
    t("common.write.overlay", {
      state: t(WRITE_KEYS[describeWrite(applied.overlay)]),
      path: relPath(ctx.root, ctx.paths.overlay),
    }),
  ];
  if (describeWrite(applied.root) !== "not-requested") {
    lines.push(
      t("common.write.root", {
        state: t(WRITE_KEYS[describeWrite(applied.root)]),
        path: relPath(ctx.root, ctx.paths.rootConfig),
      }),
    );
  }
  if (describeWrite(applied.root) === "foreign-skipped") {
    lines.push(`warning: ${t("common.write.rootForeign")}`);
  }
  if (describeWrite(applied.overlay) === "foreign-skipped") {
    lines.push(`warning: ${t("common.write.overlayForeign")}`);
  }
  return lines;
}

function appliedData(applied) {
  return {
    ok: true,
    configuredProfile: applied.resolution.configuredProfile,
    effectiveProfile: applied.resolution.effectiveProfile,
    paused: applied.resolution.paused,
    overlay: describeWrite(applied.overlay),
    root: describeWrite(applied.root),
    warnings: applied.warnings,
  };
}

async function applyWithGate(ctx, { force = false, live, deps }) {
  const gate = checkVersionGate(ctx, { force, live, deps });
  if (!gate.ok) return { gate };
  const applied = await applyConfiguration(ctx, { force });
  return { applied, warnings: gate.warnings, notes: gate.notes };
}

export async function apply(ctx, { force = false, deps } = {}) {
  const t = translator(ctx);
  const outcome = await applyWithGate(ctx, { force, live: true, deps });
  if (outcome.gate) return gateFailure(t, outcome.gate);
  const { applied } = outcome;
  if (!applied.ok) {
    return {
      code: 1,
      data: { ok: false, errors: applied.errors },
      lines: [t("status.apply.refused"), ...errorLines(t, applied.errors)],
    };
  }
  const data = appliedData(applied);
  data.warnings = [...outcome.warnings, ...applied.warnings];
  const warnings = [
    ...outcome.notes.map((note) => note(t)),
    ...applied.warnings.map((message) => known(t, message)),
  ];
  return {
    code: 0,
    data,
    lines: [
      ...resolutionLines(applied.resolution, t),
      ...writeLines(ctx, applied, t),
      ...warnings.map((message) => `warning: ${message}`),
    ],
  };
}

function applyFailure(applied, t) {
  return {
    code: 1,
    data: { ok: false, errors: applied.errors },
    lines: [t("status.apply.saveFailed"), ...errorLines(t, applied.errors)],
  };
}

export async function use(ctx, { name, deps } = {}) {
  const t = translator(ctx);
  if (!name) {
    const { resolution } = computeResolution(ctx);
    return {
      code: 0,
      data: {
        configuredProfile: resolution.configuredProfile,
        effectiveProfile: resolution.effectiveProfile,
      },
      lines: resolutionLines(resolution, t),
    };
  }
  const registry = loadRegistry(ctx);
  if (!registry.profiles[name]) {
    return failure(t, "status.use.unknownProfile", {
      name,
      list: Object.keys(registry.profiles).join(", "),
    });
  }
  const check = validateRegistry(ctx, registry);
  if (check.errors.length > 0) {
    return {
      code: 2,
      data: { ok: false, errors: check.errors },
      lines: [t("status.use.invalidRegistry"), ...errorLines(t, check.errors)],
    };
  }
  const gate = checkVersionGate(ctx, { live: false, deps });
  if (!gate.ok) return gateFailure(t, gate);
  const conflicts = validateOverrides(
    registry,
    registry.profiles[name],
    resolveSettings(ctx).settings.roleOverrides,
  );
  if (conflicts.length > 0) {
    return {
      code: 2,
      data: { ok: false, errors: conflicts },
      lines: [t("status.use.conflicts", { name }), ...errorLines(t, conflicts)],
    };
  }
  setLocal(ctx, { profile: name });
  const applied = await applyConfiguration(ctx, { writeRoot: false });
  if (!applied.ok) return applyFailure(applied, t);
  const data = appliedData(applied);
  const lines = [...resolutionLines(applied.resolution, t), ...writeLines(ctx, applied, t)];
  if (ctx.env.AI_PROFILE) {
    const params = { value: ctx.env.AI_PROFILE };
    data.warnings.push(english("status.use.envNote", params));
    lines.push(`warning: ${t("status.use.envNote", params)}`);
  }
  return { code: 0, data, lines };
}

export function resolveProviderKey(registry, name) {
  const wanted = String(name).toLowerCase();
  return Object.entries(registry.providers.providers).find(
    ([key, entry]) => key === wanted || entry.opencode === wanted,
  )?.[0];
}

export async function setProvider(ctx, { action, name, deps } = {}) {
  const t = translator(ctx);
  if (action !== "enable" && action !== "disable") {
    return failure(t, "status.provider.unknownAction", { action: action ?? "" });
  }
  const registry = loadRegistry(ctx);
  const key = resolveProviderKey(registry, name ?? "");
  if (!key) {
    return failure(t, "status.provider.unknownProvider", {
      name: name ?? "",
      known: Object.keys(registry.providers.providers).join(", "),
    });
  }
  const gate = checkVersionGate(ctx, { live: false, deps });
  if (!gate.ok) return gateFailure(t, gate);
  const localDisabled = readJson(ctx.paths.local, {}).disabledProviders ?? [];
  const without = localDisabled.filter((item) => item !== key);
  setLocal(ctx, { disabledProviders: action === "enable" ? without : [...without, key] });
  if (action === "enable") await updateState(ctx, (state) => clearProvider(state, key));
  const applied = await applyConfiguration(ctx, { writeRoot: false });
  if (!applied.ok) return applyFailure(applied, t);
  const { settings } = resolveSettings(ctx);
  const enabled = !settings.disabledProviders.includes(key);
  const data = appliedData(applied);
  data.provider = key;
  data.enabled = enabled;
  const lines = [
    t("status.provider.line", {
      key,
      state: t(enabled ? "status.provider.enabled" : "status.provider.disabled"),
    }),
    ...resolutionLines(applied.resolution, t),
    ...writeLines(ctx, applied, t),
  ];
  const envName = registry.providers.providers[key].enabledEnv;
  if (envName && ctx.env[envName]) {
    const params = { env: envName };
    data.warnings.push(english("status.provider.envNote", params));
    lines.push(`warning: ${t("status.provider.envNote", params)}`);
  }
  return { code: 0, data, lines };
}

export async function assignRole(ctx, { role, alias, clear = false, deps } = {}) {
  const t = translator(ctx);
  const registry = loadRegistry(ctx);
  const { settings } = resolveSettings(ctx);
  const profile = registry.profiles[settings.profile];
  if (!profile) return failure(t, "status.assign.unknownProfile", { name: settings.profile });
  const gate = checkVersionGate(ctx, { live: false, deps });
  if (!gate.ok) return gateFailure(t, gate);
  const current = readJson(ctx.paths.local, {}).roleOverrides ?? {};
  let next;
  if (clear) {
    if (role && !registry.agents.agents[role]) {
      return failure(t, "status.assign.unknownRole", { role });
    }
    next = role ? Object.fromEntries(Object.entries(current).filter(([id]) => id !== role)) : {};
  } else {
    if (!role || !alias) return failure(t, "status.assign.needsArgs");
    const problems = validateOverrides(registry, profile, { [role]: alias });
    if (problems.length > 0)
      return {
        code: 2,
        data: { ok: false, errors: problems },
        lines: errorLines(t, problems),
      };
    next = { ...current, [role]: alias };
  }
  setLocal(ctx, { roleOverrides: next });
  const applied = await applyConfiguration(ctx, { writeRoot: false });
  if (!applied.ok) return applyFailure(applied, t);
  const data = appliedData(applied);
  data.roleOverrides = next;
  const lines = [
    clear
      ? role
        ? t("status.assign.clearedRole", { role })
        : t("status.assign.clearedAll")
      : t("status.assign.line", { role, alias }),
    ...resolutionLines(applied.resolution, t),
    ...writeLines(ctx, applied, t),
  ];
  if (ctx.env.AI_ROLE_OVERRIDES) {
    data.warnings.push(english("status.assign.envNote"));
    lines.push(`warning: ${t("status.assign.envNote")}`);
  }
  return { code: 0, data, lines };
}

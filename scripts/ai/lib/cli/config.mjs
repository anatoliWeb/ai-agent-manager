import { applyConfiguration, computeResolution } from "../apply.mjs";
import { resolveSettings, setLocal } from "../context.mjs";
import { checkVersionGate } from "../doctor.mjs";
import { clearProvider } from "../health.mjs";
import { updateState } from "../state.mjs";
import { loadRegistry, validateRegistry } from "../registry.mjs";
import { readJson } from "../fsutil.mjs";
import { validateOverrides } from "../router.mjs";
import { relPath } from "./format.mjs";

export function describeWrite(result) {
  if (result.written) return "written";
  return result.reason === "unchanged" ? "unchanged" : "foreign-skipped";
}

function resolutionLines(resolution) {
  const lines = [
    `configured profile: ${resolution.configuredProfile}`,
    `effective profile: ${resolution.effectiveProfile}`,
  ];
  if (resolution.paused) lines.push("state: paused (no usable provider for some roles)");
  return lines;
}

function writeLines(ctx, applied) {
  const lines = [
    `overlay: ${describeWrite(applied.overlay)} (${relPath(ctx.root, ctx.paths.overlay)})`,
    `root: ${describeWrite(applied.root)} (${relPath(ctx.root, ctx.paths.rootConfig)})`,
  ];
  if (describeWrite(applied.root) === "foreign-skipped") {
    lines.push(
      "warning: root opencode.jsonc has no generated marker and was not overwritten; merge the keys of .opencode/opencode.jsonc into it by hand",
    );
  }
  if (describeWrite(applied.overlay) === "foreign-skipped") {
    lines.push("warning: .opencode/opencode.jsonc has no generated marker and was not overwritten");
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
  if (!gate.ok) return { refused: gate.message, warnings: gate.warnings };
  const applied = await applyConfiguration(ctx, { force });
  return { applied, warnings: gate.warnings };
}

export async function apply(ctx, { force = false, deps } = {}) {
  const outcome = await applyWithGate(ctx, { force, live: true, deps });
  if (outcome.refused) {
    return {
      code: 2,
      data: { ok: false, error: outcome.refused },
      lines: [`error: ${outcome.refused}`],
    };
  }
  const { applied } = outcome;
  if (!applied.ok) {
    return {
      code: 1,
      data: { ok: false, errors: applied.errors },
      lines: [
        "apply refused: the registry is invalid (use --force to write anyway)",
        ...applied.errors.map((message) => `error: ${message}`),
      ],
    };
  }
  const data = appliedData(applied);
  data.warnings = [...outcome.warnings, ...applied.warnings];
  return {
    code: 0,
    data,
    lines: [
      ...resolutionLines(applied.resolution),
      ...writeLines(ctx, applied),
      ...data.warnings.map((message) => `warning: ${message}`),
    ],
  };
}

function applyFailure(applied) {
  return {
    code: 1,
    data: { ok: false, errors: applied.errors },
    lines: [
      "the setting was saved in .opencode/local.json, but the configuration could not be applied:",
      ...applied.errors.map((message) => `error: ${message}`),
    ],
  };
}

export async function use(ctx, { name, deps } = {}) {
  if (!name) {
    const { resolution } = computeResolution(ctx);
    return {
      code: 0,
      data: {
        configuredProfile: resolution.configuredProfile,
        effectiveProfile: resolution.effectiveProfile,
      },
      lines: resolutionLines(resolution),
    };
  }
  const registry = loadRegistry(ctx);
  if (!registry.profiles[name]) {
    const message = `unknown profile "${name}"; available: ${Object.keys(registry.profiles).join(", ")}`;
    return { code: 2, data: { ok: false, error: message }, lines: [`error: ${message}`] };
  }
  const check = validateRegistry(ctx, registry);
  if (check.errors.length > 0) {
    return {
      code: 2,
      data: { ok: false, errors: check.errors },
      lines: [
        "refusing to switch: the registry is invalid",
        ...check.errors.map((message) => `error: ${message}`),
      ],
    };
  }
  const gate = checkVersionGate(ctx, { live: false, deps });
  if (!gate.ok) {
    return { code: 2, data: { ok: false, error: gate.message }, lines: [`error: ${gate.message}`] };
  }
  const conflicts = validateOverrides(
    registry,
    registry.profiles[name],
    resolveSettings(ctx).settings.roleOverrides,
  );
  if (conflicts.length > 0) {
    return {
      code: 2,
      data: { ok: false, errors: conflicts },
      lines: [
        `refusing to switch to "${name}": manual assignments conflict with it (clear them with "ai-agent assign --clear")`,
        ...conflicts.map((message) => `error: ${message}`),
      ],
    };
  }
  setLocal(ctx, { profile: name });
  const applied = await applyConfiguration(ctx, { writeRoot: false });
  if (!applied.ok) return applyFailure(applied);
  const data = appliedData(applied);
  const lines = [...resolutionLines(applied.resolution), ...writeLines(ctx, applied)];
  if (ctx.env.AI_PROFILE) {
    const note = `AI_PROFILE=${ctx.env.AI_PROFILE} overrides the local setting in this shell`;
    data.warnings.push(note);
    lines.push(`warning: ${note}`);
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
  if (action !== "enable" && action !== "disable") {
    const message = `unknown action "${action ?? ""}"; use enable or disable`;
    return { code: 2, data: { ok: false, error: message }, lines: [`error: ${message}`] };
  }
  const registry = loadRegistry(ctx);
  const key = resolveProviderKey(registry, name ?? "");
  if (!key) {
    const known = Object.keys(registry.providers.providers).join(", ");
    const message = `unknown provider "${name ?? ""}"; use one of: ${known}`;
    return { code: 2, data: { ok: false, error: message }, lines: [`error: ${message}`] };
  }
  const gate = checkVersionGate(ctx, { live: false, deps });
  if (!gate.ok) {
    return { code: 2, data: { ok: false, error: gate.message }, lines: [`error: ${gate.message}`] };
  }
  const localDisabled = readJson(ctx.paths.local, {}).disabledProviders ?? [];
  const without = localDisabled.filter((item) => item !== key);
  setLocal(ctx, { disabledProviders: action === "enable" ? without : [...without, key] });
  if (action === "enable") await updateState(ctx, (state) => clearProvider(state, key));
  const applied = await applyConfiguration(ctx, { writeRoot: false });
  if (!applied.ok) return applyFailure(applied);
  const { settings } = resolveSettings(ctx);
  const enabled = !settings.disabledProviders.includes(key);
  const data = appliedData(applied);
  data.provider = key;
  data.enabled = enabled;
  const lines = [
    `provider ${key}: ${enabled ? "enabled" : "disabled"}`,
    ...resolutionLines(applied.resolution),
    ...writeLines(ctx, applied),
  ];
  const envName = registry.providers.providers[key].enabledEnv;
  if (envName && ctx.env[envName]) {
    const note = `${envName} is set in this shell and overrides the local setting`;
    data.warnings.push(note);
    lines.push(`warning: ${note}`);
  }
  return { code: 0, data, lines };
}

export async function assignRole(ctx, { role, alias, clear = false, deps } = {}) {
  const fail = (message) => ({
    code: 2,
    data: { ok: false, error: message },
    lines: [`error: ${message}`],
  });
  const registry = loadRegistry(ctx);
  const { settings } = resolveSettings(ctx);
  const profile = registry.profiles[settings.profile];
  if (!profile) return fail(`unknown profile "${settings.profile}"`);
  const gate = checkVersionGate(ctx, { live: false, deps });
  if (!gate.ok) return fail(gate.message);
  const current = readJson(ctx.paths.local, {}).roleOverrides ?? {};
  let next;
  if (clear) {
    if (role && !registry.agents.agents[role]) return fail(`unknown role "${role}"`);
    next = role ? Object.fromEntries(Object.entries(current).filter(([id]) => id !== role)) : {};
  } else {
    if (!role || !alias) return fail("assign needs a role and a model alias, or --clear");
    const problems = validateOverrides(registry, profile, { [role]: alias });
    if (problems.length > 0)
      return {
        code: 2,
        data: { ok: false, errors: problems },
        lines: problems.map((m) => `error: ${m}`),
      };
    next = { ...current, [role]: alias };
  }
  setLocal(ctx, { roleOverrides: next });
  const applied = await applyConfiguration(ctx, { writeRoot: false });
  if (!applied.ok) return applyFailure(applied);
  const data = appliedData(applied);
  data.roleOverrides = next;
  const lines = [
    clear
      ? role
        ? `assignment of ${role} cleared`
        : "all manual assignments cleared"
      : `role ${role} -> ${alias} (manual)`,
    ...resolutionLines(applied.resolution),
    ...writeLines(ctx, applied),
  ];
  const envNote = ctx.env.AI_ROLE_OVERRIDES
    ? "AI_ROLE_OVERRIDES is set in this shell and overrides the local assignments"
    : null;
  if (envNote) {
    data.warnings.push(envNote);
    lines.push(`warning: ${envNote}`);
  }
  return { code: 0, data, lines };
}

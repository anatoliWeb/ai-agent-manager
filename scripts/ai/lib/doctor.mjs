import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { resolveSettings } from "./context.mjs";
import { readJson, writeJsonAtomic } from "./fsutil.mjs";
import { listModels, listProviders, resolveLauncher, version } from "./opencode.mjs";
import { activeRoles, loadRegistry, validateRegistry } from "./registry.mjs";
import { isManaged } from "./render.mjs";
import { fullModelId } from "./router.mjs";

const VERSION_CACHE_MS = 24 * 3600 * 1000;
const IGNORED_PATHS = [
  ".opencode/runtime/state.json",
  ".opencode/local.json",
  ".opencode/opencode.jsonc",
];

export function gitCheckIgnore(root, path) {
  try {
    execFileSync("git", ["check-ignore", "-q", "--", path], {
      cwd: root,
      stdio: "ignore",
      timeout: 15000,
    });
    return true;
  } catch (error) {
    return error.status === 1 ? false : null;
  }
}

export const defaultDeps = {
  resolveLauncher,
  version,
  listModels,
  listProviders,
  gitCheckIgnore,
};

export function providerNameMatches(name, id) {
  return name.toLowerCase().replace(/\s+/g, "-") === id;
}

export function judgeVersion(settings, found) {
  const { testedMajor, testedMinorMax } = settings.openCode ?? {};
  if (!found) return { level: "unknown", message: "version could not be read" };
  const range = `${testedMajor}.x up to ${testedMajor}.${testedMinorMax}`;
  if (testedMajor !== undefined && found.major !== testedMajor) {
    return { level: "outside", message: `${found.raw} is outside the tested range (${range})` };
  }
  if (testedMinorMax !== undefined && found.minor > testedMinorMax) {
    return { level: "newer", message: `${found.raw} is newer than the tested range (${range})` };
  }
  return { level: "ok", message: `${found.raw} (tested ${range})` };
}

function readVersionCache(ctx, launcher) {
  const cached = readJson(join(ctx.paths.runtime, "opencode-version.json"), null);
  if (!cached || cached.source !== launcher.source || cached.mode !== launcher.mode) return null;
  if (ctx.now() - cached.checkedAt > VERSION_CACHE_MS) return null;
  return cached;
}

export function detectVersion(ctx, launcher, { live = true, deps = defaultDeps } = {}) {
  let found = readVersionCache(ctx, launcher);
  if (!found && live) {
    found = deps.version(launcher, ctx.root, ctx.env);
    if (found) {
      writeJsonAtomic(join(ctx.paths.runtime, "opencode-version.json"), {
        source: launcher.source,
        mode: launcher.mode,
        ...found,
        checkedAt: ctx.now(),
      });
    }
  }
  return found;
}

export function checkVersionGate(ctx, { force = false, live = true, deps = defaultDeps } = {}) {
  const { settings } = resolveSettings(ctx);
  const warnings = [];
  const launcher = deps.resolveLauncher(settings, ctx.env);
  if (!launcher.ok) {
    return { ok: true, warnings: [`opencode version not checked: ${launcher.reason}`] };
  }
  const found = detectVersion(ctx, launcher, { live, deps });
  if (!found) {
    if (live) warnings.push("opencode version could not be read; version-specific keys unchecked");
    return { ok: true, warnings };
  }
  const verdict = judgeVersion(settings, found);
  if (verdict.level === "outside" && !force) {
    return {
      ok: false,
      warnings,
      message: `${verdict.message}; refusing to write version-specific keys (use --force to override)`,
    };
  }
  if (verdict.level !== "ok") warnings.push(`opencode ${verdict.message}`);
  return { ok: true, warnings };
}

function check(level, name, message) {
  return { level, name, message };
}

function markerCheck(name, path, hint) {
  const managed = isManaged(path);
  if (managed === null) return check("WARN", name, `missing (${hint})`);
  if (managed === false) {
    return check(
      "WARN",
      name,
      "present but without the generated marker; apply will not overwrite it",
    );
  }
  return check("OK", name, "present with the generated marker");
}

function registryChecks(ctx, settings) {
  const out = [];
  let registry;
  try {
    registry = loadRegistry(ctx);
  } catch (error) {
    return { out: [check("FAIL", "registry", error.message)], registry: null };
  }
  const result = validateRegistry(ctx, registry);
  if (result.errors.length > 0) {
    out.push(check("FAIL", "registry", `${result.errors.length} error(s): ${result.errors[0]}`));
  } else if (result.warnings.length > 0) {
    out.push(check("WARN", "registry", `valid with ${result.warnings.length} warning(s)`));
  } else {
    out.push(
      check(
        "OK",
        "registry",
        `valid (${activeRoles(registry).length} active roles, ${Object.keys(registry.profiles).length} profiles)`,
      ),
    );
  }
  if (registry.profiles[settings.profile]) {
    out.push(check("OK", "configured profile", settings.profile));
  } else {
    out.push(check("FAIL", "configured profile", `"${settings.profile}" does not exist`));
  }
  return { out, registry };
}

function openCodeChecks(ctx, settings, registry, deps) {
  const out = [];
  const launcher = deps.resolveLauncher(settings, ctx.env);
  if (!launcher.ok) {
    out.push(check("FAIL", "opencode launcher", launcher.reason));
    for (const name of ["opencode version", "connected providers", "registry models"]) {
      out.push(check("WARN", name, "skipped: opencode is not available"));
    }
    return out;
  }
  out.push(check("OK", "opencode launcher", `${launcher.mode} (${launcher.source})`));

  const found = deps.version(launcher, ctx.root);
  const verdict = judgeVersion(settings, found);
  const levels = { ok: "OK", newer: "WARN", outside: "WARN", unknown: "FAIL" };
  out.push(check(levels[verdict.level], "opencode version", verdict.message));

  const connected = deps.listProviders(launcher, ctx.root);
  if (!connected || connected.length === 0) {
    out.push(check("WARN", "connected providers", "none found (opencode providers login <id>)"));
  } else {
    const missing = Object.values(registry?.providers.providers ?? {}).filter(
      (entry) => !connected.some((c) => providerNameMatches(c.name, entry.opencode)),
    );
    const names = connected.map((c) => `${c.name} (${c.type})`).join(", ");
    out.push(
      missing.length === 0
        ? check("OK", "connected providers", names)
        : check(
            "WARN",
            "connected providers",
            `${names}; not connected: ${missing.map((m) => m.opencode).join(", ")} (${missing[0].login})`,
          ),
    );
  }

  const known = deps.listModels(launcher, ctx.root);
  if (!known) out.push(check("WARN", "registry models", "opencode models failed or timed out"));
  else if (registry) {
    const absent = Object.keys(registry.models.aliases).filter(
      (alias) => !known.has(fullModelId(registry, alias)),
    );
    out.push(
      absent.length === 0
        ? check(
            "OK",
            "registry models",
            `all ${Object.keys(registry.models.aliases).length} aliases are listed`,
          )
        : check(
            "WARN",
            "registry models",
            `not listed: ${absent.map((alias) => `${alias}=${fullModelId(registry, alias)}`).join(", ")}`,
          ),
    );
  }
  return out;
}

function fileChecks(ctx, deps) {
  const out = [];
  const plugins = existsSync(ctx.paths.plugins)
    ? readdirSync(ctx.paths.plugins).filter((name) => !name.startsWith("."))
    : [];
  out.push(
    plugins.length > 0
      ? check("OK", "plugins", `${plugins.length} file(s) in .opencode/plugins`)
      : check(
          "WARN",
          "plugins",
          "no files in .opencode/plugins; interactive errors are not recorded",
        ),
  );
  out.push(markerCheck("local overlay", ctx.paths.overlay, "run ai-agent apply"));
  out.push(markerCheck("root opencode.jsonc", ctx.paths.rootConfig, "run ai-agent apply"));
  const states = IGNORED_PATHS.map((path) => [path, deps.gitCheckIgnore(ctx.root, path)]);
  if (states.some(([, ignored]) => ignored === null)) {
    out.push(check("WARN", "git ignore", "git check-ignore failed (not a git repository?)"));
  } else {
    const open = states.filter(([, ignored]) => !ignored).map(([path]) => path);
    out.push(
      open.length === 0
        ? check("OK", "git ignore", "runtime, local settings and overlay are ignored")
        : check("FAIL", "git ignore", `not ignored: ${open.join(", ")} (run ai-agent install)`),
    );
  }
  return out;
}

export function runDoctor(ctx, { deps = defaultDeps, nodeVersion = process.versions.node } = {}) {
  const checks = [];
  const nodeMajor = Number.parseInt(nodeVersion, 10);
  checks.push(
    check(
      nodeMajor >= 20 ? "OK" : "WARN",
      "node",
      `${nodeVersion}${nodeMajor >= 20 ? "" : " (20 or newer expected)"}`,
    ),
  );
  let settings;
  try {
    settings = resolveSettings(ctx).settings;
  } catch (error) {
    checks.push(check("FAIL", "settings", error.message));
    return summarize(checks);
  }
  checks.push(
    settings.standardVersion
      ? check("OK", "standard version", settings.standardVersion)
      : check("WARN", "standard version", "standardVersion is missing in defaults.json"),
  );
  const { out, registry } = registryChecks(ctx, settings);
  checks.push(...out);
  checks.push(...openCodeChecks(ctx, settings, registry, deps));
  checks.push(...fileChecks(ctx, deps));
  return summarize(checks);
}

function summarize(checks) {
  const counts = { OK: 0, WARN: 0, FAIL: 0 };
  for (const item of checks) counts[item.level] += 1;
  return { checks, counts, code: counts.FAIL > 0 ? 1 : 0 };
}

export function formatDoctor(report) {
  const lines = report.checks.map(
    (item) => `${item.level.padEnd(4)} ${item.name}: ${item.message}`,
  );
  const { OK, WARN, FAIL } = report.counts;
  lines.push(`doctor: ${OK} ok, ${WARN} warn, ${FAIL} fail`);
  return lines;
}

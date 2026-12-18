import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { resolveSettings } from "./context.mjs";
import { readJson, writeJsonAtomic } from "./fsutil.mjs";
import { english, known, localized, withRender } from "./i18n/localized.mjs";
import { BOOTSTRAP_PATH, lockState, versionInfo } from "./install-from.mjs";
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
const ENGINE_PATH = "scripts/ai/ai-agent.mjs";

function installedMode(ctx) {
  try {
    return lockState(ctx.root)?.lock.gitMode ?? "vendored";
  } catch {
    return "vendored";
  }
}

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

export function judgeVersion(settings, found, t = english) {
  const { testedMajor, testedMinorMax } = settings.openCode ?? {};
  if (!found) return { level: "unknown", message: t("doctor.version.unreadable") };
  const range = t("doctor.version.range", {
    major: String(testedMajor),
    minor: String(testedMinorMax),
  });
  const params = { raw: found.raw, range };
  if (testedMajor !== undefined && found.major !== testedMajor) {
    return { level: "outside", message: t("doctor.version.outside", params) };
  }
  if (testedMinorMax !== undefined && found.minor > testedMinorMax) {
    return { level: "newer", message: t("doctor.version.newer", params) };
  }
  return { level: "ok", message: t("doctor.version.ok", params) };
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
  const notes = [];
  const warn = (key, params) => {
    const phrase = localized(key, params);
    warnings.push(phrase.text);
    notes.push(phrase.render);
  };
  const launcher = deps.resolveLauncher(settings, ctx.env);
  if (!launcher.ok) {
    warn("doctor.gate.notChecked", { reason: (t) => known(t, launcher.reason) });
    return { ok: true, warnings, notes };
  }
  const found = detectVersion(ctx, launcher, { live, deps });
  if (!found) {
    if (live) warn("doctor.gate.unreadable");
    return { ok: true, warnings, notes };
  }
  const verdict = judgeVersion(settings, found);
  const verdictText = (t) => judgeVersion(settings, found, t).message;
  if (verdict.level === "outside" && !force) {
    const refusal = localized("doctor.gate.refused", { message: verdictText });
    return { ok: false, warnings, notes, message: refusal.text, render: refusal.render };
  }
  if (verdict.level !== "ok") warn("doctor.gate.warning", { message: verdictText });
  return { ok: true, warnings, notes };
}

const say = (key, params) => (t) => t(key, params);

const NAME_KEYS = {
  node: "doctor.name.node",
  settings: "doctor.name.settings",
  "standard version": "doctor.name.standardVersion",
  registry: "doctor.name.registry",
  "configured profile": "doctor.name.configuredProfile",
  "opencode launcher": "doctor.name.launcher",
  "opencode version": "doctor.name.version",
  "connected providers": "doctor.name.providers",
  "registry models": "doctor.name.models",
  "install lock": "doctor.name.lock",
  "manager version": "doctor.name.managerVersion",
  "git mode": "doctor.name.gitMode",
  submodule: "doctor.name.submodule",
  "managed files": "doctor.name.managedFiles",
  plugins: "doctor.name.plugins",
  "local overlay": "doctor.name.overlay",
  "root opencode.jsonc": "doctor.name.rootConfig",
  "git ignore": "doctor.name.gitIgnore",
};

function check(level, name, message) {
  if (typeof message !== "function") return { level, name, message };
  return withRender({ level, name, message: message(english) }, message);
}

function markerCheck(name, path) {
  const managed = isManaged(path);
  const hint = say("doctor.hint.apply");
  if (managed === null) {
    return check("WARN", name, (t) => t("doctor.marker.missing", { hint: hint(t) }));
  }
  if (managed === false) return check("WARN", name, say("doctor.marker.foreign"));
  return check("OK", name, say("doctor.marker.ok"));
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
    out.push(
      check("FAIL", "registry", (t) =>
        t("doctor.registry.errors", {
          count: result.errors.length,
          first: known(t, result.errors[0]),
        }),
      ),
    );
  } else if (result.warnings.length > 0) {
    out.push(
      check("WARN", "registry", say("doctor.registry.warnings", { count: result.warnings.length })),
    );
  } else {
    out.push(
      check(
        "OK",
        "registry",
        say("doctor.registry.valid", {
          roles: activeRoles(registry).length,
          profiles: Object.keys(registry.profiles).length,
        }),
      ),
    );
  }
  if (registry.profiles[settings.profile]) {
    out.push(check("OK", "configured profile", settings.profile));
  } else {
    out.push(
      check(
        "FAIL",
        "configured profile",
        say("doctor.profile.missing", { name: settings.profile }),
      ),
    );
  }
  return { out, registry };
}

function openCodeChecks(ctx, settings, registry, deps) {
  const out = [];
  const launcher = deps.resolveLauncher(settings, ctx.env);
  if (!launcher.ok) {
    out.push(check("FAIL", "opencode launcher", (t) => known(t, launcher.reason)));
    for (const name of ["opencode version", "connected providers", "registry models"]) {
      out.push(check("WARN", name, say("doctor.launcher.skipped")));
    }
    return out;
  }
  out.push(check("OK", "opencode launcher", `${launcher.mode} (${launcher.source})`));

  const found = deps.version(launcher, ctx.root);
  const levels = { ok: "OK", newer: "WARN", outside: "WARN", unknown: "FAIL" };
  out.push(
    check(
      levels[judgeVersion(settings, found).level],
      "opencode version",
      (t) => judgeVersion(settings, found, t).message,
    ),
  );

  const connected = deps.listProviders(launcher, ctx.root);
  if (!connected || connected.length === 0) {
    out.push(check("WARN", "connected providers", say("doctor.providers.none")));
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
            say("doctor.providers.missing", {
              names,
              missing: missing.map((m) => m.opencode).join(", "),
              login: missing[0].login,
            }),
          ),
    );
  }

  const listed = deps.listModels(launcher, ctx.root);
  if (!listed) out.push(check("WARN", "registry models", say("doctor.modelsListFailed")));
  else if (registry) {
    const absent = Object.keys(registry.models.aliases).filter(
      (alias) => !listed.has(fullModelId(registry, alias)),
    );
    out.push(
      absent.length === 0
        ? check(
            "OK",
            "registry models",
            say("doctor.models.all", { count: Object.keys(registry.models.aliases).length }),
          )
        : check(
            "WARN",
            "registry models",
            say("doctor.models.absent", {
              list: absent.map((alias) => `${alias}=${fullModelId(registry, alias)}`).join(", "),
            }),
          ),
    );
  }
  return out;
}

const LIST_LIMIT = 3;

function pathList(paths) {
  const shown = paths.slice(0, LIST_LIMIT).join(", ");
  return paths.length > LIST_LIMIT ? `${shown}, ...` : shown;
}

function managerChecks(ctx) {
  let info;
  let state;
  try {
    info = versionInfo(ctx);
    state = lockState(ctx.root);
  } catch (error) {
    return [check("FAIL", "install lock", (t) => error.localize?.(t) ?? error.message)];
  }
  const out = [check("OK", "manager version", info.version)];
  if (!state) return [...out, check("OK", "install lock", say("install.doctor.noLock"))];
  const { lock, modified, missing } = state;
  const { gitMode } = info.lock;
  out.push(
    check("OK", "install lock", (t) =>
      t("install.doctor.lock", {
        version: lock.version,
        source: lock.ref ?? lock.commit?.slice(0, 7) ?? t("install.noGit"),
      }),
    ),
    check("OK", "git mode", say(`install.doctor.mode.${gitMode}`, { path: BOOTSTRAP_PATH })),
  );
  const sub = info.lock.submodule;
  if (sub) {
    const params = {
      path: sub.path,
      head: sub.head?.slice(0, 7),
      commit: lock.commit.slice(0, 7),
      bootstrap: BOOTSTRAP_PATH,
    };
    const severity = gitMode === "submodule" ? "FAIL" : "WARN";
    if (!sub.initialised) {
      out.push(check(severity, "submodule", say("install.doctor.submodule.absent", params)));
    } else if (!sub.matches) {
      out.push(check(severity, "submodule", say("install.doctor.submodule.moved", params)));
    } else if (gitMode === "submodule" && sub.dirty) {
      out.push(check("FAIL", "submodule", say("install.doctor.submodule.dirty", params)));
    } else {
      out.push(check("OK", "submodule", say("install.doctor.submodule.ok", params)));
    }
  }
  if (gitMode === "submodule" && existsSync(join(ctx.root, ENGINE_PATH))) {
    out.push(
      check(
        "WARN",
        "submodule",
        say("install.doctor.twoIntegrations", { path: ENGINE_PATH, submodule: lock.submodule }),
      ),
    );
  }
  if (modified.length > 0) {
    out.push(
      check(
        "WARN",
        "managed files",
        say("install.doctor.modified", { count: modified.length, list: pathList(modified) }),
      ),
    );
  }
  if (missing.length > 0) {
    out.push(
      check("WARN", "managed files", (t) =>
        t("install.doctor.absent", {
          count: missing.length,
          list: pathList(missing),
          hint: t(`install.doctor.missing.${gitMode}`, { path: BOOTSTRAP_PATH }),
        }),
      ),
    );
  }
  if (modified.length === 0 && missing.length === 0) {
    const managed = Object.values(lock.files).filter((entry) => entry.kind !== "seed");
    out.push(
      check("OK", "managed files", say("install.doctor.pristine", { count: managed.length })),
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
      ? check("OK", "plugins", say("doctor.plugins.count", { count: plugins.length }))
      : check("WARN", "plugins", say("doctor.plugins.none")),
  );
  out.push(markerCheck("local overlay", ctx.paths.overlay));
  out.push(markerCheck("root opencode.jsonc", ctx.paths.rootConfig));
  const pinned = installedMode(ctx) === "pinned";
  const paths = pinned ? [...IGNORED_PATHS, ENGINE_PATH] : IGNORED_PATHS;
  const states = paths.map((path) => [path, deps.gitCheckIgnore(ctx.root, path)]);
  if (states.some(([, ignored]) => ignored === null)) {
    out.push(check("WARN", "git ignore", say("doctor.ignore.failed")));
  } else {
    const open = states.filter(([, ignored]) => !ignored).map(([path]) => path);
    out.push(
      open.length === 0
        ? check("OK", "git ignore", say(pinned ? "doctor.ignore.pinned" : "doctor.ignore.plain"))
        : check("FAIL", "git ignore", say("doctor.ignore.open", { list: open.join(", ") })),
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
      nodeMajor >= 20 ? nodeVersion : say("doctor.node.old", { version: nodeVersion }),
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
      : check("WARN", "standard version", say("doctor.standardMissing")),
  );
  const { out, registry } = registryChecks(ctx, settings);
  checks.push(...out);
  checks.push(...openCodeChecks(ctx, settings, registry, deps));
  checks.push(...managerChecks(ctx));
  checks.push(...fileChecks(ctx, deps));
  return summarize(checks);
}

function summarize(checks) {
  const counts = { OK: 0, WARN: 0, FAIL: 0 };
  for (const item of checks) counts[item.level] += 1;
  return { checks, counts, code: counts.FAIL > 0 ? 1 : 0 };
}

export function formatDoctor(report, t = english) {
  const lines = report.checks.map((item) => {
    const name = NAME_KEYS[item.name] ? t(NAME_KEYS[item.name]) : item.name;
    const message = item.render ? item.render(t) : item.message;
    return `${item.level.padEnd(4)} ${name}: ${message}`;
  });
  const { OK, WARN, FAIL } = report.counts;
  lines.push(t("doctor.summary", { ok: OK, warn: WARN, fail: FAIL }));
  return lines;
}

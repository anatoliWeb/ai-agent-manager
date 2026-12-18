import { existsSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { applyConfiguration } from "./apply.mjs";
import { checkVersionGate } from "./doctor.mjs";
import { ensureDir, writeFileAtomic } from "./fsutil.mjs";
import {
  BOOTSTRAP_PATH,
  LOCK_PATH,
  failure,
  gitModeOf,
  isSafeSubmodulePath,
  plain,
  readLock,
} from "./install-from.mjs";
import { isManaged, removeManaged } from "./render.mjs";

export const GITIGNORE_START = "# >>> ai-agent-manager (managed)";
export const GITIGNORE_END = "# <<< ai-agent-manager";
export const GITIGNORE_ENTRIES = [
  ".opencode/runtime/",
  ".opencode/local.json",
  ".opencode/opencode.jsonc",
  ".opencode/node_modules/",
  ".opencode/package.json",
  ".opencode/package-lock.json",
  ".opencode/bun.lock*",
  ".opencode/.gitignore",
];
export const PINNED_ENTRIES = ["scripts/ai/", ".opencode/plugins/ai-agent-manager.js"];
const PREPARE_SCRIPT = "ai:prepare";
const OWN_SCRIPT = {
  "ai-agent": /^node (?:\S+\/)?scripts\/ai\/ai-agent\.mjs(?: --root \.)?$/,
  [PREPARE_SCRIPT]: /^node \.opencode\/ai-agent-bootstrap\.mjs$/,
};
export const isOwnScript = (name, value) =>
  typeof value === "string" && (OWN_SCRIPT[name]?.test(value) ?? false);

export function wantedScripts(lock) {
  const mode = gitModeOf(lock);
  if (mode === "submodule" && !isSafeSubmodulePath(lock.submodule)) {
    throw failure("install.err.submodulePath", { path: String(lock.submodule) });
  }
  return {
    "ai-agent":
      mode === "submodule"
        ? `node ${lock.submodule}/scripts/ai/ai-agent.mjs --root .`
        : "node scripts/ai/ai-agent.mjs",
    ...(mode === "vendored" ? {} : { [PREPARE_SCRIPT]: `node ${BOOTSTRAP_PATH}` }),
  };
}
export const LEFTOVER_KEYS = {
  ".opencode/local.json": "install.leftover.local",
  ".opencode/runtime/": "install.leftover.runtime",
  "scripts/ai/": "install.leftover.engine",
};

function currentLock(ctx) {
  try {
    return readLock(ctx.root);
  } catch {
    return null;
  }
}

export function gitignoreEntries(ctx) {
  const lock = currentLock(ctx);
  const generatedRoot = isManaged(ctx.paths.rootConfig) === true ? ["/opencode.jsonc"] : [];
  if (gitModeOf(lock) === "submodule") return [...GITIGNORE_ENTRIES, ...generatedRoot];
  if (gitModeOf(lock) !== "pinned") return GITIGNORE_ENTRIES;
  return [
    ...GITIGNORE_ENTRIES,
    ...PINNED_ENTRIES,
    ...(lock.withTests ? ["tests/ai/"] : []),
    ...generatedRoot,
  ];
}

export const RUNTIME_FILES = [
  "state.json",
  "session.json",
  "log.jsonl",
  "log.jsonl.1",
  "opencode-version.json",
  "web.json",
  "web-error.json",
  "state.lock",
  "state.lock.session",
  ...["slots.json", "leases.json", "stats.jsonl", "outcomes.jsonl", "task-current.json"].flatMap(
    (name) => [name, `${name}.lock`, `${name}.lock.session`],
  ),
  "stats.jsonl.1",
  "outcomes.jsonl.1",
];
export const RUNTIME_DIRS = ["advisor"];

const BLOCK_PATTERN =
  /^# >>> ai-agent-manager \(managed\)[^\r\n]*\r?\n[\s\S]*?^# <<< ai-agent-manager[^\r\n]*/m;
const REMOVE_PATTERN =
  /(?:\r?\n)?^# >>> ai-agent-manager \(managed\)[^\r\n]*\r?\n[\s\S]*?^# <<< ai-agent-manager[^\r\n]*(?:\r?\n)?/m;

export function planGitignore(text, exists = true, entries = GITIGNORE_ENTRIES) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const block = [GITIGNORE_START, ...entries, GITIGNORE_END].join(eol);
  if (BLOCK_PATTERN.test(text)) {
    const next = text.replace(BLOCK_PATTERN, () => block);
    return { action: next === text ? "unchanged" : "updated", text: next };
  }
  if (text.includes(GITIGNORE_START)) {
    return { action: "skipped", text, reason: "start marker without end marker; fix by hand" };
  }
  let base = text;
  if (base && !/\n$/.test(base)) base += eol;
  if (base && !/(\r?\n){2}$/.test(base)) base += eol;
  return { action: exists ? "updated" : "created", text: `${base}${block}${eol}` };
}

export function removeGitignoreBlock(text) {
  if (!BLOCK_PATTERN.test(text)) return { removed: false, text };
  return { removed: true, text: text.replace(REMOVE_PATTERN, "") };
}

const withDetail = (key, params = {}) => ({
  detail: plain(key, params),
  detailKey: key,
  detailParams: params,
});

export function ensureGitignoreBlock(ctx) {
  const path = join(ctx.root, ".gitignore");
  const exists = existsSync(path);
  const plan = planGitignore(
    exists ? readFileSync(path, "utf8").replace(/^\uFEFF/, "") : "",
    exists,
    gitignoreEntries(ctx),
  );
  if (plan.action === "created" || plan.action === "updated") writeFileAtomic(path, plan.text);
  return {
    target: ".gitignore managed block",
    action: plan.action,
    ...(plan.reason ? withDetail("install.detail.markerStart") : { detail: "" }),
  };
}

export const GITATTRIBUTES_ENTRIES = [`${BOOTSTRAP_PATH} text eol=lf`, `${LOCK_PATH} text eol=lf`];

export function ensureGitattributesBlock(ctx) {
  if (!currentLock(ctx)?.files[BOOTSTRAP_PATH]) return null;
  const path = join(ctx.root, ".gitattributes");
  const exists = existsSync(path);
  const plan = planGitignore(
    exists ? readFileSync(path, "utf8").replace(/^\uFEFF/, "") : "",
    exists,
    GITATTRIBUTES_ENTRIES,
  );
  if (plan.action === "created" || plan.action === "updated") writeFileAtomic(path, plan.text);
  return {
    target: ".gitattributes managed block",
    action: plan.action,
    ...(plan.reason ? withDetail("install.detail.markerStart") : { detail: "" }),
  };
}

export function hasGitattributesBlock(ctx) {
  const path = join(ctx.root, ".gitattributes");
  return existsSync(path) && BLOCK_PATTERN.test(readFileSync(path, "utf8"));
}

export function removeGitattributesBlock(ctx) {
  const path = join(ctx.root, ".gitattributes");
  if (!hasGitattributesBlock(ctx)) return false;
  const result = removeGitignoreBlock(readFileSync(path, "utf8"));
  if (result.text.trim() === "") rmSync(path, { force: true });
  else writeFileAtomic(path, result.text);
  return true;
}

export function ensurePackageScripts(ctx, { refresh = false } = {}) {
  const path = join(ctx.root, "package.json");
  const wantedMap = wantedScripts(currentLock(ctx));
  const wanted = Object.entries(wantedMap);
  const target = (name) => `package.json script ${name}`;
  if (!existsSync(path)) {
    return wanted.map(([name]) => ({
      target: target(name),
      action: "skipped",
      ...withDetail("install.detail.noPackage"),
    }));
  }
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  const pkg = JSON.parse(text);
  const actions = [];
  let changed = false;
  for (const [name, command] of wanted) {
    const current = pkg.scripts?.[name];
    if (current !== undefined && current !== command && isOwnScript(name, current)) {
      pkg.scripts = { ...pkg.scripts, [name]: command };
      changed = true;
      actions.push({ target: target(name), action: "updated", detail: "" });
    } else if (current !== undefined) {
      actions.push({
        target: target(name),
        action: "unchanged",
        ...withDetail("install.detail.scriptDefined"),
      });
    } else if (!refresh) {
      pkg.scripts = { ...pkg.scripts, [name]: command };
      changed = true;
      actions.push({ target: target(name), action: "created", detail: "" });
    }
  }
  for (const name of refresh ? Object.keys(OWN_SCRIPT) : []) {
    if (name in wantedMap || !isOwnScript(name, pkg.scripts?.[name])) continue;
    delete pkg.scripts[name];
    changed = true;
    actions.push({ target: target(name), action: "deleted", detail: "" });
  }
  if (changed) {
    const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? "  ";
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    writeFileAtomic(path, `${JSON.stringify(pkg, null, indent).replace(/\n/g, eol)}${eol}`);
  }
  return actions;
}

function describeWrite(target, result, existed) {
  if (result.written) return { target, action: existed ? "updated" : "created", detail: "" };
  if (result.reason === "unchanged") return { target, action: "unchanged", detail: "" };
  return {
    target,
    action: "skipped",
    ...withDetail("install.detail.notOverwritten"),
  };
}

export async function install(ctx, { force = false, deps } = {}) {
  const actions = [];
  const warnings = [];
  const runtimeExisted = existsSync(ctx.paths.runtime);
  ensureDir(ctx.paths.runtime);
  actions.push({
    target: ".opencode/runtime/",
    action: runtimeExisted ? "unchanged" : "created",
    detail: "",
  });
  const gitignore = ensureGitignoreBlock(ctx);
  const attributes = ensureGitattributesBlock(ctx);
  actions.push(gitignore, ...(attributes ? [attributes] : []), ...ensurePackageScripts(ctx));

  const gate = checkVersionGate(ctx, { force, live: true, deps });
  warnings.push(...gate.warnings);
  if (!gate.ok) {
    actions.push({ target: "generated configuration", action: "skipped", detail: gate.message });
    return { ok: false, blocked: true, actions, warnings, message: gate.message };
  }

  const overlayExisted = existsSync(ctx.paths.overlay);
  const rootExisted = existsSync(ctx.paths.rootConfig);
  const applied = await applyConfiguration(ctx, { force });
  if (!applied.ok) {
    return { ok: false, blocked: false, actions, warnings, errors: applied.errors };
  }
  actions.push(
    describeWrite(".opencode/opencode.jsonc", applied.overlay, overlayExisted),
    describeWrite("opencode.jsonc", applied.root, rootExisted),
  );
  warnings.push(...applied.warnings);
  if (ensureGitignoreBlock(ctx).action === "updated" && gitignore.action !== "created") {
    gitignore.action = "updated";
  }
  return { ok: true, actions, warnings, resolution: applied.resolution };
}

export function planUninstall(ctx) {
  const gitignore = join(ctx.root, ".gitignore");
  const hasBlock = existsSync(gitignore) && BLOCK_PATTERN.test(readFileSync(gitignore, "utf8"));
  const root = isManaged(ctx.paths.rootConfig);
  const overlay = isManaged(ctx.paths.overlay);
  return {
    overlay: overlay === true,
    root: root === true,
    foreign: [
      ...(overlay === false ? [".opencode/opencode.jsonc"] : []),
      ...(root === false ? ["opencode.jsonc"] : []),
    ],
    gitignoreBlock: hasBlock,
    runtime: existsSync(ctx.paths.runtime),
  };
}

export function uninstall(ctx, { yes = false } = {}) {
  const plan = planUninstall(ctx);
  const removed = [];
  const kept = plan.foreign.map((name) => plain("install.uninstall.noMarker", { name }));
  const leftovers = [];
  if (yes) {
    if (plan.overlay && removeManaged(ctx.paths.overlay)) removed.push(".opencode/opencode.jsonc");
    if (plan.root && removeManaged(ctx.paths.rootConfig)) removed.push("opencode.jsonc");
    if (existsSync(ctx.paths.local)) leftovers.push(".opencode/local.json");
    if (plan.runtime) {
      for (const name of RUNTIME_FILES) rmSync(join(ctx.paths.runtime, name), { force: true });
      for (const name of RUNTIME_DIRS) {
        rmSync(join(ctx.paths.runtime, name), { recursive: true, force: true });
      }
      try {
        rmdirSync(ctx.paths.runtime);
        removed.push(".opencode/runtime/");
      } catch {
        leftovers.push(".opencode/runtime/");
      }
    }
    if (gitModeOf(currentLock(ctx)) === "pinned" && existsSync(join(ctx.root, "scripts", "ai"))) {
      leftovers.push("scripts/ai/");
    }
    if (plan.gitignoreBlock && leftovers.length === 0) {
      const path = join(ctx.root, ".gitignore");
      const result = removeGitignoreBlock(readFileSync(path, "utf8"));
      if (result.removed) {
        writeFileAtomic(path, result.text);
        removed.push(".gitignore managed block");
      }
    } else if (plan.gitignoreBlock) {
      kept.push(
        plain("install.uninstall.blockKept", {
          list: leftovers.map((name) => plain(LEFTOVER_KEYS[name])).join(", "),
        }),
      );
    }
  }
  return { ok: yes, plan, removed, kept, leftovers };
}

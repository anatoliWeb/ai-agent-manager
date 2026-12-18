import { existsSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { applyConfiguration } from "./apply.mjs";
import { checkVersionGate } from "./doctor.mjs";
import { ensureDir, writeFileAtomic } from "./fsutil.mjs";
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

const RUNTIME_FILES = [
  "state.json",
  "session.json",
  "log.jsonl",
  "log.jsonl.1",
  "opencode-version.json",
  "state.lock",
  "state.lock.session",
  ...["slots.json", "leases.json", "stats.jsonl"].flatMap((name) => [
    name,
    `${name}.lock`,
    `${name}.lock.session`,
  ]),
];

const BLOCK_PATTERN =
  /^# >>> ai-agent-manager \(managed\)[^\r\n]*\r?\n[\s\S]*?^# <<< ai-agent-manager[^\r\n]*/m;
const REMOVE_PATTERN =
  /(?:\r?\n)?^# >>> ai-agent-manager \(managed\)[^\r\n]*\r?\n[\s\S]*?^# <<< ai-agent-manager[^\r\n]*(?:\r?\n)?/m;

export function planGitignore(text, exists = true) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const block = [GITIGNORE_START, ...GITIGNORE_ENTRIES, GITIGNORE_END].join(eol);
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

function ensureGitignore(ctx) {
  const path = join(ctx.root, ".gitignore");
  const exists = existsSync(path);
  const plan = planGitignore(
    exists ? readFileSync(path, "utf8").replace(/^\uFEFF/, "") : "",
    exists,
  );
  if (plan.action === "created" || plan.action === "updated") writeFileAtomic(path, plan.text);
  return { target: ".gitignore managed block", action: plan.action, detail: plan.reason ?? "" };
}

function ensurePackageScript(ctx) {
  const path = join(ctx.root, "package.json");
  const target = "package.json script ai-agent";
  if (!existsSync(path)) return { target, action: "skipped", detail: "no package.json" };
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  const pkg = JSON.parse(text);
  if (pkg.scripts?.["ai-agent"] !== undefined) {
    return { target, action: "unchanged", detail: "script already defined" };
  }
  pkg.scripts = { ...pkg.scripts, "ai-agent": "node scripts/ai/ai-agent.mjs" };
  const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? "  ";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  writeFileAtomic(path, `${JSON.stringify(pkg, null, indent).replace(/\n/g, eol)}${eol}`);
  return { target, action: "created", detail: "" };
}

function describeWrite(target, result, existed) {
  if (result.written) return { target, action: existed ? "updated" : "created", detail: "" };
  if (result.reason === "unchanged") return { target, action: "unchanged", detail: "" };
  return {
    target,
    action: "skipped",
    detail: `${result.reason}; not overwritten. Merge enabled_providers, small_model and agent.* from .opencode/opencode.jsonc into it by hand (do not copy the generated-file header comment), or move the file and run ai-agent apply`,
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
  actions.push(ensureGitignore(ctx));
  actions.push(ensurePackageScript(ctx));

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
  const kept = plan.foreign.map((name) => `${name} (no generated marker)`);
  if (yes) {
    if (plan.overlay && removeManaged(ctx.paths.overlay)) removed.push(".opencode/opencode.jsonc");
    if (plan.root && removeManaged(ctx.paths.rootConfig)) removed.push("opencode.jsonc");
    let leftovers = existsSync(ctx.paths.local) ? [".opencode/local.json"] : [];
    if (plan.runtime) {
      for (const name of RUNTIME_FILES) rmSync(join(ctx.paths.runtime, name), { force: true });
      try {
        rmdirSync(ctx.paths.runtime);
        removed.push(".opencode/runtime/");
      } catch {
        leftovers = [...leftovers, ".opencode/runtime/ (files the manager did not create)"];
      }
    }
    if (plan.gitignoreBlock && leftovers.length === 0) {
      const path = join(ctx.root, ".gitignore");
      const result = removeGitignoreBlock(readFileSync(path, "utf8"));
      if (result.removed) {
        writeFileAtomic(path, result.text);
        removed.push(".gitignore managed block");
      }
    } else if (plan.gitignoreBlock) {
      kept.push(`.gitignore managed block (still protects: ${leftovers.join(", ")})`);
    }
  }
  return { ok: yes, plan, removed, kept };
}

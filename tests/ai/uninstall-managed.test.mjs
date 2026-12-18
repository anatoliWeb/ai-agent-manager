import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  BOOTSTRAP,
  LOCK,
  SUBMODULE,
  cleanup,
  git,
  gitAvailable,
  gitRun,
  hostWorld,
  installedSubmoduleWorld,
  installedWorld,
  snapshot,
  tempDir,
} from "./pinned-helpers.mjs";

after(cleanup);

const skip = !gitAvailable && "git is not available";
const RUNTIME = ".opencode/runtime";
const MANAGER_FILES = ["scripts/ai/ai-agent.mjs", ".opencode/plugins/ai-agent-manager.js"];
const EXPECTED_STATUS = [
  " D .opencode/ai-agent-bootstrap.mjs",
  " D .opencode/ai-agent-manager.lock.json",
  " M .gitattributes",
  " M .gitignore",
  " M package.json",
];

function makeLink(target, path) {
  try {
    symlinkSync(target, path, "junction");
    return true;
  } catch {
    return false;
  }
}

const statusLines = (root) =>
  gitRun(root, "status", "--porcelain").stdout.split("\n").filter(Boolean).sort();

function appendChange(w, path) {
  writeFileSync(join(w.host, path), `${readFileSync(join(w.host, path), "utf8")}// local change\n`);
}

function seedRuntime(w) {
  w.write(`${RUNTIME}/outcomes.jsonl`, "{}\n");
  w.write(`${RUNTIME}/task-current.json`, "{}\n");
  w.write(`${RUNTIME}/advisor/proposals/p1.json`, "{}\n");
  w.write(`${RUNTIME}/web.json`, "{}\n");
}

const OWN = [
  ".opencode/agents/own.md",
  ".opencode/config/defaults.json",
  ".opencode/agents/planner.md",
  ".opencode/profiles/hybrid.json",
  "AGENTS.md",
];

function ownFiles(w) {
  w.write(".opencode/agents/own.md", "own agent\n");
  const defaults = JSON.parse(w.read(".opencode/config/defaults.json"));
  defaults.profile = "quality";
  w.write(".opencode/config/defaults.json", `${JSON.stringify(defaults, null, 2)}\n`);
  w.commit("project files");
  return Object.fromEntries(OWN.map((path) => [path, w.read(path)]));
}

describe("uninstall --managed", { skip }, () => {
  test("prints the plan and changes nothing without --yes", async () => {
    const w = await installedWorld();
    seedRuntime(w);
    appendChange(w, "scripts/ai/lib/render.mjs");
    const before = snapshot(w.host);
    const runtime = readdirSync(join(w.host, RUNTIME)).sort();
    const result = await w.cli(["uninstall", "--managed"]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /^uninstall --managed: plan$/m);
    assert.match(result.text, /^remove: \d+ managed file\(s\) whose content equals the lock$/m);
    assert.match(result.text, /^keep \(changed locally\): scripts\/ai\/lib\/render\.mjs$/m);
    assert.match(result.text, /^remove: \.opencode\/ai-agent-bootstrap\.mjs \(bootstrap\)$/m);
    assert.match(result.text, /^remove: \.opencode\/ai-agent-manager\.lock\.json \(lock file\)$/m);
    assert.match(result.text, /^remove: \.opencode\/opencode\.jsonc \(generated configuration\)$/m);
    assert.match(result.text, /^remove: opencode\.jsonc \(generated configuration\)$/m);
    assert.match(result.text, /^remove: package\.json script ai-agent$/m);
    assert.match(result.text, /^remove: package\.json script ai:prepare$/m);
    assert.match(result.text, /^remove: \.gitignore managed block$/m);
    assert.match(result.text, /^remove: \.opencode\/runtime\/ \(state, statistics/m);
    assert.match(result.text, /^never touched: own agents, config, profiles/m);
    assert.match(result.text, /^run again with --yes to apply the plan$/m);
    assert.deepEqual(snapshot(w.host), before);
    assert.deepEqual(readdirSync(join(w.host, RUNTIME)).sort(), runtime);

    const json = JSON.parse((await w.cli(["uninstall", "--managed", "--json"])).text);
    assert.equal(json.dryRun, true);
    assert.deepEqual(json.plan.changed, ["scripts/ai/lib/render.mjs"]);
    assert.ok(json.plan.files.includes("scripts/ai/ai-agent.mjs"));
  });

  test("--yes removes only unchanged managed files and keeps project files", async () => {
    const w = await installedWorld();
    const exportFile = join(tempDir("ai-agent-export-"), "stats.json");
    const before = ownFiles(w);
    w.write(".opencode/local.json", '{"overrides":{"maxAgents":3}}\n');
    seedRuntime(w);
    appendChange(w, "scripts/ai/lib/render.mjs");
    const lock = w.lock();

    const result = await w.cli(["uninstall", "--managed", "--yes", "--export-stats", exportFile]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /^exported: statistics written to /m);
    assert.match(result.text, /^kept \(changed locally\): scripts\/ai\/lib\/render\.mjs$/m);
    assert.match(result.text, /^removed: \.opencode\/runtime\/$/m);
    assert.match(result.text, /^note: \.opencode\/local\.json is no longer ignored/m);
    assert.match(result.text, /^nothing was committed or unstaged/m);

    const exported = JSON.parse(readFileSync(exportFile, "utf8"));
    assert.ok(Array.isArray(exported.rows) && exported.meta);

    for (const path of [
      ...MANAGER_FILES,
      LOCK,
      BOOTSTRAP,
      "opencode.jsonc",
      ".opencode/opencode.jsonc",
      RUNTIME,
    ]) {
      assert.equal(existsSync(join(w.host, path)), false, path);
    }
    assert.equal(existsSync(join(w.host, ".opencode/plugins")), false, "empty folders go");
    const remaining = Object.keys(lock.files).filter(
      (path) => lock.files[path].kind === "managed" && existsSync(join(w.host, path)),
    );
    assert.deepEqual(remaining, ["scripts/ai/lib/render.mjs"]);
    for (const [path, text] of Object.entries(before)) assert.equal(w.read(path), text, path);
    assert.equal(w.read(".opencode/local.json"), '{"overrides":{"maxAgents":3}}\n');
    const pkg = JSON.parse(w.read("package.json"));
    assert.equal(pkg.name, "host");
    assert.equal(pkg.scripts["ai-agent"], undefined);
    assert.equal(pkg.scripts["ai:prepare"], undefined);
    assert.equal(w.read(".gitignore").includes("ai-agent-manager"), false);

    const again = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(again.code, 2, again.text);
    assert.match(again.text, /^error: nothing to remove: no lock file and no managed \.gitignore/);
  });

  test("a clean removal leaves only the expected changes in Git", async () => {
    const w = await installedWorld();
    const result = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(statusLines(w.host), EXPECTED_STATUS);
    assert.equal(existsSync(join(w.host, "scripts")), false);
    const again = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(again.code, 2);
    assert.deepEqual(statusLines(w.host), EXPECTED_STATUS, "the second run changes nothing");
  });

  test("--keep-runtime keeps the runtime folder", async () => {
    const w = await installedWorld();
    seedRuntime(w);
    const result = await w.cli(["uninstall", "--managed", "--keep-runtime", "--yes"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /^kept: \.opencode\/runtime\/ \(--keep-runtime\)$/m);
    assert.ok(existsSync(join(w.host, RUNTIME, "outcomes.jsonl")));
    assert.ok(existsSync(join(w.host, RUNTIME, "advisor/proposals/p1.json")));
    assert.equal(existsSync(join(w.host, LOCK)), false);
  });

  test("unknown runtime files keep the folder and are reported", async () => {
    const w = await installedWorld();
    seedRuntime(w);
    w.write(`${RUNTIME}/mine.txt`, "not ours\n");
    const result = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /files the manager did not create: mine\.txt/);
    assert.deepEqual(readdirSync(join(w.host, RUNTIME)), ["mine.txt"]);
  });

  test("a bad export target is refused before anything is removed", async () => {
    const w = await installedWorld();
    const taken = join(tempDir("ai-agent-export-"), "stats.json");
    writeFileSync(taken, "keep\n");
    const before = snapshot(w.host);
    const exists = await w.cli(["uninstall", "--managed", "--yes", "--export-stats", taken]);
    assert.equal(exists.code, 2, exists.text);
    assert.match(exists.text, /the export file already exists/);
    assert.equal(readFileSync(taken, "utf8"), "keep\n");
    const inside = await w.cli([
      "uninstall",
      "--managed",
      "--yes",
      "--export-stats",
      join(w.host, RUNTIME, "export.json"),
    ]);
    assert.equal(inside.code, 2, inside.text);
    assert.match(inside.text, /the export file must be outside \.opencode\/runtime/);
    const plan = await w.cli(["uninstall", "--managed", "--export-stats", taken]);
    assert.equal(plan.code, 2);
    assert.match(plan.text, /already exists/);
    assert.deepEqual(snapshot(w.host), before);
    assert.ok(existsSync(join(w.host, LOCK)));
  });

  test("a foreign opencode.jsonc is never touched", async () => {
    const w = hostWorld();
    w.write("opencode.jsonc", '{ "theme": "mine" }\n');
    assert.equal((await w.install()).code, 0);
    const result = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /^kept: opencode\.jsonc \(no generated marker\)$/m);
    assert.equal(w.read("opencode.jsonc"), '{ "theme": "mine" }\n');
    assert.equal(existsSync(join(w.host, ".opencode/opencode.jsonc")), false);
  });

  test("a package script with another value is kept", async () => {
    const w = await installedWorld();
    const pkg = JSON.parse(w.read("package.json"));
    pkg.scripts["ai:prepare"] = "echo mine";
    w.write("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
    const result = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(result.code, 0, result.text);
    const after = JSON.parse(w.read("package.json"));
    assert.equal(after.scripts["ai:prepare"], "echo mine");
    assert.equal(after.scripts["ai-agent"], undefined);
  });

  test("a host without a lock and a block is refused and reported as already clean", async () => {
    const w = hostWorld();
    const result = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /the manager is not installed here/);
    const json = JSON.parse((await w.cli(["uninstall", "--managed", "--yes", "--json"])).text);
    assert.equal(json.alreadyClean, true);
    assert.equal(json.ok, false);
  });

  test("the .gitattributes block is removed and the other lines stay", async () => {
    const w = await installedWorld();
    assert.match(w.read(".gitattributes"), /ai-agent-bootstrap\.mjs text eol=lf/);
    assert.match(w.read(".gitattributes"), /ai-agent-manager\.lock\.json text eol=lf/);
    const result = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /^removed: \.gitattributes managed block$/m);
    assert.equal(w.read(".gitattributes"), "* text=auto eol=lf\n");
  });

  test("a .gitattributes file made only of the block is deleted", async () => {
    const w = hostWorld();
    rmSync(join(w.host, ".gitattributes"));
    assert.equal((await w.install()).code, 0);
    assert.match(w.read(".gitattributes"), /^# >>> ai-agent-manager \(managed\)\n/);
    const result = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(result.code, 0, result.text);
    assert.equal(existsSync(join(w.host, ".gitattributes")), false);
  });

  test("an export path inside the runtime folder is refused even when its name starts with dots", async () => {
    const w = await installedWorld();
    const inside = join(w.host, RUNTIME, "..x", "stats.json");
    const result = await w.cli(["uninstall", "--managed", "--yes", "--export-stats", inside]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /the export file must be outside/);
    assert.ok(existsSync(join(w.host, LOCK)));
  });

  test("an export through a link into the runtime folder is refused", async (t) => {
    const w = await installedWorld();
    const link = join(tempDir("ai-agent-link-"), "into-runtime");
    if (!makeLink(join(w.host, RUNTIME), link)) return t.skip("links are not permitted here");
    const result = await w.cli([
      "uninstall",
      "--managed",
      "--yes",
      "--export-stats",
      join(link, "stats.json"),
    ]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /the export file must be outside/);
    assert.equal(existsSync(join(w.host, RUNTIME, "stats.json")), false);
    assert.ok(existsSync(join(w.host, LOCK)));
  });

  test("a link in the path of a managed file stops the removal", async (t) => {
    const w = await installedWorld();
    const outside = join(tempDir("ai-agent-outside-"), "scripts");
    renameSync(join(w.host, "scripts"), outside);
    if (!makeLink(outside, join(w.host, "scripts"))) {
      renameSync(outside, join(w.host, "scripts"));
      return t.skip("links are not permitted here");
    }
    const kept = readdirSync(outside);
    const result = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /a link in its folder path leads outside the project/);
    assert.deepEqual(readdirSync(outside), kept);
    assert.ok(existsSync(join(w.host, LOCK)));
  });

  test("the flags need --managed and the old uninstall keeps its meaning", async () => {
    const w = await installedWorld();
    const bad = await w.cli(["uninstall", "--keep-runtime"]);
    assert.equal(bad.code, 2);
    assert.match(bad.text, /need --managed/);
    const old = await w.cli(["uninstall", "--yes"]);
    assert.equal(old.code, 0, old.text);
    assert.ok(existsSync(join(w.host, "scripts/ai/ai-agent.mjs")), "the old command keeps scripts");
    assert.ok(existsSync(join(w.host, LOCK)));
  });

  test("the plan and the result follow AI_LANG", async () => {
    const w = await installedWorld();
    const plan = await w.cli(["uninstall", "--managed"], { extraEnv: { AI_LANG: "uk" } });
    assert.equal(plan.code, 2);
    assert.match(plan.text, /^uninstall --managed: план$/m);
    assert.match(plan.text, /^видалити: .*\.opencode\/ai-agent-bootstrap\.mjs \(bootstrap\)$/m);
    assert.match(plan.text, /запустіть ще раз із --yes/);
    const done = await w.cli(["uninstall", "--managed", "--yes"], { extraEnv: { AI_LANG: "uk" } });
    assert.match(done.text, /^видалено: керованих файлів: \d+$/m);
    const json = await w.cli(["uninstall", "--managed", "--yes", "--json"], {
      extraEnv: { AI_LANG: "uk" },
    });
    assert.match(JSON.parse(json.text).error, /^nothing to remove/);
  });

  test("a submodule host keeps the submodule, .gitmodules and the pointer", async () => {
    const w = await installedSubmoduleWorld();
    const modules = w.read(".gitmodules");
    const pointer = git(w.host, "ls-files", "-s", SUBMODULE);
    const files = snapshot(w.sub);
    const result = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(result.code, 0, result.text);
    assert.match(
      result.text,
      /^the submodule tools\/ai-agent-manager stays; to remove it run `git submodule deinit -f/m,
    );
    assert.equal(w.read(".gitmodules"), modules);
    assert.equal(git(w.host, "ls-files", "-s", SUBMODULE), pointer);
    assert.deepEqual(snapshot(w.sub), files);
    assert.deepEqual(statusLines(w.host), EXPECTED_STATUS);
  });
});

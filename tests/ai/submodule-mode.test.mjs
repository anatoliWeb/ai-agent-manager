import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { launcherText } from "../../scripts/ai/lib/install-from.mjs";
import {
  BOOTSTRAP,
  LOCK,
  SUBMODULE,
  addSubmodule,
  cleanup,
  git,
  gitAvailable,
  gitRun,
  hostWithEngineCopies,
  hostWorld,
  installedSubmoduleModeWorld,
  snapshot,
  submoduleRemote,
  submoduleWorld,
  tempDir,
} from "./pinned-helpers.mjs";

after(cleanup);

const skip = !gitAvailable && "git is not available";
const LAUNCHER = ".opencode/plugins/ai-agent-manager.js";
const ENGINE = "scripts/ai/ai-agent.mjs";

const statusLines = (root) =>
  gitRun(root, "status", "--porcelain").stdout.split("\n").filter(Boolean).sort();

const diff = (actual, expected) =>
  [...new Set([...Object.keys(actual), ...Object.keys(expected)])]
    .filter((path) => actual[path] !== expected[path])
    .sort();

const blockEntries = (text) =>
  /# >>> ai-agent-manager[\s\S]*# <<< ai-agent-manager/.exec(text)[0].split("\n").slice(1, -1);

function cloneHost(w, ...options) {
  const copy = join(tempDir("ai-agent-clone-"), "host");
  git(w.base, "clone", "-q", ...options, w.host, copy);
  return copy;
}

describe("fresh install in the submodule mode", { skip }, () => {
  test("records the lock, writes the launcher and copies no engine file", async () => {
    const w = await installedSubmoduleModeWorld();
    const lock = w.lock();
    assert.equal(lock.gitMode, "submodule");
    assert.equal(lock.submodule, SUBMODULE);
    assert.equal(lock.version, "0.2.0");
    assert.equal(lock.ref, "v0.2.0");
    assert.equal(lock.withTests, false);
    assert.equal(lock.remote, "https://example.invalid/ai-agent-manager.git");
    assert.match(lock.commit, /^[0-9a-f]{40}$/);
    const kinds = Object.entries(lock.files).map(([path, entry]) => [path, entry.kind]);
    assert.deepEqual(
      kinds.filter(([, kind]) => kind !== "seed"),
      [
        [BOOTSTRAP, "managed"],
        [LAUNCHER, "launcher"],
      ],
    );
    assert.equal(
      Object.keys(lock.files).some((path) => /^(scripts|tests)\//.test(path)),
      false,
    );
    assert.equal(w.read(LOCK).includes(w.base.replace(/\\/g, "/")), false, "no absolute path");
    assert.equal(w.read(LOCK).includes("\\\\"), false);

    assert.equal(existsSync(join(w.host, "scripts")), false);
    assert.equal(existsSync(join(w.host, "tests")), false);
    assert.equal(w.read(LAUNCHER), launcherText(SUBMODULE));
    assert.match(
      w.read(LAUNCHER),
      /^export \{ default \} from "\.\.\/\.\.\/tools\/ai-agent-manager\/\.opencode\/plugins\/ai-agent-manager\.js";$/m,
    );
    assert.equal(/[A-Za-z]:|\\/.test(w.read(LAUNCHER).split("\n")[2]), false);
    assert.deepEqual(readdirSync(join(w.host, ".opencode/plugins")), ["ai-agent-manager.js"]);
  });

  test("the ignore block, package scripts and tracked files follow the mode", async () => {
    const w = await installedSubmoduleModeWorld();
    const entries = blockEntries(w.read(".gitignore"));
    assert.deepEqual(entries, [
      ".opencode/runtime/",
      ".opencode/local.json",
      ".opencode/opencode.jsonc",
      ".opencode/node_modules/",
      ".opencode/package.json",
      ".opencode/package-lock.json",
      ".opencode/bun.lock*",
      ".opencode/.gitignore",
      "/opencode.jsonc",
    ]);
    const scripts = JSON.parse(w.read("package.json")).scripts;
    assert.equal(scripts["ai-agent"], `node ${SUBMODULE}/scripts/ai/ai-agent.mjs --root .`);
    assert.equal(scripts["ai:prepare"], "node .opencode/ai-agent-bootstrap.mjs");
    const tracked = w.tracked();
    for (const path of [".gitmodules", SUBMODULE, LOCK, BOOTSTRAP, LAUNCHER]) {
      assert.ok(tracked.includes(path), path);
    }
    assert.match(git(w.host, "ls-files", "-s", SUBMODULE), /^160000 /);
    assert.deepEqual(statusLines(w.host), []);
  });

  test("a second run changes nothing", async () => {
    const w = await installedSubmoduleModeWorld();
    const before = snapshot(w.host);
    const lock = w.read(LOCK);
    const result = await w.installSub("--version", "0.2.0");
    assert.equal(result.code, 0, result.text);
    assert.match(
      result.text,
      /created 0, updated 0, unchanged \d+, conflicts 0, kept 0, deleted 0/,
    );
    assert.equal(result.text.includes("backup:"), false);
    assert.equal(w.read(LOCK), lock);
    assert.deepEqual(diff(snapshot(w.host), before), []);
  });

  test("a registered submodule with a copy mode is refused as two integrations", async () => {
    const w = submoduleWorld();
    for (const mode of ["pinned", "vendored"]) {
      const result = await w.installSub("--git-mode", mode);
      assert.equal(result.code, 2, result.text);
      assert.match(result.text, /cannot be combined with the \w+ mode/);
      assert.match(result.text, /two integrations/);
    }
    assert.equal(existsSync(join(w.host, LOCK)), false);
    assert.equal(existsSync(join(w.host, "scripts")), false);
  });

  test("an unmanaged engine copy next to a new submodule install is refused", async () => {
    const w = submoduleWorld();
    w.write(ENGINE, "// somebody's copy\n");
    const result = await w.installSub("--version", "0.2.0");
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /two integrations/);
    assert.equal(existsSync(join(w.host, LOCK)), false);
  });

  test("tests, a dirty worktree, a wrong tag and an unregistered source are refused", async () => {
    const w = submoduleWorld();
    const withTests = await w.installSub("--version", "0.2.0", "--with-tests");
    assert.equal(withTests.code, 2, withTests.text);
    assert.match(withTests.text, /--with-tests is not used in the submodule mode/);

    appendFileSync(join(w.sub, "scripts/ai/lib/render.mjs"), "// local edit\n");
    const dirty = await w.installSub("--version", "0.2.0");
    assert.equal(dirty.code, 2, dirty.text);
    assert.match(dirty.text, /has uncommitted changes/);
    git(w.sub, "checkout", "-q", "--", ".");

    git(w.sub, "commit", "--allow-empty", "-q", "-m", "local commit");
    const untagged = await w.installSub();
    assert.equal(untagged.code, 2, untagged.text);
    assert.match(untagged.text, /is not at the release tag v0\.2\.0/);
    git(w.sub, "checkout", "-q", "--detach", "v0.2.0");

    git(w.sub, "checkout", "-q", "--detach", "v0.2.1");
    const mismatch = await w.installSub("--version", "0.2.0");
    assert.equal(mismatch.code, 2, mismatch.text);
    assert.match(mismatch.text, /version mismatch: requested 0\.2\.0, the source is 0\.2\.1/);

    const plain = join(w.base, "plain");
    git(w.base, "clone", "-q", "--branch", "v0.2.0", submoduleRemote(), plain);
    const unregistered = await w.cli(["install", "--from", plain, "--git-mode", "submodule"]);
    assert.equal(unregistered.code, 2, unregistered.text);
    assert.match(unregistered.text, /not a registered Git submodule/);
    assert.equal(existsSync(join(w.host, LOCK)), false);
  });
});

describe("clean checkout in the submodule mode", { skip }, () => {
  async function assertRestoredHost(w, copy) {
    const before = await w.cli(["doctor"], { root: copy });
    assert.match(
      before.text,
      /^FAIL\s+submodule: .*git submodule update --init/m,
      "the submodule is empty before the bootstrap",
    );
    const boot = w.bootstrap([], { root: copy });
    assert.equal(boot.code, 0, boot.text);
    assert.match(boot.text, /verified: commit, tag, manifest and \d+ managed files/);
    assert.equal(statusLines(copy).join("\n"), "");
    assert.equal(existsSync(join(copy, "scripts")), false, "no engine copy");
    assert.equal(readFileSync(join(copy, LOCK), "utf8"), w.read(LOCK));
    const doctor = await w.cli(["doctor"], { root: copy });
    assert.match(doctor.text, /^OK\s+submodule: .*initialised, HEAD equals/m);
    assert.match(doctor.text, /^OK\s+managed files: all 2 managed files match the lock/m);
    assert.match(doctor.text, /^OK\s+local overlay: /m);
    assert.equal(/^FAIL\s+(?!opencode launcher)/m.test(doctor.text), false, doctor.text);

    const snap = snapshot(copy);
    const again = w.bootstrap([], { root: copy });
    assert.equal(again.code, 0, again.text);
    assert.match(again.text, /up to date/);
    assert.deepEqual(diff(snapshot(copy), snap), []);
    assert.equal(statusLines(copy).join("\n"), "");
  }

  test("a clone without submodules is restored by the bootstrap", async () => {
    const w = await installedSubmoduleModeWorld();
    const copy = cloneHost(w);
    assert.deepEqual(readdirSync(join(copy, SUBMODULE)), []);
    assert.equal(statusLines(copy).join("\n"), "");
    const check = w.bootstrap(["--check"], { root: copy });
    assert.equal(check.code, 1, check.text);
    assert.match(check.text, /submodule not initialised: run without --check/);
    await assertRestoredHost(w, copy);
  });

  test("git clone --recurse-submodules needs only the local setup", async () => {
    const w = await installedSubmoduleModeWorld();
    const copy = cloneHost(w, "--recurse-submodules");
    assert.ok(existsSync(join(copy, SUBMODULE, ".git")));
    assert.equal(statusLines(copy).join("\n"), "");
    const boot = w.bootstrap([], { root: copy });
    assert.equal(boot.code, 0, boot.text);
    assert.equal(statusLines(copy).join("\n"), "");
    const doctor = await w.cli(["doctor"], { root: copy });
    assert.match(doctor.text, /^OK\s+git mode: submodule/m);
    assert.match(doctor.text, /^OK\s+local overlay: /m);
    assert.match(w.bootstrap([], { root: copy }).text, /up to date/);
  });

  test("a Windows-like clone (core.autocrlf=true) stays clean", async () => {
    const w = hostWorld();
    submoduleRemote();
    git(w.host, "rm", "-q", ".gitattributes");
    git(w.host, "commit", "-q", "-m", "no attributes");
    addSubmodule(w);
    git(w.host, "config", "core.autocrlf", "true");
    const installed = await w.installSub("--version", "0.2.0");
    assert.equal(installed.code, 0, installed.text);
    w.commit("install in the submodule mode");
    const copy = cloneHost(w, "--config", "core.autocrlf=true");
    assert.ok(readFileSync(join(copy, ".opencode/agents/planner.md"), "utf8").includes("\r\n"));
    const boot = w.bootstrap([], { root: copy });
    assert.equal(boot.code, 0, boot.text);
    assert.equal(statusLines(copy).join("\n"), "");
    assert.match(w.bootstrap([], { root: copy }).text, /up to date/);
    const version = await w.cli(["version"], { root: copy });
    assert.match(version.text, /^locally modified: 0$/m);
  });

  test("a submodule at another commit is a verification failure with the fix", async () => {
    const w = await installedSubmoduleModeWorld();
    const lock = w.lock();
    rmSync(join(w.host, ".opencode/opencode.jsonc"), { force: true });
    git(w.sub, "checkout", "-q", "--detach", "v0.2.1");
    const other = git(w.sub, "rev-parse", "HEAD");
    const result = w.bootstrap();
    assert.equal(result.code, 1, result.text);
    assert.ok(result.text.includes(`is at ${other}`), result.text);
    assert.ok(result.text.includes(`git -C ${SUBMODULE} checkout ${lock.commit}`), result.text);
    assert.equal(existsSync(join(w.host, ".opencode/opencode.jsonc")), false);
  });
});

describe("update, rollback and doctor in the submodule mode", { skip }, () => {
  test("the recommended update flow rewrites the lock and keeps the project files", async () => {
    const w = await installedSubmoduleModeWorld();
    const first = w.lock();
    w.write(".opencode/agents/own.md", "own agent\n");
    const defaults = JSON.parse(w.read(".opencode/config/defaults.json"));
    defaults.profile = "quality";
    const custom = `${JSON.stringify(defaults, null, 2)}\n`;
    w.write(".opencode/config/defaults.json", custom);
    const local = `${JSON.stringify({ profile: "economy", overrides: { maxAgents: 3 } }, null, 2)}\n`;
    w.write(".opencode/local.json", local);
    git(w.sub, "fetch", "-q", "--tags");
    git(w.sub, "checkout", "-q", "--detach", "v0.2.1");

    const before = snapshot(w.host);
    const dry = await w.installSub("--version", "0.2.1", "--dry-run");
    assert.equal(dry.code, 0, dry.text);
    assert.match(dry.text, /dry run: nothing written/);
    assert.deepEqual(diff(snapshot(w.host), before), []);

    const real = await w.installSub("--version", "0.2.1");
    assert.equal(real.code, 0, real.text);
    assert.match(real.text, /backup: \.opencode\/runtime\/backups\/\d{8}T\d{6}Z/);
    const lock = w.lock();
    assert.equal(lock.version, "0.2.1");
    assert.equal(lock.ref, "v0.2.1");
    assert.notEqual(lock.commit, first.commit);
    assert.equal(lock.gitMode, "submodule");
    assert.equal(w.read(".opencode/agents/own.md"), "own agent\n");
    assert.equal(w.read(".opencode/config/defaults.json"), custom);
    assert.equal(w.read(".opencode/local.json"), local);
    assert.equal(existsSync(join(w.host, "scripts")), false);
    const changed = statusLines(w.host).map((line) => line.slice(3));
    assert.deepEqual(
      changed.sort(),
      [".opencode/agents/own.md", ".opencode/config/defaults.json", LOCK, SUBMODULE].sort(),
    );

    const version = await w.cli(["version"]);
    assert.match(version.text, /^ai-agent-manager 0\.2\.1$/m);
    assert.match(version.text, /HEAD equals the locked commit: yes$/m);

    const rolled = await w.cli(["install", "--rollback"]);
    assert.equal(rolled.code, 0, rolled.text);
    assert.deepEqual(w.lock(), first);
    git(w.sub, "checkout", "-q", "--detach", first.commit);
    assert.match((await w.cli(["version"])).text, /^ai-agent-manager 0\.2\.0$/m);
    assert.equal(w.read(".opencode/local.json"), local);
  });

  test("the update is refused for a dirty submodule and for another commit than the tag", async () => {
    const w = await installedSubmoduleModeWorld();
    git(w.sub, "checkout", "-q", "--detach", "v0.2.1");
    appendFileSync(join(w.sub, "scripts/ai/lib/render.mjs"), "// edit\n");
    const before = w.read(LOCK);
    const dirty = await w.installSub("--version", "0.2.1");
    assert.equal(dirty.code, 2, dirty.text);
    assert.match(dirty.text, /has uncommitted changes/);
    assert.equal(w.read(LOCK), before);
  });

  test("doctor fails and version shows when the submodule moved; an engine copy only warns", async () => {
    const w = await installedSubmoduleModeWorld();
    git(w.sub, "checkout", "-q", "--detach", "v0.2.1");
    const moved = await w.cli(["doctor"]);
    assert.match(moved.text, /^FAIL\s+submodule: .*is not the locked commit/m);
    assert.match((await w.cli(["version"])).text, /HEAD equals the locked commit: no$/m);
    git(w.sub, "checkout", "-q", "--detach", w.lock().commit);

    w.write(ENGINE, "// copy\n");
    const doctor = await w.cli(["doctor"]);
    assert.match(
      doctor.text,
      /^WARN\s+submodule: scripts\/ai\/ai-agent\.mjs exists next to the submodule/m,
    );
    const uk = await w.cli(["doctor"], { extraEnv: { AI_LANG: "uk" } });
    assert.match(uk.text, /дві інтеграції менеджера/);
  });

  test("version, git status and git untrack understand the mode", async () => {
    const w = await installedSubmoduleModeWorld();
    const version = await w.cli(["version"]);
    assert.match(version.text, /^git mode: submodule$/m);
    assert.match(version.text, /^files: managed 2, seed \d+$/m);
    const json = JSON.parse((await w.cli(["version", "--json"])).text);
    assert.equal(json.lock.gitMode, "submodule");
    assert.equal(json.version, "0.2.0");
    const status = JSON.parse((await w.cli(["git", "status", "--json"])).text);
    assert.equal(status.mode, "submodule");
    const find = (path) => status.files.find((file) => file.path === path);
    assert.deepEqual([find(LAUNCHER).class, find(LAUNCHER).state], ["pinned", "tracked"]);
    assert.deepEqual([find(SUBMODULE).class, find(SUBMODULE).state], ["source", "tracked"]);
    const untrack = await w.cli(["git", "untrack", "--yes"]);
    assert.equal(untrack.code, 0, untrack.text);
    assert.match(untrack.text, /uses the submodule mode and keeps no copy/);
    assert.deepEqual(statusLines(w.host), []);
  });
});

describe("migration of pinned and vendored hosts", { skip }, () => {
  test("a pinned host: dry run, confirmation, refusal on a modified copy, migration, rollback", async () => {
    const w = await hostWithEngineCopies("pinned");
    const before = snapshot(w.host);
    const lockBefore = w.read(LOCK);
    const ignoreBefore = w.read(".gitignore");
    const packageBefore = w.read("package.json");
    assert.equal(w.lock().gitMode, "pinned");
    assert.equal(w.lock().withTests, true);
    assert.deepEqual(statusLines(w.host), []);

    const dry = await w.installSub("--version", "0.2.0", "--git-mode", "submodule", "--dry-run");
    assert.equal(dry.code, 0, dry.text);
    assert.match(dry.text, /^deleted scripts\/ai\/ai-agent\.mjs$/m);
    assert.match(dry.text, /^deleted tests\/ai\/pinned-helpers\.mjs$/m);
    assert.match(dry.text, /^updated \.opencode\/plugins\/ai-agent-manager\.js$/m);
    assert.match(
      dry.text,
      /^migration to the submodule mode \(from pinned\): \d+ engine file\(s\) leave/m,
    );
    assert.match(dry.text, /dry run: nothing written/);
    assert.deepEqual(diff(snapshot(w.host), before), []);

    const unconfirmed = await w.installSub("--version", "0.2.0", "--git-mode", "submodule");
    assert.equal(unconfirmed.code, 2, unconfirmed.text);
    assert.match(
      unconfirmed.text,
      /the migration is a dry run until confirmed: run again with --yes/,
    );
    assert.deepEqual(diff(snapshot(w.host), before), []);

    const render = join(w.host, "scripts/ai/lib/render.mjs");
    const original = readFileSync(render);
    appendFileSync(render, "// local edit\n");
    const modified = await w.installSub("--version", "0.2.0", "--git-mode", "submodule", "--yes");
    assert.equal(modified.code, 2, modified.text);
    assert.match(
      modified.text,
      /engine copies differ from the lock and nothing was changed: scripts\/ai\/lib\/render\.mjs/,
    );
    assert.equal(w.read(LOCK), lockBefore);
    assert.ok(existsSync(join(w.host, ENGINE)));
    writeFileSync(render, original);
    assert.deepEqual(diff(snapshot(w.host), before), []);

    const done = await w.installSub("--version", "0.2.0", "--git-mode", "submodule", "--yes");
    assert.equal(done.code, 0, done.text);
    assert.match(done.text, /backup: \.opencode\/runtime\/backups\/\d{8}T\d{6}Z/);
    assert.match(done.text, /git mode: submodule; the engine stays in the submodule/);
    const lock = w.lock();
    assert.equal(lock.gitMode, "submodule");
    assert.equal(lock.submodule, SUBMODULE);
    assert.equal(lock.withTests, false);
    assert.equal(existsSync(join(w.host, "scripts")), false);
    assert.equal(existsSync(join(w.host, "tests")), false);
    assert.equal(w.read(LAUNCHER), launcherText(SUBMODULE));
    assert.equal(
      blockEntries(w.read(".gitignore")).some((line) => /scripts|tests|plugins/.test(line)),
      false,
    );
    const scripts = JSON.parse(w.read("package.json")).scripts;
    assert.equal(scripts["ai-agent"], `node ${SUBMODULE}/scripts/ai/ai-agent.mjs --root .`);
    const doctor = await w.cli(["doctor"]);
    assert.equal(doctor.text.includes("two integrations"), false, doctor.text);
    assert.match(doctor.text, /^OK\s+managed files: all 2 managed files match the lock/m);
    const backups = readdirSync(join(w.host, ".opencode/runtime/backups"));
    assert.ok(backups.some((name) => /^\d{8}T\d{6}Z$/.test(name)));

    const rolled = await w.cli(["install", "--rollback"]);
    assert.equal(rolled.code, 0, rolled.text);
    assert.equal(w.read(LOCK), lockBefore);
    assert.equal(w.read(".gitignore"), ignoreBefore);
    assert.equal(w.read("package.json"), packageBefore);
    assert.deepEqual(diff(snapshot(w.host), before), []);
    assert.deepEqual(statusLines(w.host), []);
  });

  test("a vendored host: tracked copies leave the index only after --yes and come back on rollback", async () => {
    const w = await hostWithEngineCopies("vendored");
    assert.ok(w.tracked().includes(ENGINE));
    const before = snapshot(w.host);
    const head = git(w.host, "rev-parse", "HEAD");
    const dry = await w.installSub("--version", "0.2.0", "--git-mode", "submodule", "--dry-run");
    assert.equal(dry.code, 0, dry.text);
    assert.match(
      dry.text,
      /\d+ of them are tracked by Git; --yes also removes them from the index/,
    );
    assert.ok(w.tracked().includes(ENGINE));

    const done = await w.installSub("--version", "0.2.0", "--git-mode", "submodule", "--yes");
    assert.equal(done.code, 0, done.text);
    assert.match(
      done.text,
      /removed \d+ file\(s\) from the Git index \(git rm --cached\); nothing was committed/,
    );
    assert.equal(
      w.tracked().some((path) => /^(scripts|tests)\//.test(path)),
      false,
    );
    assert.equal(existsSync(join(w.host, "scripts")), false);
    assert.equal(w.lock().gitMode, "submodule");
    assert.match(git(w.host, "ls-files", "-s", SUBMODULE), /^160000 /);
    assert.equal(git(w.host, "rev-parse", "HEAD"), head, "nothing committed");

    const rolled = await w.cli(["install", "--rollback"]);
    assert.equal(rolled.code, 0, rolled.text);
    assert.match(rolled.text, /put \d+ file\(s\) back into the Git index/);
    assert.ok(w.tracked().includes(ENGINE));
    assert.deepEqual(diff(snapshot(w.host), before), []);
    assert.deepEqual(statusLines(w.host), []);
  });

  test("a migration needs a registered submodule", async () => {
    const w = await hostWithEngineCopies("pinned");
    const plain = join(w.base, "plain");
    git(w.base, "clone", "-q", "--branch", "v0.2.0", submoduleRemote(), plain);
    git(plain, "remote", "set-url", "origin", "https://example.invalid/ai-agent-manager.git");
    const result = await w.cli(["install", "--from", plain, "--git-mode", "submodule", "--yes"]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /not a registered Git submodule/);
  });

  test("the submodule mode cannot be switched to a copy mode", async () => {
    const w = await installedSubmoduleModeWorld();
    const result = await w.installSub("--git-mode", "pinned");
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /this project uses the submodule mode/);
  });
});

describe("uninstall --managed in the submodule mode", { skip }, () => {
  test("plan, removal and the untouched submodule", async () => {
    const w = await installedSubmoduleModeWorld();
    w.write(".opencode/agents/own.md", "own agent\n");
    const plan = await w.cli(["uninstall", "--managed"]);
    assert.equal(plan.code, 2, plan.text);
    assert.match(
      plan.text,
      /^remove: \.opencode\/plugins\/ai-agent-manager\.js \(plugin launcher\)$/m,
    );
    assert.match(plan.text, /^remove: \.opencode\/ai-agent-bootstrap\.mjs \(bootstrap\)$/m);
    assert.match(plan.text, /^remove: package\.json script ai-agent$/m);
    assert.equal(/remove: \d+ managed file/.test(plan.text), false, "no engine files to remove");
    const uk = await w.cli(["uninstall", "--managed"], { extraEnv: { AI_LANG: "uk" } });
    assert.match(
      uk.text,
      /^видалити: \.opencode\/plugins\/ai-agent-manager\.js \(лаунчер плагіна\)$/m,
    );

    const modules = w.read(".gitmodules");
    const pointer = git(w.host, "ls-files", "-s", SUBMODULE);
    const subFiles = snapshot(w.sub);
    const done = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(done.code, 0, done.text);
    assert.match(
      done.text,
      /^removed: \.opencode\/plugins\/ai-agent-manager\.js \(plugin launcher\)$/m,
    );
    assert.match(
      done.text,
      /^the submodule tools\/ai-agent-manager stays; to remove it run `git submodule deinit -f/m,
    );
    assert.equal(existsSync(join(w.host, ".opencode/plugins")), false);
    assert.equal(w.read(".gitmodules"), modules);
    assert.equal(git(w.host, "ls-files", "-s", SUBMODULE), pointer);
    assert.deepEqual(diff(snapshot(w.sub), subFiles), []);
    assert.equal(w.read(".opencode/agents/own.md"), "own agent\n");
    assert.deepEqual(statusLines(w.host), [
      " D .opencode/ai-agent-bootstrap.mjs",
      " D .opencode/ai-agent-manager.lock.json",
      " D .opencode/plugins/ai-agent-manager.js",
      " M .gitattributes",
      " M .gitignore",
      " M package.json",
      "?? .opencode/agents/own.md",
    ]);
    const again = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(again.code, 2);
  });

  test("a modified launcher is kept and named", async () => {
    const w = await installedSubmoduleModeWorld();
    appendFileSync(join(w.host, LAUNCHER), "// mine\n");
    const result = await w.cli(["uninstall", "--managed", "--yes"]);
    assert.equal(result.code, 0, result.text);
    assert.match(
      result.text,
      /^kept \(changed locally\): \.opencode\/plugins\/ai-agent-manager\.js$/m,
    );
    assert.ok(existsSync(join(w.host, LAUNCHER)));
  });
});

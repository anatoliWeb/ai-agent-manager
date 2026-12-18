import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createContext } from "../../scripts/ai/lib/context.mjs";
import { installFromCommand } from "../../scripts/ai/lib/cli/lifecycle.mjs";
import { GITIGNORE_ENTRIES } from "../../scripts/ai/lib/install.mjs";
import { BOOTSTRAP_PATH, jsonText } from "../../scripts/ai/lib/install-from.mjs";
import {
  BOOTSTRAP,
  LOCK,
  SUBMODULE,
  addSubmodule,
  cleanup,
  git,
  gitAvailable,
  gitRun,
  hostWorld,
  installedSubmoduleWorld,
  sha,
  snapshot,
  submoduleRemote,
  submoduleWorld,
  tempDir,
} from "./pinned-helpers.mjs";

after(cleanup);

const skip = !gitAvailable && "git is not available";
const noLauncher = { resolveLauncher: () => ({ ok: false, reason: "no launcher in this test" }) };
const PLUGIN = ".opencode/plugins/ai-agent-manager.js";

const removeEngine = (w) => {
  rmSync(join(w.host, "scripts"), { recursive: true, force: true });
  rmSync(join(w.host, PLUGIN), { force: true });
};

const blockOf = (text) => /# >>> ai-agent-manager[\s\S]*# <<< ai-agent-manager/.exec(text)[0];

function cloneHost(w) {
  const copy = join(tempDir("ai-agent-clone-"), "host");
  git(w.base, "clone", "-q", w.host, copy);
  return copy;
}

function engine(root, env, ...args) {
  const result = spawnSync(
    process.execPath,
    [join(root, "scripts/ai/ai-agent.mjs"), "--root", root, ...args],
    { cwd: root, encoding: "utf8", env },
  );
  return { code: result.status, text: `${result.stdout}${result.stderr}` };
}

describe("install --from a submodule", { skip }, () => {
  test("records the submodule, stays pinned and tracks only the pointer", async () => {
    const w = await installedSubmoduleWorld();
    const lock = w.lock();
    assert.equal(lock.submodule, SUBMODULE);
    assert.equal(lock.gitMode, "pinned");
    assert.equal(lock.version, "0.2.0");
    assert.equal(lock.ref, "v0.2.0");
    assert.equal(lock.remote, "https://example.invalid/ai-agent-manager.git");
    assert.deepEqual(
      Object.keys(lock.files).filter((path) => path.startsWith("tools/")),
      [],
    );
    assert.equal(w.read(LOCK).includes(w.base.replace(/\\/g, "/")), false, "no absolute path");

    const tracked = w.tracked();
    assert.ok(tracked.includes(".gitmodules"));
    assert.ok(tracked.includes(SUBMODULE), "the gitlink is tracked");
    assert.match(git(w.host, "ls-files", "-s", SUBMODULE), /^160000 /);
    assert.deepEqual(
      tracked.filter((path) => path.startsWith("scripts/") || path.startsWith(`${SUBMODULE}/`)),
      [],
    );
    const block = blockOf(w.read(".gitignore"));
    assert.equal(block.includes("tools"), false);
    assert.equal(block.includes("ai-agent-manager/"), false);
    assert.ok(existsSync(join(w.host, "scripts/ai/ai-agent.mjs")));
  });

  test("version, doctor and git status show the submodule", async () => {
    const w = await installedSubmoduleWorld();
    const version = await w.cli(["version"]);
    assert.match(
      version.text,
      new RegExp(
        `^submodule: ${SUBMODULE}; initialised: yes; HEAD equals the locked commit: yes$`,
        "m",
      ),
    );
    assert.match(version.text, /^compatibility: node >=20, opencode 1\.x$/m);
    const doctor = await w.cli(["doctor"]);
    assert.match(
      doctor.text,
      new RegExp(`^OK\\s+submodule: ${SUBMODULE}: initialised, HEAD equals`, "m"),
    );
    const status = JSON.parse((await w.cli(["git", "status", "--json"])).text);
    const entry = status.files.find((file) => file.path === SUBMODULE);
    assert.deepEqual([entry?.class, entry?.state], ["source", "tracked"]);
    assert.equal(status.classes.source, 1);
    const text = (await w.cli(["git", "status"])).text;
    assert.match(text, /manager source \(1, a submodule pointer\):/);
    const uk = await w.cli(["version"], { extraEnv: { AI_LANG: "uk" } });
    assert.match(
      uk.text,
      /^субмодуль: tools\/ai-agent-manager; ініціалізовано: так; HEAD збігається/m,
    );
    assert.match(uk.text, /^сумісність: node >=20, opencode 1\.x$/m);
  });

  test("a submodule at another commit shows in version and doctor", async () => {
    const w = await installedSubmoduleWorld();
    git(w.sub, "checkout", "-q", "v0.2.1");
    const version = await w.cli(["version"]);
    assert.match(version.text, /HEAD equals the locked commit: no$/m);
    const doctor = await w.cli(["doctor"]);
    assert.match(doctor.text, /^WARN\s+submodule: .*is not the locked commit/m);
    const status = JSON.parse((await w.cli(["git", "status", "--json"])).text);
    assert.equal(status.files.find((file) => file.path === SUBMODULE).state, "modified");
  });

  test("the lock accepts only a clean relative submodule path", async () => {
    const w = await installedSubmoduleWorld();
    for (const bad of ["../x", "/abs", "a/../b", "C:/x", "a\\b", ""]) {
      const lock = w.lock();
      lock.submodule = bad;
      w.write(LOCK, jsonText(lock));
      const result = await w.cli(["version"]);
      assert.equal(result.code, 2, `${bad}: ${result.text}`);
      assert.match(result.text, /submodule must be a relative path inside the project/);
    }
  });

  test("a clone without submodules is restored by the bootstrap", async () => {
    const w = await installedSubmoduleWorld();
    const lock = w.lock();
    const copy = cloneHost(w);
    assert.deepEqual(readdirSync(join(copy, SUBMODULE)), [], "the submodule is not initialised");

    const before = snapshot(copy);
    const check = w.bootstrap(["--check"], { root: copy });
    assert.equal(check.code, 1, check.text);
    assert.match(check.text, /submodule not initialised: run without --check/);
    assert.deepEqual(readdirSync(join(copy, SUBMODULE)), []);
    assert.deepEqual(snapshot(copy), before);

    const result = w.bootstrap([], { root: copy });
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /initialising the submodule tools\/ai-agent-manager/);
    assert.match(result.text, /verified: commit, tag, manifest and \d+ managed files/);
    assert.ok(existsSync(join(copy, SUBMODULE, ".git")));
    for (const [path, entry] of Object.entries(lock.files)) {
      if (entry.kind === "managed") assert.equal(sha(join(copy, path)), entry.sha256, path);
    }
    assert.equal(readFileSync(join(copy, LOCK), "utf8"), w.read(LOCK));
    assert.equal(git(copy, "status", "--porcelain"), "", "the restore leaves the clone clean");
    assert.equal(engine(copy, w.env, "validate").code, 0);
    assert.equal(git(copy, "status", "--porcelain"), "");

    const again = w.bootstrap([], { root: copy });
    assert.equal(again.code, 0, again.text);
    assert.match(again.text, /up to date/);
    assert.equal(git(copy, "status", "--porcelain"), "");
  });

  test("a submodule host installed with tests restores them and stays clean", async () => {
    const w = submoduleWorld();
    const installed = await w.installSub("--version", "0.2.0", "--with-tests");
    assert.equal(installed.code, 0, installed.text);
    const lock = w.lock();
    assert.equal(lock.withTests, true);
    w.commit("install the manager with tests through a submodule");
    const copy = cloneHost(w);
    const result = w.bootstrap([], { root: copy });
    assert.equal(result.code, 0, result.text);
    const tests = Object.entries(lock.files).filter(([path]) => path.startsWith("tests/ai/"));
    assert.ok(tests.length > 10);
    for (const [path, entry] of tests) assert.equal(sha(join(copy, path)), entry.sha256, path);
    assert.equal(readFileSync(join(copy, LOCK), "utf8"), w.read(LOCK));
    assert.equal(git(copy, "status", "--porcelain"), "");
  });

  test("--from overrides the submodule", async () => {
    const w = await installedSubmoduleWorld();
    const copy = cloneHost(w);
    const result = w.bootstrap(["--from", w.sub], { root: copy });
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(readdirSync(join(copy, SUBMODULE)), []);
    assert.ok(existsSync(join(copy, "scripts/ai/ai-agent.mjs")));
    assert.equal(git(copy, "status", "--porcelain"), "");
  });

  test("a submodule at another commit is a verification failure with the fix", async () => {
    const w = await installedSubmoduleWorld();
    const lock = w.lock();
    removeEngine(w);
    git(w.sub, "checkout", "-q", "v0.2.1");
    const other = git(w.sub, "rev-parse", "HEAD");
    const before = snapshot(w.host);
    const result = w.bootstrap();
    assert.equal(result.code, 1, result.text);
    assert.ok(result.text.includes(`is at ${other}`), result.text);
    assert.ok(result.text.includes(`the lock pins ${lock.commit}`), result.text);
    assert.ok(result.text.includes(`git -C ${SUBMODULE} checkout ${lock.commit}`), result.text);
    assert.deepEqual(snapshot(w.host), before);
    assert.equal(existsSync(join(w.host, "scripts")), false);

    git(w.sub, "checkout", "-q", lock.commit);
    assert.equal(w.bootstrap().code, 0);
    assert.ok(existsSync(join(w.host, "scripts/ai/ai-agent.mjs")));
  });

  test("a lock remote that is not https or ssh is refused in the submodule path too", async () => {
    const w = await installedSubmoduleWorld();
    const copy = cloneHost(w);
    const lock = JSON.parse(readFileSync(join(copy, LOCK), "utf8"));
    lock.remote = "git://example.invalid/ai-agent-manager.git";
    writeFileSync(join(copy, LOCK), jsonText(lock));
    const result = w.bootstrap([], { root: copy });
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /the lock remote is not an https or ssh address/);
    assert.deepEqual(readdirSync(join(copy, SUBMODULE)), []);
  });

  test("a .gitmodules url that differs from the lock remote is refused", async () => {
    const w = await installedSubmoduleWorld();
    const copy = cloneHost(w);
    const file = join(copy, ".gitmodules");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace("example.invalid/ai-agent", "example.invalid/other"),
    );
    const before = snapshot(copy);
    const result = w.bootstrap([], { root: copy });
    assert.equal(result.code, 1, result.text);
    assert.match(
      result.text,
      /the \.gitmodules url of tools\/ai-agent-manager is .*other.*the lock pins https:\/\/example\.invalid\/ai-agent-manager\.git/,
    );
    assert.deepEqual(readdirSync(join(copy, SUBMODULE)), []);
    assert.deepEqual(snapshot(copy), before);
  });
});

describe("updating through the submodule", { skip }, () => {
  test("dry run, update, preserved project files, backup and rollback", async () => {
    const w = await installedSubmoduleWorld();
    const first = w.lock();
    const renderBefore = w.read("scripts/ai/lib/render.mjs");
    w.write(".opencode/agents/own.md", "own agent\n");
    const defaults = JSON.parse(w.read(".opencode/config/defaults.json"));
    defaults.profile = "quality";
    const custom = `${JSON.stringify(defaults, null, 2)}\n`;
    w.write(".opencode/config/defaults.json", custom);
    const local = `${JSON.stringify({ profile: "economy", overrides: { maxAgents: 3 } }, null, 2)}\n`;
    w.write(".opencode/local.json", local);
    git(w.sub, "checkout", "-q", "v0.2.1");

    const before = snapshot(w.host);
    const dry = await w.installSub("--version", "0.2.1", "--dry-run");
    assert.equal(dry.code, 0, dry.text);
    assert.match(dry.text, /updated scripts\/ai\/lib\/render\.mjs/);
    assert.match(dry.text, /dry run: nothing written/);
    assert.deepEqual(snapshot(w.host), before);

    const real = await w.installSub("--version", "0.2.1");
    assert.equal(real.code, 0, real.text);
    assert.match(real.text, /backup: \.opencode\/runtime\/backups\/\d{8}T\d{6}Z/);
    const lock = w.lock();
    assert.equal(lock.version, "0.2.1");
    assert.equal(lock.ref, "v0.2.1");
    assert.notEqual(lock.commit, first.commit);
    assert.equal(lock.submodule, SUBMODULE);
    assert.equal(lock.gitMode, "pinned");
    assert.ok(w.read("scripts/ai/lib/render.mjs").endsWith("// release 0.2.1\n"));
    assert.equal(w.read(".opencode/agents/own.md"), "own agent\n");
    assert.equal(w.read(".opencode/config/defaults.json"), custom);
    assert.equal(w.read(".opencode/local.json"), local);
    const backups = readdirSync(join(w.host, ".opencode/runtime/backups"));
    assert.ok(backups.some((name) => /^\d{8}T\d{6}Z$/.test(name)));
    const changed = gitRun(w.host, "status", "--porcelain")
      .stdout.split("\n")
      .filter(Boolean)
      .map((line) => line.slice(3));
    assert.ok(changed.includes(SUBMODULE));
    assert.ok(changed.includes(LOCK));

    const rolled = await w.cli(["install", "--rollback"]);
    assert.equal(rolled.code, 0, rolled.text);
    assert.deepEqual(w.lock(), first);
    assert.equal(w.read("scripts/ai/lib/render.mjs"), renderBefore);
    assert.equal(w.read(".opencode/local.json"), local);
    git(w.sub, "checkout", "-q", first.commit);
    const status = git(w.host, "status", "--porcelain").split("\n").filter(Boolean);
    assert.deepEqual(
      status.filter((line) => line.includes(SUBMODULE)),
      [],
      "the submodule is back at the locked commit",
    );
    const version = await w.cli(["version"]);
    assert.match(version.text, /HEAD equals the locked commit: yes$/m);
  });

  test("a v0.1.0 vendored host updated through the submodule keeps vendored", async () => {
    submoduleRemote();
    const w = hostWorld();
    const ctx = createContext({ root: w.host, env: w.env });
    const vendored = await installFromCommand(
      ctx,
      { from: w.manager, gitMode: "vendored" },
      noLauncher,
    );
    assert.equal(vendored.code, 0, vendored.lines.join("\n"));
    const old = w.lock();
    delete old.gitMode;
    delete old.files[BOOTSTRAP_PATH];
    w.write(LOCK, jsonText(old));
    rmSync(join(w.host, BOOTSTRAP), { force: true });
    w.commit("host with the vendored engine");
    const block = blockOf(w.read(".gitignore"));
    addSubmodule(w);

    const update = await w.installSub("--version", "0.2.0");
    assert.equal(update.code, 0, update.text);
    assert.match(
      update.text,
      new RegExp(`^submodule: ${SUBMODULE} \\(recorded in the lock\\)$`, "m"),
    );
    assert.match(
      update.text,
      /^git mode: vendored; to stop tracking the engine files run `ai-agent git untrack`$/m,
    );
    const lock = w.lock();
    assert.equal(lock.gitMode, "vendored");
    assert.equal(lock.submodule, SUBMODULE);
    assert.equal(lock.version, "0.2.0");
    assert.equal(blockOf(w.read(".gitignore")), block);
    assert.deepEqual(blockOf(w.read(".gitignore")).split("\n").slice(1, -1), GITIGNORE_ENTRIES);
    assert.ok(w.tracked().includes("scripts/ai/ai-agent.mjs"), "still vendored");

    const untrack = await w.cli(["git", "untrack", "--yes", "--from", w.sub]);
    assert.equal(untrack.code, 0, untrack.text);
    assert.equal(w.lock().gitMode, "pinned");
    assert.equal(w.lock().submodule, SUBMODULE);
    assert.match(git(w.host, "ls-files", "-s", SUBMODULE), /^160000 /, "the pointer stays");
    assert.equal(
      w.tracked().some((path) => path.startsWith("scripts/")),
      false,
    );
    const status = JSON.parse((await w.cli(["git", "status", "--json"])).text);
    assert.equal(status.files.find((file) => file.path === SUBMODULE).class, "source");
  });

  test("an unknown manifest key such as compat is ignored by the loader", async () => {
    const w = hostWorld();
    const manifest = JSON.parse(w.read("scripts/ai/manifest.json", w.manager));
    manifest.compat = { node: ">=99", unknown: true };
    manifest.somethingNew = [1, 2, 3];
    w.write("scripts/ai/manifest.json", JSON.stringify(manifest), w.manager);
    w.commit("manifest keys", w.manager);
    const result = await w.install("--no-setup");
    assert.equal(result.code, 0, result.text);
    assert.equal(w.lock().version, manifest.version);
    assert.equal(JSON.parse(w.read("scripts/ai/manifest.json")).compat.node, ">=99");
  });
});

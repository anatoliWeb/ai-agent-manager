import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createContext } from "../../scripts/ai/lib/context.mjs";
import { classify } from "../../scripts/ai/lib/git-integration.mjs";
import { installFromCommand } from "../../scripts/ai/lib/cli/lifecycle.mjs";
import { GITIGNORE_ENTRIES, planGitignore } from "../../scripts/ai/lib/install.mjs";
import { BOOTSTRAP_PATH, jsonText } from "../../scripts/ai/lib/install-from.mjs";
import {
  BOOTSTRAP,
  cleanup,
  copyWorld,
  git,
  gitAvailable,
  hostWorld,
  installedWorld,
  LOCK,
  snapshot,
  tempDir,
} from "./pinned-helpers.mjs";

after(cleanup);

const skip = !gitAvailable && "git is not available";
const noLauncher = { resolveLauncher: () => ({ ok: false, reason: "no launcher in this test" }) };

let legacyTemplate;

async function legacyWorld() {
  if (!legacyTemplate) {
    const first = hostWorld();
    const ctx = createContext({ root: first.host, env: first.env });
    const result = await installFromCommand(
      ctx,
      { from: first.manager, gitMode: "vendored" },
      noLauncher,
    );
    assert.equal(result.code, 0, result.lines.join("\n"));
    const lock = first.lock();
    delete lock.gitMode;
    delete lock.files[BOOTSTRAP_PATH];
    first.write(LOCK, jsonText(lock));
    rmSync(join(first.host, BOOTSTRAP), { force: true });
    first.commit("host installed with v0.1.0");
    legacyTemplate = first.base;
  }
  return copyWorld(legacyTemplate);
}

const blockOf = (text) => /# >>> ai-agent-manager[\s\S]*# <<< ai-agent-manager/.exec(text)?.[0];
const stagedChanges = (root) =>
  git(root, "diff", "--cached", "--name-status")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));
const headOf = (root) => git(root, "rev-parse", "HEAD");

describe("classification", () => {
  const lock = {
    files: {
      "scripts/ai/ai-agent.mjs": { kind: "managed" },
      ".opencode/plugins/ai-agent-manager.js": { kind: "managed" },
      ".opencode/agents/planner.md": { kind: "seed" },
      [BOOTSTRAP_PATH]: { kind: "managed" },
    },
  };
  const cases = [
    [LOCK, "pinned"],
    [BOOTSTRAP_PATH, "pinned"],
    ["scripts/ai/ai-agent.mjs", "restorable"],
    [".opencode/plugins/ai-agent-manager.js", "restorable"],
    ["scripts/ai/mine.mjs", "owned"],
    [".opencode/agents/planner.md", "owned"],
    [".opencode/agents/own.md", "owned"],
    [".opencode/config/defaults.json", "owned"],
    [".opencode/profiles/hybrid.json", "owned"],
    [".opencode/opencode.jsonc", "generated"],
    [".opencode/local.json", "local"],
    [".opencode/runtime/", "local"],
    [".opencode/runtime/state.json", "local"],
    [".opencode/node_modules/x/index.js", "local"],
    [".opencode/package.json", "local"],
    [".opencode/bun.lock", "local"],
    [".opencode/.gitignore", "local"],
  ];
  for (const [path, expected] of cases) {
    test(`${path} is ${expected}`, () => {
      assert.equal(classify(path, { lock, rootGenerated: false }), expected);
    });
  }

  test("the root opencode.jsonc is generated only with the marker", () => {
    assert.equal(classify("opencode.jsonc", { lock, rootGenerated: true }), "generated");
    assert.equal(classify("opencode.jsonc", { lock, rootGenerated: false }), "owned");
  });

  test("without a lock the manager paths count as restorable", () => {
    assert.equal(
      classify("scripts/ai/lib/x.mjs", { lock: null, rootGenerated: false }),
      "restorable",
    );
  });
});

describe("git status", { skip }, () => {
  test("a folder that is not a Git repository exits 2 with a clear message", async () => {
    const w = hostWorld();
    const plain = tempDir("ai-agent-nogit-");
    const result = await w.cli(["git", "status"], { root: plain });
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /not a Git repository/);
    const json = await w.cli(["git", "status", "--json"], { root: plain });
    assert.equal(json.code, 2);
    assert.equal(JSON.parse(json.text).ok, false);
  });

  test("lists every manager file by class with its Git state", async () => {
    const w = await installedWorld();
    w.write(".opencode/local.json", "{}\n");
    w.write(".opencode/agents/own.md", "own agent\n");
    const result = await w.cli(["git", "status", "--json"]);
    assert.equal(result.code, 0, result.text);
    const status = JSON.parse(result.text);
    assert.equal(status.mode, "pinned");
    const find = (path) => status.files.find((file) => file.path === path);
    const expected = {
      [LOCK]: ["pinned", "tracked"],
      [BOOTSTRAP]: ["pinned", "tracked"],
      ".opencode/agents/planner.md": ["owned", "tracked"],
      ".opencode/agents/own.md": ["owned", "untracked"],
      ".opencode/config/defaults.json": ["owned", "tracked"],
      "scripts/ai/ai-agent.mjs": ["restorable", "ignored"],
      ".opencode/plugins/ai-agent-manager.js": ["restorable", "ignored"],
      ".opencode/opencode.jsonc": ["generated", "ignored"],
      "opencode.jsonc": ["generated", "ignored"],
      ".opencode/local.json": ["local", "ignored"],
      ".opencode/runtime/": ["local", "ignored"],
    };
    for (const [path, [kind, state]] of Object.entries(expected)) {
      assert.deepEqual([find(path)?.class, find(path)?.state], [kind, state], path);
    }
    assert.equal(
      status.files.reduce((sum, file) => sum + (file.class === "restorable" ? 1 : 0), 0),
      status.classes.restorable,
    );
    const text = await w.cli(["git", "status"]);
    assert.match(text.text, /^git mode: pinned/);
    assert.match(text.text, /pin and bootstrap \(2, tracked\):/);
    assert.match(text.text, /restorable engine \(\d+, ignored in pinned mode\):/);
  });

  test("a vendored host shows its engine as tracked", async () => {
    const w = await legacyWorld();
    const status = JSON.parse((await w.cli(["git", "status", "--json"])).text);
    assert.equal(status.mode, "vendored");
    const engine = status.files.find((file) => file.path === "scripts/ai/ai-agent.mjs");
    assert.deepEqual([engine.class, engine.state], ["restorable", "tracked"]);
    const root = status.files.find((file) => file.path === "opencode.jsonc");
    assert.deepEqual([root.class, root.state], ["generated", "tracked"]);
    appendFileSync(join(w.host, "scripts/ai/lib/render.mjs"), "// local\n");
    const modified = JSON.parse((await w.cli(["git", "status", "--json"])).text);
    assert.equal(
      modified.files.find((file) => file.path === "scripts/ai/lib/render.mjs").state,
      "modified",
    );
  });
});

describe("git untrack", { skip }, () => {
  async function ready() {
    const w = await legacyWorld();
    const update = await w.install();
    assert.equal(update.code, 0, update.text);
    return w;
  }

  test("is a dry run without --yes and changes nothing", async () => {
    const w = await ready();
    const before = snapshot(w.host);
    const staged = stagedChanges(w.host);
    const result = await w.cli(["git", "untrack"]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /git untrack: \d+ file\(s\) leave the Git index/);
    assert.match(result.text, /untrack scripts\/ai\/ai-agent\.mjs/);
    assert.match(result.text, /dry run: nothing changed/);
    assert.deepEqual(snapshot(w.host), before);
    assert.deepEqual(stagedChanges(w.host), staged);
    assert.equal(w.lock().gitMode, "vendored");
  });

  test("--yes stops tracking the restorable and generated files only", async () => {
    const w = await ready();
    w.write(".opencode/agents/own.md", "own agent\n");
    const defaults = JSON.parse(w.read(".opencode/config/defaults.json"));
    defaults.profile = "quality";
    w.write(".opencode/config/defaults.json", `${JSON.stringify(defaults, null, 2)}\n`);
    w.commit("project files");
    const head = headOf(w.host);
    const tracked = w.tracked();
    const restorable = tracked.filter(
      (path) => path.startsWith("scripts/ai/") || path === ".opencode/plugins/ai-agent-manager.js",
    );
    assert.ok(restorable.length > 20);
    const expectedRemoved = [...restorable, "opencode.jsonc"].sort();
    const owned = tracked.filter((path) => !expectedRemoved.includes(path));
    const files = snapshot(w.host);

    const result = await w.cli(["git", "untrack", "--yes", "--from", w.manager]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /pinned source verified/);
    assert.match(result.text, /nothing was committed/);

    const staged = stagedChanges(w.host);
    assert.ok(
      staged.every(([status]) => status === "D"),
      "only deletions from the index",
    );
    assert.deepEqual(staged.map(([, path]) => path).sort(), expectedRemoved);
    assert.deepEqual(w.tracked().sort(), owned.sort());
    assert.equal(headOf(w.host), head, "nothing was committed");

    const after = snapshot(w.host);
    for (const [path, hash] of Object.entries(files)) {
      if (path === LOCK || path === ".gitignore" || path === "package.json") continue;
      assert.equal(after[path], hash, `${path} stays on disk unchanged`);
    }
    assert.equal(w.lock().gitMode, "pinned");
    const block = blockOf(w.read(".gitignore"));
    for (const entry of [
      "scripts/ai/",
      ".opencode/plugins/ai-agent-manager.js",
      "/opencode.jsonc",
    ]) {
      assert.ok(block.split("\n").includes(entry), entry);
    }
    assert.equal(block.split("\n").includes(".opencode/"), false);
    assert.equal(JSON.parse(w.read("package.json")).scripts["ai:prepare"], `node ${BOOTSTRAP}`);
    assert.ok(tracked.includes(".opencode/agents/own.md"));
    assert.equal(w.read(".opencode/agents/own.md"), "own agent\n");
    assert.equal(w.read(".opencode/config/defaults.json").includes('"quality"'), true);

    const backups = join(w.host, ".opencode/runtime/backups");
    const [name] = readdirSync(backups).filter((entry) => entry.startsWith("untrack-"));
    assert.match(name, /^untrack-\d{8}T\d{6}Z$/);
    const list = JSON.parse(w.read(`.opencode/runtime/backups/${name}/list.json`));
    assert.deepEqual(list.untracked.map((item) => item.path).sort(), expectedRemoved);
    assert.ok(existsSync(join(backups, name, "files", "scripts/ai/ai-agent.mjs")));
    assert.ok(existsSync(join(backups, name, "files", LOCK)));

    const again = await w.cli(["git", "untrack", "--yes", "--from", w.manager]);
    assert.equal(again.code, 0, again.text);
    assert.match(again.text, /already in pinned mode/);
  });

  test("a restorable file changed in the project is refused", async () => {
    const w = await ready();
    appendFileSync(join(w.host, "scripts/ai/lib/render.mjs"), "// local edit\n");
    const before = w.tracked();
    const lock = w.read(LOCK);
    const result = await w.cli(["git", "untrack", "--yes", "--from", w.manager]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /files differ from the lock: scripts\/ai\/lib\/render\.mjs/);
    assert.deepEqual(w.tracked(), before);
    assert.deepEqual(stagedChanges(w.host), []);
    assert.equal(w.read(LOCK), lock);
  });

  test("a host without the bootstrap is refused", async () => {
    const w = await legacyWorld();
    const result = await w.cli(["git", "untrack", "--yes", "--from", w.manager]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /ai-agent-bootstrap\.mjs is missing or not listed in the lock/);
    assert.deepEqual(stagedChanges(w.host), []);
  });

  test("an incomplete lock is refused", async () => {
    const w = await ready();
    const lock = w.lock();
    lock.remote = null;
    w.write(LOCK, jsonText(lock));
    const result = await w.cli(["git", "untrack", "--yes", "--from", w.manager]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /no commit, https or ssh remote, or version/);
    assert.deepEqual(stagedChanges(w.host), []);
  });

  test("a source that cannot be verified exits 1 and changes nothing", async () => {
    const w = await ready();
    const forged = join(w.base, "forged");
    cpSync(w.manager, forged, { recursive: true });
    appendFileSync(join(forged, "scripts/ai/lib/render.mjs"), "// forged\n");
    const lock = w.read(LOCK);
    const result = await w.cli(["git", "untrack", "--yes", "--from", forged]);
    assert.equal(result.code, 1, result.text);
    assert.match(result.text, /pinned source could not be verified/);
    assert.match(result.text, /scripts\/ai\/lib\/render\.mjs differs from the lock/);
    assert.deepEqual(stagedChanges(w.host), []);
    assert.equal(w.read(LOCK), lock);
    assert.equal(w.lock().gitMode, "vendored");
  });

  test("the cache is used when --from is absent", async () => {
    const w = await ready();
    assert.equal(w.bootstrap(["--verify-source", "--remote", w.manager]).code, 0);
    const result = await w.cli(["git", "untrack", "--yes"]);
    assert.equal(result.code, 0, result.text);
    assert.equal(w.lock().gitMode, "pinned");
  });

  test("a folder that is not a Git repository exits 2", async () => {
    const w = hostWorld();
    const plain = tempDir("ai-agent-nogit-");
    const result = await w.cli(["git", "untrack", "--yes"], { root: plain });
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /not a Git repository/);
  });
});

describe("managed .gitignore block", { skip }, () => {
  test("no lock and vendored mode keep exactly the v0.1.0 entries", async () => {
    const plain = planGitignore("node_modules/\n", true).text;
    assert.deepEqual(blockOf(plain).split("\n").slice(1, -1), GITIGNORE_ENTRIES);

    const w = await legacyWorld();
    const before = blockOf(w.read(".gitignore"));
    assert.deepEqual(before.split("\n").slice(1, -1), GITIGNORE_ENTRIES);
    const update = await w.install();
    assert.equal(update.code, 0, update.text);
    assert.equal(blockOf(w.read(".gitignore")), before);
  });

  test("pinned mode lists the restorable and generated paths, never .opencode", async () => {
    const w = await installedWorld();
    const entries = blockOf(w.read(".gitignore")).split("\n").slice(1, -1);
    assert.deepEqual(entries.slice(0, GITIGNORE_ENTRIES.length), GITIGNORE_ENTRIES);
    assert.deepEqual(entries.slice(GITIGNORE_ENTRIES.length), [
      "scripts/ai/",
      ".opencode/plugins/ai-agent-manager.js",
      "/opencode.jsonc",
    ]);
    for (const entry of entries) {
      assert.notEqual(entry.replace(/\/$/, ""), ".opencode");
      assert.equal(entry.startsWith("tests/"), false);
    }
    assert.equal(JSON.parse(w.read("package.json")).scripts["ai:prepare"], `node ${BOOTSTRAP}`);
  });

  test("tests/ai is listed only with --with-tests", async () => {
    const w = hostWorld();
    const result = await w.install("--with-tests");
    assert.equal(result.code, 0, result.text);
    assert.ok(blockOf(w.read(".gitignore")).split("\n").includes("tests/ai/"));
  });

  test("a foreign root opencode.jsonc is neither ignored nor touched", async () => {
    const w = hostWorld();
    w.write("opencode.jsonc", '{ "theme": "mine" }\n');
    const result = await w.install();
    assert.equal(result.code, 0, result.text);
    assert.equal(w.read("opencode.jsonc"), '{ "theme": "mine" }\n');
    assert.equal(blockOf(w.read(".gitignore")).includes("opencode.jsonc\n#"), false);
    assert.equal(blockOf(w.read(".gitignore")).split("\n").includes("/opencode.jsonc"), false);
  });

  test("an existing ai:prepare script is never overwritten", async () => {
    const w = hostWorld();
    w.write(
      "package.json",
      `${JSON.stringify({ name: "host", scripts: { "ai:prepare": "echo mine" } }, null, 2)}\n`,
    );
    const result = await w.install();
    assert.equal(result.code, 0, result.text);
    assert.equal(JSON.parse(w.read("package.json")).scripts["ai:prepare"], "echo mine");
  });

  test("uninstall keeps working and keeps the block that protects the engine", async () => {
    const w = await installedWorld();
    const result = await w.cli(["uninstall", "--yes"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /still protects: .*scripts\/ai\/ \(restored engine files\)/);
    assert.ok(existsSync(join(w.host, "scripts/ai/ai-agent.mjs")));
    assert.equal(existsSync(join(w.host, "opencode.jsonc")), false);
  });
});

describe("modes of install --from", { skip }, () => {
  test("a git source gives a pinned lock for a new host", async () => {
    const w = await installedWorld();
    const lock = w.lock();
    assert.equal(lock.gitMode, "pinned");
    assert.match(lock.commit, /^[0-9a-f]{40}$/);
    assert.equal(lock.remote, "https://example.invalid/ai-agent-manager.git");
    assert.match(lock.ref, /^v\d+\.\d+\.\d+/);
    const version = await w.cli(["version"]);
    assert.match(version.text, /^git mode: pinned$/m);
  });

  test("a source without git info gives vendored; --git-mode pinned is refused with a fix", async () => {
    const w = hostWorld();
    const plain = join(w.base, "plain");
    cpSync(w.manager, plain, { recursive: true });
    rmSync(join(plain, ".git"), { recursive: true, force: true });
    const ctx = createContext({ root: w.host, env: w.env });
    const refused = await installFromCommand(
      ctx,
      { from: plain, gitMode: "pinned", noSetup: true },
      noLauncher,
    );
    assert.equal(refused.code, 2);
    assert.match(refused.lines.join("\n"), /pinned mode needs a source that is a Git checkout/);
    assert.match(refused.lines.join("\n"), /git clone <url>/);
    assert.equal(existsSync(join(w.host, "scripts")), false);

    const result = await w.cli(["install", "--from", plain, "--no-setup"]);
    assert.equal(result.code, 0, result.text);
    assert.equal(w.lock().gitMode, "vendored");
  });

  test("a dirty or remote-less source is refused for pinned", async () => {
    const w = hostWorld();
    const ctx = createContext({ root: w.host, env: w.env });
    git(w.manager, "remote", "remove", "origin");
    const noRemote = await installFromCommand(
      ctx,
      { from: w.manager, gitMode: "pinned", noSetup: true },
      noLauncher,
    );
    assert.equal(noRemote.code, 2);
    assert.match(noRemote.lines.join("\n"), /needs an https or ssh `origin` remote/);
    git(w.manager, "remote", "add", "origin", "https://example.invalid/ai-agent-manager.git");
    appendFileSync(join(w.manager, "scripts/ai/lib/render.mjs"), "// dirty\n");
    const dirty = await installFromCommand(
      ctx,
      { from: w.manager, gitMode: "pinned", noSetup: true },
      noLauncher,
    );
    assert.equal(dirty.code, 2);
    assert.match(dirty.lines.join("\n"), /clean checkout/);
    const fallback = await installFromCommand(ctx, { from: w.manager, noSetup: true }, noLauncher);
    assert.equal(fallback.code, 0, fallback.lines.join("\n"));
    assert.equal(w.lock().gitMode, "vendored");
  });

  test("the mode of an existing lock cannot be switched by install", async () => {
    const w = await legacyWorld();
    const ctx = createContext({ root: w.host, env: w.env });
    const result = await installFromCommand(
      ctx,
      { from: w.manager, gitMode: "pinned", noSetup: true },
      noLauncher,
    );
    assert.equal(result.code, 2);
    assert.match(result.lines.join("\n"), /this project is in vendored mode/);
    assert.match(result.lines.join("\n"), /ai-agent git untrack/);
    const unknown = await installFromCommand(
      ctx,
      { from: w.manager, gitMode: "other", noSetup: true },
      noLauncher,
    );
    assert.match(unknown.lines.join("\n"), /unknown git mode "other"/);
  });

  test("a v0.1.0 lock without gitMode stays vendored on update and git untrack converts it", async () => {
    const w = await legacyWorld();
    assert.equal(w.lock().gitMode, undefined);
    const update = await w.install();
    assert.equal(update.code, 0, update.text);
    assert.equal(w.lock().gitMode, "vendored");
    assert.match(update.text, /created \.opencode\/ai-agent-bootstrap\.mjs/);
    assert.match(
      update.text,
      /^git mode: vendored; to stop tracking the engine files run `ai-agent git untrack`$/m,
    );
    assert.equal(w.tracked().includes("scripts/ai/ai-agent.mjs"), true);
    const untrack = await w.cli(["git", "untrack", "--yes", "--from", w.manager]);
    assert.equal(untrack.code, 0, untrack.text);
    assert.equal(w.lock().gitMode, "pinned");
  });

  test("project-owned files survive install, update and restore in pinned mode", async () => {
    const w = await installedWorld();
    w.write(".opencode/agents/own.md", "own agent\n");
    w.write(".opencode/local.json", '{"profile":"economy"}\n');
    const defaults = JSON.parse(w.read(".opencode/config/defaults.json"));
    defaults.profile = "quality";
    const custom = `${JSON.stringify(defaults, null, 2)}\n`;
    w.write(".opencode/config/defaults.json", custom);
    appendFileSync(join(w.manager, "scripts/ai/lib/render.mjs"), "// next\n");
    w.commit("next", w.manager);
    const update = await w.install();
    assert.equal(update.code, 0, update.text);
    assert.equal(w.lock().commit, git(w.manager, "rev-parse", "HEAD"));
    assert.equal(w.read(".opencode/agents/own.md"), "own agent\n");
    assert.equal(w.read(".opencode/local.json"), '{"profile":"economy"}\n');
    assert.equal(w.read(".opencode/config/defaults.json"), custom);
    assert.equal(w.lock().gitMode, "pinned");
    assert.deepEqual(
      w.tracked().filter((path) => path.startsWith("scripts/")),
      [],
    );
  });
});

describe("doctor lines", { skip }, () => {
  test("report the version, lock, mode and modified managed files", async () => {
    const w = await installedWorld();
    const clean = await w.cli(["doctor"]);
    assert.match(clean.text, /^OK\s+manager version: \d+\.\d+\.\d+/m);
    assert.match(clean.text, /^OK\s+install lock: version \d+\.\d+\.\d+ from v\d+\.\d+\.\d+/m);
    assert.match(clean.text, /^OK\s+git mode: pinned: the engine is ignored by Git/m);
    assert.match(clean.text, /^OK\s+managed files: all \d+ managed files match the lock/m);
    assert.match(clean.text, /^OK\s+git ignore: .*restorable engine/m);

    appendFileSync(join(w.host, "scripts/ai/lib/render.mjs"), "// local\n");
    rmSync(join(w.host, "scripts/ai/lib/redact.mjs"));
    const dirty = await w.cli(["doctor"]);
    assert.match(
      dirty.text,
      /^WARN\s+managed files: 1 managed file\(s\) differ from the lock: scripts\/ai\/lib\/render\.mjs/m,
    );
    assert.match(
      dirty.text,
      /^WARN\s+managed files: 1 managed file\(s\) are missing: scripts\/ai\/lib\/redact\.mjs; run `node \.opencode\/ai-agent-bootstrap\.mjs`/m,
    );
  });

  test("a project without a lock says so", async () => {
    const w = hostWorld();
    w.write(".opencode/config/defaults.json", "{}\n");
    const result = await w.cli(["doctor"]);
    assert.match(result.text, /^OK\s+install lock: not installed from a clone/m);
  });
});

describe("messages", { skip }, () => {
  test("follow AI_LANG while JSON output stays English", async () => {
    const w = await installedWorld();
    const uk = await w.cli(["version"], { extraEnv: { AI_LANG: "uk" } });
    assert.match(uk.text, /режим git: pinned/);
    const rollback = await w.cli(["install", "--rollback", "--backup", "20000101T000000Z"], {
      extraEnv: { AI_LANG: "uk" },
    });
    assert.equal(rollback.code, 2);
    assert.match(rollback.text, /^помилка: резервної копії "20000101T000000Z" не існує/);
    const json = await w.cli(["install", "--rollback", "--backup", "20000101T000000Z", "--json"], {
      extraEnv: { AI_LANG: "uk" },
    });
    assert.equal(JSON.parse(json.text).error, 'backup "20000101T000000Z" does not exist');
    const status = await w.cli(["git", "status"], { extraEnv: { AI_LANG: "uk" } });
    assert.match(status.text, /режим git: pinned/);
    assert.match(status.text, /відновлюваний рушій/);
  });

  test("a snapshot of the host is not changed by status commands", async () => {
    const w = await installedWorld();
    const before = snapshot(w.host);
    await w.cli(["git", "status"]);
    await w.cli(["version"]);
    assert.deepEqual(snapshot(w.host), before);
  });
});

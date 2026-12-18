import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createContext } from "../../scripts/ai/lib/context.mjs";
import { installFromCommand } from "../../scripts/ai/lib/cli/lifecycle.mjs";
import { BOOTSTRAP_PATH, jsonText } from "../../scripts/ai/lib/install-from.mjs";
import {
  BOOTSTRAP,
  cleanup,
  git,
  gitAvailable,
  hostWorld,
  installedTestsWorld,
  installedWorld,
  LOCK,
  snapshot,
  tempDir,
} from "./pinned-helpers.mjs";

after(cleanup);

const skip = !gitAvailable && "git is not available";
const noLauncher = { resolveLauncher: () => ({ ok: false, reason: "no launcher in this test" }) };

function engine(root, env, ...args) {
  const result = spawnSync(
    process.execPath,
    [join(root, "scripts/ai/ai-agent.mjs"), "--root", root, ...args],
    { cwd: root, encoding: "utf8", env },
  );
  return { code: result.status, text: `${result.stdout}${result.stderr}` };
}

function assertRestored(root, lock) {
  let managed = 0;
  for (const [path, entry] of Object.entries(lock.files)) {
    if (entry.kind !== "managed") continue;
    managed += 1;
    const file = join(root, path);
    assert.ok(existsSync(file), `${path} is restored`);
    assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), entry.sha256, path);
  }
  assert.ok(managed > 50, "the lock lists the engine files");
}

describe("clean checkout", { skip }, () => {
  test("a pinned host is restored by the bootstrap in a fresh clone", async () => {
    const w = hostWorld();
    const installed = await w.install();
    assert.equal(installed.code, 0, installed.text);
    const lock = w.lock();
    assert.equal(lock.gitMode, "pinned");
    w.commit("install the manager");
    assert.deepEqual(
      w.tracked().filter((path) => path.startsWith("scripts/") || path.startsWith("tests/")),
      [],
    );

    const copy = join(tempDir("ai-agent-clone-"), "host");
    git(w.base, "clone", "-q", w.host, copy);
    assert.equal(existsSync(join(copy, "scripts")), false, "the clone has no engine");
    assert.ok(existsSync(join(copy, BOOTSTRAP)));

    const first = w.bootstrap(["--remote", w.manager], { root: copy });
    assert.equal(first.code, 0, first.text);
    assertRestored(copy, lock);
    assert.equal(readFileSync(join(copy, LOCK), "utf8"), w.read(LOCK), "the lock is unchanged");
    assert.equal(git(copy, "status", "--porcelain"), "", "the clone stays clean");
    assert.deepEqual(readFileSync(join(copy, ".gitignore"), "utf8"), w.read(".gitignore"));

    assert.equal(engine(copy, w.env, "validate").code, 0);
    const version = engine(copy, w.env, "version");
    assert.equal(version.code, 0, version.text);
    assert.match(version.text, /git mode: pinned/);
    assert.match(version.text, /locally modified: 0/);

    const before = snapshot(copy);
    const second = w.bootstrap(["--remote", w.manager], { root: copy });
    assert.equal(second.code, 0, second.text);
    assert.match(second.text, /up to date/);
    assert.deepEqual(snapshot(copy), before);
    assert.equal(git(copy, "status", "--porcelain"), "");
  });

  test("a v0.1.0 host converted by git untrack is restored in a fresh clone", async () => {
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
    w.commit("host with the vendored engine");
    assert.ok(w.tracked().includes("scripts/ai/ai-agent.mjs"));

    const update = await w.install();
    assert.equal(update.code, 0, update.text);
    const untrack = await w.cli(["git", "untrack", "--yes", "--from", w.manager]);
    assert.equal(untrack.code, 0, untrack.text);
    w.commit("stop tracking the engine");
    assert.deepEqual(
      w.tracked().filter((path) => path.startsWith("scripts/")),
      [],
    );
    assert.ok(w.tracked().includes(BOOTSTRAP));

    const copy = join(tempDir("ai-agent-clone-"), "host");
    git(w.base, "clone", "-q", w.host, copy);
    const lock = w.lock();
    assert.equal(lock.gitMode, "pinned");
    const restored = w.bootstrap(["--remote", w.manager], { root: copy });
    assert.equal(restored.code, 0, restored.text);
    assertRestored(copy, lock);
    assert.equal(git(copy, "status", "--porcelain"), "", "the restore leaves the clone clean");
    assert.equal(engine(copy, w.env, "validate").code, 0);
    assert.equal(git(copy, "status", "--porcelain"), "");
  });

  test("a pinned host with tests is restored without changing anything tracked", async () => {
    const w = await installedTestsWorld();
    const lock = w.lock();
    assert.equal(lock.withTests, true);
    assert.ok(Object.keys(lock.files).some((path) => path.startsWith("tests/ai/")));
    assert.deepEqual(
      w.tracked().filter((path) => path.startsWith("scripts/") || path.startsWith("tests/")),
      [],
    );
    assert.ok(blockEntries(w.read(".gitignore")).includes("tests/ai/"));

    const copy = join(tempDir("ai-agent-clone-"), "host");
    git(w.base, "clone", "-q", w.host, copy);
    assert.equal(existsSync(join(copy, "tests")), false);
    const first = w.bootstrap(["--remote", w.manager], { root: copy });
    assert.equal(first.code, 0, first.text);
    assertRestored(copy, lock);
    assert.ok(existsSync(join(copy, "tests/ai/pinned-helpers.mjs")), "tests/ai is restored");
    assertTrackedFilesUnchanged(w, copy);
    assert.equal(git(copy, "status", "--porcelain"), "", "the clone stays clean");

    const before = snapshot(copy);
    const second = w.bootstrap(["--remote", w.manager], { root: copy });
    assert.equal(second.code, 0, second.text);
    assert.match(second.text, /up to date/);
    assert.deepEqual(snapshot(copy), before);
    assert.equal(git(copy, "status", "--porcelain"), "");
  });

  test("a pinned host without tests keeps every tracked file byte for byte", async () => {
    const w = await installedWorld();
    const copy = join(tempDir("ai-agent-clone-"), "host");
    git(w.base, "clone", "-q", w.host, copy);
    const first = w.bootstrap(["--remote", w.manager], { root: copy });
    assert.equal(first.code, 0, first.text);
    assertTrackedFilesUnchanged(w, copy);
    assert.equal(
      existsSync(join(copy, "tests")),
      false,
      "tests are not installed without the flag",
    );
    assert.equal(
      blockEntries(readFileSync(join(copy, ".gitignore"), "utf8")).includes("tests/ai/"),
      false,
    );
    assert.equal(git(copy, "status", "--porcelain"), "");
  });
});

function blockEntries(text) {
  return /# >>> ai-agent-manager[\s\S]*# <<< ai-agent-manager/.exec(text)[0].split("\n");
}

function assertTrackedFilesUnchanged(host, copy) {
  for (const path of ["package.json", ".gitignore", ".gitattributes", LOCK, BOOTSTRAP]) {
    assert.equal(readFileSync(join(copy, path), "utf8"), host.read(path), `${path} is unchanged`);
  }
}

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  BOOTSTRAP,
  LOCK,
  cleanup,
  git,
  gitAvailable,
  hostWorld,
  installedWorld,
  tempDir,
} from "./pinned-helpers.mjs";

after(cleanup);

const skip = !gitAvailable && "git is not available";

async function windowsLikeClone(...installArgs) {
  const w = hostWorld();
  git(w.host, "rm", "-q", ".gitattributes");
  git(w.host, "commit", "-q", "-m", "no attributes");
  git(w.host, "config", "core.autocrlf", "true");
  const installed = await w.install(...installArgs);
  assert.equal(installed.code, 0, installed.text);
  assert.match(installed.text, /^created: \.gitattributes managed block$/m);
  assert.match(w.read(".gitattributes"), /^\.opencode\/ai-agent-bootstrap\.mjs text eol=lf$/m);
  assert.match(w.read(".gitattributes"), /^\.opencode\/ai-agent-manager\.lock\.json text eol=lf$/m);
  w.commit("install the manager");
  const copy = join(tempDir("ai-agent-clone-"), "host");
  git(w.base, "clone", "-q", "--config", "core.autocrlf=true", w.host, copy);
  assert.ok(
    readFileSync(join(copy, ".opencode/agents/planner.md"), "utf8").includes("\r\n"),
    "the clone converts ordinary text files",
  );
  assert.equal(readFileSync(join(copy, BOOTSTRAP), "utf8").includes("\r"), false);
  assert.equal(readFileSync(join(copy, LOCK), "utf8").includes("\r"), false);
  return { w, copy };
}

describe("line endings of the bootstrap", { skip }, () => {
  test("seed files with CRLF count as unchanged and upstream changes still arrive", async () => {
    const { w, copy } = await windowsLikeClone();
    const boot = w.bootstrap(["--remote", w.manager], { root: copy });
    assert.equal(boot.code, 0, boot.text);
    assert.equal(git(copy, "status", "--porcelain"), "", "the restore leaves the clone clean");

    const first = await w.cli(["install", "--from", w.manager], { root: copy });
    assert.equal(first.code, 0, first.text);
    assert.match(first.text, /unchanged \d+, conflicts 0, kept 0, deleted 0/);
    assert.equal(first.text.includes("customized"), false, first.text);
    assert.ok(readFileSync(join(copy, ".opencode/agents/planner.md"), "utf8").includes("\r\n"));

    for (const seed of ["planner", "qa"]) {
      const file = join(w.manager, `.opencode/agents/${seed}.md`);
      writeFileSync(file, `${readFileSync(file, "utf8")}\nupstream change\n`);
    }
    w.commit("upstream seed changes", w.manager);
    const qa = join(copy, ".opencode/agents/qa.md");
    writeFileSync(qa, `${readFileSync(qa, "utf8")}my own rule\r\n`);

    const update = await w.cli(["install", "--from", w.manager], { root: copy });
    assert.equal(update.code, 0, update.text);
    assert.match(update.text, /^updated \.opencode\/agents\/planner\.md$/m);
    assert.match(update.text, /^kept \(customized\): \.opencode\/agents\/qa\.md$/m);
    assert.ok(
      readFileSync(join(copy, ".opencode/agents/planner.md"), "utf8").includes("upstream change"),
    );
    const kept = readFileSync(qa, "utf8");
    assert.ok(kept.includes("my own rule") && !kept.includes("upstream change"));
  });

  test("a CRLF clone of a host with tests stays clean after the bootstrap", async () => {
    const { w, copy } = await windowsLikeClone("--with-tests");
    const lock = w.lock();
    assert.equal(lock.withTests, true);
    const boot = w.bootstrap(["--remote", w.manager], { root: copy });
    assert.equal(boot.code, 0, boot.text);
    assert.equal(git(copy, "status", "--porcelain"), "");
    assert.ok(existsSync(join(copy, "tests/ai/pinned-helpers.mjs")));
    assert.equal(readFileSync(join(copy, LOCK), "utf8"), w.read(LOCK));
    assert.match(readFileSync(join(copy, ".gitignore"), "utf8"), /^tests\/ai\/$/m);
    const again = w.bootstrap(["--remote", w.manager], { root: copy });
    assert.match(again.text, /up to date/);
    assert.equal(git(copy, "status", "--porcelain"), "");
  });

  test("a Windows-like clone works when the host had no .gitattributes before the install", async () => {
    const { w, copy } = await windowsLikeClone();
    const boot = w.bootstrap(["--remote", w.manager], { root: copy });
    assert.equal(boot.code, 0, boot.text);
    const version = await w.cli(["version"], { root: copy });
    assert.equal(version.code, 0, version.text);
    assert.match(version.text, /^locally modified: 0$/m);
    const update = await w.cli(["install", "--from", w.manager], { root: copy });
    assert.equal(update.code, 0, update.text);
    assert.match(update.text, /conflicts 0/);
    const untrack = await w.cli(["git", "untrack", "--yes", "--from", w.manager], { root: copy });
    assert.equal(untrack.code, 0, untrack.text);
    const removed = await w.cli(["uninstall", "--managed", "--yes"], { root: copy });
    assert.equal(removed.code, 0, removed.text);
    assert.equal(removed.text.includes("kept (changed locally)"), false, removed.text);
    assert.equal(existsSync(join(copy, LOCK)), false);
    assert.equal(existsSync(join(copy, BOOTSTRAP)), false);
  });

  test("a bootstrap that is already CRLF is still treated as unchanged", async () => {
    const w = await installedWorld();
    w.write(BOOTSTRAP, w.read(BOOTSTRAP).replace(/\n/g, "\r\n"));
    assert.ok(w.read(BOOTSTRAP).includes("\r\n"));

    const version = await w.cli(["version"]);
    assert.match(version.text, /^locally modified: 0$/m);
    const boot = w.bootstrap();
    assert.equal(boot.code, 0, boot.text);
    assert.match(boot.text, /up to date/);
    const update = await w.install();
    assert.equal(update.code, 0, update.text);
    assert.match(update.text, /created 0, updated 0, unchanged \d+, conflicts 0/);
    assert.ok(w.read(BOOTSTRAP).includes("\r\n"), "the file is not rewritten");
    const untrack = await w.cli(["git", "untrack", "--yes", "--from", w.manager]);
    assert.equal(untrack.code, 0, untrack.text);
    const doctor = await w.cli(["doctor"]);
    assert.match(doctor.text, /^OK\s+managed files: all \d+ managed files match the lock$/m);
    const plan = await w.cli(["uninstall", "--managed"]);
    assert.match(plan.text, /^remove: \.opencode\/ai-agent-bootstrap\.mjs \(bootstrap\)$/m);
    assert.equal(plan.text.includes("keep (changed locally)"), false);
  });

  test("any managed text file in CRLF is unchanged and a real edit is not", async () => {
    const w = await installedWorld();
    const file = "scripts/ai/lib/render.mjs";
    w.write(file, w.read(file).replace(/\n/g, "\r\n"));
    const version = await w.cli(["version"]);
    assert.match(version.text, /^locally modified: 0$/m);
    const plan = await w.cli(["uninstall", "--managed"]);
    assert.equal(plan.text.includes("keep (changed locally)"), false, plan.text);
    w.write(file, `${w.read(file)}// edit\r\n`);
    assert.match((await w.cli(["version"])).text, /^locally modified: 1$/m);
    assert.match((await w.cli(["uninstall", "--managed"])).text, /^keep \(changed locally\): /m);
  });

  test("a lock that only differs in line endings is not rewritten and the block gains its line", async () => {
    const w = await installedWorld();
    const crlf = w.read(LOCK).replace(/\n/g, "\r\n");
    w.write(LOCK, crlf);
    const attributes = w
      .read(".gitattributes")
      .replace(/^\.opencode\/ai-agent-manager\.lock\.json.*\n/m, "");
    w.write(".gitattributes", attributes);
    const result = await w.install();
    assert.equal(result.code, 0, result.text);
    assert.equal(result.text.includes("backup:"), false, result.text);
    assert.equal(w.read(LOCK), crlf, "the lock keeps its bytes");
    assert.match(result.text, /^updated: \.gitattributes managed block$/m);
    assert.match(
      w.read(".gitattributes"),
      /^\.opencode\/ai-agent-manager\.lock\.json text eol=lf$/m,
    );
  });

  test("a tampered bootstrap is still detected", async () => {
    const w = await installedWorld();
    w.write(BOOTSTRAP, `${w.read(BOOTSTRAP)}// tampered\n`);
    const version = await w.cli(["version"]);
    assert.match(version.text, /^locally modified: 1$/m);
    rmSync(join(w.host, "scripts"), { recursive: true, force: true });
    const boot = w.bootstrap(["--remote", w.manager]);
    assert.equal(boot.code, 1, boot.text);
  });

  test("git status lists .gitattributes as project-owned", async () => {
    const w = await installedWorld();
    const status = JSON.parse((await w.cli(["git", "status", "--json"])).text);
    const entry = status.files.find((file) => file.path === ".gitattributes");
    assert.deepEqual([entry?.class, entry?.state], ["owned", "tracked"]);
  });
});

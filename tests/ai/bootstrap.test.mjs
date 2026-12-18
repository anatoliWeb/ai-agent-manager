import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  BOOTSTRAP,
  cleanup,
  commitAll,
  git,
  gitAvailable,
  hostWorld,
  installedTestsWorld,
  installedWorld,
  LOCK,
  sha,
  snapshot,
} from "./pinned-helpers.mjs";

after(cleanup);

const ENGINE = "scripts/ai/ai-agent.mjs";
const PLUGIN = ".opencode/plugins/ai-agent-manager.js";

function removeEngine(w) {
  rmSync(join(w.host, "scripts"), { recursive: true, force: true });
  rmSync(join(w.host, PLUGIN), { force: true });
}

function hooksOf(w) {
  const dir = join(w.host, ".git", "hooks");
  return readdirSync(dir)
    .sort()
    .map((name) => `${name}:${sha(join(dir, name))}`);
}

describe("bootstrap", { skip: !gitAvailable && "git is not available" }, () => {
  test("restores the engine from a remote, verifies it and is idempotent", async () => {
    const w = await installedWorld();
    const lock = w.lock();
    assert.equal(lock.gitMode, "pinned");
    removeEngine(w);
    const first = w.bootstrap(["--remote", w.manager]);
    assert.equal(first.code, 0, first.text);
    assert.match(first.text, /verified: commit, tag, manifest and \d+ managed files/);
    for (const [path, entry] of Object.entries(lock.files)) {
      if (entry.kind === "managed") assert.equal(sha(join(w.host, path)), entry.sha256, path);
    }
    assert.ok(existsSync(join(w.base, "cache", lock.commit)));
    assert.equal(w.read(LOCK), JSON.stringify(lock, null, 2) + "\n");
    assert.equal(git(w.host, "status", "--porcelain"), "", "nothing tracked changed");

    const before = snapshot(w.host);
    const second = w.bootstrap(["--remote", w.manager]);
    assert.equal(second.code, 0, second.text);
    assert.match(second.text, /up to date/);
    assert.deepEqual(snapshot(w.host), before);
    assert.equal(git(w.host, "status", "--porcelain"), "");
  });

  test("a host installed with tests restores tests/ai and changes nothing tracked", async () => {
    const w = await installedTestsWorld();
    const lock = w.lock();
    assert.equal(lock.withTests, true);
    rmSync(join(w.host, "tests"), { recursive: true, force: true });
    removeEngine(w);
    const result = w.bootstrap(["--remote", w.manager]);
    assert.equal(result.code, 0, result.text);
    const tests = Object.entries(lock.files).filter(([path]) => path.startsWith("tests/ai/"));
    assert.ok(tests.length > 10);
    for (const [path, entry] of tests) assert.equal(sha(join(w.host, path)), entry.sha256, path);
    assert.equal(w.read(LOCK), JSON.stringify(lock, null, 2) + "\n");
    assert.equal(git(w.host, "status", "--porcelain"), "");
  });

  test("--with-tests is passed only when the lock asks for tests", async () => {
    const w = await installedWorld();
    removeEngine(w);
    const result = w.bootstrap(["--remote", w.manager]);
    assert.equal(result.code, 0, result.text);
    assert.equal(existsSync(join(w.host, "tests")), false);
    assert.equal(w.lock().withTests, false);
  });

  test("uses the cache without a network or a remote", async () => {
    const w = await installedWorld();
    assert.equal(w.bootstrap(["--verify-source", "--remote", w.manager]).code, 0);
    removeEngine(w);
    const unusable = w.lock();
    unusable.remote = "https://example.invalid/unreachable.git";
    w.write(LOCK, `${JSON.stringify(unusable, null, 2)}\n`);
    const result = w.bootstrap();
    assert.equal(result.code, 0, result.text);
    assert.ok(existsSync(join(w.host, ENGINE)));
  });

  test("--check writes nothing to the project", async () => {
    const w = await installedWorld();
    removeEngine(w);
    const before = snapshot(w.host);
    const result = w.bootstrap(["--check", "--from", w.manager]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /check only: nothing was written/);
    assert.deepEqual(snapshot(w.host), before);
    assert.equal(existsSync(join(w.host, ENGINE)), false);
    assert.equal(existsSync(join(w.base, "cache")), false);
  });

  test("never installs a Git hook", async () => {
    const w = await installedWorld();
    const hooks = hooksOf(w);
    removeEngine(w);
    assert.equal(w.bootstrap(["--from", w.manager]).code, 0);
    assert.deepEqual(hooksOf(w), hooks);
    assert.equal(existsSync(join(w.host, ".git", "hooks", "post-checkout")), false);
  });

  test("a source at another commit is refused before anything is written", async () => {
    const w = await installedWorld();
    appendFileSync(join(w.manager, "scripts/ai/lib/context.mjs"), "// next release\n");
    commitAll(w.manager, "next");
    removeEngine(w);
    const before = snapshot(w.host);
    const result = w.bootstrap(["--from", w.manager]);
    assert.equal(result.code, 1, result.text);
    assert.match(result.text, /is not the pinned/);
    assert.match(result.text, /scripts\/ai\/lib\/context\.mjs differs from the lock/);
    assert.deepEqual(snapshot(w.host), before);
  });

  test("a tampered source file is refused", async () => {
    const w = await installedWorld();
    appendFileSync(join(w.manager, "scripts/ai/lib/render.mjs"), "// tampered\n");
    removeEngine(w);
    const before = snapshot(w.host);
    const result = w.bootstrap(["--from", w.manager]);
    assert.equal(result.code, 1, result.text);
    assert.match(result.text, /scripts\/ai\/lib\/render\.mjs differs from the lock/);
    assert.match(result.text, /uncommitted changes/);
    assert.deepEqual(snapshot(w.host), before);
  });

  test("a manifest with another version is refused", async () => {
    const w = await installedWorld();
    const lock = w.lock();
    lock.version = "9.9.9";
    w.write(LOCK, `${JSON.stringify(lock, null, 2)}\n`);
    removeEngine(w);
    const result = w.bootstrap(["--from", w.manager]);
    assert.equal(result.code, 1, result.text);
    assert.match(result.text, /manifest version .* is not the pinned 9\.9\.9/);
    assert.equal(existsSync(join(w.host, ENGINE)), false);
  });

  test("a tag that points elsewhere is refused", async () => {
    const w = await installedWorld();
    const lock = w.lock();
    lock.ref = "other";
    git(w.manager, "commit", "--allow-empty", "-q", "-m", "empty");
    git(w.manager, "tag", "-f", "other");
    w.write(LOCK, `${JSON.stringify(lock, null, 2)}\n`);
    removeEngine(w);
    const result = w.bootstrap(["--from", w.manager]);
    assert.equal(result.code, 1, result.text);
    assert.match(result.text, /tag other points to/);
  });

  test("a missing or incomplete lock exits 2", async () => {
    const w = hostWorld();
    w.write(BOOTSTRAP, readFileSync(join(w.manager, BOOTSTRAP), "utf8"));
    const missing = w.bootstrap();
    assert.equal(missing.code, 2, missing.text);
    assert.match(missing.text, /ai-agent-manager\.lock\.json not found/);

    w.write(LOCK, JSON.stringify({ lockVersion: 1, name: "ai-agent-manager", files: {} }));
    const incomplete = w.bootstrap();
    assert.equal(incomplete.code, 2, incomplete.text);
    assert.match(incomplete.text, /no version, commit and remote/);

    assert.equal(w.bootstrap(["--bogus"]).code, 2);
    assert.equal(w.bootstrap(["--from"]).code, 2);
  });

  test("a lock key outside the project exits 2", async () => {
    const w = await installedWorld();
    const lock = w.lock();
    lock.files["../outside.txt"] = { kind: "managed", sha256: "a".repeat(64) };
    w.write(LOCK, `${JSON.stringify(lock, null, 2)}\n`);
    const result = w.bootstrap(["--from", w.manager]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /invalid entry/);
  });

  test("a remote that is not a repository fails cleanly and leaves no partial cache", async () => {
    const w = await installedWorld();
    removeEngine(w);
    mkdirSync(join(w.base, "not-a-repo"));
    const result = w.bootstrap(["--remote", join(w.base, "not-a-repo")]);
    assert.equal(result.code, 1, result.text);
    assert.match(result.text, /git clone failed/);
    const cache = join(w.base, "cache");
    assert.deepEqual(existsSync(cache) ? readdirSync(cache) : [], []);
    assert.equal(existsSync(join(w.host, ENGINE)), false);
  });

  test("--remote accepts only an https or ssh address or an existing folder", async () => {
    const w = await installedWorld();
    removeEngine(w);
    const bad = [
      "-x",
      "--upload-pack=touch pwned",
      "ext::sh -c touch pwned",
      "file::/tmp/x",
      "http://example.invalid/x.git",
      join(w.base, "missing-folder"),
    ];
    for (const remote of bad) {
      const result = w.bootstrap(["--remote", remote]);
      assert.equal(result.code, 2, `${remote}: ${result.text}`);
      assert.match(result.text, /unusable --remote/);
    }
    assert.equal(existsSync(join(w.base, "cache")), false);
    assert.equal(existsSync(join(w.host, "pwned")), false);
  });

  test("credentials are never printed", async () => {
    const w = await installedWorld();
    removeEngine(w);
    const noProxy = { HTTPS_PROXY: "", https_proxy: "", ALL_PROXY: "", all_proxy: "" };
    const result = w.bootstrap(["--remote", "https://user:topsecret@127.0.0.1:9/x.git"], {
      extraEnv: noProxy,
    });
    assert.equal(result.code, 1, result.text);
    assert.equal(result.text.includes("topsecret"), false, result.text);
    assert.match(result.text, /cloning https:\/\/\*\*\*@127\.0\.0\.1:9\/x\.git/);
  });

  test("an ssh user name stays in the clone address", async () => {
    const w = await installedWorld();
    const lock = w.lock();
    lock.remote = "ssh://git@example.invalid/x.git";
    w.write(LOCK, `${JSON.stringify(lock, null, 2)}\n`);
    removeEngine(w);
    const result = w.bootstrap([], {
      extraEnv: { GIT_SSH_COMMAND: "no-such-ssh-command-for-tests" },
    });
    assert.equal(result.code, 1, result.text);
    assert.match(result.text, /cloning ssh:\/\/git@example\.invalid\/x\.git/);
  });

  test("a poisoned cache entry is reported with its path and never deleted", async () => {
    const w = await installedWorld();
    assert.equal(w.bootstrap(["--verify-source", "--remote", w.manager]).code, 0);
    const cached = join(w.base, "cache", w.lock().commit);
    appendFileSync(join(cached, "scripts/ai/lib/render.mjs"), "// poisoned\n");
    removeEngine(w);
    const result = w.bootstrap();
    assert.equal(result.code, 1, result.text);
    assert.match(result.text, /scripts\/ai\/lib\/render\.mjs differs from the lock/);
    assert.ok(result.text.includes(cached), result.text);
    assert.match(result.text, /never deleted automatically/);
    assert.ok(existsSync(cached), "the folder is still there");
    assert.equal(existsSync(join(w.host, ENGINE)), false);
  });

  test("project-owned files survive a restore", async () => {
    const w = await installedWorld();
    w.write(".opencode/agents/own.md", "my own agent\n");
    w.write(".opencode/local.json", '{"profile":"economy"}\n');
    const defaults = JSON.parse(w.read(".opencode/config/defaults.json"));
    defaults.profile = "quality";
    w.write(".opencode/config/defaults.json", `${JSON.stringify(defaults, null, 2)}\n`);
    const keep = (path) => w.read(path);
    const owned = [
      ".opencode/agents/own.md",
      ".opencode/local.json",
      ".opencode/config/defaults.json",
      "AGENTS.md",
    ];
    const before = owned.map(keep);
    removeEngine(w);
    const result = w.bootstrap(["--remote", w.manager]);
    assert.equal(result.code, 0, result.text);
    assert.deepEqual(owned.map(keep), before);
    assert.equal(w.lock().gitMode, "pinned");
  });

  test("the main messages follow AI_LANG", async () => {
    const w = await installedWorld();
    const result = w.bootstrap([], { extraEnv: { AI_LANG: "uk" } });
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /актуально/);
    writeFileSync(join(w.host, LOCK), "{");
    const broken = w.bootstrap([], { extraEnv: { AI_LANG: "uk" } });
    assert.equal(broken.code, 2);
    assert.match(broken.text, /помилка:/);
  });
});

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { createContext, findRoot, isSubmoduleCheckout } from "../../scripts/ai/lib/context.mjs";
import {
  REAL_ROOT,
  SUBMODULE,
  cleanup,
  git,
  gitAvailable,
  installedSubmoduleModeWorld,
  submoduleRemote,
  submoduleWorld,
  tempDir,
} from "./pinned-helpers.mjs";

after(cleanup);

const skip = !gitAvailable && "git is not available";
const real = (path) => realpathSync(path).toLowerCase();
const rootFrom = (cwd, env = {}, engine) => real(findRoot({ env, cwd, engine }));
const insideSubmodule = isSubmoduleCheckout(REAL_ROOT);
const skipInside = insideSubmodule && "the manager tests run inside a submodule checkout";

function fake(dir, { git: kind = null, marker = false, lock = false, manifest = false } = {}) {
  const put = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  mkdirSync(dir, { recursive: true });
  const gitlinks = {
    dir: () => mkdirSync(join(dir, ".git"), { recursive: true }),
    submodule: () => put(".git", "gitdir: ../.git/modules/sub\n"),
    submoduleWindows: () => put(".git", "gitdir: C:\\work\\host\\.git\\modules\\sub\n"),
    worktree: () => put(".git", `gitdir: ${dirname(dir)}/modules/repo/.git/worktrees/tree\n`),
    lookalike: () => put(".git", "gitdir: /srv/modules/repo\n"),
  };
  gitlinks[kind]?.();
  if (marker) put(".opencode/config/defaults.json", "{}\n");
  if (lock) put(".opencode/ai-agent-manager.lock.json", "{}\n");
  if (manifest) put("scripts/ai/manifest.json", '{"name":"ai-agent-manager"}\n');
  return dir;
}

async function runInside(cwd, argv, env = {}) {
  const lines = [];
  const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
  const previous = process.cwd();
  process.chdir(cwd);
  try {
    const code = await runCli(argv, {
      io,
      env: { ...process.env, AI_LANG: "en", ...env },
      deps: { resolveLauncher: () => ({ ok: false, reason: "no launcher in this test" }), io },
    });
    return { code, text: lines.join("\n") };
  } finally {
    process.chdir(previous);
  }
}

describe("project root detection", { skip }, () => {
  test(
    "the manager repository resolves to itself from its root and from a subfolder",
    { skip: skipInside },
    () => {
      assert.equal(rootFrom(REAL_ROOT), real(REAL_ROOT));
      assert.equal(rootFrom(join(REAL_ROOT, "scripts", "ai", "lib")), real(REAL_ROOT));
      assert.equal(rootFrom(join(REAL_ROOT, "tests")), real(REAL_ROOT));
    },
  );

  test("a host resolves from its root, a subfolder and a nested repository", async () => {
    const w = await installedSubmoduleModeWorld();
    mkdirSync(join(w.host, "src", "deep"), { recursive: true });
    assert.equal(rootFrom(w.host), real(w.host));
    assert.equal(rootFrom(join(w.host, "src", "deep")), real(w.host));
    assert.equal(rootFrom(join(w.host, ".opencode", "agents")), real(w.host));

    git(w.base, "init", "-q");
    assert.equal(rootFrom(join(w.host, "src")), real(w.host), "a host inside another repository");
  });

  test("from inside the submodule the root is the host, also before the first install", async () => {
    const installed = await installedSubmoduleModeWorld();
    assert.equal(rootFrom(installed.sub), real(installed.host));
    assert.equal(rootFrom(join(installed.sub, "scripts", "ai", "lib")), real(installed.host));
    assert.equal(rootFrom(join(installed.sub, ".opencode", "config")), real(installed.host));

    const fresh = submoduleWorld();
    assert.equal(
      rootFrom(fresh.sub, {}, fresh.sub),
      real(fresh.host),
      "its own engine, no install",
    );
    assert.equal(rootFrom(join(fresh.sub, "scripts"), {}, fresh.sub), real(fresh.host));
    assert.equal(
      rootFrom(fresh.sub, {}, REAL_ROOT),
      real(REAL_ROOT),
      "another engine never adopts a project that has no install",
    );
  });

  test("a linked worktree of the host is a root of its own", async () => {
    const w = await installedSubmoduleModeWorld();
    const tree = join(tempDir("ai-agent-tree-"), "tree");
    git(w.host, "worktree", "add", "-q", "--detach", tree);
    assert.equal(rootFrom(tree), real(tree));
  });

  test("AI_AGENT_ROOT wins over everything", async () => {
    const w = await installedSubmoduleModeWorld();
    const other = tempDir("ai-agent-other-");
    assert.equal(rootFrom(w.sub, { AI_AGENT_ROOT: other }), real(other));
    assert.equal(createContext({ env: { AI_AGENT_ROOT: other } }).root, other);
  });

  test("outside every project the engine location decides", { skip: skipInside }, () => {
    assert.equal(rootFrom(tempDir("ai-agent-away-")), real(REAL_ROOT));
  });

  describe("matrix of synthetic checkouts", () => {
    const base = () => tempDir("ai-agent-matrix-");

    test("outside every project a standalone engine is its own root", () => {
      const engine = fake(join(base(), "engine"), { git: "dir", marker: true, manifest: true });
      assert.equal(rootFrom(tempDir("ai-agent-away-"), {}, engine), real(engine));
    });

    test("a host that is a submodule of a monorepo resolves to itself", () => {
      const mono = fake(join(base(), "mono"), { git: "dir", marker: true, lock: true });
      const host = fake(join(mono, "apps", "host"), {
        git: "submodule",
        marker: true,
        lock: true,
        manifest: true,
      });
      const engine = fake(join(base(), "engine"), { git: "dir", marker: true });
      mkdirSync(join(host, "src"), { recursive: true });
      assert.equal(rootFrom(host, {}, engine), real(host));
      assert.equal(rootFrom(join(host, "src"), {}, engine), real(host));
      assert.equal(rootFrom(join(host, "scripts", "ai"), {}, engine), real(host));
    });

    test("the manager checkout of a monorepo is skipped, with or without a drive path", () => {
      for (const kind of ["submodule", "submoduleWindows"]) {
        const mono = fake(join(base(), "mono"), { git: "dir", marker: true });
        const manager = fake(join(mono, "tools", "mgr"), {
          git: kind,
          marker: true,
          manifest: true,
        });
        assert.equal(rootFrom(manager, {}, manager), real(mono), kind);
        assert.equal(rootFrom(join(manager, "scripts"), {}, manager), real(mono), kind);
      }
    });

    test("a linked worktree under a folder named modules is not a submodule", () => {
      const tree = fake(join(base(), "modules", "tree"), { git: "worktree", marker: true });
      const engine = fake(join(base(), "engine"), { git: "dir", marker: true });
      assert.equal(isSubmoduleCheckout(tree), false);
      assert.equal(rootFrom(tree, {}, engine), real(tree));
      const lookalike = fake(join(base(), "look"), {
        git: "lookalike",
        marker: true,
        manifest: true,
      });
      assert.equal(isSubmoduleCheckout(lookalike), false);
      assert.equal(rootFrom(lookalike, {}, engine), real(lookalike));
    });

    test("a real submodule gitdir is recognised in both separator styles", () => {
      for (const kind of ["submodule", "submoduleWindows"]) {
        assert.equal(isSubmoduleCheckout(fake(join(base(), kind), { git: kind })), true, kind);
      }
    });

    test("a standalone engine never adopts the superproject of an unrelated submodule", () => {
      const unrelated = fake(join(base(), "unrelated"), { git: "dir" });
      const library = fake(join(unrelated, "vendor", "lib"), { git: "submodule" });
      const lookalike = fake(join(unrelated, "vendor", "tool"), {
        git: "submodule",
        manifest: true,
      });
      const engine = fake(join(base(), "engine"), { git: "dir", marker: true });
      assert.equal(rootFrom(library, {}, engine), real(engine));
      assert.equal(rootFrom(lookalike, {}, engine), real(engine), "another manager checkout");
    });

    test("a project with an install still gets the manager checkout of another engine", () => {
      const host = fake(join(base(), "host"), { git: "dir", lock: true });
      const manager = fake(join(host, "tools", "mgr"), { git: "submodule", manifest: true });
      const engine = fake(join(base(), "engine"), { git: "dir", marker: true });
      assert.equal(rootFrom(manager, {}, engine), real(host));
    });

    test("the engine of a registered submodule finds a host that has no install yet", () => {
      const host = fake(join(base(), "host"), { git: "dir" });
      const manager = fake(join(host, "tools", "mgr"), { git: "submodule", manifest: true });
      assert.equal(rootFrom(tempDir("ai-agent-away-"), {}, manager), real(host));
      assert.equal(rootFrom(manager, {}, manager), real(host));
    });
  });

  test("the engine of a submodule finds its host from any folder", async () => {
    const w = await installedSubmoduleModeWorld();
    const env = { ...process.env };
    delete env.AI_AGENT_ROOT;
    const result = spawnSync(
      process.execPath,
      [join(w.sub, "scripts", "ai", "ai-agent.mjs"), "version", "--json"],
      { cwd: tempDir("ai-agent-away-"), encoding: "utf8", env },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).lock.gitMode, "submodule");
  });

  test("commands started in the submodule work for the host, --root still wins", async () => {
    const w = await installedSubmoduleModeWorld();
    w.write(".opencode/local.json", `${JSON.stringify({ profile: "economy" })}\n`);
    const version = await runInside(w.sub, ["version", "--json"]);
    assert.equal(version.code, 0, version.text);
    assert.equal(JSON.parse(version.text).lock.gitMode, "submodule");
    const status = await runInside(join(w.sub, "scripts", "ai"), ["status"]);
    assert.equal(status.code, 0, status.text);
    assert.match(status.text, /economy/);

    submoduleRemote();
    const elsewhere = tempDir("ai-agent-elsewhere-");
    const explicit = await runInside(w.sub, ["--root", elsewhere, "version", "--json"]);
    assert.equal(JSON.parse(explicit.text).installed, false);
    const viaEnv = await runInside(w.sub, ["version", "--json"], { AI_AGENT_ROOT: elsewhere });
    assert.equal(JSON.parse(viaEnv.text).installed, false);
    assert.ok(SUBMODULE);
  });
});

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { resolveProfile } from "../../scripts/ai/lib/router.mjs";
import { readState, updateState } from "../../scripts/ai/lib/state.mjs";
import { load, makeRepo, NOW, openProvider } from "./helpers.mjs";

const repos = [];
after(() => repos.forEach((repo) => repo.cleanup()));

function setup(files = {}) {
  const repo = makeRepo();
  repos.push(repo);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(repo.root, name), text);
  const lines = [];
  const io = { out: (l) => lines.push(l), err: (l) => lines.push(l) };
  const deps = {
    resolveLauncher: () => ({ ok: false, reason: "no launcher in this test" }),
    gitCheckIgnore: () => true,
    io,
  };
  const run = (args, env = {}) =>
    runCli(["--root", repo.root, ...args], { io, env: { ...process.env, ...env }, deps });
  const sha = (name) =>
    existsSync(join(repo.root, name))
      ? createHash("sha256")
          .update(readFileSync(join(repo.root, name)))
          .digest("hex")
      : null;
  return { repo, run, lines, sha };
}

describe("install and uninstall", () => {
  test("a second install changes nothing", async () => {
    const s = setup({
      ".gitignore": "node_modules/\n",
      "package.json": `${JSON.stringify({ name: "x", scripts: {} }, null, 2)}\n`,
    });
    assert.equal(await s.run(["install"]), 0);
    const names = [".gitignore", "package.json", "opencode.jsonc", ".opencode/opencode.jsonc"];
    const before = names.map((name) => s.sha(name));
    assert.ok(before.every(Boolean), "install must create the managed files");
    s.lines.length = 0;
    assert.equal(await s.run(["install"]), 0);
    assert.deepEqual(
      names.map((name) => s.sha(name)),
      before,
    );
    const gitignore = readFileSync(join(s.repo.root, ".gitignore"), "utf8");
    assert.equal(gitignore.split("# >>> ai-agent-manager (managed)").length - 1, 1);
  });

  test("uninstall needs --yes and removes only generated files", async () => {
    const s = setup({ ".gitignore": "node_modules/\n", "keep.txt": "mine\n" });
    await s.run(["install"]);
    assert.equal(await s.run(["uninstall"]), 2);
    assert.ok(existsSync(join(s.repo.root, ".opencode", "opencode.jsonc")));
    assert.equal(await s.run(["uninstall", "--yes"]), 0);
    assert.equal(existsSync(join(s.repo.root, ".opencode", "opencode.jsonc")), false);
    assert.equal(existsSync(join(s.repo.root, "opencode.jsonc")), false);
    assert.equal(readFileSync(join(s.repo.root, "keep.txt"), "utf8"), "mine\n");
    assert.equal(readFileSync(join(s.repo.root, ".gitignore"), "utf8"), "node_modules/\n");
    assert.ok(existsSync(join(s.repo.root, ".opencode", "config", "models.json")));
  });

  test("a foreign root opencode.jsonc survives install and uninstall", async () => {
    const foreign = '{ "theme": "mine" }\n';
    const s = setup({ ".gitignore": "", "opencode.jsonc": foreign });
    assert.equal(await s.run(["install"]), 0);
    assert.equal(readFileSync(join(s.repo.root, "opencode.jsonc"), "utf8"), foreign);
    assert.equal(await s.run(["uninstall", "--yes"]), 0);
    assert.equal(readFileSync(join(s.repo.root, "opencode.jsonc"), "utf8"), foreign);
  });
});

describe("configuration failures are reported, not thrown", () => {
  test("use and provider report a foreign overlay with exit code 1", async () => {
    const s = setup();
    mkdirSync(join(s.repo.root, ".opencode"), { recursive: true });
    writeFileSync(join(s.repo.root, ".opencode", "opencode.jsonc"), "{}\n");
    assert.equal(await s.run(["use", "gpt-only"]), 1);
    assert.ok(
      s.lines.some((l) => /could not be applied/.test(l)),
      s.lines.join("\n"),
    );
    assert.equal(await s.run(["provider", "disable", "claude"]), 1);
    assert.equal(readFileSync(join(s.repo.root, ".opencode", "opencode.jsonc"), "utf8"), "{}\n");
  });

  test("an invalid AI_MAX_RETRIES stops use with exit code 1", async () => {
    const s = setup();
    assert.equal(await s.run(["use", "economy"], { AI_MAX_RETRIES: "many" }), 1);
    assert.ok(
      s.lines.some((l) => /maxRetries/.test(l)),
      s.lines.join("\n"),
    );
  });
});

describe("role permissions", () => {
  test("git-manager denies every history rewrite", () => {
    const s = setup();
    const text = readFileSync(join(s.repo.root, ".opencode", "agents", "git-manager.md"), "utf8");
    for (const pattern of [
      "git rebase*",
      "git commit --amend*",
      "git filter-branch*",
      "git reset --hard*",
      "git push --force*",
      "git push -f*",
    ]) {
      assert.match(text, new RegExp(`"${pattern.replace(/[*]/g, "\\*")}": deny`), pattern);
    }
  });
});

describe("provider switches and recovery policy", () => {
  test("provider enable resets the health of that provider", async () => {
    const s = setup();
    const { settings } = load(s.repo.ctx());
    await updateState(s.repo.ctx(), (state) => {
      openProvider(state, "claude", "quota", settings, Date.now());
    });
    assert.equal(readState(s.repo.ctx()).providers.claude.state, "open");
    assert.equal(await s.run(["provider", "enable", "claude"]), 0);
    assert.equal(readState(s.repo.ctx()).providers.claude, undefined);
  });

  test("provider disable keeps the configured profile and degrades the effective one", async () => {
    const s = setup();
    assert.equal(await s.run(["provider", "disable", "claude"]), 0);
    assert.ok(
      s.lines.some((l) => /effective profile: gpt-only/.test(l)),
      s.lines.join("\n"),
    );
    assert.ok(
      s.lines.some((l) => /configured profile: hybrid/.test(l)),
      s.lines.join("\n"),
    );
    assert.equal(await s.run(["provider", "enable", "claude"]), 0);
    assert.ok(s.lines.some((l) => /effective profile: hybrid/.test(l)));
  });

  test("AI_AUTO_RECOVERY=false keeps an expired open provider unavailable", () => {
    const s = setup();
    const { registry, settings } = load(s.repo.ctx());
    const state = { version: 1, providers: {}, models: {} };
    openProvider(state, "claude", "quota", settings, NOW);
    const later = NOW + (settings.providerCooldownSeconds + 60) * 1000;
    const resolve = (overrides) =>
      resolveProfile({
        registry,
        settings: { ...settings, ...overrides },
        state: JSON.parse(JSON.stringify(state)),
        profileName: "hybrid",
        now: later,
      });
    assert.equal(resolve({ autoRecovery: true }).effectiveProfile, "hybrid");
    const stuck = resolve({ autoRecovery: false });
    assert.equal(stuck.effectiveProfile, "gpt-only");
    assert.equal(stuck.providers.claude.usable, false);
  });
});

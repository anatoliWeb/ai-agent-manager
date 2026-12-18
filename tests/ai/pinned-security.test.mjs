import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  cleanup,
  git,
  gitAvailable,
  hostWorld,
  installedWorld,
  tempDir,
} from "./pinned-helpers.mjs";

after(cleanup);

const skip = !gitAvailable && "git is not available";

function makeLink(target, path) {
  try {
    symlinkSync(target, path, "junction");
    return true;
  } catch {
    return false;
  }
}

function fsmonitorProbe() {
  const dir = tempDir("ai-agent-probe-");
  const forward = dir.replace(/\\/g, "/");
  const script = join(dir, "mark.sh");
  writeFileSync(script, `#!/bin/sh\necho ran > "${forward}/marker"\n`);
  chmodSync(script, 0o755);
  return { command: `${forward}/mark.sh`, ran: () => existsSync(join(dir, "marker")) };
}

describe("links in the path of managed files", { skip }, () => {
  test("install refuses to write through a link that leads outside the project", async (t) => {
    const w = hostWorld();
    const outside = tempDir("ai-agent-outside-");
    if (!makeLink(outside, join(w.host, "scripts"))) return t.skip("links are not permitted here");
    const result = await w.install("--no-setup");
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /a link in its folder path leads outside the project/);
    assert.deepEqual(readdirSync(outside), []);
    assert.equal(existsSync(join(w.host, ".opencode/ai-agent-manager.lock.json")), false);
  });

  test("rollback refuses to touch files through such a link", async (t) => {
    const w = hostWorld();
    assert.equal((await w.install("--no-setup")).code, 0);
    const outside = join(tempDir("ai-agent-outside-"), "scripts");
    renameSync(join(w.host, "scripts"), outside);
    if (!makeLink(outside, join(w.host, "scripts"))) {
      renameSync(outside, join(w.host, "scripts"));
      return t.skip("links are not permitted here");
    }
    const kept = readdirSync(join(outside, "ai"));
    const result = await w.cli(["install", "--rollback"]);
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /a link in its folder path leads outside the project/);
    assert.deepEqual(readdirSync(join(outside, "ai")), kept);
  });
});

describe("git runs on an untrusted folder without its configured commands", { skip }, () => {
  test("install --from does not run core.fsmonitor of the source", async () => {
    const w = hostWorld();
    const probe = fsmonitorProbe();
    git(w.manager, "config", "core.fsmonitor", probe.command);
    const result = await w.install("--no-setup");
    assert.equal(result.code, 0, result.text);
    assert.equal(probe.ran(), false, "the source fsmonitor command ran");
  });

  test("git status does not run core.fsmonitor of the host", async () => {
    const w = await installedWorld();
    const probe = fsmonitorProbe();
    git(w.host, "config", "core.fsmonitor", probe.command);
    const result = await w.cli(["git", "status"]);
    assert.equal(result.code, 0, result.text);
    assert.equal(probe.ran(), false, "the host fsmonitor command ran");
  });

  test("the bootstrap does not run core.fsmonitor of the source", async () => {
    const w = await installedWorld();
    const probe = fsmonitorProbe();
    git(w.manager, "config", "core.fsmonitor", probe.command);
    const result = w.bootstrap(["--verify-source", "--from", w.manager]);
    assert.equal(result.code, 0, result.text);
    assert.equal(probe.ran(), false, "the source fsmonitor command ran");
  });
});

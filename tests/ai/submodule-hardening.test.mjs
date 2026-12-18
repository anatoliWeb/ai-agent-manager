import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  isSafeSubmodulePath,
  launcherText,
  validateLock,
} from "../../scripts/ai/lib/install-from.mjs";
import { wantedScripts } from "../../scripts/ai/lib/install.mjs";
import {
  LOCK,
  MANAGER_REMOTE,
  SUBMODULE,
  cleanup,
  git,
  gitAvailable,
  hostWorld,
  installedSubmoduleModeWorld,
  installedWorld,
  snapshot,
  submoduleRemote,
  tempDir,
} from "./pinned-helpers.mjs";

after(cleanup);

const skip = !gitAvailable && "git is not available";

const UNSAFE = [
  "tools/my lib",
  "tools/a%20b",
  "tools/a?b",
  "tools/a#b",
  "tools/a'b",
  'tools/a"b',
  "tools/a;b",
  "tools/a&b",
  "tools/a$b",
  "tools/a`b",
  "tools/(a)",
  "tools/a:b",
  "tools\\a",
  "/tools/a",
  "../tools/a",
  "tools/../a",
  "tools/./a",
  "tools//a",
  "tools/a/",
  "",
  ".",
  "..",
];
const SAFE = ["tools/ai-agent-manager", "vendor/ai_manager.v2", "a", "x/.hidden/y-z"];

const diff = (actual, expected) =>
  [...new Set([...Object.keys(actual), ...Object.keys(expected)])]
    .filter((path) => actual[path] !== expected[path])
    .sort();

const failCount = (text) => Number(/(\d+) fail/.exec(text)?.[1] ?? NaN);

function cloneHost(w) {
  const copy = join(tempDir("ai-agent-clone-"), "host");
  git(w.base, "clone", "-q", w.host, copy);
  return copy;
}

describe("the submodule path is a plain relative path", () => {
  test("accepts folder names of letters, digits, dot, underscore and dash", () => {
    for (const path of SAFE) assert.equal(isSafeSubmodulePath(path), true, path);
  });

  test("the launcher text refuses every unsafe path", () => {
    for (const path of UNSAFE) {
      assert.equal(isSafeSubmodulePath(path), false, JSON.stringify(path));
      assert.throws(() => launcherText(path), /is not allowed/, JSON.stringify(path));
    }
    for (const path of SAFE) {
      const text = launcherText(path);
      assert.equal(text.split("\n").length, 4);
      assert.match(text, /^export \{ default \} from "\.\.\/\.\.\/[A-Za-z0-9._/-]+";$/m);
    }
  });

  test("the package script is never built from an unsafe path", () => {
    for (const path of UNSAFE) {
      assert.throws(
        () => wantedScripts({ gitMode: "submodule", submodule: path }),
        /is not allowed/,
        JSON.stringify(path),
      );
    }
    assert.equal(
      wantedScripts({ gitMode: "submodule", submodule: "tools/ai-agent-manager" })["ai-agent"],
      "node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root .",
    );
  });

  test("a lock file with an unsafe submodule path is invalid", async () => {
    const w = await installedSubmoduleModeWorld();
    const lock = w.lock();
    for (const path of UNSAFE.filter((value) => value !== "")) {
      assert.throws(
        () => validateLock({ ...lock, submodule: path }, w.host),
        /submodule must be a relative path/,
        JSON.stringify(path),
      );
    }
    assert.doesNotThrow(() => validateLock(lock, w.host));
  });
});

describe("the installer refuses a registered submodule with an unsafe path", { skip }, () => {
  const paths = ["tools/my lib", "tools/a%20b", "tools/a#b", "tools/a;b", "tools/a$b", "tools/(a)"];

  test("nothing is written, in every mode and in a dry run", async () => {
    submoduleRemote();
    for (const path of paths) {
      const w = hostWorld();
      git(w.host, "submodule", "add", "-q", MANAGER_REMOTE, path);
      git(w.host, "-C", path, "checkout", "-q", "v0.2.0");
      const before = snapshot(w.host);
      for (const extra of [[], ["--git-mode", "pinned"], ["--dry-run"]]) {
        const result = await w.cli([
          "install",
          "--from",
          join(w.host, path),
          "--version",
          "0.2.0",
          ...extra,
        ]);
        assert.equal(result.code, 2, `${path} ${extra}: ${result.text}`);
        assert.match(result.text, /is not allowed/, path);
        assert.ok(result.text.includes(path), result.text);
      }
      assert.deepEqual(diff(snapshot(w.host), before), [], path);
      assert.equal(existsSync(join(w.host, LOCK)), false, path);
    }
  });

  test("the message is localised", async () => {
    submoduleRemote();
    const w = hostWorld();
    git(w.host, "submodule", "add", "-q", MANAGER_REMOTE, "tools/my lib");
    git(w.host, "-C", "tools/my lib", "checkout", "-q", "v0.2.0");
    const result = await w.cli(
      ["install", "--from", join(w.host, "tools/my lib"), "--version", "0.2.0"],
      { extraEnv: { AI_LANG: "uk" } },
    );
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /шлях субмодуля tools\/my lib не дозволено/);
    assert.match(result.text, /нічого не записано/);
  });

  test("the bootstrap stops on an unsafe path in the lock file", async () => {
    const w = await installedSubmoduleModeWorld();
    const lock = w.lock();
    for (const path of ["tools/my lib", "tools/a%20b", "tools/a;b", "tools/(a)", "../x"]) {
      writeFileSync(
        join(w.host, LOCK),
        `${JSON.stringify({ ...lock, submodule: path }, null, 2)}\n`,
      );
      const result = w.bootstrap(["--check"]);
      assert.equal(result.code, 2, `${path}: ${result.text}`);
      assert.match(result.text, /invalid submodule path/, path);
    }
  });
});

describe("the bootstrap hints and the .gitmodules url check", { skip }, () => {
  const DIRECT = "node tools/ai-agent-manager/scripts/ai/ai-agent.mjs --root .";

  test("the next step uses the script of the mode, never the copied engine", async () => {
    const w = await installedSubmoduleModeWorld();
    const first = w.bootstrap([]);
    assert.equal(first.code, 0, first.text);
    assert.match(first.text, /^next: npm run ai-agent -- doctor, then validate$/m);
    assert.equal(first.text.includes("node scripts/ai/ai-agent.mjs"), false, first.text);

    const uk = w.bootstrap([], { extraEnv: { AI_LANG: "uk" } });
    assert.match(uk.text, /^далі: npm run ai-agent -- doctor, потім validate$/m);

    w.write("package.json", `${JSON.stringify({ name: "host", scripts: {} }, null, 2)}\n`);
    const direct = w.bootstrap([]);
    assert.ok(direct.text.includes(`next: ${DIRECT} doctor, then validate`), direct.text);
    w.write("package.json", `${JSON.stringify({ scripts: { "ai-agent": "echo own" } })}\n`);
    assert.ok(w.bootstrap([]).text.includes(`next: ${DIRECT} doctor`));
    w.write("package.json", "not json");
    assert.ok(w.bootstrap([]).text.includes(`next: ${DIRECT} doctor`));
  });

  test("a restore ends with the same hint", async () => {
    const w = await installedSubmoduleModeWorld();
    const copy = cloneHost(w);
    const boot = w.bootstrap([], { root: copy });
    assert.equal(boot.code, 0, boot.text);
    assert.match(boot.text, /^next: npm run ai-agent -- doctor, then validate$/m);
  });

  test("a copy mode keeps the old hint", async () => {
    const w = await installedWorld();
    const result = w.bootstrap([]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /^next: node scripts\/ai\/ai-agent\.mjs doctor, then validate$/m);
  });

  const setUrl = (copy, url) =>
    git(copy, "config", "-f", ".gitmodules", `submodule.${SUBMODULE}.url`, url);

  test("a .gitmodules url with credentials, a query or a fragment is refused", async () => {
    const w = await installedSubmoduleModeWorld();
    const lockText = w.read(LOCK);
    for (const url of [
      "https://user:secret@example.invalid/ai-agent-manager.git",
      "https://token@example.invalid/ai-agent-manager.git",
      "https://example.invalid/ai-agent-manager.git?x=1",
      "https://example.invalid/ai-agent-manager.git#frag",
      "ssh://git:secret@example.invalid/ai-agent-manager.git",
    ]) {
      const copy = cloneHost(w);
      setUrl(copy, url);
      const result = w.bootstrap([], { root: copy });
      assert.equal(result.code, 1, `${url}: ${result.text}`);
      assert.match(result.text, /has credentials, a query or a fragment; nothing was written/, url);
      assert.equal(result.text.includes("secret"), false, result.text);
      assert.deepEqual(readdirSync(join(copy, SUBMODULE)), [], url);
      assert.equal(readFileSync(join(copy, LOCK), "utf8"), lockText);
    }
  });

  test("the url must equal the pinned remote exactly", async () => {
    const w = await installedSubmoduleModeWorld();
    for (const url of [
      "https://example.invalid/ai-agent-manager.git/",
      "https://example.invalid/other.git",
      "https://EXAMPLE.invalid/ai-agent-manager.git",
    ]) {
      const copy = cloneHost(w);
      setUrl(copy, url);
      const result = w.bootstrap([], { root: copy });
      assert.equal(result.code, 1, `${url}: ${result.text}`);
      assert.match(result.text, /but the lock pins/, url);
      assert.deepEqual(readdirSync(join(copy, SUBMODULE)), [], url);
    }
    const copy = cloneHost(w);
    setUrl(copy, MANAGER_REMOTE);
    assert.equal(w.bootstrap([], { root: copy }).code, 0);
  });

  test("a path key without a value in .gitmodules is skipped, not a crash", async () => {
    const w = await installedSubmoduleModeWorld();
    const copy = cloneHost(w);
    const file = join(copy, ".gitmodules");
    writeFileSync(file, `[submodule "ghost"]\n\tpath\n${readFileSync(file, "utf8")}`);
    const result = w.bootstrap([], { root: copy });
    assert.doesNotMatch(result.text, /Cannot read|TypeError|undefined/);
    assert.equal(result.code, 1, result.text);
    assert.match(result.text, /git submodule update failed/, "git itself rejects the file");

    const other = cloneHost(w);
    writeFileSync(join(other, ".gitmodules"), '[submodule "ghost"]\n\tpath\n');
    const refused = w.bootstrap([], { root: other });
    assert.equal(refused.code, 1, refused.text);
    assert.doesNotMatch(refused.text, /Cannot read|TypeError/);
    assert.match(refused.text, /\.gitmodules url of .* is missing/);
  });
});

describe("doctor fails on a moved, dirty or empty submodule", { skip }, () => {
  test("a healthy host has the baseline of failures", async () => {
    const w = await installedSubmoduleModeWorld();
    const doctor = await w.cli(["doctor"]);
    assert.match(doctor.text, /^OK\s+submodule: .*HEAD equals the locked commit/m);
    assert.equal(failCount(doctor.text), 1, "only the stubbed opencode launcher fails");
  });

  test("a HEAD that differs from the lock is a FAIL with the fix", async () => {
    const w = await installedSubmoduleModeWorld();
    const { commit } = w.lock();
    git(w.sub, "checkout", "-q", "--detach", "v0.2.1");
    const doctor = await w.cli(["doctor"]);
    assert.match(doctor.text, /^FAIL\s+submodule: .*is not the locked commit/m);
    assert.ok(doctor.text.includes(`git -C ${SUBMODULE} checkout ${commit.slice(0, 7)}`));
    assert.equal(failCount(doctor.text), 2);
    const uk = await w.cli(["doctor"], { extraEnv: { AI_LANG: "uk" } });
    assert.match(uk.text, /^FAIL\s+підмодуль: .*не збігається із зафіксованим комітом/m);
  });

  test("a change of a tracked file is a FAIL, an untracked file is not", async () => {
    const w = await installedSubmoduleModeWorld();
    writeFileSync(join(w.sub, "untracked.txt"), "x\n");
    const untracked = await w.cli(["doctor"]);
    assert.match(untracked.text, /^OK\s+submodule: /m);
    assert.equal(failCount(untracked.text), 1);

    appendFileSync(join(w.sub, "scripts/ai/lib/render.mjs"), "// edit\n");
    const dirty = await w.cli(["doctor"]);
    assert.match(dirty.text, /^FAIL\s+submodule: .*uncommitted changes/m);
    assert.ok(dirty.text.includes(`git -C ${SUBMODULE} status`));
    assert.equal(failCount(dirty.text), 2);
    const uk = await w.cli(["doctor"], { extraEnv: { AI_LANG: "uk" } });
    assert.match(uk.text, /^FAIL\s+підмодуль: .*незафіксовані зміни/m);
    const json = JSON.parse((await w.cli(["version", "--json"])).text);
    assert.equal(json.lock.submodule.dirty, true);
  });

  test("an empty submodule is a FAIL with the fix", async () => {
    const w = await installedSubmoduleModeWorld();
    const copy = cloneHost(w);
    const doctor = await w.cli(["doctor"], { root: copy });
    assert.match(
      doctor.text,
      /^FAIL\s+submodule: .*git submodule update --init -- tools\/ai-agent-manager/m,
    );
    assert.equal(failCount(doctor.text), 2);
  });
});

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "../../scripts/ai/lib/cli/index.mjs";
import { CATALOGS, translate } from "../../scripts/ai/lib/i18n/index.mjs";
import {
  formatInstallFiles,
  formatRollback,
  formatVersion,
  loadSource,
  sanitizeRemote,
  stripCredentials,
  textHash,
  validateLock,
} from "../../scripts/ai/lib/install-from.mjs";

const REAL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const LOCK = ".opencode/ai-agent-manager.lock.json";
const BOOTSTRAP = ".opencode/ai-agent-bootstrap.mjs";
const MANAGED_FILE = "scripts/ai/lib/cli/format.mjs";
const SEED_FILE = ".opencode/agents/planner.md";
const OTHER_SEED = ".opencode/agents/qa.md";

const bases = [];
after(() => bases.forEach((base) => rmSync(base, { recursive: true, force: true, maxRetries: 5 })));

let templateDir;

function template() {
  if (templateDir) return templateDir;
  templateDir = mkdtempSync(join(tmpdir(), "ai-agent-from-template-"));
  bases.push(templateDir);
  for (const path of loadSource(REAL_ROOT, {
    restrictToGit: false,
  }).files.keys()) {
    mkdirSync(dirname(join(templateDir, path)), { recursive: true });
    cpSync(join(REAL_ROOT, path), join(templateDir, path));
  }
  return templateDir;
}

function world() {
  const base = mkdtempSync(join(tmpdir(), "ai-agent-from-"));
  bases.push(base);
  const source = join(base, "source");
  const host = join(base, "host");
  mkdirSync(host);
  cpSync(template(), source, { recursive: true });
  const lines = [];
  const io = { out: (line) => lines.push(line), err: (line) => lines.push(line) };
  const deps = {
    resolveLauncher: () => ({ ok: false, reason: "no launcher in this test" }),
    gitCheckIgnore: () => true,
    io,
  };
  const run = async (args, root = host) => {
    lines.length = 0;
    const code = await runCli(["--root", root, ...args], { io, env: { ...process.env }, deps });
    return { code, text: lines.join("\n") };
  };
  const install = (...extra) => run(["install", "--from", source, "--no-setup", ...extra]);
  const read = (root, path) => readFileSync(join(root, path), "utf8");
  const write = (root, path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const backups = () => {
    const dir = join(host, ".opencode", "runtime", "backups");
    return existsSync(dir) ? readdirSync(dir).sort() : [];
  };
  const journal = (stamp) =>
    JSON.parse(read(host, `.opencode/runtime/backups/${stamp}/journal.json`));
  return { base, source, host, run, install, read, write, backups, journal, lines };
}

describe("install --from", () => {
  test("fresh install writes files, seeds and a deterministic lock", async () => {
    const w = world();
    const result = await w.install();
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /^source: ai-agent-manager \d+\.\d+\.\d+ \(no git\)/);
    assert.match(result.text, /install --from: created \d+, updated 0, unchanged 0, conflicts 0/);
    for (const path of [
      "scripts/ai/ai-agent.mjs",
      "scripts/ai/manifest.json",
      ".opencode/plugins/ai-agent-manager.js",
      ".opencode/config/defaults.json",
      SEED_FILE,
    ]) {
      assert.equal(w.read(w.host, path), w.read(w.source, path), path);
    }
    const lock = JSON.parse(w.read(w.host, LOCK));
    assert.equal(lock.lockVersion, 1);
    assert.equal(lock.name, "ai-agent-manager");
    assert.equal(lock.withTests, false);
    assert.equal(lock.commit, null);
    assert.equal(lock.files[MANAGED_FILE].kind, "managed");
    assert.equal(lock.files[SEED_FILE].kind, "seed");
    assert.match(lock.files[MANAGED_FILE].sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(Object.keys(lock), [...Object.keys(lock)].sort());
    assert.deepEqual(Object.keys(lock.files), [...Object.keys(lock.files)].sort());
    assert.equal(
      Object.keys(lock.files).some((path) => path.startsWith("tests/")),
      false,
    );
    const text = w.read(w.host, LOCK);
    assert.equal(text.includes(basename(w.base)), false, "no absolute path in the lock");
    assert.equal(/\d{4}-\d{2}-\d{2}T/.test(text), false, "no timestamp in the lock");
    assert.equal(existsSync(join(w.host, "docs")), false);
  });

  test("a second run changes nothing", async () => {
    const w = world();
    await w.install();
    const lockBefore = w.read(w.host, LOCK);
    const backupsBefore = w.backups();
    const result = await w.install();
    assert.equal(result.code, 0);
    assert.match(
      result.text,
      /created 0, updated 0, unchanged [1-9]\d*, conflicts 0, kept 0, deleted 0/,
    );
    assert.equal(w.read(w.host, LOCK), lockBefore);
    assert.deepEqual(w.backups(), backupsBefore);
    assert.equal(result.text.includes("backup:"), false);
  });

  test("update handles managed, seed, conflict, force and removed files", async () => {
    const w = world();
    w.write(w.source, "scripts/ai/extra.mjs", "export const extra = 1;\n");
    w.write(w.source, "scripts/ai/extra2.mjs", "export const extra2 = 1;\n");
    await w.install();
    w.write(w.host, ".opencode/agents/mine.md", "own agent\n");
    w.write(w.host, ".opencode/local.json", '{"profile":"economy"}\n');
    w.write(w.host, OTHER_SEED, "customized in the project\n");
    w.write(w.host, "scripts/ai/extra2.mjs", "export const extra2 = 'local';\n");

    appendFileSync(join(w.source, "scripts/ai/lib/context.mjs"), "// v2\n");
    appendFileSync(join(w.source, SEED_FILE), "\nnew line\n");
    appendFileSync(join(w.source, OTHER_SEED), "\nupstream change\n");
    rmSync(join(w.source, "scripts/ai/extra.mjs"));
    rmSync(join(w.source, "scripts/ai/extra2.mjs"));

    const result = await w.install();
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /updated scripts\/ai\/lib\/context\.mjs/);
    assert.match(result.text, /updated \.opencode\/agents\/planner\.md/);
    assert.match(result.text, /kept \(customized\): \.opencode\/agents\/qa\.md/);
    assert.match(result.text, /deleted scripts\/ai\/extra\.mjs/);
    assert.match(
      result.text,
      /kept \(removed upstream, modified locally\): scripts\/ai\/extra2\.mjs/,
    );
    assert.equal(existsSync(join(w.host, "scripts/ai/extra.mjs")), false);
    assert.equal(w.read(w.host, "scripts/ai/extra2.mjs"), "export const extra2 = 'local';\n");
    assert.equal(w.read(w.host, OTHER_SEED), "customized in the project\n");
    assert.equal(w.read(w.host, SEED_FILE), w.read(w.source, SEED_FILE));
    assert.equal(w.read(w.host, ".opencode/agents/mine.md"), "own agent\n");
    assert.equal(w.read(w.host, ".opencode/local.json"), '{"profile":"economy"}\n');
    assert.equal(w.backups().length, 2);

    w.write(w.host, MANAGED_FILE, "// edited in the project\n");
    appendFileSync(join(w.source, MANAGED_FILE), "// upstream edit\n");
    const conflict = await w.install();
    assert.equal(conflict.code, 1);
    assert.match(
      conflict.text,
      new RegExp(`conflict \\(changed in the project\\): ${MANAGED_FILE}`),
    );
    assert.match(conflict.text, /rerun with --force/);
    assert.equal(w.read(w.host, MANAGED_FILE), "// edited in the project\n");

    const forced = await w.install("--force");
    assert.equal(forced.code, 0, forced.text);
    assert.equal(w.read(w.host, MANAGED_FILE), w.read(w.source, MANAGED_FILE));
    const stamp = w.backups().at(-1);
    assert.equal(
      w.read(w.host, `.opencode/runtime/backups/${stamp}/files/${MANAGED_FILE}`),
      "// edited in the project\n",
    );
    assert.deepEqual(w.journal(stamp).updated, [MANAGED_FILE]);
  });

  test("validation errors exit 2", async () => {
    const w = world();
    const mismatch = await w.install("--version", "9.9.9");
    assert.equal(mismatch.code, 2);
    assert.match(mismatch.text, /version mismatch: requested 9\.9\.9/);
    const current = JSON.parse(w.read(w.source, "scripts/ai/manifest.json")).version;
    assert.equal((await w.install("--version", current)).code, 0);

    const same = await w.run(["install", "--from", w.source, "--no-setup"], w.source);
    assert.equal(same.code, 2);
    assert.match(same.text, /source and target are the same project/);

    const missing = await w.run(["install", "--from", join(w.base, "nowhere"), "--no-setup"]);
    assert.equal(missing.code, 2);

    w.write(w.source, "scripts/ai/manifest.json", '{"name":"other","version":"1","groups":{}}');
    const foreign = await w.run(["install", "--from", w.source, "--no-setup"]);
    assert.equal(foreign.code, 2);
    assert.match(foreign.text, /manifest name must be/);
  });

  test("a second plugin copy blocks the install even with --force", async () => {
    const w = world();
    w.write(w.host, ".opencode/plugins/copy.js", "// ai-agent-manager plugin (old copy)\n");
    w.write(w.host, ".opencode/plugin/other.js", 'import "../../scripts/ai/lib/context.mjs";\n');
    const result = await w.install("--force");
    assert.equal(result.code, 2);
    assert.match(result.text, /two copies of the plugin/);
    assert.match(result.text, /\.opencode\/plugins\/copy\.js/);
    assert.match(result.text, /\.opencode\/plugin\/other\.js/);
    assert.equal(existsSync(join(w.host, "scripts")), false);
  });

  test("an unmanaged engine needs --force and is backed up", async () => {
    const w = world();
    w.write(w.host, "scripts/ai/ai-agent.mjs", "old unmanaged copy\n");
    const refused = await w.install();
    assert.equal(refused.code, 2);
    assert.match(refused.text, /rerun with --force/);
    assert.equal(w.read(w.host, "scripts/ai/ai-agent.mjs"), "old unmanaged copy\n");
    const adopted = await w.install("--force");
    assert.equal(adopted.code, 0, adopted.text);
    const stamp = w.backups().at(-1);
    assert.equal(
      w.read(w.host, `.opencode/runtime/backups/${stamp}/files/scripts/ai/ai-agent.mjs`),
      "old unmanaged copy\n",
    );
    assert.equal(
      w.read(w.host, "scripts/ai/ai-agent.mjs"),
      w.read(w.source, "scripts/ai/ai-agent.mjs"),
    );
  });

  test("--dry-run writes nothing", async () => {
    const w = world();
    const result = await w.install("--dry-run");
    assert.equal(result.code, 0);
    assert.match(result.text, /created scripts\/ai\/ai-agent\.mjs/);
    assert.match(result.text, /dry run: nothing written/);
    assert.deepEqual(readdirSync(w.host), []);

    await w.install();
    appendFileSync(join(w.source, "scripts/ai/lib/context.mjs"), "// v2\n");
    const before = w.read(w.host, "scripts/ai/lib/context.mjs");
    const backupsBefore = w.backups();
    const update = await w.install("--dry-run");
    assert.match(update.text, /updated scripts\/ai\/lib\/context\.mjs/);
    assert.equal(w.read(w.host, "scripts/ai/lib/context.mjs"), before);
    assert.deepEqual(w.backups(), backupsBefore);
  });

  test("backup holds the original content and a journal", async () => {
    const w = world();
    await w.install();
    const original = w.read(w.host, "scripts/ai/lib/context.mjs");
    const lockBefore = JSON.parse(w.read(w.host, LOCK));
    appendFileSync(join(w.source, "scripts/ai/lib/context.mjs"), "// v2\n");
    w.write(w.source, "scripts/ai/added.mjs", "export {};\n");
    const result = await w.install();
    const stamp = w.backups().at(-1);
    assert.match(stamp, /^\d{8}T\d{6}Z$/);
    assert.match(result.text, new RegExp(`backup: \\.opencode/runtime/backups/${stamp}`));
    assert.equal(
      w.read(w.host, `.opencode/runtime/backups/${stamp}/files/scripts/ai/lib/context.mjs`),
      original,
    );
    const journal = w.journal(stamp);
    assert.deepEqual(journal.created, ["scripts/ai/added.mjs"]);
    assert.deepEqual(journal.updated, ["scripts/ai/lib/context.mjs"]);
    assert.deepEqual(journal.deleted, []);
    assert.deepEqual(journal.lockBefore, lockBefore);
    assert.equal(
      existsSync(join(w.host, `.opencode/runtime/backups/${stamp}/files/scripts/ai/added.mjs`)),
      false,
    );
  });

  test("backups are pruned to the newest five", async () => {
    const w = world();
    await w.install();
    for (let i = 0; i < 7; i += 1) {
      appendFileSync(join(w.source, "scripts/ai/lib/context.mjs"), `// change ${i}\n`);
      assert.equal((await w.install()).code, 0);
    }
    const names = w.backups();
    assert.equal(names.length, 5);
    assert.equal(w.journal(names.at(-1)).updated.length, 1);
  });

  test("--with-tests installs tests/ai", async () => {
    const w = world();
    w.write(w.source, "tests/ai/helpers.mjs", "export {};\n");
    await w.install();
    assert.equal(existsSync(join(w.host, "tests")), false);
    const result = await w.install("--with-tests");
    assert.equal(result.code, 0, result.text);
    assert.ok(
      existsSync(join(w.host, "tests/ai/install-from.test.mjs")) ||
        existsSync(join(w.host, "tests/ai/helpers.mjs")),
    );
    const lock = JSON.parse(w.read(w.host, LOCK));
    assert.equal(lock.withTests, true);
    assert.ok(Object.keys(lock.files).some((path) => path.startsWith("tests/ai/")));
  });

  test("the installed host runs validate", async () => {
    const w = world();
    assert.equal((await w.install()).code, 0);
    const result = spawnSync(
      process.execPath,
      ["scripts/ai/ai-agent.mjs", "--root", w.host, "validate"],
      {
        cwd: w.host,
        encoding: "utf8",
        env: { ...process.env },
      },
    );
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  });

  test("the setup step runs once and stays idempotent", async () => {
    const w = world();
    w.write(w.host, "package.json", `${JSON.stringify({ name: "host", scripts: {} }, null, 2)}\n`);
    const first = await w.run(["install", "--from", w.source]);
    assert.equal(first.code, 0, first.text);
    assert.match(
      first.text,
      /created: \.opencode\/opencode\.jsonc|updated: \.opencode\/opencode\.jsonc/,
    );
    assert.match(first.text, /package\.json script ai-agent/);
    assert.equal(
      JSON.parse(w.read(w.host, "package.json")).scripts["ai-agent"].includes("ai-agent.mjs"),
      true,
    );
    const lock = w.read(w.host, LOCK);
    const second = await w.run(["install", "--from", w.source]);
    assert.equal(second.code, 0, second.text);
    assert.match(second.text, /installed: nothing changed/);
    assert.equal(w.read(w.host, LOCK), lock);
  });
});

describe("install --rollback", () => {
  test("a fresh install is rolled back completely and only once", async () => {
    const w = world();
    await w.install();
    const result = await w.run(["install", "--rollback"]);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /lock removed/);
    assert.equal(existsSync(join(w.host, LOCK)), false);
    assert.equal(existsSync(join(w.host, "scripts")), false);
    assert.equal(existsSync(join(w.host, ".opencode", "plugins")), false);
    const stamp = w.backups().at(-1);
    assert.equal(w.journal(stamp).rolledBack, true);
    const again = await w.run(["install", "--rollback"]);
    assert.equal(again.code, 2);
    assert.match(again.text, /already rolled back/);
  });

  test("an update is rolled back to the previous content and lock", async () => {
    const w = world();
    w.write(w.source, "scripts/ai/gone.mjs", "export {};\n");
    await w.install();
    const lock = w.read(w.host, LOCK);
    const context = w.read(w.host, "scripts/ai/lib/context.mjs");
    appendFileSync(join(w.source, "scripts/ai/lib/context.mjs"), "// v2\n");
    rmSync(join(w.source, "scripts/ai/gone.mjs"));
    w.write(w.source, "scripts/ai/new.mjs", "export {};\n");
    await w.install();
    assert.equal(existsSync(join(w.host, "scripts/ai/gone.mjs")), false);
    const result = await w.run(["install", "--rollback"]);
    assert.equal(result.code, 0, result.text);
    assert.equal(w.read(w.host, "scripts/ai/lib/context.mjs"), context);
    assert.equal(w.read(w.host, "scripts/ai/gone.mjs"), "export {};\n");
    assert.equal(existsSync(join(w.host, "scripts/ai/new.mjs")), false);
    assert.equal(w.read(w.host, LOCK), lock);
  });

  test("named backup and missing backups", async () => {
    const w = world();
    assert.equal((await w.run(["install", "--rollback"])).code, 2);
    await w.install();
    assert.equal((await w.run(["install", "--rollback", "--backup", "20000101T000000Z"])).code, 2);
    const stamp = w.backups().at(-1);
    assert.equal((await w.run(["install", "--rollback", "--backup", stamp])).code, 0);
  });
});

describe("version", () => {
  test("without and with a lock", async () => {
    const w = world();
    const none = await w.run(["version"]);
    assert.equal(none.code, 0);
    assert.match(none.text, /not installed from a clone \(no lock file\)/);

    await w.install();
    const manifest = JSON.parse(w.read(w.host, "scripts/ai/manifest.json"));
    const clean = await w.run(["version"]);
    assert.equal(clean.code, 0);
    assert.match(clean.text, new RegExp(`^ai-agent-manager ${manifest.version}`));
    assert.match(clean.text, /files: managed \d+, seed \d+/);
    assert.match(clean.text, /locally modified: 0/);

    appendFileSync(join(w.host, MANAGED_FILE), "// local\n");
    const modified = await w.run(["version", "--json"]);
    const data = JSON.parse(modified.text);
    assert.equal(data.version, manifest.version);
    assert.equal(data.installed, true);
    assert.equal(data.lock.locallyModified, 1);
    assert.equal(data.lock.withTests, false);
  });
});

const gitAvailable = spawnSync("git", ["--version"]).status === 0;
const HASH = "a".repeat(64);

function git(cwd, ...args) {
  const result = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8" },
  );
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

describe("hardening: rollback journal", () => {
  const evil = {
    "parent traversal": (j, w) => {
      j.created.push("../outside.txt");
      j.afterSha256["../outside.txt"] = HASH;
      writeFileSync(join(w.base, "outside.txt"), "keep\n");
    },
    "sibling with the same prefix": (j) => {
      j.created.push("../host-other/scripts/ai/x.mjs");
      j.afterSha256["../host-other/scripts/ai/x.mjs"] = HASH;
    },
    "traversal inside an allowed folder": (j) => {
      j.deleted.push("scripts/ai/../../../outside.txt");
    },
    "absolute path": (j, w) => {
      j.updated.push(join(w.base, "outside.txt").replace(/\\/g, "/"));
    },
    "folder the manager does not own": (j) => {
      j.deleted.push("package.json");
    },
    "lockBefore that is a list": (j) => {
      j.lockBefore = [];
    },
    "lockBefore with a bad key": (j) => {
      j.lockBefore = { lockVersion: 1, files: { "../x": { kind: "managed", sha256: HASH } } };
    },
  };
  for (const [name, mutate] of Object.entries(evil)) {
    test(`refuses ${name} and changes nothing`, async () => {
      const w = world();
      await w.install();
      const stamp = w.backups().at(-1);
      const file = join(w.host, `.opencode/runtime/backups/${stamp}/journal.json`);
      const journal = JSON.parse(readFileSync(file, "utf8"));
      mutate(journal, w);
      writeFileSync(file, JSON.stringify(journal));
      const lock = w.read(w.host, LOCK);
      const result = await w.run(["install", "--rollback"]);
      assert.equal(result.code, 2, result.text);
      assert.match(result.text, /backup journal is invalid|not allowed/);
      assert.equal(w.read(w.host, LOCK), lock);
      assert.ok(existsSync(join(w.host, "scripts/ai/ai-agent.mjs")));
      if (existsSync(join(w.base, "outside.txt"))) {
        assert.equal(readFileSync(join(w.base, "outside.txt"), "utf8"), "keep\n");
      }
    });
  }

  test("a file changed after the install needs --force and is saved first", async () => {
    const w = world();
    await w.install();
    const stamp = w.backups().at(-1);
    appendFileSync(join(w.host, MANAGED_FILE), "// work done after the install\n");
    const refused = await w.run(["install", "--rollback"]);
    assert.equal(refused.code, 2);
    assert.match(refused.text, /files changed after the install: .*format\.mjs/);
    assert.match(refused.text, /--force/);
    assert.ok(existsSync(join(w.host, MANAGED_FILE)));
    assert.ok(existsSync(join(w.host, LOCK)));

    const forced = await w.run(["install", "--rollback", "--force"]);
    assert.equal(forced.code, 0, forced.text);
    assert.equal(existsSync(join(w.host, MANAGED_FILE)), false);
    const dir = join(w.host, ".opencode/runtime/backups", stamp);
    const [saved] = readdirSync(dir).filter((name) => name.startsWith("rollback-"));
    assert.ok(saved, "rollback-<stamp> folder");
    assert.match(readFileSync(join(dir, saved, "files", MANAGED_FILE), "utf8"), /work done after/);
  });

  test("a deleted file that came back needs --force", async () => {
    const w = world();
    w.write(w.source, "scripts/ai/gone.mjs", "export {};\n");
    await w.install();
    rmSync(join(w.source, "scripts/ai/gone.mjs"));
    await w.install();
    w.write(w.host, "scripts/ai/gone.mjs", "mine\n");
    assert.equal((await w.run(["install", "--rollback"])).code, 2);
    assert.equal((await w.run(["install", "--rollback", "--force"])).code, 0);
    assert.equal(w.read(w.host, "scripts/ai/gone.mjs"), "export {};\n");
  });
});

describe("hardening: lock file", () => {
  const bad = {
    "parent traversal": { "../x": { kind: "managed", sha256: HASH } },
    "unowned folder": { "package.json": { kind: "managed", sha256: HASH } },
    "absolute path": { "/etc/passwd": { kind: "managed", sha256: HASH } },
    "unknown kind": { "scripts/ai/a.mjs": { kind: "other", sha256: HASH } },
    "short hash": { "scripts/ai/a.mjs": { kind: "managed", sha256: "abc" } },
  };
  for (const [name, files] of Object.entries(bad)) {
    test(`${name} exits 2 and writes nothing`, async () => {
      const w = world();
      w.write(w.host, LOCK, JSON.stringify({ lockVersion: 1, files }));
      const result = await w.install();
      assert.equal(result.code, 2, result.text);
      assert.match(result.text, /ai-agent-manager\.lock\.json is invalid/);
      assert.match(result.text, new RegExp(Object.keys(files)[0].replace(/[./]/g, "\\$&")));
      assert.equal(existsSync(join(w.host, "scripts")), false);
      assert.equal((await w.run(["version"])).code, 2);
    });
  }
});

describe("hardening: remote", () => {
  test("credentials, query and fragment are dropped; non-URLs become null", () => {
    assert.equal(
      stripCredentials("https://user:secret@example.com/org/repo.git"),
      "https://example.com/org/repo.git",
    );
    const cases = [
      ["https://u:p@ss@host/x?token=1", "https://host/x"],
      ["https://host/x.git#frag", "https://host/x.git"],
      ["http://host/x", "http://host/x"],
      ["ssh://git@host/x.git", "ssh://git@host/x.git"],
      ["ssh://git:secret@host/x.git", "ssh://git@host/x.git"],
      ["ssh://host/x.git", "ssh://host/x.git"],
      ["https://token@host/x.git", "https://host/x.git"],
      ["https://user:secret@host/x.git", "https://host/x.git"],
      ["git@example.com:org/repo.git", "git@example.com:org/repo.git"],
      ["C:\\work\\repo", null],
      ["/home/me/repo", null],
      ["../repo", null],
      ["file:///home/me/repo", null],
      ["", null],
    ];
    for (const [input, expected] of cases) assert.equal(sanitizeRemote(input), expected, input);
    assert.equal(sanitizeRemote(null), null);
  });
});

describe("hardening: source walking", () => {
  test("symlinks, .env files, logs and temp files are not copied", async (t) => {
    const w = world();
    writeFileSync(join(w.base, "secret.txt"), "secret\n");
    w.write(w.source, "scripts/ai/.env.local", "TOKEN=1\n");
    w.write(w.source, "scripts/ai/debug.log", "log\n");
    w.write(w.source, "scripts/ai/cache.tmp", "tmp\n");
    w.write(w.source, "scripts/ai/Thumbs.db", "x\n");
    w.write(w.source, ".opencode/agents/.env", "TOKEN=2\n");
    let linked = true;
    try {
      symlinkSync(join(w.base, "secret.txt"), join(w.source, "scripts/ai/link.txt"), "file");
      symlinkSync(w.base, join(w.source, "scripts/ai/linkdir"), "junction");
    } catch {
      linked = false;
    }
    const result = await w.install();
    assert.equal(result.code, 0, result.text);
    for (const path of [
      "scripts/ai/.env.local",
      "scripts/ai/debug.log",
      "scripts/ai/cache.tmp",
      "scripts/ai/Thumbs.db",
      ".opencode/agents/.env",
      "scripts/ai/link.txt",
      "scripts/ai/linkdir",
    ]) {
      assert.equal(existsSync(join(w.host, path)), false, path);
    }
    if (!linked) t.diagnostic("symlinks not permitted here; the symlink part was skipped");
  });

  test("a git source installs only tracked files and records git info", async (t) => {
    if (!gitAvailable) return t.skip("git is not available");
    const w = world();
    git(w.source, "init", "-q");
    git(w.source, "add", "-A");
    git(w.source, "commit", "-q", "-m", "fixture");
    git(w.source, "tag", "v9.9.9");
    git(w.source, "remote", "add", "origin", "https://u:p@ss@example.com/x.git?token=1");
    w.write(w.source, "scripts/ai/untracked.mjs", "export {};\n");
    const result = await w.install();
    assert.equal(result.code, 0, result.text);
    assert.equal(existsSync(join(w.host, "scripts/ai/untracked.mjs")), false);
    assert.ok(existsSync(join(w.host, "scripts/ai/ai-agent.mjs")));
    assert.match(result.text, /^source: ai-agent-manager \S+ \(v9\.9\.9\)/);
    const lock = JSON.parse(w.read(w.host, LOCK));
    assert.match(lock.commit, /^[0-9a-f]{40}$/);
    assert.equal(lock.ref, "v9.9.9");
    assert.equal(lock.remote, "https://example.com/x.git");
  });
});

describe("a source repository without commits", () => {
  test("still installs the files from the working tree", async (t) => {
    if (!gitAvailable) return t.skip("git is not available");
    const w = world();
    git(w.source, "init", "-q");
    const result = await w.install();
    assert.equal(result.code, 0, result.text);
    assert.ok(existsSync(join(w.host, "scripts/ai/ai-agent.mjs")));
    assert.ok(existsSync(join(w.host, ".opencode/config/defaults.json")));
  });
});

describe("hardening: manifest", () => {
  for (const path of [
    "../x",
    ".git/hooks",
    ".github/workflows",
    "package.json",
    "/abs",
    "C:/x",
    ".opencode",
    ".opencode/other.mjs",
    ".opencode/ai-agent-bootstrap.mjs/../other.mjs",
  ]) {
    test(`manifest path "${path}" is rejected`, async () => {
      const w = world();
      const file = join(w.source, "scripts/ai/manifest.json");
      const manifest = JSON.parse(readFileSync(file, "utf8"));
      manifest.groups.evil = { install: "managed", paths: [path] };
      writeFileSync(file, JSON.stringify(manifest));
      const result = await w.install();
      assert.equal(result.code, 2, result.text);
      assert.match(result.text, /manifest path not allowed/);
      assert.deepEqual(readdirSync(w.host), []);
    });
  }

  test("a group the installer ignores may list any path", async () => {
    const w = world();
    const result = await w.install();
    assert.equal(result.code, 0, result.text);
  });

  test("the bootstrap is the only file allowed in the .opencode root", async () => {
    const w = world();
    const result = await w.install();
    assert.equal(result.code, 0, result.text);
    assert.equal(w.read(w.host, BOOTSTRAP), w.read(w.source, BOOTSTRAP));
    const lock = JSON.parse(w.read(w.host, LOCK));
    assert.equal(lock.files[BOOTSTRAP].kind, "managed");
    assert.deepEqual(
      Object.keys(lock.files).filter((path) => /^\.opencode\/[^/]+$/.test(path)),
      [BOOTSTRAP],
    );
  });
});

describe("git mode of the lock", () => {
  const entry = { kind: "managed", sha256: HASH };

  test("validateLock accepts an optional relative submodule path only", () => {
    const root = tmpdir();
    const base = { lockVersion: 1, files: {} };
    assert.ok(validateLock({ ...base, submodule: "tools/ai-agent-manager" }, root));
    for (const bad of ["", "../x", "/abs", "a/./b", "a//b", "C:/x", "a\\b", 5, null]) {
      assert.throws(
        () => validateLock({ ...base, submodule: bad }, root),
        /submodule must be a relative path/,
        String(bad),
      );
    }
  });

  test("validateLock accepts vendored and pinned and nothing else", () => {
    const root = tmpdir();
    const pinned = {
      lockVersion: 1,
      gitMode: "pinned",
      commit: "a".repeat(40),
      remote: "https://example.invalid/m.git",
      files: { "scripts/ai/a.mjs": entry },
    };
    assert.ok(validateLock({ ...pinned, gitMode: "vendored", commit: null }, root));
    assert.ok(validateLock({ lockVersion: 1, files: {} }, root));
    assert.ok(validateLock(pinned, root));
    for (const bad of [
      { ...pinned, gitMode: "latest" },
      { ...pinned, commit: null },
      { ...pinned, remote: null },
      { ...pinned, remote: "/local/path" },
    ]) {
      assert.throws(() => validateLock(bad, root), /ai-agent-manager\.lock\.json is invalid/);
    }
  });

  test("an install from a source without git is vendored and version prints the mode", async () => {
    const w = world();
    await w.install();
    assert.equal(JSON.parse(w.read(w.host, LOCK)).gitMode, "vendored");
    const text = await w.run(["version"]);
    assert.match(text.text, /^git mode: vendored$/m);
    assert.equal(JSON.parse((await w.run(["version", "--json"])).text).lock.gitMode, "vendored");
  });

  test("a v0.1.0 lock without the field counts as vendored", async () => {
    const w = world();
    await w.install();
    const lock = JSON.parse(w.read(w.host, LOCK));
    delete lock.gitMode;
    w.write(w.host, LOCK, `${JSON.stringify(lock, null, 2)}\n`);
    assert.match((await w.run(["version"])).text, /^git mode: vendored$/m);
    const update = await w.install();
    assert.equal(update.code, 0, update.text);
    assert.equal(JSON.parse(w.read(w.host, LOCK)).gitMode, "vendored");
  });

  test("an invalid mode in the lock exits 2", async () => {
    const w = world();
    w.write(w.host, LOCK, JSON.stringify({ lockVersion: 1, gitMode: "latest", files: {} }));
    const result = await w.install();
    assert.equal(result.code, 2, result.text);
    assert.match(result.text, /gitMode must be "vendored", "pinned" or "submodule"/);
  });
});

describe("messages", () => {
  const result = {
    source: {
      name: "ai-agent-manager",
      version: "1.2.3",
      ref: null,
      commit: "abcdef0123",
      remote: null,
    },
    entries: [
      { action: "created", path: "scripts/ai/a.mjs", kind: "managed" },
      { action: "updated", path: "scripts/ai/b.mjs", kind: "managed", forced: true },
      { action: "unchanged", path: "scripts/ai/c.mjs", kind: "managed" },
      { action: "conflict", path: "scripts/ai/d.mjs", kind: "managed", note: "customized" },
      { action: "kept", path: ".opencode/agents/qa.md", kind: "seed", note: "customized" },
      {
        action: "kept",
        path: "scripts/ai/e.mjs",
        kind: "managed",
        note: "removed upstream, modified locally",
      },
      { action: "deleted", path: "scripts/ai/f.mjs", kind: "managed" },
    ],
    counts: { created: 1, updated: 1, unchanged: 1, conflicts: 1, kept: 2, deleted: 1 },
    backup: ".opencode/runtime/backups/20260101T000000Z",
    dryRun: true,
    gitMode: "vendored",
  };

  test("English output keeps the v0.1.0 wording", () => {
    assert.deepEqual(formatInstallFiles(result), [
      "source: ai-agent-manager 1.2.3 (abcdef0)",
      "created scripts/ai/a.mjs",
      "updated (forced) scripts/ai/b.mjs",
      "conflict (changed in the project): scripts/ai/d.mjs",
      "kept (customized): .opencode/agents/qa.md",
      "kept (removed upstream, modified locally): scripts/ai/e.mjs",
      "deleted scripts/ai/f.mjs",
      "unchanged: 1",
      "install --from: created 1, updated 1, unchanged 1, conflicts 1, kept 2, deleted 1",
      "conflicts skipped: review the files, then rerun with --force to overwrite them (a backup is made) or keep the local changes",
      "dry run: nothing written",
      "backup: .opencode/runtime/backups/20260101T000000Z",
    ]);
    assert.equal(
      formatInstallFiles({ ...result, source: { ...result.source, commit: null } })[0],
      "source: ai-agent-manager 1.2.3 (no git)",
    );
    assert.deepEqual(
      formatRollback({
        backup: "20260101T000000Z",
        restored: ["a"],
        removed: ["b"],
        lock: "lock restored",
        safetyBackup: ".opencode/runtime/backups/x/rollback-y",
      }),
      [
        "restored a",
        "removed b",
        "lock restored",
        "current content of changed files saved: .opencode/runtime/backups/x/rollback-y",
        "install --rollback: restored 1, removed 1",
        "backup kept: .opencode/runtime/backups/20260101T000000Z",
      ],
    );
    assert.deepEqual(formatVersion({ version: "1.2.3", installed: false, lock: null }), [
      "ai-agent-manager 1.2.3",
      "not installed from a clone (no lock file)",
    ]);
  });

  test("a vendored install from a source that could be pinned says how to convert", () => {
    const pinnable = { ...result.source, remote: "https://example.invalid/m.git" };
    const lines = formatInstallFiles({ ...result, source: pinnable });
    assert.ok(
      lines.includes(
        "git mode: vendored; to stop tracking the engine files run `ai-agent git untrack`",
      ),
    );
    assert.equal(lines.length, formatInstallFiles(result).length + 1);
  });

  test("hashes ignore CRLF in text files and keep binary files byte for byte", () => {
    const lf = Buffer.from("one\ntwo\n");
    const crlf = Buffer.from("one\r\ntwo\r\n");
    assert.equal(textHash(crlf), textHash(lf));
    assert.notEqual(textHash(Buffer.from("one\ntwo\r")), textHash(lf));
    const binaryLf = Buffer.from([0, 1, 10, 2]);
    const binaryCrlf = Buffer.from([0, 1, 13, 10, 2]);
    assert.notEqual(textHash(binaryCrlf), textHash(binaryLf));
    assert.equal(textHash(Buffer.from("é\r\n")), textHash(Buffer.from("é\n")));
  });

  test("Ukrainian output translates every line and keeps paths", () => {
    const t = (key, params) => translate("uk", key, params);
    const lines = formatInstallFiles(result, t);
    assert.equal(lines.length, 12);
    assert.equal(lines[0], "джерело: ai-agent-manager 1.2.3 (abcdef0)");
    assert.equal(lines[2], "оновлено (примусово) scripts/ai/b.mjs");
    assert.match(lines[8], /^install --from: створено 1, оновлено 1, без змін 1/);
    for (const line of lines) assert.match(line, /[а-яіїєґ]|^\w+ [\w./-]+$/i);
  });

  test("every message key used by the install code exists in both languages", () => {
    const files = [
      "scripts/ai/lib/install-from.mjs",
      "scripts/ai/lib/install.mjs",
      "scripts/ai/lib/cli/lifecycle.mjs",
      "scripts/ai/lib/cli/git.mjs",
      "scripts/ai/lib/git-integration.mjs",
      "scripts/ai/lib/doctor.mjs",
      "scripts/ai/lib/uninstall-managed.mjs",
    ];
    const used = new Set();
    for (const file of files) {
      const text = readFileSync(join(REAL_ROOT, file), "utf8");
      for (const match of text.matchAll(/["'`]((?:install|git)\.[A-Za-z][\w.]*[\w])["'`]/g)) {
        used.add(match[1]);
      }
    }
    for (const action of ["created", "updated", "deleted", "unchanged", "skipped"]) {
      used.add(`install.action.${action}`);
    }
    for (const state of ["tracked", "modified", "untracked", "ignored"]) {
      used.add(`git.state.${state}`);
    }
    for (const name of ["pinned", "source", "owned", "restorable", "generated", "local"]) {
      used.add(`git.status.class.${name}`);
    }
    for (const mode of ["plan", "done"]) {
      for (const name of [
        "export",
        "files",
        "changed",
        "bootstrap",
        "lock",
        "generated",
        "foreign",
        "script",
        "block",
        "attributes",
        "localJson",
        "runtime",
        "runtimeKept",
        "unknown",
      ]) {
        used.add(`install.managed.${mode}.${name}`);
      }
    }
    for (const name of ["ok", "absent", "moved"]) used.add(`install.doctor.submodule.${name}`);
    for (const mode of ["vendored", "pinned"]) {
      used.add(`install.doctor.mode.${mode}`);
      used.add(`install.doctor.missing.${mode}`);
    }
    assert.ok(used.size > 80);
    for (const key of used) {
      assert.ok(
        typeof CATALOGS.install.en[key] === "string" || typeof CATALOGS.git.en[key] === "string",
        key,
      );
      const area = key.startsWith("git.") ? CATALOGS.git : CATALOGS.install;
      assert.ok(typeof area.uk[key] === "string", `uk ${key}`);
    }
  });
});

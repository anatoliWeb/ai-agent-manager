import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  readJson,
  stripJsonc,
  withLock,
  writeFileAtomic,
  writeJsonAtomic,
} from "../../scripts/ai/lib/fsutil.mjs";
import { makeRepo } from "./helpers.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function deadPid() {
  return spawnSync(process.execPath, ["-e", ""]).pid;
}

test("stripJsonc removes line and block comments", () => {
  const text = '{\n  // line\n  "a": 1, /* block\n comment */ "b": 2\n}';
  assert.deepEqual(JSON.parse(stripJsonc(text)), { a: 1, b: 2 });
});

test("stripJsonc removes trailing commas in objects and arrays", () => {
  const text = '{ "a": [1, 2, ], "b": { "c": 3, }, }';
  assert.deepEqual(JSON.parse(stripJsonc(text)), { a: [1, 2], b: { c: 3 } });
});

test("stripJsonc keeps comment markers and escaped quotes inside strings", () => {
  const text =
    '{ "url": "https://example.test/a//b", "c": "/* keep */", "q": "say \\"hi\\" // ok" }';
  assert.deepEqual(JSON.parse(stripJsonc(text)), {
    url: "https://example.test/a//b",
    c: "/* keep */",
    q: 'say "hi" // ok',
  });
});

test("stripJsonc keeps a comma followed by a bracket inside a string", () => {
  const text = '{ "text": "item, ]", "other": "x, }" }';
  assert.deepEqual(JSON.parse(stripJsonc(text)), { text: "item, ]", other: "x, }" });
});

test("readJson reads JSONC with a byte order mark", () => {
  const repo = makeRepo();
  try {
    const file = join(repo.root, "bom.jsonc");
    writeFileSync(file, '\uFEFF// head\n{ "a": 1, }\n');
    assert.deepEqual(readJson(file), { a: 1 });
  } finally {
    repo.cleanup();
  }
});

test("readJson reports invalid JSON with the path and the original cause", () => {
  const repo = makeRepo();
  try {
    const file = join(repo.root, "broken.json");
    writeFileSync(file, "{ not json");
    assert.throws(
      () => readJson(file),
      (error) => {
        assert.match(error.message, /invalid JSON in/);
        assert.ok(error.message.includes(file));
        assert.ok(error.cause instanceof SyntaxError);
        return true;
      },
    );
  } finally {
    repo.cleanup();
  }
});

test("readJson throws for a missing file and returns the fallback when given", () => {
  const repo = makeRepo();
  try {
    const file = join(repo.root, "missing.json");
    assert.throws(() => readJson(file), /file not found/);
    assert.deepEqual(readJson(file, {}), {});
    assert.equal(readJson(file, null), null);
  } finally {
    repo.cleanup();
  }
});

test("writeFileAtomic leaves no temporary files and replaces content", () => {
  const repo = makeRepo();
  try {
    const dir = join(repo.root, "nested", "deeper");
    const file = join(dir, "out.txt");
    for (let i = 0; i < 20; i += 1) writeFileAtomic(file, `value ${i}\n`);
    assert.equal(readFileSync(file, "utf8"), "value 19\n");
    assert.deepEqual(readdirSync(dir), ["out.txt"]);
    writeJsonAtomic(join(dir, "data.json"), { a: 1 });
    assert.deepEqual(readJson(join(dir, "data.json")), { a: 1 });
    assert.deepEqual(readdirSync(dir).sort(), ["data.json", "out.txt"]);
  } finally {
    repo.cleanup();
  }
});

test("withLock serializes eight concurrent writers", async () => {
  const repo = makeRepo();
  try {
    const lock = join(repo.root, "run", "counter.lock");
    const file = join(repo.root, "run", "counter.json");
    mkdirSync(join(repo.root, "run"), { recursive: true });
    writeJsonAtomic(file, { value: 0 });
    let active = 0;
    let overlapped = false;
    await Promise.all(
      Array.from({ length: 8 }, () =>
        withLock(lock, async () => {
          active += 1;
          if (active > 1) overlapped = true;
          const { value } = readJson(file);
          await sleep(10);
          writeJsonAtomic(file, { value: value + 1 });
          active -= 1;
        }),
      ),
    );
    assert.equal(overlapped, false);
    assert.deepEqual(readJson(file), { value: 8 });
    assert.deepEqual(readdirSync(join(repo.root, "run")), ["counter.json"]);
  } finally {
    repo.cleanup();
  }
});

test("withLock returns the value of the callback", async () => {
  const repo = makeRepo();
  try {
    const result = await withLock(join(repo.root, "a.lock"), async () => 42);
    assert.equal(result, 42);
  } finally {
    repo.cleanup();
  }
});

test("withLock takes over a lock whose process is dead", async () => {
  const repo = makeRepo();
  try {
    const lock = join(repo.root, "dead.lock");
    const info = { pid: deadPid(), os: process.platform, at: Date.now(), id: "stale" };
    writeFileSync(lock, JSON.stringify(info));
    const result = await withLock(lock, async () => "taken", { timeoutMs: 2000 });
    assert.equal(result, "taken");
  } finally {
    repo.cleanup();
  }
});

test("withLock does not judge a recent lock of another operating system by its pid", async () => {
  const repo = makeRepo();
  try {
    const lock = join(repo.root, "foreign-os.lock");
    const info = { pid: deadPid(), os: "other-os", at: Date.now(), id: "foreign" };
    writeFileSync(lock, JSON.stringify(info));
    await assert.rejects(
      withLock(lock, async () => "never", { timeoutMs: 120 }),
      /lock timeout/,
    );
  } finally {
    repo.cleanup();
  }
});

test("withLock takes over a lock with an old timestamp", async () => {
  const repo = makeRepo();
  try {
    const lock = join(repo.root, "old.lock");
    writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now() - 60000, id: "old" }));
    const result = await withLock(lock, async () => "taken", { timeoutMs: 2000, staleMs: 30000 });
    assert.equal(result, "taken");
  } finally {
    repo.cleanup();
  }
});

test("withLock takes over an unreadable lock file that is old", async () => {
  const repo = makeRepo();
  try {
    const lock = join(repo.root, "garbage.lock");
    writeFileSync(lock, "not json");
    const old = new Date(Date.now() - 120000);
    utimesSync(lock, old, old);
    const result = await withLock(lock, async () => "taken", { timeoutMs: 2000, staleMs: 30000 });
    assert.equal(result, "taken");
  } finally {
    repo.cleanup();
  }
});

test("withLock releases the lock after the callback throws", async () => {
  const repo = makeRepo();
  try {
    const lock = join(repo.root, "throw.lock");
    await assert.rejects(
      withLock(lock, async () => {
        throw new Error("boom");
      }),
      /boom/,
    );
    assert.deepEqual(
      readdirSync(repo.root).filter((name) => name.endsWith(".lock")),
      [],
    );
    assert.equal(await withLock(lock, async () => "again", { timeoutMs: 500 }), "again");
  } finally {
    repo.cleanup();
  }
});

test("withLock fails with a timeout error while a live holder keeps the lock", async () => {
  const repo = makeRepo();
  try {
    const lock = join(repo.root, "busy.lock");
    const holder = JSON.stringify({ pid: process.pid, at: Date.now(), id: "holder" });
    writeFileSync(lock, holder);
    await assert.rejects(
      withLock(lock, async () => "never", { timeoutMs: 150 }),
      /lock timeout/,
    );
    assert.equal(readFileSync(lock, "utf8"), holder);
  } finally {
    repo.cleanup();
  }
});

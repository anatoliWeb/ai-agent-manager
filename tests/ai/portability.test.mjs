import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CORE_DIRS = ["scripts/ai", ".opencode/plugins"];
const ALLOWED_ROOTS = ["scripts/ai", ".opencode"].map((dir) => join(ROOT, ...dir.split("/")));
const PROJECT_SPECIFIC = /apps[\\/](web|extension)|packages[\\/]|\bpnpm\b/i;

function sources(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === "vendor") continue;
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.(mjs|js)$/.test(name)) out.push(path);
  }
  return out;
}

const files = CORE_DIRS.flatMap((dir) => sources(join(ROOT, ...dir.split("/"))));

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

const IS_MANAGER_REPOSITORY = (() => {
  try {
    return JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).name === "ai-agent-manager";
  } catch {
    return false;
  }
})();

test(
  "every file of the manager is listed in the extraction manifest",
  { skip: !IS_MANAGER_REPOSITORY },
  () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, "scripts", "ai", "manifest.json"), "utf8"));
    const listed = Object.values(manifest.groups).flatMap((group) => group.paths);
    for (const path of listed) assert.ok(statSync(join(ROOT, ...path.split("/"))), path);
    const covered = (file) =>
      listed.some((path) => {
        const base = join(ROOT, ...path.split("/"));
        return file === base || file.startsWith(base + sep);
      });
    const dirs = [
      "scripts/ai",
      "tests/ai",
      "docs",
      ".opencode/config",
      ".opencode/profiles",
      ".opencode/agents",
      ".opencode/plugins",
    ];
    const missing = dirs
      .flatMap((dir) => walk(join(ROOT, ...dir.split("/"))))
      .filter((file) => !covered(file))
      .map((file) => relative(ROOT, file));
    assert.deepEqual(missing, []);
  },
);

test("the core sources mention nothing that belongs to one project", () => {
  assert.ok(files.length > 20);
  const offenders = files.filter((file) => PROJECT_SPECIFIC.test(readFileSync(file, "utf8")));
  assert.deepEqual(
    offenders.map((file) => relative(ROOT, file)),
    [],
  );
});

test("the core sources import only node built-ins and files of the manager", () => {
  const bad = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(
      /(?:^|\s)(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/gm,
    )) {
      const spec = match[1];
      if (spec.startsWith("node:")) continue;
      if (!spec.startsWith(".")) {
        bad.push(`${relative(ROOT, file)}: ${spec}`);
        continue;
      }
      const target = resolve(dirname(file), spec);
      if (!ALLOWED_ROOTS.some((root) => target === root || target.startsWith(root + sep))) {
        bad.push(`${relative(ROOT, file)}: ${spec}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

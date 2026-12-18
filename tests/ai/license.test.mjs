import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const IN_MANAGER_REPOSITORY = (() => {
  try {
    return JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).name === "ai-agent-manager";
  } catch {
    return false;
  }
})();

const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");

describe("licence", { skip: !IN_MANAGER_REPOSITORY }, () => {
  it("has the standard MIT text with a copyright line", () => {
    const text = read("LICENSE");
    assert.match(text, /^MIT License\r?\n/);
    assert.match(text, /^Copyright \(c\) 2026 anatoliWeb$/m);
    assert.match(text, /Permission is hereby granted, free of charge/);
    assert.match(text, /THE SOFTWARE IS PROVIDED "AS IS"/);
  });

  it("is declared in package.json and both README files", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.equal(pkg.license, "MIT");
    for (const name of ["README.md", "README.uk.md"]) {
      const head = read(name).split("\n").slice(0, 12).join("\n");
      assert.match(head, /\[MIT\]\(LICENSE\)/, name);
    }
  });

  it("documents the third-party licences in both languages and ships the chart licence", () => {
    for (const path of [
      ["docs", "license.md"],
      ["docs", "uk", "license.md"],
    ]) {
      const text = read(...path);
      assert.match(text, /MIT/);
      assert.match(text, /Chart\.js 4\.6\.3/);
      assert.match(text, /Apache-2\.0/);
    }
    assert.match(
      read("scripts", "ai", "web", "public", "vendor", "chart.LICENSE.md"),
      /MIT License/,
    );
  });

  it("lists only permissive licences among the packages of package-lock.json", () => {
    const lock = JSON.parse(read("package-lock.json"));
    const allowed =
      /^(MIT|ISC|BSD-2-Clause|BSD-3-Clause|Apache-2\.0|0BSD|BlueOak-1\.0\.0|Python-2\.0|CC0-1\.0)$/;
    const bad = [];
    for (const [path, info] of Object.entries(lock.packages)) {
      if (!path.startsWith("node_modules/")) continue;
      const manifest = join(ROOT, path, "package.json");
      const license =
        info.license ??
        (existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).license : undefined);
      if (typeof license !== "string" || !allowed.test(license)) bad.push(`${path}: ${license}`);
    }
    assert.deepEqual(bad, []);
  });
});

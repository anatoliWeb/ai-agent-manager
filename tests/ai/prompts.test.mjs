import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test, { describe } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const NAMES = ["INSTALL", "UPDATE", "REMOVE"];
const read = (name, lang) => readFileSync(join(ROOT, "prompts", `${name}.${lang}.md`), "utf8");
const steps = (text, word) =>
  [...text.matchAll(new RegExp(`^## ${word} (\\d+): (.+)$`, "gm"))].map((match) => ({
    number: Number(match[1]),
    title: match[2],
  }));

const IN_MANAGER_REPOSITORY = (() => {
  try {
    return JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).name === "ai-agent-manager";
  } catch {
    return false;
  }
})();

describe("prompts", { skip: !IN_MANAGER_REPOSITORY }, () => {
  for (const name of NAMES) {
    test(`${name}: English and Ukrainian have the same steps in the same order`, () => {
      const en = steps(read(name, "en"), "Step");
      const uk = steps(read(name, "uk"), "Крок");
      assert.ok(en.length >= 8, `${name} has ${en.length} steps`);
      assert.deepEqual(
        uk.map((step) => step.number),
        en.map((step) => step.number),
      );
      assert.deepEqual(
        en.map((step) => step.number),
        en.map((_, index) => index + 1),
      );
    });

    test(`${name}: both languages have the same number of command blocks`, () => {
      const blocks = (text) => [...text.matchAll(/^```/gm)].length;
      assert.equal(blocks(read(name, "uk")), blocks(read(name, "en")));
    });
    for (const lang of ["en", "uk"]) {
      test(`${name}.${lang}: no project name, absolute path or unsafe pattern`, () => {
        const text = read(name, lang);
        assert.doesNotMatch(text, /radiova/i);
        assert.doesNotMatch(text, /[A-Za-z]:\\/);
        assert.doesNotMatch(text, /\/(home|Users)\/[A-Za-z]/);
        assert.doesNotMatch(
          text,
          /(curl|wget|iwr|Invoke-WebRequest)[^\n|]*\|\s*(sh|bash|iex|pwsh|powershell)/i,
        );
        assert.match(text, /github\.com\/anatoliWeb\/ai-agent-manager/);
        assert.match(text, /(--force)/);
      });
    }
  }

  test("both READMEs have a Quick Start that points at all three prompts", () => {
    for (const [file, lang, heading] of [
      ["README.md", "en", "## Quick Start"],
      ["README.uk.md", "uk", "## Швидкий старт"],
    ]) {
      const text = readFileSync(join(ROOT, file), "utf8");
      const start = text.indexOf(heading);
      assert.ok(start >= 0, `${file} has ${heading}`);
      const section = text.slice(start, text.indexOf("\n## ", start + 5));
      for (const name of NAMES) {
        assert.ok(
          section.includes(`main/prompts/${name}.${lang}.md`),
          `${file} quick start names ${name}`,
        );
      }
      assert.ok(section.split("\n").length < 60);
    }
  });

  test("every prompt file referenced by a README exists", () => {
    for (const name of NAMES) {
      for (const lang of ["en", "uk"]) {
        assert.ok(existsSync(join(ROOT, "prompts", `${name}.${lang}.md`)));
      }
    }
  });
});

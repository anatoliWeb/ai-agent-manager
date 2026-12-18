import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CATALOGS,
  LANGUAGES,
  detectLanguage,
  languageOf,
  normalizeLanguage,
  translate,
} from "../../scripts/ai/lib/i18n/index.mjs";
import { makeRepo } from "./helpers.mjs";

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("catalogs", () => {
  it("have the same keys and placeholders in English and Ukrainian", () => {
    for (const [area, catalog] of Object.entries(CATALOGS)) {
      assert.deepEqual(Object.keys(catalog.uk).sort(), Object.keys(catalog.en).sort(), area);
      for (const key of Object.keys(catalog.en)) {
        assert.deepEqual(placeholders(catalog.uk[key]), placeholders(catalog.en[key]), key);
      }
    }
  });

  it("have no empty text and no key used by two areas", () => {
    const seen = new Map();
    for (const [area, catalog] of Object.entries(CATALOGS)) {
      for (const lang of LANGUAGES) {
        for (const [key, text] of Object.entries(catalog[lang])) {
          assert.ok(typeof text === "string" && text.trim() !== "", `${area}.${lang}.${key}`);
        }
      }
      for (const key of Object.keys(catalog.en)) {
        assert.equal(seen.has(key), false, `${key} is in ${seen.get(key)} and ${area}`);
        seen.set(key, area);
      }
    }
  });

  it("write Ukrainian text in Cyrillic", () => {
    for (const [area, catalog] of Object.entries(CATALOGS)) {
      for (const [key, text] of Object.entries(catalog.uk)) {
        const words = text.replace(/\{\w+\}|--[\w-]+|`[^`]*`|"[^"]*"/g, "");
        assert.ok(/[а-яіїєґ]/i.test(words), `${area}.${key}: ${text}`);
      }
    }
  });
});

describe("language selection", () => {
  it("falls back from Ukrainian to English and then to the key", () => {
    assert.equal(
      translate("uk", "config.saved", { key: "a", value: "1" }),
      "збережено перевизначення a = 1",
    );
    assert.equal(translate("en", "config.saved", { key: "a", value: "1" }), "saved override a = 1");
    assert.equal(translate("uk", "no.such.key"), "no.such.key");
    assert.equal(translate("en", "config.saved", { key: "a" }), "saved override a = {value}");
  });

  it("detects the language from the locale variables only", () => {
    assert.equal(detectLanguage({ LANG: "uk_UA.UTF-8" }), "uk");
    assert.equal(detectLanguage({ LC_ALL: "en_US.UTF-8", LANG: "uk_UA.UTF-8" }), "en");
    assert.equal(detectLanguage({ LANG: "C" }), "en");
    assert.equal(detectLanguage({}), "en");
    assert.equal(normalizeLanguage("uk-UA"), "uk");
    assert.equal(normalizeLanguage("fr"), "en");
  });

  it("uses AI_LANG over the override and the locale", () => {
    const repo = makeRepo();
    try {
      assert.equal(languageOf(repo.ctx({ LANG: "uk_UA.UTF-8" })), "uk");
      assert.equal(languageOf(repo.ctx({ AI_LANG: "en", LANG: "uk_UA.UTF-8" })), "en");
      assert.equal(languageOf(repo.ctx({ AI_LANG: "uk" })), "uk");
      assert.equal(languageOf(repo.ctx({ AI_LANG: "xx" })), "en");
    } finally {
      repo.cleanup();
    }
  });

  it("works in a folder without the registries", () => {
    assert.equal(
      languageOf({
        env: { AI_LANG: "uk" },
        paths: { config: "/nonexistent", local: "/nonexistent" },
      }),
      "uk",
    );
  });
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test, { before } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const PUBLIC = join(
  resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."),
  "scripts",
  "ai",
  "web",
  "public",
);
const source = (...parts) => readFileSync(join(PUBLIC, ...parts), "utf8");
const catalog = (lang) => JSON.parse(source("i18n", `${lang}.json`));
const load = (...parts) => import(pathToFileURL(join(PUBLIC, ...parts)).href);

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
};
globalThis.document = { querySelector: () => null, documentElement: {} };
globalThis.fetch = async (url) => ({
  json: async () => catalog(String(url).match(/(\w+)\.json$/)[1]),
});

let i18n;
before(async () => {
  i18n = await load("i18n.js");
  await i18n.loadLanguage();
});

const inLanguage = (lang) => {
  i18n.setLanguage(lang);
  return lang;
};

test("labelWith builds the key from prefix and name and falls back to the name", async () => {
  const { labelWith } = await load("labels.js");
  const seen = [];
  const translate = (key) => {
    seen.push(key);
    return key === "state.closed" ? "no recent failure" : key;
  };
  assert.equal(labelWith(translate, "state", "closed"), "no recent failure");
  assert.equal(labelWith(translate, "state", "weird"), "weird");
  assert.deepEqual(seen, ["state.closed", "state.weird"]);
});

test("the shared label helper of dom.js translates provider states in both languages", async () => {
  const { label } = await load("dom.js");
  for (const lang of ["en", "uk"]) {
    inLanguage(lang);
    for (const state of ["closed", "open", "half-open"]) {
      const text = label("state", state);
      assert.equal(text, catalog(lang)[`state.${state}`], `${lang}: ${state}`);
      assert.notEqual(text, state, `${lang}: ${state}`);
    }
    assert.equal(label("state", "unheard-of"), "unheard-of");
    assert.equal(
      label("advisor.status", "rolled-back"),
      catalog(lang)["advisor.status.rolled-back"],
    );
  }
});

test("the advisor page uses the shared label helper and not a private copy", () => {
  const page = source("pages", "advisor.js");
  assert.doesNotMatch(page, /function label\(/);
  assert.match(page, /\blabel,\n/);
  for (const name of ["dashboard", "profiles"]) {
    assert.match(source("pages", `${name}.js`), /label\("state", provider\.status\)/, name);
  }
});

test("chart helpers: only reported numbers count as values; milliseconds become seconds", async () => {
  const { hasValues, seconds } = await load("pages", "analytics.js");
  assert.equal(hasValues([]), false);
  assert.equal(hasValues([null, undefined, Number.NaN]), false);
  assert.equal(hasValues([null, 0]), true);
  assert.equal(seconds(1500), 1.5);
  assert.equal(seconds(null), null);
  assert.equal(seconds(undefined), null);
});

test("advisor page helpers format numbers, aliases and reasons in the chosen language", async () => {
  const page = await load("pages", "advisor.js");
  inLanguage("en");
  assert.equal(page.percent(12.34), "12.3%");
  assert.equal(page.percent(5, { signed: true, points: true }), "+5.0 points");
  assert.equal(page.aliasName({ alias: "a", model: "p/m" }), "a");
  assert.equal(page.aliasName("b"), "b");
  assert.equal(page.changeSummary([{ role: "dev", from: { alias: "x" }, to: "y" }]), "dev: x → y");
  assert.equal(
    page.recommendationReason({ expected: { tokensSavedPercent: 40, timeSavedPercent: 0 } }),
    "Success rate not lower; 40% fewer tokens per accepted task",
  );
  inLanguage("uk");
  assert.equal(page.percent(5, { signed: true, points: true }), "+5.0 п. п.");
  assert.equal(
    page.recommendationReason({ expected: { tokensSavedPercent: 40 } }),
    "Частка успіху не нижча; на 40% менше токенів на прийняте завдання",
  );
});

test("settings helpers read a control value and describe a source with its lock", async () => {
  const page = await load("pages", "settings.js");
  assert.equal(page.readValue({ checked: true }, { kind: "bool" }), true);
  assert.equal(page.readValue({ value: " 7 " }, { kind: "int" }), "7");
  assert.equal(page.readValue({ value: "uk" }, { kind: "enum" }), "uk");
  assert.equal(page.readValue({ value: "a/b" }, { kind: "pattern" }), "a/b");
  inLanguage("en");
  assert.equal(page.sourceText({ source: "override", lock: null }), "your override");
  assert.equal(
    page.sourceText({ source: "env AI_STATS", lock: "env AI_STATS=0" }),
    "environment variable AI_STATS. locked: env AI_STATS=0",
  );
});

test("dashboard profile text names the effective profile and the paused or degraded state", async () => {
  const page = await load("pages", "dashboard.js");
  inLanguage("en");
  assert.equal(page.profileText({ configured: "hybrid", effective: "hybrid" }), "hybrid");
  assert.equal(
    page.profileText({ configured: "hybrid", effective: "economy", degraded: true }),
    "hybrid, currently economy, degraded: a provider is down",
  );
  assert.match(page.profileText({ configured: "a", effective: "a", paused: true }), /paused/);
});

test("the Settings page does not wait for the slow OpenCode model list", () => {
  const page = source("pages", "settings.js");
  assert.doesNotMatch(page, /await get\("\/advisor\/models"\)/);
  assert.match(page, /modelsPending\.then\(/);
});

test("the Advisor page paints before the slow OpenCode requests and shows a failure of the model part", () => {
  const page = source("pages", "advisor.js");
  assert.match(page, /\n {2}loadRecommendations\(\);\n {2}buildAi\(\);\n/);
  assert.doesNotMatch(page, /await Promise\.all\(\[[^\]]*(loadRecommendations|buildAi)/);
  assert.match(
    page,
    /async function buildAi\(\) \{\n {4}try \{\n {6}await buildAiView\(\);\n {4}\} catch \(error\) \{\n {6}fill\(slots\.ai, errorBlock\(error\)\);/,
  );
});

test("the translations of the helpers exist in both catalogs", () => {
  for (const lang of ["en", "uk"]) {
    const messages = catalog(lang);
    for (const key of ["state.closed", "state.open", "state.half-open", "advisor.ai.chooseModel"]) {
      assert.ok(messages[key]?.trim(), `${lang}: ${key}`);
    }
  }
});

test("the advisor refusal codes get a localized message with their numbers", async () => {
  const page = await load("pages", "advisor.js");
  assert.deepEqual(page.SAFETY_CODES, [
    "advisor-unsafe",
    "environment-unavailable",
    "config-too-large",
  ]);
  for (const lang of ["en", "uk"]) {
    inLanguage(lang);
    for (const code of page.SAFETY_CODES) {
      const message = page.codeMessage({ code, size: 70000, limit: 65536 });
      const template = catalog(lang)[`advisor.code.${code}`];
      assert.equal(message, template.replace("{size}", "70000").replace("{limit}", "65536"));
      assert.doesNotMatch(message, /\{\w+\}/, `${lang}: ${code}`);
    }
  }
  assert.equal(page.codeMessage({ code: "something-else" }), null);
  assert.equal(page.codeMessage(undefined), null);
  inLanguage("en");
  assert.match(
    page.codeMessage({ code: "config-too-large", size: 70000, limit: 65536 }),
    /70000 bytes.*65536/,
  );
  assert.match(page.codeMessage({ code: "environment-unavailable" }), /Try again/);
  assert.match(page.codeMessage({ code: "advisor-unsafe" }), /Nothing was sent/);
});

test("a session that could not be deleted shows its id and the command to remove it by hand", async () => {
  const page = await load("pages", "advisor.js");
  inLanguage("en");
  assert.equal(page.sessionNote(undefined), null);
  assert.equal(page.sessionNote(null), null);
  assert.deepEqual(page.sessionNote({ id: "ses_TESTSESSION01", deleted: true }), {
    kind: "deleted",
  });
  const kept = page.sessionNote({ id: "ses_TESTSESSION02", deleted: false, reason: "timed out" });
  assert.equal(kept.kind, "kept");
  assert.equal(kept.command, "opencode session delete ses_TESTSESSION02");
  assert.match(kept.text, /ses_TESTSESSION02/);
  assert.match(kept.text, /timed out/);
  const unknown = page.sessionNote({ deleted: false });
  assert.equal(unknown.kind, "unknown");
  assert.equal(unknown.command, undefined);
  assert.match(unknown.text, /opencode session list/);
  inLanguage("uk");
  assert.match(page.sessionNote({ id: "ses_TESTSESSION02", deleted: false }).text, /вручну/);
});

test("the new advisor keys exist in both catalogs with the same placeholders", () => {
  const keys = [
    "advisor.code.advisor-unsafe",
    "advisor.code.environment-unavailable",
    "advisor.code.config-too-large",
    "advisor.session.deleted",
    "advisor.session.notDeleted",
    "advisor.session.noId",
    "advisor.environment.projectProviders",
  ];
  const holders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  for (const key of keys) {
    assert.ok(catalog("en")[key]?.trim() && catalog("uk")[key]?.trim(), key);
    assert.deepEqual(holders(catalog("uk")[key]), holders(catalog("en")[key]), key);
  }
});

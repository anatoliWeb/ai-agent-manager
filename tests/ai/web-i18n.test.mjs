import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import web from "../../scripts/ai/lib/i18n/catalog/web.mjs";
import { OVERRIDE_KEYS } from "../../scripts/ai/lib/overrides.mjs";
import { GROUPS } from "../../scripts/ai/lib/stats.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PUBLIC = join(ROOT, "scripts", "ai", "web", "public");
const catalog = (lang) => JSON.parse(readFileSync(join(PUBLIC, "i18n", `${lang}.json`), "utf8"));
const ADVISOR_REASONS = [
  "disabled",
  "unknown-agent",
  "unknown-alias",
  "same-model",
  "invalid-tasks",
  "no-comparable-tasks",
  "insufficient-sample",
  "no-profile",
  "provider-disabled",
  "provider-blocked",
  "provider-unavailable",
  "model-unavailable",
  "unverified",
  "not-listed",
  "lower-success",
  "more-retries",
  "more-fixes",
  "not-enough-saving",
  "better-candidate-exists",
  "unsupported-type",
  "unknown-role",
  "model-unlisted",
  "model-unverified",
  "not-allowed",
  "stale",
  "unknown",
];
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

function scripts(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "vendor") return [];
    if (statSync(path).isDirectory()) return scripts(path);
    return name.endsWith(".js") ? [path] : [];
  });
}

test("the panel catalogs have the same keys, placeholders and no empty value", () => {
  const en = catalog("en");
  const uk = catalog("uk");
  assert.deepEqual(Object.keys(uk).sort(), Object.keys(en).sort());
  for (const key of Object.keys(en)) {
    assert.ok(en[key].trim() !== "" && uk[key].trim() !== "", key);
    assert.deepEqual(placeholders(uk[key]), placeholders(en[key]), key);
  }
});

test("the panel catalog files are UTF-8 without a byte order mark", () => {
  for (const lang of ["en", "uk"]) {
    const bytes = readFileSync(join(PUBLIC, "i18n", `${lang}.json`));
    assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  }
});

test("every key the panel script asks for exists in both catalogs", () => {
  const en = catalog("en");
  const uk = catalog("uk");
  const missing = [];
  for (const file of scripts(PUBLIC)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/\bt\(\s*["']([\w.]+)["']/g)) {
      for (const [lang, messages] of [
        ["en", en],
        ["uk", uk],
      ]) {
        if (!(match[1] in messages)) missing.push(`${lang}: ${match[1]} (${file})`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("the keys built at run time are present", () => {
  const en = catalog("en");
  const wanted = [
    ...["dashboard", "agents", "profiles", "stats", "sessions", "settings"].map(
      (id) => `nav.${id}`,
    ),
    ...["lite", "supervised"].map((mode) => `mode.${mode}`),
    ...[...OVERRIDE_KEYS, "web.host", "profile"].map((key) => `setting.${key}`),
    ...["profile", "general", "agents", "failover", "stats", "web"].map(
      (id) => `settings.group.${id}`,
    ),
    ...["auto", "en", "uk"].map((id) => `settings.value.${id}`),
    ...["builtin", "defaults", "local", "override", "env"].map((id) => `settings.source.${id}`),
    ...GROUPS.map((group) => `stats.group.${group}`),
    ...["24h", "7d", "30d", "90d", "all"].map((id) => `stats.period.${id}`),
    ...["input", "output", "reasoning", "cacheRead", "cacheWrite"].map((id) => `stats.col.${id}`),
    ...["enable", "disable", "enabled", "disabled"].map((id) => `profiles.${id}`),
    ...["analytics", "advisor"].flatMap((id) => [`nav.${id}`, `${id}.off`, `settings.group.${id}`]),
    ...["analytics.enabled", "advisor.enabled", "advisor.model"].map((key) => `setting.${key}`),
    ...["model", "agent", "provider"].map((id) => `analytics.group.${id}`),
    ...["agent", "model", "provider", "type"].map((id) => `analytics.filter.${id}`),
    ...["7d", "30d", "90d", "all"].map((id) => `analytics.period.${id}`),
    ...["first", "second"].map((id) => `analytics.compare.${id}`),
    ...["low", "medium", "high"].map((id) => `advisor.confidence.${id}`),
    ...["pending", "applied", "rejected", "rolled-back"].map((id) => `advisor.status.${id}`),
    ...["deterministic", "ai"].map((id) => `advisor.source.${id}`),
    ...["lower", "similar", "higher", "unknown"].map((id) => `advisor.risk.${id}`),
    ...["analyze", "recommend"].map((id) => `advisor.ai.${id}`),
    ...["input", "output", "reasoning", "total"].map((id) => `advisor.usage.${id}`),
    ...ADVISOR_REASONS.map((id) => `advisor.reason.${id}`),
  ];
  assert.deepEqual(
    wanted.filter((key) => !(key in en)),
    [],
  );
});

test("the CLI messages of the panel exist in both languages with the same placeholders", () => {
  assert.deepEqual(Object.keys(web.uk).sort(), Object.keys(web.en).sort());
  for (const key of Object.keys(web.en)) {
    assert.ok(web.en[key].trim() !== "" && web.uk[key].trim() !== "", key);
    assert.deepEqual(placeholders(web.uk[key]), placeholders(web.en[key]), key);
  }
});

test("the vendored chart library has its licence and version note", () => {
  const note = readFileSync(join(PUBLIC, "vendor", "THIRD-PARTY.md"), "utf8");
  const version = /Chart\.js v(\d+\.\d+\.\d+)/.exec(
    readFileSync(join(PUBLIC, "vendor", "chart.umd.js"), "utf8").slice(0, 400),
  )[1];
  assert.match(note, new RegExp(`\\| ${version.replaceAll(".", "\\.")} `));
  assert.match(readFileSync(join(PUBLIC, "vendor", "chart.LICENSE.md"), "utf8"), /MIT License/);
});

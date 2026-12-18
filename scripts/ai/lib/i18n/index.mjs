import { resolveSettings } from "../context.mjs";
import { LANGUAGES } from "../overrides.mjs";
import advisor from "./catalog/advisor.mjs";
import analytics from "./catalog/analytics.mjs";
import common from "./catalog/common.mjs";
import config from "./catalog/config.mjs";
import doctor from "./catalog/doctor.mjs";
import git from "./catalog/git.mjs";
import install from "./catalog/install.mjs";
import run from "./catalog/run.mjs";
import stats from "./catalog/stats.mjs";
import status from "./catalog/status.mjs";
import web from "./catalog/web.mjs";

export { LANGUAGES };

export const CATALOGS = {
  advisor,
  analytics,
  common,
  config,
  doctor,
  git,
  install,
  run,
  stats,
  status,
  web,
};

const MERGED = Object.fromEntries(
  LANGUAGES.map((lang) => [
    lang,
    Object.assign({}, ...Object.values(CATALOGS).map((area) => area[lang] ?? {})),
  ]),
);

export function detectLanguage(env = process.env) {
  for (const name of ["LC_ALL", "LC_MESSAGES", "LANG"]) {
    const value = String(env[name] ?? "").toLowerCase();
    if (!value || value === "c" || value === "posix") continue;
    return value.startsWith("uk") ? "uk" : "en";
  }
  return "en";
}

export function normalizeLanguage(value, env = process.env) {
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  if (LANGUAGES.includes(text)) return text;
  if (text.startsWith("uk")) return "uk";
  if (text === "" || text === "auto") return detectLanguage(env);
  return "en";
}

export function languageOf(ctx) {
  let setting = "auto";
  try {
    setting = resolveSettings(ctx).settings.language;
  } catch {
    setting = ctx.env?.AI_LANG ?? "auto";
  }
  return normalizeLanguage(setting, ctx.env ?? process.env);
}

export function translate(lang, key, params = {}) {
  const template = MERGED[lang]?.[key] ?? MERGED.en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    params[name] === undefined ? match : String(params[name]),
  );
}

export function t(ctx, key, params) {
  return translate(languageOf(ctx), key, params);
}

export function translator(ctx) {
  const lang = languageOf(ctx);
  return (key, params) => translate(lang, key, params);
}

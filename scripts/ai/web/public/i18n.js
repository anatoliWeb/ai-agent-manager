const STORAGE_KEY = "aam.language";
const LANGUAGES = ["en", "uk"];

let catalogs = { en: {}, uk: {} };
let language = "en";

function fromBrowser() {
  return String(navigator.language ?? "")
    .toLowerCase()
    .startsWith("uk")
    ? "uk"
    : "en";
}

function firstLanguage() {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (LANGUAGES.includes(stored)) return stored;
  const setting = document.querySelector('meta[name="aam-language"]')?.content;
  return LANGUAGES.includes(setting) ? setting : fromBrowser();
}

export async function loadLanguage() {
  const loaded = await Promise.all(
    LANGUAGES.map((lang) => fetch(`i18n/${lang}.json`).then((response) => response.json())),
  );
  catalogs = Object.fromEntries(LANGUAGES.map((lang, index) => [lang, loaded[index]]));
  language = firstLanguage();
  document.documentElement.lang = language;
}

export function setLanguage(next) {
  if (!LANGUAGES.includes(next)) return;
  language = next;
  localStorage.setItem(STORAGE_KEY, next);
  document.documentElement.lang = next;
}

export const currentLanguage = () => language;

export function t(key, params = {}) {
  const template = catalogs[language]?.[key] ?? catalogs.en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    params[name] === undefined ? match : String(params[name]),
  );
}

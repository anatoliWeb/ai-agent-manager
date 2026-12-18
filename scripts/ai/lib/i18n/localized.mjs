import { CATALOGS, translate } from "./index.mjs";

export const english = (key, params) => translate("en", key, params);

const STATIC_KEYS = [
  "doctor.launcher.notInPath",
  "doctor.launcher.notFoundWhere",
  "doctor.modelsListFailed",
  "run.adapter.unknownVersion",
  "status.apply.foreignOverlay",
];

const KEY_BY_TEXT = new Map(STATIC_KEYS.map((key) => [english(key), key]));

const CHECK_PATTERNS = Object.keys(CATALOGS.status.en)
  .filter((key) => key.startsWith("status.check."))
  .map((key) => {
    const names = [];
    const source = english(key)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\\\{(\w+)\\\}/g, (match, name) => {
        names.push(name);
        return "([\\s\\S]+?)";
      });
    return { key, names, pattern: new RegExp(`^${source}$`) };
  });

const resolveParams = (t, params) =>
  Object.fromEntries(
    Object.entries(params).map(([name, value]) => [
      name,
      typeof value === "function" ? value(t) : value,
    ]),
  );

export function localized(key, params = {}) {
  return {
    text: english(key, resolveParams(english, params)),
    render: (t) => t(key, resolveParams(t, params)),
  };
}

export function known(t, text) {
  const key = KEY_BY_TEXT.get(text);
  if (key) return t(key);
  if (typeof text !== "string") return text;
  for (const { key: checkKey, names, pattern } of CHECK_PATTERNS) {
    const match = pattern.exec(text);
    if (match) return t(checkKey, Object.fromEntries(names.map((name, i) => [name, match[i + 1]])));
  }
  return text;
}

export function withRender(value, render) {
  if (render) Object.defineProperty(value, "render", { value: render });
  return value;
}

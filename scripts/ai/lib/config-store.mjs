import { resolveSettings, setLocal } from "./context.mjs";
import { readJson } from "./fsutil.mjs";
import { OVERRIDE_KEYS, coerceOverride, getPath } from "./overrides.mjs";

function assign(target, path, value) {
  const parts = path.split(".");
  let node = target;
  for (const part of parts.slice(0, -1)) {
    node[part] = node[part] && typeof node[part] === "object" ? { ...node[part] } : {};
    node = node[part];
  }
  node[parts.at(-1)] = value;
}

function unset(target, path) {
  const parts = path.split(".");
  const chain = [target];
  for (const part of parts.slice(0, -1)) {
    if (!chain.at(-1)?.[part] || typeof chain.at(-1)[part] !== "object") return;
    chain.at(-1)[part] = { ...chain.at(-1)[part] };
    chain.push(chain.at(-1)[part]);
  }
  delete chain.at(-1)[parts.at(-1)];
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    if (Object.keys(chain[i + 1]).length > 0) break;
    delete chain[i][parts[i]];
  }
}

export function readOverrides(ctx) {
  const stored = readJson(ctx.paths.local, {}).overrides;
  return stored && typeof stored === "object" ? stored : {};
}

export function settingRows(ctx) {
  const { settings, details, locks } = resolveSettings(ctx);
  const overrides = readOverrides(ctx);
  return [...OVERRIDE_KEYS, "web.host"].map((key) => ({
    key,
    value: getPath(settings, key),
    source: details[key],
    overridden: getPath(overrides, key) !== undefined,
    editable: key !== "web.host",
    lock: locks[key] ?? null,
  }));
}

export function setOverride(ctx, key, raw) {
  const checked = coerceOverride(key, raw);
  if (checked.error) return { ok: false, error: checked.error };
  const { locks } = resolveSettings(ctx);
  if (locks[key] && checked.value === true) {
    return { ok: false, error: `${key} is locked off by ${locks[key]}`, locked: locks[key] };
  }
  const copy = structuredClone(readOverrides(ctx));
  assign(copy, key, checked.value);
  setLocal(ctx, { overrides: copy });
  return { ok: true, key, value: checked.value };
}

export function resetOverrides(ctx, keys) {
  const current = structuredClone(readOverrides(ctx));
  const targets = keys && keys.length > 0 ? keys : OVERRIDE_KEYS;
  const removed = [];
  for (const key of targets) {
    if (getPath(current, key) === undefined) continue;
    unset(current, key);
    removed.push(key);
  }
  if (removed.length > 0) setLocal(ctx, { overrides: current });
  return { ok: true, removed };
}

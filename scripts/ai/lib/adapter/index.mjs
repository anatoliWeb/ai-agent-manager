import * as v1 from "./v1.mjs";

export const ADAPTERS = [v1];
export const DEFAULT_ADAPTER = v1;

export function supportedRanges() {
  return ADAPTERS.map((adapter) => adapter.supportedRange);
}

export function selectAdapter(version, override = "") {
  if (override) return ADAPTERS.find((adapter) => adapter.id === override) ?? null;
  return ADAPTERS.find((adapter) => adapter.supports(version)) ?? null;
}

// Generations that were measured and found incompatible with every adapter; the text is shown after the refusal.
const KNOWN_UNSUPPORTED = {
  2: "OpenCode 2.x serves its API under /api, streams other event names, takes the model per session, loads plugins only as { id, setup } definitions and its terminal UI has no --agent flag, so the manager plugin, supervised runs and lite runs do not work on it",
};

export function unsupportedDetail(version) {
  return version ? (KNOWN_UNSUPPORTED[version.major] ?? "") : "";
}

export function resolveAdapter({ version, override = "" }) {
  if (!version && !override) {
    return {
      ok: true,
      adapter: DEFAULT_ADAPTER,
      warning: "OpenCode version unknown; using the default adapter",
    };
  }
  const adapter = selectAdapter(version, override);
  if (adapter) return { ok: true, adapter };
  const found = override ? `adapter "${override}"` : `OpenCode ${version.raw}`;
  const detail = override ? "" : unsupportedDetail(version);
  return {
    ok: false,
    reason: `${found} has no adapter (supported: ${supportedRanges().join(", ")}); automatic switching is unavailable${detail ? ` (${detail})` : ""}. Do not upgrade or downgrade OpenCode for this; add an adapter instead`,
  };
}

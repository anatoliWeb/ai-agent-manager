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
  return {
    ok: false,
    reason: `${found} has no adapter (supported: ${supportedRanges().join(", ")}); automatic switching is unavailable. Do not upgrade or downgrade OpenCode for this; add an adapter instead`,
  };
}

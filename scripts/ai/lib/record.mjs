import { classifyError } from "./classify.mjs";
import { recordFailure, recordModelFailure, recordSuccess, refreshHealth } from "./health.mjs";
import { logEvent, readState, updateState } from "./state.mjs";
import { resolveSettings } from "./context.mjs";
import { loadRegistry } from "./registry.mjs";

const SEEN_LIMIT = 60;

export function providerKeyFor(registry, openCodeProviderId) {
  return (
    Object.entries(registry.providers.providers).find(
      ([, entry]) => entry.opencode === openCodeProviderId,
    )?.[0] ?? null
  );
}

export async function recordProviderFailure(
  ctx,
  {
    dedupeKey = null,
    providerID,
    modelID = null,
    error,
    force = false,
    agent = null,
    sessionID = null,
  },
) {
  const registry = loadRegistry(ctx);
  const { settings } = resolveSettings(ctx);
  const classification = typeof error?.class === "string" ? error : classifyError(error);
  const provider = providerKeyFor(registry, providerID);
  const result = await updateState(ctx, (state) => {
    state.seen ??= [];
    if (dedupeKey && state.seen.includes(dedupeKey)) return { duplicate: true, classification };
    if (dedupeKey) {
      state.seen.push(dedupeKey);
      if (state.seen.length > SEEN_LIMIT) state.seen.splice(0, state.seen.length - SEEN_LIMIT);
    }
    const now = ctx.now();
    refreshHealth(state, now);
    if (classification.scope === "provider" && provider) {
      const outcome = recordFailure(state, provider, classification, settings, now, { force });
      return { duplicate: false, classification, provider, ...outcome };
    }
    if (classification.scope === "model" && providerID && modelID) {
      recordModelFailure(state, `${providerID}/${modelID}`, classification, now);
      return { duplicate: false, classification, provider, modelMarked: true };
    }
    return { duplicate: false, classification, provider, ignored: true };
  });
  if (!result.duplicate) {
    logEvent(ctx, "provider-failure", {
      class: classification.class,
      scope: classification.scope,
      status: classification.status,
      provider: providerID,
      model: modelID,
      agent,
      session: sessionID,
      opened: Boolean(result.opened),
      failures: result.failures,
      message: classification.message,
    });
  }
  return result;
}

export async function recordProviderSuccess(ctx, { providerID, modelID = null }) {
  const registry = loadRegistry(ctx);
  const provider = providerKeyFor(registry, providerID);
  if (!provider) return { recovered: false };
  const peek = readState(ctx).providers[provider];
  if (!peek || (peek.state === "closed" && peek.failures === 0)) return { recovered: false };
  const result = await updateState(ctx, (state) => recordSuccess(state, provider, ctx.now()));
  if (result.recovered)
    logEvent(ctx, "provider-recovered", { provider: providerID, model: modelID });
  return result;
}

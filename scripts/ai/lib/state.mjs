import { readJson, withLock, writeJsonAtomic, appendLine, ensureDir } from "./fsutil.mjs";
import { emptyState } from "./health.mjs";
import { redactDeep } from "./redact.mjs";

export function readState(ctx) {
  let state;
  try {
    state = readJson(ctx.paths.state, null);
  } catch {
    state = null;
  }
  return state && typeof state === "object" && state.version === 1 ? state : emptyState();
}

export async function updateState(ctx, mutate) {
  ensureDir(ctx.paths.runtime);
  return withLock(ctx.paths.lock, async () => {
    const state = readState(ctx);
    const result = await mutate(state);
    state.updatedAt = ctx.now();
    writeJsonAtomic(ctx.paths.state, state);
    return result;
  });
}

export function logEvent(ctx, event, fields = {}) {
  const entry = redactDeep({
    at: new Date(ctx.now()).toISOString(),
    event,
    pid: process.pid,
    ...fields,
  });
  try {
    appendLine(ctx.paths.log, JSON.stringify(entry));
  } catch {
    // logging must never break a run
  }
  return entry;
}

export function readSession(ctx) {
  return readJson(ctx.paths.session, null);
}

export async function updateSession(ctx, mutate) {
  ensureDir(ctx.paths.runtime);
  return withLock(`${ctx.paths.lock}.session`, async () => {
    const session = readSession(ctx) ?? {
      version: 1,
      cycle: null,
      task: null,
      status: "idle",
      agent: null,
      sessionId: null,
      previousModel: null,
      currentModel: null,
      reason: null,
      completed: [],
      pending: [],
      updatedAt: null,
    };
    const result = await mutate(session);
    session.updatedAt = ctx.now();
    writeJsonAtomic(ctx.paths.session, session);
    return result;
  });
}

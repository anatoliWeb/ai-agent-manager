import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { runtimeSettings } from "./context.mjs";
import { readJson, withLock, writeJsonAtomic } from "./fsutil.mjs";

const DEFAULT_POLL_MS = 200;
const DEFAULT_STALE_SECONDS = 14400;
const MAX_LEASE_WAIT_MS = 120000;

const realSleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function staleMsOf(settings) {
  return (settings.staleSeconds ?? DEFAULT_STALE_SECONDS) * 1000;
}

function isStale(entry, now, staleMs) {
  if (now - (entry.at ?? 0) > staleMs) return true;
  if (entry.os === process.platform && Number.isInteger(entry.pid)) {
    return !processAlive(entry.pid);
  }
  return false;
}

function listOf(value) {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : [];
}

function readFile(path, field) {
  let data;
  try {
    data = readJson(path, {});
  } catch {
    data = {};
  }
  return listOf(data?.[field]);
}

function slotsLock(ctx) {
  return `${ctx.paths.slots}.lock`;
}

function leasesLock(ctx) {
  return `${ctx.paths.leases}.lock`;
}

function readSlotsFile(ctx) {
  let data;
  try {
    data = readJson(ctx.paths.slots, {});
  } catch {
    data = {};
  }
  return { active: listOf(data?.active), queue: listOf(data?.queue) };
}

function writeSlotsFile(ctx, data) {
  writeJsonAtomic(ctx.paths.slots, { version: 1, active: data.active, queue: data.queue });
}

function readLeasesFile(ctx) {
  return readFile(ctx.paths.leases, "leases");
}

function writeLeasesFile(ctx, leases) {
  writeJsonAtomic(ctx.paths.leases, { version: 1, leases });
}

function sweepSlots(data, now, staleMs) {
  return {
    active: data.active.filter((entry) => !isStale(entry, now, staleMs)),
    queue: data.queue.filter((entry) => !isStale(entry, now, staleMs)),
  };
}

function sweepLeases(leases, now, staleMs, leaseMs) {
  return leases.filter(
    (lease) => now - (lease.at ?? 0) <= leaseMs && !isStale(lease, now, staleMs),
  );
}

async function viewLocked(ctx, lockPath, read) {
  try {
    return await withLock(lockPath, () => read(), { timeoutMs: 3000 });
  } catch {
    return read();
  }
}

function owner(ctx, fields) {
  return { ...fields, pid: process.pid, os: process.platform, at: ctx.now() };
}

export async function registerAgent(ctx, { sessionId, agent, root = false, parentId = null }) {
  const settings = runtimeSettings(ctx);
  return withLock(slotsLock(ctx), () => {
    const now = ctx.now();
    const data = sweepSlots(readSlotsFile(ctx), now, staleMsOf(settings));
    const previous = data.active.find((entry) => entry.sessionId === sessionId);
    data.active = data.active.filter((entry) => entry.sessionId !== sessionId);
    data.queue = data.queue.filter((entry) => entry.sessionId !== sessionId);
    data.active.push({
      sessionId,
      ...owner(ctx, { agent, root: Boolean(root || previous?.root), parentId }),
      since: previous?.since ?? now,
    });
    writeSlotsFile(ctx, data);
    return { ok: true, active: data.active.length };
  });
}

export async function acquireSlot(
  ctx,
  { sessionId, agent, parentId = null, waitMs, pollMs = DEFAULT_POLL_MS, sleep = realSleep },
) {
  const settings = runtimeSettings(ctx);
  const limit = settings.maxAgents;
  const budget = waitMs ?? settings.agentQueueSeconds * 1000;
  const staleMs = staleMsOf(settings);
  const started = ctx.now();
  let admitted = false;
  try {
    for (;;) {
      const outcome = await attemptSlot();
      const waitedMs = Math.max(0, ctx.now() - started);
      if (outcome.admitted) {
        admitted = true;
        return { ok: true, waitedMs, active: outcome.active };
      }
      if (outcome.remaining <= 0) {
        return { ok: false, reason: "timeout", waitedMs, active: outcome.active, limit };
      }
      await sleep(Math.min(pollMs, outcome.remaining));
    }
  } finally {
    if (!admitted) await dropTicket(ctx, sessionId);
  }

  function attemptSlot() {
    return withLock(slotsLock(ctx), () => {
      const now = ctx.now();
      const data = sweepSlots(readSlotsFile(ctx), now, staleMs);
      if (data.active.some((entry) => entry.sessionId === sessionId)) {
        data.queue = data.queue.filter((entry) => entry.sessionId !== sessionId);
        writeSlotsFile(ctx, data);
        return { admitted: true, active: data.active.length };
      }
      let position = data.queue.findIndex((entry) => entry.sessionId === sessionId);
      if (position === -1) {
        data.queue.push({ sessionId, agent, parentId, ...owner(ctx, {}), since: now });
        position = data.queue.length - 1;
      } else {
        data.queue[position].at = now;
      }
      if (position < limit - data.active.length) {
        data.queue.splice(position, 1);
        data.active.push({
          sessionId,
          agent,
          root: false,
          parentId,
          ...owner(ctx, {}),
          since: now,
        });
        writeSlotsFile(ctx, data);
        return { admitted: true, active: data.active.length };
      }
      writeSlotsFile(ctx, data);
      return { admitted: false, active: data.active.length, remaining: budget - (now - started) };
    });
  }
}

async function dropTicket(ctx, sessionId) {
  try {
    await withLock(slotsLock(ctx), () => {
      const data = readSlotsFile(ctx);
      const queue = data.queue.filter((entry) => entry.sessionId !== sessionId);
      if (queue.length === data.queue.length) return;
      writeSlotsFile(ctx, { active: data.active, queue });
    });
  } catch {
    // a leftover ticket is swept as stale
  }
}

export async function touchAgents(ctx, sessionIds) {
  const ids = new Set(sessionIds);
  if (ids.size === 0) return 0;
  return withLock(slotsLock(ctx), () => {
    const data = readSlotsFile(ctx);
    const now = ctx.now();
    let touched = 0;
    for (const entry of data.active) {
      if (!ids.has(entry.sessionId)) continue;
      entry.at = now;
      entry.pid = process.pid;
      entry.os = process.platform;
      touched += 1;
    }
    if (touched > 0) writeSlotsFile(ctx, data);
    return touched;
  });
}

export async function touchAgent(ctx, sessionId) {
  return (await touchAgents(ctx, [sessionId])) > 0;
}

export async function releaseAgent(ctx, sessionId) {
  const released = await withLock(slotsLock(ctx), () => {
    const data = readSlotsFile(ctx);
    const before = data.active.length + data.queue.length;
    data.active = data.active.filter((entry) => entry.sessionId !== sessionId);
    data.queue = data.queue.filter((entry) => entry.sessionId !== sessionId);
    const changed = data.active.length + data.queue.length !== before;
    if (changed) writeSlotsFile(ctx, data);
    return changed;
  });
  await releaseSessionLeases(ctx, sessionId);
  return released;
}

export async function readSlots(ctx) {
  const settings = runtimeSettings(ctx);
  const data = await viewLocked(ctx, slotsLock(ctx), () => readSlotsFile(ctx));
  const now = ctx.now();
  const swept = sweepSlots(data, now, staleMsOf(settings));
  return {
    limit: settings.maxAgents,
    active: swept.active.map((entry) => ({
      sessionId: entry.sessionId,
      agent: entry.agent,
      root: Boolean(entry.root),
      parentId: entry.parentId ?? null,
      ageMs: Math.max(0, now - (entry.since ?? entry.at ?? now)),
      pid: entry.pid,
      os: entry.os,
    })),
    queue: swept.queue.map((entry) => ({
      sessionId: entry.sessionId,
      agent: entry.agent,
      waitingMs: Math.max(0, now - (entry.since ?? now)),
    })),
  };
}

export async function clearSlots(ctx) {
  const slots = await withLock(slotsLock(ctx), () => {
    const data = readSlotsFile(ctx);
    writeSlotsFile(ctx, { active: [], queue: [] });
    return data;
  });
  const leases = await withLock(leasesLock(ctx), () => {
    const data = readLeasesFile(ctx);
    writeLeasesFile(ctx, []);
    return data;
  });
  return { active: slots.active.length, queue: slots.queue.length, leases: leases.length };
}

function caseInsensitive(ctx) {
  return (
    process.platform === "win32" || /^\/mnt\/[a-z](\/|$)/i.test(ctx.root.replaceAll("\\", "/"))
  );
}

function canonical(path) {
  const tail = [];
  let current = path;
  for (;;) {
    try {
      return resolve(realpathSync.native(current), ...tail);
    } catch {
      const parent = dirname(current);
      if (parent === current) return path;
      tail.unshift(basename(current));
      current = parent;
    }
  }
}

export function normalizeLeasePath(ctx, file) {
  const absolute = canonical(resolve(ctx.root, String(file)));
  const rel = relative(canonical(resolve(ctx.root)), absolute);
  if (
    rel === "" ||
    rel === ".." ||
    rel.startsWith("..\\") ||
    rel.startsWith("../") ||
    isAbsolute(rel)
  ) {
    return { inside: false, key: null };
  }
  const posix = rel.replaceAll("\\", "/");
  return { inside: true, key: caseInsensitive(ctx) ? posix.toLowerCase() : posix };
}

export async function acquireLease(
  ctx,
  { sessionId, agent, file, waitMs, pollMs = DEFAULT_POLL_MS, sleep = realSleep },
) {
  const settings = runtimeSettings(ctx);
  if (!settings.fileLeases) return { ok: true, key: null, held: "disabled" };
  const normalized = normalizeLeasePath(ctx, file);
  if (!normalized.inside) return { ok: true, key: null, held: "outside" };
  const { key } = normalized;
  const budget = waitMs ?? Math.min(settings.agentQueueSeconds * 1000, MAX_LEASE_WAIT_MS);
  const staleMs = staleMsOf(settings);
  const leaseMs = settings.leaseSeconds * 1000;
  const started = ctx.now();
  for (;;) {
    const outcome = await withLock(leasesLock(ctx), () => {
      const now = ctx.now();
      const leases = sweepLeases(readLeasesFile(ctx), now, staleMs, leaseMs);
      const current = leases.find((lease) => lease.key === key);
      if (current && current.sessionId !== sessionId) {
        writeLeasesFile(ctx, leases);
        return {
          granted: false,
          holder: {
            sessionId: current.sessionId,
            agent: current.agent,
            ageMs: Math.max(0, now - current.at),
          },
        };
      }
      const held = current ? "same" : "new";
      const next = leases.filter((lease) => lease.key !== key);
      next.push({ key, file: String(file), sessionId, agent, ...owner(ctx, {}) });
      writeLeasesFile(ctx, next);
      return { granted: true, held };
    });
    const waitedMs = Math.max(0, ctx.now() - started);
    if (outcome.granted) return { ok: true, key, held: outcome.held };
    const remaining = budget - waitedMs;
    if (remaining <= 0) {
      return { ok: false, reason: "held", key, holder: outcome.holder, waitedMs };
    }
    await sleep(Math.min(pollMs, remaining));
  }
}

export async function acquireLeases(
  ctx,
  { sessionId, agent, files, waitMs, pollMs = DEFAULT_POLL_MS, sleep = realSleep },
) {
  const settings = runtimeSettings(ctx);
  if (!settings.fileLeases) return { ok: true, keys: [] };
  const byKey = new Map();
  for (const file of files) {
    const normalized = normalizeLeasePath(ctx, file);
    if (normalized.inside && !byKey.has(normalized.key)) byKey.set(normalized.key, file);
  }
  const keys = [...byKey.keys()].sort();
  const budget = waitMs ?? Math.min(settings.agentQueueSeconds * 1000, MAX_LEASE_WAIT_MS);
  const started = ctx.now();
  const created = [];
  const rollback = () =>
    Promise.all(created.map((key) => releaseLease(ctx, { sessionId, file: byKey.get(key) })));
  try {
    for (const key of keys) {
      const remaining = Math.max(0, budget - (ctx.now() - started));
      const result = await acquireLease(ctx, {
        sessionId,
        agent,
        file: byKey.get(key),
        waitMs: remaining,
        pollMs,
        sleep,
      });
      if (!result.ok) {
        await rollback();
        const waitedMs = Math.max(0, ctx.now() - started);
        return { ok: false, reason: "held", key, holder: result.holder, waitedMs };
      }
      if (result.held === "new") created.push(key);
    }
  } catch (error) {
    await rollback();
    throw error;
  }
  return { ok: true, keys };
}

export async function releaseLease(ctx, { sessionId, file }) {
  const normalized = normalizeLeasePath(ctx, file);
  if (!normalized.inside) return false;
  return withLock(leasesLock(ctx), () => {
    const leases = readLeasesFile(ctx);
    const next = leases.filter(
      (lease) => !(lease.key === normalized.key && lease.sessionId === sessionId),
    );
    if (next.length === leases.length) return false;
    writeLeasesFile(ctx, next);
    return true;
  });
}

export async function releaseSessionLeases(ctx, sessionId) {
  return withLock(leasesLock(ctx), () => {
    const leases = readLeasesFile(ctx);
    const next = leases.filter((lease) => lease.sessionId !== sessionId);
    if (next.length !== leases.length) writeLeasesFile(ctx, next);
    return leases.length - next.length;
  });
}

export async function readLeases(ctx) {
  const settings = runtimeSettings(ctx);
  const data = await viewLocked(ctx, leasesLock(ctx), () => readLeasesFile(ctx));
  const now = ctx.now();
  return sweepLeases(data, now, staleMsOf(settings), settings.leaseSeconds * 1000).map((lease) => ({
    key: lease.key,
    file: lease.file ?? lease.key,
    sessionId: lease.sessionId,
    agent: lease.agent,
    ageMs: Math.max(0, now - lease.at),
    pid: lease.pid,
    os: lease.os,
  }));
}

export function slotTimeoutMessage(result) {
  const seconds = Math.round((result.waitedMs ?? 0) / 1000);
  return `All ${result.limit} agent slots are in use (${result.active} running); waited ${seconds}s for a free slot. Wait for a running agent to finish, then start this agent again.`;
}

export function leaseConflictMessage(result) {
  const agent = result.holder?.agent ?? "another agent";
  const seconds = Math.round((result.holder?.ageMs ?? 0) / 1000);
  return `This file is being edited by the "${agent}" agent (lease held for ${seconds}s). Choose a different file or wait until that agent finishes.`;
}

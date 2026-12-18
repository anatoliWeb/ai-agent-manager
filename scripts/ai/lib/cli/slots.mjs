import { runtimeSettings } from "../context.mjs";
import { translator } from "../i18n/index.mjs";
import { english } from "../i18n/localized.mjs";
import { clearSlots, readLeases, readSlots } from "../slots.mjs";
import { formatDuration, table } from "./format.mjs";

const shortId = (id) => (String(id).length > 14 ? `${String(id).slice(0, 14)}…` : String(id));

export async function slotsCommand(ctx, parsed) {
  const t = translator(ctx);
  const action = parsed.positionals[0];
  if (action !== undefined && action !== "clear") {
    return {
      code: 2,
      data: { ok: false, error: english("status.slots.unknownAction", { action }) },
      lines: [`error: ${t("status.slots.unknownActionLine", { action })}`],
    };
  }
  if (action === "clear") return clear(ctx, Boolean(parsed.flags.yes), t);

  const settings = runtimeSettings(ctx);
  const slots = await readSlots(ctx);
  const leases = await readLeases(ctx);
  const lines = [t("status.slots.header", { active: slots.active.length, limit: slots.limit })];
  lines.push(
    ...table(
      slots.active.map((entry) => [
        shortId(entry.sessionId),
        entry.agent,
        t(entry.root ? "status.slots.root" : "status.slots.child"),
        formatDuration(entry.ageMs),
      ]),
    ),
  );
  if (slots.queue.length === 0) lines.push(t("status.slots.queueNone"));
  else {
    lines.push(t("status.slots.queue", { count: slots.queue.length }));
    lines.push(
      ...table(
        slots.queue.map((entry) => [
          shortId(entry.sessionId),
          entry.agent,
          t("status.slots.waiting", { duration: formatDuration(entry.waitingMs) }),
        ]),
      ),
    );
  }
  if (leases.length === 0) lines.push(t("status.slots.leasesNone"));
  else {
    lines.push(t("status.slots.leases", { count: leases.length }));
    lines.push(
      ...table(
        leases.map((lease) => [
          lease.file,
          "->",
          lease.agent,
          `(${shortId(lease.sessionId)}, ${formatDuration(lease.ageMs)})`,
        ]),
      ),
    );
  }
  const summary = {
    maxAgents: settings.maxAgents,
    agentQueueSeconds: settings.agentQueueSeconds,
    fileLeases: Boolean(settings.fileLeases),
    leaseSeconds: settings.leaseSeconds,
  };
  lines.push(
    t("status.slots.settings", {
      maxAgents: summary.maxAgents,
      wait: summary.agentQueueSeconds,
      leases: t(summary.fileLeases ? "common.on" : "common.off"),
      ttl: summary.leaseSeconds,
    }),
  );
  return { code: 0, data: { ok: true, ...slots, leases, settings: summary }, lines };
}

async function clear(ctx, yes, t) {
  if (!yes) {
    const slots = await readSlots(ctx);
    const leases = await readLeases(ctx);
    const counts = {
      active: slots.active.length,
      queue: slots.queue.length,
      leases: leases.length,
    };
    return {
      code: 2,
      data: { ok: false, cleared: false, wouldRemove: counts },
      lines: [t("status.slots.wouldRemove", counts), t("status.slots.confirm")],
    };
  }
  const removed = await clearSlots(ctx);
  return {
    code: 0,
    data: { ok: true, cleared: true, removed },
    lines: [t("status.slots.cleared", removed)],
  };
}

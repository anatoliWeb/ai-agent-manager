import { runtimeSettings } from "../context.mjs";
import { clearSlots, readLeases, readSlots } from "../slots.mjs";
import { formatDuration, table } from "./format.mjs";

const shortId = (id) => (String(id).length > 14 ? `${String(id).slice(0, 14)}…` : String(id));

export async function slotsCommand(ctx, parsed) {
  const action = parsed.positionals[0];
  if (action !== undefined && action !== "clear") {
    return {
      code: 2,
      data: { ok: false, error: `unknown action "${action}"` },
      lines: [`error: unknown action "${action}"; use \`slots\` or \`slots clear --yes\``],
    };
  }
  if (action === "clear") return clear(ctx, Boolean(parsed.flags.yes));

  const settings = runtimeSettings(ctx);
  const slots = await readSlots(ctx);
  const leases = await readLeases(ctx);
  const lines = [`agent slots: ${slots.active.length} of ${slots.limit} in use`];
  lines.push(
    ...table(
      slots.active.map((entry) => [
        shortId(entry.sessionId),
        entry.agent,
        entry.root ? "root" : "child",
        formatDuration(entry.ageMs),
      ]),
    ),
  );
  if (slots.queue.length === 0) lines.push("queue: none");
  else {
    lines.push(`queue: ${slots.queue.length} waiting`);
    lines.push(
      ...table(
        slots.queue.map((entry) => [
          shortId(entry.sessionId),
          entry.agent,
          `waiting ${formatDuration(entry.waitingMs)}`,
        ]),
      ),
    );
  }
  if (leases.length === 0) lines.push("file leases: none");
  else {
    lines.push(`file leases: ${leases.length}`);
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
    `settings: maxAgents=${summary.maxAgents}, queue wait=${summary.agentQueueSeconds}s, file leases ${
      summary.fileLeases ? "on" : "off"
    }, lease ttl=${summary.leaseSeconds}s`,
  );
  return { code: 0, data: { ok: true, ...slots, leases, settings: summary }, lines };
}

async function clear(ctx, yes) {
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
      lines: [
        `would remove ${counts.active} active agents, ${counts.queue} queued, ${counts.leases} file leases`,
        "run `ai-agent slots clear --yes` to confirm",
      ],
    };
  }
  const removed = await clearSlots(ctx);
  return {
    code: 0,
    data: { ok: true, cleared: true, removed },
    lines: [
      `cleared ${removed.active} active agents, ${removed.queue} queued, ${removed.leases} file leases`,
    ],
  };
}

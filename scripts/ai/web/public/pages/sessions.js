import { get, post } from "../api.js";
import {
  add,
  dataTable,
  duration,
  facts,
  h,
  mono,
  notAvailable,
  section,
  shortId,
} from "../dom.js";
import { t } from "../i18n.js";
import { morphChildren, remember } from "../morph.js";

const REFRESH_MS = 5000;

function sessionFacts(session) {
  if (!session) return h("p", { class: "muted" }, t("none"));
  const value = (text) => (text ? text : notAvailable());
  return facts([
    [t("sessions.status"), session.status],
    [t("sessions.cycle"), value(session.cycle)],
    [t("sessions.task"), value(session.task)],
    [t("sessions.agent"), value(session.agent)],
    [t("sessions.model"), value(session.currentModel)],
    [t("sessions.updated"), value(session.updatedAt)],
  ]);
}

export function view(data, ctx) {
  const clear = h(
    "button",
    {
      type: "button",
      class: "danger",
      onclick: async () => {
        if (!confirm(t("sessions.confirmFirst"))) return;
        if (!confirm(t("sessions.confirmSecond"))) return;
        try {
          await post("/slots/clear", { confirm: "yes" });
          ctx.notify(t("sessions.cleared"));
          ctx.refresh();
        } catch (error) {
          ctx.notify(error.message, true);
        }
      },
    },
    t("sessions.clear"),
  );
  return h(
    "div",
    {},
    section(t("sessions.supervisor"), sessionFacts(data.session)),
    section(
      t("sessions.active", { active: data.active.length, limit: data.limit }),
      dataTable({
        caption: t("sessions.active", { active: data.active.length, limit: data.limit }),
        head: [t("col.session"), t("col.agent"), t("col.kind"), t("col.age")],
        rows: data.active.map((entry) => [
          mono(shortId(entry.sessionId)),
          entry.agent,
          entry.root ? t("sessions.root") : t("sessions.child"),
          duration(entry.ageMs),
        ]),
      }),
    ),
    section(
      t("sessions.queue", { count: data.queue.length }),
      dataTable({
        caption: t("sessions.queue", { count: data.queue.length }),
        head: [t("col.session"), t("col.agent"), t("col.waiting")],
        rows: data.queue.map((entry) => [
          mono(shortId(entry.sessionId)),
          entry.agent,
          duration(entry.waitingMs),
        ]),
      }),
      h(
        "p",
        { class: "muted" },
        t("sessions.queueNote", { seconds: data.settings.agentQueueSeconds }),
      ),
    ),
    section(
      t("sessions.leases", { count: data.leases.length }),
      h(
        "p",
        { class: "muted" },
        t("sessions.leaseNote", {
          state: t(data.settings.fileLeases ? "on" : "off"),
          seconds: data.settings.leaseSeconds,
        }),
      ),
      dataTable({
        caption: t("sessions.leases", { count: data.leases.length }),
        head: [t("col.file"), t("col.agent"), t("col.session"), t("col.age")],
        rows: data.leases.map((lease) => [
          mono(lease.key),
          lease.agent,
          mono(shortId(lease.sessionId)),
          duration(lease.ageMs),
        ]),
      }),
    ),
    section(
      t("sessions.blocks"),
      dataTable({
        caption: t("sessions.blockedProviders"),
        head: [t("col.provider"), t("col.cooldown"), t("col.reason")],
        rows: data.blocks.providers.map((entry) => [
          entry.key,
          duration(entry.cooldownRemainingMs),
          entry.lastClass ?? notAvailable(),
        ]),
        empty: t("sessions.noBlockedProviders"),
      }),
      dataTable({
        caption: t("sessions.blockedModels"),
        head: [t("col.model"), t("col.cooldown"), t("col.reason")],
        rows: data.blocks.models.map((entry) => [
          mono(entry.model),
          duration(entry.remainingMs),
          entry.reason ?? notAvailable(),
        ]),
        empty: t("sessions.noBlockedModels"),
      }),
    ),
    h("p", {}, clear),
  );
}

export async function render(root, ctx) {
  const slot = h("div", {});
  add(root, slot);
  let closed = false;
  const draw = async () => {
    const data = await get("/slots");
    if (closed) return;
    const nodes = [view(data, { ...ctx, refresh: draw })];
    if (slot.childNodes.length === 0) {
      add(slot, ...nodes);
      remember(slot);
    } else morphChildren(slot, nodes);
  };
  await draw();
  const unwatch = ctx.live?.watch("sessions", async (_topics, guard) => {
    if (!guard.closed) await draw();
  });
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") {
      draw()
        .then(() => ctx.live?.touch())
        .catch((error) => ctx.notify(error.message, true));
    }
  }, REFRESH_MS);
  return () => {
    closed = true;
    unwatch?.();
    clearInterval(timer);
  };
}

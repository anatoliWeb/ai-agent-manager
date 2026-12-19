import { get } from "../api.js";
import {
  add,
  dataTable,
  facts,
  label,
  h,
  mono,
  notAvailable,
  num,
  section,
  unavailableBlock,
  yesNo,
} from "../dom.js";
import { t } from "../i18n.js";
import { morphChildren, remember } from "../morph.js";

export function profileText(profile) {
  const parts = [profile.configured];
  if (profile.effective && profile.effective !== profile.configured) {
    parts.push(t("dashboard.effective", { name: profile.effective }));
  }
  if (profile.paused) parts.push(t("dashboard.paused"));
  else if (profile.degraded) parts.push(t("dashboard.degraded"));
  return parts.join(", ");
}

function statsFacts(summary) {
  if (!summary.available) return unavailableBlock(summary);
  if (!summary.enabled) {
    return h(
      "p",
      { class: "muted" },
      t("stats.off"),
      summary.lockedBy ? ` (${summary.lockedBy})` : "",
    );
  }
  const totals = summary.totals;
  return facts([
    [t("stats.col.messages"), num(totals.messages)],
    [t("stats.col.input"), num(totals.input)],
    [t("stats.col.output"), num(totals.output)],
    [t("stats.col.retries"), num(totals.retries)],
    [t("stats.col.errors"), num(totals.errors)],
    [t("stats.col.switches"), num(totals.switches)],
  ]);
}

function providersTable(overview, opencode) {
  const loggedIn = new Map(
    opencode?.providers?.available
      ? opencode.providers.items.map((item) => [item.key, item.loggedIn])
      : [],
  );
  const state = (provider) => (provider.usable ? t("state.usable") : provider.reason);
  return dataTable({
    caption: t("dashboard.providers"),
    head: [
      t("col.provider"),
      t("col.opencodeId"),
      t("col.state"),
      t("col.inProfile"),
      t("col.enabled"),
      t("col.loggedIn"),
    ],
    rows: overview.providers.map((provider) => [
      provider.key,
      mono(provider.opencode),
      `${label("state", provider.status)}, ${state(provider)}`,
      yesNo(provider.allowed),
      yesNo(provider.enabled),
      !opencode
        ? t("checking")
        : opencode.providers.available
          ? yesNo(loggedIn.get(provider.key) ?? null)
          : notAvailable(opencode.providers.reason),
    ]),
    empty: t("none"),
  });
}

function modelsTable(opencode) {
  if (!opencode) return h("p", { class: "muted" }, t("checking"));
  if (!opencode.models.available) return unavailableBlock(opencode.models);
  return dataTable({
    caption: t("dashboard.models"),
    head: [t("col.alias"), t("col.model"), t("col.tier"), t("col.provider"), t("col.listed")],
    rows: opencode.models.items.map((item) => [
      item.alias,
      mono(item.model),
      item.tier,
      item.provider,
      yesNo(item.listed),
    ]),
  });
}

export function view(state) {
  const { overview, opencode, slots } = state;
  const session = overview.session;
  return [
    facts(
      [
        [
          t("dashboard.project"),
          h("span", {}, overview.project.name, " ", mono(overview.project.root)),
        ],
        [t("dashboard.version"), overview.version],
        [t("dashboard.profile"), profileText(overview.profile)],
        [t("dashboard.mode"), t(`mode.${overview.mode}`)],
        [
          t("dashboard.agents"),
          t("dashboard.agentsOf", { active: overview.agents.active, max: overview.agents.max }),
        ],
        [t("dashboard.queue"), t("dashboard.waiting", { count: overview.queue.waiting })],
        slots ? [t("dashboard.leases"), num(slots.leases.length)] : null,
        [
          t("dashboard.session"),
          session ? `${session.status}${session.agent ? `, ${session.agent}` : ""}` : t("none"),
        ],
      ].filter(Boolean),
    ),
    overview.profile.error
      ? h("p", { class: "error", role: "alert" }, overview.profile.error)
      : null,
    section(t("dashboard.providers"), providersTable(overview, opencode)),
    section(t("dashboard.models"), modelsTable(opencode)),
    section(t("dashboard.stats", { days: overview.stats.days ?? 7 }), statsFacts(overview.stats)),
  ];
}

const loadSlots = () => get("/slots").catch(() => null);

export async function render(root, ctx) {
  const [overview, slots] = await Promise.all([get("/overview"), loadSlots()]);
  const state = { overview, slots, opencode: null };
  add(root, ...view(state));
  remember(root);
  let active = true;
  const show = () => morphChildren(root, view(state));
  get("/opencode")
    .then((opencode) => {
      if (!active) return;
      state.opencode = opencode;
      show();
    })
    .catch((error) => {
      if (!active) return;
      const failed = { available: false, reason: error.message };
      state.opencode = { providers: failed, models: failed };
      show();
    });
  const unwatch = ctx?.live?.watch("dashboard", async (_topics, guard) => {
    const [next, nextSlots] = await Promise.all([get("/overview"), loadSlots()]);
    if (guard.closed || !active) return;
    state.overview = next;
    state.slots = nextSlots ?? state.slots;
    show();
  });
  return () => {
    active = false;
    unwatch?.();
  };
}

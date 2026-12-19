import { get, post } from "../api.js";
import { add, dataTable, h, mono, notAvailable, section } from "../dom.js";
import { t } from "../i18n.js";
import { morphChildren, remember } from "../morph.js";

function inUse(role) {
  const { effective } = role;
  if (!effective) return notAvailable();
  if (effective.state !== "ok") return t("agents.paused");
  return h(
    "span",
    {},
    mono(effective.model),
    effective.fallback ? ` (${t("agents.fallbackInUse")})` : "",
  );
}

function assignControl(role, data, ctx) {
  const id = `assign-${role.id}`;
  const select = h(
    "select",
    { id, "aria-label": t("agents.modelFor", { role: role.name }) },
    h("option", { value: "" }, t("agents.profileDefault")),
    data.allowed.map((item) =>
      h(
        "option",
        { value: item.alias, selected: item.alias === role.manual },
        `${item.alias} (${item.model})`,
      ),
    ),
  );
  const apply = h(
    "button",
    {
      type: "button",
      onclick: async () => {
        try {
          const body = select.value
            ? { role: role.id, alias: select.value }
            : { role: role.id, clear: true };
          await post("/agents/assign", body);
          ctx.notify(t("agents.saved", { role: role.name }));
          ctx.rerender();
        } catch (error) {
          ctx.notify(error.message, true);
        }
      },
    },
    t("apply"),
  );
  return h("div", { class: "inline", "data-live-group": role.id }, select, apply);
}

export function view(data, ctx) {
  return [
    h("p", { class: "muted" }, t("agents.profileNote", { profile: data.profile })),
    data.lockedBy ? h("p", {}, t("agents.envWins", { name: data.lockedBy })) : null,
    dataTable({
      caption: t("nav.agents"),
      head: [
        t("col.role"),
        t("col.assigned"),
        t("col.manual"),
        t("col.inUse"),
        t("col.fallbacks"),
        t("col.state"),
        t("col.assign"),
      ],
      rows: data.active.map((role) => [
        h(
          "span",
          {},
          h("strong", {}, role.name),
          h("br"),
          h("span", { class: "muted" }, role.description),
        ),
        role.assigned ? mono(role.assigned) : notAvailable(),
        role.manual ? mono(role.manual) : t("none"),
        inUse(role),
        role.fallback.length ? role.fallback.map((item) => item.alias).join(", ") : t("none"),
        role.busy > 0 ? t("agents.busy", { count: role.busy }) : t("agents.idle"),
        assignControl(role, data, ctx),
      ]),
    }),
    data.inactive.length
      ? section(
          t("agents.inactive"),
          h(
            "ul",
            {},
            data.inactive.map((role) =>
              h(
                "li",
                {},
                h("strong", {}, role.name ?? role.id),
                role.coveredBy ? ` — ${t("agents.coveredBy", { role: role.coveredBy })}` : "",
              ),
            ),
          ),
        )
      : null,
  ];
}

export async function render(root, ctx) {
  const data = await get("/agents");
  add(root, ...view(data, ctx));
  remember(root);
  const unwatch = ctx.live?.watch("agents", async (_topics, guard) => {
    const next = await get("/agents");
    if (guard.closed) return;
    morphChildren(root, view(next, ctx));
  });
  return () => unwatch?.();
}

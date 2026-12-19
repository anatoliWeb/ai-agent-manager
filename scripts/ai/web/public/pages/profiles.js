import { get, post } from "../api.js";
import { add, dataTable, duration, h, label, mono, section, yesNo } from "../dom.js";
import { t } from "../i18n.js";
import { morphChildren, remember } from "../morph.js";

function action(ctx, label, run, disabled = false) {
  return h(
    "button",
    {
      type: "button",
      disabled,
      onclick: async () => {
        try {
          await run();
          ctx.rerender();
        } catch (error) {
          ctx.notify(error.message, true);
        }
      },
    },
    label,
  );
}

function profilesTable(data, ctx) {
  return dataTable({
    caption: t("profiles.list"),
    head: [
      t("col.profile"),
      t("col.description"),
      t("col.providers"),
      t("col.failover"),
      t("col.crossProvider"),
      t("col.downgrade"),
      t("col.review"),
      t("col.action"),
    ],
    rows: data.profiles.map((profile) => [
      h(
        "span",
        {},
        h("strong", {}, profile.name),
        profile.configured ? ` (${t("profiles.active")})` : "",
      ),
      profile.description,
      profile.allowedProviders.join(", "),
      profile.failover,
      yesNo(profile.crossProvider),
      yesNo(profile.downgrade),
      yesNo(profile.independentReview),
      action(
        ctx,
        t("profiles.use"),
        async () => {
          await post("/profiles/use", { name: profile.name });
          ctx.notify(t("profiles.switched", { name: profile.name }));
        },
        profile.configured,
      ),
    ]),
  });
}

function providersTable(data, ctx) {
  return dataTable({
    caption: t("profiles.providers"),
    head: [
      t("col.provider"),
      t("col.opencodeId"),
      t("col.state"),
      t("col.enabled"),
      t("col.cooldown"),
      t("col.action"),
    ],
    rows: data.providers.map((provider) => {
      const next = provider.enabled ? "disable" : "enable";
      return [
        provider.key,
        mono(provider.opencode),
        label("state", provider.status),
        yesNo(provider.enabled),
        provider.cooldownRemainingMs > 0 ? duration(provider.cooldownRemainingMs) : t("none"),
        provider.lockedBy
          ? t("profiles.lockedBy", { name: provider.lockedBy })
          : action(ctx, t(`profiles.${next}`), async () => {
              await post("/providers/set", { action: next, name: provider.key });
              ctx.notify(t(`profiles.${next}d`, { name: provider.key }));
            }),
      ];
    }),
  });
}

export function view(data, ctx) {
  return [
    data.lockedBy.profile
      ? h("p", {}, t("profiles.envWins", { name: data.lockedBy.profile }))
      : null,
    data.effective && data.effective !== data.configured
      ? h("p", {}, t("profiles.effective", { name: data.effective }))
      : null,
    profilesTable(data, ctx),
    section(
      t("profiles.providers"),
      data.lockedBy.providers
        ? h("p", { class: "muted" }, t("profiles.listLocked", { name: data.lockedBy.providers }))
        : null,
      providersTable(data, ctx),
    ),
  ];
}

export async function render(root, ctx) {
  const data = await get("/profiles");
  add(root, ...view(data, ctx));
  remember(root);
  const unwatch = ctx.live?.watch("profiles", async (_topics, guard) => {
    const next = await get("/profiles");
    if (guard.closed) return;
    morphChildren(root, view(next, ctx));
  });
  return () => unwatch?.();
}

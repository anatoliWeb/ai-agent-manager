import { add, h, mono } from "../dom.js";
import { t } from "../i18n.js";

const WAYS = {
  analytics: { command: "ai-agent config set analytics.enabled true", env: "AI_ANALYTICS=1" },
  advisor: { command: "ai-agent config set advisor.enabled true", env: "AI_ADVISOR_ENABLED=1" },
};

export function renderOff(root, name, state) {
  const way = WAYS[name];
  add(
    root,
    h("p", {}, t(`${name}.off`)),
    state.lockedBy
      ? h("p", {}, t("off.locked", { reason: state.lockedBy }))
      : h(
          "p",
          {},
          t("off.enable"),
          " ",
          mono(way.command),
          " ",
          t("off.or"),
          " ",
          mono(way.env),
          ". ",
          t("off.orSettings"),
        ),
    h("p", { class: "muted" }, t("off.others")),
  );
}

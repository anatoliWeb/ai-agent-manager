import { get, post } from "../api.js";
import { add, dataTable, fill, h, mono, section } from "../dom.js";
import { t } from "../i18n.js";

const GROUPS = [
  ["general", ["language"]],
  ["agents", ["maxAgents", "agentQueueSeconds", "fileLeases", "leaseSeconds"]],
  ["failover", ["autoFallback", "autoRecovery"]],
  ["stats", ["stats.enabled", "stats.retentionDays", "stats.maxMegabytes"]],
  ["analytics", ["analytics.enabled"]],
  ["advisor", ["advisor.enabled", "advisor.model", "advisor.projectProviders"]],
  ["web", ["web.enabled", "web.host", "web.port", "web.autoPort"]],
];

function fillModelSelect(select, row, models) {
  const offered = (models?.models ?? []).filter((item) => item.available).map((item) => item.id);
  const stored = String(row.value ?? "");
  const missing = stored !== "" && !offered.includes(stored);
  fill(
    select,
    h("option", { value: "", selected: stored === "" }, t("settings.value.none")),
    offered.map((value) => h("option", { value, selected: value === stored }, value)),
    missing
      ? h(
          "option",
          { value: stored, selected: true },
          t("settings.modelUnavailable", { model: stored }),
        )
      : null,
  );
}

function modelSelect(id, row) {
  const stored = String(row.value ?? "");
  return h(
    "select",
    { id, disabled: true },
    h("option", { value: stored, selected: true }, stored || t("settings.value.none")),
  );
}

function control(row, rule) {
  const id = `setting-${row.key}`;
  const disabled = Boolean(row.lock) || !row.editable;
  if (!rule) return h("input", { id, type: "text", value: String(row.value), readOnly: true });
  if (rule.kind === "pattern" && row.key === "advisor.model") {
    return modelSelect(id, row);
  }
  if (rule.kind === "pattern")
    return h("input", { id, type: "text", value: String(row.value), disabled });
  if (rule.kind === "bool") {
    return h("input", { id, type: "checkbox", checked: Boolean(row.value), disabled });
  }
  if (rule.kind === "enum") {
    return h(
      "select",
      { id, disabled },
      rule.values.map((value) =>
        h("option", { value, selected: value === row.value }, t(`settings.value.${value}`)),
      ),
    );
  }
  return h("input", {
    id,
    type: "number",
    min: rule.min,
    max: rule.max,
    step: rule.kind === "int" ? "1" : "any",
    value: String(row.value),
    disabled,
  });
}

export function readValue(input, rule) {
  if (rule.kind === "bool") return input.checked;
  if (rule.kind === "enum" || rule.kind === "pattern") return input.value;
  return input.value.trim();
}

export function sourceText(row) {
  const known = ["builtin", "defaults", "local", "override"].includes(row.source);
  const parts = [
    row.source.startsWith("env ")
      ? t("settings.source.env", { name: row.source.slice(4) })
      : known
        ? t(`settings.source.${row.source}`)
        : row.source,
  ];
  if (row.lock) parts.push(t("settings.locked", { reason: row.lock }));
  return parts.join(". ");
}

function settingRow(row, rule, ctx) {
  const input = control(row, rule);
  const save = async () => {
    try {
      const result = await post("/settings/set", { key: row.key, value: readValue(input, rule) });
      ctx.notify(result.restartNeeded ? t("settings.savedRestart") : t("settings.saved"));
      ctx.rerender();
    } catch (error) {
      ctx.notify(error.message, true);
    }
  };
  const reset = async () => {
    try {
      await post("/settings/reset", { key: row.key });
      ctx.notify(t("settings.resetDone"));
      ctx.rerender();
    } catch (error) {
      ctx.notify(error.message, true);
    }
  };
  if (rule?.kind === "int" || rule?.kind === "number") {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") save();
    });
  }
  const buttons = [];
  if (row.editable && !row.lock) {
    buttons.push(h("button", { type: "button", onclick: save }, t("save")));
  }
  if (row.editable && row.overridden) {
    buttons.push(h("button", { type: "button", onclick: reset }, t("settings.reset")));
  }
  return [
    h("span", {}, h("label", { for: input.id }, t(`setting.${row.key}`)), h("br"), mono(row.key)),
    input,
    sourceText(row),
    row.editable ? h("div", { class: "inline" }, buttons) : t("settings.fixed"),
  ];
}

function profileSection(profiles, ctx) {
  const select = h(
    "select",
    { id: "setting-profile" },
    profiles.profiles.map((profile) =>
      h("option", { value: profile.name, selected: profile.configured }, profile.name),
    ),
  );
  const apply = async () => {
    try {
      await post("/profiles/use", { name: select.value });
      ctx.notify(t("profiles.switched", { name: select.value }));
      ctx.rerender();
    } catch (error) {
      ctx.notify(error.message, true);
    }
  };
  const source = profiles.lockedBy.profile
    ? t("profiles.envWins", { name: profiles.lockedBy.profile })
    : t("settings.source.local");
  return section(
    t("settings.group.profile"),
    dataTable({
      caption: t("settings.group.profile"),
      head: [t("col.setting"), t("col.value"), t("col.source"), t("col.action")],
      rows: [
        [
          h("label", { for: "setting-profile" }, t("setting.profile")),
          select,
          source,
          h("button", { type: "button", onclick: apply }, t("apply")),
        ],
      ],
    }),
  );
}

export async function render(root, ctx) {
  const [settings, profiles] = await Promise.all([get("/settings"), get("/profiles")]);
  const rows = new Map(settings.rows.map((row) => [row.key, row]));
  const modelsPending = ctx.features.advisor.enabled
    ? get("/advisor/models").catch(() => null)
    : Promise.resolve(null);
  const reset = h(
    "button",
    {
      type: "button",
      class: "danger",
      onclick: async () => {
        if (!confirm(t("settings.confirmReset"))) return;
        try {
          await post("/settings/reset", { confirm: "yes" });
          ctx.notify(t("settings.resetDone"));
          ctx.rerender();
        } catch (error) {
          ctx.notify(error.message, true);
        }
      },
    },
    t("settings.resetAll"),
  );
  add(
    root,
    h("p", { class: "muted" }, t("settings.intro")),
    profileSection(profiles, ctx),
    ...GROUPS.map(([group, keys]) =>
      section(
        t(`settings.group.${group}`),
        dataTable({
          caption: t(`settings.group.${group}`),
          head: [t("col.setting"), t("col.value"), t("col.source"), t("col.action")],
          rows: keys
            .filter((key) => rows.has(key))
            .map((key) => settingRow(rows.get(key), settings.schema[key], ctx)),
        }),
      ),
    ),
    h("p", {}, reset),
  );
  const modelRow = rows.get("advisor.model");
  const modelInput = document.getElementById("setting-advisor.model");
  if (modelRow && modelInput) {
    modelsPending.then((models) => {
      fillModelSelect(modelInput, modelRow, models);
      modelInput.disabled = Boolean(modelRow.lock) || !modelRow.editable || !models;
    });
  }
}

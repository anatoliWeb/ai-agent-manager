import { get, post } from "../api.js";
import { add, dataTable, fill, h, mono, section } from "../dom.js";
import { t } from "../i18n.js";
import { fieldValue, isDirty, rebase, remember } from "../morph.js";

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

export function wantedValue(row, rule) {
  return rule?.kind === "bool" ? String(Boolean(row.value)) : String(row.value ?? "");
}

function writeControl(input, rule, row) {
  if (rule?.kind === "bool") input.checked = Boolean(row.value);
  else input.value = String(row.value ?? "");
}

export function makeHint() {
  const node = h("div", { class: "muted hint", hidden: true, role: "status" });
  return {
    node,
    get shown() {
      return !node.hidden;
    },
    show(message, onReload) {
      fill(
        node,
        message,
        " ",
        h("button", { type: "button", class: "link", onclick: onReload }, t("settings.reload")),
      );
      node.hidden = false;
    },
    hide() {
      fill(node);
      node.hidden = true;
    },
  };
}

export function syncField({ input, hint, rule, row, next, display }) {
  const wanted = wantedValue(next, rule);
  const changed = wantedValue(row, rule) !== wanted;
  if (!isDirty(input) || fieldValue(input) === wanted) {
    writeControl(input, rule, next);
    rebase(input);
    hint.hide();
    return;
  }
  if (changed) {
    hint.show(t("settings.changedElsewhere", { value: display(next) }), () => {
      writeControl(input, rule, next);
      rebase(input);
      hint.hide();
    });
  }
}

const shown = (row) =>
  typeof row.value === "boolean" ? t(row.value ? "on" : "off") : String(row.value);

function settingRow(row, rule, ctx, registry) {
  const input = control(row, rule);
  const entry = { key: row.key, row, rule, input, hint: makeHint() };
  const source = h("span", {}, sourceText(row));
  const actions = h("div", {});
  entry.source = source;
  const save = async () => {
    try {
      const result = await post("/settings/set", {
        key: entry.key,
        value: readValue(input, rule),
      });
      ctx.notify(result.restartNeeded ? t("settings.savedRestart") : t("settings.saved"));
      ctx.rerender();
    } catch (error) {
      ctx.notify(error.message, true);
    }
  };
  const reset = async () => {
    try {
      await post("/settings/reset", { key: entry.key });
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
  entry.renderActions = () => {
    const current = entry.row;
    if (!current.editable) return fill(actions, t("settings.fixed"));
    const buttons = [];
    if (!current.lock) buttons.push(h("button", { type: "button", onclick: save }, t("save")));
    if (current.overridden) {
      buttons.push(h("button", { type: "button", onclick: reset }, t("settings.reset")));
    }
    return fill(actions, h("div", { class: "inline" }, buttons));
  };
  entry.renderActions();
  registry.entries.set(row.key, entry);
  return [
    h("span", {}, h("label", { for: input.id }, t(`setting.${row.key}`)), h("br"), mono(row.key)),
    h("div", {}, input, entry.hint.node),
    source,
    actions,
  ];
}

function profileSection(profiles, ctx, registry) {
  const select = h("select", { id: "setting-profile" });
  const hint = makeHint();
  const source = h("span", {});
  const entry = { select, hint, source, names: "", configured: "" };
  registry.profile = entry;
  const apply = async () => {
    try {
      await post("/profiles/use", { name: select.value });
      ctx.notify(t("profiles.switched", { name: select.value }));
      ctx.rerender();
    } catch (error) {
      ctx.notify(error.message, true);
    }
  };
  entry.update = (data) => {
    const names = data.profiles.map((profile) => profile.name);
    const configured = data.profiles.find((profile) => profile.configured)?.name ?? "";
    const signature = JSON.stringify(names);
    const dirty = isDirty(select);
    if (signature !== entry.names && !dirty) {
      fill(
        select,
        names.map((name) => h("option", { value: name, selected: name === configured }, name)),
      );
      rebase(select);
    }
    entry.names = signature;
    fill(
      source,
      data.lockedBy.profile
        ? t("profiles.envWins", { name: data.lockedBy.profile })
        : t("settings.source.local"),
    );
    const before = entry.configured;
    entry.configured = configured;
    const dirtyNow = isDirty(select) && select.value !== configured;
    if (!dirtyNow) {
      select.value = configured;
      rebase(select);
      hint.hide();
    } else if (before !== configured) {
      hint.show(t("settings.changedElsewhere", { value: configured }), () => {
        select.value = configured;
        rebase(select);
        hint.hide();
      });
    }
  };
  entry.update(profiles);
  return section(
    t("settings.group.profile"),
    dataTable({
      caption: t("settings.group.profile"),
      head: [t("col.setting"), t("col.value"), t("col.source"), t("col.action")],
      rows: [
        [
          h("label", { for: "setting-profile" }, t("setting.profile")),
          h("div", {}, select, hint.node),
          source,
          h("button", { type: "button", onclick: apply }, t("apply")),
        ],
      ],
    }),
  );
}

export function updateSettings(registry, settings, profiles) {
  const rows = new Map(settings.rows.map((row) => [row.key, row]));
  for (const entry of registry.entries.values()) {
    const next = rows.get(entry.key);
    if (!next) continue;
    const before = entry.row;
    entry.row = next;
    fill(entry.source, sourceText(next));
    entry.renderActions();
    if (!entry.rule) {
      entry.input.value = String(next.value ?? "");
      rebase(entry.input);
      continue;
    }
    const locked = Boolean(next.lock) || !next.editable;
    entry.input.disabled = entry.key === "advisor.model" && !registry.models ? true : locked;
    if (entry.key === "advisor.model") {
      if (!registry.modelsReady) continue;
      syncModel(entry, before, next, registry.models);
      continue;
    }
    syncField({
      input: entry.input,
      hint: entry.hint,
      rule: entry.rule,
      row: before,
      next,
      display: shown,
    });
  }
  registry.profile?.update(profiles);
}

function syncModel(entry, before, next, models) {
  const wanted = String(next.value ?? "");
  const changed = String(before.value ?? "") !== wanted;
  if (!isDirty(entry.input) || entry.input.value === wanted) {
    fillModelSelect(entry.input, next, models);
    rebase(entry.input);
    entry.hint.hide();
    return;
  }
  if (changed) {
    entry.hint.show(
      t("settings.changedElsewhere", { value: wanted || t("settings.value.none") }),
      () => {
        fillModelSelect(entry.input, next, models);
        rebase(entry.input);
        entry.hint.hide();
      },
    );
  }
}

export async function render(root, ctx) {
  const [settings, profiles] = await Promise.all([get("/settings"), get("/profiles")]);
  const rows = new Map(settings.rows.map((row) => [row.key, row]));
  const registry = { entries: new Map(), profile: null, models: null, modelsReady: false };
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
    profileSection(profiles, ctx, registry),
    ...GROUPS.map(([group, keys]) =>
      section(
        t(`settings.group.${group}`),
        dataTable({
          caption: t(`settings.group.${group}`),
          head: [t("col.setting"), t("col.value"), t("col.source"), t("col.action")],
          rows: keys
            .filter((key) => rows.has(key))
            .map((key) => settingRow(rows.get(key), settings.schema[key], ctx, registry)),
        }),
      ),
    ),
    h("p", {}, reset),
  );
  remember(root);
  let closed = false;
  const modelEntry = registry.entries.get("advisor.model");
  if (modelEntry) {
    modelsPending.then((models) => {
      if (closed) return;
      registry.models = models;
      registry.modelsReady = true;
      fillModelSelect(modelEntry.input, modelEntry.row, models);
      rebase(modelEntry.input);
      modelEntry.input.disabled =
        Boolean(modelEntry.row.lock) || !modelEntry.row.editable || !models;
    });
  }
  const unwatch = ctx.live?.watch("settings", async (_topics, guard) => {
    const [next, nextProfiles] = await Promise.all([get("/settings"), get("/profiles")]);
    if (guard.closed) return;
    updateSettings(registry, next, nextProfiles);
  });
  return () => {
    closed = true;
    unwatch?.();
  };
}

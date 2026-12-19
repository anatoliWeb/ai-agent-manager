import { get, post } from "../api.js";
import {
  add,
  dataTable,
  duration,
  fill,
  h,
  label,
  mono,
  notAvailable,
  num,
  section,
  unavailableBlock,
} from "../dom.js";
import { currentLanguage, t } from "../i18n.js";
import { morphChildren } from "../morph.js";
import { renderOff } from "./off.js";

const shortId = (id) => (String(id).length > 18 ? `${String(id).slice(0, 18)}…` : String(id));
const baseName = (path) => String(path).split(/[\\/]/).pop();
const errorText = (error) => error.data?.error ?? error.message;

export function percent(value, { signed = false, points = false } = {}) {
  if (typeof value !== "number") return notAvailable();
  const sign = signed && value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}${points ? ` ${t("advisor.points")}` : "%"}`;
}

function modelLine(entry) {
  if (!entry) return notAvailable();
  return h("span", {}, entry.alias ?? "", " ", entry.model ? mono(entry.model) : null);
}

function scalarRows(object, prefix = "") {
  if (!object || typeof object !== "object") return [];
  return Object.entries(object).flatMap(([key, value]) => {
    if (Array.isArray(value)) return [];
    if (value && typeof value === "object") return scalarRows(value, `${key}.`);
    return [[`${prefix}${key}`, key, value]];
  });
}

function scalarCell(key, value) {
  if (value === null || value === undefined) return notAvailable();
  if (typeof value === "number") {
    if (/Ms($|[A-Z])/.test(key)) return duration(value);
    if (/rate|percent/i.test(key)) return `${value}%`;
    return value.toLocaleString(currentLanguage());
  }
  return String(value);
}

function factTable(object, caption) {
  const rows = scalarRows(object);
  return dataTable({
    caption,
    head: [t("advisor.col.metric"), t("advisor.col.value")],
    rows: rows.map(([, key, value]) => [label("advisor.field", key), scalarCell(key, value)]),
    empty: t("advisor.sim.noActual"),
  });
}

function sampleText(sample) {
  if (!sample) return notAvailable();
  return t("advisor.sampleValue", {
    current: sample.current ?? 0,
    candidate: sample.candidate ?? 0,
  });
}

function reasonText(code) {
  return label("advisor.reason", code ?? "unknown");
}

function skippedList(skipped) {
  if (!Array.isArray(skipped) || skipped.length === 0) return null;
  return h(
    "details",
    {},
    h("summary", {}, t("advisor.skipped", { count: skipped.length })),
    h(
      "ul",
      { class: "muted" },
      skipped.map((item) =>
        h(
          "li",
          {},
          typeof item === "string"
            ? item
            : `${item.agent ?? ""} → ${item.alias ?? ""}: ${reasonText(item.reason)}`,
        ),
      ),
    ),
  );
}

export function recommendationReason(item) {
  const expected = item.expected;
  if (!expected) return item.reason ?? notAvailable();
  const parts = [];
  if (typeof expected.tokensSavedPercent === "number" && expected.tokensSavedPercent > 0) {
    parts.push(t("advisor.reasonTokens", { percent: expected.tokensSavedPercent }));
  }
  if (typeof expected.timeSavedPercent === "number" && expected.timeSavedPercent > 0) {
    parts.push(t("advisor.reasonTime", { percent: expected.timeSavedPercent }));
  }
  return parts.length === 0
    ? (item.reason ?? notAvailable())
    : t("advisor.reasonLine", { effects: parts.join(", ") });
}
function usageLine(usage) {
  const tokens = usage?.tokens ?? usage;
  const parts = ["input", "output", "reasoning", "total"]
    .filter((key) => typeof tokens?.[key] === "number")
    .map(
      (key) => `${label("advisor.usage", key)} ${tokens[key].toLocaleString(currentLanguage())}`,
    );
  return parts.length === 0
    ? null
    : h("p", { class: "muted" }, t("advisor.usageLine"), " ", parts.join(", "));
}

function aliasText(value) {
  if (value === undefined || value === null) return notAvailable();
  if (typeof value === "object") {
    return h("span", {}, value.alias ?? "", " ", value.model ? mono(value.model) : null);
  }
  return mono(String(value));
}

function expectedText(expected) {
  if (!expected || typeof expected !== "object") return notAvailable();
  const parts = [];
  if (typeof expected.successDelta === "number") {
    parts.push(
      `${t("advisor.col.quality")}: ${percent(expected.successDelta, { signed: true, points: true })}`,
    );
  }
  if (typeof expected.tokensSavedPercent === "number") {
    parts.push(`${t("advisor.col.tokenSaving")}: ${expected.tokensSavedPercent}%`);
  }
  if (typeof expected.timeSavedPercent === "number") {
    parts.push(`${t("advisor.col.timeSaving")}: ${expected.timeSavedPercent}%`);
  }
  return parts.length ? parts.join("; ") : notAvailable();
}

function changeRows(changes) {
  return (changes ?? []).map((change) => [
    change.role ?? change.agent ?? "",
    aliasText(change.from),
    aliasText(change.to),
    h("span", { class: "wide" }, change.reason ?? notAvailable()),
    h("span", { class: "wide" }, expectedText(change.expected)),
  ]);
}

function changesTable(changes, caption) {
  return dataTable({
    caption,
    head: [
      t("advisor.col.role"),
      t("advisor.col.old"),
      t("advisor.col.new"),
      t("advisor.col.reason"),
      t("advisor.expected"),
    ],
    rows: changeRows(changes),
    empty: t("advisor.noChanges"),
  });
}

export function aliasName(value) {
  return value && typeof value === "object" ? value.alias : value;
}

export function changeSummary(changes) {
  return (changes ?? [])
    .map((change) => `${change.role}: ${aliasName(change.from)} → ${aliasName(change.to)}`)
    .join("\n");
}

function problemItems(problems) {
  return (problems ?? []).map((item) =>
    h(
      "li",
      {},
      typeof item === "string"
        ? reasonText(item)
        : `${item.role ?? ""}${item.to ? ` → ${item.to}` : ""}: ${reasonText(item.problem ?? item.code)}`,
    ),
  );
}

export const SAFETY_CODES = ["advisor-unsafe", "environment-unavailable", "config-too-large"];

export function sessionNote(session) {
  if (!session || typeof session !== "object") return null;
  if (session.deleted === true) return { kind: "deleted" };
  const reason = session.reason ? `: ${session.reason}` : "";
  if (!session.id) return { kind: "unknown", text: t("advisor.session.noId", { reason }) };
  return {
    kind: "kept",
    text: t("advisor.session.notDeleted", { id: session.id, reason }),
    command: `opencode session delete ${session.id}`,
  };
}

export function codeMessage(data) {
  if (!SAFETY_CODES.includes(data?.code)) return null;
  return t(`advisor.code.${data.code}`, { size: data.size ?? "?", limit: data.limit ?? "?" });
}

function sessionView(session) {
  const note = sessionNote(session);
  if (!note) return null;
  if (note.kind === "deleted") return h("p", { class: "muted" }, t("advisor.session.deleted"));
  return h("p", { class: "note" }, note.text, note.command ? [" ", mono(note.command)] : null);
}

function errorBlock(error) {
  const data = error.data ?? {};
  const message = codeMessage(data);
  if (message) {
    return h(
      "div",
      { role: "alert" },
      h("p", { class: "error" }, message),
      data.code === "environment-unavailable" && data.reason
        ? h("p", { class: "muted" }, `${t("advisor.detail")}: ${data.reason}`)
        : null,
      sessionView(data.session),
    );
  }
  if (data.code === "stats-disabled") {
    const reason = data.lock ?? data.lockedBy;
    return h(
      "div",
      { role: "alert" },
      h("p", { class: "error" }, t("advisor.statsOff")),
      reason ? h("p", {}, t("advisor.statsLock", { reason })) : null,
    );
  }
  if (data.code === "env-override") {
    return h(
      "p",
      { class: "error", role: "alert" },
      t("advisor.envOverride", { variable: data.variable ?? "AI_ROLE_OVERRIDES" }),
    );
  }
  return h("p", { class: "error", role: "alert" }, errorText(error));
}

export async function render(root, ctx) {
  const off = !ctx.features.advisor.enabled
    ? ["advisor", ctx.features.advisor]
    : !ctx.features.analytics.enabled
      ? ["analytics", ctx.features.analytics]
      : null;
  const usable = off === null;
  const state = { activeAgents: null, allowActive: false, envOverride: null };
  const slots = {
    recommendations: h("div", {}, h("p", { class: "muted" }, t("loading"))),
    simulator: h("div", {}, h("p", { class: "muted" }, t("loading"))),
    ai: h("div", {}, h("p", { class: "muted" }, t("advisor.ai.checking"))),
    proposals: h("div", {}, h("p", { class: "muted" }, t("loading"))),
  };
  const detail = h("div", { "aria-live": "polite" });
  let busy = 0;
  let deferred = false;

  const guarded =
    (run) =>
    async (...args) => {
      busy += 1;
      try {
        return await run(...args);
      } finally {
        busy -= 1;
        if (busy === 0 && deferred) {
          deferred = false;
          loadProposals();
        }
      }
    };

  const fail = (error) => ctx.notify(errorText(error), true);
  const hasActive = () =>
    (state.activeAgents?.agents ?? 0) > 0 || state.activeAgents?.supervised === true;

  const createProposal = guarded(async () => {
    try {
      const data = await post("/advisor/propose", {});
      ctx.notify(
        data.proposal
          ? t("advisor.proposalCreated", { id: shortId(data.proposal.id) })
          : t("advisor.nothingToPropose"),
        !data.proposal,
      );
      await loadProposals();
    } catch (error) {
      fail(error);
    }
  });

  function recommendationsView(data) {
    if (data.status === "insufficient_data") {
      return h(
        "div",
        {},
        h("p", {}, t("advisor.notEnough"), data.reason ? ` (${reasonText(data.reason)})` : ""),
        skippedList(data.skipped),
      );
    }
    const list = data.recommendations ?? [];
    return h(
      "div",
      {},
      dataTable({
        caption: t("advisor.recommendations"),
        head: [
          t("advisor.col.agent"),
          t("advisor.col.current"),
          t("advisor.col.proposed"),
          t("advisor.col.reason"),
          t("advisor.col.quality"),
          t("advisor.col.tokenSaving"),
          t("advisor.col.timeSaving"),
          t("advisor.col.sample"),
          t("advisor.col.confidence"),
        ],
        rows: list.map((item) => [
          item.agent,
          modelLine(item.current),
          modelLine(item.proposed),
          h("span", { class: "wide" }, recommendationReason(item)),
          percent(item.expected?.successDelta, { signed: true, points: true }),
          percent(item.expected?.tokensSavedPercent),
          percent(item.expected?.timeSavedPercent),
          sampleText(item.sample),
          item.confidence ? label("advisor.confidence", item.confidence) : notAvailable(),
        ]),
        empty: t("advisor.noRecommendations"),
      }),
      list.length > 0
        ? h(
            "p",
            {},
            h("button", { type: "button", onclick: createProposal }, t("advisor.createProposal")),
          )
        : null,
      skippedList(data.skipped),
    );
  }

  async function loadRecommendations() {
    try {
      fill(slots.recommendations, recommendationsView(await get("/advisor/recommendations")));
    } catch (error) {
      fill(slots.recommendations, h("p", { class: "error", role: "alert" }, errorText(error)));
    }
  }

  function simulationView(data) {
    if (data.status === "insufficient_data") {
      const sides = [data.actual?.current, data.actual?.alternative];
      return h(
        "div",
        {},
        h("p", {}, t("advisor.notEnough"), data.reason ? ` (${reasonText(data.reason)})` : ""),
        sides.every(Boolean)
          ? h(
              "p",
              { class: "muted" },
              t("advisor.sim.samples", {
                current: sides[0].decided ?? 0,
                alternative: sides[1].decided ?? 0,
              }),
            )
          : null,
      );
    }
    const forecast = data.forecast ?? {};
    const line = (name, block, format) => [
      label("advisor.field", name),
      format(block?.current),
      format(block?.alternative),
      block?.difference === undefined ? notAvailable() : format(block.difference),
      percent(block?.savedPercent),
    ];
    const plain = (value) => (typeof value === "number" ? num(value) : notAvailable());
    const time = (value) =>
      typeof value === "number" ? duration(Math.abs(value)) : notAvailable();
    return h(
      "div",
      { class: "split" },
      h(
        "div",
        {},
        h("h3", {}, t("advisor.sim.actual")),
        h("p", { class: "muted" }, t("advisor.sim.actualNote")),
        factTable(data.actual?.current, t("advisor.sim.current")),
        factTable(data.actual?.alternative, t("advisor.sim.alternative")),
      ),
      h(
        "div",
        { class: "forecast" },
        h("h3", {}, t("advisor.sim.forecast")),
        h("p", { class: "muted" }, t("advisor.sim.forecastNote", { tasks: forecast.tasks ?? "" })),
        dataTable({
          caption: t("advisor.sim.forecast"),
          head: [
            t("advisor.col.metric"),
            t("advisor.sim.current"),
            t("advisor.sim.alternative"),
            t("advisor.col.difference"),
            t("advisor.col.saving"),
          ],
          rows: [
            line("tokens", forecast.tokens, plain),
            line("timeMs", forecast.timeMs, time),
            [
              label("advisor.field", "successRate"),
              percent(forecast.successRate?.current),
              percent(forecast.successRate?.alternative),
              percent(forecast.successRate?.delta, { signed: true, points: true }),
              notAvailable(),
            ],
          ],
        }),
        h(
          "p",
          {},
          `${t("advisor.sim.retryRisk")}: `,
          label("advisor.risk", forecast.retryRisk ?? "unknown"),
        ),
      ),
    );
  }

  async function buildSimulator() {
    let agents;
    try {
      agents = await get("/agents");
    } catch (error) {
      fill(slots.simulator, h("p", { class: "error", role: "alert" }, errorText(error)));
      return;
    }
    const result = h("div", { "aria-live": "polite" });
    const option = (value, text, selected) => h("option", { value, selected }, text);
    const aliases = agents.allowed;
    const first = agents.active[0];
    const agentSelect = h(
      "select",
      { id: "sim-agent" },
      agents.active.map((role) => option(role.id, role.name, false)),
    );
    const currentSelect = h("select", { id: "sim-current" });
    const alternativeSelect = h("select", { id: "sim-alternative" });
    const refill = () => {
      const role = agents.active.find((item) => item.id === agentSelect.value) ?? first;
      const current = role?.effective?.alias ?? role?.assigned ?? aliases[0]?.alias;
      const fillSelect = (select, chosen) =>
        fill(
          select,
          ...aliases.map((item) =>
            option(item.alias, `${item.alias} (${item.model})`, item.alias === chosen),
          ),
        );
      fillSelect(currentSelect, current);
      fillSelect(alternativeSelect, aliases.find((item) => item.alias !== current)?.alias);
    };
    agentSelect.addEventListener("change", refill);
    refill();
    const tasks = h("input", {
      id: "sim-tasks",
      type: "number",
      min: "1",
      max: "100000",
      step: "1",
      value: "20",
    });
    const field = (id, text, control) =>
      h("div", { class: "field" }, h("label", { for: id }, text), control);
    const run = h(
      "button",
      {
        type: "button",
        onclick: async () => {
          try {
            const data = await post("/advisor/simulate", {
              agent: agentSelect.value,
              current: currentSelect.value,
              alternative: alternativeSelect.value,
              tasks: Number(tasks.value),
            });
            fill(result, simulationView(data));
          } catch (error) {
            fill(result, h("p", { class: "error", role: "alert" }, errorText(error)));
          }
        },
      },
      t("advisor.sim.run"),
    );
    fill(
      slots.simulator,
      h(
        "form",
        { class: "filters", onsubmit: (event) => event.preventDefault() },
        field("sim-agent", t("advisor.col.agent"), agentSelect),
        field("sim-current", t("advisor.sim.current"), currentSelect),
        field("sim-alternative", t("advisor.sim.alternative"), alternativeSelect),
        field("sim-tasks", t("advisor.sim.tasks"), tasks),
        h("div", { class: "field" }, h("span", { class: "sr" }, t("advisor.sim.run")), run),
      ),
      result,
    );
  }

  function answerView(data) {
    const proposal = data.proposal;
    const body = data.text ?? data.summary;
    return h(
      "div",
      {},
      typeof body === "string" ? h("pre", { class: "answer" }, body) : null,
      proposal?.id
        ? h("p", {}, t("advisor.proposalCreated", { id: shortId(proposal.id) }))
        : data.summary !== undefined
          ? h("p", { class: "muted" }, t("advisor.nothingToPropose"))
          : null,
      proposal?.changes ? changesTable(proposal.changes, t("advisor.proposedChanges")) : null,
      Array.isArray(data.rejected) && data.rejected.length
        ? h(
            "div",
            {},
            h("p", {}, t("advisor.dropped")),
            h(
              "ul",
              {},
              data.rejected.map((item) =>
                h(
                  "li",
                  {},
                  typeof item === "string"
                    ? item
                    : `${item.role ?? ""}${item.to ? ` → ${item.to}` : ""}: ${item.code ?? ""}`,
                ),
              ),
            ),
          )
        : null,
      usageLine(data.tokens),
      data.environment?.projectProvidersEnabled
        ? h("p", { class: "muted" }, t("advisor.environment.projectProviders"))
        : null,
      sessionView(data.session),
      data.usage?.recorded === false
        ? h("p", { class: "muted" }, t("advisor.usageNotRecorded"))
        : null,
    );
  }

  async function buildAi() {
    try {
      await buildAiView();
    } catch (error) {
      fill(slots.ai, errorBlock(error));
    }
  }

  async function buildAiView() {
    let data;
    try {
      data = await get("/advisor/models");
    } catch (error) {
      fill(slots.ai, h("p", { class: "error", role: "alert" }, errorText(error)));
      return;
    }
    const available = data.models.filter((item) => item.available !== false);
    const storedMissing = data.stored && data.storedAvailable === false;
    const chosenStored = Boolean(data.stored) && !storedMissing;
    const select = h(
      "select",
      { id: "advisor-model" },
      chosenStored
        ? null
        : h(
            "option",
            { value: "", disabled: true, selected: true },
            storedMissing
              ? t("advisor.ai.storedUnavailable", { model: data.stored })
              : t("advisor.ai.chooseModel"),
          ),
      available.map((item) =>
        h("option", { value: item.id, selected: item.id === data.stored }, item.id),
      ),
    );
    const result = h("div", { "aria-live": "polite" });
    const buttons = [];
    const act = (action) =>
      h(
        "button",
        {
          type: "button",
          disabled: available.length === 0,
          onclick: guarded(async () => {
            if (!select.value) {
              ctx.notify(t("advisor.ai.chooseModel"), true);
              return;
            }
            if (!confirm(t("advisor.ai.confirm", { model: select.value }))) return;
            for (const button of buttons) button.disabled = true;
            fill(result, h("p", { class: "muted" }, t("advisor.ai.running")));
            try {
              const answer = await post("/advisor/run", { action, model: select.value });
              fill(result, answerView(answer));
              if (action === "recommend") await loadProposals();
            } catch (error) {
              fill(result, errorBlock(error));
            } finally {
              for (const button of buttons) button.disabled = false;
            }
          }),
        },
        t(`advisor.ai.${action}`),
      );
    buttons.push(act("analyze"), act("recommend"));
    fill(
      slots.ai,
      h("p", { class: "note" }, t("advisor.ai.privacy")),
      data.openCodeAvailable === false
        ? unavailableBlock({ reason: data.reason ?? t("advisor.ai.noOpenCode") })
        : null,
      available.length === 0 && data.openCodeAvailable !== false
        ? h("p", { class: "muted" }, t("advisor.ai.noModels"))
        : null,
      h(
        "div",
        { class: "filters" },
        h(
          "div",
          { class: "field" },
          h("label", { for: "advisor-model" }, t("advisor.ai.model")),
          select,
        ),
        h(
          "div",
          { class: "field" },
          h("span", { class: "sr" }, t("advisor.ai.actions")),
          h("div", { class: "inline" }, ...buttons),
        ),
      ),
      result,
    );
  }

  function previewView(data) {
    const changes = data.changes ?? [];
    const roles = data.affects ?? [
      ...new Set(changes.map((change) => change.role).filter(Boolean)),
    ];
    const problems = data.problems ?? [];
    return h(
      "div",
      { class: "forecast" },
      h("h3", {}, t("advisor.preview")),
      changesTable(changes, t("advisor.preview")),
      h("p", {}, t("advisor.affects", { roles: roles.join(", ") || "—" })),
      data.verified === false ? h("p", { class: "note" }, t("advisor.unverified")) : null,
      hasActive() ? h("p", { class: "note" }, t("advisor.activeNote")) : null,
      problems.length ? h("ul", { class: "error" }, problemItems(problems)) : null,
      data.envOverride
        ? h("p", { class: "error" }, t("advisor.envOverride", { variable: data.envOverride }))
        : null,
    );
  }

  async function preview(proposal) {
    try {
      fill(
        detail,
        previewView(await get(`/advisor/proposals/${encodeURIComponent(proposal.id)}/preview`)),
      );
    } catch (error) {
      fill(detail, h("p", { class: "error", role: "alert" }, errorText(error)));
    }
  }

  function resultView(data, titleKey) {
    const backup = typeof data.backup === "string" ? baseName(data.backup) : null;
    const warnings = data.warnings ?? [];
    return h(
      "div",
      { class: "forecast" },
      h("h3", {}, t(titleKey)),
      h("p", {}, `${t("advisor.validation")}: ${t("advisor.validation.passed")}`),
      backup ? h("p", {}, `${t("advisor.backup")}: `, mono(backup)) : null,
      data.runningSessionsKeepModel ? h("p", { class: "note" }, t("advisor.activeNote")) : null,
      warnings.length
        ? h(
            "ul",
            { class: "muted" },
            warnings.map((item) => h("li", {}, String(item))),
          )
        : null,
    );
  }

  function failureView(error) {
    const data = error.data ?? {};
    const backup = typeof data.backup === "string" ? baseName(data.backup) : null;
    return h(
      "div",
      { class: "forecast" },
      h("p", { class: "error", role: "alert" }, errorText(error)),
      Array.isArray(data.errors) && data.errors.length
        ? h(
            "ul",
            { class: "error" },
            data.errors.map((item) => h("li", {}, String(item))),
          )
        : null,
      Array.isArray(data.problems) && data.problems.length
        ? h("ul", { class: "error" }, problemItems(data.problems))
        : null,
      data.detail ? h("p", { class: "muted" }, `${t("advisor.detail")}: ${data.detail}`) : null,
      data.code === "apply-failed" || data.restore !== undefined ? restoreView(data) : null,
      backup ? h("p", {}, `${t("advisor.backup")}: `, mono(backup)) : null,
    );
  }

  function restoreView(data) {
    const restore = data.restore;
    if (restore?.restored) return h("p", {}, t("advisor.restored"));
    if (restore) {
      return h(
        "div",
        {},
        h("p", { class: "error" }, t("advisor.notRestored")),
        Array.isArray(restore.errors) && restore.errors.length
          ? h(
              "ul",
              { class: "error" },
              restore.errors.map((item) => h("li", {}, String(item))),
            )
          : null,
      );
    }
    return h("p", {}, t("advisor.nothingChanged"));
  }

  const apply = guarded(async (proposal) => {
    let data;
    try {
      data = await get(`/advisor/proposals/${encodeURIComponent(proposal.id)}/preview`);
    } catch (error) {
      fail(error);
      return;
    }
    state.activeAgents = data.activeAgents ?? state.activeAgents;
    state.envOverride = data.envOverride ?? state.envOverride;
    fill(detail, previewView(data));
    if (data.canApply === false) {
      ctx.notify(
        data.envOverride
          ? t("advisor.envOverride", { variable: data.envOverride })
          : t("advisor.cannotApply"),
        true,
      );
      return;
    }
    const active = hasActive() ? `\n\n${t("advisor.activeNote")}` : "";
    if (!confirm(`${t("advisor.confirmApply")}\n\n${changeSummary(data.changes)}${active}`)) return;
    if (!confirm(t("advisor.confirmApplyAgain"))) return;
    try {
      const done = await post(`/advisor/proposals/${encodeURIComponent(proposal.id)}/apply`, {
        confirm: "yes",
        allowActive: state.allowActive,
      });
      ctx.notify(t("advisor.applied"));
      await loadProposals();
      fill(detail, resultView(done, "advisor.applyResult"));
    } catch (error) {
      fill(detail, failureView(error));
      const code = error.data?.code ?? "";
      ctx.notify(
        /active/i.test(code)
          ? t("advisor.needAllowActive")
          : code === "env-override"
            ? t("advisor.envOverride", { variable: error.data.variable ?? "AI_ROLE_OVERRIDES" })
            : code === "apply-failed"
              ? t("advisor.applyFailed")
              : errorText(error),
        true,
      );
    }
  });

  const reject = guarded(async (proposal) => {
    try {
      await post(`/advisor/proposals/${encodeURIComponent(proposal.id)}/reject`);
      ctx.notify(t("advisor.rejected"));
      await loadProposals();
    } catch (error) {
      fail(error);
    }
  });

  const rollback = guarded(async (proposal) => {
    let stored;
    try {
      stored = (await get(`/advisor/proposals/${encodeURIComponent(proposal.id)}`)).proposal;
    } catch (error) {
      fail(error);
      return;
    }
    const lines = (stored.applied?.changes ?? [])
      .map(
        (change) =>
          `${change.role}: ${change.after} → ${change.before ?? t("advisor.profileDefault")}`,
      )
      .join("\n");
    if (!confirm(`${t("advisor.confirmRollback")}\n\n${lines}`)) return;
    try {
      const done = await post(`/advisor/proposals/${encodeURIComponent(proposal.id)}/rollback`, {
        confirm: "yes",
      });
      ctx.notify(t("advisor.rolledBack"));
      await loadProposals();
      fill(detail, resultView(done, "advisor.rollbackResult"));
    } catch (error) {
      fill(detail, failureView(error));
      fail(error);
    }
  });

  function proposalActions(proposal) {
    const button = (key, run, extra = {}) =>
      h("button", { type: "button", onclick: () => run(proposal), ...extra }, t(key));
    const preview_ = usable ? button("advisor.previewButton", preview) : null;
    if (proposal.status === "pending") {
      return h(
        "div",
        { class: "inline" },
        preview_,
        usable
          ? button("advisor.apply", apply, {
              disabled: Boolean(state.envOverride),
              title: state.envOverride
                ? t("advisor.envOverride", { variable: state.envOverride })
                : false,
            })
          : null,
        button("advisor.reject", reject, { class: "danger" }),
      );
    }
    if (proposal.status === "applied") {
      return h(
        "div",
        { class: "inline" },
        preview_,
        button("advisor.rollback", rollback, { class: "danger" }),
      );
    }
    return preview_ ?? "";
  }

  function proposalsView(list) {
    return h(
      "div",
      {},
      usable && state.envOverride
        ? h("p", { class: "error" }, t("advisor.envOverride", { variable: state.envOverride }))
        : null,
      usable && hasActive()
        ? h(
            "label",
            { class: "check" },
            h("input", {
              type: "checkbox",
              id: "allow-active",
              checked: state.allowActive,
              onchange: (event) => {
                state.allowActive = event.target.checked;
              },
            }),
            t("advisor.allowActive"),
          )
        : null,
      dataTable({
        caption: t("advisor.proposals"),
        head: [
          t("advisor.col.id"),
          t("advisor.col.created"),
          t("advisor.col.source"),
          t("advisor.col.model"),
          t("advisor.col.summary"),
          t("advisor.col.changes"),
          t("advisor.col.status"),
          t("advisor.col.action"),
        ],
        rows: list.map((proposal) => [
          mono(shortId(proposal.id)),
          proposal.createdAt
            ? new Date(proposal.createdAt).toLocaleString(currentLanguage())
            : notAvailable(),
          proposal.source ? label("advisor.source", proposal.source) : notAvailable(),
          proposal.model ? mono(proposal.model) : t("none"),
          h("span", { class: "wide" }, proposal.summary ?? notAvailable()),
          num(
            typeof proposal.changes === "number"
              ? proposal.changes
              : (proposal.changes ?? []).length,
          ),
          label("advisor.status", proposal.status ?? "unknown"),
          proposalActions(proposal),
        ]),
        empty: t("advisor.noProposals"),
      }),
    );
  }

  async function loadProposals() {
    try {
      const data = await get("/advisor/proposals");
      state.activeAgents = data.activeAgents ?? state.activeAgents;
      morphChildren(slots.proposals, [proposalsView(data.proposals)]);
    } catch (error) {
      morphChildren(slots.proposals, [h("p", { class: "error", role: "alert" }, errorText(error))]);
    }
  }

  async function loadStatus() {
    try {
      const data = await get("/advisor/status");
      state.activeAgents = data.activeAgents ?? state.activeAgents;
      state.envOverride = data.envOverride ?? null;
    } catch {
      state.envOverride = null;
    }
  }

  const unwatch = ctx.live?.watch("advisor", async (_topics, guard) => {
    if (busy > 0) {
      deferred = true;
      return;
    }
    if (!guard.closed) await loadProposals();
  });
  const stop = () => unwatch?.();
  if (!usable) {
    const banner = h("div", {});
    renderOff(banner, off[0], off[1]);
    add(
      root,
      banner,
      h("p", { class: "note" }, t("advisor.offProposals")),
      section(t("advisor.proposals"), slots.proposals, detail),
    );
    await loadProposals();
    return stop;
  }
  add(
    root,
    h("p", { class: "note" }, t("advisor.intro")),
    section(
      t("advisor.recommendations"),
      h("p", { class: "muted" }, t("advisor.recommendationsNote")),
      slots.recommendations,
    ),
    section(t("advisor.simulator"), slots.simulator),
    section(t("advisor.ai.title"), slots.ai),
    section(t("advisor.proposals"), slots.proposals, detail),
  );
  await loadStatus();
  loadRecommendations();
  buildAi();
  await Promise.all([loadProposals(), buildSimulator()]);
  return stop;
}

import assert from "node:assert/strict";
import test, { afterEach, before, mock } from "node:test";
import { installDom, installFetch, loadPublic, texts } from "./web-dom-stub.mjs";

const { document } = installDom();
const routes = {};
const log = installFetch(routes);
const settle = () => new Promise((resolve) => setImmediate(resolve));

let i18n;
let dom;
let morph;
const pages = {};

before(async () => {
  i18n = await loadPublic("i18n.js");
  await i18n.loadLanguage();
  i18n.setLanguage("en");
  dom = await loadPublic("dom.js");
  morph = await loadPublic("morph.js");
  for (const name of [
    "dashboard",
    "agents",
    "profiles",
    "stats",
    "analytics",
    "settings",
    "sessions",
  ]) {
    pages[name] = await loadPublic("pages", `${name}.js`);
  }
  pages.advisor = await loadPublic("pages", "advisor.js");
});

afterEach(() => {
  mock.timers.reset();
  document.activeElement = null;
  log.length = 0;
  for (const key of Object.keys(routes)) delete routes[key];
  delete globalThis.Chart;
  i18n.setLanguage("en");
});

function fakeLive() {
  const handlers = {};
  return {
    handlers,
    touches: 0,
    watch(page, handler) {
      handlers[page] = handler;
      return () => {
        handlers[page] = null;
      };
    },
    touch() {
      this.touches += 1;
    },
    async fire(page, topics = ["x"]) {
      await handlers[page](topics, { closed: false });
    },
  };
}

function context(extra = {}) {
  const notes = [];
  const live = fakeLive();
  return {
    notes,
    live,
    rerenders: 0,
    notify: (message, isError) => notes.push([message, Boolean(isError)]),
    rerender() {
      this.rerenders += 1;
    },
    features: { analytics: { enabled: true }, advisor: { enabled: false } },
    ...extra,
  };
}

const container = () => document.createElement("div");
const find = (root, predicate) => document.find(root, predicate);
const byId = (root, id) => find(root, (node) => node.id === id);
const button = (root, text) =>
  find(root, (node) => node.nodeName === "BUTTON" && node.textContent === text);
const posts = () => log.filter((entry) => entry.method === "POST");
const calls = (path) => log.filter((entry) => entry.method === "GET" && entry.path === path).length;

const overview = (extra = {}) => ({
  ok: true,
  version: "0.2.4",
  mode: "lite",
  profile: {
    configured: "economy",
    effective: "economy",
    degraded: false,
    paused: false,
    error: null,
  },
  agents: { active: 1, max: 5 },
  queue: { waiting: 0, waitSeconds: 60 },
  providers: [
    {
      key: "gpt",
      opencode: "openai",
      status: "closed",
      usable: true,
      allowed: true,
      enabled: true,
    },
  ],
  session: null,
  stats: {
    available: true,
    days: 7,
    enabled: true,
    lockedBy: null,
    records: 3,
    totals: { messages: 3, input: 100, output: 50, retries: 0, errors: 0, switches: 0 },
  },
  project: { name: "demo" },
  ...extra,
});

const slots = (extra = {}) => ({
  ok: true,
  mode: "lite",
  limit: 5,
  active: [{ sessionId: "ses-aaa", agent: "coder", root: true, parentId: null, ageMs: 4000 }],
  queue: [],
  leases: [],
  settings: { agentQueueSeconds: 60, fileLeases: true, leaseSeconds: 300 },
  session: null,
  blocks: { providers: [], models: [] },
  ...extra,
});

const opencode = {
  ok: true,
  providers: { available: true, items: [{ key: "gpt", opencode: "openai", loggedIn: true }] },
  models: { available: true, items: [] },
};

test("morph keeps the container, focus, a typed value and scroll; it patches text and attributes", () => {
  const { morphChildren, remember } = morph;
  const { h, dataTable } = dom;
  const build = (name, count) => [
    h("p", { class: name }, `count ${count}`),
    h("input", { id: "typed", type: "text", value: "server" }),
    dataTable({ caption: "t", head: ["a"], rows: [[`row ${count}`]] }),
  ];
  const root = container();
  root.append(...build("one", 1));
  remember(root);
  const input = byId(root, "typed");
  const scroller = find(root, (node) => node.className === "scroll");
  scroller.scrollLeft = 120;
  input.value = "typed by the user";
  input.focus();
  const paragraph = root.childNodes[0];

  morphChildren(root, build("two", 2));

  assert.equal(root.childNodes[0], paragraph, "same element");
  assert.equal(paragraph.className, "two");
  assert.equal(paragraph.textContent, "count 2");
  assert.equal(byId(root, "typed"), input, "a dirty focused field stays");
  assert.equal(input.value, "typed by the user");
  assert.equal(document.activeElement, input);
  assert.equal(
    find(root, (node) => node.className === "scroll"),
    scroller,
  );
  assert.equal(scroller.scrollLeft, 120);
  assert.equal(texts(root).includes("row 2"), true);
});

test("morph replaces an untouched field and keeps a changed select even when it is not focused", () => {
  const { morphChildren, remember } = morph;
  const { h } = dom;
  const build = (selected) => [
    h(
      "select",
      { id: "pick" },
      ["a", "b", "c"].map((value) => h("option", { value, selected: value === selected }, value)),
    ),
  ];
  const root = container();
  root.append(...build("a"));
  remember(root);
  const first = byId(root, "pick");
  morphChildren(root, build("b"));
  const second = byId(root, "pick");
  assert.notEqual(second, first, "untouched: replaced with the new value");
  assert.equal(second.value, "b");
  second.value = "c";
  morphChildren(root, build("a"));
  assert.equal(byId(root, "pick"), second, "edited: kept");
  assert.equal(second.value, "c");
});

test("morph replaces buttons so a refreshed button acts on the new data, unless it has focus", async () => {
  const { morphChildren, remember } = morph;
  const { h } = dom;
  const seen = [];
  const build = (name) => [
    h("button", { type: "button", onclick: () => seen.push(name) }, `use ${name}`),
  ];
  const root = container();
  root.append(...build("a"));
  remember(root);
  morphChildren(root, build("b"));
  await root.childNodes[0].click();
  assert.deepEqual(seen, ["b"]);
  root.childNodes[0].focus();
  morphChildren(root, build("c"));
  assert.equal(root.childNodes[0].textContent, "use b", "a focused button is left alone");
});

test("morph groups: kept while edited or focused and the ids match, replaced when the id changes", () => {
  const { morphChildren, remember } = morph;
  const { h } = dom;
  const build = (id, value) => [
    h("div", { "data-live-group": id }, h("input", { type: "text", value }), h("button", {}, id)),
  ];
  const root = container();
  root.append(...build("coder", "x"));
  remember(root);
  const group = root.childNodes[0];
  group.childNodes[0].value = "edited";
  morphChildren(root, build("coder", "y"));
  assert.equal(root.childNodes[0], group);
  assert.equal(group.childNodes[0].value, "edited");
  morphChildren(root, build("reviewer", "z"));
  assert.notEqual(root.childNodes[0], group, "another role is another group");
  assert.equal(root.childNodes[0].childNodes[1].textContent, "reviewer");
  const second = root.childNodes[0];
  morphChildren(root, build("reviewer", "q"));
  assert.notEqual(root.childNodes[0], second, "an untouched group is rebuilt from fresh data");
});

test("morph keeps nodes marked data-live-keep and adds, drops and reorders rows", () => {
  const { morphChildren, remember } = morph;
  const { h } = dom;
  const canvas = h("canvas", { "data-live-keep": "" });
  const build = (rows) => [
    h("figure", {}, h("div", {}, canvas)),
    h(
      "ul",
      {},
      rows.map((row) => h("li", {}, row)),
    ),
  ];
  const root = container();
  root.append(...build(["a", "b", "c"]));
  remember(root);
  const figure = root.childNodes[0];
  morphChildren(root, build(["b", "c"]));
  assert.equal(root.childNodes[0], figure);
  assert.equal(figure.childNodes[0].childNodes[0], canvas, "the canvas stays in place");
  assert.deepEqual(
    root.childNodes[1].childNodes.map((node) => node.textContent),
    ["b", "c"],
  );
  morphChildren(root, build(["x", "y", "z", "w"]));
  assert.equal(root.childNodes[1].childNodes.length, 4);
  morphChildren(root, [h("p", {}, "plain")]);
  assert.equal(root.childNodes.length, 1);
  assert.equal(root.childNodes[0].textContent, "plain");
});

test("dashboard: indicators change in place, the same nodes stay, OpenCode is not asked again", async () => {
  routes["GET /overview"] = () => overview();
  routes["GET /slots"] = () => slots();
  routes["GET /opencode"] = opencode;
  const ctx = context();
  const root = container();
  const stop = await pages.dashboard.render(root, ctx);
  await settle();
  const t = i18n.t;
  const before = texts(root);
  assert.ok(before.includes(t("dashboard.agentsOf", { active: 1, max: 5 })));
  assert.ok(before.includes(t("dashboard.waiting", { count: 0 })));
  assert.ok(before.includes("economy"));
  assert.ok(before.includes("messages") || before.includes(t("stats.col.messages")));
  const facts = root.childNodes[0];
  const wrapper = root.parentNode;
  assert.equal(calls("/opencode"), 1);

  routes["GET /overview"] = () =>
    overview({
      profile: {
        configured: "quality",
        effective: "quality",
        degraded: false,
        paused: false,
        error: null,
      },
      agents: { active: 3, max: 5 },
      queue: { waiting: 2, waitSeconds: 60 },
      session: { status: "running", agent: "coder" },
      stats: {
        available: true,
        days: 7,
        enabled: true,
        lockedBy: null,
        records: 9,
        totals: { messages: 9, input: 900, output: 80, retries: 2, errors: 1, switches: 1 },
      },
      providers: [
        {
          key: "gpt",
          opencode: "openai",
          status: "open",
          usable: false,
          reason: "cooling down",
          allowed: true,
          enabled: true,
        },
      ],
    });
  routes["GET /slots"] = () =>
    slots({
      leases: [1, 2, 3, 4].map((n) => ({
        key: `f${n}`,
        agent: "coder",
        sessionId: "ses-aaa",
        ageMs: 10,
      })),
    });
  await ctx.live.fire("dashboard", ["slots", "agents", "stats"]);

  const after = texts(root);
  assert.ok(after.includes(t("dashboard.agentsOf", { active: 3, max: 5 })), after);
  assert.ok(after.includes(t("dashboard.waiting", { count: 2 })));
  assert.ok(after.includes("quality"));
  assert.ok(after.includes("running, coder"));
  assert.match(after, new RegExp(`${t("dashboard.leases")}\\s*4`));
  assert.ok(after.includes(i18n.t("state.open")), "provider state is updated");
  assert.ok(after.includes("cooling down"));
  assert.ok(after.includes("900"));
  assert.equal(root.childNodes[0], facts, "the facts list is the same node");
  assert.equal(root.parentNode, wrapper);
  assert.equal(calls("/opencode"), 1, "no OpenCode request per event");
  assert.equal(calls("/overview"), 2);
  assert.equal(ctx.live.touches, 0, "touch is done by the live wrapper, not the page");
  stop();
  assert.equal(ctx.live.handlers.dashboard, null);
});

test("dashboard: the provider login column keeps the OpenCode answer across refreshes", async () => {
  routes["GET /overview"] = () => overview();
  routes["GET /slots"] = () => slots();
  routes["GET /opencode"] = opencode;
  const ctx = context();
  const root = container();
  await pages.dashboard.render(root, ctx);
  await settle();
  const row = find(root, (node) => node.nodeName === "TBODY").childNodes[0];
  assert.equal(row.childNodes.at(-1).textContent, i18n.t("yes"));
  await ctx.live.fire("dashboard");
  const again = find(root, (node) => node.nodeName === "TBODY").childNodes[0];
  assert.equal(again.childNodes.at(-1).textContent, i18n.t("yes"));
});

test("dashboard: the Ukrainian text updates in place too", async () => {
  i18n.setLanguage("uk");
  routes["GET /overview"] = () => overview();
  routes["GET /slots"] = () => slots();
  routes["GET /opencode"] = opencode;
  const ctx = context();
  const root = container();
  await pages.dashboard.render(root, ctx);
  routes["GET /overview"] = () => overview({ queue: { waiting: 4, waitSeconds: 60 } });
  await ctx.live.fire("dashboard");
  assert.ok(texts(root).includes(i18n.t("dashboard.waiting", { count: 4 })));
  assert.ok(texts(root).includes("Блокування файлів"));
});

const agentsData = (extra = {}) => ({
  ok: true,
  profile: "economy",
  active: [
    {
      id: "coder",
      name: "Coder",
      description: "writes code",
      mode: "subagent",
      assigned: "mini",
      manual: null,
      effective: {
        state: "ok",
        alias: "mini",
        model: "gpt/mini",
        provider: "gpt",
        fallback: false,
      },
      fallback: [{ alias: "haiku", model: "claude/haiku" }],
      busy: 0,
    },
  ],
  inactive: [],
  allowed: [
    { alias: "mini", provider: "gpt", tier: "low", model: "gpt/mini" },
    { alias: "haiku", provider: "claude", tier: "low", model: "claude/haiku" },
  ],
  lockedBy: null,
  ...extra,
});

test("agents: the table refreshes in place and a model the user is choosing stays chosen", async () => {
  routes["GET /agents"] = () => agentsData();
  routes["POST /agents/assign"] = { ok: true };
  const ctx = context();
  const root = container();
  await pages.agents.render(root, ctx);
  const table = find(root, (node) => node.nodeName === "TABLE");
  const select = byId(root, "assign-coder");
  select.value = "haiku";
  const next = agentsData();
  next.active[0].busy = 2;
  next.active[0].effective = {
    state: "ok",
    alias: "haiku",
    model: "claude/haiku",
    provider: "claude",
    fallback: true,
  };
  next.active[0].assigned = "haiku";
  routes["GET /agents"] = () => next;
  await ctx.live.fire("agents", ["agents"]);
  assert.equal(
    find(root, (node) => node.nodeName === "TABLE"),
    table,
    "same table",
  );
  assert.equal(byId(root, "assign-coder"), select, "the select being changed is kept");
  assert.equal(select.value, "haiku");
  const text = texts(root);
  assert.ok(text.includes(i18n.t("agents.busy", { count: 2 })), text);
  assert.ok(text.includes("claude/haiku"));
  assert.ok(text.includes(i18n.t("agents.fallbackInUse")));
  await button(root, i18n.t("apply")).click();
  assert.deepEqual(JSON.parse(posts()[0].body), { role: "coder", alias: "haiku" });
});

test("agents: an untouched select follows the new manual choice", async () => {
  routes["GET /agents"] = () => agentsData();
  const ctx = context();
  const root = container();
  await pages.agents.render(root, ctx);
  const next = agentsData();
  next.active[0].manual = "haiku";
  routes["GET /agents"] = () => next;
  await ctx.live.fire("agents");
  assert.equal(byId(root, "assign-coder").value, "haiku");
  assert.ok(texts(root).includes("haiku"));
});

const profilesData = (configured = "economy", names = ["economy", "quality"]) => ({
  ok: true,
  configured,
  effective: configured,
  profiles: names.map((name) => ({
    name,
    description: `${name} profile`,
    allowedProviders: ["gpt"],
    failover: "same-provider",
    crossProvider: false,
    downgrade: false,
    independentReview: name === "quality",
    configured: name === configured,
  })),
  providers: [
    {
      key: "gpt",
      opencode: "openai",
      status: "closed",
      enabled: true,
      cooldownRemainingMs: 0,
      lockedBy: null,
    },
  ],
  lockedBy: { profile: null, providers: null },
});

test("profiles: the active profile and provider state change in place; buttons act on the new data", async () => {
  routes["GET /profiles"] = () => profilesData("economy");
  routes["POST /profiles/use"] = { ok: true };
  routes["POST /providers/set"] = { ok: true };
  const ctx = context();
  const root = container();
  await pages.profiles.render(root, ctx);
  const table = find(root, (node) => node.nodeName === "TABLE");
  const data = profilesData("quality");
  data.providers[0].status = "open";
  data.providers[0].cooldownRemainingMs = 90_000;
  routes["GET /profiles"] = () => data;
  await ctx.live.fire("profiles", ["agents"]);
  assert.equal(
    find(root, (node) => node.nodeName === "TABLE"),
    table,
  );
  const text = texts(root);
  assert.ok(text.includes(`quality (${i18n.t("profiles.active")})`), text);
  assert.ok(!text.includes(`economy (${i18n.t("profiles.active")})`));
  assert.ok(text.includes(i18n.t("state.open")));
  assert.ok(text.includes("1m 30s"));
  const economyUse = find(
    root,
    (node) =>
      node.nodeName === "BUTTON" && !node.disabled && node.textContent === i18n.t("profiles.use"),
  );
  await economyUse.click();
  assert.deepEqual(JSON.parse(posts().at(-1).body), { name: "economy" });
  await button(root, i18n.t("profiles.disable")).click();
  assert.deepEqual(JSON.parse(posts().at(-1).body), { action: "disable", name: "gpt" });
});

const statsData = (rows, extra = {}) => ({
  ok: true,
  groups: ["model", "provider", "day"],
  by: "model",
  enabled: true,
  lockedBy: null,
  matched: rows.length,
  records: rows.length,
  bytes: 512,
  retentionDays: 30,
  maxMegabytes: 5,
  available: { tokens: true },
  options: { provider: ["gpt", "claude"] },
  rows,
  totals: {
    messages: rows.length,
    input: 10 * rows.length,
    output: 5,
    reasoning: null,
    cacheRead: null,
    cacheWrite: null,
    durationMs: null,
    avgDurationMs: null,
    retries: 0,
    errors: 0,
    switches: 0,
  },
  series: rows.length ? [{ day: "2026-12-18", input: 10, output: 5, reasoning: null }] : [],
  ...extra,
});

const statsRow = (key, messages) => ({
  key,
  messages,
  input: messages * 10,
  output: messages * 5,
  reasoning: null,
  cacheRead: null,
  cacheWrite: null,
  durationMs: null,
  avgDurationMs: null,
  retries: 0,
  errors: 0,
  switches: 0,
});

class FakeChart {
  static instances = [];

  constructor(canvas, config) {
    this.canvas = canvas;
    this.data = config.data;
    this.updates = 0;
    this.destroyed = false;
    FakeChart.instances.push(this);
  }

  update() {
    this.updates += 1;
  }

  destroy() {
    this.destroyed = true;
  }
}

test("statistics: table rows update in place, filters and scroll survive, charts redraw once per 5 seconds", async () => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  FakeChart.instances = [];
  globalThis.Chart = FakeChart;
  routes["GET /stats"] = () => statsData([statsRow("gpt-mini", 2)]);
  const ctx = context();
  const root = container();
  const stop = await pages.stats.render(root, ctx);
  assert.equal(FakeChart.instances.length, 2, "bars and days charts");

  const provider = byId(root, "filter-provider");
  provider.value = "gpt";
  await provider.dispatch("change", { target: provider });
  await settle();
  const filtersBefore = ["period", "group", "filter-provider"].map((id) => byId(root, id));
  const chosen = filtersBefore.map((node) => node.value);
  const scroller = find(root, (node) => node.className === "scroll");
  scroller.scrollLeft = 77;
  const charts = [...FakeChart.instances];
  assert.equal(charts.filter((chart) => !chart.destroyed).length, 2);
  const updatesBefore = charts.map((chart) => chart.updates);

  routes["GET /stats"] = () => statsData([statsRow("gpt-mini", 7), statsRow("haiku", 3)]);
  await ctx.live.fire("stats", ["stats"]);
  const text = texts(root);
  assert.ok(text.includes("haiku"), text);
  assert.ok(text.includes("gpt-mini7"));
  assert.deepEqual(
    filtersBefore.map((node) => byId(root, node.id)),
    filtersBefore,
    "filter nodes are the same objects",
  );
  assert.deepEqual(
    filtersBefore.map((node) => node.value),
    chosen,
  );
  assert.equal(
    find(root, (node) => node.className === "scroll"),
    scroller,
  );
  assert.equal(scroller.scrollLeft, 77);
  assert.deepEqual(
    charts.map((chart) => chart.updates),
    updatesBefore,
    "the chart does not redraw inside the interval",
  );

  for (let index = 0; index < 5; index += 1) {
    routes["GET /stats"] = () => statsData([statsRow("gpt-mini", 8 + index), statsRow("haiku", 3)]);
    await ctx.live.fire("stats", ["stats"]);
  }
  assert.deepEqual(
    charts.map((chart) => chart.updates),
    updatesBefore,
  );
  mock.timers.tick(5000);
  await settle();
  assert.deepEqual(
    charts.map((chart) => chart.updates),
    updatesBefore.map((count) => count + 1),
    "one redraw for the whole burst",
  );
  assert.equal(FakeChart.instances.length, 2, "no new chart objects");
  assert.ok(charts.every((chart) => !chart.destroyed));
  assert.deepEqual(charts[0].data.labels, ["gpt-mini", "haiku"]);
  stop();
  assert.ok(charts.every((chart) => chart.destroyed));
});

test("statistics: an empty period replaces the charts and a later record brings them back", async () => {
  FakeChart.instances = [];
  globalThis.Chart = FakeChart;
  routes["GET /stats"] = () => statsData([]);
  const ctx = context();
  const root = container();
  await pages.stats.render(root, ctx);
  assert.equal(FakeChart.instances.length, 0);
  assert.ok(texts(root).includes(i18n.t("stats.empty")));
  routes["GET /stats"] = () => statsData([statsRow("gpt-mini", 1)]);
  await ctx.live.fire("stats");
  assert.ok(!texts(root).includes(i18n.t("stats.empty")));
  assert.equal(FakeChart.instances.length, 2);
});

const analyticsSet = (rows, extra = {}) => ({
  ok: true,
  meta: { minSample: 5, tasks: rows.length },
  totals: { tasks: rows.length, decided: rows.length, accepted: rows.length },
  statsEnabled: true,
  options: { agent: ["coder"], model: ["m1", "m2"], provider: ["gpt"], type: [] },
  rows: rows.map((key, index) => ({
    key,
    tasks: index + 1,
    decided: index + 1,
    accepted: index + 1,
    status: "ok",
    successRate: 80,
    tokensPerTask: 100,
    tokensPerAccepted: 120,
    time: { meanMs: 1000, medianMs: 900, perAcceptedMs: 1100 },
    retries: 0,
    providerFailures: 0,
    switches: 0,
    tokens: { total: 500 },
    tests: null,
    reviews: null,
  })),
  series: [],
  ...extra,
});

test("analytics: tables and charts update in place, the compare choice and the filters stay", async () => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 2_000_000 });
  FakeChart.instances = [];
  globalThis.Chart = FakeChart;
  routes["GET /analytics"] = () => analyticsSet(["m1", "m2"]);
  routes["GET /stats"] = () => statsData([statsRow("m1", 2)]);
  const ctx = context();
  const root = container();
  const stop = await pages.analytics.render(root, ctx);
  const created = FakeChart.instances.length;
  assert.ok(created > 0);
  const compare = byId(root, "compare-0");
  compare.value = "m2";
  await compare.dispatch("change", { target: compare });
  const compareAfterUser = byId(root, "compare-0");
  assert.equal(compareAfterUser.value, "m2");
  const model = byId(root, "analytics-model");
  const table = find(root, (node) => node.nodeName === "TABLE");
  const live = FakeChart.instances.filter((chart) => !chart.destroyed);
  const updates = live.map((chart) => chart.updates);

  routes["GET /analytics"] = () => analyticsSet(["m1", "m2", "m3"]);
  await ctx.live.fire("analytics", ["outcomes"]);
  assert.ok(texts(root).includes("m3"), "the new row is shown");
  assert.equal(byId(root, "analytics-model"), model, "the filter select is the same node");
  assert.equal(byId(root, "compare-0").value, "m2", "the compare choice is kept");
  assert.equal(
    find(root, (node) => node.nodeName === "TABLE"),
    table,
  );
  assert.deepEqual(
    live.map((chart) => chart.updates),
    updates,
    "charts wait for the interval",
  );
  mock.timers.tick(5000);
  await settle();
  assert.ok(live.every((chart, index) => chart.updates === updates[index] + 1 || chart.destroyed));
  stop();
  assert.ok(FakeChart.instances.every((chart) => chart.destroyed));
});

const settingRows = (overrides = {}) => {
  const base = [
    ["language", "auto", "enum"],
    ["maxAgents", 5, "int"],
    ["fileLeases", true, "bool"],
    ["stats.enabled", true, "bool"],
  ];
  return base.map(([key, value, kind]) => ({
    key,
    value,
    source: "builtin",
    lock: null,
    editable: true,
    overridden: false,
    kind,
    ...overrides[key],
  }));
};
const settingsPayload = (overrides) => ({
  ok: true,
  rows: settingRows(overrides),
  schema: {
    language: { kind: "enum", values: ["auto", "en", "uk"] },
    maxAgents: { kind: "int", min: 1, max: 5 },
    fileLeases: { kind: "bool" },
    "stats.enabled": { kind: "bool" },
  },
});

test("settings: an edited field keeps its value and shows a hint; untouched fields and labels update", async () => {
  routes["GET /settings"] = () => settingsPayload();
  routes["GET /profiles"] = () => profilesData("economy");
  routes["POST /settings/set"] = { ok: true };
  const ctx = context();
  const root = container();
  await pages.settings.render(root, ctx);
  const maxAgents = byId(root, "setting-maxAgents");
  const leases = byId(root, "setting-fileLeases");
  const stats = byId(root, "setting-stats.enabled");
  const section = maxAgents.parentNode.parentNode.parentNode;
  maxAgents.value = "3";
  maxAgents.focus();
  stats.checked = false;

  routes["GET /settings"] = () =>
    settingsPayload({
      maxAgents: { value: 4, source: "override", overridden: true },
      fileLeases: { value: false, source: "override", overridden: true },
      "stats.enabled": { value: true, lock: "env AI_STATS" },
    });
  await ctx.live.fire("settings", ["settings"]);

  assert.equal(byId(root, "setting-maxAgents"), maxAgents, "the edited input is the same node");
  assert.equal(maxAgents.value, "3", "the typed value is kept");
  assert.equal(document.activeElement, maxAgents, "focus is kept");
  const hint = find(root, (node) => node.className.includes("hint") && !node.hidden);
  assert.ok(hint, "a hint is shown");
  assert.equal(hint.parentNode, maxAgents.parentNode);
  assert.ok(hint.textContent.includes(i18n.t("settings.changedElsewhere", { value: "4" })));
  assert.equal(leases.checked, false, "an untouched field follows the change");
  assert.equal(stats.checked, false, "an edited checkbox keeps its state");
  assert.equal(byId(root, "setting-fileLeases"), leases);
  assert.equal(byId(root, "setting-maxAgents").parentNode.parentNode.parentNode, section);
  const text = texts(root);
  assert.ok(text.includes(i18n.t("settings.source.override")), "the source label changed");
  assert.ok(text.includes(i18n.t("settings.locked", { reason: "env AI_STATS" })));
  assert.ok(button(root, i18n.t("settings.reset")), "a reset button appears for an override");

  const maxRow = maxAgents.parentNode.parentNode.parentNode;
  await button(maxRow, i18n.t("save")).click();
  assert.equal(JSON.parse(posts()[0].body).key, "maxAgents");
  assert.equal(JSON.parse(posts()[0].body).value, "3");
  assert.equal(ctx.rerenders, 1);

  await button(hint, i18n.t("settings.reload")).click();
  assert.equal(maxAgents.value, "4");
  assert.ok(hint.hidden);
  assert.equal(morph.isDirty(maxAgents), false);
});

test("settings: a value that already matches the new one clears the hint; later changes apply freely", async () => {
  routes["GET /settings"] = () => settingsPayload();
  routes["GET /profiles"] = () => profilesData("economy");
  const ctx = context();
  const root = container();
  await pages.settings.render(root, ctx);
  const maxAgents = byId(root, "setting-maxAgents");
  maxAgents.value = "4";
  routes["GET /settings"] = () => settingsPayload({ maxAgents: { value: 4 } });
  await ctx.live.fire("settings");
  assert.equal(
    find(root, (node) => node.className.includes("hint") && !node.hidden),
    null,
  );
  assert.equal(morph.isDirty(maxAgents), false);
  routes["GET /settings"] = () => settingsPayload({ maxAgents: { value: 2 } });
  await ctx.live.fire("settings");
  assert.equal(maxAgents.value, "2");
});

test("settings: the profile select follows an outside change unless the user is choosing", async () => {
  const names = ["economy", "quality", "hybrid"];
  routes["GET /settings"] = () => settingsPayload();
  routes["GET /profiles"] = () => profilesData("economy", names);
  const ctx = context();
  const root = container();
  await pages.settings.render(root, ctx);
  const select = byId(root, "setting-profile");
  assert.equal(select.value, "economy");
  routes["GET /profiles"] = () => profilesData("quality", names);
  await ctx.live.fire("settings");
  assert.equal(byId(root, "setting-profile"), select);
  assert.equal(select.value, "quality", "untouched: follows the change");

  select.value = "economy";
  routes["GET /profiles"] = () => profilesData("quality", names);
  await ctx.live.fire("settings");
  assert.equal(select.value, "economy", "the choice in progress stays");
  assert.equal(
    find(root, (node) => node.className.includes("hint") && !node.hidden),
    null,
  );

  routes["GET /profiles"] = () => profilesData("hybrid", names);
  await ctx.live.fire("settings");
  assert.equal(select.value, "economy");
  const hint = find(root, (node) => node.className.includes("hint") && !node.hidden);
  assert.ok(hint.textContent.includes(i18n.t("settings.changedElsewhere", { value: "hybrid" })));
  await button(hint, i18n.t("settings.reload")).click();
  assert.equal(select.value, "hybrid");
  assert.ok(hint.hidden);
});

test("sessions and queue: rows, ages and counts update in place", async () => {
  routes["GET /slots"] = () => slots();
  routes["POST /slots/clear"] = { ok: true };
  const ctx = context();
  const root = container();
  const stop = await pages.sessions.render(root, ctx);
  const slot = root.childNodes[0];
  const table = find(root, (node) => node.nodeName === "TABLE");
  routes["GET /slots"] = () =>
    slots({
      active: [
        { sessionId: "ses-aaa", agent: "coder", root: true, parentId: null, ageMs: 70_000 },
        { sessionId: "ses-bbb", agent: "reviewer", root: false, parentId: "ses-aaa", ageMs: 1000 },
      ],
      queue: [{ sessionId: "ses-ccc", agent: "tester", waitingMs: 5000 }],
      session: { status: "running", cycle: "3", task: "t1", agent: "coder" },
    });
  await ctx.live.fire("sessions", ["slots", "session"]);
  const text = texts(root);
  assert.ok(text.includes("reviewer"));
  assert.ok(text.includes("tester"));
  assert.ok(text.includes("1m 10s"));
  assert.ok(text.includes("running"));
  assert.equal(root.childNodes[0], slot);
  assert.equal(slot.childNodes.length, 1);
  assert.equal(
    find(root, (node) => node.nodeName === "TABLE"),
    table,
    "the first table keeps its node",
  );
  await button(root, i18n.t("sessions.clear")).click();
  assert.equal(posts().length, 1);
  stop();
});

test("advisor proposals: refreshed in place, but not while an action is running", async () => {
  const proposal = (status) => ({
    id: "prop-0001",
    createdAt: 1_700_000_000_000,
    source: "deterministic",
    summary: "use a cheaper model",
    changes: 1,
    status,
  });
  let status = "pending";
  let release;
  routes["GET /advisor/proposals"] = () => ({
    ok: true,
    proposals: [proposal(status)],
    activeAgents: null,
  });
  routes["POST /advisor/proposals/prop-0001/reject"] = () =>
    new Promise((resolve) => {
      release = () => resolve({ ok: true });
    });
  const ctx = context({ features: { analytics: { enabled: false }, advisor: { enabled: false } } });
  const root = container();
  await pages.advisor.render(root, ctx);
  const table = find(root, (node) => node.nodeName === "TABLE");
  assert.ok(texts(root).includes(i18n.t("advisor.status.pending")));
  assert.equal(calls("/advisor/proposals"), 1);

  status = "applied";
  await ctx.live.fire("advisor", ["proposals"]);
  assert.equal(calls("/advisor/proposals"), 2);
  assert.ok(texts(root).includes(i18n.t("advisor.status.applied")));
  assert.equal(
    find(root, (node) => node.nodeName === "TABLE"),
    table,
  );

  status = "pending";
  await ctx.live.fire("advisor", ["proposals"]);
  const rejecting = button(root, i18n.t("advisor.reject")).click();
  await settle();
  const during = calls("/advisor/proposals");
  status = "rejected";
  await ctx.live.fire("advisor", ["proposals"]);
  assert.equal(calls("/advisor/proposals"), during, "no refresh while the action runs");
  release();
  await rejecting;
  await settle();
  assert.ok(calls("/advisor/proposals") >= during + 1, "the list is loaded after the action");
  assert.ok(texts(root).includes(i18n.t("advisor.status.rejected")));
});

test("no page refreshes with innerHTML or touches the OpenCode routes on an event", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { PUBLIC } = await import("./web-dom-stub.mjs");
  for (const file of ["events.js", "live.js", "live-map.js", "morph.js"]) {
    const source = fs.readFileSync(path.join(PUBLIC, file), "utf8");
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/, file);
    assert.doesNotMatch(
      source,
      /\/api\/opencode|\/api\/advisor\/models|\/opencode|advisor\/models/,
      file,
    );
  }
  for (const page of [
    "dashboard",
    "agents",
    "profiles",
    "stats",
    "analytics",
    "settings",
    "sessions",
  ]) {
    const source = fs.readFileSync(path.join(PUBLIC, "pages", `${page}.js`), "utf8");
    const watch = source.slice(source.indexOf("live?.watch("));
    assert.doesNotMatch(
      watch.slice(0, 700),
      /get\("\/opencode"\)|get\("\/advisor\/models"\)/,
      page,
    );
  }
});
